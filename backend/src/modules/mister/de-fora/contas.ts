import { dataNoFusoDaLoja, FUSO_OPERACAO } from '../../../common/data';
import { aberturaDeAgora, especiaisDoTipo, type DiaEspecialDoHorario } from '../../../common/horario-da-data';
import { resumoDoPlano, textoDeTerceiro, type FatoDaProposta, type Proposta } from '../../../dms/integracao-dms';
import { doTipo, ehEfeitoDeFora, type EfeitoDeFora, type FatoDoTipo, type TipoDeFora } from './catalogo';

// AS CONTAS DAS SUGESTÕES DE FORA — puras: o que se guarda do que chegou, quando a mesma situação volta a abrir, e as datas em linguagem de gente.
//
//  • Só os fatos do catálogo entram. O nome que veio de fora passa por `nomeDeFora`: curto, numa linha, sem link, sem telefone e sem marca de formatação.
//    Ele aparece entre aspas, como nome, e nunca como frase.
//  • `marca`: a impressão do que a pessoa vê. Não leva a hora da leitura nem o número do envio: a repetição não muda o que foi mostrado.

const MIN = 60_000;
/** O relógio do outro sistema pode estar um pouco à frente do nosso. */
export const MARGEM_DO_RELOGIO_MS = 10 * MIN;
/** Sem nova leitura nesse tempo, a situação não vale mais: o sistema pode ter parado de olhar. */
export const VALE_NO_MAXIMO_MS = 7 * 24 * 60 * MIN;

export type Conteudo = {
  fatos: Record<string, string | number>;
  opcoes: { id: string; efeito: EfeitoDeFora | null }[];
};
export type Lido = { ok: true; conteudo: Conteudo; lidoEm: string; venceEm: string; marca: string } | { ok: false; frase: string };

