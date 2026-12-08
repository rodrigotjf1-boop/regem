// O ESTADO DA RESTAURAÇÃO no servidor da loja (`sync_state`): as transições que o sync-daemon faz e a régua que a API segue
// (`edge.service.ts › solicitarRestauracao`). Auditoria do Edge, PDF 345cb252 (07/12/2026), frente E:
//  • EDGE-R1-95 — pegar o pedido e marcar a execução numa transação só; a resposta perdida do banco se confere relendo a
//    TENTATIVA gravada junto (V142). Antes eram quatro gravações soltas: a resposta perdida da que soltava o pedido saía da
//    restauração antes do `try` — ficavam `restaurando = 1` e o pedido consumido, e o painel dizia "já em andamento" para sempre;
//  • EDGE-R1-96 — quem PEDE (a API) e quem PEGA (o daemon) travam a MESMA linha (`restaurar_solicitado`, `for update`) antes de
//    decidir (V151): o pedido repetido no meio do começo da 1ª não enfileira uma 2ª;
//  • EDGE-R1-97 — o resultado (a data, o total, `restaurando = 0`) vai na MESMA transação da carga (`gravarOResultado`);
//  • EDGE-R1-121 — a marca "restaurando" que pode ter sobrado (o serviço reiniciou no meio, a confirmação se perdeu) se confere
//    até o banco responder (`conferirAMarca`), e só sai da lista depois da transação que a resolveu (com o motivo) confirmar.
// ESM puro, sem import: o daemon importa e os testes avaliam este arquivo como texto (como o `snapshot-carga.mjs`).

/** As chaves do `sync_state` que a restauração usa (as cinco que a API lê, mais a tentativa). */
export const CHAVES_DA_RESTAURACAO = [
  'restaurar_solicitado',
  'restaurando',
  'restauracao_tentativa',
  'restaurado_em',
  'restore_progresso',
  'restore_erro',
];

/** O que o painel mostra quando a restauração anterior foi interrompida pelo reinício do serviço. */
export const MOTIVO_DO_REINICIO = 'a restauração anterior foi interrompida (o serviço reiniciou no meio) — peça de novo se precisar';

// As duas linhas existem antes da trava: `for update` numa linha que não existe não trava nada (e o 2º pedido passaria). Só
// insere a que falta (a instalação nova); o `on conflict` cobre duas criando a mesma ao mesmo tempo.
export const SQL_GARANTIR_AS_LINHAS =
  "insert into sync_state (chave, valor) select v.chave, '0' from (values ('restaurar_solicitado'), ('restaurando')) v(chave) " +
  'where not exists (select 1 from sync_state s where s.chave = v.chave) on conflict (chave) do nothing';
// A VEZ: quem pede e quem pega travam esta linha antes de ler o resto. No READ COMMITTED, a leitura SEGUINTE (outra instrução)
// já vê o que quem segurava a vez confirmou.
export const SQL_TRAVAR_O_PEDIDO = "select valor from sync_state where chave = 'restaurar_solicitado' for update";
const SQL_LER_O_ESTADO = 'select chave, valor from sync_state where chave = any($1::text[])';
// Várias chaves numa instrução só (atômica por si): nunca um instante em que a tela leia metade da transição.
const SQL_GRAVAR =
  'insert into sync_state (chave, valor) select * from unnest($1::text[], $2::text[]) on conflict (chave) do update set valor = excluded.valor';

/** Um id para a tentativa desta restauração — é por ele que uma confirmação perdida se confere. */
export function novaTentativa() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** O estado da restauração como `{ chave: valor }` (valor nulo vira ''). `exec` = pool ou a conexão de uma transação. */
export async function lerEstadoDaRestauracao(exec) {
  const r = await exec.query(SQL_LER_O_ESTADO, [CHAVES_DA_RESTAURACAO]);
  const m = {};
  for (const l of r.rows) m[String(l.chave)] = l.valor == null ? '' : String(l.valor);
  return m;
}

/** Grava os pares `[chave, valor]` numa instrução só. */
export async function gravarNoEstado(exec, pares) {
  if (!pares.length) return;
  await exec.query(SQL_GRAVAR, [pares.map((p) => p[0]), pares.map((p) => String(p[1]))]);
}

/**
 * Uma transação na VEZ do pedido: trava `restaurar_solicitado`, lê o estado (depois da trava) e grava o que `decidir` mandar.
 * `decidir(estado)` → `{ gravar?: [chave, valor][], resposta }`. Falhou → rollback e lança (a conexão sai do pool: pode ter caído).
 */
async function naVezDoPedido(pool, decidir) {
  const c = await pool.connect();
  let limpa = false;
  try {
    await c.query('begin');
    await c.query(SQL_GARANTIR_AS_LINHAS);
    await c.query(SQL_TRAVAR_O_PEDIDO);
    const estado = await lerEstadoDaRestauracao(c);
    const { gravar = [], resposta } = decidir(estado);
    await gravarNoEstado(c, gravar);
    await c.query('commit');
    limpa = true;
    return resposta;
  } catch (e) {
    try {
      await c.query('rollback');
    } catch {
      /* a conexão pode ter caído: o banco volta a transação sozinho */
    }
    throw e;
  } finally {
    c.release(limpa ? undefined : true);
  }
}

