import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { Client, Pool } from 'pg';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DE DESEMPENHO, RODADA 2 (05/12/2026) — frente B: o servidor da loja (`edge/sync-daemon.mjs`).
//  • DES-R1-26: a descarga (`--descarregar`) achava cada linha presa na fila (recusada, esgotada) comparando o `id` convertido em
//    texto — a tabela inteira lida por pendência (60 mil comandas). Agora pelo tipo da coluna (`linhasPorId`, a chave primária).
// As contagens são DETERMINÍSTICAS (nada de tempo): as linhas que o plano examina (`explain analyze`). A equivalência confere o
// resultado.
// Prova no código antigo: `SYNC_DAEMON_DO_TESTE=<cópia antiga do daemon na mesma pasta>` — as contagens reprovam, a equivalência
// passa.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('desempenho-r2-daemon.spec: sem TEST_PG_URL — a parte com banco foi PULADA');

jest.setTimeout(180_000);

const RAIZ = join(__dirname, '..', '..', '..');
// SYNC_DAEMON_DO_TESTE: outra cópia do daemon NA MESMA pasta (a versão antiga, para provar que as contagens reprovam nela).
const DAEMON = process.env.SYNC_DAEMON_DO_TESTE || join(RAIZ, 'edge', 'sync-daemon.mjs');
// O texto com fim de linha LF: no Windows (core.autocrlf) o checkout traz CRLF e os trechos se acham pelo `\n}\n` que fecha a função.
const FONTE_DAEMON = readFileSync(DAEMON, 'utf8').replace(/\r\n/g, '\n');
const FUTURO = '2999-01-01T00:00:00Z|ffffffff-ffff-ffff-ffff-ffffffffffff';

// O BANCO DA LOJA deste arquivo (V6, ERR-329/ERR-451): o daemon mexe no `sync_state` e na `sync_fila` (SEM empresa), o teste conta
// as transações do daemon e põe um gatilho que recusa o commit no `sync_state` — no banco DIVIDIDO do CI isso atravessaria as
// outras specs. Um banco novo com as migrations do instalador, como o do `descarga-r3.spec` e o do `desempenho-r1-daemon.spec`.
const APLICAR = join(RAIZ, 'scripts', 'apply-all-local.mjs');
const NOME_LOJA = `regem_des_r2_b_${process.pid}_${Date.now()}`;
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
  SQL_TIPO_DO_ID: string;
  consultaDasLinhasPorId: (tabela: string, tipo: string | null, ids: string[]) => { texto: string; valores: any[] };
};
function carregarConsultas(): Consultas {
  const fonte = readFileSync(join(RAIZ, 'edge', 'sync-consultas.mjs'), 'utf8');
  const nomes = [...fonte.matchAll(/^export (?:const|function) (\w+)/gm)].map((m) => m[1]);
  const corpo = fonte.replace(/^export (const|function) /gm, '$1 ') + `\nreturn { ${nomes.join(', ')} };`;
  return new Function(corpo)();
}

/** O texto de uma função do daemon, da assinatura até o `}` que a fecha no começo da linha. */
function corpoDaFuncao(fonte: string, assinatura: string): string {
  const i = fonte.indexOf(assinatura);
  if (i < 0) throw new Error(`sync-daemon.mjs mudou: não achei "${assinatura}"`);
  return fonte.slice(i, fonte.indexOf('\n}\n', i) + 2);
}

// ── DES-R1-26: a busca da linha presa na descarga ──────────────────────────────────────────────────────────────────────────

// O SQL de ANTES (main 96b14899), como controle do plano: o id convertido em texto, um por pendência.
const ANTES_BUSCA_DA_DESCARGA = (tabela: string) => `select * from "${tabela}" where "id"::text = $1`;

/**
 * A consulta que a descarga do DAEMON TESTADO usa para achar a linha presa, tirada do texto do arquivo — a contagem do plano reprova
 * na cópia antiga (que comparava o id em texto) e passa na nova (`linhasPorId` com o tipo do id, o SQL do `sync-consultas.mjs`).
 */
function buscaDaDescarga(fonte: string, sql: Consultas): (tabela: string, tipo: string | null, id: string) => { texto: string; valores: any[] } {
  const corpo = corpoDaFuncao(fonte, 'async function reprocessarFilaPresa(');
  if (/linhasPorId\(pool, tabela, await tipoDoId\(tabela\), \[id\]\)/.test(corpo)) {
    return (tabela, tipo, id) => sql.consultaDasLinhasPorId(tabela, tipo, [id]);
  }
  if (corpo.includes("where ${q('id')}::text = $1")) return (tabela, _tipo, id) => ({ texto: ANTES_BUSCA_DA_DESCARGA(tabela), valores: [id] });
  throw new Error('a busca da linha presa na descarga mudou — ajuste o teste');
}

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

// ── A nuvem falsa e o daemon de verdade ────────────────────────────────────────────────────────────────────────────────────

type Nuvem = { srv: Server; envios: any[][]; url: string };

