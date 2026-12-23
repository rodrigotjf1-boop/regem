import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { Client, Pool } from 'pg';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DE DESEMPENHO, RODADA 1 (05/12/2026) — frente C: o servidor da loja (`edge/sync-daemon.mjs`).
//  • DES-R1-03: o reenvio da fila (as linhas que esperavam o pai na nuvem) gravava UMA escrita por linha na `sync_fila` — mil
//    confirmações eram mil `delete`. Agora uma escrita por grupo e por resposta, com as mesmas regras (a confirmada sai, a que
//    ainda espera ganha uma tentativa, a da 50ª vira 'reenvio_esgotado', a que não existe mais aqui sai).
//  • DES-R1-04: as linhas pelos ids comparavam o `id` convertido em texto — a tabela inteira lida a cada lote. Agora no tipo da
//    coluna (`= any($1::uuid[])`, a chave primária); outro tipo segue pelo texto (`edge/sync-consultas.mjs`).
//  • DES-R1-20: a batida de saúde contava as impressões com `filter` sobre o histórico inteiro. Agora o `where` restringe às
//    situações que entram nos contadores.
// As contagens são DETERMINÍSTICAS (nada de tempo): os comandos de escrita na fila contados pelo próprio Postgres (um gatilho POR
// COMANDO com a tabela de transição) e as linhas que o plano examina (`explain analyze`). A equivalência confere o resultado.
// Prova no código antigo: `SYNC_DAEMON_DO_TESTE=<cópia antiga do daemon na mesma pasta>` — as contagens reprovam, a equivalência
// passa.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('desempenho-r1-daemon.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(180_000);

const RAIZ = join(__dirname, '..', '..', '..');
// SYNC_DAEMON_DO_TESTE: outra cópia do daemon NA MESMA pasta (a versão antiga, para provar que as contagens reprovam nela).
const DAEMON = process.env.SYNC_DAEMON_DO_TESTE || join(RAIZ, 'edge', 'sync-daemon.mjs');
const FUTURO = '2999-01-01T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff';

// O BANCO DA LOJA deste arquivo (V6, ERR-329/ERR-451): o daemon mexe no `sync_state` e na `sync_fila` (SEM empresa), e o teste põe
// um gatilho de contagem na `sync_fila` — no banco DIVIDIDO do CI isso atravessaria as outras specs. Um banco novo com as
// migrations do instalador, como o do `descarga-r3.spec`.
const APLICAR = join(RAIZ, 'scripts', 'apply-all-local.mjs');
const NOME_LOJA = `regem_des_r1_c_${process.pid}_${Date.now()}`;
const URL_LOJA = URL_PG
  ? (() => {
      const u = new URL(URL_PG);
      u.pathname = `/${NOME_LOJA}`;
      return u.toString();
    })()
  : '';
let lojaCriada = false;

async function noBancoGeral(sql: string) {
  const c = new Client({ connectionString: URL_PG });
  await c.connect();
  try {
    await c.query(sql);
  } finally {
    await c.end();
  }
}