/**
 * O COMEÇO da restauração (EDGE-R1-95): consome o pedido e marca a execução numa transação só, na vez do pedido.
 * Devolve:
 *  • `{ pegou: true }` — a restauração é desta tentativa (`confirmadoNaReleitura` quando a resposta do commit se perdeu e a
 *    releitura mostrou a marca desta tentativa);
 *  • `{ pegou: false }` — nada pedido, ou outra restauração já marcada (`ocupada`: o pedido fica para depois dela);
 *  • `{ pegou: false, erro }` — o começo NÃO entrou (a releitura conferiu): o pedido segue como estava;
 *  • `{ pegou: false, incerta: true, erro }` — nem a releitura respondeu: quem chama confere a marca desta tentativa depois
 *    (`conferirAMarca` com o modo 'incerta').
 */
export async function pegarOPedido(pool, tentativa) {
  try {
    return await naVezDoPedido(pool, (e) => {
      if (e.restaurar_solicitado !== '1') return { resposta: { pegou: false } };
      if (e.restaurando === '1') return { resposta: { pegou: false, ocupada: true } };
      return {
        gravar: [
          ['restaurando', '1'],
          ['restauracao_tentativa', tentativa],
          ['restore_erro', ''],
          ['restore_progresso', '0'],
          ['restaurar_solicitado', '0'],
        ],
        resposta: { pegou: true },
      };
    });
  } catch (erro) {
    // V142: o commit pode ter chegado ao banco com a resposta perdida no caminho. Confere pela tentativa, nunca pelo "deu erro".
    let e;
    try {
      e = await lerEstadoDaRestauracao(pool);
    } catch {
      return { pegou: false, incerta: true, erro };
    }
    if (e.restaurando === '1' && e.restauracao_tentativa === tentativa) return { pegou: true, confirmadoNaReleitura: true, erro };
    return { pegou: false, erro };
  }
}

/**
 * A marca "restaurando" que pode ter sobrado — conferida na vez do pedido, e só dada por resolvida quando a transação confirma:
 *  • modo 'reinicio' (o processo começou; EDGE-R1-121): `restaurando = 1` é de um processo que acabou → solta a marca e o pedido,
 *    com `MOTIVO_DO_REINICIO` (não roda sozinho: "peça de novo");
 *  • modo 'incerta' (o começo desta tentativa ficou sem confirmação; EDGE-R1-95): se a marca é desta tentativa, nada foi
 *    carregado → o pedido VOLTA à fila e a restauração recomeça;
 *  • modo 'falhou' (a carga desta tentativa não terminou e a marca não saiu): se a data desta carga (`em`) está no banco, o
 *    commit entrou (a resposta se perdeu) → não é falha, o erro sai; senão, se a marca é desta tentativa, sai com o `motivo`.
 * Devolve a ação: 'nada' | 'liberou' | 'voltou_para_a_fila' | 'carga_entrou'. Lança se o banco não respondeu.
 */
export async function conferirAMarca(pool, presa) {
  return naVezDoPedido(pool, (e) => {
    if (presa.modo === 'falhou' && presa.em && e.restaurado_em === presa.em) {
      return { gravar: [['restore_erro', '']], resposta: 'carga_entrou' };
    }
    if (e.restaurando !== '1') return { resposta: 'nada' };
    if (presa.modo === 'reinicio') {
      return {
        gravar: [['restaurar_solicitado', '0'], ['restaurando', '0'], ['restore_erro', MOTIVO_DO_REINICIO]],
        resposta: 'liberou',
      };
    }
    // As outras duas só mexem na marca DESTA tentativa: a de outra é de outro processo, que ainda pode estar restaurando.
    if (!presa.tentativa || e.restauracao_tentativa !== presa.tentativa) return { resposta: 'nada' };
    if (presa.modo === 'incerta') {
      return { gravar: [['restaurando', '0'], ['restaurar_solicitado', '1'], ['restore_erro', '']], resposta: 'voltou_para_a_fila' };
    }
    const motivo = String(presa.motivo || 'a restauração não terminou — peça de novo se precisar').slice(0, 500);
    return { gravar: [['restaurando', '0'], ['restore_erro', motivo]], resposta: 'liberou' };
  });
}

/**
 * O FIM da carga (EDGE-R1-97), DENTRO da transação dela (antes do commit): a data, o total, o erro limpo e `restaurando = 0`
 * entram juntos com os dados — ou nada entra. Antes a data era gravada depois do commit, e a falha só dela (ou de soltar a marca)
 * dava a restauração por falha com os dados já confirmados.
 */
export async function gravarOResultado(client, { em, total }) {
  await gravarNoEstado(client, [
    ['restaurado_em', em],
    ['restore_progresso', String(total)],
    ['restore_erro', ''],
    ['restaurando', '0'],
  ]);
}
