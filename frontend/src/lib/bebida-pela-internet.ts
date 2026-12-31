// "BEBIDA ALCOÓLICA PELA INTERNET" (Cadastros › Cardápio; protótipo `mockups/regem-lojas-nos-aplicativos.html`, AP-12 e AP-13; migs 661 e 666, só
// nuvem). O que o servidor manda, as frases da tela e as contas da lista. A DATA vem do servidor: aqui nada diz o dia por conta própria. O
// `npm run check:bebida-pela-internet` compara as duas pontas.
import { junta, semAcento } from './lojas-nos-aplicativos';

export type EscolhaDaBebida = 'tirar' | 'retirada' | 'seguir';
export type RespostaDaBebida = 'tem' | 'comida' | 'nao';
export type SituacaoDaBebida = 'falta' | 'net' | 'loja' | 'comida' | 'sem';
export type LugarDaVenda = 'loja' | 'cardapio' | 'ifood' | '99food';
export type ComoVende = 'vende' | 'so_retirada' | 'fora';

export type BebidaNaTela = {
  id: string;
  nome: string;
  grupo: string | null;
  situacao: SituacaoDaBebida;
  onde: LugarDaVenda[];
  /** O cadastro a tem no cardápio digital: é o que a escolha tira de lá. */
  noDigital: boolean;
  vendeu: number;
  resposta: RespostaDaBebida | null;
  /** O combo que leva bebida, com o nome delas: quem se marca é cada uma. */
  leva: string[];
  podeMarcar: boolean;
};
export type QuadroDaBebida = {
  ultimoDia: string;
  aPartirDe: string;
  faltam: number;
  valendo: boolean;
  escolha: { qual: EscolhaDaBebida; em: string; quem: string | null; versao: number } | null;
  como: ComoVende;
  bebidas: BebidaNaTela[];
  presidente: boolean;
  loja: string | null;
  versao: number;
  podeEscolher: EscolhaDaBebida[];
  cliente: string;
  via: { pedeDocumento: boolean; texto: string };
  opcoesSoltas: { total: number; primeiras: { nome: string; produto: string }[] };
  /** O Mister ainda lembra o presidente da data. */
  lembro: boolean;
};

/** O que a pessoa viu já não é o que está gravado: o aviso diz, e a tela lê de novo. */
export const PEDE_RELER: ReadonlySet<string> = new Set(['MUDOU', 'SO_COM_CONFERENCIA', 'PRODUTO_NAO_ENCONTRADO']);

type Tom = 'ok' | 'aviso' | 'info' | 'neutro' | 'critico';
const RISCO = 'risco de multa, de até 10% do faturamento';

/** "2027-03-17" → "17/03" e "17/03/2027". Só troca a ordem: nenhum relógio entra na conta. */
export const diaCurto = (iso: string): string => iso.slice(0, 10).split('-').reverse().slice(0, 2).join('/');
export const diaInteiro = (iso: string): string => iso.slice(0, 10).split('-').reverse().join('/');
/** O instante da escolha, no dia da loja: "30/12/2026". */
export const diaDaEscolha = (em: string): string => new Date(em).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const ehBebida = (b: BebidaNaTela): boolean => b.situacao === 'net' || b.situacao === 'loja';
/** As bebidas com álcool que o cadastro tem no cardápio digital: é com elas que a escolha mexe. */
export const doCardapioDigital = (q: Pick<QuadroDaBebida, 'bebidas'>): BebidaNaTela[] => q.bebidas.filter((b) => ehBebida(b) && b.noDigital);

export function titulo(q: QuadroDaBebida): string {
  if (q.como === 'vende') return `${plural(q.bebidas.filter((b) => b.situacao === 'net').length, 'bebida', 'bebidas')} à venda pela internet`;
  return `${plural(doCardapioDigital(q).length, 'bebida', 'bebidas')} ${q.como === 'fora' ? 'fora do cardápio digital' : 'só para retirar na loja'}`;
}

