// O QUE O MISTER PODE FAZER SEM PERGUNTAR (AG12, fases SQ1 e SQ2; protótipo `mockups/regem-mister-autorizacoes.html`): o que o servidor devolve
// (`backend/src/modules/mister/autorizacoes`) e as contas puras da tela. As palavras vêm prontas do servidor: aqui ficam os filtros, as cores e o
// que cada formulário manda.
import type { PinDaPagina } from './mister-link';

export type TomDoServidor = 'ok' | 'warn' | 'crit' | 'info' | 'neu';
export type TomNaTela = 'ok' | 'aviso' | 'critico' | 'info' | 'neutro';
export const TOM: Readonly<Record<TomDoServidor, TomNaTela>> = { ok: 'ok', warn: 'aviso', crit: 'critico', info: 'info', neu: 'neutro' };

export type TipoDeAutorizacao = 'religar' | 'plano' | 'impressao' | 'teste' | 'nota' | 'boleto' | 'de_fora';
export type LojaDita = { id: string; nome: string };
export type SituacaoDaAutorizacao = 'sozinha' | 'acaba' | 'valendo' | 'parada' | 'venceu';

export type QuePede = {
  chave: string;
  qual: 'sozinha' | 'proxima' | 'acaba' | 'pedido' | 'oferta';
  nome: string;
  texto: string;
  acao: { texto: string; faz: 'ver' | 'desta' | 'renovar' | 'oferta' | 'pedido' } | null;
  selo: { tom: TomDoServidor; dito: string } | null;
  autorizacaoId: string | null;
  tipo: TipoDeAutorizacao;
  /** Nula no que é da empresa inteira: a frase do boleto por foto, de quem já o usava. */
  loja: LojaDita | null;
  /** Só na oferta: as vezes em que a pessoa aprovou, da mais nova para a mais velha. */
  respostas: { oQue: string; quando: string }[];
};
export type UsoNaTela = {
  usoId: string;
  autorizacaoId: string;
  tipo: TipoDeAutorizacao;
  oQue: string;
  texto: string;
  tom: TomDoServidor;
  dito: string;
  podeNaoEra: boolean;
  /** Dizer agora para a autorização? */
  naoEraPara: boolean;
};
export type LinhaDaLista = {
  id: string;
  versao: number;
  tipo: TipoDeAutorizacao;
  nome: string;
  onde: string;
  limite: string;
  /** "De até R$ 2.000,00 cada", nas que têm valor. */
  cada: string | null;
  usou: string;
  gasto: number | null;
  teto: number;
  ate: { titulo: string; dia: string };
  situacao: SituacaoDaAutorizacao;
  situacaoDita: string;
  tom: TomDoServidor;
};
export type OQueDaParaPedir = { tipo: TipoDeAutorizacao; nome: string; lojas: LojaDita[] };
export type TelaDasAutorizacoes = {
  nivel: 'presidente' | 'gerente';
  onde: string;
  lojas: LojaDita[];
  lidoEm: string;
  semPin: boolean;
  podeParar: boolean;
  pedir: OQueDaParaPedir[];
  pede: QuePede[];
  fez: { linhas: UsoNaTela[]; resumo: string };
  parar: { botao: string; quais: string[] } | null;
  lista: LinhaDaLista[];
};
type Abrir = { texto: string; rota: string };
export type AutorizacaoAberta = LinhaDaLista & {
  topo: { tom: TomDoServidor; titulo: string; texto: string };
  aconteceu: { texto: string; abrir: Abrir | null } | null;
  proxima: { texto: string; desta: string } | null;
  repare: { texto: string; abrir: Abrir } | null;
  assinou: { titulo: string; frase: string; fica: string; quem: string };
  usos: { rotulo: string; valor: string; barra: { gasto: number; teto: number } | null }[];
  naoEra: { texto: string; dica: string } | null;
  ultimas: UsoNaTela[];
  confere: string[];
  parouEm: string | null;
  pode: { parar: string | null; naLoja: string; continuaEm: string | null; desta: boolean; renovar: boolean; mudar: boolean; voltar: boolean; pedir: boolean };
  escolhas: { limites: number[]; emReais?: true; por: string; limite: number; valores: number[]; valor: number | null; dias: number };
};
export type OpcaoDeAutorizar = {
  tipo: TipoDeAutorizacao;
  nome: string;
  volta: string;
  situacao: 'livre' | 'ja_vale' | 'sem_ligacao';
  nota: string | null;
  lojas: LojaDita[];
  todas: boolean;
  limites: number[];
  /** O limite é em reais, e não em vezes: só no que gasta. */
  emReais?: true;
  por: string;
  /** Até quanto cada um, em centavos. Vazio nas que não têm valor. */
  valores: number[];
  deInicio: { limite: number; valor?: number; dias: number };
  confere: string[];
  paraSozinha: string[];
  avisaAntes: string;
};
export type TelaDeDar = {
  nivel: 'presidente' | 'gerente';
  onde: string;
  todasAsLojas: { ids: string[]; nome: string } | null;
  semPin: boolean;
  dias: number[];
  contaDepois: string;
  opcoes: OpcaoDeAutorizar[];
  aindaNao: { linhas: { nome: string; como: string }[]; texto: string; dias: number; de: number; dica: string };
  nunca: string[];
};
export type FraseParaAssinar = {
  acao: AcaoDaAssinatura;
  tipo: TipoDeAutorizacao;
  nome: string;
  lojas: LojaDita[];
  limite: number;
  /** Até quanto cada um, em centavos. Nulo nas que não têm valor. */
  valor: number | null;
  dias: number;
  ate: string;
  frase: string;
  /** O que continua com a pessoa. */
  fica: string;
  /** A impressão da frase: é ela que o PIN assina. */
  marca: string;
  acaba: string;
  previa: { vezes: number; maisCheio: number; viriam: number; texto: string };
  pin: PinDaPagina;
};

