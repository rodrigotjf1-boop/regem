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
//  • DES-R1-30: os avisos da telemetria que a aplicação do recebimento decide (reinicializar, linha descartada, linha ignorada, fila
//    da reconciliação ilegível) saíam com a transação aberta e a conexão reservada, esperando a rede. Agora saem depois do commit,
//    com a conexão devolvida; a transação que volta não avisa; a falha do envio não desfaz nada.
//  • Lateral do DES-R1-30: a conferência rápida dos pedidos (`gravarPedidosDaNuvem`, ERR-280) avisava a fila da reconciliação
//    ilegível DENTRO da transação do lote (as travas dos pedidos esperando a rede, e o aviso mesmo com o commit recusado). Agora
//    depois do commit, como no `pull()`.
//  • DES-R1-37: a deduplicação da telemetria guardava para sempre a chave de cada mensagem distinta. Agora a chave sai depois de
//    1 h sem envio (a janela é de 5 min), com os mesmos envios nos mesmos instantes — até com o relógio voltando.
// As contagens são DETERMINÍSTICAS (nada de tempo): as linhas que o plano examina (`explain analyze`); as transações abertas do
// daemon (`pg_stat_activity`, pelo nome da aplicação) e o que já está CONFIRMADO no banco no instante em que o aviso chega à nuvem
// falsa; as chaves do `Map` da telemetria com o relógio falso. A equivalência confere o resultado.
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
  // EDGE-R1-80 (lateral C-L1): a mesma consulta por fora, com a versão inteira em colunas calculadas (`linhasPorIdComVersao`) — o
  // plano é o da consulta de dentro (a subconsulta é achatada; as colunas calculadas não mudam os nós sobre a tabela).
  if (/linhasPorIdComVersao\(pool, tabela, await tipoDoId\(tabela\), \[id\], await colunas\(tabela\)\)/.test(corpo)) {
    return (tabela, tipo, id) => {
      const c = sql.consultaDasLinhasPorId(tabela, tipo, [id]);
      return { texto: `select x.* from (${c.texto}) x`, valores: c.valores };
    };
  }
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
 * `pedidos`: a conferência rápida — a lista do que a loja precisa ter (GET) e as linhas pelo id (POST).
 */
