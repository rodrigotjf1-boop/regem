import { randomUUID } from 'node:crypto';
import { somarDias } from '../../common/data';
import { diaDaSemanaDe } from '../../common/horario-da-data';
import { anteciparAoBanco, passarAoBanco } from '../perfil-cliente/calendario-regra';
import { HORIZONTE, type SaidaPrevista } from './caixa.regras';
import type { TaxasDoDinheiro } from './credito';
import type { BaseDoCaixa } from './e-se';
import { oQueEntra, type FormaQueEntra } from './entradas-do-caixa';

// OS NÚMEROS DO DESENHO (`mockups/regem-caixa-e-contratos.html`): a semana do Carnaval de 2027, com a data de hoje dele. As provas das contas,
// das frases e do Mister partem todas daqui.

export const HOJE = '2027-01-29';
export const FIM = somarDias(HOJE, HORIZONTE);
export const SALDO = 2_814_000;
export const SALDO_EM = '2027-01-28';
export const MINIMO = 300_000;
export const LOJA = randomUUID();
export const TAXAS: TaxasDoDinheiro = { antecipar: 0.17, giro: 0.34, garantida: 0.56, especial: 2.17 };

/** De domingo a sábado: o que cai na hora (Pix e dinheiro) e o que cai no dia de banco seguinte (cartão e aplicativos). */
export const NA_HORA = [120_000, 95_000, 95_000, 105_000, 115_000, 170_000, 190_000];
export const DEPOIS = [450_000, 325_000, 350_000, 380_000, 410_000, 630_000, 670_000];
/** O Carnaval vende menos. */
export const FRACO: Record<string, number> = { '2027-02-07': 0.9, '2027-02-08': 0.8, '2027-02-09': 0.7, '2027-02-10': 0.9 };
export const peso = (_loja: string, dia: string): number => FRACO[dia] ?? 1;

export const FORMAS: FormaQueEntra[] = [
  { lojaId: LOJA, nome: 'Dinheiro e Pix', cartao: false, prazo: 0, porDia: NA_HORA, vendas: new Map() },
  { lojaId: LOJA, nome: 'Cartão', cartao: true, prazo: 1, porDia: DEPOIS, vendas: new Map([[SALDO_EM, DEPOIS[diaDaSemanaDe(SALDO_EM)]]]) },
];

const saida = (dia: string, nome: string, centavos: number, mais: Partial<SaidaPrevista>): SaidaPrevista => ({
  dia, nome, centavos, chave: `titulo:${nome}:${dia}`, deOnde: 'lancada', previsao: false, estimado: false, ids: [], folha: false, paga: false,
  lojaId: LOJA, fornecedorId: null, entrega: null, mudouDe: null, ...mais,
});
export const lancada = (dia: string, nome: string, centavos: number): SaidaPrevista => saida(dia, nome, centavos, {});
export const compra = (dia: string, nome: string, centavos: number, entrega = dia): SaidaPrevista =>
  saida(dia, nome, centavos, { chave: `costume:${nome}:${entrega}`, deOnde: 'costume', previsao: true, estimado: true, entrega });

/** As contas do desenho, já no dia em que saem do banco. */
export const SAIDAS: SaidaPrevista[] = (() => {
  const L: SaidaPrevista[] = [];
  for (let d = HOJE; d <= FIM; d = somarDias(d, 1)) {
    if (diaDaSemanaDe(d) === 2) L.push(compra(d, 'Carne', 820_000));
    if (diaDaSemanaDe(d) === 4) L.push(compra(d, 'Hortifruti', 240_000));
    if (diaDaSemanaDe(d) === 5) L.push(compra(passarAoBanco(d), 'Bebida e mercearia', 450_000, somarDias(d, -1)));
  }
  ['2027-02', '2027-03', '2027-04'].forEach((mes, i) => {
    L.push(
      lancada(['2027-02-05', '2027-03-05', '2027-04-06'][i], 'Salários', 3_820_000),
      lancada(passarAoBanco(`${mes}-05`), 'Aluguel da Loja Norte', 697_600),
      lancada(`${mes}-05`, 'Retirada dos sócios', 800_000),
      lancada(passarAoBanco(`${mes}-08`), 'Internet, sistemas e segurança', 130_000),
      lancada(passarAoBanco(`${mes}-10`), 'Aluguel da Loja Centro', 974_000),
      lancada(passarAoBanco(`${mes}-10`), 'Contador, IPTU e seguro', 305_000),
      lancada(passarAoBanco(`${mes}-15`), 'Luz da Loja Norte, água e gás', 700_000),
      lancada(passarAoBanco(`${mes}-18`), 'Luz da Loja Centro', 712_000),
      lancada(anteciparAoBanco(`${mes}-20`), 'FGTS, INSS e IR', 780_000),
      lancada(passarAoBanco(`${mes}-20`), 'DAS', 890_000),
    );
  });
  L.push(lancada('2027-03-22', 'Férias do Bruno', 310_000), ...['2027-02-07', '2027-02-08', '2027-02-09'].map((d) => lancada(d, 'Diárias do Carnaval', 120_000)));
  return L;
})();

export const BASE: BaseDoCaixa = {
  hoje: HOJE, ate: FIM, saldos: [{ lojas: null, centavos: SALDO, em: SALDO_EM }], entra: oQueEntra({ hoje: HOJE, ate: FIM, formas: FORMAS, peso }), saidas: SAIDAS, minimoCentavos: MINIMO,
};

/** O menor saldo de cada semana, no centavo, e a situação dela. */
export const SEMANAS: [string, number, 'falta' | 'aperta' | 'folga'][] = [
  ['2027-01-29', 2_944_000, 'folga'], ['2027-02-01', 221_400, 'aperta'], ['2027-02-08', -518_100, 'falta'], ['2027-02-15', 1_127_400, 'folga'],
  ['2027-02-22', 1_992_400, 'folga'], ['2027-03-01', 109_800, 'aperta'], ['2027-03-08', 910_800, 'folga'], ['2027-03-15', 1_698_800, 'folga'],
  ['2027-03-22', 2_253_800, 'folga'], ['2027-03-29', 4_848_800, 'folga'], ['2027-04-05', 2_126_200, 'folga'], ['2027-04-12', 3_312_200, 'folga'],
  ['2027-04-19', 2_825_200, 'folga'], ['2027-04-26', 5_420_200, 'folga'],
];
export const SALDO_NO_FIM = 6_130_200;
