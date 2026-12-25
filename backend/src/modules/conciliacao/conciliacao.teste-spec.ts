import type { Caiu, Canal, Contexto, Debito, Parte, ParteDoMes, Recebivel, Situacao } from './conciliacao.regras';

// OS 16 RECEBÍVEIS DO PROTÓTIPO (`mockups/regem-conciliacao.html`, dezembro de 2026; tudo inventado) como tabela de casos: o que
// entra e o que tem de sair, em centavos. Usado pelas specs das regras; não é código da API.

export const FIM_DO_EXTRATO = '2026-12-22';
export const CENTRO = 'aaaaaaaa-0000-4000-8000-000000000001';
export const NORTE = 'aaaaaaaa-0000-4000-8000-000000000002';

/** O extrato das duas lojas, de 23/11 a 22/12. */
export const CONTEXTO: Contexto = { diasDeEspera: 5, trechos: () => [{ de: '2026-11-23', ate: FIM_DO_EXTRATO }] };

interface Caso {
  id: string;
  r: Recebivel;
  devia: number | null;
  dif: number | null;
  situacao: Situacao;
}

const parte = (rotulo: string, centavos: number): Parte => ({ chave: rotulo, rotulo, centavos });
const deb = (tipo: Debito['tipo'], centavos: number, texto: string, dia?: string, pedido?: string): Debito => ({ tipo, centavos, texto, dia: dia ?? null, pedido: pedido ?? null });
let n = 0;
const caiu = (dia: string, centavos: number): Caiu => ({ lancamentoId: `lanc-${++n}`, dia, centavos, como: 'sozinho' });

function caso(id: string, canal: Canal, unidadeId: string, vend: number, previsto: string, esperado: Pick<Caso, 'devia' | 'dif' | 'situacao'>, x: Partial<Recebivel> = {}): Caso {
  return {
    id,
    ...esperado,
    r: {
      chave: id, canal, unidadeId, loja: unidadeId === CENTRO ? 'Loja Centro' : 'Loja Norte', nome: id, detalhe: '', pedidos: null, de: null, ate: null,
      previsto, vendCentavos: vend, partes: [], debitos: [], caiu: [], falta: null, semVenda: false, prazo: null, taxa: null, marcas: [], ...x,
    },
  };
}

