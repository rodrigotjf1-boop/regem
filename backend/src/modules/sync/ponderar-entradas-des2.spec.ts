jest.mock('../../common/custo-loja', () => ({
  ...jest.requireActual('../../common/custo-loja'),
  ponderarCustoDaEntrada: jest.fn(),
  contarLojas: jest.fn(),
}));
jest.mock('../../common/trava-do-insumo', () => ({
  ...jest.requireActual('../../common/trava-do-insumo'),
  travarInsumos: jest.fn(),
}));

import * as custoLoja from '../../common/custo-loja';
import * as trava from '../../common/trava-do-insumo';
import { ponderarEntradasQueSubiram } from './sync.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DES-R1-36 (auditoria de Desempenho, rodada 2, 05/12/2026): o push da loja grava a página de movimentos e pondera as entradas
// novas (`ponderarEntradasQueSubiram`, EST-R2-01) — e, para cada entrada, varria o RESTO do lote inteiro (de todos os insumos)
// atrás dos movimentos seguintes do mesmo insumo, dentro da transação: 200 entradas de 40 insumos = 40.400 leituras de
// `item_id`. Agora os ids de cada insumo são indexados uma vez, depois da ordem cronológica, com um cursor por insumo que anda
// em todo movimento dele (a saída também). A prova roda a função de verdade com a trava e a ponderação trocadas por
// gravadores (nada de banco), conta as leituras de `item_id` por `Proxy` e confere, contra a cópia literal do corpo antigo,
// os MESMOS argumentos e a MESMA ordem das chamadas à trava e à ponderação — inclusive os ids dos movimentos posteriores que
// ficam fora do saldo "antes" — nos cinco cenários do auditor.

const T = '00000000-0000-4000-8001-000000000036';
const chamadas: any[][] = [];
let lojas = 1;

beforeEach(() => {
  chamadas.length = 0;
  lojas = 1;
  (custoLoja.ponderarCustoDaEntrada as jest.Mock).mockImplementation(async (_tx: any, ...args: any[]) => void chamadas.push(['ponderar', ...args]));
  (custoLoja.contarLojas as jest.Mock).mockImplementation(async (_tx: any, tenantId: string) => (chamadas.push(['contarLojas', tenantId]), lojas));
  (trava.travarInsumos as jest.Mock).mockImplementation(async (_tx: any, ...args: any[]) => void chamadas.push(['travar', ...args]));
});

const ENTRADAS_QUE_PONDERAM = new Set(['compra_item', 'recebimento_item', 'producao']);

/** A cópia literal do corpo antigo (a régua da equivalência), chamando a mesma trava e a mesma ponderação. */
async function ponderarAntigo(tx: any, tenantId: string, movimentos: any[], itensNovos: Set<string> = new Set()): Promise<number> {
  const momento = (x: unknown) => (x instanceof Date ? x.getTime() : Date.parse(String(x)));
  const emOrdem = [...movimentos].sort(
    (a, b) => momento(a.created_at) - momento(b.created_at) || String(a.id).localeCompare(String(b.id)),
  );
  const pondera = (m: any) =>
    m.tipo === 'entrada' &&
    m.custo_unitario != null &&
    ENTRADAS_QUE_PONDERAM.has(String(m.ref_tipo ?? '')) &&
    Number(m.quantidade) > 0;
  const candidatas = emOrdem.filter(pondera);
  if (!candidatas.length) return 0;
  const novosFora = itensNovos.size && (await custoLoja.contarLojas(tx, tenantId)) <= 1 ? itensNovos : new Set<string>();
  const aPonderar = new Set(candidatas.filter((m) => !novosFora.has(String(m.item_id))));
  if (!aPonderar.size) return 0;
  await trava.travarInsumos(tx, tenantId, [...aPonderar].map((m) => String(m.item_id)));
  for (let i = 0; i < emOrdem.length; i++) {
    const m = emOrdem[i];
    if (!aPonderar.has(m)) continue;
    const depois = emOrdem
      .slice(i + 1)
      .filter((x) => String(x.item_id) === String(m.item_id))
      .map((x) => String(x.id));
    await custoLoja.ponderarCustoDaEntrada(tx, tenantId, String(m.id), String(m.item_id), Number(m.quantidade), Number(m.custo_unitario), depois);
  }
  return aPonderar.size;
}

const idMov = (n: number) => `00000000-0000-4000-8005-${String(n).padStart(12, '0')}`;
const idInsumo = (n: number) => `00000000-0000-4000-8006-${String(n).padStart(12, '0')}`;
const BASE = Date.parse('2026-12-05T13:00:00Z');

interface Mov {
  id: string;
  item_id: string;
  tipo: string;
  quantidade: unknown;
  custo_unitario: unknown;
  ref_tipo: string | null;
  created_at: unknown;
}

