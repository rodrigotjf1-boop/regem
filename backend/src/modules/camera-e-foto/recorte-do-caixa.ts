import { createHash } from 'node:crypto';
import { somarDias } from '../../common/data';
import { tipoPelosBytes } from '../admissao/arquivo-da-admissao';
import type { RelogioDaLoja } from '../cozinha/cozinha-contas';
import { lugarIntimo } from '../dados-da-loja/cameras.regras';
import { medidasDoJpeg } from '../vencimentos/leitor/pdf-minimo';
import { brs, maiuscula, plural } from './contas-das-fotos';
import type { SituacaoDoCaso } from './contas-do-caixa';

// AS CONTAS DO RECORTE (fase OL3; protótipo `mockups/regem-camera-e-foto.html`, OL-1, OL-5 e OL-7). Funções puras, sem banco, sem rede e sem relógio.
//
//  • O PRAZO: 30 dias depois do turno (15 ou 60, no ajuste). O do caso aberto fica até fechar, e no máximo 90. Vencido, não se mostra: nem antes de
//    a rotina passar.
//  • O RELÓGIO: sem ninguém ter medido, "não sei se o relógio está certo". Nunca um desvio zero inventado.
//  • O QUE VEM DO FAROL é dado, e é conferido: o pedido é o meu, a hora é a pedida, a imagem é imagem, cabe no combinado e não mudou no caminho.

// ─── O prazo ────────────────────────────────────────────────────────────────

export const GUARDAS_DO_RECORTE = [15, 30, 60] as const;
export const GUARDA_DE_FABRICA = 30;
/** O que ainda falta explicar fica até fechar, e nunca além disto. */
export const DIAS_NO_MAXIMO = 90;
export const casoAberto = (s: SituacaoDoCaso): boolean => s !== 'explicado';
/** O dia em que o recorte sai: nele, já não está mais aqui. */
export const apagaEm = (dia: string, aberto: boolean, guarda: number): string => somarDias(dia, aberto ? DIAS_NO_MAXIMO : guarda);
export const venceu = (dia: string, aberto: boolean, guarda: number, hoje: string): boolean => hoje >= apagaEm(dia, aberto, guarda);

