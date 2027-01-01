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
  /** Até quando o gravador guarda: o menor entre o que o Farol mediu e o que a loja respondeu. Nula: nenhum dos dois disse, e a frase não aparece. */
  ficaAte: string | null;
  /** Essa conta já passou: lá também não deve estar mais. */
  jaSaiu: boolean;
  /** "perto de 15 horas", medido, ou "30 dias", da loja: o que decidiu o "até". */
  guarda: string | null;
  medido: boolean;
  /** O gravador respondeu que não tem gravação nenhuma desta câmera. */
  semGravacao: boolean;
}
export const nomeDaCameraDoFarol = (nome: string | null, canal: number | null): string | null =>
  canal === null ? (nome ? `câmera ${nome}` : null) : `câmera ${canal}${nome ? ` (${nome})` : ''}`;

/** O que o gravador ainda tem de uma câmera, medido nele. */
export interface GravacaoDaCamera {
  /** Da gravação mais antiga até a hora da medida: é esta distância que vale, porque a data da mais antiga anda todo dia. Nula: não há nenhuma. */
  ms: number | null;
  medidaEm: number;
}
const [HORA, DIA] = [60 * MINUTO, 1440 * MINUTO];
/** O Farol mede uma vez por dia: a medida parada há mais que isto não diz o que há no gravador agora. */
const A_MEDIDA_VALE = 3 * DIA;
/** Nula: ninguém mediu, ou a medida velha demais. Não é "guarda tudo", nem "não guarda nada". */
export const gravacaoDeAgora = (g: GravacaoDaCamera | null | undefined, agora: number): GravacaoDaCamera | null => (g && Math.abs(agora - g.medidaEm) <= A_MEDIDA_VALE ? g : null);
export const quantoGuarda = (ms: number): string =>
  ms < HORA ? 'menos de 1 hora' : ms < 2 * DIA ? `perto de ${plural(Math.round(ms / HORA), 'hora', 'horas')}` : `perto de ${plural(Math.floor(ms / DIA), 'dia', 'dias')}`;

/**
 * Onde procurar o trecho inteiro. O adiantado do gravador já entra na conta: a hora dita é a que aparece NELE. Até quando fica lá: o que o Farol mediu e o
 * que a loja respondeu, o que acabar antes. Sem medida, só o que a loja respondeu.
 */
