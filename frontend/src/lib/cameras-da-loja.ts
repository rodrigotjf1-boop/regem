// AS CÂMERAS DE CADA LOJA na tela (fase CD2; protótipo `mockups/regem-dados-da-loja.html`, "Câmeras", CD-8 e CD-9; mig 634): os formatos que o servidor
// devolve, as listas da gaveta "Mudar" e as contas sem tela. O que falta acertar, a faixa e as frases vêm prontos do servidor. O `check:dados-da-loja`
// compara as listas daqui com as de lá.
//
// O Regem não vê, não recebe e não guarda imagem de câmera: aqui não há campo de vídeo, de endereço de câmera nem de senha de gravador.
import type { FaixaDoPedido, LinhaDeDados, LinhaMarcada, LojaNaTela } from './dados-da-loja';

// ── o que o servidor devolve ─────────────────────────────────────────────────

export type LugarDaCamera = 'entrada' | 'salao' | 'caixa' | 'cozinha' | 'corredor' | 'estoque' | 'fundos' | 'escritorio' | 'refeitorio' | 'estacionamento' | 'outro';
export type LugarDaPlaca = Exclude<LugarDaCamera, 'outro'>;
export type PapelDeQuemVe = 'equipe' | 'instalou' | 'empresa';
export type SituacaoDasCameras = 'sem_resposta' | 'sem_camera' | 'acertar' | 'perguntar' | 'certa';
/** O que está errado e tem o botão "Já virei". O que ninguém disse ainda abre a gaveta, no campo que falta. */
export type TipoDeAcerto = 'virei' | 'acesso' | 'gravador' | 'som' | 'placa';
export type FaltaDizer = 'dizer_onde' | 'dizer_quem' | 'dizer_guarda' | 'dizer_som';
export interface Acerto {
  tipo: TipoDeAcerto | FaltaDizer;
  alvo: string | null;
  titulo: string;
  detalhe: string;
  botao: string;
  /** O que a foto mostra; nulo quando não há o que fotografar. */
  foto: string | null;
  ajuda: string;
  /** No acerto do gravador, os dias combinados que a pessoa viu no botão. */
  dias?: number;
}
export const soFaltaDizer = (a: Pick<Acerto, 'tipo'>): boolean => a.tipo.startsWith('dizer_');

export type LinhaComFoto = LinhaMarcada & { foto: string | null };

export interface EstadoDasCameras {
  cameras: { id: string; lugar: LugarDaCamera; nome: string | null; mostra: string | null; pegaPorta: boolean }[];
  quem: { id: string; papel: PapelDeQuemVe; nome: string | null; colaboradorId: string | null }[];
  placas: { lugar: LugarDaPlaca; postaEm: string }[];
  guardaDias: number | null;
  som: boolean | null;
  avisoDocumentoId: string | null;
}
export interface CamerasDaLoja extends LojaNaTela {
  versao: number;
  /** A loja tem câmera? Nulo: ninguém respondeu ainda. */
  tem: boolean | null;
  onde: string;
  faixa: FaixaDoPedido;
  situacao: SituacaoDasCameras;
  acertar: Acerto[];
  cameras: LinhaComFoto[];
  placas: LinhaComFoto[];
  lei: { situacao: 'lei' | 'confirmar' | 'sem_cidade'; nome: string | null; texto: string; endereco: string | null; lidaEm: string | null };
  combinado: LinhaDeDados[];
  /** De quantos em quantos meses a pergunta volta. */
  deNovo: number;
  estado: EstadoDasCameras;
  opcoes: { equipe: { id: string; nome: string; detalhe: string }[]; avisos: { id: string; titulo: string }[] };
}
export interface CamerasNaTela {
  papel: 'presidente' | 'gerente';
  lojas: (LojaNaTela & { situacao: SituacaoDasCameras; acertos: number })[];
  loja: CamerasDaLoja | null;
}
export interface CamerasGuardadas { versao: number; meses?: number }
/** Uma linha das câmeras em "A sua parte", da gerência. Sem `acerto`, o botão abre a parte Câmeras. */
export interface CamerasNaParteDela { titulo: string; texto: string; botao: string; acerto: Acerto | null }

export const guardadoAte = (meses: number): string => `Guardado. Pergunto de novo em ${meses} meses.`;

// ── as listas da gaveta ──────────────────────────────────────────────────────

