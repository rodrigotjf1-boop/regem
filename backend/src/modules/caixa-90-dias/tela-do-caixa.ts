import type { Faixa } from '../agenda-obrigacoes/agenda.textos';
import { diaEscrito } from '../agenda-obrigacoes/datas-das-obrigacoes';
import { comMaiuscula, deFora, emReais, plural } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { semBanco } from '../perfil-cliente/calendario-regra';
import { type DeOnde, type DiaPrevisto, type SaidaPrevista, type SemanaDoCaixa, type SituacaoDaSemana } from './caixa.regras';
import { custoEscrito, deOndeVem, faixaDoCaixa, feriadoDaSemana, feriadoDoDia, naSemana, nomeDaSemana, no, porQueAcontece, textosDaOpcao, topoDaSemana, type TextosDaOpcao } from './caixa.textos';
import type { TaxasDoDinheiro } from './credito';
import { oQueResolve, prever, type BaseDoCaixa, type ChaveDoEse, type OpcaoDoEse } from './e-se';
import { DIAS_DA_PROVA, type Prova } from './previsto-e-real';
import type { SaldoDeHoje } from './saldo-do-caixa';
import type { DataCombinada } from './saidas-do-caixa';

// O CAIXA DOS PRÓXIMOS DIAS COMO A TELA MOSTRA (protótipo `mockups/regem-caixa-e-contratos.html`) — funções puras. As frases saem prontas daqui,
// e os valores, em centavos; a tela só escreve o dinheiro e arruma no espaço que tem.

// ─── A semana ─────────────────────────────────────────────────────────────────────────

/** De onde veio aquela saída, dito dela. Só a lançada é conta certa: as outras são previsão, e a tela escreve as duas coisas. */
const DE_ONDE_VEIO: Record<DeOnde, string> = {
  lancada: 'Em Contas a pagar', recorrente: 'Conta que se repete', agenda: 'Da agenda de impostos', todo_mes: 'Conta de todo mês, pelo último valor', contrato: 'Do contrato', costume: 'Compra de costume',
  pedido: 'Pedido que ainda não chegou', orcamento: 'Conserto escolhido', caixa: 'Gasto do caixa, pelo costume',
};
export type SaidaNaTela = { chave: string; quando: string; nome: string; centavos: number; previsao: boolean; deOnde: string; mudouDe: string | null };
export type DiaNaTela = { dia: string; quando: string; fechado: string | null; entraCentavos: number; saiCentavos: number; ficaCentavos: number };
export type SemanaNaTela = {
  id: string; nome: string; marca: string | null; entraCentavos: number; saiCentavos: number;
  menor: { quando: string; naSemana: string; centavos: number }; situacao: SituacaoDaSemana; topo: Faixa; dias: DiaNaTela[]; saem: SaidaNaTela[]; deOnde: { titulo: string; centavos: number }[];
};

export const saidaNaTela = (s: SaidaPrevista, i = 0): SaidaNaTela => ({
  chave: `${s.dia}:${s.chave}:${i}`, quando: comMaiuscula(diaEscrito(s.dia)), nome: deFora(s.nome, 80), centavos: s.centavos, previsao: s.previsao && !s.paga,
  deOnde: s.paga ? 'Já paga, e o extrato ainda não mostra' : DE_ONDE_VEIO[s.deOnde], mudouDe: s.mudouDe && s.mudouDe !== s.dia ? `Era ${diaEscrito(s.mudouDe)}` : null,
});
const diaNaTela = (d: DiaPrevisto): DiaNaTela => ({
  dia: d.dia, quando: comMaiuscula(diaEscrito(d.dia)), fechado: semBanco(d.dia) ? (feriadoDoDia(d.dia) ? `Banco fechado, ${feriadoDoDia(d.dia)}` : 'Banco fechado') : null,
  entraCentavos: d.entraCentavos, saiCentavos: d.saiCentavos, ficaCentavos: d.saldoCentavos,
});
function semanaNaTela(s: SemanaDoCaixa, dias: readonly DiaPrevisto[], minimoCentavos: number): SemanaNaTela {
  const saem = s.dias.flatMap((d) => d.saem);
  return {
    id: s.id, nome: nomeDaSemana(s), marca: feriadoDaSemana(s.dias), entraCentavos: s.entraCentavos, saiCentavos: s.saiCentavos, situacao: s.situacao,
    menor: { quando: comMaiuscula(diaEscrito(s.menor.dia)), naSemana: no(s.menor.dia), centavos: s.menor.centavos },
    topo: topoDaSemana(s, dias, minimoCentavos), dias: s.dias.map(diaNaTela), saem: saem.map(saidaNaTela), deOnde: deOndeVem(saem),
  };
}

