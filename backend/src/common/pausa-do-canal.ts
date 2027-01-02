import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { dataNoFuso, horaNoFuso, somarDias, FUSO_OPERACAO } from './data';
import { diaFechadoDoMomento } from './dia-fechado';
import {
  aberturaDeAgora,
  aberturasDoDia,
  agoraEmSaoPaulo,
  terminaDepoisDoFechamento,
  TOLERANCIA_DO_FECHAMENTO_MIN,
  type Abertura,
  type DiaEspecialDoHorario,
} from './horario-da-data';

// A PAUSA DOS PEDIDOS POR CANAL (mig 392; pedido do dono de 10/11/2026, protótipo `mockups/regem-pausa.html`).
//
// Cada canal tem a sua pausa, separada: o cardápio digital (o site e o atendente no WhatsApp, Instagram e Messenger), o
// iFood e a 99. Uma linha por empresa, loja e canal (`pausa_canal`); pausado = `ate` no futuro. Este arquivo é a regra
// ÚNICA: o painel, o cardápio online, o pedido e o atendente leem a pausa por aqui (V74 — a mesma conta dos dois lados).

export const CANAIS_DA_PAUSA = ['cardapio', 'ifood', 'food99'] as const;
export type CanalDaPausa = (typeof CANAIS_DA_PAUSA)[number];
export const NOME_DO_CANAL: Record<CanalDaPausa, string> = { cardapio: 'Cardápio digital', ifood: 'iFood', food99: '99' };
export const ehCanalDaPausa = (c: unknown): c is CanalDaPausa => CANAIS_DA_PAUSA.includes(c as CanalDaPausa);

export const MOTIVOS = ['pedidos', 'entregador', 'ingrediente', 'cozinha', 'energia', 'fechando', 'outro'] as const;
export type MotivoDaPausa = (typeof MOTIVOS)[number];

/**
 * Os motivos prontos. `frase` é o que o cliente lê, com o destaque do WhatsApp (`*…*`); `codigo99` é o código oficial do
 * motivo na 99 (`pause_reason_code`: 1001 equipamento ou energia, 1002 falta de equipe, 1003 falta de ingrediente, 1004
 * perto do fechamento, 1005 muitos pedidos no salão, 1006 outro) — o iFood recebe o próprio texto.
 */
export const MOTIVOS_DA_PAUSA: Record<MotivoDaPausa, { rotulo: string; frase: string | null; codigo99: number }> = {
  pedidos: { rotulo: 'Muitos pedidos agora', frase: 'Estamos com *muitos pedidos agora*', codigo99: 1005 },
  entregador: { rotulo: 'Falta de entregador', frase: 'Estamos *sem entregador no momento*', codigo99: 1002 },
  ingrediente: { rotulo: 'Falta de ingrediente', frase: '*Acabou um ingrediente* e estamos repondo', codigo99: 1003 },
  cozinha: { rotulo: 'Problema na cozinha', frase: 'Estamos com *um problema na cozinha*', codigo99: 1001 },
  energia: { rotulo: 'Sem energia ou internet', frase: 'Estamos *sem energia ou internet*', codigo99: 1001 },
  fechando: { rotulo: 'Perto de fechar', frase: 'Estamos *perto do horário de fechar*', codigo99: 1004 },
  outro: { rotulo: 'Outro motivo', frase: null, codigo99: 1006 },
};

export const MOTIVO_TEXTO_MAX = 80;

// ── F2 (mig 393): o aviso antes de reabrir e o "estender" ──────────────────────────────────────────────────────────
/** Quantos minutos antes de reabrir o painel avisa (0 = não avisa). */
export const AVISO_MINUTOS = [0, 1, 3, 5, 10] as const;
export const SONS_DA_PAUSA = ['bipe', 'campainha'] as const;
export type SomDaPausa = (typeof SONS_DA_PAUSA)[number];
export type AvisoDaPausa = { minutos: number; som: SomDaPausa };
export const AVISO_PADRAO: AvisoDaPausa = { minutos: 5, som: 'bipe' };
/** Os botões "+10 min" e "+30 min" da faixa. */
export const MINUTOS_PARA_ESTENDER = [10, 30] as const;

/** O aviso gravado na linha do cardápio (o valor fora da lista vale o padrão — a linha pode vir de outra versão). */
export function avisoDaLinha(row: any): AvisoDaPausa {
  const min = Number(row?.pausa_aviso_min ?? row?.pausaAvisoMin);
  const som = row?.pausa_som ?? row?.pausaSom;
  return {
    minutos: (AVISO_MINUTOS as readonly number[]).includes(min) ? min : AVISO_PADRAO.minutos,
    som: (SONS_DA_PAUSA as readonly string[]).includes(som) ? (som as SomDaPausa) : AVISO_PADRAO.som,
  };
}

/** Confere o ajuste que a tela mandou: só os campos que vieram (V16); valor fora da lista é recusado. */
export function lerAjusteDaPausa(dto: unknown): { ok: true; parcial: Partial<AvisoDaPausa> } | { ok: false; erro: string } {
  const d = (dto ?? {}) as Record<string, unknown>;
  const parcial: Partial<AvisoDaPausa> = {};
  if (d.minutos !== undefined) {
    const n = Number(d.minutos);
    if (d.minutos === null || d.minutos === '' || !(AVISO_MINUTOS as readonly number[]).includes(n))
      return { ok: false, erro: 'Avisar antes de reabrir: escolha 1, 3, 5 ou 10 minutos, ou não avisar.' };
    parcial.minutos = n;
  }
  if (d.som !== undefined) {
    if (!(SONS_DA_PAUSA as readonly string[]).includes(d.som as string)) return { ok: false, erro: 'Som do aviso: escolha bipe ou campainha.' };
    parcial.som = d.som as SomDaPausa;
  }
  return { ok: true, parcial };
}

/**
 * O novo fim da pausa ao estender: o fim de agora + N minutos (10 ou 30), até 12 horas à frente. Sem pausa valendo, não
 * há o que estender (a faixa já sumiu ou outra pessoa reabriu).
 */
export function ateEstendido(ateAtual: Date | null, minutos: unknown, agora: Date = new Date()):
  { ok: true; ate: Date } | { ok: false; erro: string } {
  const n = Number(minutos);
  if (!(MINUTOS_PARA_ESTENDER as readonly number[]).includes(n)) return { ok: false, erro: 'Estenda por 10 ou 30 minutos.' };
  if (!ateAtual || ateAtual.getTime() <= agora.getTime()) return { ok: false, erro: 'Este canal já reabriu.' };
  const ate = new Date(ateAtual.getTime() + n * 60_000);
  if (ate.getTime() - agora.getTime() > 12 * 3600_000) return { ok: false, erro: 'A pausa vai até 12 horas à frente.' };
  return { ok: true, ate };
}

// ── F3 (migs 394 e 395): a mensagem pronta ao cliente ──────────────────────────────────────────────────────────────
/**
 * O texto padrão (o do protótipo aprovado). `{motivo}` é a FRASE do motivo ("Estamos com *muitos pedidos agora*" — cada
 * motivo pronto tem a sua), `{volta}` é "às *21:40*" ou "amanhã às *00:30*" e `{nome}` o primeiro nome do cliente (sem
 * nome, "Oi, {nome}!" vira "Oi!"). O destaque `*…*` é o negrito do WhatsApp; no Direct e no Messenger sai sem ele.
 */
export const MENSAGEM_DA_PAUSA_PADRAO = [
  '⏸️ *Pedidos pausados por alguns minutos*',
  '',
  'Oi, {nome}! {motivo} e pausamos os pedidos para não atrasar ninguém.',
  '',
  '🕒 Voltamos {volta}.',
  '',
  'Assim que reabrirmos, é só mandar o seu pedido por aqui. Obrigado pela paciência! 💛',
].join('\n');
export const MENSAGEM_DA_PAUSA_MAX = 700;
export const CAMPOS_DA_MENSAGEM = ['{nome}', '{motivo}', '{volta}'] as const;