// ── o que assinar ──

export type AcaoDaAssinatura = 'nova' | 'mudar' | 'renovar' | 'voltar';
/** O que a pessoa escolheu. `nova` diz o quê e onde; as outras partem de uma autorização que ela viu. `valor`: só nas que têm, em centavos. */
export type Escolha =
  | { acao: 'nova'; tipo: TipoDeAutorizacao; lojas: string[]; limite: number; valor?: number; dias: number }
  | { acao: 'mudar'; autorizacaoId: string; versao: number; limite: number; valor?: number; dias: number }
  | { acao: 'renovar' | 'voltar'; autorizacaoId: string; versao: number };

/** A consulta da frase: os mesmos campos do corpo, em texto. */
export function consultaDaFrase(e: Escolha): string {
  const q = new URLSearchParams();
  for (const [campo, v] of Object.entries(e)) q.set(campo, Array.isArray(v) ? v.join(',') : String(v));
  return q.toString();
}
/** O corpo da assinatura: a escolha, a impressão da frase lida, o PIN e a chave desta tentativa. */
export const corpoDaAssinatura = (e: Escolha, { id, marca, pin }: { id: string; marca: string; pin: string }) => ({ ...e, id, marca, pin });

/** Por quantos dias uma autorização pode valer. */
export const DIAS_QUE_VALE = [30, 60, 90] as const;

/** O que mudou na frase, na recusa `FRASE_MUDOU`. Fora do formato, a tela mostra a recusa como veio. */
export function fraseQueMudou(detalhes: unknown): Pick<FraseParaAssinar, 'frase' | 'fica' | 'marca' | 'ate' | 'acaba'> | null {
  const d = (detalhes ?? {}) as Record<string, unknown>;
  const { frase, fica, marca, ate, acaba } = d;
  return [frase, fica, marca, ate, acaba].every((v) => typeof v === 'string' && v) ? ({ frase, fica, marca, ate, acaba } as ReturnType<typeof fraseQueMudou>) : null;
}