/** Os movimentos com um contador de leituras de `item_id` (o `Proxy` em cada linha). */
function contados(movs: Mov[]) {
  const leituras = { n: 0 };
  const lista = movs.map(
    (m) =>
      new Proxy(m, {
        get(alvo, chave, rec) {
          if (chave === 'item_id') leituras.n++;
          return Reflect.get(alvo, chave, rec);
        },
      }),
  );
  return { lista, leituras };
}

/** Roda os dois caminhos sobre a MESMA entrada e devolve o retorno e as chamadas de cada um. */
async function osDois(movs: Mov[], itensNovos?: Set<string>) {
  chamadas.length = 0;
  const rAntigo = await ponderarAntigo({}, T, movs, itensNovos);
  const doAntigo = chamadas.splice(0);
  const rNovo = await ponderarEntradasQueSubiram({}, T, movs as any, itensNovos);
  const doNovo = chamadas.splice(0);
  return { rAntigo, rNovo, doAntigo, doNovo };
}

/** 1) 200 entradas de compra de 40 insumos, chegando na ordem INVERTIDA (a página vem do mais novo ao mais velho). */
function duzentasEntradas(): Mov[] {
  const movs: Mov[] = [];
  for (let n = 1; n <= 200; n++)
    movs.push({
      id: idMov(n),
      item_id: idInsumo(((n * 7) % 40) + 1),
      tipo: 'entrada',
      quantidade: String(1 + (n % 9)),
      custo_unitario: (10 + (n % 13) / 4).toFixed(2),
      ref_tipo: n % 5 === 0 ? 'recebimento_item' : 'compra_item',
      created_at: new Date(BASE + n * 60_000),
    });
  return movs.reverse();
}

/**
 * 2) O lote misto de uma loja: entradas que ponderam, saídas (venda, perda), entradas que NÃO ponderam (devolução, ajuste,
 * sem custo, quantidade zero), a produção, horários repetidos (desempate pelo id), datas em texto e em Date, e insumos novos.
 */
function loteMisto(): Mov[] {
  const movs: Mov[] = [];
  const tipos: [string, string | null, unknown, unknown][] = [
    ['entrada', 'compra_item', '5', '12.50'],
    ['saida', 'venda', '2', null],
    ['entrada', 'devolucao', '1', '9.00'], // não pondera
    ['entrada', 'recebimento_item', '3', '11.00'],
    ['saida', 'perda', '1', null],
    ['entrada', 'producao', '4', '7.25'],
    ['entrada', 'compra_item', '6', null], // sem custo: não pondera
    ['entrada', 'compra_item', '0', '8.00'], // quantidade zero: não pondera
    ['entrada', 'ajuste', '2', '10.00'], // não pondera
  ];
  for (let n = 1; n <= 160; n++) {
    const [tipo, ref, qtd, custo] = tipos[n % tipos.length];
    // A cada 4 movimentos o horário se repete (o desempate é o id); metade das datas em texto, como o JSON do push.
    const instante = BASE + Math.floor(n / 4) * 30_000;
    movs.push({
      id: idMov(1000 + ((n * 37) % 160)),
      item_id: idInsumo(((n * 11) % 25) + 1),
      tipo,
      quantidade: qtd,
      custo_unitario: custo,
      ref_tipo: ref,
      created_at: n % 2 ? new Date(instante) : new Date(instante).toISOString(),
    });
  }
  // A página chega fora de ordem.
  return movs.sort((a, b) => (a.id < b.id ? 1 : -1));
}

const novos = new Set([idInsumo(3), idInsumo(7), idInsumo(19)]);