/** O nome do lugar, e como ele entra na frase ("Na porta dos fundos"). */
export const LUGARES: readonly { v: LugarDaCamera; rotulo: string; no: string }[] = [
  { v: 'entrada', rotulo: 'Entrada', no: 'na entrada' },
  { v: 'salao', rotulo: 'Salão', no: 'no salão' },
  { v: 'caixa', rotulo: 'Caixa', no: 'no caixa' },
  { v: 'cozinha', rotulo: 'Cozinha', no: 'na cozinha' },
  { v: 'corredor', rotulo: 'Corredor', no: 'no corredor' },
  { v: 'estoque', rotulo: 'Estoque', no: 'no estoque' },
  { v: 'fundos', rotulo: 'Porta dos fundos', no: 'na porta dos fundos' },
  { v: 'escritorio', rotulo: 'Escritório', no: 'no escritório' },
  { v: 'refeitorio', rotulo: 'Refeitório', no: 'no refeitório' },
  { v: 'estacionamento', rotulo: 'Estacionamento', no: 'no estacionamento' },
  { v: 'outro', rotulo: 'Outro lugar', no: '' },
];
export const LUGARES_DA_PLACA = LUGARES.filter((l) => l.v !== 'outro') as readonly { v: LugarDaPlaca; rotulo: string; no: string }[];
const ondeFica = (l: LugarDaPlaca): string => LUGARES.find((x) => x.v === l)!.no;
/** "Na porta dos fundos". */
export const noAlto = (l: LugarDaPlaca): string => ondeFica(l).charAt(0).toUpperCase() + ondeFica(l).slice(1);

/** Quem não é da equipe e vê as imagens. O nome é opcional. */
export const DE_FORA: readonly { v: Exclude<PapelDeQuemVe, 'equipe'>; rotulo: string; dica: string }[] = [
  { v: 'instalou', rotulo: 'Quem instalou', dica: 'Ele instalou e ainda entra no gravador.' },
  { v: 'empresa', rotulo: 'A empresa que vigia', dica: 'A que olha as imagens para a loja.' },
];
export type SomDoGravador = '' | 'nao' | 'sim';
export const O_SOM: readonly { v: SomDoGravador; rotulo: string }[] = [
  { v: '', rotulo: 'Não sei ainda' },
  { v: 'nao', rotulo: 'Não grava' },
  { v: 'sim', rotulo: 'Grava' },
];

/** O texto da placa, em duas partes: é o que a cidade de São Paulo manda escrever. */
export const TEXTO_DA_PLACA = ['O ambiente está sendo filmado.', 'As imagens gravadas são confidenciais e protegidas, nos termos da lei.'] as const;

// ── a gaveta "Mudar" ─────────────────────────────────────────────────────────

export const MAX_CAMERAS = 60;
export const MAX_DE_QUEM_VE = 30;
const GUARDA_MAX = 365;
/** Antes disso, a data de uma placa é engano de digitação. */
export const DESDE_SEMPRE = '2000-01-01';

/** `chave`: a linha na tela. A que ainda não foi guardada não tem `id`. `comNome`: o campo do nome já apareceu, e não some enquanto a pessoa escreve. */
export interface CameraNoForm { chave: string; id: string | null; lugar: LugarDaCamera | ''; nome: string; comNome: boolean; mostra: string; pegaPorta: boolean }
export interface QuemNoForm { chave: string; id: string | null; papel: PapelDeQuemVe; nome: string; colaboradorId: string | null }
export interface PlacaNoForm { lugar: LugarDaPlaca; postaEm: string }
export interface FormDasCameras {
  tem: boolean | null;
  cameras: CameraNoForm[];
  quem: QuemNoForm[];
  placas: PlacaNoForm[];
  guardaDias: string;
  som: SomDoGravador;
  avisoId: string;
}

export const cameraEmBranco = (chave: string): CameraNoForm => ({ chave, id: null, lugar: '', nome: '', comNome: false, mostra: '', pegaPorta: false });

export function formDasCameras(l: Pick<CamerasDaLoja, 'tem' | 'estado'>): FormDasCameras {
  const e = l.estado;
  return {
    tem: l.tem,
    cameras: e.cameras.map((c) => ({ chave: c.id, id: c.id, lugar: c.lugar, nome: c.nome ?? '', comNome: !!c.nome, mostra: c.mostra ?? '', pegaPorta: c.pegaPorta })),
    quem: e.quem.map((q) => ({ chave: q.id, id: q.id, papel: q.papel, nome: q.nome ?? '', colaboradorId: q.colaboradorId })),
    placas: e.placas.map((p) => ({ ...p })),
    guardaDias: e.guardaDias === null ? '' : String(e.guardaDias),
    som: e.som === null ? '' : e.som ? 'sim' : 'nao',
    avisoId: e.avisoDocumentoId ?? '',
  };
}