// ─── O que resolve ─────────────────────────────────────────────────────────────────────

/** Contas e compras que são da loja mudar. O imposto e a folha têm a data da lei; o conserto, o contrato e o gasto do caixa não têm conta para combinar. */
export const MUDA_DE_DIA: readonly DeOnde[] = ['lancada', 'recorrente', 'todo_mes', 'costume', 'pedido'];
/** Uma data só, de uma saída que se pode combinar. "As duas coisas" se faz uma de cada vez. */
export const seMuda = (o: OpcaoDoEse): boolean => o.mudancas.length === 1 && MUDA_DE_DIA.includes(o.mudancas[0].alvo.deOnde);

export type MudancaNaTela = {
  /** O que a tela devolve ao confirmar: o servidor refaz a conta e só aceita se ela ainda for esta. */
  chave: string; para: string; centavos: number;
  nome: string; ficaNoDia: { quando: string; centavos: number } | null; vaiPara: { quando: string; centavos: number }; fornecedorId: string | null;
};
export type OpcaoNaTela = Omit<TextosDaOpcao, 'curto'> & {
  chave: ChaveDoEse; frase: string; resolve: boolean;
  /** Na lista "O que resolve". "As duas coisas" só entra quando nenhuma saída de graça basta sozinha. */
  naLista: boolean;
  /** No seletor "E se…". O limite do banco não muda a conta: só cobre. */
  noESe: boolean;
  mudanca: MudancaNaTela | null;
};
function mudancaNaTela(o: OpcaoDoEse): MudancaNaTela | null {
  if (!seMuda(o)) return null;
  const [m] = o.mudancas;
  const resta = m.alvo.centavos - m.centavos;
  return {
    chave: m.chave, para: m.para, centavos: m.centavos, nome: deFora(m.alvo.nome, 80), fornecedorId: m.alvo.fornecedorId,
    ficaNoDia: resta > 0 ? { quando: comMaiuscula(diaEscrito(m.alvo.dia)), centavos: resta } : null, vaiPara: { quando: comMaiuscula(diaEscrito(m.para)), centavos: m.centavos },
  };
}

export type ContaNaTela = {
  /** O "E se…" que a conta mostra. Vazio: como está. */
  se: ChaveDoEse | '';
  /** A saída pedida não existe mais: a conta volta a ser a de agora, e a tela diz. */
  seMudou: string | null;
  faixa: Faixa; semanas: SemanaNaTela[]; opcoes: OpcaoNaTela[]; porque: string[];
};
export function contaNaTela(b: BaseDoCaixa, taxas: TaxasDoDinheiro, pedido: ChaveDoEse | '' = ''): ContaNaTela {
  const antes = prever(b);
  const r = oQueResolve(b, antes, taxas);
  const escolhida = pedido ? r?.opcoes.find((o) => o.chave === pedido) : undefined;
  const previsao = escolhida ? prever(b, { mudancas: escolhida.mudancas, antecipa: escolhida.antecipa }) : antes;
  const deGracaBasta = !!r?.opcoes.some((o) => o.chave !== 'juntas' && o.custoCentavos === 0 && o.resolve);
  return {
    se: escolhida?.chave ?? '',
    seMudou: pedido && !escolhida ? 'O caixa mudou, e essa saída não vale mais. Veja como ele está agora.' : null,
    faixa: faixaDoCaixa({ previsao, fim: r?.fim ?? null, simulando: !!escolhida, minimoCentavos: b.minimoCentavos, entra: b.entra }),
    semanas: previsao.semanas.map((s) => semanaNaTela(s, previsao.dias, b.minimoCentavos)),
    porque: r ? porQueAcontece(antes.dias, r.baixo, b.entra) : [],
    opcoes: (r?.opcoes ?? []).map((o) => {
      const { curto, ...t } = textosDaOpcao(o, r!);
      const basta = o.resolve || o.chave === 'limite' ? '' : o.chave === 'juntas' ? '. Não basta' : '. Sozinho não basta';
      return {
        ...t, chave: o.chave, frase: `${curto}. ${custoEscrito(o.custoCentavos)}${basta}`, resolve: o.resolve, naLista: o.chave !== 'juntas' || !deGracaBasta, noESe: o.chave !== 'limite',
        mudanca: mudancaNaTela(o),
      };
    }),
  };
}

// ─── O topo e o que a pessoa já disse ─────────────────────────────────────────────────────────

