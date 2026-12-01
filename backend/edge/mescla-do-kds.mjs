// O "VISTO" DO CARTÃO E O "CIENTE" DO AVISO SE MESCLAM, COLUNA A COLUNA (auditoria do KDS, rodada 2 — KDS-R1-18 e R1-28).
//
// São marcas que alguém deu numa tela de UM lado; o sync é última-escrita-vence pela linha e os relógios são diferentes:
//  • o Visto do cancelamento dado aqui às 10h01 sumia quando a cópia da nuvem (o mesmo cancelamento, sem Visto, 10h02) descia
//    pela data — o cartão cancelado reaparecia na janela da cozinha. O VISTO MAIS NOVO vence; o vazio nunca apaga um Visto;
//  • dois "Ciente" do mesmo aviso (Ana aqui, Bia na nuvem) convergiam para o da linha mais nova. O PRIMEIRO "Ciente" vence nos
//    dois lados, e o vazio nunca apaga um "Ciente".
//  • NA MESMA HORA (rodada 3 — KDS-R1-18 e R1-28): Ana e Bia confirmando no mesmo milissegundo, cada ponta ficava com o seu
//    nome para sempre. O desempate é uma CHAVE estável de quem confirmou, comparada byte a byte (`collate "C"`, igual em
//    qualquer instalação): no Ciente vence a MENOR (quem/nome/KDS), no Visto a MAIOR (o nome). A hora conta até o
//    milissegundo — o que viaja pelo sync (JSON) não leva os microssegundos.
//  • A ALTERAÇÃO DO PEDIDO (rodada 3 — KDS-R3-02): sem internet a Chapa terminou a parte dela às 10h01 e o cartão passou à
//    Montagem; na nuvem, a alteração do pedido marcou o mesmo cartão às 10h02 (`obs = 'ALTERADO'`, `alterado_em`). A cópia
//    com a passagem vencia a linha inteira e levava o aviso embora nos dois lados — a cozinha não via mais a mudança. A
//    alteração MAIS NOVA fica (o vazio nunca apaga), com a etiqueta "ALTERADO", seja qual for a cópia que venceu a linha.
//  • A DATA DA LINHA (rodada 3, V66): a cópia que vence pela regra (passagem, cancelado) mesmo MAIS VELHA não leva a data
//    daqui para trás — fica a MAIOR. Senão o que esta ponta mudou e ainda não subiu podia ficar atrás do cursor do envio.
// No upsert, cada coluna dessas escolhe o lado (`valorMescladoDoKds` — as expressões leem a linha ANTES da gravação); quando a
// linha inteira não é gravada (a cópia da nuvem perdeu), `sqlMesclaDoKds` grava só essas colunas. A mesma regra na nuvem
// (sync.service, `valorMescladoDoKds` e `mesclarMarcasDoKds`).
//
// RODADA 4 (30/11/2026):
//  • O RECIBO DO VISTO POR EVENTO (KDS-R1-02, mig 536): o Visto leva o evento que a tela confirmou (`visto_evento`:
//    'alteracao' | 'cancelado') e a revisão (`visto_revisao`: a hora da alteração confirmada). As quatro colunas andam juntas;
//    vence o recibo do evento MAIS NOVO — o do cancelamento sobre o de uma alteração; entre duas alterações, a de revisão mais
//    nova; na mesma revisão, o Visto mais novo e, na mesma hora, a maior chave. Antes vencia só a hora do Visto: o Visto das
//    21h19 (relógio da loja sem conexão) da alteração das 21h14 cobria a alteração/o cancelamento das 21h17 da nuvem. Sem as
//    colunas (a tabela daqui ainda sem a 536, ou a chamada sem as colunas), a regra de antes.
//  • O TEMPO DE PREPARO ANDA COM A ALTERAÇÃO (KDS-R4-05): a alteração recalcula o prazo do cartão; ele fica com a alteração
//    mais nova, seja qual for a cópia que venceu a linha.
//  • O COMEÇO DO PREPARO É O PRIMEIRO (KDS-R4-02): `iniciado_em` fica com o MAIS CEDO das duas cópias (o vazio nunca apaga).
//  • O CARTÃO SEM NENHUM ITEM VIVO É CANCELADO NA MESCLA (KDS-R4-03): `sqlCancelarCartoesSemItens`, o MESMO texto do envio.
//
// A conexão do daemon abre com `regem.sync=on`: o gatilho de `updated_at` não troca a data, então a linha não volta a subir.

