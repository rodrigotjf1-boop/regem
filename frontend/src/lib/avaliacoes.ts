// AS AVALIAÇÕES DE TODOS OS LUGARES (fases RC1 e RC2; protótipo `mockups/regem-avaliacoes-e-clientes.html`; mig 647): o que o servidor devolve
// (`backend/src/modules/avaliacoes-resposta`) e as contas que só arrumam o texto na tela. A situação, o prazo e o que se pode responder chegam
// decididos: a tela não conta nenhum dos três.
import { diaCurto } from './prazos-pessoas';

export type Lugar = 'regem' | 'ifood' | 'google';
export type SituacaoDaNota = 'responder' | 'conferindo' | 'equipe' | 'respondida' | 'nao';
export const NOME_DO_LUGAR: Readonly<Record<Lugar, string>> = { regem: 'Regem', ifood: 'iFood', google: 'Google' };

/** Uma linha da lista. `vence`: "hoje", "amanhã", "em 3 dias". */
export interface LinhaDaAvaliacao {
  id: string;
  lugar: Lugar;
  lojaId: string | null;
  loja: string | null;
  nota: number | null;
  texto: string | null;
  dia: string;
  hora: string;
  pedido: string | null;
  motivo: string;
  motivoNome: string;
  sit: SituacaoDaNota;
  situacao: string;
  por: string | null;
  prazo: string;
  vence: string | null;
  respondidaDia: string | null;
  /** A resposta foi mandada e o lugar não a pôs no ar. */
  naoSaiu: boolean;
  /** O texto já está escrito, esperando a pessoa ler. */
  pronta: boolean;
}

export type TomDoTopo = 'crit' | 'warn' | 'info' | 'ok';
export type FaltaDoTexto = 'delicada' | 'sem_ia' | 'escrevendo' | 'nao_deu';
export interface AvaliacaoAberta extends LinhaDaAvaliacao {
  topo: { tom: TomDoTopo; titulo: string; texto: string };
  pesou: string[];
  /** A hora de cada passo do pedido, e o que aconteceu nela. */
  fatos: [string, string][];
  porQue: string;
  /** Saúde, menor de idade com bebida ou dados pessoais: primeiro o caso, depois a resposta. */
  delicada: { tipo: 'saude' | 'menor' | 'dados'; titulo: string; texto: string; leva: 'atendimento' | 'dados' } | null;
  casoId: string | null;
  resposta: { texto: string | null; dia: string | null; por: string | null } | null;
  envio: { situacao: 'mandando' | 'conferindo' | 'recusada'; texto: string | null; diz: string | null } | null;
  proposta: { texto: string | null; falta: FaltaDoTexto | null } | null;
  letras: { min: number; max: number } | null;
  versao: number;
  podePublicar: boolean;
}

export type DecisaoDoMotivo = 'avisada' | 'agora_nao';
export interface MotivoQueSeRepete {
  motivo: string;
  nome: string;
  lojaId: string | null;
  loja: string | null;
  notas: number;
  titulo: string;
  texto: string;
  podeSer: string;
  ideia: string;
  comoSaber: string;
  /** `pede`: ninguém decidiu, ou a queixa voltou. `olhando`: a equipe foi avisada. `quieto`: "Agora não", até aparecer mais uma. */
  estado: 'pede' | 'olhando' | 'quieto';
  decidido: { id: string; decisao: DecisaoDoMotivo; dia: string; olharAte: string; por: string | null; recado: boolean } | null;
  /** Quem recebe o recado pelo Mister. Nulo: a própria pessoa fala com a cozinha. */
  avisar: string | null;
  podeDecidir: boolean;
  pedidos: { id: string; lugar: Lugar; pedido: string | null; dia: string; hora: string; espera: number | null }[];
}

type Quando = { dia: string; hora: string } | null;
export interface GoogleDaLoja {
  lojaId: string;
  loja: string;
  situacao: 'desligado' | 'escolher' | 'ligada' | 'caiu';
  perfil: string | null;
  falha: string | null;
  lida: Quando;
}
export interface Leituras {
  ifood: { situacao: 'sem_ifood' | 'desligado' | 'acesso' | 'fora' | 'esperando' | 'ok'; lida: Quando };
  /** `parada`: o presidente desligou a leitura, em Mister › Avisos e relatórios. */
  google: { situacao: 'esperando' | 'liberado'; lojas: GoogleDaLoja[]; parada?: boolean };
}

interface MediaDoLugar {
  avaliacoes: number;
  /** "4,6". Vazia: ninguém avaliou. */
  media: string;
}
export interface TelaDasAvaliacoes {
  hoje: string;
  lojas: { id: string; nome: string }[];
  todasAsLojas: boolean;
  podePublicar: boolean;
  podeLigarGoogle: boolean;
  leituras: Leituras;
  faixa: LinhaDaAvaliacao | null;
  pedem: (LinhaDaAvaliacao & { chamada: string })[];
  motivos: MotivoQueSeRepete[];
  medias: { regem: MediaDoLugar; ifood: MediaDoLugar };
  contagem: Record<SituacaoDaNota | 'todas', number>;
  total: number;
  itens: LinhaDaAvaliacao[];
  mais: boolean;
}

