import { somarDias } from '../../common/data';
import { diasEntre } from '../../common/regras-escala';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { comMaiuscula, diaBr, diaComSemana, minuscula, nomes, plural, quandoFoi, quantoFalta, type Faixa, type Tom } from './frases-da-saude';
import { ANTES_NA_LOJA, LOJA, MAQUINAS, PALAVRAS_DO_TREINO, QUANDO_CRESCE, type Treino } from './regras-da-saude';

// O QUE É DA LOJA, e não de uma pessoa (fase SS2), sem banco: cada item com a situação dele, por que rever o programa de riscos, as ações,
// a nomeação da pessoa da prevenção e o que muda quando a equipe cresce. São as contas de `itens`, `pgrAte`, `nomAte`, `treNom` e `CRESCE`
// do script do protótipo (`mockups/regem-saude-e-seguranca.html`), e a prova são as duas lojas dele (`contas-da-loja.spec.ts`).
//
// Quem chama entrega a loja como ela está HOJE, já sem o que aquela pessoa não vê: aqui não se decide quem vê o quê.

// ─── O programa de riscos ────────────────────────────────────────────────────

export interface Programa {
  feitoEm: string;
  /** O papel já traz a parte da saúde mental? Nulo: ninguém disse. */
  saudeMental: boolean | null;
}
/** Algo que mudou depois do programa, escrito para o meio da frase. Nunca diz quem se machucou: a loja sabe que houve um acidente, e mais nada. */
export interface MudouNaLoja {
  dia: string;
  tipo: 'aparelho' | 'acidente';
  texto: string;
}
export const programaAte = (p: Pick<Programa, 'feitoEm'>): string => somarMeses(p.feitoEm, LOJA.mesesDoPrograma);

export type PorqueRever = { tipo: 'mudou'; dia: string; texto: string } | { tipo: 'saude_mental' } | { tipo: 'prazo'; ate: string };
/** Por que rever agora, na ordem em que aconteceu. Vazio: nada pede. O que é do dia do papel, ou de antes, quem o fez já viu. */
export function porQueRever(p: Programa, mudou: readonly MudouNaLoja[], hoje: string): PorqueRever[] {
  const ate = programaAte(p);
  return [
    ...mudou.filter((m) => m.dia > p.feitoEm).sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : 0)).map((m) => ({ tipo: 'mudou' as const, dia: m.dia, texto: m.texto })),
    ...(p.saudeMental ? [] : [{ tipo: 'saude_mental' as const }]),
    ...(diasEntre(hoje, ate) <= ANTES_NA_LOJA.programa ? [{ tipo: 'prazo' as const, ate }] : []),
  ];
}
/** Com três ou mais aparelhos novos, a linha diz quantos: a gaveta mostra cada um. */
function resumirAparelhos(porque: readonly PorqueRever[], mudou: readonly MudouNaLoja[]): PorqueRever[] {
  const ehAparelho = (x: PorqueRever): boolean => x.tipo === 'mudou' && mudou.some((m) => m.tipo === 'aparelho' && m.dia === x.dia && m.texto === x.texto);
  const novos = porque.filter(ehAparelho);
  if (novos.length < 3) return [...porque];
  const primeiro = porque.findIndex(ehAparelho);
  const { dia } = novos[0] as { dia: string };
  return porque.flatMap((x, i) => (i === primeiro ? [{ tipo: 'mudou' as const, dia, texto: `${novos.length} aparelhos novos` }] : ehAparelho(x) ? [] : [x]));
}
const fraseDoRever = (x: PorqueRever, hoje: string): string =>
  x.tipo === 'mudou' ? x.texto : x.tipo === 'saude_mental' ? 'falta a parte da saúde mental' : `${x.ate < hoje ? 'o prazo passou em' : 'vale até'} ${diaBr(x.ate)}`;
/** "Aparelho novo: fritadeira, falta a parte da saúde mental e vale até 14/04/2027", na lista e no aviso. */
export const porQueReverEscrito = (porque: readonly PorqueRever[], mudou: readonly MudouNaLoja[], hoje: string): string =>
  comMaiuscula(nomes(resumirAparelhos(porque, mudou).map((x) => fraseDoRever(x, hoje))));

