import type { ContaDeConsumo } from './partes-da-conta';
import type { LoteDoVale, RegraDoVale } from './vale-da-lei';

// O VALE, A MAQUININHA E AS CONTAS DE CONSUMO DO DESENHO (`mockups/regem-lucro-do-prato-e-taxas.html`), com os números que o script da página
// calcula. São a tabela de casos das contas puras, da leitura no banco e das respostas que o roteiro da tela usa. Operadoras, lojas e números são
// inventados.

export const REGRA_DO_DESENHO: RegraDoVale = { tetoCentesimos: 360, prazoDias: 15 };
export const MES_DO_DESENHO = '2026-12';

/** As três operadoras: o que vendeu, a taxa, a outra cobrança e os dias do repasse. As vendas do lote acabam em 31/12, menos onde diz. */
export const VALES_DO_DESENHO = [
  { nome: 'Vale Sol', modalidade: 'vr', vendeu: 842_000, vendas: 96, taxa: 510, outras: [{ rotulo: 'Anuidade', centavos: 2_990 }], de: '2026-12-01', ate: '2026-12-18', previsto: '2027-01-01', aMais: 15_620, situacao: 'taxa', dias: 14 },
  { nome: 'Vale Verde', modalidade: 'vr', vendeu: 596_000, vendas: 71, taxa: 360, outras: [], de: '2026-12-01', ate: '2026-12-12', previsto: '2027-01-03', aMais: 0, situacao: 'prazo', dias: 22 },
  { nome: 'Vale Lua', modalidade: 'va', vendeu: 318_000, vendas: 38, taxa: 350, outras: [], de: '2026-12-01', ate: '2026-12-20', previsto: '2027-01-01', aMais: 0, situacao: 'certo', dias: 12 },
] as const;

export const parte = (centavos: number, centesimos: number): number => Math.round((centavos * centesimos) / 10_000);

/** O lote de cada operadora, como a leitura do banco o devolve. */
export const LOTES_DO_DESENHO: LoteDoVale[] = VALES_DO_DESENHO.map((v, i) => ({
  id: `lote-${i + 1}`, unidadeId: 'centro', quemCobra: v.nome, de: v.de, ate: v.ate, previsto: v.previsto, caiu: null, vendas: v.vendas, brutoCentavos: v.vendeu,
  taxaCentavos: parte(v.vendeu, v.taxa), taxaInformada: v.taxa, outras: [...v.outras],
}));

/** A conta de luz da Loja Centro em dezembro de 2025 e de 2026: a energia, a bandeira e a iluminação somam o total. */
export const LUZ_DO_DESENHO: { antes: ContaDeConsumo; agora: ContaDeConsumo } = {
  antes: { mes: '2025-12-01', dias: 30, consumo: 4_610, centavos: 438_890, bandeiraCentavos: 8_690, bandeiraCor: 'amarela', iluminacaoCentavos: 7_002 },
  agora: { mes: '2026-12-01', dias: 31, consumo: 4_820, centavos: 497_998, bandeiraCentavos: 21_512, bandeiraCor: 'vermelha 1', iluminacaoCentavos: 7_500 },
};
const agua = (mes: string, dias: number, consumo: number, centavos: number): ContaDeConsumo => ({ mes, dias, consumo, centavos, bandeiraCentavos: null, bandeiraCor: null, iluminacaoCentavos: null });
export const AGUA_DO_DESENHO = { antes: agua('2026-11-01', 30, 31, 86_820), agora: agua('2026-12-01', 31, 46, 138_650) };

/** As duas fotos do relógio, em horário de São Paulo: fechou ontem às 23h40, abriu hoje às 8h10. */
export const RELOGIO_DO_DESENHO = {
  fechou: { centesimos: 128_460, em: new Date('2027-01-05T02:40:00Z') },
  abriu: { centesimos: 128_542, em: new Date('2027-01-05T11:10:00Z') },
};

/** As quedas da internet da Loja Norte: o dia, a hora em que caiu e quantos minutos ficou fora. */
export const INTERNET_DO_DESENHO = {
  mensalCentavos: 18_990,
  fidelidadeAte: '2027-03-06',
  quedas: [
    { caiuEm: new Date('2026-12-12T22:10:00Z'), minutos: 130 },
    { caiuEm: new Date('2026-12-19T23:00:00Z'), minutos: 200 },
    { caiuEm: new Date('2026-12-27T21:30:00Z'), minutos: 70 },
  ].map((q) => ({ ...q, voltouEm: new Date(q.caiuEm.getTime() + q.minutos * 60_000) })),
};

/** A antecipação da Loja Norte e o crédito do mês, na maquininha. */
export const MAQUININHA_DO_DESENHO = { antecipado: 1_864_000, taxaDaAntecipacao: 210, credito: 4_130_000, taxaDoCredito: 290, taxaDoDebito: 100 };
