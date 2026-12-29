// SÓ PARA SPECS — o caso do protótipo em memória: o freezer da batata da Loja Centro, que parou na queda de 26/01/2027, das 21:32 às 21:51, com
// o pedido feito em 27/01 às 09:50. As contas e as frases saem das funções de verdade; aqui só se monta o que o banco devolveria.
import { relogioDaLoja } from '../../cozinha/cozinha-contas';
import { type AparelhoLido, DE_FABRICA as AJUSTES_DE_FABRICA } from '../../manutencao/manutencao-dados';
import { DE_FABRICA } from '../ajustes/ajustes-da-nuvem';
import type { LojaNaNuvem } from '../manutencao-nuvem.comum';
import { doPrototipo } from '../prototipo.teste-spec';
import { type ParaATelaDoCaso, telaDoCaso } from './caso.tela';
import { type CasoLido, estadoDoCaso, type PassoLido, type TipoDoPasso } from './casos.leitura';
import type { Perda } from './comida-perdida';
import type { CasoComEstado } from './luz.leitura';

export const DO_DESENHO = doPrototipo();
export const relogio = relogioDaLoja('America/Sao_Paulo');
export const CAIU = relogio.instante('2027-01-26', '21:32');
export const VOLTOU = relogio.instante('2027-01-26', '21:51');

/** A Loja Centro vista no meio daquele dia. */
export const lojaEm = (hoje: string, mais: Partial<LojaNaNuvem> = {}): LojaNaNuvem => ({
  id: 'centro',
  nome: 'Loja Centro',
  fuso: 'America/Sao_Paulo',
  agora: relogio.instante(hoje, '12:00'),
  hoje,
  relogio,
  ajustes: AJUSTES_DE_FABRICA,
  nuvem: { ...DE_FABRICA, perguntaQueda: true },
  ...mais,
});

export const aparelhoDoDesenho = (id = 'batata', mais: Partial<AparelhoLido> = {}): AparelhoLido => {
  const a = DO_DESENHO.AP.find((x) => x.id === id);
  return {
    id,
    lojaId: a.l,
    nome: a.nome,
    tipo: 'gelo',
    emUso: true,
    marcaModelo: a.marca ?? null,
    serie: null,
    compradoEm: a.compra ?? null,
    garantiaMeses: a.meses ?? null,
    btu: null,
    etiquetaRef: null,
    ultimaParada: null,
    versao: '1',
    ...mais,
  } as AparelhoLido;
};

let n = 0;
export const passo = (tipo: TipoDoPasso | 'desfez', dia: string | null, mais: Partial<PassoLido> = {}): PassoLido => ({
  id: `passo-${++n}`,
  ordem: n,
  casoId: 'caso',
  tipo,
  dia,
  hora: null,
  numero: null,
  como: null,
  valorCentavos: null,
  nota: null,
  fotoRef: null,
  desfazId: null,
  por: 'marina',
  porNome: 'Marina Lopes',
  em: relogio.instante(dia ?? '2027-01-27', mais.hora ?? '10:00'),
  ...mais,
});

export const PROTOCOLO: string = DO_DESENHO.Q.prot;
export const PEDIDO = passo('pedido', DO_DESENHO.Q.pedido[0], { hora: DO_DESENHO.Q.pedido[1] });
export const O_NUMERO = passo('protocolo', DO_DESENHO.Q.pedido[0], { numero: PROTOCOLO });

export const casoCom = (passos: PassoLido[] = [], mais: Partial<CasoLido> = {}): CasoLido => ({
  id: 'caso',
  lojaId: 'centro',
  aparelhoId: 'batata',
  oQueHouve: 'Não liga mais, e o visor ficou apagado',
  guardaComida: true,
  instalacao: null,
  comida: [],
  versao: 1,
  criadoEm: relogio.instante('2027-01-27', '09:10'),
  criadoPor: 'marina',
  criadoPorNome: 'Marina Lopes',
  queda: { id: 'queda', lojaId: 'centro', origem: 'servidor', caiuEm: CAIU, voltouEm: VOLTOU, peloCaixa: false, resposta: 'parou', respondidaEm: null, respondidaPorNome: null, versao: 2 },
  passos,
  ...mais,
});

/** A comida perdida do desenho, como o Desperdício a guarda. */
export const COMIDA: Perda[] = DO_DESENHO.COMIDA.map(([nome, kg, porKg], i) => ({
  id: `perda-${i + 1}`,
  dia: '2027-01-27',
  nome,
  quantidade: kg,
  unidade: 'kg',
  valorCentavos: kg * porKg,
  fotoRef: `/midia/perda-${i + 1}.jpg`,
}));

export const comOEstadoEm = (hoje: string, caso: CasoLido, daCidade: string[] = [], aparelho = aparelhoDoDesenho()): CasoComEstado => ({
  caso,
  aparelho,
  loja: lojaEm(hoje),
  estado: estadoDoCaso(caso, relogio, hoje, daCidade),
});

/** A tela do caso, vista por quem vê valores, até o teste dizer outra coisa. */
export function telaEm(hoje: string, caso: CasoLido, mais: Partial<ParaATelaDoCaso> = {}, daCidade: string[] = []) {
  const x = comOEstadoEm(hoje, caso, daCidade, mais.aparelho);
  return telaDoCaso({
    ...x,
    lojas: [x.loja],
    temperatura: { antes: { valor: -18.4, em: relogio.instante('2027-01-26', '17:00') }, depois: { valor: -6.1, em: relogio.instante('2027-01-26', '23:10') }, quantasDepois: 1 },
    perdas: { perdas: COMIDA, ate: hoje < '2027-01-29' ? hoje : '2027-01-29', mais: false },
    pedidoDesde: null,
    veValores: true,
    muda: true,
    quem: { colaboradorId: 'marina', nome: 'Marina', categoria: 'gerente' },
    ...mais,
  });
}

/** Todos os momentos por que um caso passa, cada um com o dia em que é visto: os quatro do desenho e os que vêm entre eles. */
export const MOMENTOS: [string, string, PassoLido[]][] = [
  ['pedir', '2027-01-27', []],
  ['vistoria', '2027-01-28', [PEDIDO, O_NUMERO]],
  ['passou', '2027-01-29', [PEDIDO, O_NUMERO]],
  ['resposta', '2027-01-29', [PEDIDO, O_NUMERO, passo('vistoria', '2027-01-28', { como: 'sem_papel' })]],
  ['sem_resposta', '2027-02-13', [PEDIDO, O_NUMERO, passo('vistoria', '2027-01-28', { como: 'com_papel' })]],
  ['negou', '2027-02-12', [PEDIDO, O_NUMERO, passo('vistoria', '2027-01-28', { como: 'com_papel' }), passo('resposta', '2027-02-12', { como: 'nao' })]],
  ['pagar', '2027-02-13', [PEDIDO, O_NUMERO, passo('vistoria', '2027-01-28', { como: 'com_papel' }), passo('resposta', '2027-02-12', { como: 'sim' })]],
  ['sem_pagamento', '2027-03-05', [PEDIDO, O_NUMERO, passo('vistoria', '2027-01-28', { como: 'com_papel' }), passo('resposta', '2027-02-12', { como: 'sim' })]],
  [
    'fim',
    '2027-03-01',
    [PEDIDO, O_NUMERO, passo('vistoria', '2027-01-28', { como: 'com_papel' }), passo('resposta', '2027-02-12', { como: 'sim' }), passo('pago', '2027-02-26', { como: 'pagaram', valorCentavos: 389000 })],
  ],
];