// ─── A pessoa da prevenção ───────────────────────────────────────────────────

export interface Nomeacao {
  nome: string;
  de: string;
  /** O dia do treino de 12 horas, que pode ser de antes da nomeação. Nulo: ninguém anotou. */
  treinoEm: string | null;
  /** A pessoa disse que leu. */
  confirmada: boolean;
}
export const nomeacaoAte = (n: Pick<Nomeacao, 'de'>): string => somarMeses(n.de, LOJA.mesesDaNomeacao);
export const treinoDaPrevencaoAte = (n: Pick<Nomeacao, 'treinoEm'>): string | null => (n.treinoEm ? somarMeses(n.treinoEm, LOJA.mesesDoTreinoDaPrevencao) : null);
/** O período da próxima: emenda na que vale. Sem nenhuma, ou com a que já passou, começa hoje. */
export function proximaNomeacao(atual: Pick<Nomeacao, 'de'> | null, hoje: string): { de: string; ate: string } {
  const fim = atual ? nomeacaoAte(atual) : null;
  const de = fim && fim > hoje ? fim : hoje;
  return { de, ate: somarDias(somarMeses(de, LOJA.mesesDaNomeacao), -1) };
}

// ─── As máquinas ─────────────────────────────────────────────────────────────

export interface MaquinaDaLoja {
  maquina: Treino;
  /** Quem tem o treino, com o dia e até quando vale (nulo: o ajuste diz que só refaz quando a máquina muda). */
  treinados: ReadonlyArray<{ id: string; nome: string; dia: string; ate: string | null }>;
  /** Quem usou sem ter o treino naquele dia, e continua sem ele. */
  usaram: ReadonlyArray<{ id: string; nome: string; dia: string }>;
}

// ─── A saída, o mural, a câmara fria e a moto ────────────────────────────────

export interface SaidaDaLoja {
  /** O checklist da loja pede a foto da saída? */
  temItem: boolean;
  ultima: { dia: string; hora: string; quem: string | null } | null;
}
export interface AvisoNoMural {
  dia: string;
  leram: number;
}
export interface CamaraFria {
  /** O ajuste está ligado e a loja usa a tela da cozinha. */
  lembra: boolean;
}
export interface MotoDaLoja {
  /** Os textos que prometem pressa e esperam quem decide. */
  segurados: number;
  /** Os que já estavam no ar quando a regra olhou: só avisa, nunca tira. */
  noAr: number;
}
/** A pausa: depois de 1 hora e 40 lá dentro, 20 minutos fora. Entra e sai em instantes, para valer na virada da noite. */
export function pausaDaCamara(entrouEm: number): { de: number; ate: number } {
  const de = entrouEm + LOJA.minutosNaCamara * 60_000;
  return { de, ate: de + LOJA.minutosDaPausa * 60_000 };
}

// ─── Os itens da loja ────────────────────────────────────────────────────────

export interface LojaDaSaude {
  hoje: string;
  /** As pessoas ativas da LOJA: a regra conta por endereço, nunca pela empresa. */
  pessoas: number;
  programa: Programa | null;
  mudou: readonly MudouNaLoja[];
  nomeacao: Nomeacao | null;
  maquinas: readonly MaquinaDaLoja[];
  /** Nulos: a loja não tem entregador de moto, não tem câmara fria. */
  moto: MotoDaLoja | null;
  frio: CamaraFria | null;
  saida: SaidaDaLoja;
  mural: AvisoNoMural | null;
}

export type ChaveDoItem = 'programa' | `maquina:${Treino}` | 'nomeacao' | 'moto' | 'frio' | 'saida' | 'mural' | 'banheiro';
export interface ItemDaLoja {
  chave: ChaveDoItem;
  nome: string;
  sub: string;
  tom: Tom;
  selo: string;
}