export const TITULO_DE_ASSINAR: Readonly<Record<AcaoDaAssinatura, string>> = {
  nova: 'Assinar a autorização', mudar: 'Mudar o limite', renovar: 'Renovar a autorização', voltar: 'Fazer valer de novo',
};
/** O limite escolhido: "5", ou "R$ 60,00" no que gasta. */
export const limiteEscrito = (limite: number, comReais?: true): string => (comReais ? limite.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : String(limite));
/** O rótulo do campo em que se escolhe o limite. */
export const rotuloDoLimite = (por: string, comReais?: true): string => (comReais ? `Até quanto por ${por}` : `Quantas vezes por ${por}`);
/** "até 10 por mês, de até R$ 2.000,00 cada", no meio de uma frase. */
export const limiteNaFrase = (limite: string, cada: string | null): string => (cada ? `${limite}, ${cada.charAt(0).toLowerCase()}${cada.slice(1)}` : limite);
/** Em "Mudar o limite", quando só dá para mudar por quantos dias ela vale. */
export const tituloDeAssinar = (acao: AcaoDaAssinatura, limites: number): string => (acao === 'mudar' && limites < 2 ? 'Mudar por quantos dias vale' : TITULO_DE_ASSINAR[acao]);

/** Onde a pessoa pode dar esta: as lojas em que ela ainda não vale e, quando não vale em nenhuma, todas de uma vez. */
export function ondeDaParaDar(o: OpcaoDeAutorizar, todas: TelaDeDar['todasAsLojas']): { v: string; rotulo: string; lojas: string[] }[] {
  const uma = o.lojas.map((l) => ({ v: l.id, rotulo: l.nome, lojas: [l.id] }));
  return o.todas && todas ? [...uma, { v: 'todas', rotulo: todas.nome, lojas: todas.ids }] : uma;
}
/** O que assinar de uma oferta, ou do pedido do gerente: na loja dela. Sem loja, é da empresa inteira. Nula: não dá mais para dar esta. */
export function escolhaDaOferta({ tipo, loja }: Pick<QuePede, 'tipo' | 'loja'>, o: OpcaoDeAutorizar | undefined, todas: TelaDeDar['todasAsLojas']): (Escolha & { acao: 'nova' }) | null {
  if (!o || (loja ? !o.lojas.some((x) => x.id === loja.id) : o.situacao !== 'livre')) return null;
  const lojas = loja ? [loja.id] : ondeDaParaDar(o, todas).at(-1)?.lojas;
  return lojas ? { acao: 'nova', tipo, lojas, ...o.deInicio } : null;
}

// ── a lista ──

export const SITUACOES_DA_LISTA: readonly { situacao: SituacaoDaAutorizacao; rotulo: string; tom?: 'aviso' | 'critico' }[] = [
  { situacao: 'sozinha', rotulo: 'Pararam sozinhas', tom: 'critico' }, { situacao: 'acaba', rotulo: 'Acabam logo', tom: 'aviso' }, { situacao: 'valendo', rotulo: 'Valendo' },
  { situacao: 'parada', rotulo: 'Paradas' }, { situacao: 'venceu', rotulo: 'Vencidas' },
];

// ── o que já sai sozinho ──

