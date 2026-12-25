/* eslint-disable @typescript-eslint/no-explicit-any */
import type { SituacaoNoCanal } from '../integracoes/food99/situacao-99';
import { horaNoFuso } from '../../common/data';
import { instanteDoCanal } from '../../common/hora-do-canal';
import { voltaEmPalavras } from './situacao-da-loja';

/**
 * A LOJA NO iFOOD OU NA 99 (05/12/2026, pedido do dono: "quando perguntarem no WhatsApp sobre a loja na 99 ou no iFood, dar
 * acesso para verificar se está aberta ou fechada"). O `consultar_loja` com `aplicativo` = o que o cliente perguntou confere
 * NA HORA aquele aplicativo — só nessa pergunta: a conversa comum continua sem consulta a aplicativo (decisão de 15/11).
 *
 * - iFood: pelo Orzuni, com a ligação da loja (`loja_status_ler` — o `status.aberta` é o `available` do iFood, o mesmo campo
 *   que a homologação do módulo Merchant cobriu; `interrupcoes_listar` — as pausas com início e fim). Os códigos de validação
 *   do iFood NÃO entram: a doc oficial não abriu para conferir (403 na leitura automática) e a regra é não inventar.
 *   Sem a ligação: a pausa que o Regem pôs no iFood, se houver.
 * - 99: o detalhe da loja (`shop/detail`, doc 1943 — o mesmo `situacaoDa99` do aviso `shopStatus`); sem resposta, a situação
 *   guardada pelo aviso (vale 12 h, como no veredito).
 *
 * A regra é uma só: o que o aplicativo disse vale; não disse = "não sei", nunca "fechada" (LIC-819).
 */

export type ChaveDoAplicativo = 'ifood' | '99';
export type AplicativoPerguntado = { chave: ChaveDoAplicativo | 'outro'; nome: string };

/** O aplicativo que o cliente perguntou, pelo que a IA escreveu ("iFood", "99", "99 Food", "Ifood"). Vazio = não perguntou. */
export function aplicativoPerguntado(texto: unknown): AplicativoPerguntado | null {
  const bruto = String(texto ?? '').trim().slice(0, 30);
  const s = bruto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (!s) return null;
  if (s.includes('ifood')) return { chave: 'ifood', nome: 'iFood' };
  if (s.startsWith('99') || s === 'noventaenove' || s === 'noventaenovefood') return { chave: '99', nome: '99' };
  return { chave: 'outro', nome: bruto };
}

export type SituacaoNoAplicativo = 'aberta' | 'pausada' | 'fechada' | 'fora_do_horario' | 'indisponivel' | 'nao_sei' | 'nao_conferimos';

/** O que se leu de um aplicativo (null = não deu para saber). */
export type LeituraDoAplicativo = {
  situacao: 'aberta' | 'pausada' | 'fechada' | 'fora_do_horario' | 'indisponivel';
  /** O motivo da pausa em palavras, quando o aplicativo diz (a lista da 99 — `MOTIVO_DA_PAUSA_99`). */
  motivo: string | null;
  /** Até quando (ISO), quando o aplicativo diz. */
  ate: string | null;
  /** Lido agora (true) ou o último aviso guardado (false, com `em`). */
  agora: boolean;
  /** Quando o aplicativo disse (ISO). */
  em: string;
};

export type NoAplicativo = {
  aplicativo: string;
  situacao: SituacaoNoAplicativo;
  motivo: string | null;
  /** A volta em palavras, no fuso da loja ("às 20:10"), só quando o aplicativo diz. */
  ate: string | null;
  conferidoAgora: boolean;
  comoResponder: string;
};

/** A situação da 99 (a do aviso ou a do detalhe da loja) no jeito de falar ao cliente. */
export function leituraDa99(s: SituacaoNoCanal | null | undefined, agora: boolean): LeituraDoAplicativo | null {
  if (!s || !s.estado || !s.em) return null;
  const base = { motivo: null, ate: null, agora, em: s.em };
  switch (s.estado) {
    case 'aberta':
      return { ...base, situacao: 'aberta' };
    case 'pausada':
      return { ...base, situacao: 'pausada', motivo: s.motivo ?? null, ate: s.ate ?? null };
    case 'sem_entregador':
      return { ...base, situacao: 'pausada', motivo: 'a 99 está sem entregador para a loja agora' };
    case 'fora_do_horario':
      return { ...base, situacao: 'fora_do_horario' };
    case 'desconectada':
      return { ...base, situacao: 'indisponivel' };
    // Bloqueada pela plataforma é assunto da loja com a 99: ao cliente, só "fechada".
    case 'fechada':
    case 'bloqueada':
      return { ...base, situacao: 'fechada' };
    default:
      return null;
  }
}