function doPrograma(l: LojaDaSaude): Omit<ItemDaLoja, 'chave' | 'nome'> {
  if (!l.programa) return { sub: 'Diga o dia em que ele foi feito', tom: 'warn', selo: 'Falta a data' };
  const porque = porQueRever(l.programa, l.mudou, l.hoje);
  if (!porque.length) return { sub: `Rever até ${diaBr(programaAte(l.programa))}`, tom: 'ok', selo: 'Em dia' };
  return { sub: porQueReverEscrito(porque, l.mudou, l.hoje), tom: 'crit', selo: 'Rever agora' };
}

function daMaquina(m: MaquinaDaLoja, hoje: string): Omit<ItemDaLoja, 'chave' | 'nome'> {
  if (m.usaram.length === 1) return { sub: `${m.usaram[0].nome} usou ${quandoFoi(m.usaram[0].dia, hoje)}, sem o treino`, tom: 'crit', selo: 'Sem treino' };
  if (m.usaram.length) return { sub: `${nomes(m.usaram.map((x) => x.nome))} usaram sem o treino`, tom: 'crit', selo: 'Sem treino' };
  const podem = m.treinados.filter((x) => x.ate === null || x.ate >= hoje);
  if (!podem.length) return { sub: m.treinados.length ? 'O treino de quem usa já passou da data' : 'Ninguém tem o treino', tom: 'warn', selo: 'Falta o treino' };
  return { sub: `${nomes(podem.map((x) => x.nome))} ${podem.length === 1 ? 'pode' : 'podem'} usar`, tom: 'ok', selo: 'Em dia' };
}

function daNomeacao(l: LojaDaSaude): Omit<ItemDaLoja, 'chave'> {
  if (l.pessoas >= LOJA.pessoasDaComissao)
    return { nome: 'Comissão de prevenção', sub: `Com ${LOJA.pessoasDaComissao} pessoas no endereço, ela é eleita (CIPA)`, tom: 'warn', selo: 'Pede você' };
  const nome = 'Pessoa da prevenção';
  const n = l.nomeacao;
  if (!n) return { nome, sub: 'Ninguém foi nomeado nesta loja', tom: 'warn', selo: 'Falta nomear' };
  const ate = nomeacaoAte(n);
  const treinoAte = treinoDaPrevencaoAte(n);
  const nomeada = `${n.nome}. A nomeação ${ate < l.hoje ? 'valeu' : 'vale'} até ${diaComSemana(ate, l.hoje)}`;
  if (ate < l.hoje) return { nome, sub: nomeada, tom: 'crit', selo: 'Venceu' };
  if (diasEntre(l.hoje, ate) <= ANTES_NA_LOJA.nomeacao) return { nome, sub: nomeada, tom: 'warn', selo: comMaiuscula(quantoFalta(ate, l.hoje)) };
  if (!treinoAte || treinoAte < l.hoje)
    return { nome, sub: `${n.nome}. ${treinoAte ? `O treino de ${LOJA.horasDaPrevencao} horas valeu até ${diaBr(treinoAte)}` : `Falta o treino de ${LOJA.horasDaPrevencao} horas`}`, tom: 'warn', selo: 'Falta o treino' };
  if (!n.confirmada) return { nome, sub: `${n.nome} ainda não confirmou que leu`, tom: 'warn', selo: 'Falta confirmar' };
  if (diasEntre(l.hoje, treinoAte) <= ANTES_NA_LOJA.nomeacao)
    return { nome, sub: `${n.nome}. O treino de ${LOJA.horasDaPrevencao} horas vale até ${diaBr(treinoAte)}`, tom: 'warn', selo: comMaiuscula(quantoFalta(treinoAte, l.hoje)) };
  return { nome, sub: nomeada, tom: 'ok', selo: 'Em dia' };
}

function daMoto(m: MotoDaLoja): Omit<ItemDaLoja, 'chave' | 'nome'> {
  if (m.segurados)
    return {
      sub: m.segurados === 1 ? 'Segurei um texto de promoção que promete pressa' : `Segurei ${m.segurados} textos de promoção que prometem pressa`, tom: 'warn', selo: 'Pede você',
    };
  if (m.noAr)
    return { sub: m.noAr === 1 ? 'Um texto que já está no ar promete pressa' : `${m.noAr} textos que já estão no ar prometem pressa`, tom: 'warn', selo: 'Pede você' };
  return { sub: 'Nenhum texto de promoção promete pressa', tom: 'ok', selo: 'Em dia' };
}

