// O PEDIDO DE DADOS na tela (fase CD1; protótipo `mockups/regem-dados-da-loja.html`, CD-1 a CD-14; mig 624): os formatos que o servidor devolve, as
// listas dos formulários e as contas sem tela. A situação, as datas, as frases e o que dá para fazer em cada pedido vêm prontos do servidor, e a tela
// mostra. O `check:dados-da-loja` compara as listas daqui com as do servidor.
import { telefoneValido } from './br';
import type { CamerasNaParteDela } from './cameras-da-loja';
import type { CasoEmPedidos } from './casos-da-loja';

export type TomDoServidor = 'crit' | 'warn' | 'info' | 'ok' | 'neu';
/** A cor de cada tom nas peças da tela (`Selo`, `Faixa`). */
export const TOM = { crit: 'critico', warn: 'aviso', info: 'info', ok: 'ok', neu: 'neutro' } as const satisfies Record<TomDoServidor, string>;

export type SituacaoDoPedido = 'passou' | 'pronto' | 'loja' | 'feito';
export type FiltroDaSituacao = SituacaoDoPedido | 'todos';
/** As situações, na ordem dos filtros. */
export const SITUACOES: readonly { v: SituacaoDoPedido; rotulo: string; tom: (typeof TOM)[TomDoServidor] }[] = [
  { v: 'passou', rotulo: 'Passou do dia seguro', tom: 'critico' },
  { v: 'pronto', rotulo: 'Pronto para você', tom: 'aviso' },
  { v: 'loja', rotulo: 'Esperando a loja', tom: 'info' },
  { v: 'feito', rotulo: 'Feito', tom: 'ok' },
];
export const situacao = (v: SituacaoDoPedido) => SITUACOES.find((s) => s.v === v) ?? SITUACOES[0];

// ── o que o servidor devolve ─────────────────────────────────────────────────

export interface FaixaDoPedido { tom: TomDoServidor; titulo: string; texto: string }
export interface ItemDaLista { titulo: string; detalhe: string; tom: TomDoServidor; destino: string }
export interface LinhaDeDados { rotulo: string; valor: string; nota?: string }
export interface LojaNaTela { id: string; nome: string; hoje: string }
/** Um código mandado e ainda valendo: até que horas, e quantas vezes ainda dá para errar. */
export interface CodigoValendo { ate: string; restam: number }
/** `registrado`: é o que está em Câmeras, e quem anota um pedido não diz de novo. */
export interface GuardaDoGravador { lojaId: string | null; dias: number; registrado: boolean }
/** Uma linha das listas de Câmeras e da folha: o nome, o detalhe e a marca ao lado. */
export interface LinhaMarcada { id: string; titulo: string; texto: string; tom: TomDoServidor; marca: string }

export interface LinhaDaLista {
  tipo: 'pedido' | 'saida';
  id: string;
  nome: string;
  quem: string;
  quer: string;
  chegou: string;
  ultimo: string | null;
  seguro: string | null;
  gravador: boolean;
  feitoEm: string | null;
  situacao: SituacaoDoPedido;
  nota: string;
}
export interface ListaDoPresidente {
  papel: 'presidente';
  hoje: string;
  lojas: LojaNaTela[];
  oferecerCardapio: boolean;
  guarda: GuardaDoGravador[];
  /** O que vazou e ainda pede uma decisão: a faixa vem antes da dos pedidos. */
  casos: { faixa: FaixaDoPedido | null; pede: CasoEmPedidos[] };
  faixa: FaixaDoPedido | null;
  pede: { id: string; nome: string; texto: string }[];
  dias: { id: string; dia: string; texto: string; qual: string; tom: TomDoServidor }[];
  contagem: Record<FiltroDaSituacao, number>;
  itens: LinhaDaLista[];
  total: number;
  pagina: number;
  porPagina: number;
}
export interface ParteDaGerencia {
  tipo: 'documento' | 'gravacao';
  titulo: string;
  texto: string;
  id: string;
  numero: number;
  versao: number;
  nome: string | null;
  desde: string;
  ate: string;
  temCodigo: boolean;
  codigo: CodigoValendo | null;
  trecho: string;
}
export interface ListaDaGerencia {
  papel: 'gerente';
  hoje: string;
  loja: LojaNaTela | null;
  oferecerCardapio: boolean;
  guarda: GuardaDoGravador[];
  /** Os casos em que ainda falta algum passo na loja. */
  casos: CasoEmPedidos[];
  /** O que as câmeras da loja pedem a ela. Vazio quando o ajuste deixa as câmeras só com o presidente. */
  cameras: CamerasNaParteDela[];
  partes: ParteDaGerencia[];
  pedidos: { id: string; titulo: string; texto: string; com: 'voce' | 'presidente' | 'feito' }[];
}
export type ListaDosPedidos = ListaDoPresidente | ListaDaGerencia;