export type Conferida = { ok: boolean; letras: number; diz: string; motivo?: string };
export type MotivoDeNaoResponder = 'falei' | 'xingamento' | 'deixar';
export interface PerfilNoGoogle {
  perfil: string;
  nome: string;
  endereco: string;
  deOutraLoja: boolean;
}
export interface PerfisDaConta {
  lojaId: string;
  loja: string;
  atual: string | null;
  perfis: PerfilNoGoogle[];
}
export interface VoltaDoGoogle {
  ligada: boolean;
  situacao: 'ligada' | 'escolher' | null;
  lojaId: string | null;
  loja: string | null;
  mensagem: string;
}

// ─── os filtros ─────────────────────────────────────────────────────────────

export interface FiltrosDaLista {
  sit: SituacaoDaNota | '';
  lugar: Lugar | '';
  nota: '' | 'baixa' | 'media' | 'alta';
  busca: string;
}
export const SEM_FILTRO: FiltrosDaLista = { sit: '', lugar: '', nota: '', busca: '' };
export const POR_VEZ = 50;
/** O servidor não mostra mais que isto de uma vez. */
export const NO_MAXIMO = 500;
export const LUGARES_DO_FILTRO: { v: Lugar; rotulo: string }[] = [
  { v: 'regem', rotulo: 'Regem' },
  { v: 'ifood', rotulo: 'iFood' },
  { v: 'google', rotulo: 'Google' },
];
export const NOTAS_DO_FILTRO = [
  { v: 'baixa', rotulo: 'Nota 1 ou 2' },
  { v: 'media', rotulo: 'Nota 3 ou 4' },
  { v: 'alta', rotulo: 'Nota 5' },
] as const;

const SITUACOES: { sit: SituacaoDaNota; rotulo: string; tom?: 'aviso' }[] = [
  { sit: 'responder', rotulo: 'Responder', tom: 'aviso' },
  { sit: 'conferindo', rotulo: 'Conferindo' },
  { sit: 'equipe', rotulo: 'Com a equipe' },
  { sit: 'respondida', rotulo: 'Respondidas' },
  { sit: 'nao', rotulo: 'Não aceita resposta' },
];
/** Os botões das situações. "Conferindo" quase nunca tem ninguém: só aparece quando tem, ou enquanto é o filtro ligado. */
export const situacoesNaTela = (contagem: TelaDasAvaliacoes['contagem'], ligada: SituacaoDaNota | '') =>
  SITUACOES.filter((s) => s.sit !== 'conferindo' || contagem.conferindo > 0 || ligada === 'conferindo').map((s) => ({ ...s, n: contagem[s.sit] }));

export const TOM_DA_SITUACAO = { responder: 'aviso', conferindo: 'info', equipe: 'info', respondida: 'ok', nao: 'neutro' } as const;

// ─── o que a tela escreve ───────────────────────────────────────────────────

export const notaEscrita = (n: number | null): string => (n === null ? 'sem nota' : `nota ${String(n).replace('.', ',')}`);
/** "iFood, nota 2": o nome da avaliação na gaveta. Nada de quem escreveu. */
export const nomeDaAvaliacao = (a: Pick<LinhaDaAvaliacao, 'lugar' | 'nota'>): string => `${NOME_DO_LUGAR[a.lugar]}, ${notaEscrita(a.nota)}`;
/** Para quem não vê a linha: "Abrir: iFood, nota 2, 12/01 às 21:10". Com a hora, porque o mesmo dia tem várias notas iguais. */
export const nomeDaLinha = (a: Pick<LinhaDaAvaliacao, 'lugar' | 'nota' | 'dia' | 'hora'>): string => `${nomeDaAvaliacao(a)}, ${quandoFoi(a)}`;
export const quandoFoi = (a: { dia: string; hora: string }): string => `${diaCurto(a.dia)} às ${a.hora}`;

export const mesmoMotivo = (a: Pick<MotivoQueSeRepete, 'motivo' | 'lojaId'>, b: Pick<MotivoQueSeRepete, 'motivo' | 'lojaId'>): boolean => a.motivo === b.motivo && a.lojaId === b.lojaId;
/** O que já se fez do motivo. O recado que vai ainda não é recado entregue: por isso "mandou o recado", e nunca "avisou". */
export function oQueSeFezDoMotivo(m: MotivoQueSeRepete): string {
  if (!m.decidido) return '';
  const { decisao, dia, olharAte, por, recado } = m.decidido;
  if (decisao === 'agora_nao') return `${por ?? 'Alguém'} deixou para depois em ${diaCurto(dia)}. Se aparecer mais uma, eu falo de novo.`;
  return `${por ?? 'Alguém'} ${recado ? 'mandou o recado a quem cuida da loja' : 'falou com a cozinha'} em ${diaCurto(dia)}. Em ${diaCurto(olharAte)} eu conto como ficou.`;
}