/** A frase do alto: o que falta decidir, ou como ficou. Vazia na loja que não vende bebida pela internet. */
export function faixa(q: QuadroDaBebida): { tom: Tom; titulo: string; texto: string } | null {
  const [dia, inteiro] = [diaCurto(q.ultimoDia), diaInteiro(q.ultimoDia)];
  if (!q.valendo) {
    if (!q.escolha && !q.bebidas.some((b) => b.situacao === 'net' || b.situacao === 'falta')) return null;
    const alto = q.faltam > 0 ? `${q.faltam === 1 ? 'Falta 1 dia' : `Faltam ${q.faltam} dias`}` : 'Hoje é o último dia';
    if (!q.escolha) return { tom: 'aviso', titulo: alto, texto: `Até ${inteiro}, a loja confere a idade de verdade ou tira a bebida da internet.` };
    const jaEscolheu = { tirar: `Depois de ${dia}, a bebida sai do cardápio digital.`, retirada: `Depois de ${dia}, no cardápio digital a bebida é só para retirar na loja.`, seguir: `Você escolheu continuar vendendo. Depois de ${dia} tem ${RISCO}.` };
    return { tom: q.escolha.qual === 'seguir' ? 'aviso' : 'info', titulo: alto, texto: jaEscolheu[q.escolha.qual] };
  }
  if (q.como === 'fora') return { tom: 'info', titulo: `A bebida saiu do cardápio digital depois de ${dia}`, texto: 'No salão, no balcão e nos aplicativos, nada mudou.' };
  if (q.como === 'so_retirada') return { tom: 'info', titulo: 'No cardápio digital, a bebida é só para retirar', texto: 'No salão, no balcão e nos aplicativos, nada mudou.' };
  if (!doCardapioDigital(q).length) return null;
  return q.escolha
    ? { tom: 'aviso', titulo: 'A bebida continua no cardápio digital', texto: `Desde ${diaInteiro(q.aPartirDe)}, sem conferir a idade de verdade, tem ${RISCO}.` }
    : { tom: 'critico', titulo: 'A regra já vale, e ninguém escolheu', texto: `A bebida continua à venda no cardápio digital. Desde ${diaInteiro(q.aPartirDe)}, tem ${RISCO}.` };
}

export type LinhaDoLugar = { lugar: string; texto: string; tom: Tom; selo: string };
/** "Como fica em cada lugar": só o cardápio digital e o WhatsApp mudam. */
export function lugares(q: Pick<QuadroDaBebida, 'como' | 'ultimoDia' | 'valendo'>): LinhaDoLugar[] {
  const cardapio: Record<ComoVende, LinhaDoLugar> = {
    vende: {
      lugar: 'Cardápio digital',
      texto: q.valendo ? 'Vende, com o aviso de maior de 18 anos' : 'Hoje vende, com o aviso de maior de 18 anos',
      tom: 'aviso',
      selo: q.valendo ? 'À venda' : `Até ${diaCurto(q.ultimoDia)}`,
    },
    so_retirada: { lugar: 'Cardápio digital', texto: 'A bebida aparece só para retirar na loja, com documento', tom: 'info', selo: 'Só retirar' },
    fora: { lugar: 'Cardápio digital', texto: 'A bebida não aparece. O resto do cardápio continua igual', tom: 'info', selo: 'Fora do ar' },
  };
  const whatsapp: Record<ComoVende, string> = {
    vende: 'O atendente vende como no cardápio digital',
    so_retirada: 'O atendente só põe a bebida em pedido para retirar',
    fora: 'O atendente diz que a bebida é só na loja, e monta o resto do pedido',
  };
  return [
    cardapio[q.como],
    { lugar: 'WhatsApp', texto: whatsapp[q.como], tom: 'ok', selo: 'Certo' },
    { lugar: 'iFood e 99', texto: 'Quem confere a idade é a loja, na entrega', tom: 'ok', selo: 'Pede documento' },
    { lugar: 'Salão, balcão, mesa e totem', texto: 'A pessoa está na loja, e a regra da internet não vale', tom: 'neutro', selo: 'Não muda' },
  ];
}

/** As escolhas do presidente, com o que cada uma faz. Depois da data, o servidor só deixa apertar. */
export function escolhas(q: Pick<QuadroDaBebida, 'ultimoDia' | 'valendo' | 'podeEscolher'>): { id: EscolhaDaBebida; nome: string; texto: string }[] {
  const quando = q.valendo ? 'agora' : `depois de ${diaCurto(q.ultimoDia)}`;
  const todas: { id: EscolhaDaBebida; nome: string; texto: string }[] = [
    { id: 'tirar', nome: `Tirar do cardápio digital ${quando}`, texto: 'Continua na loja e nos aplicativos. É o que eu faria.' },
    { id: 'retirada', nome: 'Só para retirar na loja, com documento', texto: 'Na entrega ela não vai. Confirme antes com o seu advogado.' },
    { id: 'seguir', nome: 'Continuar vendendo e esperar a conferência de idade', texto: `${q.valendo ? 'Tem' : `Depois de ${diaCurto(q.ultimoDia)} tem`} ${RISCO}.` },
  ];
  return todas.filter((e) => q.podeEscolher.includes(e.id));
}
export const NOME_DA_ESCOLHA: Readonly<Record<EscolhaDaBebida, string>> = {
  tirar: 'Tirar do cardápio digital',
  retirada: 'Só para retirar na loja',
  seguir: 'Continuar vendendo',
};