export type AcaoDoPedido =
  | 'codigo' | 'documento' | 'cadastro' | 'lembrar' | 'separei'
  | 'apagar' | 'cashback' | 'copia' | 'corrigi' | 'entregar' | 'responder' | 'fechar' | 'prova';
export type Fecho = 'corrigido' | 'respondido' | 'gravacao_apagou' | 'desistiu' | 'nao_era';

export interface PedidoAberto {
  tipo: 'pedido' | 'saida';
  id: string;
  numero: number | null;
  versao: number;
  situacao: SituacaoDoPedido;
  quem: QuemPediu;
  quer: OQueQuer | 'promocao';
  titulo: string;
  subtitulo: string;
  topo: FaixaDoPedido;
  oPedido: LinhaDeDados[];
  quemE: {
    estado: 'conferido' | 'falta' | 'nao_precisa';
    texto: string;
    cadastro: { nome: string | null; telefone: string | null; outroNome: boolean } | null;
    codigo: CodigoValendo | null;
  };
  prazo: LinhaDeDados[];
  /** `aviso`: por que ainda não dá para apagar. `atencao`: dá, mas há algo a saber antes. */
  tem: { titulo: string; itens: ItemDaLista[]; aviso: string | null; atencao?: string | null };
  contagem: Record<string, number> | null;
  aconteceu: { quando: string; texto: string }[];
  acoes: AcaoDoPedido[];
  fechos: { como: Fecho; nome: string }[];
  textos: { resposta: string | null; cashback: string | null; depois: string | null };
  dias: { hoje: string; pediu: string; gravado: string | null };
  gravacao: { trecho: string; quem: 'policia' | 'justica' | null; papel: string | null; recebeu: string | null; temFoto: boolean } | null;
  copia: { link: boolean; ate: string; aberta: string | null; saiu: boolean; travada: boolean } | null;
}

/** O que toda gravação devolve. `avisa`: alguém recebe o aviso pelo Mister? Só vem quando a gravação avisa outra pessoa. */
export interface Guardado { id: string; numero: number; versao: number; avisa?: boolean }
/** O recado à pessoa: `foi` diz se saiu pelo WhatsApp da loja; sem isso, a loja copia o texto ou abre a conversa pelo `waMe`. */
export interface MensagemAPessoa { foi: boolean | null; texto: string; waMe: string | null }
export type Apagado = Guardado & { resposta: MensagemAPessoa };
export type CashbackAvisado = Guardado & { mensagem: MensagemAPessoa };
export interface LinkDaCopia { url: string; codigo: string; ate: string; texto: string }
export type CopiaEntregue = Guardado & { link: LinkDaCopia | null };
export interface CodigoMandado { saiu: boolean; telefone?: string }
export interface PessoaDaEquipe { id: string; nome: string; detalhe: string }
export interface PedidoNoAtendimento { id: string; titulo: string; texto: string; nota: string; situacao: SituacaoDoPedido }