/** A coluna "Prazo": o último dia, ou por que não há um. */
export function prazoDaLinha(a: LinhaDaAvaliacao): { texto: string; sub: string } {
  if (a.sit === 'responder') return a.prazo ? { texto: diaCurto(a.prazo), sub: a.vence ? `Vence ${a.vence}` : '' } : { texto: 'Sem prazo', sub: '' };
  if (a.sit === 'conferindo') return { texto: `Esperando o ${NOME_DO_LUGAR[a.lugar]}`, sub: '' };
  if (a.sit === 'respondida') return { texto: a.respondidaDia ? `Respondida em ${diaCurto(a.respondidaDia)}` : 'Respondida', sub: '' };
  return { texto: a.sit === 'equipe' ? 'Em particular' : 'Não tem', sub: '' };
}

/** "às 09:45", ou com o dia quando não foi hoje. */
export const lidaEm = (q: Quando, hoje: string): string => (q ? (q.dia === hoje ? `às ${q.hora}` : `em ${diaCurto(q.dia)}, às ${q.hora}`) : '');

/** A linha do alto: de que loja é a tela e de quando é a leitura do iFood. */
export function ondeEQuando(t: TelaDasAvaliacoes): string {
  const loja = t.todasAsLojas ? 'Todas as lojas' : (t.lojas[0]?.nome ?? '');
  const lida = lidaEm(t.leituras.ifood.lida, t.hoje);
  return [loja, lida && `li o iFood ${lida}`].filter(Boolean).join(' · ');
}

/** O que o iFood tem de diferente agora. Nulo: em dia. `tentar`: a leitura falhou, e dá para pedir outra. */
export function avisoDoIfood(l: Leituras['ifood'], hoje: string): { titulo: string; texto: string; tentar: boolean } | null {
  const desde = lidaEm(l.lida, hoje);
  if (l.situacao === 'fora')
    return { titulo: 'O iFood não respondeu na última leitura', texto: desde ? `As avaliações dele aqui são de ${l.lida?.dia === hoje ? `hoje, ${desde}` : desde.replace(/^em /, '')}. As do Regem estão em dia.` : 'As do Regem estão em dia.', tentar: true };
  if (l.situacao === 'acesso')
    return { titulo: 'O iFood ainda não deixa o Regem ler as avaliações', texto: 'A permissão de avaliações desta loja não está liberada no iFood. As do Regem estão em dia.', tentar: true };
  return null;
}
/** O que se diz do iFood no lugar da nota, quando não há leitura. */
export const SEM_LEITURA_DO_IFOOD: Readonly<Partial<Record<Leituras['ifood']['situacao'], string>>> = {
  sem_ifood: 'O iFood não está ligado ao Regem.',
  desligado: 'A leitura das avaliações do iFood está desligada.',
  esperando: 'A primeira leitura chega em até 30 minutos.',
};

export type EstadoDoGoogle = 'esperando' | 'parada' | 'nenhuma' | 'pede' | 'ligado';
/** Uma frase só para as lojas todas. `pede`: falta escolher o perfil, o acesso caiu ou a leitura falhou, em alguma delas. */
export function resumoDoGoogle(g: Leituras['google']): { estado: EstadoDoGoogle; texto: string } {
  if (g.situacao === 'esperando') return { estado: 'esperando', texto: 'Esperando o Google liberar a leitura para o Regem. Quando liberar, elas entram nesta lista.' };
  if (g.parada) return { estado: 'parada', texto: 'A leitura das avaliações do Google está desligada. Quem liga é o presidente, em Mister › Avisos e relatórios.' };
  const daSituacao = (s: GoogleDaLoja['situacao']) => g.lojas.filter((l) => l.situacao === s);
  const ligadas = daSituacao('ligada').length;
  const caiu = daSituacao('caiu')[0];
  if (caiu) return { estado: 'pede', texto: `O Google não aceita mais o acesso da ${caiu.loja}. É preciso ligar de novo.` };
  const escolher = daSituacao('escolher')[0];
  if (escolher) return { estado: 'pede', texto: `Falta dizer qual é o perfil da ${escolher.loja}.` };
  const fora = g.lojas.find((l) => l.situacao === 'ligada' && l.falha);
  if (fora) return { estado: 'pede', texto: `O Google não respondeu na última leitura da ${fora.loja}.` };
  if (!ligadas) return { estado: 'nenhuma', texto: 'Ainda não está ligado. Quem liga é o presidente, com a conta que administra o perfil da loja.' };
  return { estado: 'ligado', texto: g.lojas.length > 1 ? `${ligadas} de ${g.lojas.length} lojas ligadas. A nota fica lá: a regra do Google não deixa somar com as outras.` : 'A nota fica lá: a regra do Google não deixa somar com as outras.' };
}

/** Onde a pessoa vê as avaliações no próprio Google, com a conta dela. */
export const NO_GOOGLE = 'https://business.google.com/reviews';
export const NA_CENTRAL = (casoId: string | null): string => (casoId ? `/atendimento?caso=${encodeURIComponent(casoId)}` : '/atendimento');

/** Quantas letras tem, do jeito que o servidor conta: um emoji é uma. */
export const letrasDe = (texto: string): number => Array.from(texto.trim()).length;
