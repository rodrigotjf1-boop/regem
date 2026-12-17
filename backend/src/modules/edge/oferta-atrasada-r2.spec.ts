import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { EdgeService } from './edge.service';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R2-27 (auditoria do Edge R2, PDF cdf7a7e3): duas verificações de atualização; a mais nova grava a 1.32.3 com o recolhimento
// da versão atual e a resposta ATRASADA da mais velha chega depois e grava a 1.32.2 sem o recolhimento — o aviso "a versão que você
// usa foi recolhida" some da tela. Escritores das mesmas chaves (`update_disponivel`, `update_url`, `update_notas`,
// `update_atual_recolhida`, `update_verificado_em`): a verificação da tela (`EdgeService.verificarAtualizacao` → `gravarOferta`) e
// o daemon (`sync-daemon.mjs › updateCheck`, pela carona da batida ou pelo check periódico). Agora a oferta leva a revisão que a
// distribuição emitiu (`ts` da resposta da nuvem) e a gravação é condicional, numa instrução, com a linha da revisão travada.
//
// O daemon: a função de verdade, extraída do arquivo (como o `oferta-do-daemon-r1.spec`). Postgres de verdade, num schema só deste
// teste (o `sync_state` não tem empresa: nenhuma outra spec o enxerga — ERR-990). A prova no código antigo roda ESTE arquivo contra
// o `edge.service.ts` e o `sync-daemon.mjs` de antes (as funções novas do daemon são opcionais na extração).

