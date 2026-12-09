/* eslint-disable @typescript-eslint/no-explicit-any */

// O PAINEL DO SERVIDOR DA LOJA (Configurações › Servidor local) — auditoria do Edge, rodada 1 do prompt único (04/12/2026),
// frente F, a parte do backend:
//   EDGE-R1-61 — com o banco recusando as leituras, a restauração aparecia "parada" (nem pedida, nem rodando, progresso 0, sem
//                erro) e "Restaurar agora" ficava liberado; agora a leitura é uma só (o mesmo instante) e a falha sobe (503);
//   EDGE-R1-67 — o diagnóstico enviado ao suporte cortava o COMEÇO do texto juntado (o fim dos logs ficava de fora) e dizia o
//                tamanho de antes do corte;
//   EDGE-R1-70 — "Verificar atualização" fazia UMA chamada sem prazo: a falha passageira de resolução do nome virava "sem
//                atualização". Agora a política de rede do daemon (`rede-regras.mjs`), com prazo TOTAL.
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import { ServiceUnavailableException } from '@nestjs/common';
import { EdgeService } from './edge.service';
import * as nuvem from './chamada-a-nuvem';
import { LIMITE_DO_DIAGNOSTICO, MAXIMO_DE_ARQUIVOS, montarDiagnostico } from './diagnostico-logs';

const dialeto = new PgDialect();
const textoDo = (q: any) => dialeto.sqlToQuery(q).sql;
// Os testes trocam o `fetch` global pelo transporte falso (a prova no código antigo, que o chamava): volta no fim.
const fetchOriginal = (global as any).fetch;
afterAll(() => {
  (global as any).fetch = fetchOriginal;
});

/** O serviço com o banco falso dado; fora do edge também (o `garanteEdge` não pesa no teste). */
function servico(db: any): any {
  const s: any = new EdgeService(db);
  s.garanteEdge = () => undefined;
  return s;
}

// ===== EDGE-R1-61 =====
describe('EDGE-R1-61: a restauração com o banco recusando as leituras', () => {
  function bancoQueRecusaLeituras() {
    const escritas: string[] = [];
    const db = {
      execute: jest.fn(async (q: any) => {
        const t = textoDo(q);
        if (/^\s*select/i.test(t)) throw new Error('could not read block 0 in file "base/16384/2619": read only 0 of 8192 bytes');
        escritas.push(t);
        return { rows: [] };
      }),
    };
    return { db, escritas };
  }

  it('o estado NÃO vem como "parada": a rota responde 503 (antes: solicitado/restaurando falsos, progresso 0, erro nulo)', async () => {
    const { db } = bancoQueRecusaLeituras();
    const s = servico(db);
    await expect(s.statusRestauracao()).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(s.statusRestauracao()).rejects.toMatchObject({ status: 503 });
  });

  it('pedir a restauração sem saber se uma está rodando: 503 e NADA gravado (antes: gravava restaurar_solicitado)', async () => {
    const { db, escritas } = bancoQueRecusaLeituras();
    const s = servico(db);
    await expect(s.solicitarRestauracao()).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(escritas).toEqual([]);
  });

  it('a tabela do sincronizador ainda não existe (42P01): 503 que aponta o serviço do sync, nunca "parada"', async () => {
    const db = {
      execute: jest.fn(async () => {
        throw Object.assign(new Error('relation "sync_state" does not exist'), { code: '42P01' });
      }),
    };
    const p = servico(db).statusRestauracao();
    await expect(p).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(p).rejects.toThrow(/sincronizador do servidor da loja ainda não preparou o banco/);
  });

  it('as cinco chaves numa consulta só (o mesmo instante do banco), nunca uma por vez', async () => {
    const consultas: string[] = [];
    const db = {
      execute: jest.fn(async (q: any) => {
        consultas.push(textoDo(q));
        return { rows: [{ chave: 'restaurando', valor: '1' }, { chave: 'restore_progresso', valor: '420' }] };
      }),
    };
    const r = await servico(db).statusRestauracao();
    expect(consultas).toHaveLength(1);
    expect(r).toEqual({ solicitado: false, restaurando: true, livre: false, restauradoEm: null, progresso: 420, erro: null });
  });
});

const URL_PG = process.env.TEST_PG_URL;
const comBanco = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('painel-r1.spec: sem TEST_PG_URL — a parte com Postgres foi PULADA');

