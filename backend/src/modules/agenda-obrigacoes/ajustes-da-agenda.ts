// QUANDO O REGEM AVISA — as opções de cada aviso da agenda e a de fábrica (aba "Ajustes" do protótipo). Funções puras. O banco guarda só o
// que a pessoa mudou; o que falta, ou o que uma versão nova não conhece mais, vale o de fábrica. O aviso do último dia seguro não está aqui:
// ele sai sempre.

export type ValorDoAviso = string | number | boolean;
type Aviso = { nome: string; explica: string; padrao: ValorDoAviso; opcoes: readonly { valor: ValorDoAviso; nome: string }[] };
const LIGADO = [{ valor: true, nome: 'Avisar' }, { valor: false, nome: 'Não avisar' }] as const;

export const AVISOS = {
  das: {
    nome: 'DAS', explica: 'No mês em que ele vence e no dia, até a guia ser lançada. Depois, quem avisa é Contas a pagar.', padrao: '10-15-18',
    opcoes: [{ valor: '10-15-18', nome: 'Dias 10, 15 e 18' }, { valor: '15-18', nome: 'Dias 15 e 18' }, { valor: '18', nome: 'Só no dia 18' }],
  },
  fgtsInss: {
    nome: 'FGTS, INSS e IR', explica: 'Contados da data que já antecipou por causa do banco.', padrao: 5,
    opcoes: [{ valor: 5, nome: '5 dias antes e no dia' }, { valor: 3, nome: '3 dias antes e no dia' }],
  },
  salario: {
    nome: 'Salário e 13º', explica: 'Com o total da folha que o contador mandou e se o caixa cobre.', padrao: 5,
    opcoes: [{ valor: 5, nome: '5 dias antes' }, { valor: 3, nome: '3 dias antes' }],
  },
  semGuia: {
    nome: 'Guia que não chegou', explica: 'A partir do dia em que o contador costuma mandar as guias.', padrao: 2,
    opcoes: [{ valor: 2, nome: 'No dia e a cada 2 dias úteis' }, { valor: 1, nome: 'No dia e todo dia útil' }],
  },
  janelas: {
    nome: 'Janelas de escolha', explica: 'No mês antes de abrir (fevereiro e agosto) ou quando abre; e sempre 10 dias antes de fechar.', padrao: 'antes',
    opcoes: [{ valor: 'antes', nome: 'No mês antes de abrir' }, { valor: 'abre', nome: 'Quando abre' }],
  },
  decimo: { nome: 'Quanto guardar para o 13º', explica: 'Todo dia 5, de janeiro a novembro. Em setembro, a conta é refeita.', padrao: true, opcoes: LIGADO },
  caixa: { nome: 'O mês em que o caixa não cobre a folha', explica: 'Olha até o dia 20 do mês seguinte, uma vez por semana.', padrao: true, opcoes: LIGADO },
} as const satisfies Record<string, Aviso>;
export type ChaveDoAviso = keyof typeof AVISOS;
export const CHAVES_DOS_AVISOS = Object.keys(AVISOS) as ChaveDoAviso[];
export type AvisosDaAgenda = Record<ChaveDoAviso, ValorDoAviso>;

const daLista = (chave: ChaveDoAviso, v: unknown): v is ValorDoAviso => AVISOS[chave].opcoes.some((o) => o.valor === v);
/** O que vale agora: o gravado, se ainda é uma das opções; senão, o de fábrica. */
export const avisosEmVigor = (gravados: Record<string, unknown>): AvisosDaAgenda =>
  Object.fromEntries(CHAVES_DOS_AVISOS.map((k) => [k, daLista(k, gravados[k]) ? gravados[k] : AVISOS[k].padrao])) as AvisosDaAgenda;

/** Todos os ajustes num nível só, com o que vale agora: é por aqui que se sabe o que um pedido muda. */
export const ajustesEmVigor = (a: { diaDaGuia: number; conferirComContador: boolean; misterPergunta: boolean; avisos: Record<string, unknown> }): Record<string, ValorDoAviso> => ({
  diaDaGuia: a.diaDaGuia, conferirComContador: a.conferirComContador, misterPergunta: a.misterPergunta, ...avisosEmVigor(a.avisos),
});

export const avisosNaTela = (gravados: Record<string, unknown>) => {
  const valem = avisosEmVigor(gravados);
  return CHAVES_DOS_AVISOS.map((k) => ({ chave: k, nome: AVISOS[k].nome, explica: AVISOS[k].explica, valor: valem[k], opcoes: AVISOS[k].opcoes.map((o) => ({ ...o })) }));
};