const FONTE = readFileSync(join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs'), 'utf8').replace(/\r\n/g, '\n');

/** O texto de uma função de topo do daemon (da assinatura ao `}` da coluna 0), ou null se ela não existe nesta versão. */
function trechoDaFuncao(assinatura: string): string | null {
  const ini = FONTE.indexOf(assinatura);
  if (ini < 0) return null;
  const fim = FONTE.indexOf('\n}\n', ini);
  if (fim < 0) throw new Error(`sync-daemon.mjs: o fim de ${assinatura} não foi achado`);
  return FONTE.slice(ini, fim + 2);
}

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('oferta-atrasada-r2.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

descrever('EDGE-R2-27 — a resposta atrasada da verificação não sobrescreve a oferta mais nova nem o recolhimento', () => {
  const SCHEMA = `teste_oferta_r2_${process.pid}_${Date.now()}`;
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA}`, max: 4 });
  const db: any = drizzle(pool);
  const logsDoDaemon: string[] = [];
  const consoleFalso = { warn: (m: string) => logsDoDaemon.push(String(m)), log: () => undefined, error: () => undefined };
  const ENV = { ...process.env };

  /** O serviço com o banco do teste; o resto da máquina (o progresso do script, a versão revertida) neutro. */
  function servico(transporte: (url: string) => Promise<any>): any {
    const s: any = new EdgeService(db);
    s.garanteEdge = () => undefined;
    s.lerProgresso = () => null;
    s.versaoRevertida = () => null;
    s.logger = { warn: () => undefined, log: () => undefined, error: () => undefined };
    s.transporteDaNuvem = transporte;
    return s;
  }
  const resposta = (info: any) => ({ ok: true, status: 200, json: async () => info, text: async () => '' });

  function updateCheckDoDaemon(): (j: any) => Promise<void> {
    const partes = [
      trechoDaFuncao('async function gravarEstados('),
      trechoDaFuncao('function revisaoDaOferta('), // o daemon de antes não tem
      trechoDaFuncao('async function gravarOfertaDaAtualizacao('), // idem
      FONTE.includes('\nlet ultimoAvisoDaAtualizacao') ? "let ultimoAvisoDaAtualizacao = '';" : null,
      trechoDaFuncao('async function updateCheck('),
    ].filter((p): p is string => !!p);
    const setState = async (k: string, v: string) =>
      pool.query(`insert into sync_state(chave,valor) values($1,$2) on conflict(chave) do update set valor=$2`, [k, v]);
    const fabrica = new Function('pool', 'setState', 'fetchT', 'CLOUD', 'TOKEN', 'process', 'console', `${partes.join('\n')}\nreturn updateCheck;`);
    return fabrica(
      pool,
      setState,
      async () => {
        throw new Error('o teste passa a oferta pronta (a carona da batida)');
      },
      'https://nuvem.teste/api/v1',
      'token-do-servidor',
      { env: { APP_VERSION: '1.32.1' } },
      consoleFalso,
    );
  }

  const estado = async () =>
    Object.fromEntries((await pool.query(`select chave, valor from sync_state order by chave`)).rows.map((l: any) => [l.chave, l.valor]));

  // As duas respostas da nuvem (`EdgeService.atualizacao`): a da verificação MAIS VELHA (montada às 10:00:00) e a da mais nova
  // (10:00:05), que já traz a 1.32.3 e o recolhimento da 1.32.1 que a loja roda.
  const oferta132_2 = {
    atualizar: true,
    ultima: '1.32.2',
    url: 'https://pacote.teste/1.32.2.zip',
    notas: 'notas da 1.32.2',
    versaoAtualRecolhida: false,
    ts: '2026-12-09T10:00:00.000Z',
  };
  const oferta132_3 = {
    atualizar: true,
    ultima: '1.32.3',
    url: 'https://pacote.teste/1.32.3.zip',
    notas: 'notas da 1.32.3',
    versaoAtualRecolhida: true,
    ts: '2026-12-09T10:00:05.000Z',
  };
  const comA132_3 = {
    update_disponivel: '1.32.3',
    update_url: 'https://pacote.teste/1.32.3.zip',
    update_notas: 'notas da 1.32.3',
    update_atual_recolhida: '1',
  };

  beforeAll(async () => {
    await pool.query(`create schema ${SCHEMA}`);
    await pool.query(`create table sync_state (chave text primary key, valor text)`);
  });
  afterAll(async () => {
    process.env = { ...ENV };
    await pool.query(apagarEsquemaDeTeste(SCHEMA));
    await pool.end();
  });
  beforeEach(async () => {
    await pool.query(`delete from sync_state`);
    logsDoDaemon.length = 0;
    process.env.APP_VERSION = '1.32.1';
    process.env.CLOUD_API = 'https://nuvem.teste/api/v1';
    process.env.SYNC_TOKEN = 'tok-teste';
  });

  it('cenário do auditor (duas verificações pela tela, respostas invertidas): fica a 1.32.3 com o recolhimento', async () => {
    // A verificação mais velha sai primeiro e a resposta dela demora; a mais nova sai depois e volta na hora.
    let soltarAVelha!: () => void;
    const velhaPresa = new Promise<void>((r) => (soltarAVelha = r));
    const velha = servico(async () => {
      await velhaPresa;
      return resposta(oferta132_2);
    });
    const nova = servico(async () => resposta(oferta132_3));
    const pVelha = velha.verificarAtualizacao();
    const rNova = await nova.verificarAtualizacao();
    expect(rNova).toMatchObject({ ok: true, disponivel: true, ultima: '1.32.3', versaoAtualRecolhida: true });
    expect(await estado()).toMatchObject(comA132_3);

    soltarAVelha(); // a resposta ATRASADA da mais velha chega agora
    const rVelha = await pVelha;
    // Antes: update_disponivel = 1.32.2 e update_atual_recolhida = '' — o aviso de recolhimento sumia.
    expect(await estado()).toMatchObject(comA132_3);
    const st: any = await servico(async () => resposta({})).statusAtualizacao();
    expect(st).toMatchObject({ disponivel: true, ultima: '1.32.3', notas: 'notas da 1.32.3', versaoAtualRecolhida: true });
    // A resposta à tela da verificação velha é a oferta guardada (antes: a 1.32.2, sem o recolhimento).
    expect(rVelha).toMatchObject({ ok: true, disponivel: true, ultima: '1.32.3', versaoAtualRecolhida: true });
  });

  it('a carona da batida (daemon) mais nova e a verificação da tela atrasada: vale a do daemon', async () => {
    await updateCheckDoDaemon()(oferta132_3);
    expect(await estado()).toMatchObject(comA132_3);
    await servico(async () => resposta(oferta132_2)).verificarAtualizacao();
    expect(await estado()).toMatchObject(comA132_3); // antes: 1.32.2 sem o recolhimento
  });

  it('a verificação da tela mais nova e a carona atrasada do daemon: vale a da tela (e o daemon não loga a velha)', async () => {
    await servico(async () => resposta(oferta132_3)).verificarAtualizacao();
    await updateCheckDoDaemon()(oferta132_2);
    expect(await estado()).toMatchObject(comA132_3); // antes: 1.32.2 sem o recolhimento
    expect(logsDoDaemon.join('\n')).not.toMatch(/1\.32\.2/);
  });

  it('a corrida de verdade: a gravação velha espera a trava da mais nova e, liberada, não grava por cima', async () => {
    // Uma gravação MAIS NOVA em curso (a transação segura a linha da revisão), como a do daemon no meio da instrução.
    await pool.query(`insert into sync_state (chave, valor) values ('update_oferta_revisao', '') on conflict (chave) do nothing`);
    const c = await pool.connect();
    try {
      const pidDaNova = (await c.query('select pg_backend_pid() as pid')).rows[0].pid;
      await c.query('begin');
      await c.query(`select valor from sync_state where chave = 'update_oferta_revisao' for update`);
      await c.query(
        `insert into sync_state (chave, valor) values ('update_disponivel', '1.32.3'), ('update_url', 'https://pacote.teste/1.32.3.zip'),
           ('update_notas', 'notas da 1.32.3'), ('update_atual_recolhida', '1'), ('update_verificado_em', '2026-12-09T10:00:06.000Z'),
           ('update_oferta_revisao', $1)
         on conflict (chave) do update set valor = excluded.valor`,
        [String(Date.parse(oferta132_3.ts))],
      );
      // A verificação velha (a resposta das 10:00:00) tenta gravar enquanto a nova não confirmou.
      const pVelha = servico(async () => resposta(oferta132_2)).verificarAtualizacao();
      // Espera a sessão da velha presa ATRÁS da transação do teste (V72) — nunca "qualquer espera de trava".
      for (let i = 0; ; i++) {
        const r = await pool.query(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [pidDaNova]);
        if (r.rows[0].n > 0) break;
        if (i > 200) throw new Error('a gravação velha não ficou presa atrás da nova');
        await new Promise((r) => setTimeout(r, 25));
      }
      await c.query('commit');
      await pVelha;
    } finally {
      c.release();
    }
    expect(await estado()).toMatchObject(comA132_3); // antes: a velha esperava e gravava por cima (1.32.2, sem o recolhimento)
  });

  it('controle: na ordem certa, a mais nova grava por cima nos dois escritores — e "sem versão nova" limpa a oferta', async () => {
    await servico(async () => resposta(oferta132_2)).verificarAtualizacao();
    expect(await estado()).toMatchObject({ update_disponivel: '1.32.2', update_atual_recolhida: '' });
    await updateCheckDoDaemon()(oferta132_3);
    expect(await estado()).toMatchObject(comA132_3);
    // Mais tarde, a distribuição tira a 1.32.3 do ar e a 1.32.1 deixa de estar recolhida: a oferta inteira sai.
    await servico(async () => resposta({ atualizar: false, ultima: '1.32.1', versaoAtualRecolhida: false, ts: '2026-12-09T10:05:00.000Z' })).verificarAtualizacao();
    expect(await estado()).toMatchObject({ update_disponivel: '', update_url: '', update_notas: '', update_atual_recolhida: '' });
    // A mesma resposta entregue duas vezes (o mesmo `ts`) não é "mais velha": grava de novo, sem efeito.
    await updateCheckDoDaemon()({ atualizar: false, ultima: '1.32.1', versaoAtualRecolhida: false, ts: '2026-12-09T10:05:00.000Z' });
    expect(await estado()).toMatchObject({ update_disponivel: '' });
  });
});