async function nuvemFalsa(
  op: { pull?: () => any; aoAvisar?: (corpo: any, res: ServerResponse) => Promise<boolean | void>; pedidos?: { lista: any; porId: any } } = {},
): Promise<Nuvem> {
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
      if (caminho === '/sync/pedidos-pendentes') {
        return req.method === 'GET' ? json(200, op.pedidos?.lista ?? { pedidos: [] }) : json(201, op.pedidos?.porId ?? { tabelas: {} });
      }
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

function rodarDaemon(
  modo: '--descarregar' | '--um-ciclo' | '--conferir-pedidos',
  cloud: string,
  extra: Record<string, string> = {},
): Promise<{ codigo: number; saida: string }> {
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

// ── DES-R1-37: a telemetria do daemon com o relógio falso ──────────────────────────────────────────────────────────────────

type Telemetria = { reportarTelemetria: (origem: string, tipo: string, mensagem: string) => Promise<void>; chaves: () => number };
type Envio = { em: number; url: string; corpo: any };

/** A telemetria do DAEMON TESTADO (`reportarTelemetria` e o `Map`), avaliada a partir do TEXTO do arquivo, com relógio e envio falsos. */
function telemetriaDoDaemon(relogio: () => number, envios: Envio[]): Telemetria {
  const ini = FONTE_DAEMON.indexOf('// Telemetria (Frente A)');
  const funcao = FONTE_DAEMON.indexOf('async function reportarTelemetria(', ini);
  const fim = FONTE_DAEMON.indexOf('\n}\n', funcao);
  if (ini < 0 || funcao < 0 || fim < 0) throw new Error('sync-daemon.mjs mudou: a telemetria (reportarTelemetria) não foi encontrada');
  const trecho = FONTE_DAEMON.slice(ini, fim + 3);
  const fetchT = async (url: string, opts: any) => {
    envios.push({ em: relogio(), url, corpo: JSON.parse(opts.body) });
    return { ok: true, status: 201 };
  };
  return new Function('fetchT', 'CLOUD', 'TOKEN', 'process', 'Date', `${trecho}\nreturn { reportarTelemetria, chaves: () => _telemEnviados.size };`)(
    fetchT,
    'http://nuvem.falsa/api/v1',
    'token-do-teste',
    { env: {} },
    { now: relogio },
  );
}

/** A de ANTES (main 96b14899), copiada literalmente — o controle da equivalência. */
function telemetriaDeAntes(relogio: () => number, envios: Envio[]): Telemetria {
  const CLOUD = 'http://nuvem.falsa/api/v1';
  const TOKEN = 'token-do-teste';
  const process = { env: {} as Record<string, string | undefined> };
  const Date = { now: relogio };
  const fetchT = async (url: string, opts: any) => {
    envios.push({ em: relogio(), url, corpo: JSON.parse(opts.body) });
    return { ok: true, status: 201 };
  };
  const _telemEnviados = new Map<string, number>();
  async function reportarTelemetria(origem: string, tipo: string, mensagem: string) {
    try {
      const chave = origem + '|' + String(mensagem).replace(/\d+/g, '#').slice(0, 120);
      const agora = Date.now();
      if (agora - (_telemEnviados.get(chave) ?? 0) < 5 * 60 * 1000) return;
      _telemEnviados.set(chave, agora);
      await fetchT(`${CLOUD}/edge/telemetria`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-sync-token': TOKEN },
        body: JSON.stringify({ origem, tipo, nivel: 'error', mensagem: String(mensagem).slice(0, 2000), versao: process.env.APP_VERSION ?? null }),
      });
    } catch {
      /* best-effort */
    }
  }
  return { reportarTelemetria, chaves: () => _telemEnviados.size };
}

const MIN = 60_000;
const HORA = 60 * MIN;
const T0 = Date.UTC(2026, 8, 7, 22, 0, 0); // 19h em São Paulo
// Um uuid por número com as letras variando no começo: a chave da deduplicação troca os DÍGITOS por '#', então ids só com dígitos
// diferentes cairiam na mesma chave — estes não.
const letras = (n: number, tam: number) => {
  let s = '';
  for (let k = 0; k < tam; k++) {
    s = 'abcdef'[n % 6] + s;
    n = Math.floor(n / 6);
  }
  return s;
};
const uuidDe = (i: number) => `${letras(i, 8)}-dead-4bee-8fac-${letras(i * 7 + 3, 12)}`;

/** O cenário do auditor: 90 noites de 8 h, um descarte com id distinto a cada 15 min, repetido depois de 1 e de 5 min. */
async function noventaNoites(t: Telemetria, relogio: { agora: number }): Promise<{ chamadas: number; maior: number }> {
  let i = 0;
  let chamadas = 0;
  let maior = 0;
  for (let noite = 0; noite < 90; noite++) {
    for (let k = 0; k < 32; k++) {
      const base = T0 + noite * 24 * HORA + k * 15 * MIN;
      const msg = `1 linha(s) sem o pai em 20 ciclos (guardadas em sync_fila 'descartado'): lancamento_caixa:${uuidDe(i++)}`;
      for (const depois of [0, 1, 5]) {
        relogio.agora = base + depois * MIN;
        await t.reportarTelemetria('sync', 'pull_linha_descartada', msg);
        chamadas++;
        maior = Math.max(maior, t.chaves());
      }
    }
  }
  return { chamadas, maior };
}

/**
 * O relógio que volta UM ANO (o acerto da hora de um relógio adiantado; a bateria da placa) depois de três avisos; em seguida, as 90
 * noites do auditor com uma das mensagens de antes da volta repetida a cada descarte — ela segue calada (o relógio não alcança o
 * envio dela), nas duas regras.
 */
async function voltaDeUmAno(t: Telemetria, relogio: { agora: number }): Promise<{ maior: number }> {
  const daVolta = (k: number) => `descartada antes da volta do relógio: lancamento_caixa:${uuidDe(9000 + k)}`;
  for (let k = 0; k < 3; k++) {
    relogio.agora = T0 + k * MIN;
    await t.reportarTelemetria('sync', 'pull_linha_descartada', daVolta(k));
  }
  const volta = T0 + 3 * MIN - 365 * 24 * HORA;
  let i = 0;
  let maior = 0;
  for (let noite = 0; noite < 90; noite++) {
    for (let k = 0; k < 32; k++) {
      const base = volta + noite * 24 * HORA + k * 15 * MIN;
      const msg = `1 linha(s) sem o pai em 20 ciclos (guardadas em sync_fila 'descartado'): lancamento_caixa:${uuidDe(i++)}`;
      const passos: [number, string][] = [[0, msg], [1, msg], [2, daVolta(k % 3)], [5, msg]];
      for (const [depois, texto] of passos) {
        relogio.agora = base + depois * MIN;
        await t.reportarTelemetria('sync', 'pull_linha_descartada', texto);
        maior = Math.max(maior, t.chaves());
      }
    }
  }
  return { maior };
}

describe('servidor da loja — rodada 2 de desempenho, sem banco (DES-R1-26, DES-R1-30 e DES-R1-37)', () => {
  // A regra do DES-R1-30 no texto do daemon: nenhuma chamada para fora com a transação aberta — de cada `begin` até o `commit` (ou o
  // `rollback`, ou o fim da função: o `aliviar` grava e abre outra) e no `aplicarPull`, que roda inteiro na transação do `pull`. O
  // aviso guardado (`avisos.push(() => reportarTelemetria(…))`) não conta: sai depois do commit. Não segue chamadas a outras
  // funções — o comportamento quem prova são os testes com o banco.
  it('DES-R1-30 e o lateral (varredura): nenhum aviso para fora com a transação aberta — entre o `begin` e o `commit` e no `aplicarPull`', () => {
    const marcas = ["query('commit')", "query('rollback')"];
    const trechos: string[] = [];
    for (let i = FONTE_DAEMON.indexOf("query('begin')"); i >= 0; i = FONTE_DAEMON.indexOf("query('begin')", i + 1)) {
      const fins = [FONTE_DAEMON.indexOf('\n}\n', i), ...marcas.map((m) => FONTE_DAEMON.indexOf(m, i))].filter((x) => x >= 0);
      trechos.push(FONTE_DAEMON.slice(i, Math.min(...fins)));
    }
    expect(trechos.length).toBeGreaterThanOrEqual(4); // o pull, o aliviar, a restauração por arquivo e a conferência rápida
    trechos.push(corpoDaFuncao(FONTE_DAEMON, 'async function aplicarPull('));
    // antes: o `aplicarPull` (4 avisos) e a conferência rápida (a fila ilegível) — `await reportarTelemetria(` com a transação aberta
    const comRede = trechos.filter((t) => /await reportarTelemetria\(|fetchT\(/.test(t)).map((t) => t.slice(0, 60));
    expect(comRede).toEqual([]);
  });

  it('DES-R1-26 (varredura): a descarga acha a linha presa pela chave — `linhasPorId` com o tipo do id, nunca o id em texto', () => {
    const corpo = corpoDaFuncao(FONTE_DAEMON, 'async function reprocessarFilaPresa(');
    // antes: `select * from ${q(tabela)} where ${q('id')}::text = $1` — a tabela inteira por linha presa (booleanos: falhando, não
    // despeja o daemon inteiro)
    expect(corpo.includes('::text = $1')).toBe(false);
    // (EDGE-R1-80, lateral C-L1: `linhasPorIdComVersao` é a mesma busca pela chave, com a versão inteira na mesma consulta)
    expect(/linhasPorId(?:ComVersao)?\(pool, tabela, await tipoDoId\(tabela\), \[id\](?:, await colunas\(tabela\))?\)/.test(corpo)).toBe(true);
    // No arquivo inteiro: nenhuma IGUALDADE com o `id` convertido em texto (a varredura do DES-R1-04 só procurava a forma
    // `::text = any($1::text[])` — a da descarga, `::text = $1`, escapou dela). A paginação por id em texto (`> $1`, `collate "C"`)
    // é outra coisa e fica.
    expect(/(\$\{q\('id'\)\}|"id")::text = /.test(FONTE_DAEMON)).toBe(false);
  });

  it('DES-R1-37 (contagem): 90 noites de descartes com id distinto — 4 chaves retidas no fim (a última hora), não 2.880', async () => {
    const relogio = { agora: T0 };
    const envios: Envio[] = [];
    const t = telemetriaDoDaemon(() => relogio.agora, envios);
    const r = await noventaNoites(t, relogio);
    expect(r.chamadas).toBe(8640);
    expect(envios).toHaveLength(5760);
    // antes: 2.880 no fim e no pico — a chave de cada descarte ficava para sempre. Agora a chave sai depois de 1 h sem envio:
    // ficam as da última hora (os descartes das 7h00, 7h15, 7h30 e 7h45), no pico a do descarte em curso mais essas quatro.
    expect(t.chaves()).toBe(4);
    expect(r.maior).toBe(5);
  });

  it('DES-R1-37 (equivalência): os mesmos 5.760 avisos, com o mesmo conteúdo e nos mesmos instantes que a função de antes', async () => {
    const relogioA = { agora: T0 };
    const relogioN = { agora: T0 };
    const enviosA: Envio[] = [];
    const enviosN: Envio[] = [];
    const antes = telemetriaDeAntes(() => relogioA.agora, enviosA);
    const novo = telemetriaDoDaemon(() => relogioN.agora, enviosN);
    expect((await noventaNoites(antes, relogioA)).maior).toBe(2880); // o controle (reproduz o achado)
    await noventaNoites(novo, relogioN);
    expect(antes.chaves()).toBe(2880);
    expect(enviosN).toHaveLength(5760);
    expect(enviosN).toEqual(enviosA);
  });

  // O relógio do Windows que volta (o acerto da hora) até 50 min atrás do mais adiantado já visto: a chave só sai depois de 1 h sem
  // envio (55 min além da janela), então nem a volta do relógio muda o que sai — a regra de antes calava a mensagem até o relógio
  // alcançar o último envio, e a de agora também.
  it('DES-R1-37 (equivalência): roteiro embaralhado — mensagens repetidas, números que mudam, texto longo, relógio que volta e que salta', async () => {
    let semente = 20261205;
    const sorteio = (n: number) => {
      semente = (Math.imul(semente, 1664525) + 1013904223) >>> 0;
      return semente % n;
    };
    const mensagens = [
      'pull HTTP 502: bad gateway',
      'falhou #N vezes seguidas: ECONNRESET',
      'snapshot HTTP 404: sem arquivo',
      '#N linha(s): categoria_produto: 23502 valor nulo na coluna "nome"',
      `descartada ${uuidDe(1)}`,
      `descartada ${uuidDe(2)}`,
      `descartada ${uuidDe(3)}`,
      `${'x'.repeat(130)} #N — só o começo conta na chave`,
    ];
    const relogioA = { agora: T0 };
    const relogioN = { agora: T0 };
    const enviosA: Envio[] = [];
    const enviosN: Envio[] = [];
    const antes = telemetriaDeAntes(() => relogioA.agora, enviosA);
    const novo = telemetriaDoDaemon(() => relogioN.agora, enviosN);
    let agora = T0;
    let maisAdiantado = T0;
    let voltas = 0;
    let maiorAntes = 0;
    let maiorNovo = 0;
    for (let i = 0; i < 6000; i++) {
      const r = sorteio(100);
      if (r < 4) {
        agora = Math.max(agora - sorteio(50 * MIN), maisAdiantado - 50 * MIN); // o relógio volta (até 50 min do mais adiantado)
        voltas++;
      } else if (r < 6) agora += 2 * HORA + sorteio(HORA); // um salto (a noite seguinte)
      else agora += sorteio(400) * 1000; // 0 a 400 s
      maisAdiantado = Math.max(maisAdiantado, agora);
      const msg = mensagens[sorteio(mensagens.length)].replace('#N', String(sorteio(1000)));
      const origem = sorteio(4) === 0 ? 'update' : 'sync';
      relogioA.agora = agora;
      await antes.reportarTelemetria(origem, 'teste', msg);
      relogioN.agora = agora;
      await novo.reportarTelemetria(origem, 'teste', msg);
      maiorAntes = Math.max(maiorAntes, antes.chaves());
      maiorNovo = Math.max(maiorNovo, novo.chaves());
    }
    expect(enviosA.length).toBeGreaterThan(500); // o roteiro exercita os dois lados da janela
    expect(voltas).toBeGreaterThan(100);
    expect(enviosN).toEqual(enviosA);
    expect(maiorNovo).toBeLessThanOrEqual(maiorAntes);
  });

  it('DES-R1-37 (contagem e equivalência): o relógio volta um ano — as chaves de antes da volta ficam e calam como antes, e não travam a limpeza das novas', async () => {
    const relogioA = { agora: T0 };
    const relogioN = { agora: T0 };
    const enviosA: Envio[] = [];
    const enviosN: Envio[] = [];
    const antes = telemetriaDeAntes(() => relogioA.agora, enviosA);
    const novo = telemetriaDoDaemon(() => relogioN.agora, enviosN);
    expect((await voltaDeUmAno(antes, relogioA)).maior).toBe(3 + 2880); // o controle
    const r = await voltaDeUmAno(novo, relogioN);
    // As três de antes da volta e dois envios por descarte (o de agora e o de 5 min depois); a de antes da volta repetida nunca sai.
    expect(enviosA).toHaveLength(3 + 2 * 2880);
    expect(enviosN).toEqual(enviosA);
    // A limpeza que parasse na primeira chave "do futuro" ficaria com as 2.883; as três ficam (ainda calam) e as novas saem depois
    // de 1 h sem envio, como sem a volta.
    expect(novo.chaves()).toBe(3 + 4);
    expect(r.maior).toBe(3 + 5);
  });
});

// ── Com o banco da loja ────────────────────────────────────────────────────────────────────────────────────────────────────

descrever('desempenho do servidor da loja — rodada 2 (DES-R1-26, DES-R1-30 e o lateral da conferência rápida)', () => {
  const pool = new Pool({ connectionString: URL_LOJA || undefined });
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const sql = carregarConsultas();
  let empresa = '';
  const APP = `zz-des2b-${process.pid}`;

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

  // O que o rebobinar grava (DES-R1-30) e o estado da restauração que vem depois dele no ciclo.
  const CHAVES_DO_REINICIO = ['reinicializando', 'restaurar_solicitado', 'pull_cursores', 'pull_cursor', 'reinicializado_em'];
  const ESTADO_DO_TESTE = [...CHAVES_DO_REINICIO, 'restaurando', 'restore_erro', 'restore_progresso', 'reconciliacao'];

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
    await q(`delete from sync_state where chave = any($1::text[])`, [ESTADO_DO_TESTE]);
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

  // ───────────────────────────── DES-R1-30 — os avisos do recebimento depois do commit ─────────────────────────────

  const MSG_REINICIAR = 'servidor local atrasado além da janela de retenção — ressincronizando do começo + restauração por arquivo';
  const AVISOS_DO_RECEBIMENTO = ['reconciliacao_ilegivel', 'pull_linha_descartada', 'pull_linha_ignorada', 'reinicializar'];

  /** No instante em que o aviso chega à nuvem: as transações abertas do daemon e o que já está CONFIRMADO no banco. */
  const fotografar = async () => {
    const [{ n }] = await q(
      `select count(*)::int as n from pg_stat_activity
        where datname = current_database() and application_name = $1 and state like 'idle in transaction%'`,
      [APP],
    );
    const estado: Record<string, string> = {};
    for (const x of await q(`select chave, valor from sync_state where chave = any($1::text[])`, [CHAVES_DO_REINICIO])) estado[x.chave] = x.valor;
    return { abertas: Number(n), estado };
  };

  /**
   * O recebimento que decide os quatro avisos: a fila da reconciliação ilegível, a órfã na 20ª tentativa (o pai — a empresa — não
   * existe: vira descartada), a linha que o banco recusa (nome nulo: ignorada), uma linha boa e o `reinicializar` da nuvem.
   */
  const cenarioDosQuatroAvisos = async () => {
    const orfa = randomUUID();
    await naFila('orfao', [
      { id: orfa, tentativas: 20, conteudo: { id: orfa, tenant_id: randomUUID(), nome: 'Órfã sem a empresa', updated_at: '2026-12-05T12:00:00.000Z' } },
    ]);
    await gravarEstado('reconciliacao', '{isto não é json');
    const boa = randomUUID();
    const ruim = randomUUID();
    const resposta = {
      tabelas: {
        categoria_produto: [
          { id: boa, tenant_id: empresa, nome: 'Boa do recebimento', updated_at: '2026-12-05T12:00:01.000Z' },
          { id: ruim, tenant_id: empresa, nome: null, updated_at: '2026-12-05T12:00:02.000Z' },
        ],
      },
      cursores: { categoria_produto: `2026-12-05T12:00:02.000Z|${ruim}` },
      reinicializar: true,
    };
    return { orfa, boa, ruim, resposta };
  };

  it('DES-R1-30 (contagem e equivalência): os quatro avisos do recebimento chegam à nuvem com tudo confirmado e nenhuma transação do daemon aberta', async () => {
    const { orfa, boa, ruim, resposta } = await cenarioDosQuatroAvisos();
    const avisos: { tipo: string; mensagem: string; abertas: number; estado: Record<string, string> }[] = [];
    const nuvem = await nuvemFalsa({
      pull: () => resposta,
      aoAvisar: async (corpo) => {
        avisos.push({ tipo: String(corpo.tipo), mensagem: String(corpo.mensagem), ...(await fotografar()) });
      },
    });
    try {
      const r = await rodarDaemon('--um-ciclo', nuvem.url, { PGAPPNAME: APP });
      expect(r.saida).toMatch(/sync ok — pull 1 linha\(s\)/); // o mesmo retorno: a linha boa
      const doRecebimento = avisos.filter((a) => AVISOS_DO_RECEBIMENTO.includes(a.tipo));
      expect(doRecebimento.map((a) => a.tipo)).toEqual(AVISOS_DO_RECEBIMENTO); // os mesmos eventos, na mesma ordem, uma vez cada
      // antes: [1, 1, 1, 1] — cada aviso esperava a rede com a transação do recebimento aberta (e a conexão reservada)
      expect(doRecebimento.map((a) => a.abertas)).toEqual([0, 0, 0, 0]);
      // antes: nada confirmado quando o aviso chegava (0 commits) — o rebobinar ainda estava na transação
      expect(doRecebimento[3].estado).toEqual({
        reinicializando: '1', restaurar_solicitado: '1', pull_cursores: '{}', pull_cursor: '1970-01-01T00:00:00Z', reinicializado_em: expect.any(String),
      });
      // O conteúdo dos avisos é o mesmo de antes.
      expect(doRecebimento[0].mensagem).toMatch(/reconciliacao.*não pôde ser lido \(conteudo\)/);
      expect(doRecebimento[1].mensagem).toBe(`1 linha(s) sem o pai em 20 ciclos (guardadas em sync_fila 'descartado'): categoria_produto:${orfa}`);
      expect(doRecebimento[2].mensagem).toMatch(/^1 linha\(s\): categoria_produto: 23502 /);
      expect(doRecebimento[3].mensagem).toBe(MSG_REINICIAR);
      // As mesmas gravações: a linha boa entrou, a ruim não; a órfã ficou guardada como descartada; o rebobinar ficou (a restauração
      // por arquivo, pedida por ele, consumiu o pedido e falhou no 404 da nuvem falsa).
      expect(await q(`select id::text as id from categoria_produto where id = any($1::uuid[])`, [[boa, ruim]])).toEqual([{ id: boa }]);
      expect((await filaDaCategoria()).map((x: any) => [x.tipo, x.id, x.tentativas, x.conteudo?.id])).toEqual([['descartado', orfa, 21, orfa]]);
      expect((await fotografar()).estado).toEqual({
        reinicializando: '1', restaurar_solicitado: '0', pull_cursores: '{}', pull_cursor: '1970-01-01T00:00:00Z', reinicializado_em: expect.any(String),
      });
    } finally {
      nuvem.srv.close();
    }
  });

  it('DES-R1-30 (contagem): a transação que volta (o commit recusado) não manda nenhum dos avisos do recebimento', async () => {
    const { orfa, boa, resposta } = await cenarioDosQuatroAvisos();
    // O commit da transação que grava o rebobinar é recusado (um gatilho de restrição adiado — roda no COMMIT).
    await q(`create table if not exists zz_des2b_recusar_commit (ligado boolean)`);
    await q(`create or replace function zz_des2b_recusar_commit() returns trigger language plpgsql as $f$
             begin
               if exists (select 1 from zz_des2b_recusar_commit) then
                 raise exception 'zz: o commit desta transação foi recusado de propósito (teste do DES-R1-30)';
               end if;
               return null;
             end
             $f$`);
    await q(`drop trigger if exists zz_des2b_recusar_commit on sync_state`);
    await q(`create constraint trigger zz_des2b_recusar_commit after insert or update on sync_state
               deferrable initially deferred for each row when (new.chave = 'reinicializado_em')
               execute function zz_des2b_recusar_commit()`);
    await q(`insert into zz_des2b_recusar_commit values (true)`);
    const avisos: string[] = [];
    const nuvem = await nuvemFalsa({
      pull: () => resposta,
      aoAvisar: async (corpo) => {
        avisos.push(String(corpo.tipo));
      },
    });
    try {
      const r = await rodarDaemon('--um-ciclo', nuvem.url, { PGAPPNAME: APP });
      expect(r.saida).toMatch(/recusado de propósito/); // o commit foi recusado: o ciclo falhou
      expect(r.codigo).toBe(1);
      // antes: os quatro saíam (com a transação aberta) e o commit voltava depois — avisos de um recebimento que não aconteceu
      expect(avisos.filter((t) => AVISOS_DO_RECEBIMENTO.includes(t))).toEqual([]);
      expect(avisos).toContain('sync_erro'); // a falha do ciclo continua avisada
      // Nada da página ficou: nem a linha boa, nem o rebobinar; a órfã segue na fila com a mesma tentativa (o ciclo seguinte refaz).
      expect(await q(`select id from categoria_produto where id = $1`, [boa])).toEqual([]);
      const estado = (await fotografar()).estado;
      expect([estado.reinicializando, estado.restaurar_solicitado, estado.reinicializado_em]).toEqual([undefined, undefined, undefined]);
      expect((await filaDaCategoria()).map((x: any) => [x.tipo, x.id, x.tentativas])).toEqual([['orfao', orfa, 20]]);
    } finally {
      nuvem.srv.close();
      await q(`drop trigger if exists zz_des2b_recusar_commit on sync_state`);
      await q(`delete from zz_des2b_recusar_commit`);
    }
  });

  it('DES-R1-30 (equivalência): o envio do aviso que falha não desfaz nada — o rebobinar fica confirmado e o ciclo termina bem', async () => {
    const tentados: string[] = [];
    const nuvem = await nuvemFalsa({
      pull: () => ({ tabelas: {}, cursores: {}, reinicializar: true }),
      aoAvisar: async (corpo, res) => {
        tentados.push(String(corpo.tipo));
        res.destroy(); // a conexão cai no meio do envio da telemetria
        return true;
      },
    });
    try {
      const r = await rodarDaemon('--um-ciclo', nuvem.url, { PGAPPNAME: APP });
      expect(tentados).toContain('reinicializar');
      expect(r.saida).toMatch(/sync ok — pull 0 linha\(s\)/);
      expect(r.codigo).toBe(0);
      expect((await fotografar()).estado).toEqual({
        reinicializando: '1', restaurar_solicitado: '0', pull_cursores: '{}', pull_cursor: '1970-01-01T00:00:00Z', reinicializado_em: expect.any(String),
      });
    } finally {
      nuvem.srv.close();
    }
  });

  // ───────────────────────────── Lateral do DES-R1-30 — a conferência rápida dos pedidos ─────────────────────────────

  const V0 = '2026-12-05T20:00:00.000Z'; // a versão daqui
  const V1 = '2026-12-05T20:05:00.000Z'; // a versão da nuvem

  /**
   * A conferência rápida (`--conferir-pedidos`, ERR-280) com a fila da reconciliação ilegível e três pedidos: P1 aqui na versão de
   * antes, sem o valor pago, e na nuvem com 45,00 — a conferência o traz; P2 só na nuvem — entra; P3 já tocado pela loja
   * (confirmado) — a nuvem o manda mesmo assim e ele fica como está (`PEDIDO_AINDA_NAO_TOCADO`).
   */
  const cenarioDaConferencia = async () => {
    const [P1, P2, P3] = [randomUUID(), randomUUID(), randomUUID()];
    // Com a marca do sync: o carimbo de `updated_at` não troca a versão daqui pela hora de agora.
    const c = new Client({ connectionString: URL_LOJA, options: '-c regem.sync=on' });
    await c.connect();
    try {
      await c.query(
        `insert into pedido_externo (id, tenant_id, canal, tipo, status, total, itens, cliente_nome, criado_em, updated_at)
         select x.id, $2, 'ifood', 'entrega', x.status, 45, '[]', 'Maria da Silva', $3, $3
           from unnest($1::uuid[], $4::text[]) as x(id, status)`,
        [[P1, P3], empresa, V0, ['novo', 'confirmado']],
      );
    } finally {
      await c.end();
    }
    const daNuvem = (id: string, status: string) => ({
      id, tenant_id: empresa, canal: 'ifood', tipo: 'entrega', status, total: '45.00', itens: [], cliente_id: null,
      cliente_nome: 'Maria da Silva', valor_pago_cliente: '45.00', criado_em: V0, updated_at: V1,
    });
    await gravarEstado('reconciliacao', '{isto não é json');
    return {
      P1, P2, P3,
      pedidos: {
        lista: { pedidos: [P1, P2, P3].map((id) => ({ id, v: V1 })) },
        porId: {
          tabelas: { pedido_externo: [daNuvem(P1, 'novo'), daNuvem(P2, 'novo'), daNuvem(P3, 'novo')], cliente: [], pedido_externo_pagamento: [] },
        },
      },
    };
  };
  const osPedidos = async (ids: string[]) =>
    q(
      `select id::text as id, status, valor_pago_cliente::text as pago, updated_at = $2::timestamptz as daqui
         from pedido_externo where id = any($1::uuid[]) order by array_position($1::uuid[], id)`,
      [ids, V0],
    );
  // O lote gravado: P1 na versão e com o valor da nuvem, P2 novo, P3 (tocado pela loja) intacto.
  const loteGravado = (P1: string, P2: string, P3: string) => [
    { id: P1, status: 'novo', pago: '45.00', daqui: false },
    { id: P2, status: 'novo', pago: '45.00', daqui: false },
    { id: P3, status: 'confirmado', pago: null, daqui: true },
  ];

  it('Lateral do DES-R1-30 (contagem): na conferência rápida, o aviso da fila ilegível chega à nuvem com o lote confirmado e nenhuma transação do daemon aberta', async () => {
    const { P1, P2, P3, pedidos } = await cenarioDaConferencia();
    const avisos: { tipo: string; abertas: number; lote: any[] }[] = [];
    const nuvem = await nuvemFalsa({
      pedidos,
      aoAvisar: async (corpo) => {
        avisos.push({ tipo: String(corpo.tipo), abertas: (await fotografar()).abertas, lote: await osPedidos([P1, P2, P3]) });
      },
    });
    try {
      const r = await rodarDaemon('--conferir-pedidos', nuvem.url, { PGAPPNAME: APP });
      expect(r.codigo).toBe(0);
      const ilegivel = avisos.filter((a) => a.tipo === 'reconciliacao_ilegivel');
      expect(ilegivel).toHaveLength(1);
      // antes: 1 — o aviso esperava a rede com a transação do lote aberta (as travas dos pedidos)
      expect(ilegivel[0].abertas).toBe(0);
      // antes: nada do lote confirmado quando o aviso chegava (P1 na versão daqui, P2 ausente)
      expect(ilegivel[0].lote).toEqual(loteGravado(P1, P2, P3));
    } finally {
      nuvem.srv.close();
    }
  });

  it('Lateral do DES-R1-30 (contagem): a conferência cujo commit é recusado não manda o aviso da fila ilegível e não grava nada', async () => {
    const { P1, P2, P3, pedidos } = await cenarioDaConferencia();
    // O commit do lote é recusado (um gatilho de restrição adiado no pedido — roda no COMMIT); ligado só depois do cenário montado.
    await q(`create table if not exists zz_des2b_recusar_commit (ligado boolean)`);
    await q(`create or replace function zz_des2b_recusar_commit() returns trigger language plpgsql as $f$
             begin
               if exists (select 1 from zz_des2b_recusar_commit) then
                 raise exception 'zz: o commit desta transação foi recusado de propósito (teste do DES-R1-30)';
               end if;
               return null;
             end
             $f$`);
    await q(`drop trigger if exists zz_des2b_recusar_commit_pedido on pedido_externo`);
    await q(`create constraint trigger zz_des2b_recusar_commit_pedido after insert or update on pedido_externo
               deferrable initially deferred for each row when (new.tenant_id is not null)
               execute function zz_des2b_recusar_commit()`);
    await q(`insert into zz_des2b_recusar_commit values (true)`);
    const avisos: string[] = [];
    const nuvem = await nuvemFalsa({
      pedidos,
      aoAvisar: async (corpo) => {
        avisos.push(String(corpo.tipo));
      },
    });
    try {
      const r = await rodarDaemon('--conferir-pedidos', nuvem.url, { PGAPPNAME: APP });
      expect(r.saida).toMatch(/recusado de propósito/); // o commit foi recusado: a conferência falhou
      expect(r.codigo).toBe(1);
      // antes: o aviso saía (com a transação aberta) e o commit voltava depois — aviso de um lote que não entrou
      expect(avisos).not.toContain('reconciliacao_ilegivel');
      // Nada do lote ficou: P1 na versão daqui, P2 ausente, P3 como estava.
      expect(await osPedidos([P1, P2, P3])).toEqual([
        { id: P1, status: 'novo', pago: null, daqui: true },
        { id: P3, status: 'confirmado', pago: null, daqui: true },
      ]);
    } finally {
      nuvem.srv.close();
      await q(`drop trigger if exists zz_des2b_recusar_commit_pedido on pedido_externo`);
      await q(`delete from zz_des2b_recusar_commit`);
    }
  });

  it('Lateral do DES-R1-30 (equivalência): a conferência grava o mesmo lote, com o mesmo aviso e o mesmo retorno', async () => {
    const { P1, P2, P3, pedidos } = await cenarioDaConferencia();
    const avisos: { tipo: string; mensagem: string }[] = [];
    const nuvem = await nuvemFalsa({
      pedidos,
      aoAvisar: async (corpo) => {
        avisos.push({ tipo: String(corpo.tipo), mensagem: String(corpo.mensagem) });
      },
    });
    try {
      const r = await rodarDaemon('--conferir-pedidos', nuvem.url);
      expect(r.codigo).toBe(0);
      expect(r.saida).toMatch(/conferência de pedidos: .*não pôde ser lido \(conteudo\).*o lote segue sem as colunas em reconciliação/);
      // P3 nem é pedido pelo id (a loja já tocou nele); a nuvem falsa o manda assim mesmo e a gravação condicional o deixa.
      expect(r.saida).toMatch(/conferir-pedidos: \{"lista":3,"faltavam":2,"gravados":2,"foraDoCursor":0\}/);
      const ilegivel = avisos.filter((a) => a.tipo === 'reconciliacao_ilegivel');
      expect(ilegivel).toHaveLength(1);
      expect(ilegivel[0].mensagem).toMatch(/reconciliacao.*não pôde ser lido \(conteudo\)/);
      expect(await osPedidos([P1, P2, P3])).toEqual(loteGravado(P1, P2, P3));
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