/** O primeiro nome de quem escreve ("ANA PAULA" → "Ana"); nada que pareça nome (número, @, emoji) → vazio. */
export function primeiroNome(nome: unknown): string {
  const p = String(nome ?? '').trim().split(/\s+/)[0] ?? '';
  if (!/^[\p{L}][\p{L}'’-]{1,29}$/u.test(p)) return '';
  return p.charAt(0).toLocaleUpperCase('pt-BR') + p.slice(1).toLocaleLowerCase('pt-BR');
}

/**
 * Monta a mensagem da pausa: o modelo da loja (ou o padrão) com o nome, a frase do motivo e a volta. `semDestaque` (Direct,
 * Messenger, a IA): sem os asteriscos. Linhas em branco seguidas viram uma só; as pontas sem espaço.
 */
export function montarMensagemDaPausa(
  modelo: string | null | undefined,
  d: { nome?: string | null; frase: string; volta: { hora: string; amanha: boolean } },
  opcoes: { semDestaque?: boolean } = {},
): string {
  const base = String(modelo ?? '').trim() || MENSAGEM_DA_PAUSA_PADRAO;
  const nome = primeiroNome(d.nome);
  const volta = `${d.volta.amanha ? 'amanhã ' : ''}às *${d.volta.hora}*`;
  // Sem nome: "Oi, {nome}!" → "Oi!" e "{nome}, tudo bem?" → "Tudo bem?" (some o nome e a vírgula que o acompanha).
  let t = nome
    ? base.replace(/\{nome\}/g, nome)
    : base
        .replace(/,\s*\{nome\}/g, '')
        .replace(/\{nome\}\s*,\s*(\p{L})/gu, (_m, l: string) => l.toLocaleUpperCase('pt-BR'))
        .replace(/\s*\{nome\}/g, '');
  t = t.replace(/\{motivo\}/g, d.frase).replace(/\{volta\}/g, volta);
  if (opcoes.semDestaque) t = t.replace(/\*/g, '');
  return t.replace(/\n{3,}/g, '\n\n').trim();
}

/** Confere a mensagem que a tela mandou: vazia ou igual à padrão = o padrão (nulo); senão até 700 letras. */
export function lerMensagemDaPausa(v: unknown): { ok: true; mensagem: string | null } | { ok: false; erro: string } {
  if (v === null) return { ok: true, mensagem: null };
  if (typeof v !== 'string') return { ok: false, erro: 'Mensagem da pausa: escreva um texto.' };
  const t = v.replace(/\r\n/g, '\n').trim();
  if (!t || t === MENSAGEM_DA_PAUSA_PADRAO) return { ok: true, mensagem: null };
  if (t.length > MENSAGEM_DA_PAUSA_MAX) return { ok: false, erro: `A mensagem da pausa tem até ${MENSAGEM_DA_PAUSA_MAX} letras.` };
  return { ok: true, mensagem: t };
}

// ── F4 (mig 396): o áudio quando o cliente insiste ─────────────────────────────────────────────────────────────────
const semAcento = (t: unknown) =>
  String(t ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
/** Só concorda ("ok", "ah ok, às 21:40 eu peço então", "valeu") — sem "mas", "agora", "mesmo assim". */
const CONCORDA = /^(ok|okay|ah ok|ah,? ok|ta bom|ta|tudo bem|beleza|blz|certo|combinado|entendi|entendido|valeu|vlw|obrigad[oa]|brigad[oa]|tranquilo|de boa|show|perfeito|otimo|👍|🙏)\b/u;
const CONTRASTE = /\b(mas|porem|so que|nao da|mesmo assim|agora|urgente)\b/;
/** Insiste em pedir já ("mas não dá pra fazer agora? Pago no Pix", "quero um x-bacon", "aceita pix?"). */
const INSISTE =
  /\b(nao da|mesmo assim|agora|urgente|por favor|pfv|aceita|aceitam|pix|pago|pagar|quero|queria|pedir|pedido|manda|mandar|consegue|tem como|da pra|da para|preciso|faz|fazer|abre|abrir|ainda)\b/;
/** Não entendeu ("não entendi", "como assim?", "?"). */
const NAO_ENTENDEU = /\b(nao entendi|nao entendo|como assim|nao vi)\b|^\?+$|^(que|hein|oi)\?+$/;

/**
 * O cliente que JÁ recebeu a mensagem da pausa insistiu em pedir ou disse que não entendeu? Aí a resposta vai em áudio (F4).
 * Quem só concorda ("ah ok, às 21:40 eu peço então") recebe texto, como no protótipo. Na dúvida, texto.
 */
export function pedeOAudio(texto: unknown): boolean {
  const t = semAcento(texto);
  if (!t) return false;
  if (CONCORDA.test(t) && !CONTRASTE.test(t)) return false;
  return INSISTE.test(t) || NAO_ENTENDEU.test(t);
}

/** Os tempos prontos do cardápio digital (minutos); o outro jeito é "até HH:MM". */
export const TEMPOS_DO_CARDAPIO = [15, 30, 60] as const;
/** A pausa mais longa que se escolhe por "até HH:MM". */
export const PAUSA_MAX_HORAS = 12;

const limpo = (t: unknown) => String(t ?? '').replace(/\s+/g, ' ').trim();
const maiuscula = (t: string) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);

/** O texto do motivo (o pronto, ou o que o gestor escreveu). */
export function rotuloDoMotivo(motivo: string | null | undefined, texto?: string | null): string {
  if (motivo === 'outro') return maiuscula(limpo(texto)) || MOTIVOS_DA_PAUSA.outro.rotulo;
  return MOTIVOS_DA_PAUSA[motivo as MotivoDaPausa]?.rotulo ?? (maiuscula(limpo(texto)) || 'Pausa da loja');
}

/** A frase que o cliente lê ("Estamos com *muitos pedidos agora*"), com o destaque do WhatsApp. */
export function fraseDoMotivo(motivo: string | null | undefined, texto?: string | null): string {
  const pronta = MOTIVOS_DA_PAUSA[motivo as MotivoDaPausa]?.frase;
  if (pronta) return pronta;
  const t = maiuscula(limpo(texto).replace(/\*/g, ''));
  return t ? `*${t}*` : 'Pausamos *por alguns minutos*';
}

/** Confere o motivo que a tela mandou. "Outro" exige o texto (até 80 letras). */
export function lerMotivo(
  motivo: unknown,
  texto: unknown,
): { ok: true; motivo: MotivoDaPausa; motivoTexto: string | null } | { ok: false; erro: string } {
  if (!MOTIVOS.includes(motivo as MotivoDaPausa)) return { ok: false, erro: 'Escolha o motivo da pausa.' };
  if (motivo !== 'outro') return { ok: true, motivo: motivo as MotivoDaPausa, motivoTexto: null };
  const t = limpo(texto);
  if (!t) return { ok: false, erro: 'Escreva o motivo da pausa.' };
  if (t.length > MOTIVO_TEXTO_MAX) return { ok: false, erro: `O motivo tem até ${MOTIVO_TEXTO_MAX} letras.` };
  return { ok: true, motivo: 'outro', motivoTexto: t };
}

/** O instante de uma data (YYYY-MM-DD) e hora (HH:MM) no fuso da operação, sem depender do fuso do servidor. */
export function instanteNoFuso(dataISO: string, hhmm: string): Date {
  const chute = new Date(`${dataISO}T${hhmm}:00Z`);
  // A diferença entre o relógio de parede do fuso e o de UTC naquele instante é o deslocamento do fuso.
  const parede = (fuso: string) => new Date(chute.toLocaleString('en-US', { timeZone: fuso })).getTime();
  return new Date(chute.getTime() + (parede('UTC') - parede(FUSO_OPERACAO)));
}

/**
 * Até quando pausar o cardápio digital: um dos tempos prontos (15, 30 ou 60 min) ou "até HH:MM" — a próxima vez que o
 * relógio da loja marcar essa hora (passou de meia-noite, é amanhã), até 12 horas à frente.
 */
export function ateDoCardapio(tempo: { minutos?: unknown; ate?: unknown } | null | undefined, agora: Date = new Date()):
  { ok: true; ate: Date } | { ok: false; erro: string } {
  const min = Number(tempo?.minutos);
  if (tempo?.minutos != null && tempo?.minutos !== '') {
    if (!(TEMPOS_DO_CARDAPIO as readonly number[]).includes(min)) return { ok: false, erro: 'Escolha 15 min, 30 min, 1 hora ou "Até".' };
    return { ok: true, ate: new Date(agora.getTime() + min * 60_000) };
  }
  const hhmm = String(tempo?.ate ?? '');
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!m) return { ok: false, erro: 'Escolha por quanto tempo pausar.' };
  const hoje = dataNoFuso(agora);
  let ate = instanteNoFuso(hoje, hhmm);
  if (ate.getTime() - agora.getTime() < 60_000) ate = instanteNoFuso(somarDias(hoje, 1), hhmm);
  if (ate.getTime() - agora.getTime() > PAUSA_MAX_HORAS * 3600_000)
    return { ok: false, erro: `Escolha um horário nas próximas ${PAUSA_MAX_HORAS} horas.` };
  return { ok: true, ate };
}

/** "às 21:40" ou "amanhã às 00:30" (no fuso da operação). */
export function voltaDaPausa(ate: Date, agora: Date = new Date()): { hora: string; amanha: boolean; texto: string } {
  const hora = horaNoFuso(ate);
  const amanha = dataNoFuso(ate) !== dataNoFuso(agora);
  return { hora, amanha, texto: amanha ? `amanhã às ${hora}` : `às ${hora}` };
}

// ───────────────────────── F5: o iFood e a 99 pela API de cada um ─────────────────────────

/** Os tempos que a 99 aceita (`pause_time` 1, 2, 3); o outro é "até o fim do dia" (`pause_time` 4). Doc 1949 da 99. */
export const TEMPOS_DA_99 = [10, 20, 30] as const;
export const PAUSE_TIME_FIM_DO_DIA = 4;

/**
 * O FIM DO DIA DA 99 = a hora em que a loja FECHA pelo horário da semana (ERR-1849, 20/12/2026). Antes era 23:59 no relógio:
 * a loja que entrega das 19:00 às 00:30 pausou a 99 "até o fim do dia" por falta de luz às 19:33, o Regem reabriu às 23:59 —
 * no meio do horário dela, com a luz ainda caindo e o iFood e o cardápio pausados até 01:30 — e o pedido da 99 das 00:03 foi
 * cancelado. Pela doc 1949 da 99, o `pause_time` 4 volta sozinho "quando o próximo horário de funcionamento começa"; reabrir
 * no meio do horário desfaz a pausa que a pessoa pediu.
 *
 * O horário é o da SEMANA (`cardapio_config.horarios`, a entrega), sem os dias especiais: é o horário que a 99 segue — no
 * dia especial "fechada" o dia não tem abertura, mas a 99 abre no horário de sempre, e a pausa tem de cobri-lo. A abertura de
 * AGORA (a de ontem que virou a meia-noite também); com a loja fechada agora, a próxima que começa hoje. Sem horário da
 * semana cadastrado, ou sem abertura hoje: 23:59, como antes.
 */
export function fimDoDiaDa99(agora: Date = new Date(), semana?: readonly any[] | null): Date {
  const fecha = fechaDaAberturaDeAgora(agora, semana);
  if (fecha) return fecha;
  const dias = Array.isArray(semana) && semana.length ? semana : null;
  if (dias && aberturaDeAgora(dias, [], agora) === null) {
    // Fechada agora: o fim da próxima abertura que começa hoje (a pausa antes de abrir cobre o horário de hoje).
    const { dia, hhmm } = agoraEmSaoPaulo(agora);
    const hoje = aberturasDoDia(dias, [], dia);
    const proxima = hoje === 'dia_inteiro' ? null : hoje.filter((a) => a.abre > hhmm).sort((a, b) => (a.abre < b.abre ? -1 : 1))[0];
    if (proxima) return instanteNoFuso(viraAMeiaNoite(proxima) ? somarDias(dia, 1) : dia, proxima.fecha);
  }
  return instanteNoFuso(dataNoFuso(agora), '23:59');
}

const viraAMeiaNoite = (a: Abertura) => a.fecha <= a.abre;

/**
 * O horário de ENTREGA da semana da loja (`cardapio_config.horarios`: a linha da loja, senão a da empresa — a herança do
 * aviso da pausa), para o fim do dia da 99 (ERR-1849). Vazio = sem horário cadastrado (vale 23:59). `to_jsonb` para um
 * servidor de loja antigo não cair.
 */
export async function horarioDaSemanaDaLoja(
  db: { execute: (q: any) => Promise<any> },
  tenantId: string,
  unidadeId: string | null | undefined,
): Promise<any[]> {
  const r: any = await db.execute(sql`
    select to_jsonb(c) -> 'horarios' as horarios
      from cardapio_config c
     where c.tenant_id = ${tenantId}::uuid
       and (${unidadeId ?? null}::uuid is not null and c.unidade_id = ${unidadeId ?? null}::uuid or c.unidade_id is null)
     order by (c.unidade_id is null), c.id
     limit 1`);
  const h = (r.rows ?? r)[0]?.horarios;
  return Array.isArray(h) ? h : [];
}

/**
 * A hora em que a abertura de AGORA fecha, pelo horário da SEMANA (sem os dias especiais — `fimDoDiaDa99`); null com a loja
 * fechada agora, aberta o dia inteiro ou sem horário cadastrado. A de hoje que vira a meia-noite fecha amanhã; a de ontem
 * que virou (agora antes do fecha) fecha hoje.
 */
export function fechaDaAberturaDeAgora(agora: Date = new Date(), semana?: readonly any[] | null): Date | null {
  const dias = Array.isArray(semana) && semana.length ? semana : null;
  if (!dias) return null;
  const atual = aberturaDeAgora(dias, [], agora);
  if (!atual || atual === 'dia_inteiro') return null;
  const { dia, hhmm } = agoraEmSaoPaulo(agora);
  const fechaAmanha = viraAMeiaNoite(atual) && hhmm >= atual.abre;
  return instanteNoFuso(fechaAmanha ? somarDias(dia, 1) : dia, atual.fecha);
}

/**
 * Até quando pausar a 99: 10, 20 ou 30 min, ou até o fim do dia (a hora em que a loja fecha pelo horário da semana —
 * `fimDoDiaDa99`; a 99 só volta no próximo horário de funcionamento). A 99 não aceita outro tempo, por isso a 99 tem a linha
 * própria no diálogo (protótipo). `semana` = o horário de entrega da loja (sem ele, o fim do dia é 23:59).
 */
export function ateDa99(
  tempo: { minutos?: unknown; fimDoDia?: unknown } | null | undefined,
  agora: Date = new Date(),
  semana?: readonly any[] | null,
): { ok: true; ate: Date } | { ok: false; erro: string } {
  if (tempo?.fimDoDia === true) {
    const ate = fimDoDiaDa99(agora, semana);
    if (ate.getTime() - agora.getTime() < 60_000) return { ok: false, erro: 'Já é o fim do dia: escolha 10, 20 ou 30 min para a 99.' };
    return { ok: true, ate };
  }
  const min = Number(tempo?.minutos);
  if (tempo?.minutos == null || tempo?.minutos === '' || !(TEMPOS_DA_99 as readonly number[]).includes(min))
    return { ok: false, erro: 'A 99 aceita 10, 20 ou 30 min ou "Até o fim do dia".' };
  return { ok: true, ate: new Date(agora.getTime() + min * 60_000) };
}

/** O tempo da 99 (10, 20 ou 30) mais perto de `minutos`. */
const maisPertoDa99 = (minutos: number): number => (minutos <= 15 ? 10 : minutos <= 25 ? 20 : 30);

/**
 * A pausa da 99 "até o fim do dia" se reconhece pelo PRÓPRIO fim gravado: 23:59:00 em ponto no relógio da operação (é
 * o que `ateDa99` grava). A de 10/20/30 min termina em "agora + N min", com os segundos do clique. Antes, o tipo era
 * deduzido do que faltava — perto da meia-noite o "fim do dia" virava pausa curta (às 23:29 ia o código 3, às 23:50 o 1)
 * e o "+10 min" passava da meia-noite (INT-R1-22). O fuso é o da operação (o fuso por loja é do sistema inteiro).
 * Desde a 540 é a regra das linhas SEM a modalidade gravada (`modalidadeDaLinha99` null): a pausa de 10/20/30 min clicada
 * num segundo exato também termina às 23:59:00 — quem decide é a modalidade escolhida.
 */
export function ehFimDoDiaDa99(ate: Date): boolean {
  return horaNoFuso(ate) === '23:59' && ate.getUTCSeconds() === 0 && ate.getUTCMilliseconds() === 0;
}

/**
 * A MODALIDADE da pausa da 99 (mig 540; INT-R1-22, rodada 3 de Integrações): por duração (10/20/30 min) ou até o fim do
 * dia. É o que a pessoa ESCOLHEU, gravado com o fim — reconhecer pelo fim não basta: o clique de 10 min às 23:49:00 em
 * ponto também termina às 23:59:00 e virava "até o fim do dia" (código 4, sem estender).
 */
export type ModalidadeDa99 = 'duracao' | 'fim_do_dia';

/** A modalidade do `tempo99` que a tela (ou o Mister) mandou — a mesma leitura de `ateDa99`. */
export function modalidadeDoTempo99(tempo: { minutos?: unknown; fimDoDia?: unknown } | null | undefined): ModalidadeDa99 {
  return tempo?.fimDoDia === true ? 'fim_do_dia' : 'duracao';
}

/**
 * A modalidade gravada na linha (`modalidade`, `modalidade_ate`), se ela vale para o fim de AGORA. null = não se sabe: a
 * linha de antes da 540, ou a linha cujo fim um servidor de loja ainda sem a 540 mudou pelo sync (o `ate` novo com a
 * modalidade da pausa anterior) — aí vale a regra de antes (`ehFimDoDiaDa99`). Valor desconhecido também é null.
 */
export function modalidadeDaLinha99(row: any): ModalidadeDa99 | null {
  const m = row?.modalidade;
  if (m !== 'duracao' && m !== 'fim_do_dia') return null;
  const para = row?.modalidade_ate ?? row?.modalidadeAte;
  if (row?.ate == null || para == null) return null;
  const a = new Date(row.ate).getTime();
  return Number.isFinite(a) && a === new Date(para).getTime() ? m : null;
}

/**
 * O `pause_time` que vai à 99 para o que falta até `ate`. Com a `modalidade` gravada (mig 540): "até o fim do dia" = 4; por
 * duração, o tempo mais perto de 10/20/30 min (a rotina pode sair alguns segundos depois do clique) — nunca 4. Sem ela (a
 * linha antiga): a regra de antes — o fim de 23:59:00 em ponto (`ehFimDoDiaDa99`) ou mais de 35 min é o fim do dia.
 */
export function pauseTimeDa99(ate: Date, agora: Date = new Date(), modalidade: ModalidadeDa99 | null = null): 1 | 2 | 3 | 4 {
  if (modalidade === 'fim_do_dia') return PAUSE_TIME_FIM_DO_DIA;
  const falta = (ate.getTime() - agora.getTime()) / 60_000;
  if (modalidade !== 'duracao' && (ehFimDoDiaDa99(ate) || falta > 35)) return PAUSE_TIME_FIM_DO_DIA;
  return ((TEMPOS_DA_99 as readonly number[]).indexOf(maisPertoDa99(falta)) + 1) as 1 | 2 | 3;
}

/**
 * "+10 min" / "+30 min" na 99: a 99 só pausa por 10, 20 ou 30 min A PARTIR DE AGORA — vale o tempo dela mais perto do fim
 * pedido (o painel avisa de novo no fim, como diz o protótipo). Até o fim do dia (pela `modalidade` gravada; sem ela, a regra
 * de antes), ou já com 30 min pela frente, não estende. O fim novo é sempre por duração.
 */
export function ateEstendidoDa99(ateAtual: Date | null, minutos: unknown, agora: Date = new Date(), modalidade: ModalidadeDa99 | null = null):
  { ok: true; ate: Date } | { ok: false; erro: string } {
  const min = Number(minutos);
  if (!(MINUTOS_PARA_ESTENDER as readonly number[]).includes(min)) return { ok: false, erro: 'Escolha +10 min ou +30 min.' };
  if (!ateAtual || ateAtual.getTime() <= agora.getTime()) return { ok: false, erro: 'Este canal já reabriu.' };
  if (pauseTimeDa99(ateAtual, agora, modalidade) === PAUSE_TIME_FIM_DO_DIA) return { ok: false, erro: 'A 99 já está pausada até o fim do dia.' };
  const pedido = (ateAtual.getTime() - agora.getTime()) / 60_000 + min;
  const ate = new Date(agora.getTime() + maisPertoDa99(pedido) * 60_000);
  if (ate.getTime() <= ateAtual.getTime() + 30_000)
    return { ok: false, erro: 'A 99 pausa no máximo 30 min por vez: estenda quando faltar menos tempo.' };
  return { ok: true, ate };
}

/** O fim da descrição da pausa no iFood: é por ela que o Regem reconhece a pausa que ele mesmo criou. */
export const MARCA_DO_REGEM_NO_IFOOD = '(pelo Regem)';
const DESCRICAO_DO_IFOOD_MAX = 200;

/** A descrição da pausa no iFood (até 200 letras; o Gestor de Pedidos mostra): a frase do motivo e "(pelo Regem)". */
export function descricaoNoIfood(motivo: string | null | undefined, texto?: string | null): string {
  const frase = fraseDoMotivo(motivo, texto).replace(/\*/g, '');
  return `${frase.slice(0, DESCRICAO_DO_IFOOD_MAX - MARCA_DO_REGEM_NO_IFOOD.length - 1)} ${MARCA_DO_REGEM_NO_IFOOD}`;
}

export const ehPausaDoRegemNoIfood = (descricao: unknown): boolean => String(descricao ?? '').trim().endsWith(MARCA_DO_REGEM_NO_IFOOD);

/**
 * O errno 58001 da doc 1949 ("Illegal business hours"): a loja está FORA do horário de funcionamento na 99. Ao REABRIR não
 * é recusa: a pausa (`store_status` 3) guarda o horário e a 99 volta sozinha no próximo horário de funcionamento ("Scheduled
 * hours are preserved; it auto-resumes the next business day"; `pause_time` 4: "auto-resume when the next scheduled business
 * window begins") — fora do horário não há o que reabrir lá (ERR-1255; o caso de 03/12/2026: a pausa de 30 min acabou às
 * 00:55, fora do horário, e o painel ficou com "Continua pausado no canal" até a manhã).
 */
export const ERRNO_FORA_DO_HORARIO_DA_99 = 58001;

/**
 * O VÍNCULO DA PAUSA NA 99 (INT-R1-45, auditoria de Integrações R1 de 03/12/2026). A 99 é UMA integração por empresa, e o
 * gestor a liga a outra loja do Regem (o "Conectar com 99Food" ou as credenciais com a loja escolhida) — a rotina mandava a
 * pausa e a reabertura à integração de AGORA: pausava a loja A e reabria a B, e dizia "reaberta" na linha da A. A linha da
 * pausa já guarda a loja do Regem (`unidade_id` = a da integração quando o gestor pausou); a marca de que o Regem pausou lá
 * (`externo_id`) guarda também a loja da 99 onde a pausa ficou — um resumo do `app_shop_id`, nunca o id. Antes de cada envio
 * as duas se conferem com a integração lida para o envio (`Food99Service.situacaoDaLoja`).
 */
export function lojaDa99NaMarca(appShopId: string): string {
  return createHash('sha256').update(`99:${String(appShopId).trim()}`).digest('hex').slice(0, 16);
}

/** A marca de que FOI o Regem que pausou a 99: o `pause_time` e a loja da 99 onde ficou (a marca antiga não tem a loja). */
export const marcaDa99 = (pauseTime: number, loja99: string | null | undefined): string => `pause_time:${pauseTime}${loja99 ? `@${loja99}` : ''}`;

/**
 * A loja da 99 que a marca guarda — nula na marca antiga (`pause_time:N`), que só confere a loja do Regem. A marca de
 * TENTATIVA (INT-R1-72) guarda a loja da 99 para onde a pausa saiu: a conferência e a reabertura vão só a ela.
 */
export function lojaDaMarcaDa99(marca: string | null | undefined): string | null {
  const m = /^pause_time:\d+@([0-9a-f]{16})$/.exec(String(marca ?? ''));
  return m ? m[1] : tentativaDaMarca(marca)?.loja99 ?? null;
}

/**
 * A TENTATIVA DE PAUSA CUJA RESPOSTA NÃO CHEGOU (INT-R1-72, auditoria de Integrações R1 d8e23ffe, 09/12/2026). A rotina grava
 * esta marca em `externo_id` LOGO ANTES de mandar a pausa ao canal; a resposta que chega a troca pela marca de sempre (o id
 * da interrupção no iFood, `pause_time:N@loja` na 99) e a recusa de vez devolve a de antes. Sem resposta (a rede caiu, o
 * tempo acabou, o canal disse "erro do sistema"), a marca FICA: a pausa pode estar no canal. Antes, a resposta perdida
 * deixava `externo_id` vazio — igual à pausa que nunca saiu — e a reabertura terminava "reaberta" sem mandar nada, com o
 * iFood e a 99 pausados.
 *
 * Guarda: `em` (quando a última tentativa saiu), `fim` (o fim MAIS TARDIO que alguma tentativa da série pode ter deixado
 * no canal; nulo = não se sabe — a 99 "até o fim do dia"), o `pause_time` da última tentativa na 99 e a loja da 99 para onde
 * ela foi. Formato `tentativa:<em ms>:<fim ms|->:<pause_time|->[@<loja da 99>]`. A tela não lê o conteúdo: só que é uma
 * tentativa (a reabertura fica "conferindo" — `reaberturaDaLinha`).
 */
export type TentativaNoCanal = { em: Date; fim: Date | null; pauseTime: number | null; loja99: string | null };

const MARCA_DA_TENTATIVA = /^tentativa:(\d{10,16}):(\d{10,16}|-):([1-4]|-)(?:@([0-9a-f]{16}))?$/;

export function marcaDaTentativa(t: TentativaNoCanal): string {
  return `tentativa:${t.em.getTime()}:${t.fim ? t.fim.getTime() : '-'}:${t.pauseTime ?? '-'}${t.loja99 ? `@${t.loja99}` : ''}`;
}

/** A tentativa que a marca guarda; null se a marca não é de tentativa (vazia, o id do iFood, a marca da 99 aplicada). */
export function tentativaDaMarca(marca: unknown): TentativaNoCanal | null {
  const m = MARCA_DA_TENTATIVA.exec(String(marca ?? ''));
  if (!m) return null;
  return {
    em: new Date(Number(m[1])),
    fim: m[2] === '-' ? null : new Date(Number(m[2])),
    pauseTime: m[3] === '-' ? null : Number(m[3]),
    loja99: m[4] ?? null,
  };
}

/**
 * O fim mais tardio da série: o desta tentativa e o da tentativa de antes (quando a marca de antes também era de tentativa —
 * as duas podem ter ficado no canal). Nulo se algum não se sabe.
 */
export function fimDaSerie(antes: TentativaNoCanal | null, fim: Date | null): Date | null {
  if (!fim) return null;
  if (!antes) return fim;
  if (!antes.fim) return null;
  return antes.fim.getTime() > fim.getTime() ? antes.fim : fim;
}

/** O fim que a 99 dá à pausa de `pause_time` 1 a 3 (10, 20 ou 30 min a partir de quando a aplica); o 4 (fim do dia): não se sabe. */
export function fimDaPausaNa99(em: Date, pauseTime: number): Date | null {
  const min = (TEMPOS_DA_99 as readonly number[])[pauseTime - 1];
  return min ? new Date(em.getTime() + min * 60_000) : null;
}

/**
 * Depois de mandar a pausa, o canal pode demorar a mostrá-la (a 99 aceita e aplica depois: o `shopStatus` confirma; o
 * Orzuni pode ainda estar terminando a chamada que caiu do lado de cá). Antes disto, "a pausa não está lá" não conclui.
 */
export const ASSENTAR_DA_TENTATIVA_MS = 2 * 60_000;
/** A folga ao comparar o fim que o canal mostra com o da tentativa (o canal aplica alguns instantes depois do envio). */
export const FOLGA_DA_TENTATIVA_MS = 3 * 60_000;

/** O resumo da loja da 99 como a nuvem o manda ao servidor da loja (só o formato de `lojaDa99NaMarca`; o resto é nulo). */
export function lojaDa99Lida(x: unknown): string | null {
  return typeof x === 'string' && /^[0-9a-f]{16}$/.test(x) ? x : null;
}

/**
 * A loja da 99 da INTENÇÃO de pausa (INT-R1-45 da rodada 2, mig 551): a que estava ligada quando a pessoa pausou — antes
 * da 1ª ida à 99 a marca ainda não existe, e a troca da loja da 99 nesse meio mandava a pausa (e depois a reabertura) à loja
 * nova. Vale só amarrada ao `pausado_em` da intenção (`loja_externa_em`): a linha pausada de novo por um servidor de loja
 * sem a 551 troca o `pausado_em` e deixa a loja velha — que então não vale. Nula = a regra de antes (a loja do Regem e a
 * marca).
 */
export function lojaDaIntencao(row: any): string | null {
  const loja = lojaDa99Lida(row?.loja_externa ?? row?.lojaExterna);
  const em = row?.loja_externa_em ?? row?.lojaExternaEm;
  const pausadoEm = row?.pausado_em ?? row?.pausadoEm;
  if (!loja || em == null || pausadoEm == null) return null;
  const a = new Date(em).getTime();
  return Number.isFinite(a) && a === new Date(pausadoEm).getTime() ? loja : null;
}

/**
 * O que a pausa diz quando a 99 foi ligada a OUTRA loja depois dela (INT-R1-45): nada saiu — nem para a loja de antes (a
 * integração não fala mais por ela), nem para a de agora. A linha fica em erro com a marca: o painel da loja da pausa mostra
 * isto, e o "Reabrir agora" tenta de novo (e diz o mesmo enquanto o vínculo não volta).
 */
export const VINCULO_DA_99_MUDOU_NA_PAUSA =
  'A 99 desta empresa foi ligada a outra loja depois desta pausa: o Regem não manda a pausa para a loja errada. Pause de novo na loja que está ligada à 99.';
export const VINCULO_DA_99_MUDOU_NA_REABERTURA =
  'A 99 desta empresa foi ligada a outra loja depois desta pausa: o Regem não reabre a loja errada. A pausa termina sozinha na 99 no fim do tempo dela; para reabrir antes, abra a loja no app da 99.';

/**
 * A recusa da 99 ao pausar ou reabrir (errno da doc 1949), em português, e se repetir mais tarde pode dar certo (rede,
 * sistema, limite de chamadas, token). Loja fechada no app da 99 (56101) não muda pela API: só abrindo lá. Fora do horário
 * (58001) é recusa só ao PAUSAR — ao reabrir, a rotina trata como reaberta (`ERRNO_FORA_DO_HORARIO_DA_99`).
 *
 * A falha que se repete diz o CÓDIGO que a 99 deu (ERR-1939): na noite de 24/12/2026 foram mais de 4 horas de "não respondeu
 * agora" sem ninguém saber o que a 99 dizia. Sem resposta nenhuma (−1, a rede) não há código.
 */
export const PAUSA_ESPERA_A_99_ABRIR =
  'A 99 está fora do horário de funcionamento agora (código 58001): o Regem pausa a 99 assim que ela abrir.';
/**
 * Onde a equipe fecha a loja na 99, e como ela volta: fechada pelo app, só abre por lá (a regra da 99, o 56101). Quem manda fechar
 * diz isso junto (ERR-1939): a loja fechada assim numa noite segue fechada no dia seguinte, sem vender e sem ninguém saber.
 */
export const ONDE_FECHAR_NA_99 = 'no app da 99 (para voltar a vender, abra a loja por lá: o Regem não reabre)';
/**
 * O 56101: alguém fechou a loja no app da 99. A pausa não entra — e pedido também não (`problemaDaPausaNoCanal`). Em minúscula
 * porque a faixa do painel escreve antes "Não pausou na 99:". Nunca "abra a loja e pause de novo": num dia fechado, abrir é vender.
 */
export const PAUSA_COM_A_LOJA_FECHADA_NA_99 =
  'a loja já está FECHADA no app da 99, e não entram pedidos por lá. Para voltar a vender, abra a loja no app da 99: o Regem não reabre.';

export function recusaDa99(errno: number, errmsg?: string | null): { repetir: boolean; erro: string } {
  switch (errno) {
    case -1:
      return { repetir: true, erro: 'A 99 não respondeu agora — o Regem tenta de novo.' };
    case 10001:
    case 10005:
    case 10100:
    case 10102:
    case 11044:
      return { repetir: true, erro: `A 99 não confirmou agora (código ${errno}) — o Regem tenta de novo.` };
    case -2:
      return { repetir: false, erro: 'A 99 não está conectada a esta empresa (Delivery › Integrações).' };
    case 56101:
      return { repetir: false, erro: PAUSA_COM_A_LOJA_FECHADA_NA_99 };
    case 90041:
    case 11053:
      return { repetir: false, erro: 'A 99 não achou esta loja — confira a integração em Delivery › Integrações.' };
    // ERR-1849: fora do horário da 99 a pausa não entra AGORA, mas o pedido vale — a rotina tenta de novo a cada minuto
    // enquanto a pausa vale, e ela entra quando a 99 abrir (a pausa do dia especial "fechada" sai 1 hora antes de abrir;
    // antes, a recusa ficava de vez e a 99 abria no feriado). Ao reabrir, 58001 é desfecho (`ERRNO_FORA_DO_HORARIO_DA_99`).
    case ERRNO_FORA_DO_HORARIO_DA_99:
      return { repetir: true, erro: PAUSA_ESPERA_A_99_ABRIR };
    default:
      return { repetir: false, erro: `A 99 recusou (código ${errno})${errmsg ? `: ${String(errmsg).slice(0, 120)}` : ''}.` };
  }
}

// ── ERR-1939: a conferência da pausa no canal ──────────────────────────────────────────────────────────────────────
//
// "Aplicada" queria dizer só que o canal respondeu "ok". Em 24/12/2026 o iFood aceitou a pausa das 18:00 e a guardou para as
// 21:00 (o relógio trocado): o painel dizia "Pausado no iFood pelo Regem" e três pedidos entraram. Na mesma noite a 99 ficou
// mais de 4 horas sem confirmar a pausa, e ninguém foi avisado. O Regem passa a ler de volta o que ficou no canal, e o que não
// bate fica ESCRITO na linha (`externo_erro`), que é de onde a tela e o aviso à equipe leem:
//  • a pausa aceita com problema segue `aplicada` (só ela é reaberta no fim) e leva o texto do problema;
//  • a que o canal não confirma segue sem situação (a rotina repete) e, passados 10 minutos, leva o `textoSemConfirmacao`;
//  • "não li" não escreve nada: não vira aberta, nem fechada, nem apaga o problema já escrito (V37, V153).
// Não há coluna para a causa: quem a diz é o COMEÇO de cada texto (`causaDoProblema`). Mudou o começo de um texto, muda a tabela
// `COMECOS_DA_CONFERENCIA` junto; a linha já gravada com o começo antigo deixa de ser reconhecida.

/** Há quantos minutos o canal não confirma a pausa para isso virar problema (o número entra no texto). */
export const MINUTOS_SEM_CONFIRMACAO = 10;

/** A pausa que ficou no iFood com outro começo ou outro fim. A ponta que não deu para ler fica fora do texto. */
export function textoDaPausaComOutraHora({ inicio, fim, ate }: { inicio: Date | null; fim: Date | null; ate: Date }): string {
  const hora = (d: Date | null) => (d && !isNaN(d.getTime()) ? horaNoFuso(d) : null);
  const de = hora(inicio);
  const a = hora(fim);
  const la = de && a ? `das ${de} às ${a}; ` : de ? `a partir das ${de}; ` : a ? `até ${a}; ` : '';
  return `A pausa ficou no iFood com outro horário (${la}o certo é até ${horaNoFuso(ate)}): a loja pode estar recebendo pedidos lá. Feche a loja no Gestor de Pedidos do iFood.`;
}

/** O horário ficou certo, mas a loja segue aberta no iFood. */
export const PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD =
  'O iFood aceitou a pausa, mas a loja continua ABERTA lá: feche a loja no Gestor de Pedidos do iFood.';

/** A pausa sumiu da lista do iFood antes do fim: a equipe reabriu a loja. Não é problema, e o Regem não pausa de novo (V25). */
export const PAUSA_SAIU_DO_IFOOD = 'A pausa do Regem não está mais no iFood: alguém reabriu a loja no Gestor de Pedidos.';
/**
 * A 99 avisou que a loja ABRIU com a pausa do Regem ainda valendo aqui (`anotarAberturaNa99`): a equipe a abriu no app, ou a pausa de
 * lá acabou antes — a 99 conta os 10, 20 ou 30 minutos de quando ACEITA, e arredonda o que falta. Por isso o texto não diz quem abriu.
 */
export const PAUSA_SAIU_DA_99 = 'A pausa do Regem não está mais na 99: a loja voltou a abrir lá.';
/** O mesmo, quando a 99 tinha recusado a pausa com a loja fechada no app (56101). Em minúscula, como a recusa que ela troca. */
export const LOJA_ABERTA_DE_NOVO_NA_99 =
  'a loja foi aberta de novo no app da 99 depois desta pausa. Para parar os pedidos de lá, pause de novo.';
/** Os textos da loja que reabriu no aplicativo antes do fim da pausa (a causa `saiu_do_canal`), para quem filtra em SQL. */
export const TEXTOS_DA_LOJA_REABERTA: readonly string[] = [PAUSA_SAIU_DO_IFOOD, PAUSA_SAIU_DA_99, LOJA_ABERTA_DE_NOVO_NA_99];

/** " (código 10102)": só o código que o canal deu — 0 é "deu certo", e os negativos são do Regem (−1 = sem resposta). */
const codigoNoTexto = (codigo: number | null | undefined): string => (Number.isInteger(codigo) && Number(codigo) > 0 ? ` (código ${codigo})` : '');

/** O canal não confirmou a pausa, mas a loja está parada lá: não há pedido entrando, então não é problema nem vira aviso. */
const semConfirmarMasParada = (quem: 'O iFood' | 'A 99', codigo: number | null | undefined, comoMostra: string): string =>
  `${quem} não confirmou a pausa${codigoNoTexto(codigo)}, mas mostra a loja ${comoMostra}: não entram pedidos por lá agora. O Regem tenta de novo.`;

/**
 * O canal não confirma a pausa há mais de 10 minutos. `aberta` é o que ele MOSTRA da loja agora: aberta, o texto diz; não deu
 * para ler (null), a loja PODE estar recebendo pedidos. Fechada (false), o texto é o de `semConfirmarMasParada`: não é
 * problema (`causaDoProblema` = null) — e volta a ser quando o canal mostrar a loja aberta.
 */
export function textoSemConfirmacao(canal: 'ifood' | 'food99', detalhe: { codigo?: number | null; aberta?: boolean | null }): string {
  const quem = canal === 'ifood' ? 'O iFood' : 'A 99';
  if (detalhe.aberta === false) return semConfirmarMasParada(quem, detalhe.codigo, 'fechada');
  const onde = canal === 'ifood' ? 'no Gestor de Pedidos do iFood' : ONDE_FECHAR_NA_99;
  const comeco = `${quem} não confirmou a pausa há mais de ${MINUTOS_SEM_CONFIRMACAO} minutos${codigoNoTexto(detalhe.codigo)}`;
  return detalhe.aberta
    ? `${comeco} e mostra a loja ABERTA: feche a loja ${onde}.`
    : `${comeco}: a loja pode estar recebendo pedidos lá. Feche a loja ${onde}.`;
}

/** Como a 99 mostra a loja que não recebe pedidos: os estados de `situacao-99.ts`, um a um (V20). */
const LOJA_PARADA_NA_99: ReadonlyMap<string, string> = new Map([
  ['pausada', 'pausada'],
  ['fechada', 'fechada'],
  ['fora_do_horario', 'fora do horário'],
  ['desconectada', 'desconectada'],
  ['bloqueada', 'bloqueada'],
  ['sem_entregador', 'sem entregador'],
]);

/**
 * A 99 não confirmou a pausa, mas mostra a loja parada (`estado` de `situacao-99.ts`). A loja `aberta`, ou um estado que esta
 * versão não conhece, não permite dizer que não entram pedidos: aí o texto é o de `textoSemConfirmacao`.
 */
export function textoDa99SemConfirmarMasFechada(codigo: number | null, estado: string): string {
  const comoMostra = LOJA_PARADA_NA_99.get(estado);
  if (!comoMostra) return textoSemConfirmacao('food99', { codigo, aberta: estado === 'aberta' ? true : null });
  return semConfirmarMasParada('A 99', codigo, comoMostra);
}

const COMECO_DA_PAUSA_DE_FORA = 'o iFood já está pausado até';

/**
 * A pausa feita FORA do Regem que já vai até o fim da nossa, ou além: o iFood não aceita duas ao mesmo tempo, e a loja já está
 * pausada lá. Em minúscula porque a faixa do painel escreve antes "Não pausou no iFood:". A de fora pode durar dias (a do Regem
 * não passa de 12 horas): depois de amanhã, o texto leva a data.
 */
export function textoDaPausaDeForaQueCobre(ate: Date, agora: Date): string {
  const hora = horaNoFuso(ate);
  const dia = dataNoFuso(ate);
  const hoje = dataNoFuso(agora);
  const quando = dia === hoje ? hora : dia === somarDias(hoje, 1) ? `amanhã às ${hora}` : `${dia.slice(8, 10)}/${dia.slice(5, 7)} às ${hora}`;
  return `${COMECO_DA_PAUSA_DE_FORA} ${quando} por uma pausa feita fora do Regem; para reabrir antes, use o Gestor de Pedidos do iFood.`;
}

export type CausaDoProblema = 'outra_hora' | 'aberta_no_canal' | 'saiu_do_canal' | 'sem_confirmacao';

/** O começo fixo de cada texto da conferência e a causa que ele diz. */
const COMECOS_DA_CONFERENCIA: ReadonlyArray<readonly [string, CausaDoProblema]> = [
  ['A pausa ficou no iFood com outro horário', 'outra_hora'],
  ['O iFood aceitou a pausa, mas a loja continua ABERTA', 'aberta_no_canal'],
  ['A pausa do Regem não está mais no iFood', 'saiu_do_canal'],
  ['A pausa do Regem não está mais na 99', 'saiu_do_canal'],
  ['a loja foi aberta de novo no app da 99', 'saiu_do_canal'],
  ['A 99 não confirmou a pausa há mais de', 'sem_confirmacao'],
  ['O iFood não confirmou a pausa há mais de', 'sem_confirmacao'],
];

/** A causa que o texto da linha diz, pelo começo dele; null = não é texto da conferência (a falha de agora, a recusa, nada). */
export function causaDoProblema(texto: unknown): CausaDoProblema | null {
  if (typeof texto !== 'string') return null;
  return COMECOS_DA_CONFERENCIA.find(([comeco]) => texto.startsWith(comeco))?.[1] ?? null;
}

/** O texto fala da PAUSA (algum problema dela, ou o canal que não a confirmou mas mostra a loja fechada), não da reabertura? */
const ehTextoDaConferencia = (texto: unknown): boolean =>
  causaDoProblema(texto) !== null || (typeof texto === 'string' && /^(A 99|O iFood) não confirmou a pausa/.test(texto));

/**
 * O problema que o texto da linha já diz sozinho: a loja pode estar recebendo pedidos no canal. A MESMA regra para o destaque
 * da tela (`externoDaLinha`) e para o aviso (`problemaDaPausaNoCanal`), V74. A recusa fica fora: na tela ela já é erro, e o
 * aviso dela espera 2 minutos.
 */
function problemaNoTexto(situacao: unknown, texto: unknown): 'outra_hora' | 'aberta_no_canal' | 'sem_confirmacao' | null {
  const causa = causaDoProblema(texto);
  if (situacao === 'aplicada') return causa === 'outra_hora' || causa === 'aberta_no_canal' ? causa : null;
  if (situacao == null) return causa === 'sem_confirmacao' ? causa : null;
  return null;
}

const RECUSA_SEM_MOTIVO = 'O canal não aceitou a pausa.';

/** O canal recusou a pausa, mas a loja já está fechada lá: pela equipe, no app da 99 (56101), ou por uma pausa de fora. */
const recusaComALojaFechada = (texto: unknown): boolean =>
  typeof texto === 'string' && (texto === PAUSA_COM_A_LOJA_FECHADA_NA_99 || texto.startsWith(COMECO_DA_PAUSA_DE_FORA));

/** Quanto a recusa espera antes de virar aviso: quem acabou de pausar está vendo o erro na tela e pode tentar de novo. */
export const ESPERA_DA_RECUSA_MS = 2 * 60_000;

export type ProblemaDaPausa = { causa: 'outra_hora' | 'aberta_no_canal' | 'sem_confirmacao' | 'recusada'; texto: string };

/**
 * A pausa do iFood ou da 99 que vale agora no Regem, com a loja podendo receber pedidos no canal: é o que vira aviso à equipe.
 * Null para o que não pede nada de ninguém: a loja que reabriu no aplicativo (`pausaReabertaPelaEquipe`), a falha de agora (a
 * rotina repete), a 99 que ainda não abriu (`PAUSA_ESPERA_A_99_ABRIR`), o canal que não confirmou mas mostra a loja fechada, e a
 * recusa com a loja já fechada lá. Aceita a linha com os nomes do banco ou do Drizzle.
 */
export function problemaDaPausaNoCanal(row: any, agora: Date): ProblemaDaPausa | null {
  if (!row || (row.canal !== 'ifood' && row.canal !== 'food99') || !linhaVigente(row, agora)) return null;
  const s = row.externo_situacao ?? row.externoSituacao ?? null;
  const texto = row.externo_erro ?? row.externoErro ?? null;
  const causa = problemaNoTexto(s, texto);
  if (causa) return { causa, texto };
  if (s !== 'erro' || recusaComALojaFechada(texto) || pausaReabertaPelaEquipe(row)) return null;
  // Sem o `pausado_em`, ou com ele adiante do relógio de cá (a hora vem do servidor da loja), não há espera a contar: a recusa é
  // de verdade e o canal pode estar aberto.
  const passou = agora.getTime() - new Date((row.pausado_em ?? row.pausadoEm ?? NaN) as any).getTime();
  return passou >= 0 && passou < ESPERA_DA_RECUSA_MS ? null : { causa: 'recusada', texto: texto || RECUSA_SEM_MOTIVO };
}

/**
 * A loja reabriu no aplicativo antes de a pausa do Regem acabar: no Gestor de Pedidos do iFood (a pausa saiu da lista) ou no app da 99
 * (ela avisou — também depois de recusar a pausa com a loja fechada lá). O Regem não pausa de novo (V25).
 */
export function pausaReabertaPelaEquipe(row: any): boolean {
  const s = row?.externo_situacao ?? row?.externoSituacao ?? null;
  return (s === 'aplicada' || s === 'erro') && causaDoProblema(row?.externo_erro ?? row?.externoErro) === 'saiu_do_canal';
}

/**
 * O canal recusou a pausa porque a loja JÁ estava fechada lá — no app da 99, ou por uma pausa de fora no iFood. O pedido desse mesmo
 * canal que chega enquanto a linha diz isso é a prova de que a equipe abriu a loja por lá, como o texto da linha manda (ERR-1939).
 */
export function pausaRecusadaComALojaFechada(row: any): boolean {
  const s = row?.externo_situacao ?? row?.externoSituacao ?? null;
  return s === 'erro' && recusaComALojaFechada(row?.externo_erro ?? row?.externoErro);
}

/**
 * O que a LINHA da pausa diz agora: a equipe reabriu o canal NAQUELE dia fechado (ERR-1939)? Ou tirou à mão a pausa feita no dia (`ate`
 * nulo; o `pausado_em` fica — a mesma régua da rotina que pausa no dia especial, que não pausa de novo), ou a loja reabriu no
 * aplicativo (`pausaReabertaPelaEquipe`). A pausa que só terminou guarda o `ate` no passado: não é reabertura. A linha é uma só por loja
 * e canal: a pausa seguinte apaga o que ela dizia, e a memória do dia é a auditoria (`reabertura-do-canal.ts`).
 * Uma regra só (V74) para quem recusa o pedido do dia fechado e para quem avisa. `dia` é o dia fechado; `momento`, a hora do pedido
 * (a marcada, no agendado); `semana` e `especiais`, os da loja para o tipo dele.
 */
export function equipeReabriuNoDia(
  p: { ate: Date | null; pausadoEm: Date | null; externoSituacao: string | null; externoErro: string | null },
  dia: string,
  momento: Date,
  semana: readonly any[],
  especiais: readonly DiaEspecialDoHorario[],
): boolean {
  const feitaNoDia = !!p.pausadoEm && diaFechadoDoMomento(semana, especiais, p.pausadoEm)?.dia === dia;
  if (!p.ate) return feitaNoDia;
  return pausaReabertaPelaEquipe(p) && (feitaNoDia || p.ate > momento);
}

/**
 * A pausa no CANAL (iFood e 99), como a tela mostra: pedida ao canal, pausada lá, ou o erro. Na `aplicada`, o `erro` é o texto da
 * conferência (ERR-1939): a pausa está lá, e algo não bate — ou a loja reabriu por lá. Outro texto que tenha ficado na linha não é
 * dela e não aparece. Cada marca só vem quando é `true`, e nunca duas juntas:
 *  • `problema`: a loja pode estar recebendo pedidos no canal com a pausa do Regem ligada;
 *  • `reaberto`: a loja reabriu no aplicativo antes do fim — a pausa não segura mais o canal, e ninguém deve contá-lo como pausado;
 *  • `parado`: a pausa do Regem não entrou, mas a loja já está fechada lá (no app da 99, ou por uma pausa de fora no iFood).
 */
export type ExternoDaPausa = { situacao: 'pausando' | 'aplicada' | 'erro'; erro: string | null; problema?: boolean; reaberto?: boolean; parado?: boolean };

/** `externo_situacao` nula = ainda vai ao canal (o erro, se veio, é de uma tentativa que se repete). */
export function externoDaLinha(row: any): ExternoDaPausa {
  const s = row?.externo_situacao ?? row?.externoSituacao ?? null;
  const erro = row?.externo_erro ?? row?.externoErro ?? null;
  const marca = pausaReabertaPelaEquipe(row)
    ? { reaberto: true }
    : pausaRecusadaComALojaFechada(row)
      ? { parado: true }
      : problemaNoTexto(s, erro)
        ? { problema: true }
        : {};
  if (s === 'erro') return { situacao: 'erro', erro: erro ?? RECUSA_SEM_MOTIVO, ...marca };
  if (s === 'aplicada') return { situacao: 'aplicada', erro: causaDoProblema(erro) ? erro : null, ...marca };
  return { situacao: 'pausando', erro, ...marca };
}

/**
 * O canal está pausado para quem CONTA ou MOSTRA os canais parados (o KDS, o Mister, o vigia)? A pausa do Regem vale aqui e a loja não
 * reabriu no aplicativo. A que não entrou lá continua contando: quem mostra lê o `externo` e diz o que houve.
 */
export const canalSeguePausado = (pausa: { externo?: ExternoDaPausa } | null | undefined): boolean => !!pausa && pausa.externo?.reaberto !== true;

/**
 * A REABERTURA no canal (iFood e 99), depois que a pausa do painel acabou — reaberta à mão ou pelo fim do tempo (INT-R4-07,
 * auditoria de Integrações, rodada 4): a linha com `ate` apagado sumia do painel, e a recusa da 99 ao reabrir (56101, a
 * loja fechada no app) ficava só na linha — o painel dizia "disponível, sem pausa, sem erro" com a loja fechada lá.
 *  • `reabrindo`: o canal ainda tem a pausa do Regem (`externo_id`) e a rotina vai pedir a reabertura (o erro, se veio, é de
 *    uma tentativa que se repete);
 *  • `conferindo` (INT-R1-72): a resposta da pausa se perdeu (a marca é de TENTATIVA) — a rotina confere no canal se a
 *    pausa do Regem ficou lá antes de reabrir; até concluir, o painel não diz "reaberta" (o erro, se veio, diz por quê);
 *  • `erro`: o canal recusou a reabertura de vez — a pausa do Regem continua lá;
 *  • `reaberta`: o canal confirmou (só nos primeiros minutos: depois é só "sem pausa").
 * A pausa que o canal recusou (nunca pausou lá: sem `externo_id`) não tem reabertura a mostrar.
 */
export type ReaberturaNoCanal = { situacao: 'reabrindo' | 'conferindo' | 'reaberta' | 'erro'; erro: string | null };

/** Por quanto tempo a confirmação da reabertura ainda aparece (o painel relê a cada 15 s). */
export const CONFIRMACAO_DA_REABERTURA_MS = 10 * 60_000;

export function reaberturaDaLinha(row: any, agora: Date = new Date()): ReaberturaNoCanal | null {
  if (!row || (row.canal !== 'ifood' && row.canal !== 'food99') || linhaVigente(row, agora)) return null;
  const s = row.externo_situacao ?? row.externoSituacao ?? null;
  const id = row.externo_id ?? row.externoId ?? null;
  const escrito = row.externo_erro ?? row.externoErro ?? null;
  // ERR-1939: o texto da conferência é da PAUSA que acabou ("feche a loja no Gestor de Pedidos"), não da reabertura — aqui ele
  // mandaria a equipe fazer o contrário. Ele fica na linha até a rotina reabrir o canal e escrever o resultado dela.
  const erro = s === 'aplicada' || ehTextoDaConferencia(escrito) ? null : escrito;
  if (s === 'reaberta') {
    const em = new Date((row.updated_at ?? row.updatedAt ?? 0) as any).getTime();
    return Number.isFinite(em) && agora.getTime() - em <= CONFIRMACAO_DA_REABERTURA_MS ? { situacao: 'reaberta', erro: null } : null;
  }
  if (!id) return null;
  if (s === 'erro') return { situacao: 'erro', erro: erro ?? 'O canal não reabriu.' };
  if (tentativaDaMarca(id)) return { situacao: 'conferindo', erro };
  return { situacao: 'reabrindo', erro };
}

/** A pausa de um canal como a API devolve (só quando vale AGORA). */
export type PausaVigente = {
  canal: CanalDaPausa;
  unidadeId: string | null;
  ate: string; // ISO
  motivo: string | null;
  motivoTexto: string | null;
  rotulo: string;
  frase: string;
  volta: { hora: string; amanha: boolean; texto: string };
  pausadoEm: string | null;
  pausadoPorNome: string | null;
  /** Só no iFood e na 99 (F5): a pausa no canal — pedida, pausada lá, ou o erro. */
  externo?: ExternoDaPausa;
  /**
   * Só na 99: a pausa é "até o fim do dia" (a modalidade gravada, mig 540; a linha antiga, pelo fim de 23:59:00). O fim
   * agora é a hora em que a loja fecha (ERR-1849) — a tela e o KDS não reconhecem mais pela hora.
   */
  fimDoDia?: boolean;
};

/** A pausa da 99 da linha é "até o fim do dia"? A modalidade gravada; sem ela (a linha antiga), o fim de 23:59:00. */
export function ehPausaDoFimDoDiaDa99(row: any): boolean {
  const m = modalidadeDaLinha99(row);
  return m ? m === 'fim_do_dia' : row?.ate != null && ehFimDoDiaDa99(new Date(row.ate));
}

const iso =(v: unknown): string | null => (v == null ? null : new Date(v as any).toISOString());

/** A linha do banco vale como pausa agora? (o `ate` no futuro) */
export function linhaVigente(row: { ate?: unknown } | null | undefined, agora: Date = new Date()): boolean {
  return !!row?.ate && new Date(row.ate as any).getTime() > agora.getTime();
}

/** A linha (com os nomes do banco ou do Drizzle) como `PausaVigente`; null se não vale agora. */
export function pausaDaLinha(row: any, agora: Date = new Date()): PausaVigente | null {
  if (!row || !linhaVigente(row, agora)) return null;
  const ate = new Date(row.ate);
  const motivo = row.motivo ?? null;
  const texto = row.motivoTexto ?? row.motivo_texto ?? null;
  return {
    canal: row.canal,
    unidadeId: row.unidadeId ?? row.unidade_id ?? null,
    ate: ate.toISOString(),
    motivo,
    motivoTexto: texto,
    rotulo: rotuloDoMotivo(motivo, texto),
    frase: fraseDoMotivo(motivo, texto),
    volta: voltaDaPausa(ate, agora),
    pausadoEm: iso(row.pausadoEm ?? row.pausado_em),
    pausadoPorNome: row.pausadoPorNome ?? row.pausado_por_nome ?? null,
    ...(row.canal === 'ifood' || row.canal === 'food99' ? { externo: externoDaLinha(row) } : {}),
    ...(row.canal === 'food99' ? { fimDoDia: ehPausaDoFimDoDiaDa99(row) } : {}),
  };
}

const logger = new Logger('PausaDoCanal');
let avisouSemTabela = false;

/**
 * A pausa que vale AGORA para um canal de uma loja: a da própria loja ou a da empresa toda (`unidade_id` nulo — V4).
 * Com as duas, vale a que termina por último. Banco sem a 392 (servidor de loja ainda sem a atualização): sem pausa, com
 * aviso no log uma vez — o cardápio online não pode cair por isso.
 */
export async function pausaVigenteDoCanal(
  db: { execute: (q: any) => Promise<any> },
  tenantId: string,
  unidadeId: string | null | undefined,
  canal: CanalDaPausa,
  agora: Date = new Date(),
): Promise<PausaVigente | null> {
  try {
    const r: any = await db.execute(sql`
      select canal, unidade_id, ate, motivo, motivo_texto, pausado_em, pausado_por_nome
        from pausa_canal
       where tenant_id = ${tenantId}::uuid and canal = ${canal} and ate > ${agora.toISOString()}::timestamptz
         and (unidade_id is null or unidade_id = ${unidadeId ?? null}::uuid)
       order by ate desc
       limit 1`);
    return pausaDaLinha((r.rows ?? r)[0], agora);
  } catch (e: any) {
    if (e?.code === '42P01') {
      if (!avisouSemTabela) logger.warn('pausa_canal não existe neste banco (falta a migration 392): o canal segue aberto');
      avisouSemTabela = true;
      return null;
    }
    throw e;
  }
}

/**
 * QUEM JÁ ESTAVA MONTANDO O PEDIDO quando a loja pausou termina até 10 minutos depois (o dono, 02/01/2027: "os clientes que já
 * tinham iniciado seus pedidos, tudo bem terminarem"). É o prazo e a régua do fechamento pelo horário (`terminaDepoisDoFechamento`):
 * algum item entrou na hora ANTES da pausa. Quem começa depois dela não entra. Estender a pausa não abre prazo novo.
 */
export function prazoDepoisDaPausa(
  pausa: Pick<PausaVigente, 'pausadoEm'> | null | undefined,
  agora: Date = new Date(),
): { pausouEm: Date; ate: Date } | null {
  const pausouEm = new Date(pausa?.pausadoEm ?? NaN);
  if (!Number.isFinite(pausouEm.getTime())) return null;
  const ate = new Date(pausouEm.getTime() + TOLERANCIA_DO_FECHAMENTO_MIN * 60_000);
  return agora.getTime() < ate.getTime() ? { pausouEm, ate } : null;
}

/** O pedido termina apesar da pausa? `itensEm`: quando cada item entrou (o carrinho do atendente ou a sacola do cardápio). */
export function terminaDepoisDaPausa(
  pausa: Pick<PausaVigente, 'pausadoEm'> | null | undefined,
  itensEm: readonly (Date | string | null | undefined)[] | null | undefined,
  agora: Date = new Date(),
): { pausouEm: Date; ate: Date } | null {
  const prazo = prazoDepoisDaPausa(pausa, agora);
  return prazo && terminaDepoisDoFechamento(prazo.pausouEm, itensEm) ? prazo : null;
}

/**
 * Quando os itens da SACOLA do cardápio online entraram. A página manda há quantos segundos foi cada um, e não a hora: o relógio do
 * celular do cliente pode estar errado. Só ela sabe disso, e o que ela diz vale apenas para o prazo da pausa (o pior caso é um pedido a
 * mais nos 10 minutos). Número torto fica de fora; sem nenhum, a pausa recusa como sempre.
 */
export function entradasDaSacola(haSegundos: unknown, agora: Date = new Date()): Date[] {
  if (!Array.isArray(haSegundos)) return [];
  return haSegundos
    .slice(0, 100)
    .filter((s): s is number => typeof s === 'number' && Number.isFinite(s) && s >= 0 && s <= 86_400)
    .map((s) => new Date(agora.getTime() - Math.round(s) * 1000));
}

/**
 * O texto da recusa do pedido durante a pausa (o cardápio, o atendente e o servidor usam o MESMO): o motivo e a volta.
 * Sem o destaque do WhatsApp — sai em mensagem de erro e no aviso do cardápio.
 */
export function textoDaRecusa(p: Pick<PausaVigente, 'frase'> & { volta: Pick<PausaVigente['volta'], 'texto'> }): string {
  return `Pedidos pausados agora: ${p.frase.replace(/\*/g, '').replace(/^./, (c) => c.toLowerCase())}. Voltamos ${p.volta.texto}.`;
}