// ── o que a loja guarda (fase CD2) ───────────────────────────────────────────

export interface LinhaDaFolha {
  id: string;
  titulo: string;
  oQue: string;
  paraQue: string;
  quemVe: string;
  /** Os perfis que abrem essas telas, pelo nome que a loja deu. */
  perfis: string[];
  ateQuando: string;
  nota: string | null;
  /** Há alguma coisa guardada hoje? */
  tem: boolean;
}
export interface FolhaDaLoja {
  hoje: string;
  situacao: 'nunca' | 'conferir' | 'em_dia';
  faixa: FaixaDoPedido;
  linhas: LinhaDaFolha[];
  /** O suporte da DMS também pode abrir, e onde se muda isso. */
  suporte: { texto: string; onde: string };
  naoSai: string[];
  /** Uma linha por loja. Nulo: o servidor não conseguiu ler agora. */
  copias: LinhaMarcada[] | null;
  notas: LinhaMarcada[] | null;
  conferida: { dia: string; quem: string } | null;
  /** Quando a pergunta volta, se for conferida hoje. */
  deNovo: string;
  aviso: string | null;
  /** O que a pessoa está vendo: volta no "Conferi". */
  visto: string;
}

// ── os ajustes ───────────────────────────────────────────────────────────────

export type PorOndePedem = 'whatsapp' | 'email' | 'dois';
export const POR_ONDE_PEDEM: readonly { v: PorOndePedem; rotulo: string }[] = [
  { v: 'whatsapp', rotulo: 'WhatsApp da loja' },
  { v: 'email', rotulo: 'E-mail da loja' },
  { v: 'dois', rotulo: 'Os dois' },
];
export const FOLGAS: readonly number[] = [3, 5, 7];
/** Por quantos dias se combina guardar as imagens, e de quantos em quantos meses o Regem pergunta das câmeras. */
export const GUARDAS_DO_COMBINADO: readonly number[] = [15, 30, 60];
export const MESES_DE_NOVO: readonly number[] = [3, 6, 12];
/** Como está um aviso do Mister que só existe por causa daqui. Nulo: o servidor não conseguiu ler agora. */
export type AvisoDoMister = 'sempre' | 'ligado' | 'ninguem' | 'desligado' | null;
export interface AjustesDosDados {
  porOnde: PorOndePedem;
  /** O e-mail da loja para esses pedidos. O WhatsApp é o de Configurações › Loja. */
  email: string | null;
  oferecerCardapio: boolean;
  folgaDias: number;
  guardaImagemDias: number;
  perguntarMeses: number;
  gerenteCameras: boolean;
  /** Quem ajuda a decidir num vazamento. Nulo: ninguém cadastrado. */
  advogado: { nome: string | null } | null;
  /** Quando alguém abre um caso, e quando a cópia de segurança para. */
  avisa: { caso: AvisoDoMister; copia: AvisoDoMister };
  diasDaLei: number;
  versao: number;
  quem: string | null;
  quando: string | null;
}
/** Os ajustes como a tela edita: a lista mostra texto, e o servidor recebe o número. */
export const ajustesNaTela = (a: AjustesDosDados) => ({
  porOnde: a.porOnde, email: a.email ?? '', oferecerCardapio: a.oferecerCardapio, folgaDias: String(a.folgaDias),
  guardaImagemDias: String(a.guardaImagemDias), perguntarMeses: String(a.perguntarMeses), gerenteCameras: a.gerenteCameras,
});
/** Vai só o que a pessoa mudou, com a versão que ela viu. */
export function corpoDosAjustes(valores: Record<string, string | number | boolean>, mudaram: readonly string[], versao: number) {
  return {
    versao,
    ...(mudaram.includes('porOnde') ? { porOnde: String(valores.porOnde) } : {}),
    ...(mudaram.includes('email') ? { email: String(valores.email).trim() } : {}),
    ...(mudaram.includes('oferecerCardapio') ? { oferecerCardapio: valores.oferecerCardapio === true } : {}),
    ...(mudaram.includes('folgaDias') ? { folgaDias: Number(valores.folgaDias) } : {}),
    ...(mudaram.includes('guardaImagemDias') ? { guardaImagemDias: Number(valores.guardaImagemDias) } : {}),
    ...(mudaram.includes('perguntarMeses') ? { perguntarMeses: Number(valores.perguntarMeses) } : {}),
    ...(mudaram.includes('gerenteCameras') ? { gerenteCameras: valores.gerenteCameras === true } : {}),
  };
}

