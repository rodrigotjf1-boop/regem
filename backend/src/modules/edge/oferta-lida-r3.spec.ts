import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { EdgeService } from './edge.service';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R2-27 — reteste da auditoria do Edge R3 (PDF 6062b7b7, PARCIAL): a #1695 fez a loja gravar a oferta só se a revisão dela
// for a mais nova, mas a revisão era o `ts: new Date()` da RESPOSTA da distribuição. Na distribuição real, uma consulta à
// `edge_release` retida logo depois de LER a publicação antiga (1.32.2, sem recolhimento) respondeu DEPOIS da que já via a 1.32.3
// com a 1.32.1 recolhida (14:42:05.773) — com a revisão .809: a loja voltou à 1.32.2 e perdeu o aviso. E a retida ainda deixava a
// lista velha no cache de 30 s. Agora a revisão é o instante do BANCO na leitura (a mesma instrução), viaja com o cache, e o cache
// só troca por uma leitura mais nova.
//
// Postgres de verdade num schema só deste teste: a `edge_release` (da distribuição) e o `sync_state` (da loja) — nenhuma outra spec
// os enxerga (ERR-990). A leitura retida: a consulta de verdade roda e a DEVOLUÇÃO fica presa até o teste soltar (o que o auditor
// fez). As respostas chegam à loja na ordem de CHEGADA, pelos dois escritores: o daemon (a carona da batida, a função de verdade
// extraída do `sync-daemon.mjs`) e a verificação da tela (`EdgeService.verificarAtualizacao`).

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
if (!URL_PG) console.warn('oferta-lida-r3.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

descrever('EDGE-R2-27 (reteste R3) — a revisão da oferta é a da LEITURA da publicação, não a da resposta', () => {
  const SCHEMA = `teste_oferta_r3_${process.pid}_${Date.now()}`;
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA}`, max: 4 });
  const db: any = drizzle(pool);
  const TENANT = '7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5d';
  const ENV = { ...process.env };

  // ===== A distribuição: o banco com a consulta que pode ser RETIDA depois de ler, ou cancelada =====
  type Retencao = { lida: Promise<void>; soltar: () => void };
  let proxima: { avisarLida: () => void; solta: Promise<void> } | null = null;
  let falharAProxima = false;
  const bancoDaNuvem = {
    execute: async (q: any) => {
      if (falharAProxima) {
        falharAProxima = false;
        const e: any = new Error('canceling statement due to user request');
        e.code = '57014';
        throw e;
      }
      const r = await db.execute(q);
      const ret = proxima;
      proxima = null;
      if (ret) {
        ret.avisarLida(); // a consulta JÁ LEU — a devolução fica presa aqui
        await ret.solta;
      }
      return r;
    },
  };
  function reterAProxima(): Retencao {
    let avisarLida!: () => void;
    let soltar!: () => void;
    const lida = new Promise<void>((r) => (avisarLida = r));
    const solta = new Promise<void>((r) => (soltar = r));
    proxima = { avisarLida, solta };
    return { lida, soltar };
  }
  const nuvem: any = new EdgeService(bancoDaNuvem as any);
  const avisosDaNuvem: string[] = [];
  nuvem.logger = { warn: (m: string) => avisosDaNuvem.push(String(m)), log: () => undefined, error: () => undefined };

  // ===== A loja: os dois escritores da oferta =====
  function updateCheckDoDaemon(): (j: any) => Promise<void> {
    const partes = [
      trechoDaFuncao('async function gravarEstados('),
      trechoDaFuncao('function revisaoDaOferta('),
      trechoDaFuncao('async function gravarOfertaDaAtualizacao('),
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
      { warn: () => undefined, log: () => undefined, error: () => undefined },
    );
  }
  /** A verificação da tela no servidor da loja (a API), com a resposta da distribuição dada pelo teste. */
  function verificacaoDaTela(info: any): Promise<any> {
    const s: any = new EdgeService(db);
    s.garanteEdge = () => undefined;
    s.lerProgresso = () => null;
    s.versaoRevertida = () => null;
    s.logger = { warn: () => undefined, log: () => undefined, error: () => undefined };
    s.transporteDaNuvem = async () => ({ ok: true, status: 200, json: async () => info, text: async () => '' });
    return s.verificarAtualizacao();
  }

  const estado = async () =>
    Object.fromEntries((await pool.query(`select chave, valor from sync_state order by chave`)).rows.map((l: any) => [l.chave, l.valor]));
  const comA132_3 = {
    update_disponivel: '1.32.3',
    update_url: 'https://pacote.teste/1.32.3.zip',
    update_notas: 'notas da 1.32.3',
    update_atual_recolhida: '1',
  };

  /** A distribuição publica a 1.32.3 e recolhe a 1.32.1 (a que a loja roda). */
  async function publicarA132_3ERecolherA132_1() {
    await pool.query(
      `insert into edge_release (versao, url, sha256, assinatura, notas, publicado_em)
       values ('1.32.3', 'https://pacote.teste/1.32.3.zip', 'c3', 's3', 'notas da 1.32.3', now())`,
    );
    await pool.query(`update edge_release set recolhido = true where versao = '1.32.1'`);
  }

  beforeAll(async () => {
    await pool.query(`create schema ${SCHEMA}`);
    await pool.query(`create table sync_state (chave text primary key, valor text)`);
    await pool.query(`create table edge_release (versao text primary key, url text, sha256 text, assinatura text,
      assinatura_v2 text, expira_em timestamptz, notas text, percentual integer, lojas_piloto text[],
      pausado boolean not null default false, recolhido boolean not null default false, publicado_em timestamptz not null default now())`);
  });
  afterAll(async () => {
    process.env = { ...ENV };
    (EdgeService as any).cacheReleases = null;
    await pool.query(apagarEsquemaDeTeste(SCHEMA));
    await pool.end();
  });
  beforeEach(async () => {
    (EdgeService as any).cacheReleases = null;
    proxima = null;
    falharAProxima = false;
    await pool.query(`delete from sync_state`);
    await pool.query(`delete from edge_release`);
    // Publicado antes: a 1.32.1 (a da loja) e a 1.32.2, em 100%, sem recolhimento.
    await pool.query(
      `insert into edge_release (versao, url, sha256, assinatura, notas, publicado_em) values
         ('1.32.1', 'https://pacote.teste/1.32.1.zip', 'c1', 's1', 'notas da 1.32.1', now() - interval '2 hours'),
         ('1.32.2', 'https://pacote.teste/1.32.2.zip', 'c2', 's2', 'notas da 1.32.2', now() - interval '1 hour')`,
    );
    for (const k of ['EDGE_LATEST_VERSION', 'EDGE_UPDATE_URL', 'EDGE_UPDATE_SHA256', 'EDGE_UPDATE_SIG', 'EDGE_UPDATE_NOTAS']) delete process.env[k];
    process.env.APP_VERSION = '1.32.1';
    process.env.CLOUD_API = 'https://nuvem.teste/api/v1';
    process.env.SYNC_TOKEN = 'tok-teste';
  });

  /**
   * O cenário do auditor até a resposta retida voltar: devolve as duas respostas da distribuição (a nova chegou antes à loja).
   * `outraInstancia`: a nova foi servida por OUTRO processo da API (a troca da VPS, duas réplicas) — o cache dele não é o da retida,
   * que responde com o que ELA leu.
   */
  async function respostasInvertidas(chegouANova: (rB: any) => Promise<void>, outraInstancia: boolean) {
    const retida = reterAProxima();
    const pA = nuvem.atualizacao('1.32.1', TENANT); // a 1ª consulta LÊ a publicação antiga…
    await retida.lida; // …e a devolução fica retida
    await publicarA132_3ERecolherA132_1();
    await espera(5); // a 2ª leitura num milissegundo seguinte (a revisão é em ms)
    const rB = await nuvem.atualizacao('1.32.1', TENANT);
    expect(rB).toMatchObject({ atualizar: true, ultima: '1.32.3', versaoAtualRecolhida: true });
    if (outraInstancia) (EdgeService as any).cacheReleases = null;
    await chegouANova(rB);
    expect(await estado()).toMatchObject(comA132_3);
    retida.soltar();
    const rA = await pA;
    return { rA, rB };
  }

  it('cenário do auditor (a carona da batida): a resposta da leitura retida chega por último e a loja fica com a 1.32.3 e o aviso', async () => {
    const updateCheck = updateCheckDoDaemon();
    const { rA, rB } = await respostasInvertidas((rB) => updateCheck(rB), true);
    expect(rA).toMatchObject({ atualizar: true, ultima: '1.32.2', versaoAtualRecolhida: false }); // a velha, como foi lida
    // A revisão é a da LEITURA: a retida leu antes (antes: a hora da RESPOSTA — maior que a da nova).
    expect(Date.parse(rA.ts)).toBeLessThan(Date.parse(rB.ts));
    await updateCheck(rA); // chega à loja depois da nova
    // Antes: update_disponivel = 1.32.2 e update_atual_recolhida = '' — o painel voltava à 1.32.2 e o aviso sumia.
    expect(await estado()).toMatchObject(comA132_3);
  });

  it('o mesmo pela verificação da tela (a API da loja): a resposta retida não volta a oferta', async () => {
    const { rA } = await respostasInvertidas(async (rB) => {
      expect(await verificacaoDaTela(rB)).toMatchObject({ ok: true, ultima: '1.32.3', versaoAtualRecolhida: true });
    }, true);
    expect(rA).toMatchObject({ ultima: '1.32.2', versaoAtualRecolhida: false });
    const tela = await verificacaoDaTela(rA);
    expect(await estado()).toMatchObject(comA132_3); // antes: 1.32.2 sem o recolhimento
    // A tela recebe a oferta guardada (a mais nova), não "1.32.2 sem aviso".
    expect(tela).toMatchObject({ ok: true, disponivel: true, ultima: '1.32.3', versaoAtualRecolhida: true });
  });

  it('o cache de 30 s: a leitura retida não põe a lista velha no lugar da nova, e a resposta do cache leva a revisão da leitura', async () => {
    const updateCheck = updateCheckDoDaemon();
    const { rA, rB } = await respostasInvertidas((rB) => updateCheck(rB), false);
    // No MESMO processo, a retida encontra o cache com uma leitura mais nova: vale a mais nova, com a revisão dela (V64).
    expect(rA).toMatchObject({ ultima: '1.32.3', versaoAtualRecolhida: true });
    expect(Date.parse(rA.ts)).toBeLessThanOrEqual(Date.parse(rB.ts));
    await updateCheck(rA);
    expect(await estado()).toMatchObject(comA132_3);
    // Ainda dentro dos 30 s: a resposta sai do cache — a da leitura MAIS NOVA (antes: a retida tinha gravado a lista velha).
    const rC = await nuvem.atualizacao('1.32.1', TENANT);
    expect(rC).toMatchObject({ atualizar: true, ultima: '1.32.3', versaoAtualRecolhida: true });
    // E não "rejuvenesce": a revisão é a da leitura que encheu o cache (antes: a hora de cada resposta).
    expect(rC.ts).toBe(rB.ts);
    await espera(20);
    expect((await nuvem.atualizacao('1.32.1', TENANT)).ts).toBe(rB.ts);
    await updateCheck(rC);
    expect(await estado()).toMatchObject(comA132_3);
  });

  it('a leitura que FALHA não vira "sem atualização" com revisão nova: vale a última lida, com a revisão dela; sem nenhuma, erro', async () => {
    const updateCheck = updateCheckDoDaemon();
    await updateCheck(await nuvem.atualizacao('1.32.1', TENANT)); // a 1.32.2 guardada na loja
    await publicarA132_3ERecolherA132_1();
    (EdgeService as any).cacheReleases.em -= 31_000; // passaram os 30 s
    await espera(5);
    const r2 = await nuvem.atualizacao('1.32.1', TENANT);
    await updateCheck(r2);
    expect(await estado()).toMatchObject(comA132_3);
    // Os 30 s passam de novo e a consulta seguinte é cancelada (57014).
    (EdgeService as any).cacheReleases.em -= 31_000;
    avisosDaNuvem.length = 0;
    falharAProxima = true;
    const r3 = await nuvem.atualizacao('1.32.1', TENANT);
    // Antes: a falha virava a lista vazia → a oferta do env ("sem atualização", sem recolhimento) com a hora da resposta → a loja
    // gravava por cima e o aviso sumia (e a lista vazia ficava 30 s no cache). Agora: a última lida, com a revisão DELA.
    expect(r3).toMatchObject({ atualizar: true, ultima: '1.32.3', versaoAtualRecolhida: true });
    expect(r3.ts).toBe(r2.ts);
    expect(avisosDaNuvem.join('\n')).toMatch(/vale a última leitura/);
    await updateCheck(r3);
    expect(await estado()).toMatchObject(comA132_3);
    // O processo que acabou de subir (nenhuma leitura ainda) com a consulta cancelada: a resposta é ERRO — como a batida faz, sem
    // resposta não há oferta, e a loja fica com o que tinha.
    (EdgeService as any).cacheReleases = null;
    falharAProxima = true;
    let resposta: any = null;
    let falhou = false;
    await nuvem.atualizacao('1.32.1', TENANT).then(
      (r: any) => (resposta = r),
      () => (falhou = true),
    );
    if (resposta) await updateCheck(resposta);
    expect([falhou, resposta]).toEqual([true, null]);
    expect(await estado()).toMatchObject(comA132_3);
    // A próxima leitura (sem cache envenenado) traz a 1.32.3.
    expect(await nuvem.atualizacao('1.32.1', TENANT)).toMatchObject({ ultima: '1.32.3', versaoAtualRecolhida: true });
  });

  it('controle: na ordem certa a mais nova vale; a leitura seguinte (cache vencido) traz revisão maior; a tabela vazia vai ao env', async () => {
    const updateCheck = updateCheckDoDaemon();
    const r1 = await nuvem.atualizacao('1.32.1', TENANT);
    await updateCheck(r1);
    expect(await estado()).toMatchObject({ update_disponivel: '1.32.2', update_atual_recolhida: '' });
    await publicarA132_3ERecolherA132_1();
    (EdgeService as any).cacheReleases = null;
    await espera(5);
    const r2 = await nuvem.atualizacao('1.32.1', TENANT);
    expect(Date.parse(r2.ts)).toBeGreaterThan(Date.parse(r1.ts));
    await updateCheck(r2);
    expect(await estado()).toMatchObject(comA132_3);
    // Nada publicado: a oferta do env, com a revisão da leitura (o instante do banco, não o da resposta).
    await pool.query(`delete from edge_release`);
    (EdgeService as any).cacheReleases = null;
    const antes = Date.now();
    const r3 = await nuvem.atualizacao('1.32.1', TENANT);
    expect(r3).toMatchObject({ atualizar: false, ultima: '1.32.1', versaoAtualRecolhida: false });
    expect(Math.abs(Date.parse(r3.ts) - antes)).toBeLessThan(5_000);
  });
});