/** Os lugares em que a tela pede a placa: a entrada, sempre; os fundos e o estacionamento, com câmera; e os que a loja já pôs na lista. */
export function placasNaTela(f: Pick<FormDasCameras, 'cameras' | 'placas'>): PlacaNoForm[] {
  const pedidas: LugarDaPlaca[] = ['entrada', ...(['fundos', 'estacionamento'] as const).filter((l) => f.cameras.some((c) => c.lugar === l))];
  return LUGARES_DA_PLACA.filter((l) => pedidas.includes(l.v) || f.placas.some((p) => p.lugar === l.v)).map((l) => f.placas.find((p) => p.lugar === l.v) ?? { lugar: l.v, postaEm: '' });
}

/** O nome da câmera só aparece quando o do lugar não basta: "outro lugar", duas no mesmo lugar, ou a que já tem nome. */
export const pedeNome = (c: CameraNoForm, todas: readonly CameraNoForm[]): boolean => c.lugar === 'outro' || c.comNome || (!!c.lugar && todas.filter((x) => x.lugar === c.lugar).length > 1);

/** O que falta em cada campo, pela regra que o servidor confere de novo. A chave é a da linha, com o nome do campo. */
export function faltaNasCameras(f: FormDasCameras, hoje: string): Record<string, string> {
  if (f.tem === null) return { tem: 'Diga se esta loja tem câmera.' };
  if (!f.tem) return {};
  const e: Record<string, string> = {};
  const curto = (t: string): boolean => t.trim().length === 1;
  for (const c of f.cameras) {
    if (!c.lugar) e[`${c.chave}-lugar`] = 'Escolha o lugar.';
    if (c.lugar === 'outro' && c.nome.trim().length < 2) e[`${c.chave}-nome`] = 'Escreva como a loja chama esse lugar.';
    else if (curto(c.nome)) e[`${c.chave}-nome`] = 'Escreva o nome inteiro.';
    if (curto(c.mostra)) e[`${c.chave}-mostra`] = 'Escreva o que ela pega.';
  }
  for (const q of f.quem) if (q.papel !== 'equipe' && curto(q.nome)) e[`${q.chave}-quem`] = 'Escreva o nome inteiro, ou deixe em branco.';
  for (const p of f.placas) if (p.postaEm && (p.postaEm > hoje || p.postaEm < DESDE_SEMPRE)) e[`placa-${p.lugar}`] = 'O dia vai até hoje.';
  if (f.guardaDias && (!/^\d{1,3}$/.test(f.guardaDias) || Number(f.guardaDias) < 1 || Number(f.guardaDias) > GUARDA_MAX)) e.guardaDias = `De 1 a ${GUARDA_MAX} dias.`;
  return e;
}

/** A loja inteira, como ficou. Sem câmera, vai vazia: o servidor não aceita lugar, placa nem quem vê numa loja que não tem. */
export function corpoDasCameras(f: FormDasCameras, lojaId: string, versao: number) {
  const tem = f.tem === true;
  const texto = (t: string): string | null => t.trim() || null;
  return {
    lojaId,
    versao,
    tem,
    cameras: tem ? f.cameras.map((c) => ({ ...(c.id ? { id: c.id } : {}), lugar: c.lugar as LugarDaCamera, nome: texto(c.nome), mostra: texto(c.mostra), pegaPorta: c.pegaPorta })) : [],
    quem: tem ? f.quem.map((q) => ({ ...(q.id ? { id: q.id } : {}), papel: q.papel, ...(q.papel === 'equipe' ? { colaboradorId: q.colaboradorId } : { nome: texto(q.nome) }) })) : [],
    placas: tem ? f.placas.filter((p) => p.postaEm).map((p) => ({ lugar: p.lugar, postaEm: p.postaEm })) : [],
    guardaDias: tem && f.guardaDias ? Number(f.guardaDias) : null,
    som: tem && f.som ? f.som === 'sim' : null,
    avisoDocumentoId: (tem && f.avisoId) || null,
  };
}
export const SEM_CAMERA: FormDasCameras = { tem: false, cameras: [], quem: [], placas: [], guardaDias: '', som: '', avisoId: '' };

/** O corpo de "Já virei", "Já tirei", "Já mudei", "Já desliguei" e "Já pus". Num formulário, porque a foto vai junto. */
export function corpoDoAcerto(a: Pick<Acerto, 'tipo' | 'alvo' | 'dias'>, lojaId: string, feitoEm: string): Record<string, string> {
  return { lojaId, tipo: a.tipo, ...(a.alvo ? { alvo: a.alvo } : {}), feitoEm, ...(a.dias ? { dias: String(a.dias) } : {}) };
}