comBanco('EDGE-R1-61 no Postgres de verdade (sync_state como o sync-daemon a cria)', () => {
  // `sync_state` não tem empresa: banco PRÓPRIO, nunca o dividido do CI (V6, ERR-990).
  const NOME = `regem_painel_r1_${process.pid}_${Date.now()}`;
  const URL_LOJA = (() => {
    const u = new URL(URL_PG!);
    u.pathname = `/${NOME}`;
    return u.toString();
  })();
  let pool: Pool;
  async function noBancoGeral(texto: string) {
    const c = new Client({ connectionString: URL_PG });
    await c.connect();
    try {
      await c.query(texto);
    } finally {
      await c.end();
    }
  }
  beforeAll(async () => {
    await noBancoGeral(`create database "${NOME}"`);
    pool = new Pool({ connectionString: URL_LOJA, max: 2 });
    await pool.query(`create table if not exists sync_state (chave text primary key, valor text)`);
  }, 60_000);
  afterAll(async () => {
    await pool?.end();
    await noBancoGeral(`drop database if exists "${NOME}" with (force)`);
  }, 60_000);

  it('lê o conjunto: falha gravada pelo daemon (disco cheio) e nada rodando → erro visível, livre', async () => {
    await pool.query(`delete from sync_state`);
    await pool.query(
      `insert into sync_state (chave, valor) values ('restaurar_solicitado', '0'), ('restaurando', '0'), ('restore_progresso', '1500'),
         ('restore_erro', 'could not extend file: No space left on device'), ('restaurado_em', null), ('outra', 'x')`,
    );
    const s = servico(drizzle(pool) as any);
    expect(await s.statusRestauracao()).toEqual({
      solicitado: false,
      restaurando: false,
      livre: true,
      restauradoEm: null,
      progresso: 1500,
      erro: 'could not extend file: No space left on device',
    });
  });

  it('pedida: o pedido grava e o estado passa a "na fila" (não livre)', async () => {
    await pool.query(`delete from sync_state`);
    const s = servico(drizzle(pool) as any);
    expect(await s.solicitarRestauracao()).toEqual({ ok: true });
    expect(await s.statusRestauracao()).toMatchObject({ solicitado: true, restaurando: false, livre: false });
    await pool.query(`insert into sync_state (chave, valor) values ('restaurando', '1') on conflict (chave) do update set valor = '1'`);
    expect(await s.solicitarRestauracao()).toEqual({ ok: true, jaEmAndamento: true });
  });
});

