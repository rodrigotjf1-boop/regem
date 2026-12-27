import { quemFez, naLoja as noRelogio } from '../dados-da-loja/dados.frases';
import { diaComSemana, emQue, oQueSai } from '../fiscalizacao/fiscalizacao.frases';
import { DIAS_PARA_PERGUNTAR, vezesDePerguntar, type Momento, type Orgao, type TipoDoCaso } from '../fiscalizacao/fiscalizacao.regras';
import { avisoDaVisita } from '../fiscalizacao/visita.frases';
import { diasEntre } from '../perfil-cliente/calendario-regra';
import { daLoja } from '../vencimentos/leitor/ao-guardar';
import { diaDoAvisoDaLoja } from './mister-avisos-vencimentos';
import type { Situacao } from './mister-avisos.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DA FISCALIZAÇÃO (QF1 e QF2; protótipo `mockups/regem-quando-o-fiscal-chega.html`, QF-1, QF-8 e QF-14). As regras puras: quem lê o banco é o
// `mister-avisos-fiscalizacao.leitura.ts`, e quem entrega é a volta dos avisos.
//
//  • `fiscal_na_loja`: alguém tocou em "O fiscal está aqui". Sai em até um minuto, a qualquer hora, e lembra uma vez no dia seguinte se ninguém disse como a visita
//    acabou.
//  • `papel_do_fiscal`: a pergunta da decisão, a cada 30 dias depois da defesa entregue; e, só com o leitor de documentos desligado, o papel que a loja mandou e
//    espera na caixa (com ele ligado, quem avisa é o `papel_mandado`).
//  • O último dia seguro do papel NÃO é daqui: é o aviso que Vencimentos já tem, um só (`situacoesDasDatas`).
//
// Os dois vão só ao presidente e nascem ligados: ele pode desligar ou pausar, e a tela de quem está na loja diz quando o aviso não saiu. Nenhum diz o nome do fiscal, nem
// nada do que está no papel. O texto é sempre o daqui, nunca escrito pela IA.

/** Alguém tocou em "O fiscal está aqui". */
export const AVISO_DA_VISITA = 'fiscal_na_loja';
export const AVISOS_DA_FISCALIZACAO = [AVISO_DA_VISITA, 'papel_do_fiscal'] as const;
export type TipoDaFiscalizacao = (typeof AVISOS_DA_FISCALIZACAO)[number];
export const ehAvisoDaFiscalizacao = (t: unknown): t is TipoDaFiscalizacao => (AVISOS_DA_FISCALIZACAO as readonly unknown[]).includes(t);

/** O começo da chave diz de que assunto é o aviso: a leitura que falha devolve só os dele. */
export const CHAVE_DA_VISITA = 'visita:';
export const CHAVE_DA_ESPERA = 'espera:';
export const CHAVE_DA_DECISAO = 'decisao:';
/** O aviso de uma visita. Corrigir quem veio é outro aviso, porque o presidente precisa saber quem está lá: a volta ao primeiro órgão também. */
export const chaveDaVisita = (id: string, correcoes: number): string => `${CHAVE_DA_VISITA}${id}${correcoes ? `:${correcoes}` : ''}`;

// ── o fiscal está na loja ──────────────────────────────────────────────────────────────────────────────────

export interface VisitaParaAvisar {
  tenantId: string;
  id: string;
  lojaId: string;
  loja: string;
  fuso: string | null;
  orgao: Orgao;
  comecouEm: Date;
  /** Quem abriu a visita, como está gravado. */
  comecouPor: string | null;
  saiuEm: Date | null;
  correcoes: number;
  /** O presidente já foi avisado desta visita, antes da correção. */
  jaAvisada: boolean;
  /** Acabou só com orientação, e ninguém foi avisado dela ainda. */
  soOrientou: boolean;
}

export function situacaoDaVisita(v: VisitaParaAvisar, agora: Date): Situacao {
  const comecou = noRelogio(v.comecouEm, v.fuso);
  const outroDia = !v.soOrientou && comecou.dia < diaDoAvisoDaLoja(agora, v.fuso);
  const { titulo, texto } = avisoDaVisita(
    { orgao: v.orgao, loja: v.loja, comecou, quem: quemFez(null, v.comecouPor, ''), saiu: v.saiuEm ? noRelogio(v.saiuEm, v.fuso) : null, hoje: noRelogio(agora, v.fuso).dia },
    { outroDia, corrigida: v.correcoes > 0 && v.jaAvisada, soOrientou: v.soOrientou },
  );
  return {
    tenantId: v.tenantId,
    unidadeId: v.lojaId,
    tipo: AVISO_DA_VISITA,
    chave: chaveDaVisita(v.id, v.correcoes),
    titulo,
    detalhe: `${texto}\n\nAbra em Vencimentos › Fiscalização.`,
    dados: { marco: outroDia ? 'ficou_aberta' : 'chegou', visitaId: v.id, soPresidente: true, ...(v.soOrientou ? { acabou: true } : {}) },
  };
}

// ── o papel que a loja mandou e espera na caixa (só com o leitor desligado) ─────────────────────────────────

export interface PapelQueEspera {
  tenantId: string;
  /** O que espera na caixa do presidente (`vencimento_mandado`). */
  id: string;
  lojaId: string;
  loja: string;
  fuso: string | null;
  mandadoEm: Date;
  mandadoPor: string | null;
  /** O nível de quem mandou: o presidente que guardou o papel ele mesmo não precisa ser avisado na hora. */
  mandadoPorNivel: string | null;
  /** Quando o papel chegou à loja, dito por quem mandou. */
  recebido: Momento | null;
}