/** O diálogo antes do PIN: o que a escolha faz, e com o quê. */
export function antesDeConfirmar(q: QuadroDaBebida, escolha: EscolhaDaBebida): { frase: string; quais: string[]; depois: string } {
  const quais = doCardapioDigital(q).map((b) => b.nome);
  const quando = q.valendo ? 'Agora' : `Depois de ${diaInteiro(q.ultimoDia)}`;
  const nenhuma = 'Hoje nenhuma bebida marcada está no cardápio digital. A escolha vale para as que entrarem.';
  const frase = {
    tirar: quais.length ? `${quando}, ${quais.length === 1 ? 'esta sai' : 'estas saem'} do cardápio digital:` : nenhuma,
    retirada: quais.length ? `${quando}, no cardápio digital, ${quais.length === 1 ? 'esta fica' : 'estas ficam'} só para retirar na loja:` : nenhuma,
    seguir: `A bebida continua à venda no cardápio digital. ${q.valendo ? 'Tem' : `Depois de ${diaCurto(q.ultimoDia)} tem`} ${RISCO}.`,
  }[escolha];
  return { frase, quais: escolha === 'seguir' ? [] : quais, depois: q.valendo ? 'Voltar atrás pede um serviço de conferência de idade.' : 'Dá para mudar de ideia até a véspera.' };
}
/** O que se diz depois de guardar. A lembrança só se promete antes da data, e com quem a receba. */
export const fraseDeGuardado = (q: Pick<QuadroDaBebida, 'faltam' | 'valendo' | 'lembro'>): string =>
  q.valendo ? 'Guardado. Já está valendo.' : q.lembro && q.faltam > 7 ? 'Guardado. O Mister lembra uma semana antes.' : 'Guardado.';

const NO: Readonly<Record<LugarDaVenda, string>> = { loja: 'na loja', cardapio: 'no cardápio digital', ifood: 'no iFood', '99food': 'na 99' };
export function ondeVende(b: Pick<BebidaNaTela, 'onde' | 'leva'>): string {
  if (!b.onde.length) return 'Só dentro de outro produto';
  const t = junta(b.onde.map((o) => NO[o]));
  return t[0].toUpperCase() + t.slice(1);
}

/** Depois da data, a bebida do cardápio digital está fora dele ou só para retirar: na lista ela sai do "À venda pela internet", no selo e no filtro. */
export type SituacaoNaLista = SituacaoDaBebida | 'fora' | 'retirada';
export function situacaoNaLista(b: Pick<BebidaNaTela, 'situacao' | 'noDigital'>, como: ComoVende): SituacaoNaLista {
  if (b.situacao !== 'net' || !b.noDigital || como === 'vende') return b.situacao;
  return como === 'fora' ? 'fora' : 'retirada';
}
const SELO: Readonly<Record<SituacaoNaLista, { tom: Tom; texto: string }>> = {
  falta: { tom: 'aviso', texto: 'Falta marcar' },
  net: { tom: 'aviso', texto: 'À venda pela internet' },
  fora: { tom: 'info', texto: 'Fora do cardápio digital' },
  retirada: { tom: 'info', texto: 'Só para retirar' },
  loja: { tom: 'ok', texto: 'Só na loja' },
  comida: { tom: 'neutro', texto: 'Comida com álcool' },
  sem: { tom: 'neutro', texto: 'Sem álcool' },
};
export const selo = (b: Pick<BebidaNaTela, 'situacao' | 'noDigital'>, como: ComoVende): { tom: Tom; texto: string } => SELO[situacaoNaLista(b, como)];

/** As situações do filtro, com o mesmo nome do selo. */
export const SITUACOES: readonly { id: SituacaoNaLista; rotulo: string; tom?: 'aviso' }[] = (['falta', 'net', 'fora', 'retirada', 'loja', 'comida', 'sem'] as const).map((id) => ({
  id,
  rotulo: SELO[id].texto,
  ...(id === 'falta' ? { tom: 'aviso' as const } : {}),
}));

/** As bebidas da busca e do grupo: é sobre elas que cada situação conta. */
export function filtrar(l: readonly BebidaNaTela[], f: { busca: string; grupo: string }): BebidaNaTela[] {
  const procura = semAcento(f.busca.trim());
  return l.filter((b) => (!f.grupo || (b.grupo ?? '') === f.grupo) && (!procura || semAcento(`${b.nome} ${b.grupo ?? ''}`).includes(procura)));
}

/** As três respostas, com o que cada uma faz. A terceira é do prato que leva álcool na receita: ele não sai do ar. */
export const RESPOSTAS: readonly { id: RespostaDaBebida; nome: string; texto: string }[] = [
  { id: 'tem', nome: 'É bebida com álcool', texto: 'Entra na regra da internet e pede documento na entrega.' },
  { id: 'nao', nome: 'Não tem álcool', texto: 'Continua à venda em todos os lugares.' },
  { id: 'comida', nome: 'É comida que leva álcool', texto: 'Continua à venda em todos os lugares, e o cardápio avisa que contém álcool.' },
];
export const FRASE_DA_RESPOSTA: Readonly<Record<RespostaDaBebida, string>> = { tem: 'marcada como bebida com álcool', nao: 'marcado como sem álcool', comida: 'marcado como comida com álcool' };