// ===== EDGE-R1-67 =====
describe('EDGE-R1-67: o diagnóstico enviado ao suporte', () => {
  const ENV = { ...process.env };
  let pasta = '';
  afterEach(() => {
    jest.restoreAllMocks();
    process.env = { ...ENV };
    if (pasta) rmSync(pasta, { recursive: true, force: true });
    pasta = '';
  });

  it('o cenário do auditor: API de 11.007 caracteres e sync curto — os DOIS fins chegam, e o tamanho é o que saiu', async () => {
    pasta = mkdtempSync(join(tmpdir(), 'painel-r1-logs-'));
    mkdirSync(join(pasta, 'logs'));
    const fimApi = '[2026-12-04 21:59:59] MARCADOR-FIM-API\n';
    const api = 'linha antiga da API\n'.repeat(600).slice(0, 11007 - fimApi.length) + fimApi;
    expect(api).toHaveLength(11007);
    writeFileSync(join(pasta, 'logs', 'regem-api.log'), api);
    writeFileSync(join(pasta, 'logs', 'regem-sync.log'), 'ok\nMARCADOR-FIM-SYNC\n');
    jest.spyOn(process, 'cwd').mockReturnValue(pasta);
    process.env.CLOUD_API = 'https://nuvem.teste/api/v1';
    process.env.SYNC_TOKEN = 'tok-teste';

    // Só o transporte é interceptado (o falso também no `fetch` global, para a prova no código antigo).
    const corpos: any[] = [];
    const transporte = jest.fn(async (_url: string, pedido: any) => {
      corpos.push(JSON.parse(pedido.body));
      return { ok: true, status: 201, json: async () => ({ ok: true }), text: async () => '' };
    });
    (global as any).fetch = transporte;
    const s = servico({ execute: jest.fn() });
    s.transporteDaNuvem = transporte;

    const r = await s.enviarLogs();
    expect(corpos).toHaveLength(1);
    const enviado: string = corpos[0].stack;
    expect(enviado).toContain('MARCADOR-FIM-API'); // antes: nenhum dos dois marcadores
    expect(enviado).toContain('MARCADOR-FIM-SYNC');
    expect(enviado.length).toBeLessThanOrEqual(LIMITE_DO_DIAGNOSTICO); // o que a nuvem guarda inteiro
    expect(r.ok).toBe(true);
    expect(r.tamanho).toBe(enviado.length); // antes: 10.067 com 8.000 enviados
    expect(r.arquivos.sort()).toEqual(['regem-api.log', 'regem-sync.log']);
    expect(r.cortados).toEqual(['regem-api.log']);
    expect(r.omitidos).toEqual([]);
    // A primeira linha diz quais arquivos foram (o técnico vê o que faltou sem abrir o contexto).
    expect(enviado.split('\n')[0]).toMatch(/regem-api\.log, regem-sync\.log|regem-sync\.log, regem-api\.log/);
  });

  it('a nuvem recusou: ok falso com o motivo, e o tamanho continua o do texto montado', async () => {
    pasta = mkdtempSync(join(tmpdir(), 'painel-r1-logs-'));
    mkdirSync(join(pasta, 'logs'));
    writeFileSync(join(pasta, 'logs', 'a.log'), 'x\n');
    jest.spyOn(process, 'cwd').mockReturnValue(pasta);
    process.env.CLOUD_API = 'https://nuvem.teste/api/v1';
    process.env.SYNC_TOKEN = 'tok-teste';
    const s = servico({ execute: jest.fn() });
    s.transporteDaNuvem = async () => ({ ok: false, status: 401, json: async () => ({}), text: async () => '' });
    const r = await s.enviarLogs();
    expect(r).toMatchObject({ ok: false, arquivos: ['a.log'], erro: 'a nuvem respondeu HTTP 401' });
  });

  it('a divisão: o espaço é repartido, cada um leva o FIM; vazio, ilegível e o 7º arquivo ficam de fora com o motivo', () => {
    const grande = (n: number, marca: string) => 'y'.repeat(n) + marca;
    const arquivos = [
      { nome: 'a.log', fim: grande(9000, 'FIM-A'), modificadoEm: 7 },
      { nome: 'b.err.log', fim: grande(9000, 'FIM-B'), modificadoEm: 1 },
      { nome: 'c.log', fim: 'FIM-C', modificadoEm: 6 },
      { nome: 'd.log', fim: '', modificadoEm: 5 },
      ...[1, 2, 3, 4, 5].map((i) => ({ nome: `z${i}.log`, fim: `FIM-Z${i}`, modificadoEm: 5 - i })),
    ];
    const d = montarDiagnostico(arquivos, ['trancado.log']);
    expect(d.texto.length).toBeLessThanOrEqual(LIMITE_DO_DIAGNOSTICO);
    for (const m of ['FIM-A', 'FIM-B', 'FIM-C', 'FIM-Z1', 'FIM-Z2', 'FIM-Z3']) expect(d.texto).toContain(m);
    expect(d.incluidos).toHaveLength(MAXIMO_DE_ARQUIVOS);
    expect(d.incluidos[0]).toBe('b.err.log'); // o de erro primeiro
    expect(d.cortados.sort()).toEqual(['a.log', 'b.err.log']);
    expect(d.omitidos).toEqual(expect.arrayContaining(['trancado.log (ilegível)', 'd.log (vazio)', 'z4.log (limite de 6 arquivos)', 'z5.log (limite de 6 arquivos)']));
    // Os dois grandes dividem o que sobra por igual (diferença de no máximo uma linha cortada).
    const parteDe = (nome: string) => d.texto.split(`===== ${nome} `)[1].split('\n=====')[0].length;
    expect(Math.abs(parteDe('a.log') - parteDe('b.err.log'))).toBeLessThan(250);
  });
});