/**
 * O iFood pelas duas leituras do Orzuni: `painel` (o `loja_status_ler`: `{ detalhe, status: { aberta, … } }`) e `pausas` (o
 * `interrupcoes_listar`: `[{ id, descricao, inicio, fim }]`, ou null se a leitura falhou). Sem `status.aberta` booleano: null
 * (fora do contrato — não afirma). Fechada com uma pausa em vigor agora = pausada até o fim dela; a descrição da pausa é da
 * loja e não vai ao cliente. A hora da pausa se lê por `instanteDoCanal` (ERR-1939): sem fuso é a hora da loja — lida no fuso do
 * servidor, a pausa das 18:00 começava 3 horas antes e a volta dita ao cliente saía errada.
 */
export function leituraDoIfood(painel: any, pausas: any, agora: Date): LeituraDoAplicativo | null {
  const st = painel && typeof painel === 'object' ? painel.status : null;
  if (!st || typeof st !== 'object' || typeof st.aberta !== 'boolean') return null;
  const em = agora.toISOString();
  if (st.aberta) return { situacao: 'aberta', motivo: null, ate: null, agora: true, em };
  const t = agora.getTime();
  const lista: any[] = Array.isArray(pausas) ? pausas : [];
  const fim = lista
    .map((p) => ({ inicio: instanteDoCanal(p?.inicio)?.getTime() ?? null, fim: instanteDoCanal(p?.fim)?.getTime() ?? null }))
    .filter((p): p is { inicio: number; fim: number } => p.inicio != null && p.fim != null && p.inicio <= t && p.fim > t)
    .reduce<number | null>((maior, p) => (maior == null || p.fim > maior ? p.fim : maior), null);
  if (fim != null) return { situacao: 'pausada', motivo: null, ate: new Date(fim).toISOString(), agora: true, em };
  return { situacao: 'fechada', motivo: null, ate: null, agora: true, em };
}

/** A pausa que o Regem pôs no iFood (sem a leitura do Orzuni): pausada até o fim dela. */
export function leituraDaPausaDoRegem(p: { ate: string | Date | null; motivo?: string | null } | null | undefined, agora: Date): LeituraDoAplicativo | null {
  if (!p?.ate) return null;
  const ate = new Date(p.ate);
  if (!Number.isFinite(ate.getTime()) || ate.getTime() <= agora.getTime()) return null;
  return { situacao: 'pausada', motivo: null, ate: ate.toISOString(), agora: false, em: agora.toISOString() };
}

const SITUACAO_EM_PALAVRAS: Record<LeituraDoAplicativo['situacao'], string> = {
  aberta: 'aberta',
  pausada: 'pausada',
  fechada: 'fechada',
  fora_do_horario: 'fora do horário',
  indisponivel: 'indisponível',
};

const OFERECER_AQUI = 'Se a loja estiver aberta por aqui (abertaAgora), ofereça fazer o pedido por aqui mesmo.';

/** A hora no fuso da operação ("21:34"), para o "último aviso". */
function horaDe(iso: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? horaNoFuso(d) : '';
}

/** O `noAplicativo` do `consultar_loja`: a situação naquele aplicativo e como responder. */
export function respostaDoAplicativo(p: AplicativoPerguntado, l: LeituraDoAplicativo | null, agora: Date): NoAplicativo {
  if (p.chave === 'outro')
    return {
      aplicativo: p.nome,
      situacao: 'nao_conferimos',
      motivo: null,
      ate: null,
      conferidoAgora: false,
      comoResponder: `Por aqui só dá para conferir o iFood e a 99 — não o ${p.nome}. Não diga se a loja está aberta ou fechada no ${p.nome}. ${OFERECER_AQUI}`,
    };
  if (!l)
    return {
      aplicativo: p.nome,
      situacao: 'nao_sei',
      motivo: null,
      ate: null,
      conferidoAgora: false,
      comoResponder: `Não deu para conferir o ${p.nome} agora. Não diga se a loja está aberta ou fechada no ${p.nome}. ${OFERECER_AQUI}`,
    };
  const ate = l.situacao === 'pausada' ? voltaEmPalavras(l.ate, agora) : null;
  const motivo = l.situacao === 'pausada' ? l.motivo : null;
  const ultimoAviso = l.agora ? '' : ` É o último aviso do ${p.nome}, das ${horaDe(l.em)}: se o cliente diz que está diferente, não discuta.`;
  const comoResponder =
    l.situacao === 'aberta'
      ? `A loja está aberta no ${p.nome} agora: pode dizer que sim.${ultimoAviso} Se ele diz que não encontra a loja lá, não adivinhe o porquê: ofereça fazer o pedido por aqui mesmo.`
      : `A loja está ${SITUACAO_EM_PALAVRAS[l.situacao]} no ${p.nome} agora` +
        (motivo ? ` (${motivo})` : '') +
        (ate ? `; volta ${ate}` : '') +
        `. Diga isso com carinho, sem culpar ninguém` +
        (ate ? '' : ' e sem prometer hora de volta') +
        `.${ultimoAviso} ${OFERECER_AQUI}`;
  return { aplicativo: p.nome, situacao: l.situacao, motivo, ate, conferidoAgora: l.agora, comoResponder };
}