/** O e-mail que falta, ou que não é um e-mail, para a loja que pede por ele. A mesma forma que o servidor confere. */
export const faltaOEmail = (valores: Record<string, string | number | boolean>): string =>
  valores.porOnde !== 'whatsapp' && !/^[^\s@"'<>]+@[^\s@"'<>]+\.[^\s@"'<>]{2,}$/.test(String(valores.email ?? '').trim()) ? 'Escreva o e-mail da loja por onde as pessoas pedem.' : '';

// ── "Alguém pediu" ───────────────────────────────────────────────────────────

export type QuemPediu = 'cliente' | 'candidato' | 'equipe' | 'outra';
export const QUEM_PEDIU: readonly { v: QuemPediu; rotulo: string }[] = [
  { v: 'cliente', rotulo: 'Cliente' },
  { v: 'candidato', rotulo: 'Candidato' },
  { v: 'equipe', rotulo: 'Trabalha ou trabalhou na loja' },
  { v: 'outra', rotulo: 'Outra pessoa' },
];
export type OQueQuer = 'copia' | 'apagar' | 'corrigir' | 'gravacao';
export const O_QUE_QUER: readonly { v: OQueQuer; rotulo: string; dica?: string }[] = [
  { v: 'copia', rotulo: 'Ver os dados que a loja tem' },
  { v: 'apagar', rotulo: 'Apagar' },
  { v: 'corrigir', rotulo: 'Corrigir' },
  { v: 'gravacao', rotulo: 'Uma gravação da câmera', dica: 'Eu pergunto o dia e a hora' },
];
export type PorOnde = 'whatsapp' | 'loja' | 'telefone' | 'email';
export const POR_ONDE_PEDIU: readonly { v: PorOnde; rotulo: string }[] = [
  { v: 'whatsapp', rotulo: 'WhatsApp da loja' },
  { v: 'loja', rotulo: 'Na loja' },
  { v: 'telefone', rotulo: 'Por telefone' },
  { v: 'email', rotulo: 'E-mail da loja' },
];

/** Os dias que a lei dá, e quantos o gravador guarda quando ninguém disse. */
export const DIAS_DA_LEI = 15;
export const GUARDA_PADRAO = 30;
export const GUARDA_MAX = 365;
const DIAS_PARA_TRAS = 365;

export interface FormDoPedido {
  nome: string;
  quem: QuemPediu;
  quer: OQueQuer;
  porOnde: PorOnde;
  dia: string;
  lojaId: string;
  telefone: string;
  pessoa: PessoaDaEquipe | null;
  gravadoDia: string;
  gravadoDe: string;
  gravadoAte: string;
  gravadoOnde: string;
  guardaDias: string;
  /** Os dias já estão em Câmeras: o formulário não pergunta, e o servidor usa os de lá. */
  guardaRegistrada: boolean;
}
export type CampoDoPedido = 'nome' | 'dia' | 'lojaId' | 'telefone' | 'gravadoDia' | 'gravadoDe' | 'gravadoOnde' | 'guardaDias';