// ===== EDGE-R1-70 =====
describe('EDGE-R1-70: "Verificar atualização" com a política de rede do servidor da loja', () => {
  const ENV = { ...process.env };
  afterEach(() => {
    process.env = { ...ENV };
  });

  const falhaDeNome = () =>
    Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('getaddrinfo EAI_AGAIN nuvem.teste'), { code: 'EAI_AGAIN', hostname: 'nuvem.teste' }) });
  const oferta = (versao: string) => ({
    ok: true,
    status: 200,
    json: async () => ({ atualizar: true, ultima: versao, url: 'https://pacote.teste/x.zip', notas: 'notas', versaoAtualRecolhida: false }),
    text: async () => '',
  });

  function montar(transporte: any) {
    process.env.CLOUD_API = 'https://nuvem.teste/api/v1';
    process.env.SYNC_TOKEN = 'tok-teste';
    process.env.APP_VERSION = '1.31.1';
    const estado: Record<string, string> = {};
    (global as any).fetch = transporte; // a prova no código antigo (que chamava o fetch global)
    const s = servico({ execute: jest.fn() });
    s.transporteDaNuvem = transporte;
    s.setState = async (k: string, v: string) => void (estado[k] = v);
    // EDGE-R1-126: a oferta vai numa instrução só (`gravarOferta`) — a de verdade: atualizacao-status-r1.spec.ts.
    // EDGE-R2-27: devolve se gravou (a oferta mais nova já guardada = false; aqui, sempre a única).
    s.gravarOferta = async (v: Record<string, string>) => (Object.assign(estado, v), true);
    return { s, estado };
  }

  it('o cenário do auditor: 1º contato com falha passageira de DNS, 2º com a oferta da 1.31.2 → acha no PRIMEIRO clique', async () => {
    const transporte = jest.fn().mockRejectedValueOnce(falhaDeNome()).mockResolvedValueOnce(oferta('1.31.2'));
    const { s, estado } = montar(transporte);
    const r = await s.verificarAtualizacao();
    expect(transporte).toHaveBeenCalledTimes(2); // antes: 1 — "falha, sem atualização"
    expect(r).toMatchObject({ ok: true, disponivel: true, ultima: '1.31.2' });
    expect(estado.update_disponivel).toBe('1.31.2');
    // A nova tentativa saiu com o mesmo cabeçalho do servidor (o token) e com prazo.
    const pedido = transporte.mock.calls[1][1];
    expect(pedido.headers).toEqual({ 'x-sync-token': 'tok-teste' });
    expect(pedido.signal).toBeInstanceOf(AbortSignal);
  });

  it('indisponibilidade persistente: as tentativas da política e a causa na mensagem, sem gravar "sem atualização"', async () => {
    const transporte = jest.fn().mockImplementation(async () => {
      throw falhaDeNome();
    });
    const { s, estado } = montar(transporte);
    const r = await s.verificarAtualizacao();
    expect(transporte).toHaveBeenCalledTimes(nuvem.TENTATIVAS_PADRAO);
    expect(r.ok).toBe(false);
    expect(r.erro).toMatch(/EAI_AGAIN/);
    expect(r.erro).toMatch(/3 tentativas/);
    expect(estado).toEqual({}); // a falha não apaga a versão disponível conhecida
  });

  it('a nuvem que não responde: o prazo é TOTAL (V106) — termina no prazo, nunca pendurado', async () => {
    const transporte = jest.fn((_url: string, pedido: any) =>
      new Promise((_ok, falha) => {
        pedido?.signal?.addEventListener('abort', () => falha(pedido.signal.reason));
      }),
    );
    const { s } = montar(transporte);
    s.prazoDaVerificacaoMs = 300;
    const inicio = performance.now();
    const r = await s.verificarAtualizacao();
    expect(performance.now() - inicio).toBeLessThan(2000);
    expect(r.ok).toBe(false);
    expect(r.erro).toMatch(/prazo total esgotado/);
  }, 4000);

  it('a nuvem que RESPONDE com erro (401): diz o HTTP, não "sem resposta", e não mexe no estado', async () => {
    const transporte = jest.fn(async () => ({ ok: false, status: 401, json: async () => ({}), text: async () => '' }));
    const { s, estado } = montar(transporte);
    const r = await s.verificarAtualizacao();
    expect(transporte).toHaveBeenCalledTimes(1); // 4xx não é falha passageira: sem nova tentativa
    expect(r).toMatchObject({ ok: false, disponivel: false });
    expect(r.erro).toMatch(/respondeu HTTP 401/);
    expect(estado).toEqual({});
  });
});

