import type { RelogioDaLoja } from '../cozinha/cozinha-contas';
import { LUGARES_DA_PLACA, lugarIntimo, NOME_DO_LUGAR, placasDaLoja, type AsCameras, type LugarDaPlaca } from '../dados-da-loja/cameras.regras';
import { brs } from './contas-das-fotos';
import {
  canalDoFarol, gravacaoDeAgora, gravacaoDoFarol, instanteDoFarol, nomeDaCameraDoFarol, oRelogio, quantoGuarda, relogioDoFarol, textoDoFarol, type GravacaoDaCamera, type RelogioDoGravador,
} from './recorte-do-caixa';

// AS CÂMERAS (fase OL3; protótipo `mockups/regem-camera-e-foto.html`, aba "As câmeras"): o que o Farol disse de cada uma, sem imagem nenhuma. Funções
// puras: a tela e a frente que fala com o Mister leem daqui. O que o Farol manda é dado, e só entra o que tem a forma combinada.
//
//  • SEM IMAGEM vem antes de SEM GRAVAR, que vem antes do relógio, e o relógio antes da placa: é a ordem do que se perde.
//  • O FAROL CONTA POR HORA CHEIA: a parada é "por volta das 01:00", nunca um minuto que ele não sabe.
//  • E SÓ OLHA SETE DIAS PARA TRÁS: o começo de uma parada mais antiga quem guarda é o Regem (`comOComecoDaParada`), senão ela viraria outra a cada hora.
//  • CÂMERA EM BANHEIRO, VESTIÁRIO, PROVADOR OU DORMITÓRIO não entra, nem na lista.

export interface CameraDoFarol {
  id: string;
  nome: string | null;
  canal: number | null;
  setor: string | null;
  /** Os caixas que têm a área marcada nesta câmera. */
  caixas: string[];
  /** As regras que o Farol confere nela, pelo nome que a loja deu. */
  confere: string[];
  imagem: 'com' | 'sem' | 'nao_sei';
  vistaEm: number | null;
  semImagemDesde: number | null;
  /**
   * Quando começou a parada que ainda não se viu acabar: é o que a distingue de outra. Fica também na câmera que o Farol deixou de ver (`nao_sei`).
   * Ausente nas leituras guardadas antes de 01/01/2027.
   */
  paradaEm?: number | null;
  /** Quando ela parou, cada vez, a mais nova primeiro. */
  quedas: number[];
  relogioS: number | null;
  relogioEm: number | null;
  /** O que o gravador ainda tem dela. Nula ou ausente (o Farol de antes, a leitura guardada antes de 01/01/2027): ninguém mediu. */
  gravacao?: GravacaoDaCamera | null;
  /** A primeira medida em que o gravador não tinha gravação nenhuma dela, enquanto nenhuma outra achou alguma: é o que separa um episódio do outro. */
  semGravarEm?: number | null;
}
export interface LeituraDoFarol {
  programa: { ligado: boolean; vistoEm: number | null; mandaRecorte: boolean };
  cameras: CameraDoFarol[];
}

const MAXIMO_DE_CAMERAS = 300;
const objeto = (v: unknown): Record<string, unknown> | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const textos = (v: unknown, maximo: number): string[] => (Array.isArray(v) ? [...new Set(v.map((x) => textoDoFarol(x, 120)).filter((x): x is string => x !== null))].slice(0, maximo) : []);
const instantes = (v: unknown): number[] => (Array.isArray(v) ? v.map(instanteDoFarol).filter((x): x is number => x !== null).sort((a, b) => b - a).slice(0, 60) : []);