/** A foto de ontem ainda vale: quem abre a loja tira a de hoje na abertura. */
export const fotoDaSaidaEmDia = (s: SaidaDaLoja, hoje: string): boolean => !!s.ultima && s.ultima.dia >= somarDias(hoje, -1);
function daSaida(s: SaidaDaLoja, hoje: string): Omit<ItemDaLoja, 'chave' | 'nome'> {
  const u = s.ultima;
  if (u && fotoDaSaidaEmDia(s, hoje)) return { sub: `Foto de ${u.dia >= hoje ? 'hoje' : 'ontem'}, às ${u.hora}`, tom: 'ok', selo: 'Em dia' };
  if (u) return { sub: `A última foto é de ${diaComSemana(u.dia, hoje)}`, tom: 'warn', selo: 'Sem foto' };
  return s.temItem
    ? { sub: 'Nenhuma foto da saída livre nos últimos 30 dias', tom: 'warn', selo: 'Sem foto' }
    : { sub: 'A lista de abertura não pede a foto da saída livre', tom: 'warn', selo: 'Falta o item' };
}

/** Quantos conjuntos de banheiros a norma pede para tanta gente. */
export const conjuntosDeBanheiro = (pessoas: number): number => Math.max(1, Math.ceil(pessoas / LOJA.pessoasPorBanheiro));
function doBanheiro(pessoas: number): string {
  const equipe = plural(pessoas, 'pessoa', 'pessoas');
  if (pessoas <= LOJA.pessoasComUmBanheiro) return `${equipe}. Até ${LOJA.pessoasComUmBanheiro}, um banheiro com privacidade basta`;
  const n = conjuntosDeBanheiro(pessoas);
  return n === 1 ? `${equipe}. Os banheiros são separados por sexo` : `${equipe}. São ${n} conjuntos de banheiros, separados por sexo`;
}

/** Na ordem do desenho. Só aparece o que a loja tem: sem moto e sem câmara fria, as linhas delas não existem. */
export function itensDaLoja(l: LojaDaSaude): ItemDaLoja[] {
  const emOrdem = [...l.maquinas].sort((a, b) => MAQUINAS.indexOf(a.maquina as (typeof MAQUINAS)[number]) - MAQUINAS.indexOf(b.maquina as (typeof MAQUINAS)[number]));
  return [
    { chave: 'programa', nome: 'Programa de riscos', ...doPrograma(l) },
    ...emOrdem.map((m): ItemDaLoja => ({ chave: `maquina:${m.maquina}`, nome: PALAVRAS_DO_TREINO[m.maquina].nome, ...daMaquina(m, l.hoje) })),
    { chave: 'nomeacao', ...daNomeacao(l) },
    ...(l.moto ? [{ chave: 'moto' as const, nome: 'Entregador de moto', ...daMoto(l.moto) }] : []),
    ...(l.frio
      ? [{
          chave: 'frio' as const, nome: 'Câmara fria', tom: 'ok' as const,
          ...(l.frio.lembra
            ? { sub: `Pausa de ${LOJA.minutosDaPausa} minutos lembrada na tela da cozinha`, selo: 'Em dia' }
            : { sub: `A pausa de ${LOJA.minutosDaPausa} minutos não é lembrada na tela da cozinha`, selo: 'Sem lembrete' }),
        }]
      : []),
    { chave: 'saida', nome: 'Saída livre e extintor', ...daSaida(l.saida, l.hoje) },
    {
      chave: 'mural', nome: 'Aviso da vacina e do exame preventivo',
      ...(l.mural
        ? { sub: `${l.mural.leram} de ${plural(l.pessoas, 'pessoa leu', 'pessoas leram')}`, tom: 'ok' as const, selo: 'Publicado' }
        : { sub: 'Ainda não foi ao mural', tom: 'warn' as const, selo: 'Falta publicar' }),
    },
    { chave: 'banheiro', nome: 'Banheiro e vestiário', sub: doBanheiro(l.pessoas), tom: 'ok', selo: 'Em dia' },
  ];
}