export function noGravador(
  em: number,
  o: { relogio: RelogioDaLoja; relogioS: number | null; camera: string | null; guardaDias: number | null; hoje: string; medida?: { gravacao: GravacaoDaCamera | null; agora: number } },
): NoGravador {
  const la = em + (o.relogioS ?? 0) * 1000;
  const onde = { camera: o.camera, quando: maiuscula(brs(o.relogio.dia(la - MINUTO), o.hoje)), das: o.relogio.hora(la - MINUTO), ate: o.relogio.hora(la + MINUTO) };
  const g = o.medida ? gravacaoDeAgora(o.medida.gravacao, o.medida.agora) : null;
  if (g && g.ms === null) return { ...onde, ficaAte: null, jaSaiu: false, guarda: null, medido: true, semGravacao: true };
  const daLoja = o.guardaDias === null ? null : somarDias(o.relogio.dia(em), o.guardaDias);
  if (g && g.ms !== null) {
    const sai = em + g.ms;
    // Com poucos dias guardados, a hora em que sai importa tanto quanto o dia.
    const ate = `${noDia(o.relogio.dia(sai), o.hoje)}${g.ms < A_MEDIDA_VALE ? `, às ${o.relogio.hora(sai)}` : ''}`;
    if (daLoja === null || o.relogio.dia(sai) <= daLoja) return { ...onde, ficaAte: ate, jaSaiu: (o.medida?.agora ?? 0) > sai, guarda: quantoGuarda(g.ms), medido: true, semGravacao: false };
  }
  return { ...onde, ficaAte: daLoja && noDia(daLoja, o.hoje), jaSaiu: daLoja !== null && o.hoje > daLoja, guarda: o.guardaDias === null ? null : plural(o.guardaDias, 'dia', 'dias'), medido: false, semGravacao: false };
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
/** Até onde vai a gravação. Nula: ninguém mediu, o Farol ainda não manda o campo, ou ele veio sem a forma combinada. */
export function gravacaoDoFarol(v: unknown): GravacaoDaCamera | null {
  const g = objeto(v);
  const medidaEm = instanteDoFarol(g?.medida_em);
  if (!g || medidaEm === null) return null;
  if (g.mais_antiga === null) return { ms: null, medidaEm };
  const maisAntiga = instanteDoFarol(g.mais_antiga);
  return maisAntiga === null || maisAntiga >= medidaEm ? null : { ms: medidaEm - maisAntiga, medidaEm };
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

export type FaltaDoRecorte = 'desligada' | 'ciencia' | 'aviso' | 'aviso_sozinha' | 'impacto' | 'placa' | 'sem_chave' | 'farol';
/** Na ordem em que se resolve. O Farol é o último: nada é pedido a ele antes de a casa estar em ordem (OL-8). */
export const O_QUE_FALTA_PARA_O_RECORTE: Record<FaltaDoRecorte, string> = {
  desligada: 'A conferência do caixa está desligada.',
  ciencia: 'Falta a equipe confirmar o aviso.',
  aviso: 'O aviso que a equipe confirmou não fala da câmera. Publique o aviso novo.',
  aviso_sozinha: 'O aviso que a equipe confirmou não diz que a imagem pode ser guardada sozinha. Publique o aviso novo.',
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
/**
 * O aviso diz que a imagem pode ser guardada sozinha, sem ninguém pedir? É mais do que "o presidente pode pedir", e a equipe tem de saber antes. Aqui não
 * há palavra por conta: o documento que não dá para ler daqui não vale, e uma frase que diga o contrário derruba as outras.
 */
export function avisoDizSozinha(texto: string | null): boolean {
  const frases = semAcento(texto ?? '').split(/[.!?;\n]+/).filter((f) => /\b(imagem|imagens|fotos?|recortes?|cameras?)\b/.test(f) && /\b(sozinh[ao]s?|automatic\w*)\b/.test(f));
  return frases.length > 0 && !frases.some((f) => /\b(nao|nunca|jamais|nenhum\w*)\b/.test(f));
}

/** A casa, como `LigarOCaixaService.situacao` a lê. */
export interface CasaDoRecorte {
  ligado: boolean;
  ciencia: { pronta: boolean; titulo: string | null };
  impacto: { pronto: boolean };
  recorte: { avisoFala: boolean; avisoDizSozinha: boolean; chave: boolean; lojas: readonly { id: string; nome: string; placa: boolean; farol: boolean }[] };
}
/**
 * O que falta antes de pedir nesta loja, na ordem em que se resolve. O Farol entra por último, e só é dito quando a casa está em ordem. `sozinho`: o aviso
 * tem de contar também disto, e isso vem antes da ciência: confirmar um texto que não serve seria trabalho perdido.
 */
export function oQueFaltaNaLoja(s: CasaDoRecorte, lojaId: string, sozinho = false): FaltaDoRecorte[] {
  const daLoja = s.recorte.lojas.find((l) => l.id === lojaId);
  const doAviso = (): FaltaDoRecorte | null => {
    if (sozinho && s.ciencia.titulo !== null && !(s.recorte.avisoFala && s.recorte.avisoDizSozinha)) return s.recorte.avisoFala ? 'aviso_sozinha' : 'aviso';
    if (!s.ciencia.pronta) return 'ciencia';
    return s.recorte.avisoFala ? null : 'aviso';
  };
  const aviso = doAviso();
  const casa: FaltaDoRecorte[] = [...(s.ligado ? [] : ['desligada' as const]), ...(aviso ? [aviso] : []), ...(s.impacto.pronto ? [] : ['impacto' as const]), ...(daLoja?.placa ? [] : ['placa' as const])];
  return casa.length ? casa : [...(s.recorte.chave ? [] : ['sem_chave' as const]), ...(daLoja?.farol ? [] : ['farol' as const])];
}

// ─── O que nasce sozinho (OL4) ──────────────────────────────────────────────

/** O teto: o que passar continua podendo ser pedido à mão. Os dois números estão escritos no ajuste. */
export const SOZINHOS_POR_TURNO = 3;
export const SOZINHOS_POR_DIA = 10;

/** O ajuste vale em cada loja em que está tudo pronto. `falta`: nenhuma está, e é isto que falta na que está mais perto. `fora`: as que ainda não entram. */
export function ondeValeSozinho(s: CasaDoRecorte): { falta: FaltaDoRecorte[]; fora: string[] } {
  const L = s.recorte.lojas.map((l) => ({ nome: l.nome, falta: oQueFaltaNaLoja(s, l.id, true) }));
  if (L.some((l) => !l.falta.length)) return { falta: [], fora: L.filter((l) => l.falta.length).map((l) => l.nome) };
  return { falta: [...L].sort((a, b) => a.falta.length - b.falta.length)[0]?.falta ?? oQueFaltaNaLoja(s, '', true), fora: [] };
}

export interface ParaNascer {
  linhaId: string;
  sessaoId: string;
  lojaId: string;
  em: number;
  centavos: number | null;
}
/** Quais pedir agora, dentro do teto: os de maior valor primeiro. `ja`: os que já nasceram sozinhos, também os que não deram certo. */
export function quaisSozinhos<T extends ParaNascer>(novos: readonly T[], ja: readonly { sessaoId: string; lojaId: string; deHoje: boolean }[]): T[] {
  const [noTurno, noDia] = [new Map<string, number>(), new Map<string, number>()];
  const conta = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  for (const r of ja) {
    conta(noTurno, r.sessaoId);
    if (r.deHoje) conta(noDia, r.lojaId);
  }
  const ordem = [...novos].sort((a, b) => (b.centavos ?? -1) - (a.centavos ?? -1) || a.em - b.em || (a.linhaId < b.linhaId ? -1 : 1));
  return ordem.filter((n) => {
    if ((noTurno.get(n.sessaoId) ?? 0) >= SOZINHOS_POR_TURNO || (noDia.get(n.lojaId) ?? 0) >= SOZINHOS_POR_DIA) return false;
    conta(noTurno, n.sessaoId);
    conta(noDia, n.lojaId);
    return true;
  });
}

/** O que passa sozinho: o computador da loja, que se desliga logo depois de o caixa fechar, volta no dia seguinte. O resto espera alguém resolver. */
const PASSA_SOZINHO: readonly string[] = ['ainda_gravando', 'programa_desligado', 'gravador_fora', 'falhou', 'farol_fora', 'limite'] satisfies MotivoDoRecorte[];
/** O que nasceu sozinho e não veio: tenta de novo de hora em hora, por um dia. */
export const tentaDeNovo = (r: { situacao: string; motivo: string | null; pedidoEm: number; sozinhoEm: number | null }, agora: number): boolean =>
  r.situacao === 'sem_recorte' && r.sozinhoEm !== null && PASSA_SOZINHO.includes(r.motivo ?? '') && agora - r.pedidoEm >= HORA && agora - r.sozinhoEm <= 24 * HORA;