// Os grupos de colunas que andam juntos: a 1ª é a marca que decide.
const GRUPOS = {
  alerta_kds: [['ciente_em', 'ciente_por_id', 'ciente_por_nome', 'ciente_kds_id']],
  producao_pedido: [
    ['visto_em', 'visto_por'],
    ['alterado_em', 'obs'],
    ['iniciado_em'],
  ],
};
// As colunas que entram no grupo quando a tabela de destino as tem (rodada 4 — a mig 536 e o tempo do cartão): sem elas, o grupo
// de antes, com a regra de antes.
const EXTRAS = { visto_em: ['visto_evento', 'visto_revisao'], alterado_em: ['tempo_preparo_min'] };
const TIPO = {
  ciente_em: 'timestamptz',
  ciente_por_id: 'uuid',
  ciente_kds_id: 'uuid',
  visto_em: 'timestamptz',
  visto_revisao: 'timestamptz',
  alterado_em: 'timestamptz',
  iniciado_em: 'timestamptz',
  tempo_preparo_min: 'integer',
};
const nomeSeguro = (t) => `"${String(t).replace(/"/g, '""')}"`;

// A hora até o milissegundo e a chave do desempate de cada marca (as duas pontas usam o MESMO texto — sync.service).
const ms = (expr) => `date_trunc('milliseconds', ${expr})`;
const chaveDoCiente = (t) => `(concat_ws('|', ${t}.ciente_por_id::text, ${t}.ciente_por_nome, ${t}.ciente_kds_id::text) collate "C")`;
const chaveDoVisto = (t) => `(coalesce(${t}.visto_por, '') collate "C")`;
/** O recibo do Visto (rodada 4): o evento (cancelado > alteração), a revisão (a do Visto de antes da 536 é a hora dele), a hora, quem. */
const reciboDoVisto = (t) =>
  `(case ${t}.visto_evento when 'cancelado' then 2 else 1 end, ${ms(`coalesce(${t}.visto_revisao, ${t}.visto_em)`)}, ${ms(`${t}.visto_em`)}, ${chaveDoVisto(t)})`;

/** `a` (com a marca) fica no lugar de `b`? O primeiro Ciente; na mesma hora, a menor chave. */
const cienteDeAVence = (a, b) =>
  `(${a}.ciente_em is not null and (${b}.ciente_em is null or ${ms(`${a}.ciente_em`)} < ${ms(`${b}.ciente_em`)}` +
  ` or (${ms(`${a}.ciente_em`)} = ${ms(`${b}.ciente_em`)} and ${chaveDoCiente(a)} < ${chaveDoCiente(b)})))`;
/** O Visto mais novo; na mesma hora, a maior chave. Com o evento (mig 536), o recibo do evento mais novo. */
const vistoDeAVence = (a, b, comEvento = false) =>
  comEvento
    ? `(${a}.visto_em is not null and (${b}.visto_em is null or ${reciboDoVisto(a)} > ${reciboDoVisto(b)}))`
    : `(${a}.visto_em is not null and (${b}.visto_em is null or ${ms(`${a}.visto_em`)} > ${ms(`${b}.visto_em`)}` +
      ` or (${ms(`${a}.visto_em`)} = ${ms(`${b}.visto_em`)} and ${chaveDoVisto(a)} > ${chaveDoVisto(b)})))`;
/** A alteração mais nova (a mesma hora é a mesma alteração). */
const alteracaoDeAVence = (a, b) => `(${a}.alterado_em is not null and (${b}.alterado_em is null or ${a}.alterado_em > ${b}.alterado_em))`;
/** O começo do preparo mais cedo (até o milissegundo). */
const inicioDeAVence = (a, b) => `(${a}.iniciado_em is not null and (${b}.iniciado_em is null or ${ms(`${a}.iniciado_em`)} < ${ms(`${b}.iniciado_em`)}))`;

