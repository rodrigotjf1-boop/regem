import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import * as novo from './sessao-encerrada';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DES-R1-38 (auditoria de Desempenho, rodada 2, 05/12/2026): a memória das sessões encerradas (`sessao-encerrada.ts`, R3-01 /
// ERR-534 — conferida em TODA requisição pelo guarda e pelo tempo real) varria as entradas vencidas a CADA inclusão quando
// passava de 5 mil sessões: 6 mil sessões numa janela de 30 s = 5.494.500 visitas às entradas do `Map`. Agora a varredura
// coletiva roda no máximo uma vez a cada 30 s em cada memória, e cada consulta continua conferindo o vencimento da própria
// entrada. A prova conta as visitas às entradas das duas memórias (o iterador do `Map` instrumentado, só nos `Map` cujas chaves
// são sessões) com o relógio fixo, num roteiro de janela inicial, cache quente, saída voluntária, expiração e saída feita por
// outro processo — e confere, contra a cópia literal do arquivo antigo, todas as respostas e todas as idas ao banco.

const JTI = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const T0 = Date.parse('2026-12-05T15:00:00Z');
const EXP_SEG = Math.floor(T0 / 1000) + 12 * 3600; // o token de 12 h
let relogio = T0;

/** A cópia literal do arquivo antigo (a régua da equivalência), com memória própria. */
function moduloAntigo() {
  const JTI_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const CONFERIDA_MS = 30_000;
  const LIMPAR_ACIMA_DE = 5_000;
  const encerradas = new Map<string, number>();
  const conferidas = new Map<string, number>();
  function jtiDoToken(payload: any): string | null {
    const j = payload?.jti;
    return typeof j === 'string' && JTI_RE.test(j) ? j.toLowerCase() : null;
  }
  function limparVencidas(agora: number) {
    if (encerradas.size > LIMPAR_ACIMA_DE) for (const [j, vence] of encerradas) if (vence <= agora) encerradas.delete(j);
    if (conferidas.size > LIMPAR_ACIMA_DE) for (const [j, ate] of conferidas) if (ate <= agora) conferidas.delete(j);
  }
  function anotarEncerrada(jti: string, venceEmMs: number) {
    const agora = Date.now();
    limparVencidas(agora);
    encerradas.set(jti, venceEmMs);
    conferidas.delete(jti);
  }
  async function sessaoEncerrada(db: any, payload: any): Promise<boolean> {
    const jti = jtiDoToken(payload);
    if (!jti) return false;
    const agora = Date.now();
    const vence = encerradas.get(jti);
    if (vence !== undefined) {
      if (vence > agora) return true;
      encerradas.delete(jti);
    }
    const ate = conferidas.get(jti);
    if (ate !== undefined && ate > agora) return false;
    if (!db) return false;
    try {
      const r: any = await db.execute(sql`select expira_em from sessao_encerrada where jti = ${jti}::uuid limit 1`);
      const linha = ((r.rows ?? r) as any[])[0];
      limparVencidas(agora);
      if (linha) {
        encerradas.set(jti, new Date(linha.expira_em).getTime());
        return true;
      }
      conferidas.set(jti, agora + CONFERIDA_MS);
      return false;
    } catch {
      return false;
    }
  }
  async function encerrarSessao(db: any, payload: any): Promise<boolean> {
    const jti = jtiDoToken(payload);
    const expSeg = Number(payload?.exp);
    if (!jti || !Number.isFinite(expSeg)) return false;
    const venceEmMs = expSeg * 1000;
    if (venceEmMs <= Date.now()) return false;
    anotarEncerrada(jti, venceEmMs);
    const r: any = await db.execute(sql`
    insert into sessao_encerrada (jti, expira_em) values (${jti}::uuid, to_timestamp(${expSeg}))
    on conflict (jti) do nothing
    returning jti`);
    const nova = ((r.rows ?? r) as any[]).length > 0;
    if (nova) await db.execute(sql`delete from sessao_encerrada where expira_em < now() - interval '1 day'`);
    return nova;
  }
  return { sessaoEncerrada, encerrarSessao, anotarEncerrada, esquecer: () => (encerradas.clear(), conferidas.clear()) };
}

type Impl = ReturnType<typeof moduloAntigo>;
const moduloNovo: Impl = {
  sessaoEncerrada: novo.sessaoEncerrada as any,
  encerrarSessao: novo.encerrarSessao as any,
  anotarEncerrada: novo.anotarEncerrada,
  esquecer: novo.esquecerMemoriaDasSessoes,
};

// As visitas às entradas: o iterador do `Map` conta o `next` só nos `Map` grandes cujas chaves são sessões (as duas memórias).
const visitas = { n: 0 };
const iteradorOriginal = Map.prototype[Symbol.iterator];
function ehMemoriaDeSessoes(m: Map<unknown, unknown>) {
  if (m.size < 1000) return false;
  const k = m.keys().next().value;
  return typeof k === 'string' && JTI.test(k);
}
beforeAll(() => {
  (Map.prototype as any)[Symbol.iterator] = function (this: Map<unknown, unknown>) {
    const it = iteradorOriginal.call(this);
    if (!ehMemoriaDeSessoes(this)) return it;
    return {
      next() {
        const r = it.next();
        if (!r.done) visitas.n++;
        return r;
      },
      [Symbol.iterator]() {
        return this;
      },
    };
  };
});
afterAll(() => {
  (Map.prototype as any)[Symbol.iterator] = iteradorOriginal;
});
beforeEach(() => {
  relogio = T0;
  jest.spyOn(Date, 'now').mockImplementation(() => relogio);
  novo.esquecerMemoriaDasSessoes();
});
afterEach(() => jest.restoreAllMocks());

const dialeto = new PgDialect();
/** O banco de mentira da `sessao_encerrada`: as linhas por jti e o registro de cada ida (select, insert, delete). */
function bancoDeMentira() {
  const linhas = new Map<string, Date>();
  const idas: string[] = [];
  const db = {
    execute: async (q: any) => {
      const { sql: texto, params } = dialeto.sqlToQuery(q);
      if (/select expira_em from sessao_encerrada/.test(texto)) {
        idas.push(`select ${params[0]}`);
        const e = linhas.get(String(params[0]));
        return { rows: e ? [{ expira_em: e }] : [] };
      }
      if (/insert into sessao_encerrada/.test(texto)) {
        idas.push(`insert ${params[0]}`);
        const j = String(params[0]);
        if (linhas.has(j)) return { rows: [] };
        linhas.set(j, new Date(Number(params[1]) * 1000));
        return { rows: [{ jti: j }] };
      }
      if (/delete from sessao_encerrada/.test(texto)) return idas.push('delete'), { rows: [] };
      throw new Error(`consulta inesperada: ${texto}`);
    },
  };
  return { db, linhas, idas };
}

const jti = (k: number) => `00000000-0000-4000-8007-${String(k).padStart(12, '0')}`;
const token = (k: number) => ({ jti: jti(k), exp: EXP_SEG, sub: `pessoa-${k}` });

/**
 * O roteiro: (A) janela inicial — N sessões conferidas pela 1ª vez no mesmo instante; (B) cache quente — as N de novo 1 s
 * depois; (C) saída voluntária de `sair` sessões e as N conferidas; (D) expiração — 31 s depois, as N de novo (a conferência
 * "não encerrada" venceu e volta ao banco); (E) outra máquina encerra uma sessão pelo banco: vale aqui quando a conferência
 * dela vence. Devolve as respostas, as idas ao banco e as visitas de cada fase.
 */
async function roteiro(impl: Impl, n: number, sair: number) {
  const { db, linhas, idas } = bancoDeMentira();
  const respostas: boolean[] = [];
  const visitasPorFase: number[] = [];
  const fase = async (passo: () => Promise<void>) => {
    visitas.n = 0;
    await passo();
    visitasPorFase.push(visitas.n);
  };
  const conferirTodas = async () => {
    for (let k = 0; k < n; k++) respostas.push(await impl.sessaoEncerrada(db, token(k)));
  };
  relogio = T0;
  await fase(conferirTodas); // A
  relogio = T0 + 1_000;
  await fase(conferirTodas); // B
  await fase(async () => {
    for (let k = 0; k < sair; k++) respostas.push(await impl.encerrarSessao(db, token(k)));
    await conferirTodas();
  }); // C
  relogio = T0 + 31_000;
  await fase(conferirTodas); // D
  const outra = sair + 100; // uma das que seguem abertas
  await fase(async () => {
    relogio = T0 + 40_000;
    linhas.set(jti(outra), new Date(EXP_SEG * 1000)); // a saída feita por OUTRO processo (só no banco)
    respostas.push(await impl.sessaoEncerrada(db, token(outra))); // ainda dentro dos 30 s da conferência: segue valendo
    relogio = T0 + 62_000;
    respostas.push(await impl.sessaoEncerrada(db, token(outra))); // a conferência venceu: o banco diz encerrada
  }); // E
  return { respostas, idas, visitasPorFase };
}

describe('DES-R1-38 — a limpeza da memória das sessões encerradas é cadenciada', () => {
  it('contagem: 6.000 sessões — a janela inicial 5.494.500 visitas → 5.001; o roteiro inteiro 11.000.500 → 16.001', async () => {
    const antigo = await roteiro(moduloAntigo(), 6_000, 500);
    expect(antigo.visitasPorFase).toEqual([5_494_500, 0, 2_875_250, 2_625_250, 5_500]);
    const atual = await roteiro(moduloNovo, 6_000, 500);
    // Uma varredura na janela inicial (a 5.001ª inclusão), nenhuma na saída voluntária (dentro dos 30 s), uma na expiração e
    // uma na saída de outro processo (cada uma 30 s ou mais depois da anterior).
    expect(atual.visitasPorFase).toEqual([5_001, 0, 0, 5_500, 5_500]);
    expect(antigo.visitasPorFase.reduce((s, x) => s + x, 0)).toBe(11_000_500);
    expect(atual.visitasPorFase.reduce((s, x) => s + x, 0)).toBe(16_001);
  });

  it('equivalência: as mesmas respostas e as mesmas idas ao banco no roteiro inteiro (6.000 sessões e 1.000 sessões)', async () => {
    for (const [n, sair] of [
      [6_000, 500],
      [1_000, 300],
    ]) {
      const antigo = await roteiro(moduloAntigo(), n, sair);
      novo.esquecerMemoriaDasSessoes();
      const atual = await roteiro(moduloNovo, n, sair);
      expect(atual.respostas).toEqual(antigo.respostas);
      expect(atual.idas).toEqual(antigo.idas);
      // As respostas que importam: as que saíram recusadas na hora, as abertas e a encerrada por outro processo.
      const recusadas = atual.respostas.filter((r) => r).length;
      expect(recusadas).toBe(sair /* saídas */ + sair /* C */ + sair /* D */ + 1 /* E */);
      expect(atual.respostas.slice(-2)).toEqual([false, true]);
      // Com 1.000 sessões, nenhuma varredura nos dois (a memória nunca passa de 5 mil).
      if (n === 1_000) expect([antigo.visitasPorFase, atual.visitasPorFase]).toEqual([[0, 0, 0, 0, 0], [0, 0, 0, 0, 0]]);
    }
  });

  it('com a varredura em pausa (acima de 5 mil e dentro dos 30 s), a sessão encerrada é recusada na hora e o vencimento vale em cada consulta', async () => {
    const { db } = bancoDeMentira();
    for (let k = 0; k < 5_100; k++) await novo.sessaoEncerrada(db as any, token(k)); // passa de 5 mil: varre uma vez, em T0
    relogio = T0 + 1_000;
    visitas.n = 0;
    // A saída feita aqui vale na hora — sem banco nenhum —, mesmo sem a varredura.
    novo.anotarEncerrada(jti(42), EXP_SEG * 1000);
    expect(await novo.sessaoEncerrada(undefined, token(42))).toBe(true);
    // A encerrada cujo token já venceu não segura a sessão: o vencimento é conferido na própria consulta.
    novo.anotarEncerrada(jti(43), T0 + 500);
    expect(await novo.sessaoEncerrada(undefined, token(43))).toBe(false);
    const visitasNaPausa = visitas.n;
    // A conferência "não encerrada" que venceu volta ao banco na consulta seguinte (aqui o banco diz encerrada).
    const outro = bancoDeMentira();
    outro.linhas.set(jti(44), new Date(EXP_SEG * 1000));
    relogio = T0 + 30_000;
    expect(await novo.sessaoEncerrada(outro.db as any, token(44))).toBe(true);
    expect(outro.idas).toEqual([`select ${jti(44)}`]);
    // E nada disso dependeu da varredura coletiva: ela não rodou nesse meio-tempo (no arquivo antigo, cada saída varria 5.100).
    expect(visitasNaPausa).toBe(0);
  });
});
