import { PgDialect } from 'drizzle-orm/pg-core';
import { DiretoriaService } from './diretoria.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DES-R1-23 (auditoria de Desempenho, rodada 1, 04/12/2026): a Visão C&O procurava cada filial nas cinco listas de agregados
// (tarefas, desperdício, escala, estoque e vendas) com `find` — 100 filiais = 25.250 comparações. Agora cada agregado vira
// um Map pela loja, montado uma vez. A prova não mede tempo: as cinco listas (e a das vendas, que o total da rede filtra) vão
// num Proxy que conta as leituras de posição; a equivalência confere campo a campo a saída contra a projeção de antes, com
// ordens diferentes, loja sem agregado, linha sem loja, loja fora da lista, número em texto e linha repetida (vale a primeira).

const dialeto = new PgDialect();
const TENANT = '00000000-0000-4000-8000-000000000023';
const loja = (n: number) => `00000000-0000-4000-8023-${String(n).padStart(12, '0')}`;

/** Um gerador fixo (a mesma "mistura" em toda execução). */
function misturar<T>(lista: T[], semente: number): T[] {
  const out = [...lista];
  let s = semente;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

interface Entrada {
  unidades: any[];
  tarefas: any[];
  desp: any[];
  escala: any[];
  estoque: any[];
  vendas: any[];
}

/** O banco de mentira: cada consulta pelo texto; as listas dos agregados contam as leituras de posição. */
function banco(e: Entrada) {
  const leituras = { n: 0 };
  const contada = (arr: any[]) =>
    new Proxy(arr, {
      get(alvo, chave, receptor) {
        if (typeof chave === 'string' && /^\d+$/.test(chave)) leituras.n++;
        return Reflect.get(alvo, chave, receptor);
      },
    });
  const db = {
    execute: async (q: any) => {
      const texto = dialeto.sqlToQuery(q).sql;
      if (/select id, nome from unidade/.test(texto)) return { rows: e.unidades };
      if (/from pedido_externo pe/.test(texto)) return { rows: contada(e.vendas) };
      if (/from tarefa_instancia/.test(texto)) return { rows: contada(e.tarefas) };
      if (/from desperdicio/.test(texto)) return { rows: contada(e.desp) };
      if (/from escala_alocacao/.test(texto)) return { rows: contada(e.escala) };
      return { rows: contada(e.estoque) }; // o estoque abaixo do mínimo por loja (a única outra consulta)
    },
  };
  return { db, leituras };
}

/** A projeção de antes, escrita aqui como régua: `find` em cada lista (a primeira linha da loja). */
function projecaoDeAntes(e: Entrada) {
  const by = (arr: any[], id: string) => arr.find((r) => r.unidade_id === id);
  return e.unidades.map((u: any) => {
    const t = by(e.tarefas, u.id);
    const total = Number(t?.total ?? 0);
    const feitas = Number(t?.feitas ?? 0);
    const d = by(e.desp, u.id);
    const es = by(e.escala, u.id);
    const est = by(e.estoque, u.id);
    const v = by(e.vendas, u.id);
    return {
      id: u.id,
      nome: u.nome,
      faturamento: Number(Number(v?.faturado ?? 0).toFixed(2)),
      gorjeta: Number(Number(v?.gorjeta ?? 0).toFixed(2)),
      vendas: Number(v?.vendas ?? 0),
      tarefas: { total, feitas, pct: total ? Math.round((feitas / total) * 100) : 0 },
      desperdicio: { total: Number(d?.total ?? 0), quantidade: Number(d?.qtd ?? 0) },
      escala: { vagas: Number(es?.vagas ?? 0), preenchidas: Number(es?.preenchidas ?? 0) },
      estoqueAbaixoMinimo: Number(est?.total ?? 0),
    };
  });
}

/** Uma rede de n filiais: um agregado por filial em cada lista, na ordem pedida (a mesma das filiais ou misturada). */
function rede(n: number, ordem: 'mesma' | 'misturada'): Entrada {
  const unidades = Array.from({ length: n }, (_, i) => ({ id: loja(i + 1), nome: `Filial ${String(i + 1).padStart(3, '0')}` }));
  const cada = (f: (u: any, i: number) => any, semente: number) => {
    const l = unidades.map(f);
    return ordem === 'mesma' ? l : misturar(l, semente);
  };
  return {
    unidades,
    tarefas: cada((u, i) => ({ unidade_id: u.id, total: String(10 + (i % 7)), feitas: String(i % 9) }), 1),
    desp: cada((u, i) => ({ unidade_id: u.id, total: String(i % 4), qtd: String((i % 5) * 1.5) }), 2),
    escala: cada((u, i) => ({ unidade_id: u.id, vagas: String(3 + (i % 3)), preenchidas: String(i % 4) }), 3),
    estoque: cada((u, i) => ({ unidade_id: u.id, total: String(i % 6) }), 4),
    vendas: cada((u, i) => ({ unidade_id: u.id, faturado: String(100 + i * 3.333), gorjeta: String(i % 3), vendas: 1 + (i % 11) }), 5),
  };
}

describe('DES-R1-23 — a projeção da Visão C&O com um Map por agregado', () => {
  // A contagem: 100 filiais na mesma ordem das listas (o cenário do auditor). Antes, a k-ésima filial lia k posições em cada
  // uma das cinco listas: 5 × 5.050 = 25.250, mais as 100 do total da rede. Agora cada lista é lida uma vez: 5 × 100 + 100.
  it('contagem: 100 filiais — 25.350 leituras de posição → 600', async () => {
    const e = rede(100, 'mesma');
    const { db, leituras } = banco(e);
    const r = await new DiretoriaService(db as any).multiunidade(TENANT);
    expect(leituras.n).toBeLessThanOrEqual(6 * 100); // antes: 25.350
    expect(r.unidades).toEqual(projecaoDeAntes(e));
  });

  it('contagem: 500 filiais misturadas — cada lista lida uma vez só', async () => {
    const e = rede(500, 'misturada');
    const { db, leituras } = banco(e);
    const r = await new DiretoriaService(db as any).multiunidade(TENANT);
    expect(leituras.n).toBeLessThanOrEqual(6 * 500);
    expect(r.unidades).toEqual(projecaoDeAntes(e));
  });

  // Equivalência (passa no antigo e no novo): 14, 100 e 500 filiais, nas duas ordens, campo a campo e o total da rede.
  it.each([
    [14, 'mesma'],
    [14, 'misturada'],
    [100, 'misturada'],
    [500, 'mesma'],
  ] as const)('equivalência: %i filiais, ordem %s — as linhas iguais às de antes e o total da rede somando as linhas', async (n, ordem) => {
    const e = rede(n, ordem);
    const r = await new DiretoriaService(banco(e).db as any).multiunidade(TENANT);
    const antes = projecaoDeAntes(e);
    expect(r.unidades).toEqual(antes);
    expect(r.rede.lojas).toBe(n);
    expect(r.rede.vendas).toBe(antes.reduce((s, l) => s + l.vendas, 0));
    expect(r.rede.estoqueCritico).toBe(antes.reduce((s, l) => s + l.estoqueAbaixoMinimo, 0));
  });

  it('os casos de borda: loja sem agregado, linha sem loja, loja fora da lista, linha repetida (vale a primeira), rede vazia', async () => {
    const [a, b, c, fora] = [1, 2, 3, 99].map(loja);
    const e: Entrada = {
      unidades: [
        { id: a, nome: 'Barra' },
        { id: b, nome: 'Centro' },
        { id: c, nome: 'Tijuca' },
      ],
      tarefas: [
        { unidade_id: null, total: '50', feitas: '50' }, // sem loja: não vai a nenhuma linha
        { unidade_id: b, total: '4', feitas: '3' },
        { unidade_id: b, total: '99', feitas: '0' }, // repetida: vale a primeira, como no `find`
      ],
      desp: [{ unidade_id: c, total: '2', qtd: '1.25' }],
      escala: [],
      estoque: [{ unidade_id: a, total: '7' }],
      vendas: [
        { unidade_id: fora, faturado: '10.004', gorjeta: '1', vendas: 2 }, // loja desativada: só no total da rede
        { unidade_id: null, faturado: '5', gorjeta: '0', vendas: 1 },
        { unidade_id: a, faturado: '120.556', gorjeta: '3.5', vendas: 4 },
      ],
    };
    const r = await new DiretoriaService(banco(e).db as any).multiunidade(TENANT);
    expect(r.unidades).toEqual(projecaoDeAntes(e));
    expect(r.unidades.map((l: any) => [l.nome, l.faturamento, l.tarefas.total, l.desperdicio.quantidade, l.estoqueAbaixoMinimo])).toEqual([
      ['Barra', 120.56, 0, 0, 7],
      ['Centro', 0, 4, 0, 0],
      ['Tijuca', 0, 0, 1.25, 0],
    ]);
    expect(r.rede).toMatchObject({ vendas: 7, semLoja: { faturamento: 15, gorjeta: 1, vendas: 3 }, lojas: 3 });

    const vazia = await new DiretoriaService(banco({ unidades: [], tarefas: [], desp: [], escala: [], estoque: [], vendas: [] }).db as any).multiunidade(TENANT);
    expect(vazia).toEqual({ unidades: [], rede: { faturamento: 0, gorjeta: 0, vendas: 0, desperdicios: 0, conclusaoMedia: 0, estoqueCritico: 0, lojas: 0 } });
  });
});