/** As colunas EXTRAS do grupo que a tabela de destino tem (`cols` = as colunas dela; sem `cols`, nenhuma — a regra de antes). */
const extrasDe = (grupo, cols) => {
  const ex = EXTRAS[grupo[0]] ?? [];
  return cols && ex.length && ex.every((c) => cols.has(c)) ? ex : [];
};

/** A expressão do SET para a coluna `k` (null = a regra de sempre, o valor da nuvem). `cols` = as colunas da tabela daqui. */
export function valorMescladoDoKds(tabela, k, cols) {
  const t = nomeSeguro(tabela);
  const c = nomeSeguro(k);
  if (tabela === 'producao_pedido' && k === 'updated_at') return `greatest(${t}.${c}, excluded.${c})`;
  const grupo = (GRUPOS[tabela] ?? []).find((g) => g.includes(k) || extrasDe(g, cols).includes(k));
  if (!grupo) return null;
  if (tabela === 'alerta_kds') return `case when not ${cienteDeAVence('excluded', t)} and ${t}.ciente_em is not null then ${t}.${c} else excluded.${c} end`;
  if (grupo[0] === 'visto_em') {
    const comEvento = extrasDe(grupo, cols).length > 0;
    return `case when not ${vistoDeAVence('excluded', t, comEvento)} and ${t}.visto_em is not null then ${t}.${c} else excluded.${c} end`;
  }
  // O começo do preparo: o mais cedo das duas cópias (`least` ignora o vazio).
  if (grupo[0] === 'iniciado_em') return `case when ${inicioDeAVence(t, 'excluded')} then ${t}.${c} else excluded.${c} end`;
  // A alteração: a hora mais nova (e o tempo de preparo que ela calculou); a etiqueta "ALTERADO" daqui não some pela cópia sem
  // etiqueta (o motivo do cancelamento, que também mora em `obs`, vem na cópia que venceu e fica).
  if (k !== 'obs') return `case when ${alteracaoDeAVence(t, 'excluded')} then ${t}.${c} else excluded.${c} end`;
  return `case when excluded.${c} is null and ${t}.${c} = 'ALTERADO' then ${t}.${c} else excluded.${c} end`;
}

/**
 * O UPDATE que grava só as marcas que vencem nas linhas que desceram e que o upsert não regravou (null = nada a fazer). Só os
 * grupos que TODAS as linhas trouxeram por inteiro, e só as linhas com alguma marca preenchida. `cols` = as colunas da tabela
 * daqui (as extras da rodada 4 entram só se ela as tem; a linha que não as trouxe conta como vazia — o Visto de antes da 536).
 */
export function sqlMesclaDoKds(tabela, rows, cols) {
  const tem = (r, c) => Object.prototype.hasOwnProperty.call(r, c);
  const linhas = (rows ?? []).filter((r) => r && r.id != null);
  const grupos = (GRUPOS[tabela] ?? [])
    .filter((g) => (!cols || g.every((c) => cols.has(c))) && linhas.length && linhas.every((r) => g.every((c) => tem(r, c))))
    // As extras do Visto entram mesmo sem vir na linha (o Visto de antes da 536 = sem o evento); as outras, só se vieram.
    .map((g) => [...g, ...extrasDe(g, cols).filter((c) => g[0] === 'visto_em' || linhas.every((r) => tem(r, c)))]);
  if (!grupos.length) return null;
  const com = linhas.filter((r) => grupos.some((g) => r[g[0]] != null));
  if (!com.length) return null;
  const colunasDe = grupos.flat();
  const values = [];
  const tuplas = com.map((r) => {
    values.push(String(r.id));
    const partes = [`$${values.length}::uuid`];
    for (const c of colunasDe) {
      values.push(r[c] == null ? null : String(r[c] instanceof Date ? r[c].toISOString() : r[c]));
      partes.push(`$${values.length}::${TIPO[c] ?? 'text'}`);
    }
    return `(${partes.join(', ')})`;
  });
  const t = nomeSeguro(tabela);
  // Cada grupo com a sua condição (a da nuvem vence a daqui); a linha entra se algum grupo vence.
  const vence = (g) =>
    g[0] === 'ciente_em'
      ? cienteDeAVence('v', 'x')
      : g[0] === 'visto_em'
        ? vistoDeAVence('v', 'x', g.includes('visto_evento'))
        : g[0] === 'iniciado_em'
          ? inicioDeAVence('v', 'x')
          : alteracaoDeAVence('v', 'x');
  const sets = grupos.flatMap((g) =>
    g.map((c) =>
      c === 'obs'
        ? `"obs" = case when ${vence(g)} and x.obs is null and v.obs = 'ALTERADO' then v.obs else x.obs end`
        : `${nomeSeguro(c)} = case when ${vence(g)} then v.${nomeSeguro(c)} else x.${nomeSeguro(c)} end`,
    ),
  );
  return {
    text: `update ${t} as x set ${sets.join(', ')}
             from (values ${tuplas.join(', ')}) as v(id, ${colunasDe.map(nomeSeguro).join(', ')})
            where x.id = v.id and (${grupos.map(vence).join(' or ')})`,
    values,
  };
}