export type TipoDoSozinho = 'dinheiro' | 'nota' | 'cliente';
export type LinhaSozinha = {
  id: string;
  tipo: TipoDoSozinho;
  nome: string;
  limite: string;
  regra: string;
  faz: string;
  onde: string;
  abrir: string | null;
  ligado: boolean;
  /** `nao`: ninguém registra. `erro`: não deu para contar agora. */
  conta: 'contado' | 'nao' | 'erro';
  mes: number | null;
  hoje: number | null;
  de: number | null;
  cheio: { titulo: string; texto: string } | null;
  /** Quanto voltou aos clientes no mês. O gerente nunca recebe. */
  centavos: number | null;
};
export type TelaDoSozinho = {
  nivel: 'presidente' | 'gerente';
  onde: string;
  mes: string;
  lidoEm: string;
  soma: { cliente: number | null; dinheiro: number | null; nota: number | null; assinada: number; semContar: string[] };
  linhas: LinhaSozinha[];
  /** Os boletos que entraram pela frase assinada, no mês. Só o presidente recebe, e só quem já assinou uma. */
  boleto: { nome: string; vezes: number; centavos: number } | null;
};
export const SITUACOES_DO_SOZINHO: readonly { tipo: TipoDoSozinho; rotulo: string; selo: string; tom: TomNaTela }[] = [
  { tipo: 'dinheiro', rotulo: 'Com dinheiro', selo: 'Com dinheiro', tom: 'aviso' }, { tipo: 'nota', rotulo: 'Na nota fiscal', selo: 'Na nota fiscal', tom: 'info' },
  { tipo: 'cliente', rotulo: 'Fala com o cliente', selo: 'Fala com o cliente', tom: 'neutro' },
];
const mil = (n: number): string => n.toLocaleString('pt-BR');
/** "3 vezes", "1 vez", "Nenhuma vez", como o servidor escreve. */
export const vezesDitas = (n: number): string => (n === 0 ? 'Nenhuma vez' : n === 1 ? '1 vez' : `${mil(n)} vezes`);
/** O número da célula. Sem conta, o motivo no lugar dele: nunca zero. */
export const quantoSaiu = (x: Pick<LinhaSozinha, 'conta'>, n: number | null): string =>
  n === null ? (x.conta === 'erro' ? 'Não consegui contar agora' : 'Ainda não conto') : n === 0 ? 'Nenhuma' : mil(n);
export const quantoSaiuHoje = (x: LinhaSozinha): string => (x.hoje !== null && x.de ? `${x.hoje} de ${x.de}` : quantoSaiu(x, x.hoje));
export function seloDoSozinho(x: LinhaSozinha): { tom: TomNaTela; dito: string } {
  if (x.cheio) return { tom: 'critico', dito: 'No limite' };
  if (!x.ligado) return { tom: 'neutro', dito: 'Desligado agora' };
  const s = SITUACOES_DO_SOZINHO.find((k) => k.tipo === x.tipo)!;
  return { tom: s.tom, dito: s.selo };
}

// ── os ajustes ──

export type AjustesDasAutorizacoes = {
  oferecer: boolean;
  oferecerVezes: 5 | 6 | 10;
  agoraNao: 0 | 30 | 90;
  avisarAntes: 1 | 2;
  contar: 'resumo' | 'hora' | 'os_dois';
  gerentePara: boolean;
  diasNova: 30 | 60 | 90;
};
export type AjustesLidos = { valores: AjustesDasAutorizacoes; podeMudar: boolean };
/** Depois de quantas aprovações seguidas ele oferece. */
export const OFERECER_VEZES = [5, 6, 10] as const;
const EM_NUMERO: readonly (keyof AjustesDasAutorizacoes)[] = ['oferecerVezes', 'agoraNao', 'avisarAntes', 'diasNova'];
export const ajustesNaTela = (a: AjustesDasAutorizacoes): Record<string, string | boolean> => Object.fromEntries(Object.entries(a).map(([k, v]) => [k, typeof v === 'number' ? String(v) : v]));
/** Só o que mudou, com o tipo que a porta espera. */
export const corpoDosAjustes = (valores: Record<string, string | number | boolean>, mudaram: readonly string[]): Partial<AjustesDasAutorizacoes> =>
  Object.fromEntries(mudaram.map((k) => [k, (EM_NUMERO as readonly string[]).includes(k) ? Number(valores[k]) : valores[k]])) as Partial<AjustesDasAutorizacoes>;

// ── as recusas ──

/** O que a tela mostra já é outro: fecha o que estava aberto e lê de novo. */
export const PEDE_RELER: ReadonlySet<string> = new Set(['MUDOU', 'NAO_ENCONTRADA', 'JA_VALE', 'JA_FOI', 'SEM_PROXIMA', 'NAO_FOI_FEITO', 'SO_PRESIDENTE_PARA', 'SEM_LIGACAO', 'NAO_EXISTE']);
