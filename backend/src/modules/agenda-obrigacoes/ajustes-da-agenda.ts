// QUANDO O REGEM AVISA — as opções de cada aviso da agenda e a de fábrica (aba "Ajustes" do protótipo). Funções puras. O banco guarda só o
// que a pessoa mudou; o que falta, ou o que uma versão nova não conhece mais, vale o de fábrica. O aviso do último dia seguro não está aqui:
// ele sai sempre.

export type ValorDoAviso = string | number | boolean;
type Aviso = { nome: string; explica: string; padrao: ValorDoAviso; opcoes: readonly { valor: ValorDoAviso; nome: string }[] };
const LIGADO = [{ valor: true, nome: 'Avisar' }, { valor: false, nome: 'Não avisar' }] as const;

export const AVISOS = {
  das: {
    nome: 'DAS', explica: 'O mês em que ele vence, até a guia estar paga.', padrao: '10-15-18',
    opcoes: [{ valor: '10-15-18', nome: 'Nos dias 10, 15 e 18' }, { valor: '15-18', nome: 'Nos dias 15 e 18' }, { valor: '18', nome: 'Só no dia 18' }],
  },
  fgtsInss: {
    nome: 'FGTS, INSS e IR descontados', explica: 'Antes de vencer, com a data que já antecipou por causa do banco.', padrao: 5,
    opcoes: [{ valor: 5, nome: '5 dias antes' }, { valor: 3, nome: '3 dias antes' }],
  },
  salario: {
    nome: 'Salário e 13º', explica: 'Antes de vencer, com o total da folha.', padrao: 5,
    opcoes: [{ valor: 5, nome: '5 dias antes' }, { valor: 3, nome: '3 dias antes' }],
  },
  semGuia: {
    nome: 'Guia que não chegou', explica: 'Depois do dia em que o contador costuma mandar.', padrao: 2,
    opcoes: [{ valor: 2, nome: '2 dias úteis depois' }, { valor: 1, nome: '1 dia útil depois' }],
  },
  janelas: {
    nome: 'Janelas de escolha', explica: 'O IBS e a CBS por fora do DAS, e o Simples do ano que vem.', padrao: 'antes',
    opcoes: [{ valor: 'antes', nome: 'Antes de abrir, com as perguntas ao contador' }, { valor: 'abre', nome: 'No dia em que abre' }],
  },
  decimo: { nome: 'Guardar para o 13º', explica: 'Quanto separar no mês.', padrao: true, opcoes: LIGADO },
  caixa: { nome: 'O caixa não cobre a folha', explica: 'Quando o saldo não dá para o salário que vem.', padrao: true, opcoes: LIGADO },
} as const satisfies Record<string, Aviso>;
export type ChaveDoAviso = keyof typeof AVISOS;
export const CHAVES_DOS_AVISOS = Object.keys(AVISOS) as ChaveDoAviso[];
export type AvisosDaAgenda = Record<ChaveDoAviso, ValorDoAviso>;

const daLista = (chave: ChaveDoAviso, v: unknown): v is ValorDoAviso => AVISOS[chave].opcoes.some((o) => o.valor === v);
/** O que vale agora: o gravado, se ainda é uma das opções; senão, o de fábrica. */
export const avisosEmVigor = (gravados: Record<string, unknown>): AvisosDaAgenda =>
  Object.fromEntries(CHAVES_DOS_AVISOS.map((k) => [k, daLista(k, gravados[k]) ? gravados[k] : AVISOS[k].padrao])) as AvisosDaAgenda;

export const avisosNaTela = (gravados: Record<string, unknown>) => {
  const valem = avisosEmVigor(gravados);
  return CHAVES_DOS_AVISOS.map((k) => ({ chave: k, nome: AVISOS[k].nome, explica: AVISOS[k].explica, valor: valem[k], opcoes: AVISOS[k].opcoes.map((o) => ({ ...o })) }));
};