/** Nula: não é a resposta combinada, e a leitura de antes continua valendo. */
export function asCamerasQueVieram(corpo: unknown): LeituraDoFarol | null {
  const [c, p] = [objeto(corpo), objeto(objeto(corpo)?.programa)];
  if (!c || !p || typeof p.ligado !== 'boolean' || !Array.isArray(c.cameras)) return null;
  const cameras = c.cameras.slice(0, MAXIMO_DE_CAMERAS).flatMap((x): CameraDoFarol[] => {
    const k = objeto(x);
    const id = textoDoFarol(k?.id, 80);
    if (!k || !id) return [];
    const [nome, setor] = [textoDoFarol(k.nome, 120), textoDoFarol(k.setor, 120)];
    if (lugarIntimo(nome) || lugarIntimo(setor)) return [];
    return [{
      id, nome, canal: canalDoFarol(k.canal), setor, caixas: textos(k.caixas, 20), confere: textos(k.confere, 30), imagem: k.imagem === 'com' || k.imagem === 'sem' ? k.imagem : 'nao_sei',
      vistaEm: instanteDoFarol(k.vista_em), semImagemDesde: k.imagem === 'sem' ? instanteDoFarol(k.sem_imagem_desde) : null, quedas: instantes(k.quedas), ...relogioDoFarol(k.relogio),
      gravacao: gravacaoDoFarol(k.gravacao),
    }];
  });
  return { programa: { ligado: p.ligado, vistoEm: instanteDoFarol(p.visto_em), mandaRecorte: p.manda_recorte === true }, cameras };
}

export const comecoDaParada = (c: CameraDoFarol): number | null => c.paradaEm ?? (c.imagem === 'sem' ? (c.semImagemDesde ?? c.quedas[0] ?? c.vistaEm) : null);
/**
 * A leitura nova, com o começo verdadeiro de cada parada. Nos sete dias que o Farol olha, o "desde" de uma parada mais antiga anda junto com o relógio:
 * se na leitura de antes ela já estava parada e ninguém a viu voltar, o começo é o de antes. A que voltou e parou de novo é outra parada.
 */
export function comOComecoDaParada(antes: readonly CameraDoFarol[], agora: readonly CameraDoFarol[]): CameraDoFarol[] {
  const eram = new Map(antes.map((c) => [c.id, c]));
  return agora.map((c) => {
    if (c.imagem === 'com') return { ...c, paradaEm: null };
    const era = eram.get(c.id);
    const foi = era ? comecoDaParada(era) : null;
    if (c.imagem === 'nao_sei') return { ...c, paradaEm: foi };
    const [diz, vistaAntes] = [comecoDaParada({ ...c, paradaEm: null }), era?.vistaEm ?? null];
    const aMesma = foi !== null && diz !== null && foi <= diz && (vistaAntes === null || diz <= vistaAntes);
    if (!aMesma) return { ...c, paradaEm: diz };
    return { ...c, paradaEm: foi, semImagemDesde: c.semImagemDesde === null ? null : foi, quedas: c.quedas.map((q) => (q === diz ? foi : q)) };
  });
}

/** O gravador disse que não tem gravação nenhuma dela. Da que está sem imagem não se diz: uma coisa explica a outra. */
export const naoGrava = (c: Pick<CameraDoFarol, 'imagem' | 'gravacao'>, agora: number): boolean => c.imagem !== 'sem' && gravacaoDeAgora(c.gravacao, agora)?.ms === null;
/** A leitura nova, com o começo de cada episódio sem gravação. Sem medida não se sabe se ela voltou a gravar: o de antes fica. */
export function comOComecoSemGravar(antes: readonly CameraDoFarol[], agora: readonly CameraDoFarol[]): CameraDoFarol[] {
  const eram = new Map(antes.map((c) => [c.id, c.semGravarEm ?? null]));
  return agora.map((c) => {
    const era = eram.get(c.id) ?? null;
    return { ...c, semGravarEm: !c.gravacao ? era : c.gravacao.ms === null ? (era ?? c.gravacao.medidaEm) : null };
  });
}