/**
 * Nuvem falsa: `pull()` decide a resposta do recebimento; `aoAvisar(corpo, res)` roda ANTES de responder à telemetria (o daemon
 * espera por ela) e devolve true quando ele mesmo respondeu (ex.: derrubou a conexão). A restauração por arquivo não existe (404).
 */
async function nuvemFalsa(op: { pull?: () => any; aoAvisar?: (corpo: any, res: ServerResponse) => Promise<boolean | void> } = {}): Promise<Nuvem> {
  const envios: any[][] = [];
  const srv = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      const caminho = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/api\/v1/, '');
      const json = (status: number, corpo: any) => {
        if (res.writableEnded || res.destroyed) return;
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
        envios.push(corpo.lotes ?? []);
        return json(201, { serverTime: new Date().toISOString(), resultado: {} });
      }
      if (caminho === '/sync/conferir-envio') return json(200, { faltam: [], porAlvo: true });
      if (caminho === '/sync/pull') return json(200, op.pull?.() ?? { tabelas: {}, cursores: {} });
      if (caminho === '/sync/snapshot') return json(404, { statusCode: 404, message: 'sem arquivo de restauração no teste' });
      if (caminho === '/edge/telemetria') {
        Promise.resolve(op.aoAvisar?.(corpo, res))
          .then((respondeu) => {
            if (!respondeu) json(201, {});
          })
          .catch(() => json(500, {}));
        return;
      }
      if (caminho.startsWith('/edge/comandos')) return json(200, []);
      return json(200, {});
    });
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
  return { srv, envios, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1` };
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

describe('servidor da loja — rodada 2 de desempenho, sem banco (DES-R1-26)', () => {
  it('DES-R1-26 (varredura): a descarga acha a linha presa pela chave — `linhasPorId` com o tipo do id, nunca o id em texto', () => {
    const corpo = corpoDaFuncao(FONTE_DAEMON, 'async function reprocessarFilaPresa(');
    // antes: `select * from ${q(tabela)} where ${q('id')}::text = $1` — a tabela inteira por linha presa (booleanos: falhando, não
    // despeja o daemon inteiro)
    expect(corpo.includes('::text = $1')).toBe(false);
    expect(/linhasPorId\(pool, tabela, await tipoDoId\(tabela\), \[id\]\)/.test(corpo)).toBe(true);
    // No arquivo inteiro: nenhuma IGUALDADE com o `id` convertido em texto (a varredura do DES-R1-04 só procurava a forma
    // `::text = any($1::text[])` — a da descarga, `::text = $1`, escapou dela). A paginação por id em texto (`> $1`, `collate "C"`)
    // é outra coisa e fica.
    expect(/(\$\{q\('id'\)\}|"id")::text = /.test(FONTE_DAEMON)).toBe(false);
  });
});

// ── Com o banco da loja ────────────────────────────────────────────────────────────────────────────────────────────────────

descrever('desempenho do servidor da loja — rodada 2 (DES-R1-26)', () => {
  const pool = new Pool({ connectionString: URL_LOJA || undefined });
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const sql = carregarConsultas();
  let empresa = '';

  const gravarEstado = (chave: string, valor: string) =>
    q(`insert into sync_state (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor`, [chave, valor]);
  // Cada execução: todas as tabelas com o cursor do envio no fim (nada sobe pelo cursor — só o que o teste prepara).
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
  const categorias = async (prefixo: string, n: number): Promise<string[]> =>
    (await q(`insert into categoria_produto (tenant_id, nome) select $1, $2 || ' ' || g from generate_series(1, $3::int) g returning id`, [
      empresa, `${prefixo} ${randomUUID().slice(0, 8)}`, n,
    ])).map((x: any) => String(x.id));
  const naFila = async (tipo: string, itens: { id: string; tentativas: number; conteudo?: any }[]) =>
    q(
      `insert into sync_fila (tipo, tabela, registro_id, conteudo, tentativas)
       select $1, 'categoria_produto', x.id, x.conteudo, x.t from unnest($2::uuid[], $3::int[], $4::jsonb[]) as x(id, t, conteudo)`,
      [tipo, itens.map((x) => x.id), itens.map((x) => x.tentativas), itens.map((x) => JSON.stringify(x.conteudo ?? {}))],
    );
  const filaDaCategoria = async () =>
    q(`select tipo, registro_id::text as id, tentativas, conteudo from sync_fila where tabela = 'categoria_produto' order by tipo, registro_id`);

  beforeAll(async () => {
    empresa = (await q(`insert into empresa (nome) values ('Teste desempenho R2 do servidor da loja') returning id`))[0].id;
    await q(`create table if not exists sync_state (chave text primary key, valor text)`);
    // Sem reconciliação pós-atualização em curso e sem a semeadura da instalação nova (o envio não espera nenhuma tabela).
    await gravarEstado('reconciliacao_pos_1_29_v1', 'feito');
    await gravarEstado('push_instalacao_nova', 'feito');
  });

  afterAll(async () => {
    await pool.end();
  });

  beforeEach(async () => {
    await q(`delete from sync_fila where tabela = 'categoria_produto'`);
    await cursoresNoFim();
  });

  // ───────────────────────────── DES-R1-26 — a descarga das linhas presas ─────────────────────────────

  it('DES-R1-26 (equivalência): a descarga sobe a recusada e a esgotada que existem e tira da fila a que não existe mais', async () => {
    const [recusada, esgotada] = await categorias('Presa na fila', 2);
    const naoExiste = randomUUID();
    await naFila('recusada', [{ id: recusada, tentativas: 1 }, { id: naoExiste, tentativas: 2 }]);
    await naFila('reenvio_esgotado', [{ id: esgotada, tentativas: 50 }]);
    // Entraram na fila antes desta descarga (ela só repete o que é de antes dela).
    await q(`update sync_fila set atualizado_em = now() - interval '1 minute' where tabela = 'categoria_produto'`);
    const nuvem = await nuvemFalsa();
    try {
      const r = await rodarDaemon('--descarregar', nuvem.url);
      expect(r.saida).not.toMatch(/descarregar FALHOU/);
      const lotes = nuvem.envios.flat().filter((l: any) => l.tabela === 'categoria_produto');
      // Cada uma subiu UMA vez, sozinha no lote, com a linha inteira do banco; a que não existe aqui, nunca.
      expect(lotes.map((l: any) => (l.linhas ?? []).length)).toEqual([1, 1]);
      const subiu = new Map<string, any>(lotes.map((l: any) => [String(l.linhas[0].id), l.linhas[0]]));
      expect(new Set(subiu.keys())).toEqual(new Set([recusada, esgotada]));
      for (const id of [recusada, esgotada]) {
        const [doBanco] = await q(`select nome, tenant_id::text as tenant from categoria_produto where id = $1`, [id]);
        expect({ nome: subiu.get(id).nome, tenant: String(subiu.get(id).tenant_id) }).toEqual(doBanco);
      }
      expect(await filaDaCategoria()).toEqual([]); // as três saíram da fila
    } finally {
      nuvem.srv.close();
    }
  });

  // ───────────────────────────── DES-R1-26 — o volume (por último: as 60 mil comandas ficam no banco deste arquivo) ─────────────

  it('DES-R1-26 (contagem e equivalência): 60 mil comandas — a busca da descarga lê 1 linha pela comanda_pkey (nenhuma com o id ausente), não a tabela inteira', async () => {
    const outra = (await q(`insert into empresa (nome) values ('Teste desempenho R2 — 60 mil comandas') returning id`))[0].id;
    await q(`insert into comanda (tenant_id, status, total) select $1, 'aberta', 10 from generate_series(1, 60000)`, [outra]);
    await q(`analyze comanda`);
    const presente = (await q(`select id::text as id from comanda where tenant_id = $1 order by md5(id::text) limit 1`, [outra]))[0].id as string;
    const ausente = randomUUID();
    const tipo = (await q(sql.SQL_TIPO_DO_ID, ['comanda']))[0]?.udt_name ?? null;
    expect(tipo).toBe('uuid');
    const busca = buscaDaDescarga(FONTE_DAEMON, sql);
    const c = new Client({ connectionString: URL_LOJA });
    await c.connect();
    try {
      await c.query('set max_parallel_workers_per_gather = 0');
      const plano = async (texto: string, valores: any[]) => (await c.query(`explain (analyze, format json) ${texto}`, valores)).rows[0]['QUERY PLAN'];
      for (const id of [presente, ausente]) {
        // O controle (reproduz o achado): o id em texto varre a tabela inteira, achando ou não.
        const antes = nosDaTabela(await plano(ANTES_BUSCA_DA_DESCARGA('comanda'), [id]), 'comanda');
        expect(antes.some((n) => n['Node Type'] === 'Seq Scan')).toBe(true);
        expect(linhasExaminadas(antes)).toBeGreaterThanOrEqual(60000);
        // A busca do daemon: pela chave primária, só a linha pedida (antes: as 60 mil, achando ou não).
        const b = busca('comanda', tipo, id);
        const p = await plano(b.texto, b.valores);
        expect(indicesDoPlano(p)).toContain('comanda_pkey');
        expect(linhasExaminadas(nosDaTabela(p, 'comanda'))).toBe(id === presente ? 1 : 0);
      }
      // Equivalência com as bordas: presente, ausente, MAIÚSCULA, lixo, vazio e o uuid entre chaves.
      for (const id of [presente, ausente, presente.toUpperCase(), 'abc', '', `{${presente}}`]) {
        const b = busca('comanda', tipo, id);
        const porTexto = (await c.query(ANTES_BUSCA_DA_DESCARGA('comanda'), [id])).rows.map((x) => JSON.stringify(x));
        const pelaChave = (await c.query(b.texto, b.valores)).rows.map((x) => JSON.stringify(x));
        expect(pelaChave).toEqual(porTexto);
        expect(porTexto).toHaveLength(id === presente ? 1 : 0);
      }
    } finally {
      await c.end();
    }
  });
});