/** "10/08", e com o ano quando não é o de agora. */
export const noDia = (iso: string, hoje: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}${iso.slice(0, 4) === hoje.slice(0, 4) ? '' : `/${iso.slice(0, 4)}`}`;

// ─── O relógio do gravador ──────────────────────────────────────────────────

export interface RelogioDoGravador {
  situacao: 'certo' | 'errado' | 'nao_sei';
  /** Quantos minutos, sem dizer para que lado. Zero no certo e no que ninguém mediu. */
  minutos: number;
  adiantado: boolean;
  /** "Certo", "7 minutos adiantado", ou "Ninguém mediu ainda". */
  diz: string;
}
const MINUTO = 60_000;
const quantoTempo = (min: number): string => {
  if (min < 120) return plural(min, 'minuto', 'minutos');
  const [h, m] = [Math.floor(min / 60), min % 60];
  return m ? `${plural(h, 'hora', 'horas')} e ${plural(m, 'minuto', 'minutos')}` : plural(h, 'hora', 'horas');
};
/** Até um minuto de diferença é certo: a câmera e o caixa não batem no segundo. */
export function oRelogio(segundos: number | null): RelogioDoGravador {
  if (segundos === null) return { situacao: 'nao_sei', minutos: 0, adiantado: false, diz: 'Ninguém mediu ainda' };
  if (Math.abs(segundos) < 60) return { situacao: 'certo', minutos: 0, adiantado: false, diz: 'Certo' };
  const [minutos, adiantado] = [Math.round(Math.abs(segundos) / 60), segundos > 0];
  return { situacao: 'errado', minutos, adiantado, diz: `${quantoTempo(minutos)} ${adiantado ? 'adiantado' : 'atrasado'}` };
}

export interface NoGravador {
  /** "câmera 2 (Balcão)". Nula: ninguém disse qual câmera vê este caixa. */
  camera: string | null;
  /** "Sábado, 10/07". */
  quando: string;
  /** Do relógio do GRAVADOR, um minuto antes e um depois: é por ela que a pessoa procura lá. */
  das: string;
  ate: string;
  /** Até quando o gravador guarda, pelo que a loja respondeu. Nula: ela não respondeu, e a frase não aparece. */
  ficaAte: string | null;
  /** A conta da loja já passou: lá também não deve estar mais. */
  jaSaiu: boolean;
}
export const nomeDaCameraDoFarol = (nome: string | null, canal: number | null): string | null =>
  canal === null ? (nome ? `câmera ${nome}` : null) : `câmera ${canal}${nome ? ` (${nome})` : ''}`;

/** Onde procurar o trecho inteiro. O adiantado do gravador já entra na conta: a hora dita é a que aparece NELE. */
export function noGravador(em: number, o: { relogio: RelogioDaLoja; relogioS: number | null; camera: string | null; guardaDias: number | null; hoje: string }): NoGravador {
  const la = em + (o.relogioS ?? 0) * 1000;
  const fica = o.guardaDias === null ? null : somarDias(o.relogio.dia(em), o.guardaDias);
  return {
    camera: o.camera, quando: maiuscula(brs(o.relogio.dia(la - MINUTO), o.hoje)), das: o.relogio.hora(la - MINUTO), ate: o.relogio.hora(la + MINUTO), ficaAte: fica && noDia(fica, o.hoje),
    jaSaiu: fica !== null && o.hoje > fica,
  };
}

// ─── Por que o recorte não veio ─────────────────────────────────────────────

/** Os do contrato (`recorte-do-caixa.farol.json`) e os deste lado. `deNovo`: pedir outra vez pode dar certo. */
export const MOTIVOS_DO_RECORTE = {
  falta_a_area: { frase: 'Falta marcar a área deste caixa numa câmera, no Farol.', deNovo: true },
  area_larga: { frase: 'A área marcada para este caixa pega quase a imagem toda. No Farol, marque só o balcão.', deNovo: true },
  sem_camera: { frase: 'A loja não tem câmera ligada no Farol.', deNovo: true },
  sem_imagem_na_hora: { frase: 'A câmera não gravou nessa hora.', deNovo: false },
  hora_apagada: { frase: 'O gravador da loja já apagou essa hora.', deNovo: false },
  ainda_gravando: { frase: 'O gravador ainda está fechando esse trecho. Peça de novo em alguns minutos.', deNovo: true },
  programa_desligado: { frase: 'O programa do Farol na loja está desligado.', deNovo: true },
  programa_antigo: { frase: 'O programa do Farol na loja precisa ser atualizado para mandar o recorte.', deNovo: true },
  sem_como_apagar_rosto: { frase: 'O computador da loja não consegue apagar os rostos. Sem isso, a imagem não sai de lá.', deNovo: true },
  gravador_fora: { frase: 'O gravador da loja não respondeu.', deNovo: true },
  falhou: { frase: 'O programa da loja não conseguiu tirar o recorte.', deNovo: true },
  farol_fora: { frase: 'O Farol não respondeu agora.', deNovo: true },
  farol_velho: { frase: 'O Farol desta loja ainda não manda o recorte.', deNovo: true },
  farol_recusou: { frase: 'O Farol não aceitou o pedido. Quem resolve é a DMS.', deNovo: true },
  loja_fora_do_farol: { frase: 'Esta loja não está ligada no Farol.', deNovo: true },
  limite: { frase: 'Foram muitos pedidos em pouco tempo. Peça de novo em alguns minutos.', deNovo: true },
  resposta_torta: { frase: 'O Farol respondeu de um jeito que não entendi. Não guardei nada.', deNovo: true },
  imagem_recusada: { frase: 'A imagem chegou com defeito, e não guardei.', deNovo: true },
  camera_nao_pode: { frase: 'A câmera que respondeu fica num lugar em que câmera não pode. Não guardei a imagem.', deNovo: true },
} as const satisfies Record<string, { frase: string; deNovo: boolean }>;
export type MotivoDoRecorte = keyof typeof MOTIVOS_DO_RECORTE;
export const ehMotivo = (m: unknown): m is MotivoDoRecorte => typeof m === 'string' && Object.prototype.hasOwnProperty.call(MOTIVOS_DO_RECORTE, m);
/** O motivo que só existe deste lado: o Farol novo pode mandar um que este Regem não conhece, e ele vira "não conseguiu". */
const doFarol = (m: unknown): MotivoDoRecorte => (ehMotivo(m) ? m : 'falhou');

// ─── O que o Farol respondeu ────────────────────────────────────────────────

export const LADO_MAIOR = 960;
export const BYTES_DA_IMAGEM = 1_500_000;
/** O corpo inteiro da resposta: a imagem em texto, e folga para o resto. Passou disto, para de ler. */
export const BYTES_DO_CORPO = 2_200_000;
/** A hora da imagem pode não ser a pedida no segundo. Mais do que isto, é outra hora. */
const LONGE_DEMAIS = 2 * MINUTO;
const TIPOS = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type TipoDaImagem = (typeof TIPOS)[number];
const UM_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ImagemDoRecorte {
  bytes: Buffer;
  tipo: TipoDaImagem;
  largura: number;
  altura: number;
  marca: string;
}
interface Comum {
  farolId: string | null;
  camera: string | null;
  canal: number | null;
  relogioS: number | null;
  relogioEm: number | null;
}
export type RecorteLido =
  | (Comum & { situacao: 'pedido'; farolId: string })
  | (Comum & { situacao: 'sem_recorte'; motivo: MotivoDoRecorte })
  | (Comum & { situacao: 'pronto'; farolId: string; instante: number; imagem: ImagemDoRecorte });

const objeto = (v: unknown): Record<string, unknown> | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
export const textoDoFarol = (v: unknown, maximo: number): string | null => (typeof v === 'string' ? v.replace(/[\s\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim().slice(0, maximo) || null : null);
export const instanteDoFarol = (v: unknown): number | null => {
  const ms = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) ? Date.parse(v) : NaN;
  return Number.isFinite(ms) ? ms : null;
};
const inteiro = (v: unknown, menor: number, maior: number): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= menor && v <= maior ? v : null);
/** O desvio medido, em segundos inteiros. Mais de um dia não é relógio adiantado: é medida errada. */
export function relogioDoFarol(v: unknown): { relogioS: number | null; relogioEm: number | null } {
  const r = objeto(v);
  const s = r && typeof r.adiantado_s === 'number' && Number.isFinite(r.adiantado_s) && Math.abs(r.adiantado_s) <= 86_400 ? Math.round(r.adiantado_s) : null;
  return { relogioS: s, relogioEm: s === null ? null : instanteDoFarol(r?.medido_em) };
}
export const canalDoFarol = (v: unknown): number | null => inteiro(v, 1, 999);

/** A imagem conferida antes de ocupar lugar: o tamanho pelo texto, o tipo pelos bytes, as medidas pelo arquivo e a marca pela conta. Nula: não serve. */
export function aImagem(v: unknown): ImagemDoRecorte | null {
  const i = objeto(v);
  if (!i || typeof i.base64 !== 'string' || i.base64.length > Math.ceil(BYTES_DA_IMAGEM / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(i.base64)) return null;
  const tipo = TIPOS.find((t) => t === i.tipo);
  const [largura, altura] = [inteiro(i.largura, 1, LADO_MAIOR), inteiro(i.altura, 1, LADO_MAIOR)];
  if (!tipo || largura === null || altura === null) return null;
  const bytes = Buffer.from(i.base64, 'base64');
  if (!bytes.length || bytes.length > BYTES_DA_IMAGEM || tipoPelosBytes(bytes) !== tipo) return null;
  const medidas = tipo === 'image/jpeg' ? medidasDoJpeg(bytes) : null;
  if (medidas && (medidas.largura !== largura || medidas.altura !== altura)) return null;
  const marca = createHash('sha256').update(bytes).digest('hex');
  return marca === i.marca ? { bytes, tipo, largura, altura, marca } : null;
}

/** O recorte que veio, conferido contra o que foi pedido. `torta`: não é resposta deste pedido, e nada dela vale. */
export function oRecorteQueVeio(corpo: unknown, pedido: { caixa: string; hora: number }): RecorteLido | { torta: string } {
  const r = objeto(objeto(corpo)?.recorte);
  if (!r) return { torta: 'sem o recorte' };
  const farolId = typeof r.id === 'string' && UM_UUID.test(r.id) ? r.id.toLowerCase() : null;
  if (r.id !== null && farolId === null) return { torta: 'id' };
  if (r.caixa !== pedido.caixa) return { torta: 'caixa' };
  if (instanteDoFarol(r.hora) !== pedido.hora) return { torta: 'hora' };
  const comum: Comum = { farolId, camera: textoDoFarol(r.camera, 120), canal: canalDoFarol(r.canal), ...relogioDoFarol(r.relogio) };
  const semImagem = (motivo: MotivoDoRecorte): RecorteLido => ({ ...comum, situacao: 'sem_recorte', motivo });
  if (r.situacao === 'sem_recorte') return semImagem(doFarol(r.motivo));
  if (farolId === null) return { torta: 'id' };
  // O Farol já não deixa; aqui é a segunda conferência, pelo nome que ela tem.
  if (lugarIntimo(comum.camera)) return semImagem('camera_nao_pode');
  if (r.situacao === 'pedido') return { ...comum, farolId, situacao: 'pedido' };
  if (r.situacao !== 'pronto') return { torta: 'situacao' };
  const instante = instanteDoFarol(r.instante);
  if (instante === null || Math.abs(instante - pedido.hora) > LONGE_DEMAIS) return { torta: 'instante' };
  const imagem = aImagem(r.imagem);
  return imagem ? { ...comum, farolId, situacao: 'pronto', instante, imagem } : semImagem('imagem_recusada');
}

// ─── O que falta antes de pedir ─────────────────────────────────────────────

export type FaltaDoRecorte = 'desligada' | 'ciencia' | 'aviso' | 'impacto' | 'placa' | 'sem_chave' | 'farol';
/** Na ordem em que se resolve. O Farol é o último: nada é pedido a ele antes de a casa estar em ordem (OL-8). */
export const O_QUE_FALTA_PARA_O_RECORTE: Record<FaltaDoRecorte, string> = {
  desligada: 'A conferência do caixa está desligada.',
  ciencia: 'Falta a equipe confirmar o aviso.',
  aviso: 'O aviso que a equipe confirmou não fala da câmera. Publique o aviso novo.',
  impacto: 'Falta guardar o relatório de impacto.',
  placa: 'Falta a placa de aviso na área do caixa.',
  sem_chave: 'Falta uma configuração da DMS para guardar a imagem com segurança.',
  farol: 'Falta ligar esta loja no Farol.',
};
const semAcento = (t: string): string => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/**
 * O aviso à equipe conta da câmera? O que diz "não usa imagem de câmera" não vale, e o que nem fala dela também não. O documento que não é texto (um
 * arquivo que a loja subiu) não dá para ler daqui: vale a palavra do presidente, que o escolheu.
 */
export function avisoFalaDaCamera(texto: string | null): boolean {
  const t = semAcento(texto ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return true;
  return !/\b(nao|nunca|sem)\s+(se\s+)?(usa\w*|usar|olha\w*|ve|ver|pega\w*|tem|guarda\w*)?\s*(a\s+|as\s+|nenhuma\s+)?(imagem|imagens|foto|fotos|recorte)?\s*(d[ae]s?\s+)?cameras?\b/.test(t) && /\b(cameras?|recortes?|filma\w*)\b/.test(t);
}