const igual = (t: string | null): string => (t ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** A câmera que vê este caixa, pelo nome que a loja marcou no Farol. */
export const cameraDoCaixa = (cameras: readonly CameraDoFarol[], caixa: string): CameraDoFarol | null => cameras.find((c) => c.caixas.some((x) => igual(x) === igual(caixa))) ?? null;

/** O lugar da loja em que a câmera está, pelo que se sabe dela. Nulo: o nome não diz, e não se inventa. */
export function lugarDaCamera(c: Pick<CameraDoFarol, 'nome' | 'setor' | 'caixas'>): LugarDaPlaca | null {
  if (c.caixas.length) return 'caixa';
  const nomes = [igual(c.nome), igual(c.setor)];
  for (const n of nomes) {
    const lugar = LUGARES_DA_PLACA.find((l) => n && ` ${n} `.includes(` ${igual(NOME_DO_LUGAR[l])} `));
    if (lugar) return lugar;
  }
  return null;
}
/**
 * A placa nesta área: a que falta, e a que está lá. A câmera do caixa precisa sempre, porque é dela que sai a imagem. Nas outras, vale o que Dados e
 * câmeras já espera da loja; sem a loja ter respondido lá, não se diz que falta.
 */
export function placaDaCamera(c: Pick<CameraDoFarol, 'nome' | 'setor' | 'caixas'>, daLoja: Pick<AsCameras, 'tem' | 'cameras' | 'placas'>): 'posta' | 'falta' | 'nao_pede' {
  const lugar = lugarDaCamera(c);
  if (lugar === null) return 'nao_pede';
  if (daLoja.placas.some((p) => p.lugar === lugar && p.postaEm)) return 'posta';
  if (lugar === 'caixa' && c.caixas.length) return 'falta';
  return daLoja.tem === true && placasDaLoja(daLoja).some((p) => p.lugar === lugar) ? 'falta' : 'nao_pede';
}

export type SituacaoDaCamera = 'parada' | 'nao_grava' | 'relogio' | 'placa' | 'nao_sei' | 'ok';
export const ORDEM_DAS_CAMERAS: Record<SituacaoDaCamera, number> = { parada: 0, nao_grava: 1, relogio: 2, placa: 3, nao_sei: 4, ok: 5 };
export function situacaoDaCamera(c: Pick<CameraDoFarol, 'imagem' | 'relogioS' | 'gravacao'>, placa: ReturnType<typeof placaDaCamera>, agora: number): SituacaoDaCamera {
  if (c.imagem === 'sem') return 'parada';
  if (naoGrava(c, agora)) return 'nao_grava';
  if (oRelogio(c.relogioS).situacao === 'errado') return 'relogio';
  if (placa === 'falta') return 'placa';
  return c.imagem === 'nao_sei' ? 'nao_sei' : 'ok';
}

const [HORA, DIA] = [3_600_000, 86_400_000];
export const DIAS_DAS_QUEDAS = 7;
const VEZES_PARA_DIZER = 3;
export const quedasDaSemana = (quedas: readonly number[], agora: number): number[] => quedas.filter((q) => q <= agora && agora - q < DIAS_DAS_QUEDAS * DIA);
/** Três vezes ou mais em sete dias, todas com até uma hora de diferença no relógio: alguma coisa liga nessa hora. A meia-noite não separa 23h de 0h. */
export function sempreNaMesmaHora(quedas: readonly number[], horaDe: (ms: number) => number): boolean {
  if (quedas.length < VEZES_PARA_DIZER) return false;
  const horas = quedas.map(horaDe);
  return horas.some((h) => horas.every((x) => (x - h + 24) % 24 <= 1));
}

/** "sábado, 10/07, por volta das 01:00". */
export const porVolta = (ms: number, relogio: RelogioDaLoja, hoje: string): string => `${brs(relogio.dia(ms), hoje)}, por volta das ${relogio.hora(ms - (ms % HORA))}`;

export interface CameraNaTela {
  id: string;
  /** "Balcão", ou "Câmera 2" quando ela não tem nome. */
  nome: string;
  canal: number | null;
  situacao: SituacaoDaCamera;
  confere: string[];
  relogio: RelogioDoGravador;
  relogioEm: string | null;
  /** Só na que está sem imagem. Cada frase já vem pronta. */
  parada: { desde: string | null; vezes: number } | null;
  /** As paradas dos últimos sete dias, a mais nova primeiro. */
  quedas: string[];
  mesmaHora: boolean;
  /** "hoje, às 12:00", da última imagem que o Farol viu. */
  vista: string | null;
  /**
   * O que o gravador guarda dela, medido nele: "perto de 15 horas". `guarda` nulo: ele não tem gravação nenhuma dela. `menos`: é menos do que a loja
   * marcou. Nula: ninguém mediu, e vale o que a loja respondeu.
   */
  gravacao: { guarda: string | null; em: string; menos: boolean } | null;
  placa: 'posta' | 'falta' | 'nao_pede';
  /** Só para o presidente: os caixas com a área marcada. Para os outros, nem o campo. */
  caixas?: string[];
}
export const aCameraNaTela = (
  c: CameraDoFarol,
  o: { daLoja: Pick<AsCameras, 'tem' | 'cameras' | 'placas'> & { guardaDias?: number | null }; relogio: RelogioDaLoja; hoje: string; agora: number; presidente: boolean },
): CameraNaTela => {
  const placa = placaDaCamera(c, o.daLoja);
  const medida = gravacaoDeAgora(c.gravacao, o.agora);
  const marcou = o.daLoja.tem === true ? (o.daLoja.guardaDias ?? null) : null;
  const semana = quedasDaSemana(c.quedas, o.agora);
  const quando = (ms: number): string => `${o.relogio.dia(ms) === o.hoje ? 'hoje' : brs(o.relogio.dia(ms), o.hoje)}, às ${o.relogio.hora(ms)}`;
  return {
    id: c.id, nome: c.nome ?? (c.canal === null ? 'Câmera sem nome' : `Câmera ${c.canal}`), canal: c.canal, situacao: situacaoDaCamera(c, placa, o.agora), confere: c.confere, relogio: oRelogio(c.relogioS),
    relogioEm: c.relogioEm === null ? null : quando(c.relogioEm), parada: c.imagem === 'sem' ? { desde: c.semImagemDesde === null ? null : porVolta(c.semImagemDesde, o.relogio, o.hoje), vezes: Math.max(1, semana.length) } : null,
    quedas: semana.map((q) => porVolta(q, o.relogio, o.hoje)), mesmaHora: sempreNaMesmaHora(semana, (q) => Number(o.relogio.hora(q).slice(0, 2))), vista: c.vistaEm === null ? null : quando(c.vistaEm), placa,
    // Um dia a menos ainda é o que a loja marcou: a medida é de uma vez por dia.
    gravacao: medida && { guarda: medida.ms === null ? null : quantoGuarda(medida.ms), em: quando(medida.medidaEm), menos: marcou !== null && medida.ms !== null && medida.ms < (marcou - 1) * DIA },
    ...(o.presidente ? { caixas: c.caixas } : {}),
  };
};

/**
 * O pedido de manutenção da câmera parada, ou da que o gravador não grava, pronto para a tela mandar à peça da manutenção. O id sai do episódio: dois
 * toques, um pedido.
 */
export const pedidoDaCamera = (c: CameraDoFarol, na: CameraNaTela): { titulo: string; descricao: string; equipamentoRef: string; prioridade: 'alta' } => ({
  titulo: `Câmera sem ${na.parada ? 'imagem' : 'gravar'}: ${na.nome}`,
  descricao: na.parada
    ? [na.parada.desde ? `Sem imagem desde ${na.parada.desde}.` : 'Sem imagem.', ...(na.parada.vezes > 1 ? [`Parou ${na.parada.vezes} vezes em ${DIAS_DAS_QUEDAS} dias.`] : [])].join(' ')
    : `Com imagem, e o gravador não tem nenhuma gravação dela${na.gravacao ? `. Medido ${na.gravacao.em}` : ''}.`,
  equipamentoRef: (nomeDaCameraDoFarol(c.nome, c.canal) ?? 'câmera').replace(/^c/, 'C'),
  prioridade: 'alta',
});