/** O lembrete é do dia seguinte, e nunca logo depois de chegar. */
const LEMBRA_DEPOIS_DE_MS = 12 * 3_600_000;
/** O prazo corre sem ninguém ver: um lembrete por dia, até este tanto. */
const LEMBRETES = 5;

export function situacaoDoPapelQueEspera(p: PapelQueEspera, agora: Date): Situacao | null {
  const esperou = agora.getTime() - p.mandadoEm.getTime() >= LEMBRA_DEPOIS_DE_MS;
  const dias = esperou ? Math.min(LEMBRETES, Math.max(0, diasEntre(noRelogio(p.mandadoEm, p.fuso).dia, diaDoAvisoDaLoja(agora, p.fuso)))) : 0;
  if (!dias && p.mandadoPorNivel === 'presidente') return null;
  const chegou = p.recebido ? `Chegou à loja em ${emQue(p.recebido, noRelogio(agora, p.fuso).dia)}.` : 'Quem mandou não disse o dia em que ele chegou.';
  return {
    tenantId: p.tenantId,
    unidadeId: p.lojaId,
    tipo: 'papel_do_fiscal',
    chave: `${CHAVE_DA_ESPERA}${p.id}`,
    titulo: dias ? `O papel do fiscal, ${daLoja(p.loja)}, ainda espera você` : `${quemFez(null, p.mandadoPor, '')} mandou a você um papel do fiscal, ${daLoja(p.loja)}`,
    detalhe: `${chegou} O prazo já está correndo, e o Regem só conta os dias depois que você conferir o papel. Abra em Vencimentos › Fiscalização e toque em "Conferir o papel".`,
    dados: { marco: dias ? `dia_${dias}` : 'chegou', mandadoId: p.id, soPresidente: true },
  };
}

// ── a decisão que não chegou ───────────────────────────────────────────────────────────────────────────────

export interface DecisaoQueFalta {
  tenantId: string;
  papelId: string;
  lojaId: string;
  loja: string;
  fuso: string | null;
  /** O nome do órgão, sem repetir o que só está escrito no papel (`orgaoSemOPapel`). */
  orgao: string;
  tipo: TipoDoCaso;
  entregueDia: string;
}

export function situacaoDaDecisao(d: DecisaoQueFalta, agora: Date): Situacao | null {
  const vez = vezesDePerguntar(d.entregueDia, diaDoAvisoDaLoja(agora, d.fuso));
  if (!vez) return null;
  return {
    tenantId: d.tenantId,
    unidadeId: d.lojaId,
    tipo: 'papel_do_fiscal',
    chave: `${CHAVE_DA_DECISAO}${d.papelId}:${d.entregueDia}`,
    titulo: `${d.orgao}, ${d.loja}: ${vez * DIAS_PARA_PERGUNTAR} dias sem a decisão`,
    detalhe:
      `A ${oQueSai(d.tipo)} foi entregue em ${diaComSemana(d.entregueDia, noRelogio(agora, d.fuso).dia)}. A decisão já chegou? Se chegou, abra o papel em Vencimentos › Fiscalização e toque em ` +
      `"Chegou a decisão". Se não, eu pergunto de novo em ${DIAS_PARA_PERGUNTAR} dias.`,
    // "Já entreguei" se desfaz e se refaz: o mesmo aviso volta a ficar aberto, sem outra mensagem.
    dados: { marco: `vez_${vez}`, papelId: d.papelId, entregueDia: d.entregueDia, soPresidente: true, semResolvido: true },
  };
}

// ── quem recebe, e o que acontece sem resposta ─────────────────────────────────────────────────────────────

/** Este aviso pode ir a esta pessoa? Só ao presidente. A mesma régua na entrega, no toque e no "Para você". */
export const fiscalizacaoPodeIrA = (a: { tipo: string }, nivel: string | null | undefined): boolean => !ehAvisoDaFiscalizacao(a.tipo) || nivel === 'presidente';

/** O que se diz a quem toca num aviso que já fechou. "Resolvido" não serve: a visita que acabou pode ter deixado papel. */
export function fechouNaFiscalizacao(a: { tipo: string; dados?: any }): string {
  if (a.tipo === AVISO_DA_VISITA) return 'Este aviso já fechou: a visita acabou, ou quem veio foi corrigido. Veja em Vencimentos › Fiscalização se ficou papel para responder.';
  if (typeof a.dados?.entregueDia === 'string') return 'Este papel não espera mais a decisão. Ele está em Vencimentos › Fiscalização.';
  return 'Este papel já saiu da espera. Veja em Vencimentos › Fiscalização.';
}

/** O que acontece se ninguém responder. `null` = o aviso não é daqui. */
export function semRespostaNaFiscalizacao(a: { tipo: string; dados?: any }): string | null {
  if (!ehAvisoDaFiscalizacao(a.tipo)) return null;
  if (a.dados?.acabou === true) return 'é só um aviso: ele fecha sozinho';
  if (a.tipo === AVISO_DA_VISITA) return 'a visita continua aberta em Vencimentos › Fiscalização até alguém dizer como ela terminou';
  if (typeof a.dados?.entregueDia === 'string') return `eu pergunto de novo em ${DIAS_PARA_PERGUNTAR} dias`;
  return 'o papel continua esperando você, e o prazo dele corre do mesmo jeito';
}