/**
 * O CARTÃO QUE A MESCLA DEIXOU SEM NENHUM ITEM VIVO É CANCELADO (auditoria do KDS, rodada 4 — KDS-R4-03). Cartão com 2 itens:
 * sem internet a loja tirou o 1º e a nuvem o 2º — cada `aplicarAlteracaoNaCozinha` viu um item vivo e só marcou "Alterado";
 * depois do sync os DOIS estavam "removido" nas duas pontas e o cartão seguia em preparo, sem o "Cancelado" (no controle, a
 * 2ª retirada cancela o cartão). Depois de gravar os itens (ou o cartão) que chegaram, na MESMA transação, cada cartão
 * afetado passa pela regra da cozinha:
 *  • ainda em andamento (recebido, em preparo, pronto) e com itens AQUI — o cartão que chegou antes dos itens não é vazio;
 *  • nenhum item vivo (todos "removido");
 *  • AS LINHAS DO CARTÃO CHEGARAM: a alteração mais nova do cartão (`alterado_em`) é a do item mudado mais tarde (`mudou_em`) —
 *    a alteração marca o cartão e os itens com a MESMA hora. Com o cabeçalho de uma alteração que pôs um item e o item ainda
 *    na próxima página (ou o contrário), as horas não batem e o cartão espera a página seguinte.
 * O cancelamento é gravado UMA vez (a repetição não acha mais o cartão em andamento), com a hora da última retirada (a mesma
 * nas duas pontas) e a data de mudança de agora (o cancelamento sobe/desce também — V66). `ids` = os cartões; devolve o que
 * cancelou (a nuvem avisa as telas depois do commit; aqui, a fila do KDS relê a cada 30 s). O MESMO texto no envio
 * (sync.service, `sqlCancelarCartoesSemItens`).
 */
export function sqlCancelarCartoesSemItens(ids) {
  const lista = [...new Set((ids ?? []).filter((x) => x != null).map(String))];
  if (!lista.length) return null;
  return {
    text: `update producao_pedido p
              set status = 'cancelado', cancelado_em = coalesce(p.alterado_em, clock_timestamp()),
                  updated_at = greatest(p.updated_at, clock_timestamp())
            where p.id = any($1::uuid[])
              and p.status in ('recebido', 'preparo', 'pronto')
              and exists (select 1 from producao_pedido_item i where i.pedido_id = p.id)
              and not exists (select 1 from producao_pedido_item i where i.pedido_id = p.id and i.status <> 'removido')
              and date_trunc('milliseconds', p.alterado_em) is not distinct from
                  (select date_trunc('milliseconds', max(i.mudou_em)) from producao_pedido_item i where i.pedido_id = p.id)
           returning p.id, p.tenant_id, p.unidade_id, p.setor_id, p.destino_equipamento_id, p.destino_tipo`,
    values: [lista],
  };
}