describe('DES-R1-36 — a ponderação das entradas que subiram indexa os movimentos por insumo', () => {
  it('contagem: 200 entradas de 40 insumos — 40.400 leituras de item_id no corpo antigo → 600; as mesmas chamadas', async () => {
    const movs = duzentasEntradas();
    const regua = contados(movs);
    chamadas.length = 0;
    expect(await ponderarAntigo({}, T, regua.lista)).toBe(200);
    const doAntigo = chamadas.splice(0);
    expect(regua.leituras.n).toBe(40_400);

    const medida = contados(movs);
    expect(await ponderarEntradasQueSubiram({}, T, medida.lista as any)).toBe(200);
    // A lista dos que ponderam (200) + a trava (200) + o índice por insumo (200): uma leitura por linha em cada passo.
    expect(medida.leituras.n).toBe(600);
    expect(chamadas).toEqual(doAntigo);
  });

  it('contagem no lote misto de uma loja com insumos novos: cada linha lida no máximo 3 vezes (o antigo, quadrático)', async () => {
    const movs = loteMisto();
    const regua = contados(movs);
    await ponderarAntigo({}, T, regua.lista, novos);
    const medida = contados(movs);
    await ponderarEntradasQueSubiram({}, T, medida.lista as any, novos);
    expect(medida.leituras.n).toBeLessThanOrEqual(3 * movs.length);
    // 53 candidatas + 47 que ponderam (6 são de insumos novos) + 160 do índice = 260, contra 7.493 no corpo antigo.
    expect([regua.leituras.n, medida.leituras.n]).toEqual([7_493, 260]);
  });

  it('equivalência: os mesmos argumentos e a mesma ordem das chamadas à trava e à ponderação nos cinco cenários', async () => {
    // 1) Duas lojas, 200 entradas de compra, ordem de chegada invertida.
    lojas = 2;
    let r = await osDois(duzentasEntradas());
    expect(r.rNovo).toBe(r.rAntigo);
    expect(r.doNovo).toEqual(r.doAntigo);
    expect(r.doNovo.filter((c) => c[0] === 'ponderar')).toHaveLength(200);
    // A ordem cronológica: a 1ª ponderada é a mais velha (o movimento 1), com os seguintes do MESMO insumo fora do "antes".
    const primeira = r.doNovo.find((c) => c[0] === 'ponderar')!;
    expect(primeira.slice(1, 3)).toEqual([T, idMov(1)]);
    expect(primeira[6]).toEqual(
      duzentasEntradas()
        .reverse()
        .filter((m, i) => i > 0 && m.item_id === primeira[3])
        .map((m) => m.id),
    );

    // 2) Uma loja, lote misto, com insumos novos: as entradas deles ficam fora (o cadastro já trouxe o custo da loja), mas os
    //    movimentos deles seguem na lista dos que vêm depois de cada entrada — e as saídas também andam o cursor.
    lojas = 1;
    r = await osDois(loteMisto(), novos);
    expect(r.rNovo).toBe(r.rAntigo);
    expect(r.doNovo).toEqual(r.doAntigo);
    expect(r.doNovo[0]).toEqual(['contarLojas', T]);
    const ponderados = r.doNovo.filter((c) => c[0] === 'ponderar');
    expect(ponderados.length).toBeGreaterThan(30);
    expect(ponderados.some((c) => novos.has(c[3]))).toBe(false);

    // 3) O mesmo lote com duas lojas: os insumos novos ponderam normalmente.
    lojas = 2;
    r = await osDois(loteMisto(), novos);
    expect(r.rNovo).toBe(r.rAntigo);
    expect(r.doNovo).toEqual(r.doAntigo);
    expect(r.doNovo.filter((c) => c[0] === 'ponderar').some((c) => novos.has(c[3]))).toBe(true);

    // 4) Tudo no MESMO instante: só o id decide a ordem; um insumo com uma entrada e duas saídas depois dela.
    const mesmo = new Date(BASE).toISOString();
    const empatados: Mov[] = [
      { id: idMov(9), item_id: idInsumo(1), tipo: 'saida', quantidade: '1', custo_unitario: null, ref_tipo: 'venda', created_at: mesmo },
      { id: idMov(2), item_id: idInsumo(1), tipo: 'entrada', quantidade: '4', custo_unitario: '5.00', ref_tipo: 'compra_item', created_at: mesmo },
      { id: idMov(5), item_id: idInsumo(2), tipo: 'entrada', quantidade: '2', custo_unitario: '3.00', ref_tipo: 'producao', created_at: mesmo },
      { id: idMov(7), item_id: idInsumo(1), tipo: 'saida', quantidade: '1', custo_unitario: null, ref_tipo: 'perda', created_at: mesmo },
      { id: idMov(3), item_id: idInsumo(1), tipo: 'entrada', quantidade: '1', custo_unitario: '6.00', ref_tipo: 'recebimento_item', created_at: mesmo },
    ];
    r = await osDois(empatados);
    expect(r.doNovo).toEqual(r.doAntigo);
    expect(r.doNovo).toEqual([
      ['travar', T, [idInsumo(1), idInsumo(1), idInsumo(2)]],
      ['ponderar', T, idMov(2), idInsumo(1), 4, 5, [idMov(3), idMov(7), idMov(9)]],
      ['ponderar', T, idMov(3), idInsumo(1), 1, 6, [idMov(7), idMov(9)]],
      ['ponderar', T, idMov(5), idInsumo(2), 2, 3, []],
    ]);

    // 5) Nada a ponderar: só saídas (nem a trava), e só entradas de insumos novos numa empresa de uma loja (conta as lojas e para).
    lojas = 1;
    r = await osDois(empatados.filter((m) => m.tipo === 'saida'));
    expect([r.rAntigo, r.rNovo, r.doAntigo, r.doNovo]).toEqual([0, 0, [], []]);
    r = await osDois(empatados.filter((m) => m.item_id === idInsumo(2)), new Set([idInsumo(2)]));
    expect([r.rAntigo, r.rNovo, r.doAntigo, r.doNovo]).toEqual([0, 0, [['contarLojas', T]], [['contarLojas', T]]]);
  });
});