/** De onde é o saldo, com o dia dele: o extrato nunca passa por "agora". */
export function saldoNaTela(s: SaldoDeHoje, hoje: string): { centavos: number; de: 'extrato' | 'digitado'; texto: string } | null {
  if (!s.de || !s.em) return null;
  const quando = s.em === hoje ? 'de hoje' : `de ${diaEscrito(s.em)}`;
  if (s.de === 'digitado') return { centavos: s.centavos, de: s.de, texto: `Dito por ${deFora(s.digitado?.quem, 40) || 'você'}, ${s.em === hoje ? 'hoje' : naSemana(s.em)}` };
  return { centavos: s.centavos, de: s.de, texto: s.saldos.length > 1 ? `${plural(s.saldos.length, 'conta', 'contas')}, a mais antiga com o extrato ${quando}` : `Extrato ${quando}` };
}

/** O mesmo saldo, numa mensagem: ela é lida depois, e o dia vai sempre escrito. */
export function saldoNaMensagem({ de, em, saldos }: Pick<SaldoDeHoje, 'de' | 'em' | 'saldos'>): string {
  if (!em) return 'pelo saldo de hoje';
  if (de === 'digitado') return `pelo saldo dito ${no(em)}`;
  return saldos.length > 1 ? `pelos extratos do banco, o mais antigo de ${diaEscrito(em)}` : `pelo extrato de ${diaEscrito(em)}`;
}

// ─── A prova: o que a conta disse e o que o extrato mostrou ───────────────────────────────────

type SaldoDito = { quando: string; centavos: number };
export type ProvaNaTela = {
  completas: number; acertaramODia: number;
  /** Nulos: nenhum dia guardado apareceu no extrato ainda. */
  faixa: Faixa | null; disse: SaldoDito | null; mostrou: SaldoDito | null; erroMedioCentavos: number | null;
  placar: string | null; dica: string;
};
/** A previsão de cada dia é guardada e não muda mais. Aqui ela é comparada como foi feita: o erro aparece como erro. */
export function provaNaTela({ ultima: u, completas, acertaramODia }: Prova): ProvaNaTela {
  const contas = { completas, acertaramODia };
  if (!u)
    return { ...contas, faixa: null, disse: null, mostrou: null, erroMedioCentavos: null, placar: null, dica: 'Eu guardo o que a conta diz em cada dia. Quando o extrato mostrar esses mesmos dias, digo aqui se ela acertou.' };
  const dias = plural(u.errouEmDias, 'dia', 'dias');
  const feita = `A conta de ${diaEscrito(u.feitaEm)}`;
  const faixa: Faixa = !u.completa
    ? { tom: 'atencao', titulo: `O extrato já mostrou ${u.dias.length} dos ${DIAS_DA_PROVA} dias.`, texto: `${feita} vai até ${diaEscrito(u.ate)}. Até aqui, ${u.errouEmDias ? `o dia do menor saldo foi outro, com ${dias} de diferença` : 'o dia do menor saldo é o que ela disse'}.` }
    : u.errouEmDias
      ? { tom: 'atencao', titulo: `O menor saldo caiu em outro dia, com ${dias} de diferença.`, texto: `${feita} já fechou os ${DIAS_DA_PROVA} dias.` }
      : { tom: 'ok', titulo: 'O menor saldo caiu no dia que eu disse.', texto: `${feita} já fechou os ${DIAS_DA_PROVA} dias.` };
  return {
    ...contas, faixa, disse: { quando: no(u.previsto.dia), centavos: u.previsto.centavos }, mostrou: { quando: no(u.real.dia), centavos: u.real.centavos }, erroMedioCentavos: u.erroMedioCentavos,
    placar: completas > 1 ? `Das ${completas} previsões que já fecharam ${DIAS_DA_PROVA} dias, ${acertaramODia || 'nenhuma'} ${acertaramODia > 1 ? 'acertaram' : 'acertou'} o dia do menor saldo.` : null,
    dica: 'O menor saldo, dos dias que o extrato já mostrou. O dia que falta no extrato não conta como acerto nem como erro.',
  };
}

export type CombinadaNaTela = { id: string; nome: string; texto: string };
export const combinadaNaTela = (c: DataCombinada): CombinadaNaTela => ({
  id: c.id, nome: deFora(c.nome, 80), texto: `${c.centavos < c.totalCentavos ? `${emReais(c.centavos)} de ${emReais(c.totalCentavos)}, de` : `${emReais(c.centavos)}, de`} ${diaEscrito(c.de)} para ${diaEscrito(c.para)}`,
});