/** Quantos dias o gravador guarda naquela loja: o que está em Câmeras; sem ele, o que o último pedido dela disse. */
export function guardaDaLoja(guarda: readonly GuardaDoGravador[], lojaId: string): Pick<FormDoPedido, 'guardaDias' | 'guardaRegistrada'> {
  const g = guarda.find((x) => x.lojaId === lojaId) ?? guarda.find((x) => x.lojaId === null);
  return { guardaDias: String(g?.dias ?? GUARDA_PADRAO), guardaRegistrada: g?.registrado === true };
}

export function pedidoEmBranco(lojas: readonly LojaNaTela[], guarda: readonly GuardaDoGravador[], hoje: string): FormDoPedido {
  const lojaId = lojas.length === 1 ? lojas[0].id : '';
  return {
    nome: '', quem: 'cliente', quer: 'copia', porOnde: 'whatsapp', dia: hoje, lojaId, telefone: '', pessoa: null,
    gravadoDia: '', gravadoDe: '', gravadoAte: '', gravadoOnde: '', ...guardaDaLoja(guarda, lojaId),
  };
}

/** Quem é de fora da loja não tem cadastro para achar, e a gravação não sai pelo cadastro de ninguém. */
export const pedeCadastro = (f: Pick<FormDoPedido, 'quem' | 'quer'>): boolean => f.quem !== 'outra' && f.quer !== 'gravacao';

const digitos = (t: string): string => t.replace(/\D+/g, '');
/** "2027-05-18" + 3 dias, sem fuso no meio. */
export function maisDias(dia: string, n: number): string {
  const [a, m, d] = dia.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10);
}
/** O primeiro dia que os formulários aceitam. */
export const primeiroDia = (hoje: string): string => maisDias(hoje, -DIAS_PARA_TRAS);

/** O que falta no formulário, campo a campo, pela regra que o servidor confere de novo. */
export function faltaNoPedido(f: FormDoPedido, hoje: string): Partial<Record<CampoDoPedido, string>> {
  const e: Partial<Record<CampoDoPedido, string>> = {};
  if (f.nome.trim().length < 2) e.nome = 'Escreva o nome da pessoa.';
  if (!f.lojaId) e.lojaId = 'Escolha a loja.';
  if (!f.dia || f.dia > hoje || f.dia < primeiroDia(hoje)) e.dia = 'O dia do pedido vai de um ano atrás até hoje.';
  if (pedeCadastro(f) && !f.pessoa && f.telefone.trim() && !telefoneValido(f.telefone)) e.telefone = 'Escreva o telefone com o DDD.';
  if (f.quer !== 'gravacao') return e;
  if (!f.gravadoDia) e.gravadoDia = 'Diga o dia da gravação.';
  else if (f.gravadoDia > f.dia || f.gravadoDia < primeiroDia(hoje)) e.gravadoDia = 'A gravação é de um dia até o do pedido.';
  if (f.gravadoAte && !f.gravadoDe) e.gravadoDe = 'Diga também a hora em que começa.';
  if (f.gravadoOnde.trim().length === 1) e.gravadoOnde = 'Escreva o lugar da câmera.';
  if (!f.guardaRegistrada && (!/^\d{1,3}$/.test(f.guardaDias) || Number(f.guardaDias) < 1 || Number(f.guardaDias) > GUARDA_MAX)) e.guardaDias = `De 1 a ${GUARDA_MAX} dias.`;
  return e;
}

/** O corpo do pedido: só os campos que valem para o que a pessoa pediu. A chave nasce com o formulário aberto, e o toque repetido leva a mesma. */
export function corpoDoPedido(f: FormDoPedido, chave: string) {
  const telefone = digitos(f.telefone);
  return {
    chave,
    nome: f.nome.trim(),
    quem: f.quem,
    quer: f.quer,
    porOnde: f.porOnde,
    dia: f.dia,
    lojaId: f.lojaId,
    ...(pedeCadastro(f) ? (f.quem === 'equipe' && f.pessoa ? { colaboradorId: f.pessoa.id } : telefone ? { telefone } : {}) : {}),
    ...(f.quer === 'gravacao'
      ? {
          gravadoDia: f.gravadoDia,
          ...(f.gravadoDe ? { gravadoDe: f.gravadoDe } : {}),
          ...(f.gravadoAte ? { gravadoAte: f.gravadoAte } : {}),
          ...(f.gravadoOnde.trim() ? { gravadoOnde: f.gravadoOnde.trim() } : {}),
          ...(f.guardaRegistrada ? {} : { guardaDias: Number(f.guardaDias) }),
        }
      : {}),
  };
}