describe('chamarANuvem: a política (relógio e pausa controlados)', () => {
  function relogio() {
    let t = 0;
    return { agora: () => t, esperar: async (ms: number) => void (t += ms) };
  }
  const resposta = (status: number) => ({ ok: status < 400, status, json: async () => ({}), text: async () => '' });

  it('leitura: 503 do gateway tenta de novo com pausa; o 200 seguinte vale', async () => {
    const r = relogio();
    const t = jest.fn().mockResolvedValueOnce(resposta(503)).mockResolvedValueOnce(resposta(200));
    const x = await nuvem.chamarANuvem('u', { prazoTotalMs: 20_000, transporte: t, relogio: r.agora, esperar: r.esperar });
    expect([x.resposta.status, x.tentativas, r.agora()]).toEqual([200, 2, 600]);
  });

  it('envio (POST): a falha DEPOIS de sair (ECONNRESET) não se repete; a falha de ABERTURA tenta de novo na hora', async () => {
    const r = relogio();
    const reset = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) });
    const t1 = jest.fn().mockRejectedValue(reset);
    await expect(nuvem.chamarANuvem('u', { metodo: 'POST', prazoTotalMs: 20_000, transporte: t1, relogio: r.agora, esperar: r.esperar })).rejects.toMatchObject({ tentativas: 1 });
    const abertura = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('Connect Timeout Error'), { code: 'UND_ERR_CONNECT_TIMEOUT' }) });
    const t2 = jest.fn().mockRejectedValueOnce(abertura).mockResolvedValueOnce(resposta(201));
    const x = await nuvem.chamarANuvem('u', { metodo: 'POST', prazoTotalMs: 20_000, transporte: t2, relogio: r.agora, esperar: r.esperar });
    expect([x.resposta.status, x.tentativas, r.agora()]).toEqual([201, 2, 0]);
  });

  it('a pausa que não cabe no que sobrou do prazo não acontece', async () => {
    const r = relogio();
    const reset = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }) });
    const t = jest.fn().mockRejectedValue(reset);
    await expect(nuvem.chamarANuvem('u', { prazoTotalMs: 500, transporte: t, relogio: r.agora, esperar: r.esperar })).rejects.toMatchObject({ tentativas: 1 });
    expect(r.agora()).toBe(0);
  });
});

// ===== V74: a cópia da política é a do daemon =====
describe('EDGE-R1-70: as regras de chamada-a-nuvem.ts são as de backend/edge/rede-regras.mjs (a mesma tabela de casos)', () => {
  const caminho = join(__dirname, '..', '..', '..', 'edge', 'rede-regras.mjs');
  const fonte = readFileSync(caminho, 'utf8');
  const daemon: Record<string, any> = (() => {
    const nomes = [...fonte.matchAll(/^export (?:const|async function|function) (\w+)/gm)].map((m) => m[1]);
    const corpo = fonte.replace(/^export (const|async function|function) /gm, '$1 ') + `\nreturn { ${nomes.join(', ')} };`;
    return new Function(corpo)();
  })();

  const causas = [
    'fetch failed <- UND_ERR_CONNECT_TIMEOUT Connect Timeout Error (attempted address: api.x:443, timeout: 3000ms)',
    'fetch failed <- EAI_AGAIN getaddrinfo EAI_AGAIN api.x',
    'fetch failed <- ENOTFOUND getaddrinfo ENOTFOUND api.x',
    'fetch failed <- ECONNREFUSED connect ECONNREFUSED 1.2.3.4:443',
    'fetch failed <- ENETUNREACH',
    'fetch failed <- EHOSTUNREACH',
    'fetch failed <- ECONNRESET read ECONNRESET',
    'This operation was aborted <- TimeoutError The operation was aborted due to timeout',
    'HTTP 503 (gateway)',
    '',
    null,
  ];
  it('ehFalhaDeAbertura e pausaAntesDeTentarDeNovo dão o mesmo resultado nos dois', () => {
    for (const c of causas)
      for (const n of [1, 2, 3])
        expect([c, n, nuvem.ehFalhaDeAbertura(c), nuvem.pausaAntesDeTentarDeNovo(c, n)]).toEqual([
          c,
          n,
          daemon.ehFalhaDeAbertura(c),
          daemon.pausaAntesDeTentarDeNovo(c, n),
        ]);
  });
  it('opcoesDoAgente igual, com e sem as variáveis', () => {
    for (const env of [{}, { SYNC_KEEPALIVE_MS: '30000', SYNC_CONEXAO_MS: '5000' }, { SYNC_KEEPALIVE_MS: '900000', SYNC_CONEXAO_MS: '10' }, { SYNC_KEEPALIVE_MS: 'abc' }])
      expect(nuvem.opcoesDoAgente(env as any)).toEqual(daemon.opcoesDoAgente(env));
  });
  it('a expressão da falha de abertura é o MESMO texto nos dois arquivos', () => {
    const ts = readFileSync(join(__dirname, 'chamada-a-nuvem.ts'), 'utf8');
    const expressao = (t: string) => t.match(/return (\/UND_ERR_CONNECT_TIMEOUT[^\n]*\/i)\.test/)?.[1];
    expect(expressao(ts)).toBeTruthy();
    expect(expressao(ts)).toBe(expressao(fonte));
  });
});