/** O alto da parte da loja: o que pede agora e, na falta dele, o que pede atenção. */
export function faixaDaLoja(itens: readonly ItemDaLoja[]): Faixa {
  const agora = itens.filter((x) => x.tom === 'crit');
  const logo = itens.filter((x) => x.tom === 'warn');
  if (agora.length)
    return {
      tom: 'crit',
      titulo: `${nomes(agora.map((x, i) => (i ? minuscula(x.nome) : x.nome)))}: ${agora.length > 1 ? 'resolver agora' : minuscula(agora[0].selo)}`,
      texto: logo.length ? `E mais ${plural(logo.length, 'item que pede', 'itens que pedem')} atenção.` : '',
    };
  if (logo.length) return { tom: 'warn', titulo: `${plural(logo.length, 'item pede', 'itens pedem')} atenção`, texto: logo.map((x) => x.nome).join(' · ') };
  return { tom: 'ok', titulo: 'Tudo em dia', texto: '' };
}

// ─── As ações do programa de riscos ──────────────────────────────────────────

export interface AcaoDaLoja {
  id: string;
  oQue: string;
  quem: string;
  ate: string;
  feitaEm: string | null;
}
export type SituacaoDaAcao = 'atrasada' | 'aberta' | 'feita';
export const situacaoDaAcao = (a: Pick<AcaoDaLoja, 'ate' | 'feitaEm'>, hoje: string): SituacaoDaAcao => (a.feitaEm ? 'feita' : a.ate < hoje ? 'atrasada' : 'aberta');
const PESO_DA_ACAO: Record<SituacaoDaAcao, number> = { atrasada: 0, aberta: 1, feita: 2 };
/** A atrasada primeiro, depois a que está mais perto; as feitas no fim, a mais nova na frente. */
export function ordemDasAcoes(hoje: string): (a: AcaoDaLoja, b: AcaoDaLoja) => number {
  return (a, b) => {
    const [x, y] = [situacaoDaAcao(a, hoje), situacaoDaAcao(b, hoje)];
    if (x !== y) return PESO_DA_ACAO[x] - PESO_DA_ACAO[y];
    const [da, db] = x === 'feita' ? [b.feitaEm!, a.feitaEm!] : [a.ate, b.ate];
    return da < db ? -1 : da > db ? 1 : a.id < b.id ? -1 : 1;
  };
}
export const subDaAcao = (a: AcaoDaLoja, hoje: string): string => `${a.quem}. ${a.feitaEm ? `Feita em ${diaBr(a.feitaEm)}` : `Até ${diaComSemana(a.ate, hoje)}`}`;
export const contaDasAcoes = (lista: readonly AcaoDaLoja[]): string =>
  lista.length ? `${lista.filter((a) => a.feitaEm).length} de ${lista.length} ${lista.length === 1 ? 'feita' : 'feitas'}.` : 'Nenhuma ação anotada.';
/** "2 abertas, 1 atrasada", como a gaveta do programa escreve. */
export function resumoDasAcoes(lista: readonly AcaoDaLoja[], hoje: string): string {
  const abertas = lista.filter((a) => !a.feitaEm);
  const atrasadas = abertas.filter((a) => a.ate < hoje).length;
  return plural(abertas.length, 'aberta', 'abertas') + (atrasadas ? `, ${plural(atrasadas, 'atrasada', 'atrasadas')}` : '');
}

// ─── Quando a equipe cresce ──────────────────────────────────────────────────

export interface TamanhoDaEquipe {
  pessoas: number;
  oQue: string;
  /** Quantas faltam. Zero: a loja já chegou. */
  faltam: number;
  /** Está perto o bastante para avisar. */
  perto: boolean;
}
export const quandoCresce = (pessoas: number): TamanhoDaEquipe[] =>
  QUANDO_CRESCE.map((x) => {
    const faltam = Math.max(0, x.pessoas - pessoas);
    return { pessoas: x.pessoas, oQue: x.oQue, faltam, perto: faltam > 0 && faltam <= ANTES_NA_LOJA.pessoas };
  });