if (URL_PG) {
  beforeAll(async () => {
    await noBancoGeral(`create database "${NOME_LOJA}"`);
    lojaCriada = true;
    const mig = await new Promise<{ codigo: number; saida: string }>((resolve) => {
      const p = spawn(process.execPath, [APLICAR], {
        env: { ...process.env, DATABASE_URL: URL_LOJA, EDGE_MODE: 'true' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let saida = '';
      p.stdout.on('data', (d) => (saida += d));
      p.stderr.on('data', (d) => (saida += d));
      p.on('close', (codigo) => resolve({ codigo: codigo ?? -1, saida }));
    });
    if (mig.codigo !== 0) throw new Error(`as migrations do banco da loja falharam:\n${mig.saida.slice(-2000)}`);
  }, 300_000);

  afterAll(async () => {
    if (lojaCriada) await noBancoGeral(`drop database if exists "${NOME_LOJA}" with (force)`).catch(() => undefined);
  });
}

// edge/sync-consultas.mjs é ESM puro (constantes e funções sem import); o jest roda em CommonJS. Avalia o arquivo como texto —
// é exatamente o SQL que o daemon usa.
type Consultas = {
  SQL_CONTAGEM_DA_IMPRESSAO: string;
  SQL_TIPO_DO_ID: string;
  consultaDasLinhasPorId: (tabela: string, tipo: string | null, ids: string[]) => { texto: string; valores: any[] };
};
function carregarConsultas(): Consultas {
  const fonte = readFileSync(join(RAIZ, 'edge', 'sync-consultas.mjs'), 'utf8');
  const nomes = [...fonte.matchAll(/^export (?:const|function) (\w+)/gm)].map((m) => m[1]);
  const corpo = fonte.replace(/^export (const|function) /gm, '$1 ') + `\nreturn { ${nomes.join(', ')} };`;
  return new Function(corpo)();
}

// O SQL de ANTES (main e2c1464b), como controle do plano.
const ANTES_LINHAS_POR_ID = (tabela: string) => `select * from "${tabela}" where "id"::text = any($1::text[])`;
const ANTES_CONTAGEM_DA_IMPRESSAO =
  "select count(*) filter (where status='erro')::int erros, count(*) filter (where status in ('pendente','enviando'))::int pend from impressao_job";

// Os nós do plano sobre a tabela e as linhas que eles EXAMINAM (as devolvidas + as descartadas pelo filtro), vezes as voltas.
function nosDaTabela(plano: any, tabela: string): any[] {
  const nos: any[] = [];
  const andar = (n: any) => {
    if (n?.['Relation Name'] === tabela) nos.push(n);
    for (const f of n?.Plans ?? []) andar(f);
  };
  andar(plano?.[0]?.Plan);
  return nos;
}
/** Os índices que aparecem em qualquer nó do plano. */
function indicesDoPlano(plano: any): string[] {
  const out: string[] = [];
  const andar = (n: any) => {
    if (n?.['Index Name']) out.push(n['Index Name']);
    for (const f of n?.Plans ?? []) andar(f);
  };
  andar(plano?.[0]?.Plan);
  return out;
}
const linhasExaminadas = (nos: any[]) =>
  nos.reduce(
    (s, n) =>
      s + ((n['Actual Rows'] ?? 0) + (n['Rows Removed by Filter'] ?? 0) + (n['Rows Removed by Index Recheck'] ?? 0)) * (n['Actual Loops'] ?? 1),
    0,
  );

type Nuvem = { srv: Server; envios: any[][]; batidas: any[]; url: string };

/** Nuvem falsa: `push(lotes)` decide a resposta do envio; `faltam(corpo)` a da conferência por id. */
async function nuvemFalsa(
  op: { push?: (lotes: any[]) => { status: number; corpo: any }; faltam?: (corpo: any) => string[] } = {},
): Promise<Nuvem> {
  const envios: any[][] = [];
  const batidas: any[] = [];
  const srv = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      const caminho = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/api\/v1/, '');
      const json = (status: number, corpo: any) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(corpo));
      };
      let corpo: any = {};
      try {
        corpo = JSON.parse(b || '{}');
      } catch {
        /* corpo não-JSON */
      }
      if (caminho === '/sync/push') {
        const lotes = corpo.lotes ?? [];
        envios.push(lotes);
        const r = op.push?.(lotes) ?? { status: 201, corpo: { resultado: {} } };
        return json(r.status, { serverTime: new Date().toISOString(), ...r.corpo });
      }
      if (caminho === '/sync/conferir-envio') return json(200, { faltam: op.faltam?.(corpo) ?? [], porAlvo: true });
      if (caminho === '/sync/pull') return json(200, { tabelas: {}, cursores: {} });
      if (caminho === '/edge/heartbeat') {
        batidas.push(corpo);
        return json(200, {});
      }
      if (caminho.startsWith('/edge/comandos')) return json(200, []);
      return json(200, {});
    });
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
  return { srv, envios, batidas, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1` };
}

function rodarDaemon(modo: '--descarregar' | '--um-ciclo', cloud: string, extra: Record<string, string> = {}): Promise<{ codigo: number; saida: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [DAEMON, modo], {
      env: {
        ...process.env,
        EDGE_DATABASE_URL: URL_LOJA,
        DATABASE_URL: URL_LOJA,
        CLOUD_API: cloud,
        SYNC_TOKEN: 'token-do-servidor',
        SYNC_FETCH_RETRIES: '1',
        EDGE_UNIDADE_ID: '',
        ...extra,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let saida = '';
    p.stdout.on('data', (d) => (saida += d));
    p.stderr.on('data', (d) => (saida += d));
    const prazo = setTimeout(() => p.kill(), 150_000);
    p.on('close', (codigo) => {
      clearTimeout(prazo);
      resolve({ codigo: codigo ?? -1, saida });
    });
  });
}

const idsDaTabela = (lotes: any[], tabela: string): string[] =>
  lotes.filter((l: any) => l.tabela === tabela).flatMap((l: any) => (l.linhas ?? []).map((x: any) => String(x.id)));

descrever('desempenho do servidor da loja — rodada 1 (DES-R1-03, 04 e 20)', () => {
  const pool = new Pool({ connectionString: URL_LOJA || undefined });
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  let empresa = '';
  const sql = carregarConsultas();

  beforeAll(async () => {
    empresa = (await q(`insert into empresa (nome) values ('Teste desempenho R1 do servidor da loja') returning id`))[0].id;
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    // Sem reconciliação pós-atualização em curso (o envio não espera nenhuma tabela).
    await q(`delete from sync_state where chave = 'reconciliacao'`);
    await q(`insert into sync_state (chave, valor) values ('reconciliacao_pos_1_29_v1', 'feito') on conflict (chave) do update set valor = excluded.valor`);
    // A CONTAGEM das escritas na fila: um gatilho POR COMANDO (com a tabela de transição) anota cada `delete`/`update` que tocou
    // linhas da categoria — quantas linhas e de que tipo. É o Postgres contando os comandos que o daemon mandou.
    await q(`create table if not exists zz_escritas_da_fila (op text not null, tipos text, linhas int not null)`);
    await q(`create or replace function zz_conta_escrita_da_fila() returns trigger language plpgsql as $f$
             begin
               insert into zz_escritas_da_fila (op, tipos, linhas)
               select tg_op, string_agg(distinct v.tipo, ','), count(*)::int
                 from velhas v where v.tabela = 'categoria_produto'
               having count(*) > 0;
               return null;
             end
             $f$`);
    await q(`create trigger zz_conta_del after delete on sync_fila referencing old table as velhas
               for each statement execute function zz_conta_escrita_da_fila()`);
    await q(`create trigger zz_conta_upd after update on sync_fila referencing old table as velhas
               for each statement execute function zz_conta_escrita_da_fila()`);
  });

  afterAll(async () => {
    await pool.end();
  });

  // Cada execução: todas as tabelas com o cursor do envio no fim (nada sobe pelo cursor — só o reenvio e a conferência levam).
  const cursoresNoFim = async () => {
    await q(`delete from sync_state where chave like 'push\\_%' or chave in ('sync_falhando_desde', 'relogio_desvio_s')`);
    await q(
      `insert into sync_state (chave, valor)
       select 'push_' || t.table_name, $1 from (select distinct table_name from information_schema.columns
                                                where table_schema = current_schema() and column_name = 'tenant_id') t
       union all
       select 'push_' || t.table_name || '__id', 'ffffffff-ffff-ffff-ffff-ffffffffffff'
         from (select distinct table_name from information_schema.columns
                where table_schema = current_schema() and column_name = 'tenant_id') t
       on conflict (chave) do update set valor = excluded.valor`,
      [FUTURO],
    );
  };
  const categorias = async (prefixo: string, n: number, tenant = empresa): Promise<string[]> =>
    (await q(`insert into categoria_produto (tenant_id, nome) select $1, $2 || ' ' || g from generate_series(1, $3::int) g returning id`, [
      tenant, `${prefixo} ${randomUUID().slice(0, 8)}`, n,
    ])).map((x: any) => String(x.id));
  const naFila = async (tipo: string, itens: { id: string; tentativas: number; conteudo?: any }[]) =>
    q(
      `insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas)
       select $1, 'categoria_produto', x.id, x.conteudo, x.t from unnest($2::uuid[], $3::int[], $4::jsonb[]) as x(id, t, conteudo)`,
      [tipo, itens.map((x) => x.id), itens.map((x) => x.tentativas), itens.map((x) => JSON.stringify(x.conteudo ?? {}))],
    );
  const filaDaCategoria = async () =>
    q(`select tipo, registro_id::text as id, tentativas, conteudo from sync_fila where tabela = 'categoria_produto' order by tipo, registro_id`);
  const escritas = async () =>
    (await q(`select count(*)::int as escritas, coalesce(sum(linhas), 0)::int as linhas from zz_escritas_da_fila`))[0] as {
      escritas: number;
      linhas: number;
    };

  beforeEach(async () => {
    await q(`delete from sync_fila where tabela = 'categoria_produto'`);
    await cursoresNoFim();
    await q(`truncate zz_escritas_da_fila`);
  });

  // ───────────────────────────── DES-R1-03 — o reenvio da fila confirmada ─────────────────────────────

  it('DES-R1-03 (contagem): mil confirmações no reenvio = 5 escritas na fila (uma por bloco de 200), não mil', async () => {
    const ids = await categorias('Reenvio mil', 1000);
    await naFila('reenvio', ids.map((id) => ({ id, tentativas: 0 })));
    await q(`truncate zz_escritas_da_fila`);
    const nuvem = await nuvemFalsa();
    try {
      const r = await rodarDaemon('--um-ciclo', nuvem.url);
      expect(r.saida).toMatch(/sync ok/);
      const comCategoria = nuvem.envios.filter((l) => idsDaTabela(l, 'categoria_produto').length);
      const enviados = comCategoria.flatMap((l) => idsDaTabela(l, 'categoria_produto'));
      expect(comCategoria).toHaveLength(5); // os mesmos cinco envios de 200
      expect(enviados).toHaveLength(1000);
      expect(new Set(enviados)).toEqual(new Set(ids));
      expect(await filaDaCategoria()).toEqual([]); // a fila terminou vazia
      // antes: { escritas: 1000, linhas: 1000 } — um `delete` por confirmação
      expect(await escritas()).toEqual({ escritas: 5, linhas: 1000 });
    } finally {
      nuvem.srv.close();
    }
  });

  // O cenário misto: confirmadas, as que ainda esperam o pai (tentativa + 1), as da 50ª (viram 'reenvio_esgotado' — uma já tinha a
  // marca de antes), as que não existem mais aqui, e linhas de outros tipos que nada tem a ver. Blocos de 50 linhas.
  let escritasDoMisto: { escritas: number; linhas: number } | null = null;
  let enviosDoMisto = 0;
  it('DES-R1-03 (equivalência): o cenário misto termina com a mesma fila — tentativas de cada linha, esgotadas, sem origem e o resto intacto', async () => {
    const confirmadas = await categorias('Misto confirmada', 200);
    const esperam = await categorias('Misto espera', 40);
    const esgotam = await categorias('Misto esgota', 5);
    const semOrigem = Array.from({ length: 20 }, () => randomUUID()); // na fila, sem a linha aqui
    const tentativasQueEsperam = esperam.map((_, i) => (i === esperam.length - 1 ? 48 : i)); // 0..38 e 48 (a 49ª ainda espera)
    await naFila('reenvio', [
      ...confirmadas.map((id, i) => ({ id, tentativas: i % 7 })),
      ...esperam.map((id, i) => ({ id, tentativas: tentativasQueEsperam[i] })),
      ...esgotam.map((id) => ({ id, tentativas: 49 })),
      ...semOrigem.map((id) => ({ id, tentativas: 3 })),
    ]);
    const outraEsgotada = randomUUID();
    const outraRecusada = randomUUID();
    await naFila('reenvio_esgotado', [
      { id: esgotam[0], tentativas: 50, conteudo: { velha: true } }, // a marca de antes da mesma linha: é trocada
      { id: outraEsgotada, tentativas: 50, conteudo: { outra: 1 } },
    ]);
    await naFila('recusada', [{ id: outraRecusada, tentativas: 1, conteudo: { recusada: true } }]);
    await q(`truncate zz_escritas_da_fila`);
    const pendentes = new Set([...esperam, ...esgotam]);
    const nuvem = await nuvemFalsa({
      push: (lotes) => {
        const doLote = idsDaTabela(lotes, 'categoria_produto');
        if (!doLote.length) return { status: 201, corpo: { resultado: {} } };
        // A confirmação PARCIAL: a nuvem devolve em `pendentes` as que esperam o pai (e um id que não estava no lote — ignorado).
        const ainda = doLote.filter((id) => pendentes.has(id));
        return { status: 201, corpo: { resultado: { categoria_produto: { aplicadas: doLote.length - ainda.length, ignoradas: ainda.length, pendentes: [...ainda, randomUUID()] } } } };
      },
    });
    try {
      const r = await rodarDaemon('--um-ciclo', nuvem.url, { SYNC_PUSH_MAX_LINHAS: '50' });
      expect(r.saida).toMatch(/sync ok/);
      const comCategoria = nuvem.envios.filter((l) => idsDaTabela(l, 'categoria_produto').length);
      const enviados = comCategoria.flatMap((l) => idsDaTabela(l, 'categoria_produto'));
      // Cada linha que existe aqui subiu UMA vez; a que não existe mais, nunca.
      expect([...enviados].sort()).toEqual([...confirmadas, ...esperam, ...esgotam].sort());
      const esperado = [
        ...esperam.map((id, i) => ({ tipo: 'reenvio', id, tentativas: tentativasQueEsperam[i] + 1, conteudo: {} })),
        ...esgotam.map((id) => ({ tipo: 'reenvio_esgotado', id, tentativas: 49, conteudo: {} })),
        { tipo: 'reenvio_esgotado', id: outraEsgotada, tentativas: 50, conteudo: { outra: 1 } },
        { tipo: 'recusada', id: outraRecusada, tentativas: 1, conteudo: { recusada: true } },
      ].sort((a, b) => (a.tipo === b.tipo ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.tipo < b.tipo ? -1 : 1));
      expect(await filaDaCategoria()).toEqual(esperado);
      escritasDoMisto = await escritas();
      enviosDoMisto = comCategoria.length;
    } finally {
      nuvem.srv.close();
    }
  });

  it('DES-R1-03 (contagem): no cenário misto, no máximo 4 escritas por resposta (+1 das que não existem mais), não uma por linha', async () => {
    expect(escritasDoMisto).not.toBeNull();
    expect(enviosDoMisto).toBe(5); // 245 linhas em blocos de 50
    // antes: 266 escritas — uma por linha mexida (200 confirmadas, 40 que esperam, 5 esgotadas, a marca velha trocada e 20 sem
    // origem); as 4 exclusões da marca velha que não existia nem contam (não mexem em linha)
    expect(escritasDoMisto!.escritas).toBeLessThanOrEqual(1 + 4 * enviosDoMisto);
    expect(escritasDoMisto!.linhas).toBe(200 + 40 + 5 + 1 + 20); // as mesmas linhas mexidas
  });

  it('DES-R1-03 (equivalência): a nuvem fora (503) deixa o bloco na fila do jeito que estava', async () => {
    const ids = await categorias('Reenvio 503', 30);
    await naFila('reenvio', ids.map((id) => ({ id, tentativas: 5 })));
    const nuvem = await nuvemFalsa({
      push: (lotes) => (idsDaTabela(lotes, 'categoria_produto').length ? { status: 503, corpo: { message: 'fora' } } : { status: 201, corpo: { resultado: {} } }),
    });
    try {
      await rodarDaemon('--um-ciclo', nuvem.url);
      expect(nuvem.envios.some((l) => idsDaTabela(l, 'categoria_produto').length)).toBe(true);
      expect(await filaDaCategoria()).toEqual(
        [...ids].sort().map((id) => ({ tipo: 'reenvio', id, tentativas: 5, conteudo: {} })),
      );
    } finally {
      nuvem.srv.close();
    }
  });

  // ───────────────────────────── DES-R1-04 — as linhas pelos ids ─────────────────────────────

  it('DES-R1-04 (varredura): o daemon não compara mais o id convertido em texto — busca pelo `sync-consultas.mjs`', () => {
    const fonte = readFileSync(DAEMON, 'utf8');
    // antes: 3 (o reenvio, a conferência do insumo e a das outras tabelas)
    expect(fonte.match(/::text = any\(\$1::text\[\]\)/g) ?? []).toHaveLength(0);
    expect(/consultaDasLinhasPorId/.test(fonte)).toBe(true); // (booleano: falhando, não despeja o daemon inteiro)
  });

  it('DES-R1-04 (equivalência): a conferência por id reenvia as linhas que faltam — no cadastro e no insumo (a fotografia)', async () => {
    const cats = await categorias('Conferência', 3);
    const insumos: string[] = [];
    for (const n of ['A', 'B']) {
      insumos.push(
        (await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, $2, 'un', 10) returning id`, [
          empresa, `Insumo conferência ${n} ${randomUUID().slice(0, 6)}`,
        ]))[0].id,
      );
    }
    const faltam = new Set([...cats, ...insumos]);
    const nuvem = await nuvemFalsa({ faltam: (c) => (c.ids ?? []).filter((id: string) => faltam.has(id)) });
    try {
      const r = await rodarDaemon('--descarregar', nuvem.url);
      expect(r.saida).not.toMatch(/descarregar FALHOU/);
      const todos = nuvem.envios.flat();
      expect(new Set(idsDaTabela(todos, 'categoria_produto'))).toEqual(new Set(cats));
      expect(new Set(idsDaTabela(todos, 'item_estoque'))).toEqual(new Set(insumos));
    } finally {
      nuvem.srv.close();
    }
  });

  it('DES-R1-04 (contagem e equivalência): 200 ids numa tabela de 30 mil linhas — o plano lê 200 pela chave primária, não a tabela inteira', async () => {
    const outra = (await q(`insert into empresa (nome) values ('Teste desempenho R1 — volume') returning id`))[0].id;
    await q(`insert into categoria_produto (tenant_id, nome) select $1, 'Volume ' || g from generate_series(1, 30000) g`, [outra]);
    await q(`analyze categoria_produto`);
    const ids: string[] = (await q(`select id::text as id from categoria_produto where tenant_id = $1 order by md5(id::text) limit 200`, [outra])).map((x: any) => x.id);
    const tipo = (await q(sql.SQL_TIPO_DO_ID, ['categoria_produto']))[0]?.udt_name;
    expect(tipo).toBe('uuid');
    const novo = sql.consultaDasLinhasPorId('categoria_produto', tipo, ids);
    const planoAntes = (await q(`explain (analyze, format json) ${ANTES_LINHAS_POR_ID('categoria_produto')}`, [ids]))[0]['QUERY PLAN'];
    // ERR-1796: 200 ids espalhados pelas ~450 páginas da tabela deixam os dois caminhos com custo quase igual — a varredura com a
    // lista em hash (Postgres 14+, custo ~920 no CI) × a leitura pela chave —, e a amostra do `analyze` decide: o plano NATURAL da
    // consulta nova oscilou três vezes no CI com as estatísticas em dia (nenhum `autoanalyze` no meio). O que a correção precisa
    // provar é que a CHAVE SERVE: com a varredura desligada só nesta transação, a consulta nova lê as 200 linhas pela chave
    // primária. O controle fica no plano natural: a coluna em texto não tem índice que sirva (com a varredura desligada, o
    // planejador poderia trocar por uma leitura do índice inteiro com filtro, que também examina a tabela toda).
    const conexao = await pool.connect();
    let planoNovo: any;
    try {
      await conexao.query('begin');
      await conexao.query('set local enable_seqscan = off');
      planoNovo = (await conexao.query(`explain (analyze, format json) ${novo.texto}`, novo.valores)).rows[0]['QUERY PLAN'];
    } finally {
      await conexao.query('rollback').catch(() => undefined);
      conexao.release();
    }
    const antes = nosDaTabela(planoAntes, 'categoria_produto');
    const depois = nosDaTabela(planoNovo, 'categoria_produto');
    // O controle (reproduz o achado): a coluna em texto varre a tabela inteira.
    expect(antes.some((n) => n['Node Type'] === 'Seq Scan')).toBe(true);
    expect(linhasExaminadas(antes)).toBeGreaterThanOrEqual(30000);
    // Agora: a chave primária serve — nenhuma varredura, só as 200 linhas pedidas, pelo índice da chave.
    expect(depois.some((n) => n['Node Type'] === 'Seq Scan')).toBe(false);
    expect(indicesDoPlano(planoNovo)).toContain('categoria_produto_pkey');
    expect(linhasExaminadas(depois)).toBe(200);

    // Equivalência campo a campo, com as bordas: maiúscula, lixo, id que não existe, repetido, vazio e a lista vazia.
    const bordas = [...ids.slice(0, 20), ids[0].toUpperCase(), 'abc', '', randomUUID(), ids[1], `{${ids[2]}}`];
    for (const lista of [ids, bordas, [] as string[]]) {
      const c = sql.consultaDasLinhasPorId('categoria_produto', tipo, lista);
      const porTexto = (await q(`${ANTES_LINHAS_POR_ID('categoria_produto')} order by id`, [lista])).map((x: any) => JSON.stringify(x));
      const pelaChave = (await q(`${c.texto} order by id`, c.valores)).map((x: any) => JSON.stringify(x));
      expect(pelaChave).toEqual(porTexto);
    }
  });

  it('DES-R1-04 (equivalência): tabela com id de outro tipo segue pelo texto; sem a tabela, nenhum tipo', async () => {
    await q(`create table if not exists zz_des1c_id_texto (id text primary key, nome text)`);
    const u = randomUUID();
    await q(`insert into zz_des1c_id_texto (id, nome) values ('a1', 'texto'), ($1, 'uuid em texto'), ($2, 'uuid maiúsculo') on conflict do nothing`, [u, u.toUpperCase()]);
    const tipo = (await q(sql.SQL_TIPO_DO_ID, ['zz_des1c_id_texto']))[0]?.udt_name;
    expect(tipo).toBe('text');
    expect(await q(sql.SQL_TIPO_DO_ID, ['zz_tabela_que_nao_existe'])).toEqual([]);
    for (const tipoDaConsulta of [tipo, null]) {
      const lista = ['a1', u, u.toUpperCase(), 'zz'];
      const c = sql.consultaDasLinhasPorId('zz_des1c_id_texto', tipoDaConsulta, lista);
      expect(c.texto).toBe(ANTES_LINHAS_POR_ID('zz_des1c_id_texto')); // o caminho compatível é o de antes
      const porTexto = await q(`${ANTES_LINHAS_POR_ID('zz_des1c_id_texto')} order by id`, [lista]);
      expect(await q(`${c.texto} order by id`, c.valores)).toEqual(porTexto);
      expect(porTexto).toHaveLength(3);
    }
  });

  // ───────────────────────────── DES-R1-20 — a contagem de impressões da batida ─────────────────────────────

  it('DES-R1-20 (varredura): a batida conta as impressões pelo `sync-consultas.mjs` (com o `where` das situações)', () => {
    const fonte = readFileSync(DAEMON, 'utf8');
    // antes: 1 — o `filter` sobre a tabela inteira (booleanos e listas: falhando, não despeja o daemon inteiro)
    expect(fonte.match(/count\(\*\) filter \(where status='erro'\)/g) ?? []).toHaveLength(0);
    expect(/SQL_CONTAGEM_DA_IMPRESSAO/.test(fonte)).toBe(true);
    expect(sql.SQL_CONTAGEM_DA_IMPRESSAO).toMatch(/where status in \('erro', 'pendente', 'enviando'\)/);
  });

  it('DES-R1-20 (equivalência): a batida leva os mesmos erros e pendentes, com o histórico de impressos ao lado', async () => {
    await q(
      `insert into impressao_job (tenant_id, conteudo, status)
       select $1, 'via ' || g, case when g <= 60 then 'impresso' when g <= 70 then 'erro' when g <= 100 then 'pendente' else 'enviando' end
         from generate_series(1, 112) g`,
      [empresa],
    );
    const nuvem = await nuvemFalsa();
    try {
      const r = await rodarDaemon('--um-ciclo', nuvem.url);
      expect(r.saida).toMatch(/sync ok/);
      const saude = nuvem.batidas.filter((b) => b.comSaude && b.saude).pop()?.saude;
      expect(saude?.impressaoErros).toBe(10);
      expect(saude?.impressaoPendentes).toBe(42);
    } finally {
      nuvem.srv.close();
    }
  });

  it('DES-R1-20 (contagem e equivalência): com 20 mil impressos no histórico, o agregado recebe só as 52 que conta', async () => {
    const outra = (await q(`insert into empresa (nome) values ('Teste desempenho R1 — impressões') returning id`))[0].id;
    await q(`insert into impressao_job (tenant_id, conteudo, status) select $1, 'via antiga ' || g, 'impresso' from generate_series(1, 20000) g`, [outra]);
    await q(`analyze impressao_job`);
    const contar = await q(`select count(*)::int as n from impressao_job where status in ('erro', 'pendente', 'enviando')`);
    expect(contar).toEqual([{ n: 52 }]); // as do teste anterior: 10 erros, 42 pendentes ou enviando
    const planoAntes = (await q(`explain (analyze, format json) ${ANTES_CONTAGEM_DA_IMPRESSAO}`))[0]['QUERY PLAN'];
    const planoNovo = (await q(`explain (analyze, format json) ${sql.SQL_CONTAGEM_DA_IMPRESSAO}`))[0]['QUERY PLAN'];
    // O controle (reproduz o achado): o histórico inteiro chega ao agregado.
    expect(linhasExaminadas(nosDaTabela(planoAntes, 'impressao_job'))).toBeGreaterThanOrEqual(20112);
    // Agora: só as situações que entram nos contadores — pelo índice parcial da mig 555. Sem ele, o Postgres 16 (CI) e o 17 (a
    // loja e a nuvem) liam as 20.112 linhas mesmo com o `where` (o 1º CI do PR #1663 reprovou assim); só o 18, com o "skip
    // scan" no `idx_impressao_status (tenant_id, status)`, chegava a 52 sem o índice.
    expect(indicesDoPlano(planoNovo)).toContain('idx_impressao_situacao_viva');
    expect(linhasExaminadas(nosDaTabela(planoNovo, 'impressao_job'))).toBe(52);
    // O mesmo resultado.
    const antes = (await q(ANTES_CONTAGEM_DA_IMPRESSAO))[0];
    const depois = (await q(sql.SQL_CONTAGEM_DA_IMPRESSAO))[0];
    expect(depois).toEqual(antes);
    expect(depois).toEqual({ erros: 10, pend: 42 });
  });
});