export const CASOS: Caso[] = [
  caso('if16', 'ifood', CENTRO, 418_000, '2026-12-16', { devia: 326_200, dif: -12_000, situacao: 'diferenca' }, {
    pedidos: 64,
    partes: [parte('Pagos na entrega', 23_000), parte('Comissão', 50_160), parte('Pagamento online', 12_640), parte('Promoção paga pela loja', 6_000)],
    debitos: [
      deb('exp', 4_700, 'Pedido 4410 cancelado pelo iFood depois de entregue', '2026-12-12', '4410'),
      deb('exp', 3_800, 'Pedido 4427 cancelado pelo iFood depois de entregue', '2026-12-13', '4427'),
      deb('falta', 3_500, '"Ajuste", sem descrição'),
    ],
    caiu: [caiu('2026-12-16', 314_200)],
  }),
  caso('if23', 'ifood', CENTRO, 451_200, '2026-12-23', { devia: 360_032, dif: -360_032, situacao: 'caminho' }, {
    pedidos: 69,
    partes: [parte('Pagos na entrega', 19_200), parte('Comissão', 54_144), parte('Pagamento online', 13_824), parte('Promoção paga pela loja', 4_000)],
  }),
  caso('if09ln', 'ifood', NORTE, 290_500, '2026-12-09', { devia: 235_696, dif: -235_696, situacao: 'retido' }, {
    pedidos: 45,
    partes: [parte('Pagos na entrega', 11_000), parte('Comissão', 34_860), parte('Pagamento online', 8_944)],
    debitos: [deb('retido', 235_696, 'contrato de crédito ou negociação de recebíveis ligada ao CNPJ')],
  }),
  caso('n99a', '99', CENTRO, 194_000, '2026-12-16', { devia: 162_646, dif: 0, situacao: 'bateu' }, {
    pedidos: 31,
    partes: [parte('Comissão', 21_146), parte('Taxa de pagamento', 6_208), parte('Promoção paga pela loja', 4_000)],
    caiu: [caiu('2026-12-16', 162_646)],
  }),
  caso('n99b', '99', CENTRO, 178_800, '2026-12-23', { devia: 153_589, dif: -153_589, situacao: 'caminho' }, { pedidos: 29, partes: [parte('Comissão', 19_489), parte('Taxa de pagamento', 5_722)] }),
  caso('n99ln09', '99', NORTE, 140_500, '2026-12-09', { devia: 120_689, dif: -120_689, situacao: 'naocaiu' }, { pedidos: 22, partes: [parte('Comissão', 15_315), parte('Taxa de pagamento', 4_496)] }),
  caso('n99ln02', '99', NORTE, 127_600, '2026-12-02', { devia: 109_609, dif: -1_240, situacao: 'aceito' }, {
    pedidos: 20,
    partes: [parte('Comissão', 13_908), parte('Taxa de pagamento', 4_083)],
    debitos: [deb('aceito', 1_240, 'Conferi no app da 99: é a reclamação do pedido de 27/11.', '2026-12-04')],
    caiu: [caiu('2026-12-02', 108_369)],
  }),
  caso('maqcr', 'maq', CENTRO, 1_840_000, '2026-12-22', { devia: 1_794_184, dif: -5_520, situacao: 'acima' }, {
    partes: [parte('Taxa combinada', 45_816)],
    debitos: [deb('taxa', 5_520, 'cobrou 2,79%')],
    caiu: [caiu('2026-12-22', 1_788_664)],
    taxa: { combinada: 249, cobrada: 279, baseCentavos: 1_840_000 },
  }),
  caso('maqdb', 'maq', CENTRO, 930_000, '2026-12-22', { devia: 919_770, dif: 0, situacao: 'bateu' }, { partes: [parte('Taxa combinada', 10_230)], caiu: [caiu('2026-12-22', 919_770)] }),
  caso('pix', 'pix', CENTRO, 633_350, '2026-12-22', { devia: 627_080, dif: 0, situacao: 'bateu' }, { partes: [parte('Taxa do Pix', 6_270)], caiu: [caiu('2026-12-22', 627_080)] }),
  caso('med1187', 'pix', CENTRO, 8_650, '2026-12-02', { devia: 8_564, dif: -8_650, situacao: 'golpe' }, {
    pedidos: 1,
    partes: [parte('Taxa do Pix', 86)],
    debitos: [deb('golpe', 8_650, 'Devolvido por suspeita de golpe', '2026-12-19', '1187')],
    caiu: [caiu('2026-12-02', 8_564), caiu('2026-12-19', -8_650)],
  }),
  caso('vale', 'vale', CENTRO, 215_000, '2026-11-30', { devia: 207_260, dif: 0, situacao: 'acima' }, {
    partes: [parte('Taxa combinada', 7_740)],
    caiu: [caiu('2026-12-04', 207_260)],
    prazo: { combinado: 15, real: 19, passou: true },
  }),
  caso('dep', 'dep', CENTRO, 312_000, '2026-12-21', { devia: 312_000, dif: 0, situacao: 'bateu' }, { caiu: [caiu('2026-12-21', 312_000)] }),
  caso('semvenda', 'fora', CENTRO, 0, '2026-12-21', { devia: null, dif: null, situacao: 'semvenda' }, { semVenda: true, caiu: [caiu('2026-12-21', 25_000)] }),
  caso('anota', 'anota', CENTRO, 1_486_000, '2026-12-21', { devia: null, dif: null, situacao: 'faltadado' }, { falta: 'a planilha do portal do iFood Pago', caiu: [caiu('2026-12-21', 1_421_235)] }),
  caso('maqln', 'maq', NORTE, 911_200, '2026-12-22', { devia: null, dif: null, situacao: 'faltadado' }, { falta: 'o relatório da maquininha da Loja Norte', caiu: [caiu('2026-12-22', 894_030)] }),
];

/** Dezembro com o iFood informado: 11 recebíveis na conta (o protótipo com a porta financeira). */
export const DEZEMBRO: { recebiveis: number; devia: number; caiu: number; partes: Record<ParteDoMes, number>; canais: [Canal, number, number][] } = {
  recebiveis: 11,
  devia: 4_823_698,
  caiu: 4_439_903,
  partes: { retido: 235_696, naocaiu: 120_689, golpe: 8_650, taxa: 5_520, exp: 9_740, falta: 3_500 },
  canais: [
    ['ifood', 561_896, 314_200],
    ['99', 392_944, 271_015],
    ['maq', 2_713_954, 2_708_434],
    ['pix', 635_644, 626_994],
    ['vale', 207_260, 207_260],
    ['dep', 312_000, 312_000],
  ],
};

/** Dezembro como é hoje, sem a porta financeira do iFood: as três semanas dele viram "Falta o dado" e saem da conta. */
export const DEZEMBRO_SEM_O_IFOOD: typeof DEZEMBRO = {
  recebiveis: 9,
  devia: 4_261_802,
  caiu: 4_125_703,
  partes: { retido: 0, naocaiu: 120_689, golpe: 8_650, taxa: 5_520, exp: 1_240, falta: 0 },
  canais: DEZEMBRO.canais.slice(1),
};

export const semOIfood = (r: Recebivel): Recebivel =>
  r.canal === 'ifood' ? { ...r, partes: [], debitos: [], falta: 'o que o iFood informa de cada repasse' } : r;