// ── a gaveta e os diálogos ───────────────────────────────────────────────────

/** Os botões do pé da gaveta, na ordem: o primeiro que o pedido tiver é o de destaque. Os de conferir quem é ficam na parte "Quem é". */
export const NO_PE: readonly AcaoDoPedido[] = ['apagar', 'copia', 'corrigi', 'lembrar', 'entregar', 'cashback', 'responder', 'fechar', 'prova'];
export const acoesDoPe = (acoes: readonly AcaoDoPedido[]): AcaoDoPedido[] => NO_PE.filter((a) => acoes.includes(a));

export type VerboQueConfirma = 'apagar' | 'enviar' | 'entregar';
/** O que se escreve para confirmar o que não tem volta: "apagar 51". O espaço a mais e a maiúscula não atrapalham. */
export const fraseQueConfirma = (verbo: VerboQueConfirma, numero: number): string => `${verbo} ${numero}`;
export const confirmouEscrevendo = (verbo: VerboQueConfirma, numero: number, escrito: string): boolean =>
  escrito.trim().toLowerCase().replace(/\s+/g, ' ') === fraseQueConfirma(verbo, numero);

/** As recusas em que o pedido, o caso ou a loja em Câmeras já não está como a pessoa viu: a tela lê de novo e diz como ficou. */
export const PEDE_RELER: ReadonlySet<string> = new Set([
  'MUDOU', 'JA_FEITO', 'JA_CONFERIDO', 'JA_SEPARADA', 'FALTA_CONFERIR', 'NAO_CABE', 'CONTAGEM_MUDOU', 'PEDIDO_EM_ANDAMENTO', 'PEDIDO_NAO_ENCONTRADO', 'COPIA_SAIU',
  'SAIU_DA_LISTA', 'RESPONDA_ANTES', 'FALTA_ACERTAR', 'CASO_NAO_ENCONTRADO', 'JA_AVISADO', 'SEM_ADVOGADO', 'SEM_WHATSAPP', 'SEM_EMAIL',
]);
/** As recusas em que o código que a pessoa esperava não vale mais: o diálogo volta a oferecer outro. */
export const CODIGO_ACABOU: ReadonlySet<string> = new Set(['CODIGO_FECHOU', 'CODIGO_VENCEU', 'SEM_CODIGO']);

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** O id que veio no endereço da tela (`?pedido=`, `?caso=`). Sem a forma de um id, ele não vale. */
export function idDoEndereco(q: { get: (nome: string) => string | null }, nome: 'pedido' | 'caso'): string | null {
  const id = q.get(nome);
  return id && UUID.test(id) ? id : null;
}

export const soNumeros = (t: string, quantos: number): string => digitos(t).slice(0, quantos);
/** O código da cópia como a pessoa digita: letras e números, em maiúscula, com o traço no meio ("ABCD-2345"). */
export function codigoDaCopia(t: string): string {
  const c = t.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 8);
  return c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
}

/** O aviso ao gerente e ao presidente depois de guardar a parte da loja: diz se alguém recebe, porque a gravação vale do mesmo jeito. */
export const avisoDaParteFeita = (r: Pick<Guardado, 'avisa'>, presidente: string): string =>
  r.avisa === undefined ? presidente : r.avisa ? 'Guardado. O presidente recebe o aviso pelo Mister.' : 'Guardado. O presidente vê na tela.';