const LINK = /(?:https?:\/\/|www\.)\S+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|br|co|io|app|me|ly|link|site|shop|online|xyz|info)(?:\/\S*)?\b/giu;
/** Oito algarismos ou mais, mesmo com espaço, ponto ou traço no meio: telefone, conta ou código, nunca nome. */
const NUMERO_COMPRIDO = /[+(]{0,2}\d(?:[\s().-]{0,2}\d){7,}/gu;

/** O nome que veio de outro sistema, pronto para aparecer entre aspas. Vazio: não sobrou nome nenhum. */
export function nomeDeFora(original: unknown, letras: number): string {
  if (typeof original !== 'string') return '';
  const t = textoDeTerceiro(original, letras * 8).texto
    .replace(LINK, ' ')
    .replace(NUMERO_COMPRIDO, ' ')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/[*_~`]/gu, '')
    .replace(/["“”«»<>{}[\]|\\]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return [...t].slice(0, letras).join('').trim();
}

const DIA = /^\d{4}-\d{2}-\d{2}$/;
/** Um dia que existe, ou um instante em UTC. */
function instante(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  if (DIA.test(v)) return new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v ? v : null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?Z$/.test(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v.slice(0, 10) ? null : d.toISOString();
}
/** O dia inteiro conta pelo começo dele no fuso da operação. */
export const emMs = (v: string): number => Date.parse(DIA.test(v) ? `${v}T03:00:00Z` : v);

const COMO_VAI: Record<FatoDoTipo['forma'], string> = {
  nome: 'um nome curto, sem link nem telefone', codigo: 'o código, com até 64 letras', instante: 'um dia que existe (2027-03-05) ou um instante em UTC',
  inteiro: 'um número inteiro, sem sinal', motivo: 'uma palavra do catálogo',
};

function umFato(f: FatoDoTipo, v: unknown): string | number | null {
  if (f.forma === 'nome') return nomeDeFora(v, f.letras) || null;
  if (f.forma === 'codigo') {
    const t = typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : typeof v === 'string' ? v.trim() : '';
    return /^[\p{L}\p{N} ._:/-]{1,64}$/u.test(t) ? t : null;
  }
  if (f.forma === 'instante') return instante(v);
  if (f.forma === 'inteiro') return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= f.ate ? v : null;
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(f.frases, v) ? v : null;
}

/** O que se guarda da proposta já conferida pelo pacote comum: os fatos do catálogo, as opções e as horas. */
export function lerProposta(tipo: TipoDeFora, p: Proposta, loja: string | null, agora: Date): Lido {
  const def = doTipo(tipo);
  const nao = (frase: string): Lido => ({ ok: false, frase });
  const fatos: Conteudo['fatos'] = {};
  const lidos: number[] = [];
  for (const [nome, forma] of Object.entries(def.fatos)) {
    const vieram: FatoDaProposta[] = p.fatos.filter((f) => f.fato === nome);
    if (vieram.length > 1) return nao(`O fato "${nome}" veio mais de uma vez.`);
    if (!vieram.length || vieram[0].valor === null) {
      if (forma.precisa) return nao(`Falta o fato "${nome}".`);
      continue;
    }
    const v = umFato(forma, vieram[0].valor);
    if (v === null) {
      // A palavra que o catálogo não tem fica de fora; o resto da sugestão vale.
      if (forma.forma === 'motivo') continue;
      return nao(`O fato "${nome}" não serve: mande ${COMO_VAI[forma.forma]}.`);
    }
    if (nome === 'desde' && emMs(String(v)) > agora.getTime() + MARGEM_DO_RELOGIO_MS) return nao('O fato "desde" está no futuro.');
    fatos[nome] = v;
    const em = instante(vieram[0].lido_em);
    if (!em) return nao(`A hora da leitura do fato "${nome}" não serve.`);
    lidos.push(emMs(em));
  }
  const lidoEm = Math.max(...lidos);
  if (lidoEm > agora.getTime() + MARGEM_DO_RELOGIO_MS) return nao('A hora da leitura está no futuro: confira o relógio do servidor.');
  const conteudo: Conteudo = { fatos, opcoes: p.opcoes.map((o) => ({ id: o.id, efeito: ehEfeitoDeFora(o.efeito) ? o.efeito : null })) };
  return {
    ok: true,
    conteudo,
    lidoEm: new Date(Math.min(lidoEm, agora.getTime())).toISOString(),
    venceEm: new Date(Math.min(Date.parse(p.vence_em), agora.getTime() + VALE_NO_MAXIMO_MS)).toISOString(),
    marca: resumoDoPlano({ tipo, loja, fatos: Object.keys(fatos).sort().map((f) => ({ fato: f, valor: fatos[f] })), opcoes: conteudo.opcoes }),
  };
}

/** O que a sugestão deixa fazer. Nulo: só contar. */
export const efeitoDe = (c: Conteudo): EfeitoDeFora | null => c.opcoes.find((o) => o.efeito)?.efeito ?? null;

// ─── A mesma situação de novo ────────────────────────────────────────────────

export type Situacao = 'aberta' | 'feita' | 'recusada' | 'encerrada' | 'vencida' | 'nao_deu';
export type Guardada = { situacao: Situacao; motivo: string | null; marca: string; conteudo: Conteudo; lidoEm: string; venceEm: string; fechadaEm: string | null };
/** Depois de religar, a leitura que já estava a caminho ainda diz "fora do ar". */
export const FOLGA_DEPOIS_DE_FEITA_MS = 15 * MIN;
/** O iFood não aceitou: a pessoa fica sabendo disso antes de ouvir de novo que o item está fora do ar. */
export const FOLGA_DEPOIS_DE_NAO_DEU_MS = 60 * MIN;

/**
 * O que fazer com a que chegou, diante da que já está guardada com a mesma chave:
 *  • `igual`: nada muda para a pessoa, só a hora da leitura e o prazo;
 *  • `atrasada`: foi lida antes da que está guardada, e não volta a situação para trás;
 *  • `atualiza`: a aberta ganha o conteúdo novo, e não avisa de novo;
 *  • `reabre`: a que fechou voltou a acontecer;
 *  • `fica_fechada`: a pessoa já decidiu esta mesma vez.
 */
export function oQueFazerCom(g: Guardada, nova: { marca: string; conteudo: Conteudo; lidoEm: string }, agora: Date): 'igual' | 'atrasada' | 'atualiza' | 'reabre' | 'fica_fechada' {
  const lida = Date.parse(nova.lidoEm);
  if (lida < Date.parse(g.lidoEm)) return 'atrasada';
  if (g.situacao === 'aberta' && Date.parse(g.venceEm) > agora.getTime()) return nova.marca === g.marca ? 'igual' : 'atualiza';
  if (g.situacao === 'aberta' || g.situacao === 'vencida') return 'reabre';
  const fechou = Date.parse(g.fechadaEm!);
  const outraVez = (nova.conteudo.fatos.desde ?? null) !== (g.conteudo.fatos.desde ?? null);
  if (g.situacao === 'recusada') return outraVez ? 'reabre' : 'fica_fechada';
  if (g.situacao === 'feita') return outraVez || lida > fechou + FOLGA_DEPOIS_DE_FEITA_MS ? 'reabre' : 'fica_fechada';
  if (g.situacao === 'nao_deu') return outraVez || lida > fechou + FOLGA_DEPOIS_DE_NAO_DEU_MS ? 'reabre' : 'fica_fechada';
  return lida > fechou ? 'reabre' : 'fica_fechada';
}

/** Até quando a aberta vale: uma conta só, para a porta, o aviso, a conversa e o toque. */
export const valeAgora = (s: { situacao: string; venceEm: string }, agora: Date): boolean => s.situacao === 'aberta' && Date.parse(s.venceEm) > agora.getTime();

// ─── A hora de falar ─────────────────────────────────────────────────────────

export type HoraDaLoja = 'aberta' | 'fechada' | 'sem_horario';
/** Aberta: entregando ou com gente retirando, pelo horário da semana e pelos dias especiais. */
export function horaDaLoja(r: { semana: readonly unknown[]; especiais: readonly DiaEspecialDoHorario[] }, agora: Date): HoraDaLoja {
  const a = (['entrega', 'retirada'] as const).map((t) => aberturaDeAgora(r.semana, especiaisDoTipo(r.especiais, t), agora));
  return a.includes('dia_inteiro') ? 'sem_horario' : a.some(Boolean) ? 'aberta' : 'fechada';
}
/** Das 9h às 20h da loja, a mesma janela dos outros avisos das peças. */
export function noHorarioDeGente(agora: Date, fuso?: string | null): boolean {
  const { hora } = partesNoFuso(agora, fusoOu(fuso));
  return hora >= '09h00' && hora < '20h00';
}

// ─── Datas e horas como a pessoa lê ──────────────────────────────────────────

const partesNoFuso = (d: Date, fuso: string): { dia: string; hora: string } => ({
  dia: dataNoFusoDaLoja(d, fuso),
  hora: d.toLocaleTimeString('en-GB', { timeZone: fuso, hour12: false }).slice(0, 5).replace(':', 'h'),
});
const diaCurto = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const fusoOu = (f: string | null | undefined): string => {
  try {
    if (f) new Intl.DateTimeFormat('pt-BR', { timeZone: f });
    return f || FUSO_OPERACAO;
  } catch {
    return FUSO_OPERACAO;
  }
};

/** "19h42", "ontem, 19h42" ou "28/12, 19h42", na hora da loja. O dia sem hora sai só como dia. */
export function quando(v: string, agora: Date, fuso?: string | null): string {
  const f = fusoOu(fuso);
  const hoje = partesNoFuso(agora, f).dia;
  const ontem = partesNoFuso(new Date(agora.getTime() - 24 * 60 * MIN), f).dia;
  if (DIA.test(v)) return v === hoje ? 'hoje' : v === ontem ? 'ontem' : diaCurto(v);
  const { dia, hora } = partesNoFuso(new Date(v), f);
  return dia === hoje ? hora : dia === ontem ? `ontem, ${hora}` : `${diaCurto(dia)}, ${hora}`;
}
/** "desde as 19h42", "desde ontem, 19h42", "desde 28/12". */
export function desdeQuando(v: string, agora: Date, fuso?: string | null): string {
  const q = quando(v, agora, fuso);
  return /^\d\dh/.test(q) ? `desde ${/^0[01]h/.test(q) ? 'a' : 'as'} ${q}` : `desde ${q}`;
}
/** "até as 19h42", "até 02/01, 08h00". */
export function ateQuando(v: string, agora: Date, fuso?: string | null): string {
  const q = quando(v, agora, fuso);
  return /^\d\dh/.test(q) ? `até ${/^0[01]h/.test(q) ? 'a' : 'as'} ${q}` : `até ${q}`;
}
/** "às 19h42", "ontem, às 19h42", "em 28/12, às 19h42". */
export function emQueHora(v: string, agora: Date, fuso?: string | null): string {
  const q = quando(v, agora, fuso);
  const as = (h: string): string => `${/^0[01]h/.test(h) ? 'à' : 'às'} ${h}`;
  const m = /^(?:(.+), )?(\d\dh\d\d)$/.exec(q);
  if (!m) return q === 'hoje' || q === 'ontem' ? q : `em ${q}`;
  return !m[1] ? as(m[2]) : m[1] === 'ontem' ? `ontem, ${as(m[2])}` : `em ${m[1]}, ${as(m[2])}`;
}

