// O PEDIDO AGENDADO (D4, 18/11/2026 — protótipo `mockups/regem-atendente-alergenos-agendado.html`, parte 2, decisões
// G1–G10 aprovadas pelo dono em 16/11 com as recomendadas; "pode" em 18/11).
//
// G1: ajuste próprio, em cima das peças da encomenda — o pedido usa a coluna `agendamento` que já existe e se distingue
//     pela `retirada_tipo = 'agendado'` (a encomenda usa 'encomenda'); a encomenda não muda para quem já usa.
// G2: o cliente escolhe o DIA e a lista das janelas de 15 min ("19:30" = chega entre 19:30 e 19:45).
// G3: entra em preparo o tempo de entrega (ou de retirada) da loja antes do horário — o mesmo número do "O quanto antes".
// G7: a pausa segura só pedido novo — o agendado já confirmado continua. Desde 02/01/2027 (ERR-2192), com a loja pausada o pedido NOVO
//     não se agenda para o atendimento em que a pausa cai, só para o seguinte: a hora da volta é uma previsão (a regra do dono de
//     02/12/2026, que o atendente já seguia). Antes, só saíam as janelas de dentro da pausa: na noite de 01/01, quatro pedidos entraram
//     pelo "Agendar" para meia hora depois da volta, e a cozinha, que era quem precisava da pausa, recebeu os quatro na hora.
// G9: o limite por janela conta só os pedidos agendados daquela janela.
// G10: valores de fábrica — antecedência de 45 min, hoje e amanhã, 4 pedidos por janela, janela fixa de 15 min.
//
// Hora de São Paulo com o deslocamento FIXO de −03:00 (o Brasil não tem horário de verão desde 2019): o checkout manda
// "AAAA-MM-DDTHH:MM" sem fuso; aqui ele vira o instante certo (a nuvem roda em UTC).

export const JANELA_MIN = 15;
export const ANTECEDENCIAS_MIN = [30, 45, 60, 90, 120] as const;
export const DIAS_A_FRENTE = [0, 1, 2, 3, 7] as const;
/** null = sem limite. */
export const LIMITES_POR_JANELA = [2, 3, 4, 6, 8, null] as const;
export const PADRAO = { antecedenciaMin: 45, dias: 1, limite: 4 as number | null };

import { aberturasDoDia, especialDaData, type DiaEspecialDoHorario } from './horario-da-data';

const OFFSET_SP = '-03:00';
const MIN = 60_000;
/** Com a loja pausada, o pedido novo só se agenda no atendimento seguinte; na que não fecha, a partir de 12 h depois da volta. */
const LONGE_DA_PAUSA = 12 * 60 * MIN;

export type HorarioDoDia = { dia?: number | string; ativo?: boolean; abre?: string; fecha?: string };
export type AjustesDoAgendado = { ativo: boolean; antecedenciaMin: number; dias: number; limite: number | null };

/** Os ajustes gravados → os de trabalho (fora da lista = o padrão). */
export function ajustesDoAgendado(cfg: any): AjustesDoAgendado {
  const ant = Number(cfg?.agendadoAntecedenciaMin);
  const dias = Number(cfg?.agendadoDias);
  const lim = cfg?.agendadoLimiteJanela;
  return {
    ativo: cfg?.agendadoAtivo === true,
    antecedenciaMin: (ANTECEDENCIAS_MIN as readonly number[]).includes(ant) ? ant : PADRAO.antecedenciaMin,
    dias: (DIAS_A_FRENTE as readonly number[]).includes(dias) ? dias : PADRAO.dias,
    limite: lim == null ? null : (LIMITES_POR_JANELA as readonly (number | null)[]).includes(Number(lim)) ? Number(lim) : PADRAO.limite,
  };
}

const p2 = (n: number) => String(n).padStart(2, '0');

/** "AAAA-MM-DDTHH:MM" (hora de São Paulo) → o instante. Fora do formato ou data inexistente = null. */
export function instanteDeSaoPaulo(diaHora: unknown): Date | null {
  const s = String(diaHora ?? '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(`${s}:00${OFFSET_SP}`);
  if (isNaN(d.getTime())) return null;
  // Confere que a data existe (30/02 vira 02/03 no Date): a volta tem de dar o mesmo texto.
  return emSaoPaulo(d).diaHora === s ? d : null;
}

/** O instante na hora de São Paulo: o dia ("AAAA-MM-DD"), a hora ("HH:MM"), "AAAA-MM-DDTHH:MM" e o dia da semana (0 = dom). */
export function emSaoPaulo(d: Date): { dia: string; hora: string; diaHora: string; semana: number } {
  const x = new Date(d.getTime() - 3 * 3600_000);
  const dia = `${x.getUTCFullYear()}-${p2(x.getUTCMonth() + 1)}-${p2(x.getUTCDate())}`;
  const hora = `${p2(x.getUTCHours())}:${p2(x.getUTCMinutes())}`;
  return { dia, hora, diaHora: `${dia}T${hora}`, semana: x.getUTCDay() };
}

/** "AAAA-MM-DD" + n dias. */
export function somarDiasAoDia(dia: string, n: number): string {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Os dias que o cliente pode escolher: hoje (São Paulo) até `dias` à frente. */
export function diasPermitidos(agora: Date, dias: number): string[] {
  const hoje = emSaoPaulo(agora).dia;
  return Array.from({ length: dias + 1 }, (_, i) => somarDiasAoDia(hoje, i));
}

/**
 * Os trechos em que a loja ATENDE no dia (de São Paulo), em instantes: os horários do próprio dia (o que vira a meia-noite
 * vai até a madrugada seguinte) e o fim de madrugada do horário de ontem que virou a meia-noite. Sem horário cadastrado =
 * o dia inteiro (a mesma regra do cardápio: sem horários, sempre aberta).
 */
export function trechosDoDia(
  horarios: HorarioDoDia[] | null | undefined,
  dia: string,
  especiais?: readonly DiaEspecialDoHorario[] | null,
): Array<{ inicio: Date; fim: Date }> {
  const em = (d: string, hhmm: string) => instanteDeSaoPaulo(`${d}T${hhmm}`)!;
  // Os dias especiais (H1, `horario-da-data.ts`): as aberturas que COMEÇAM na data são as do dia especial, senão as da
  // semana; a madrugada da abertura de ontem que virou a meia-noite continua de ontem.
  const hoje = aberturasDoDia(horarios, especiais, dia);
  if (hoje === 'dia_inteiro') return [{ inicio: em(dia, '00:00'), fim: em(somarDiasAoDia(dia, 1), '00:00') }];
  const ontem = aberturasDoDia(horarios, especiais, somarDiasAoDia(dia, -1));
  const out: Array<{ inicio: Date; fim: Date }> = [];
  for (const h of ontem === 'dia_inteiro' ? [] : ontem.filter((x) => x.fecha <= x.abre)) out.push({ inicio: em(dia, '00:00'), fim: em(dia, h.fecha) });
  for (const h of hoje) {
    const vira = h.fecha <= h.abre;
    out.push({ inicio: em(dia, h.abre), fim: vira ? em(somarDiasAoDia(dia, 1), h.fecha) : em(dia, h.fecha) });
  }
  return out.filter((t) => t.fim.getTime() > t.inicio.getTime());
}

export type Janela = {
  /** "AAAA-MM-DDTHH:MM" (São Paulo) — o valor que o checkout manda. */
  valor: string;
  hora: string;
  /** "19:30 às 19:45". */
  rotulo: string;
  ocupados: number;
  esgotada: boolean;
};

/**
 * As janelas de 15 min do dia que o cliente pode escolher (G2, G3, G7, G9):
 *  • dentro de um trecho em que a loja atende: o preparo começa no trecho (horário − tempo de preparo ≥ início) e a
 *    janela termina até o fim dele;
 *  • com a antecedência mínima a partir de agora (e nunca com o preparo já devendo ter começado);
 *  • fora da pausa: o pedido novo, só no atendimento seguinte ao da pausa; o que já estava marcado (`jaMarcado`, mudar o horário),
 *    com o preparo depois do fim dela;
 *  • a janela cheia vem `esgotada` (aparece riscada, não se escolhe).
 * `ocupacao` = quantos pedidos agendados já há em cada janela (pelo `valor`).
 *
 * O atendimento que atravessa a meia-noite é UM trecho (ERR-552): os trechos da véspera e do dia se juntam quando se
 * encostam ou se cruzam — senão a janela das 00:00 (e as primeiras da madrugada, na loja das 18h às 02h) sumia, porque o
 * preparo dela começa antes da meia-noite, no trecho do "outro dia".
 */
export function trechosContinuos(
  horarios: HorarioDoDia[] | null | undefined,
  dia: string,
  especiais?: readonly DiaEspecialDoHorario[] | null,
): Array<{ inicio: Date; fim: Date }> {
  const todos = [...trechosDoDia(horarios, somarDiasAoDia(dia, -1), especiais), ...trechosDoDia(horarios, dia, especiais)].sort(
    (a, b) => a.inicio.getTime() - b.inicio.getTime(),
  );
  const out: Array<{ inicio: Date; fim: Date }> = [];
  for (const t of todos) {
    const ult = out[out.length - 1];
    if (ult && t.inicio.getTime() <= ult.fim.getTime()) {
      if (t.fim.getTime() > ult.fim.getTime()) ult.fim = t.fim;
    } else out.push({ inicio: t.inicio, fim: t.fim });
  }
  return out;
}

export function janelasDoDia(p: {
  horarios: HorarioDoDia[] | null | undefined;
  dia: string;
  agora: Date;
  antecedenciaMin: number;
  preparoMin: number;
  limite: number | null;
  ocupacao?: Map<string, number>;
  pausaAte?: Date | null;
  /** O pedido já estava agendado e só muda de horário: a pausa não o prende no dia (G7). */
  jaMarcado?: boolean;
  /** Os dias especiais da loja, já do tipo do pedido (H1): o dia fechado não oferece janela. */
  especiais?: readonly DiaEspecialDoHorario[] | null;
}): Janela[] {
  const passo = JANELA_MIN * MIN;
  const preparo = Math.max(0, Number(p.preparoMin) || 0) * MIN;
  const minimo = p.agora.getTime() + Math.max(p.antecedenciaMin * MIN, preparo);
  const vistos = new Set<string>();
  const out: Janela[] = [];
  for (const t of trechosContinuos(p.horarios, p.dia, p.especiais)) {
    let ini = Math.max(t.inicio.getTime() + preparo, minimo);
    if (p.pausaAte) {
      // O atendimento em que a pausa cai. A loja que não fecha tem um só, sem fim: ali, só depois de `LONGE_DA_PAUSA`.
      const nestaPausa = !p.jaMarcado && t.inicio.getTime() < p.pausaAte.getTime();
      ini = Math.max(ini, p.pausaAte.getTime() + (nestaPausa ? LONGE_DA_PAUSA : 0) + preparo);
    }
    ini = Math.ceil(ini / passo) * passo; // na grade de 15 min (São Paulo tem deslocamento de horas inteiras)
    for (let x = ini; x + passo <= t.fim.getTime(); x += passo) {
      const sp = emSaoPaulo(new Date(x));
      if (sp.dia !== p.dia || vistos.has(sp.diaHora)) continue;
      vistos.add(sp.diaHora);
      const ocupados = p.ocupacao?.get(sp.diaHora) ?? 0;
      out.push({
        valor: sp.diaHora,
        hora: sp.hora,
        rotulo: `${sp.hora} às ${emSaoPaulo(new Date(x + passo)).hora}`,
        ocupados,
        esgotada: p.limite != null && ocupados >= p.limite,
      });
    }
  }
  return out.sort((a, b) => a.valor.localeCompare(b.valor));
}

/** As duas janelas livres mais perto da pedida (o atendente oferece estas quando a pedida encheu). */
export function janelasMaisPerto(janelas: Janela[], valor: string, n = 2): Janela[] {
  const alvo = instanteDeSaoPaulo(valor)?.getTime() ?? 0;
  return janelas
    .filter((j) => !j.esgotada && j.valor !== valor)
    .sort((a, b) => Math.abs(instanteDeSaoPaulo(a.valor)!.getTime() - alvo) - Math.abs(instanteDeSaoPaulo(b.valor)!.getTime() - alvo))
    .slice(0, n)
    .sort((a, b) => a.valor.localeCompare(b.valor));
}

export type ConferenciaDoHorario =
  | { ok: true; janela: Janela; instante: Date }
  | { ok: false; motivo: 'desligado' | 'formato' | 'dia' | 'fora' | 'esgotada'; mensagem: string; sugestoes: Janela[] };

/**
 * Confere o horário pedido (o servidor confere tudo de novo — a tela só ajuda): ligado, no formato, no dia permitido,
 * numa janela oferecida e não esgotada. A mensagem vai ao cliente; as sugestões são as livres mais perto.
 */
export function conferirHorario(p: {
  ajustes: AjustesDoAgendado;
  valor: unknown;
  horarios: HorarioDoDia[] | null | undefined;
  agora: Date;
  preparoMin: number;
  ocupacao?: Map<string, number>;
  pausaAte?: Date | null;
  /** O pedido já estava agendado e só muda de horário (G7). */
  jaMarcado?: boolean;
  especiais?: readonly DiaEspecialDoHorario[] | null;
}): ConferenciaDoHorario {
  const nao = (motivo: Extract<ConferenciaDoHorario, { ok: false }>['motivo'], mensagem: string, sugestoes: Janela[] = []) =>
    ({ ok: false, motivo, mensagem, sugestoes }) as const;
  if (!p.ajustes.ativo) return nao('desligado', 'Esta loja não aceita pedido agendado.');
  const instante = instanteDeSaoPaulo(p.valor);
  if (!instante) return nao('formato', 'Escolha o dia e o horário do pedido agendado.');
  const valor = String(p.valor);
  const dia = valor.slice(0, 10);
  if (!diasPermitidos(p.agora, p.ajustes.dias).includes(dia))
    return nao('dia', p.ajustes.dias === 0 ? 'O pedido agendado vale só para hoje.' : `O pedido agendado vale até ${p.ajustes.dias === 1 ? 'amanhã' : `${p.ajustes.dias} dias à frente`}.`);
  const janelas = janelasDoDia({
    horarios: p.horarios,
    dia,
    agora: p.agora,
    antecedenciaMin: p.ajustes.antecedenciaMin,
    preparoMin: p.preparoMin,
    limite: p.ajustes.limite,
    ocupacao: p.ocupacao,
    pausaAte: p.pausaAte,
    jaMarcado: p.jaMarcado,
    especiais: p.especiais,
  });
  // O dia especial fechado (H1): a recusa diz o porquê — "No dia 25/12 (Natal) a loja está fechada."
  const especial = especialDaData(p.especiais, dia);
  if (!janelas.length && especial?.funcionamento === 'fechada')
    return nao('fora', `No dia ${dia.slice(8, 10)}/${dia.slice(5, 7)} (${especial.nome}) a loja está fechada. Escolha outro dia.`);
  const j = janelas.find((x) => x.valor === valor);
  if (!j && !janelas.length && p.pausaAte && !p.jaMarcado)
    return nao('fora', 'Os pedidos estão pausados agora, e não dá para agendar para este horário. Escolha outro dia ou espere a loja voltar.');
  if (!j) return nao('fora', `O horário das ${valor.slice(11)} não está disponível. Escolha outro.`, janelasMaisPerto(janelas, valor));
  if (j.esgotada) return nao('esgotada', `O horário das ${j.hora} já encheu. Escolha outro.`, janelasMaisPerto(janelas, valor));
  return { ok: true, janela: j, instante };
}

const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const SEMANA_POR_EXTENSO = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/**
 * Como o horário agendado aparece para o cliente: "hoje, 19:30", "amanhã (sexta), 19:30" ou "sáb 22/11, 19:30", com a hora
 * e o fim da janela ("19:45"). O "amanhã" leva o dia da semana (o dono, 03/12/2026 — a 11ª rodada da avaliação, B11: o
 * cliente disse "sexta" e o resumo dizia só "amanhã"; a juíza achou confuso). O `horarioDoTexto` lê de volta: "amanhã" vence.
 */
export function quandoDoAgendado(agendamento: Date, agora: Date = new Date()): { texto: string; hora: string; ate: string } {
  const sp = emSaoPaulo(agendamento);
  const hoje = emSaoPaulo(agora).dia;
  const ate = emSaoPaulo(new Date(agendamento.getTime() + JANELA_MIN * MIN)).hora;
  const dia =
    sp.dia === hoje
      ? 'hoje'
      : sp.dia === somarDiasAoDia(hoje, 1)
        ? `amanhã (${SEMANA_POR_EXTENSO[sp.semana]})`
        : `${SEMANA[sp.semana]} ${sp.dia.slice(8, 10)}/${sp.dia.slice(5, 7)}`;
  return { texto: `${dia}, ${sp.hora}`, hora: sp.hora, ate };
}

/**
 * A hora em que a cozinha começa, dita logo depois do horário do pedido: "hoje às 18:50", "amanhã às 10:25" (sem repetir o dia
 * da semana que o horário do pedido acabou de dizer) ou "sáb 21/11 às 19:00".
 */
export function quandoDaCozinha(comeca: Date, agora: Date = new Date()): string {
  return quandoDoAgendado(comeca, agora).texto.replace(/ \([^)]*\)/, '').replace(', ', ' às ');
}

/**
 * O horário como opção para o cliente tocar no WhatsApp (D4c) — "Hoje 19:30", "Amanhã 12:00" ou "22/11 12:00" —, que o
 * `horarioDoTexto` lê de volta. `valor` = "AAAA-MM-DDTHH:MM" de São Paulo.
 */
export function rotuloDaJanela(valor: string, agora: Date = new Date()): string {
  const dia = String(valor).slice(0, 10);
  const hora = String(valor).slice(11, 16);
  // A hora de 01 a 11 leva "da manhã" (a 8ª rodada da avaliação, 03/12/2026 — B11, ERR-1249): o rótulo é o que o atendente
  // oferece e manda de volta, e "Amanhã 10:45" voltava como "10:45 ou 22:45?" — a dúvida que o próprio Regem criava, com o
  // cliente já tendo escolhido. Com o período, a leitura de volta é uma só.
  const hh = Number(hora.slice(0, 2));
  const periodo = hh >= 1 && hh <= 11 ? ' da manhã' : '';
  const hoje = emSaoPaulo(agora).dia;
  if (dia === hoje) return `Hoje ${hora}${periodo}`;
  if (dia === somarDiasAoDia(hoje, 1)) return `Amanhã ${hora}${periodo}`;
  return `${dia.slice(8, 10)}/${dia.slice(5, 7)} ${hora}${periodo}`;
}

const sem = (s: unknown) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();

/**
 * O horário que o cliente disse, lido: o dia, a hora e o minuto, e o quanto ele disse da parte do dia. `periodo` = disse
 * "da manhã" ou "da tarde/da noite" (a hora já vem certa); `zeroNaFrente` = escreveu "08:00" (a hora como escrita vale
 * primeiro). Sem nenhum dos dois, "8 horas" pode ser 08:00 ou 20:00 (regra do dono, 28/11/2026).
 */
type HorarioLido = { dia: string; hh: number; mm: number; periodo: boolean; zeroNaFrente: boolean; diaDito: boolean };

// A hora POR EXTENSO (teste do dono, 29/11/2026: o áudio "para retirar às onze e meia" chega escrito assim): as palavras
// viram números ANTES da leitura de sempre — "onze e meia" = "11:30", "às oito" = "às 8", "oito horas" = "8 horas",
// "quinze para as oito" = "7:45". Os compostos vêm antes dos simples ("vinte e uma" antes de "vinte").
const HORA_POR_EXTENSO: ReadonlyArray<readonly [string, number]> = [
  ['vinte e tres', 23], ['vinte e duas', 22], ['vinte e dois', 22], ['vinte e uma', 21], ['vinte e um', 21],
  ['dezenove', 19], ['dezoito', 18], ['dezessete', 17], ['dezesseis', 16], ['quinze', 15], ['quatorze', 14], ['catorze', 14],
  ['treze', 13], ['doze', 12], ['onze', 11], ['dez', 10], ['nove', 9], ['oito', 8], ['sete', 7], ['seis', 6], ['cinco', 5],
  ['quatro', 4], ['tres', 3], ['duas', 2], ['dois', 2], ['uma', 1], ['um', 1], ['vinte', 20],
];
const MINUTO_POR_EXTENSO: ReadonlyArray<readonly [string, number]> = [
  ['cinquenta e cinco', 55], ['quarenta e cinco', 45], ['trinta e cinco', 35], ['vinte e cinco', 25], ['cinquenta', 50],
  ['quarenta', 40], ['trinta', 30], ['vinte', 20], ['quinze', 15], ['dez', 10], ['cinco', 5], ['meia', 30],
];
const HORAS_ALT = HORA_POR_EXTENSO.map(([w]) => w).join('|');
const MINUTOS_ALT = MINUTO_POR_EXTENSO.map(([w]) => w).join('|');
const numeroDaHora = (w: string): number => HORA_POR_EXTENSO.find(([p]) => p === w)?.[1] ?? Number(w);
const numeroDoMinuto = (w: string): number => MINUTO_POR_EXTENSO.find(([p]) => p === w)?.[1] ?? Number(w);
const RE_PARA_AS = new RegExp(`\\b(${MINUTOS_ALT}) (?:para|pra|pras) (?:as )?(${HORAS_ALT}|\\d{1,2})\\b`);
const RE_HORA_E_MINUTO = new RegExp(`\\b(${HORAS_ALT}|\\d{1,2}) e (${MINUTOS_ALT})\\b`);
const RE_DEPOIS_DO_AS = new RegExp(`\\b(as|pras|pelas|para as|ate as|a partir das) (${HORAS_ALT})\\b`);
const RE_ANTES_DO_PERIODO = new RegExp(`\\b(${HORAS_ALT}) (?=horas?\\b|(?:da|de|pela) (?:manha|tarde|noite|madrugada)\\b)`);
// O DIA DA SEMANA dito (a avaliação do atendente, 02/12/2026 — B11: "quinta às 10:00" virava hoje às 10:00, que já tinha
// passado, e o atendente ofereceu 22:30). Sem acento, como sai do `sem`; "-feira" é opcional.
const DIAS_DA_SEMANA = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'] as const;
const RE_DIA_DA_SEMANA = new RegExp(`\\b(${DIAS_DA_SEMANA.join('|')})(?:[\\s-]?feira)?\\b`);
const RE_SO_A_HORA = new RegExp(`(^|\\b(?:hoje|amanha|depois de amanha|${DIAS_DA_SEMANA.join('|')}) )(${HORAS_ALT})$`);

/**
 * O dia do dia da semana dito ("quinta", "sábado", "segunda-feira"): o PRÓXIMO a partir de hoje. O próprio dia de hoje vale
 * hoje (o servidor confere se a janela ainda serve), e "que vem" / "próxima" no mesmo dia da semana, o da semana seguinte.
 */
function diaPeloDiaDaSemana(t: string, hoje: string, semanaDeHoje: number): string | null {
  const m = RE_DIA_DA_SEMANA.exec(t);
  if (!m) return null;
  const alvo = DIAS_DA_SEMANA.indexOf(m[1] as (typeof DIAS_DA_SEMANA)[number]);
  let falta = (alvo - semanaDeHoje + 7) % 7;
  if (falta === 0 && /\b(?:que vem|proxim[ao])\b/.test(t)) falta = 7;
  return somarDiasAoDia(hoje, falta);
}

/** As palavras da hora → números ("onze e meia" → "11:30"), no texto já sem acento e em minúsculas. */
export function horaPorExtenso(t: string): string {
  let s = t;
  const p2h = (h: number, m: number) => `${h}:${p2(m)}`;
  s = s.replace(RE_PARA_AS, (_x, min: string, hora: string) => {
    const h = numeroDaHora(hora);
    return p2h(h > 1 ? h - 1 : 12, 60 - numeroDoMinuto(min));
  });
  s = s.replace(RE_HORA_E_MINUTO, (x, hora: string, min: string) => {
    const h = numeroDaHora(hora);
    return h >= 0 && h <= 23 ? p2h(h, numeroDoMinuto(min)) : x;
  });
  s = s.replace(RE_DEPOIS_DO_AS, (_x, antes: string, hora: string) => `${antes} ${numeroDaHora(hora)}`);
  s = s.replace(RE_ANTES_DO_PERIODO, (_x, hora: string) => `${numeroDaHora(hora)} `);
  s = s.replace(RE_SO_A_HORA, (_x, antes: string, hora: string) => `${antes}${numeroDaHora(hora)}h`);
  return s;
}

function lerHorario(texto: unknown, agora: Date): HorarioLido | { tirar: true } | null {
  const t0 = sem(texto);
  if (!t0) return null;
  if (/^(tirar|sem agendar|nao agendar|o quanto antes|quanto antes|agora|cancelar agendamento|desmarcar)$/.test(t0)) return { tirar: true };
  let hh: number;
  let mm: number;
  let zeroNaFrente = false;
  let periodo = false;
  // Meio-dia e meia-noite ANTES das palavras ("meia" é também o minuto de "onze e meia").
  const meioDia = /\bmeio[\s-]?dia\b/.test(t0);
  const meiaNoite = /\bmeia[\s-]?noite\b/.test(t0);
  const t = meioDia || meiaNoite ? t0 : horaPorExtenso(t0);
  if (meioDia || meiaNoite) {
    hh = meioDia ? 12 : 0;
    mm = /\b(?:dia|noite) e meia\b/.test(t) ? 30 : 0;
    periodo = true;
  } else {
    // "19:30", "19h30", "19h" · "20 horas" · "8 da noite" · "às 8" (sem ":" nem "h" depois — esses são os de cima) ·
    // "8 e meia".
    const h =
      /(\d{1,2})\s*(?::|h)\s*(\d{2})?|(\d{1,2})\s*horas?|(\d{1,2})(?=\s+(?:da|de|a|pela)\s+(?:manha|tarde|noite|madrugada))|\b(?:as|pras|pelas|para as)\s+(\d{1,2})\b(?!\s*[/:h])|(\d{1,2})(?=\s+e\s+meia\b)/.exec(
        t,
      );
    if (!h) return null;
    const hora = String(h[1] ?? h[3] ?? h[4] ?? h[5] ?? h[6] ?? '');
    hh = Number(hora);
    mm = Number(h[2] ?? 0);
    zeroNaFrente = hora.length === 2 && hora.startsWith('0');
    if (!h[2] && /\be meia\b/.test(t)) mm = 30;
    // "1 da madrugada" é 01:00 (a loja que atende até as 3): vale como "da manhã".
    const manha = /\b(?:da|de|pela) (?:manha|madrugada)\b|\d\s*am\b/.test(t);
    const noite = /\b(?:da|de|a|pela) (?:tarde|noite)\b|\d\s*pm\b/.test(t);
    if (noite && hh >= 1 && hh <= 11) hh += 12;
    periodo = manha || noite;
  }
  if (!(hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59)) return null;
  const { dia: hoje, semana } = emSaoPaulo(agora);
  let dia = hoje;
  let diaDito = true;
  if (/depois de amanha/.test(t)) dia = somarDiasAoDia(hoje, 2);
  else if (/amanha/.test(t)) dia = somarDiasAoDia(hoje, 1);
  else {
    const d = /(\d{1,2})\/(\d{1,2})/.exec(t);
    if (d) {
      const ano = Number(hoje.slice(0, 4));
      const cand = `${ano}-${p2(Number(d[2]))}-${p2(Number(d[1]))}`;
      dia = cand < hoje ? `${ano + 1}${cand.slice(4)}` : cand;
    } else {
      const daSemana = diaPeloDiaDaSemana(t, hoje, semana);
      dia = daSemana ?? hoje;
      diaDito = daSemana != null || /\bhoje\b|\bn?es[ts]a (?:tarde|noite|madrugada)\b/.test(t);
    }
  }
  // A MADRUGADA dita com o período ("meia-noite", "1 da madrugada", "2 da manhã") que já passou hoje é a que VEM — a da
  // noite de hoje, que no calendário é amanhã (a loja que atende até as 3). O "00h30" é uma leitura só, e segue a mesma
  // regra. Sem o período ("às 2"), as leituras e o horário de atendimento decidem (`queVem`).
  if (dia === hoje && (periodo || hh === 0) && hh <= 5) {
    const hojeNaHora = instanteDeSaoPaulo(`${dia}T${p2(hh)}:${p2(mm)}`);
    if (hojeNaHora && hojeNaHora.getTime() <= agora.getTime()) dia = somarDiasAoDia(hoje, 1);
  }
  return { dia, hh, mm, periodo, zeroNaFrente, diaDito };
}

/**
 * O horário que o cliente disse ao atendente (D4c) → "AAAA-MM-DDTHH:MM" de São Paulo, ou `{ tirar: true }` ("o quanto
 * antes", "sem agendar"), ou null quando não dá para entender. Aceita "19:30", "19h30", "19h", "hoje 19:30", "amanhã às
 * 20h", "depois de amanhã 19:00", "dd/mm 19:30", "quinta 10:00" (o próximo dia da semana), "8 da noite", "às 8", "8 e meia"
 * e "meio-dia". Sem dia: hoje (o servidor
 * confere se a janela ainda serve). É a hora COMO FOI DITA: "8 horas" dá 08:00 — quem escolhe entre 08:00 e 20:00 pelo
 * horário de atendimento da loja é `leiturasDoHorario` + `escolherPeloAtendimento`.
 */
export function horarioDoTexto(texto: unknown, agora: Date = new Date()): { valor: string } | { tirar: true } | null {
  const l = lerHorario(texto, agora);
  if (!l || 'tirar' in l) return l;
  return { valor: `${l.dia}T${p2(l.hh)}:${p2(l.mm)}` };
}

/**
 * As LEITURAS possíveis do horário dito (regra do dono, 28/11/2026: "quando o cliente falar 'agendar para as 8 horas', já
 * entender que é dentro do horário de atendimento… nem todo usuário usa o termo 20 horas"). Hora de 1 a 11 sem "da manhã"
 * nem "da noite": a hora como veio e 12 horas depois ("8 horas" → 08:00 e 20:00). `preferePrimeira` = o cliente escreveu
 * "08:00" (com o zero): se as duas servirem, vale a escrita; sem o zero, as duas servindo, pergunta-se. `queVem` = a
 * madrugada que já passou hoje, na noite que vem ("às 2" dito às 22:40 numa loja que atende até as 3 — C11 da rodada das 22h35
 * de 31/12/2026): só vale quando nenhuma leitura de hoje serve (`escolherPeloAtendimento`).
 */
export function leiturasDoHorario(
  texto: unknown,
  agora: Date = new Date(),
): { leituras: string[]; preferePrimeira: boolean; queVem?: string } | { tirar: true } | null {
  const l = lerHorario(texto, agora);
  if (!l || 'tirar' in l) return l;
  const valor = (hh: number, dia = l.dia) => `${dia}T${p2(hh)}:${p2(l.mm)}`;
  if (l.periodo || l.hh < 1 || l.hh > 11) return { leituras: [valor(l.hh)], preferePrimeira: true };
  const passou = l.hh <= 5 && l.dia === emSaoPaulo(agora).dia && instanteDeSaoPaulo(valor(l.hh))!.getTime() <= agora.getTime();
  return {
    leituras: [valor(l.hh), valor(l.hh + 12)],
    preferePrimeira: l.zeroNaFrente,
    ...(passou ? { queVem: valor(l.hh, somarDiasAoDia(l.dia, 1)) } : {}),
  };
}

/**
 * MUDAR A HORA DE UM PEDIDO JÁ AGENDADO, dita sem o dia ("pode ser às 20h30", "meia hora depois" que a IA manda como "02h15"): o
 * dia é o DO PEDIDO, nunca hoje (C11 da rodada das 22h35 de 31/12/2026). O pedido de amanhã às 20:00 mudado para "20h30" ia
 * para hoje, e o da 01:45 mudado para "02h15" caía na madrugada que já passou. Vale o dia em que a hora fica mais perto do horário
 * marcado (o das 23:45 mudado para "00h15" é o dia seguinte), sempre por vir. Devolve o texto com o dia na frente ("01/01 …");
 * com o dia dito, sem hora ou sem opção por vir, como veio.
 */
export function comODiaDoAgendado(texto: unknown, agendamento: Date, agora: Date = new Date()): string {
  const original = String(texto ?? '');
  const l = lerHorario(original, agora);
  if (!l || 'tirar' in l || l.diaDito) return original;
  const horas = l.periodo || l.hh < 1 || l.hh > 11 ? [l.hh] : [l.hh, l.hh + 12];
  const doPedido = emSaoPaulo(agendamento).dia;
  let melhor: { dia: string; longe: number } | null = null;
  for (const d of [0, 1, -1])
    for (const hh of horas) {
      const dia = somarDiasAoDia(doPedido, d);
      const quando = instanteDeSaoPaulo(`${dia}T${p2(hh)}:${p2(l.mm)}`)!.getTime();
      const longe = Math.abs(quando - agendamento.getTime());
      if (quando > agora.getTime() && (!melhor || longe < melhor.longe)) melhor = { dia, longe };
    }
  return melhor ? `${melhor.dia.slice(8, 10)}/${melhor.dia.slice(5, 7)} ${original}` : original;
}

/** O horário ("AAAA-MM-DDTHH:MM" de São Paulo) cai num trecho em que a loja ATENDE no dia (sem horário = o dia inteiro)? */
export function lojaAtendeNoHorario(
  horarios: HorarioDoDia[] | null | undefined,
  valor: string,
  especiais?: readonly DiaEspecialDoHorario[] | null,
): boolean {
  const inst = instanteDeSaoPaulo(valor);
  if (!inst) return false;
  const x = inst.getTime();
  return trechosContinuos(horarios, valor.slice(0, 10), especiais).some((t) => x >= t.inicio.getTime() && x < t.fim.getTime());
}

export type HorarioEscolhido = { valor: string; deOutroJeito: boolean } | { duvida: [string, string] };

/**
 * Entre as leituras do horário dito, a do HORÁRIO DE ATENDIMENTO da loja (regra do dono, 28/11/2026: "entender que é dentro
 * do horário de atendimento"). Decide-se pelo atendimento, não pela vaga (a 2ª rodada da avaliação, 02/12/2026 — B11: a loja
 * abre às 10:00; "quinta 10:00" não tinha vaga pelo preparo e a leitura das 22:00, que tinha, vencia calada — o cliente queria
 * a manhã e ouviu três vezes "só às 22:00"):
 *  • as duas no atendimento e por vir → a escrita com o zero ("08:00") ou, sem o zero, a DÚVIDA (o atendente pergunta "10 da
 *    manhã ou 22:00?") — tenham vaga as duas, uma ou nenhuma; escolhida, a recusa (se houver) traz os horários mais perto DELA;
 *  • só uma no atendimento → ela (sem vaga, é dela a recusa, com os horários livres mais perto);
 *  • nenhuma de hoje, e a madrugada que vem (`queVem`) no atendimento → ela;
 *  • nenhuma → a que serve (se alguma) ou a que cai no atendimento, a que não passou, a dita.
 * `deOutroJeito` = ficou a outra leitura (o atendente diz o horário entendido).
 */
export function escolherPeloAtendimento(p: {
  leituras: string[];
  preferePrimeira: boolean;
  queVem?: string;
  serve: (valor: string) => boolean;
  atende: (valor: string) => boolean;
  agora: Date;
}): HorarioEscolhido {
  const [primeira] = p.leituras;
  const um = (valor: string): HorarioEscolhido => ({ valor, deOutroJeito: valor !== primeira });
  if (p.leituras.length < 2) return um(primeira);
  const futuro = (v: string) => (instanteDeSaoPaulo(v)?.getTime() ?? 0) > p.agora.getTime();
  const dentro = p.leituras.filter((v) => p.atende(v) && futuro(v));
  if (dentro.length > 1) return p.preferePrimeira ? um(primeira) : { duvida: [p.leituras[0], p.leituras[1]] };
  if (dentro.length === 1) return um(dentro[0]);
  if (p.queVem && p.atende(p.queVem)) return { valor: p.queVem, deOutroJeito: false };
  const servem = p.leituras.filter((v) => p.serve(v));
  if (servem.length) return um(servem[0]);
  return um(p.leituras.find((v) => p.atende(v)) ?? p.leituras.find(futuro) ?? primeira);
}

/** Quando o preparo começa (G3): o horário menos o tempo de entrega (ou de retirada) da loja. */
export function inicioDoPreparo(agendamento: Date, preparoMin: number): Date {
  return new Date(agendamento.getTime() - Math.max(0, Number(preparoMin) || 0) * MIN);
}

/** O tempo de preparo do tipo (G3): retirada/local = o de retirada; entrega = o de entrega (padrão 40 e 20). */
export function preparoDoTipo(cfg: any, tipo: unknown): number {
  const t = String(tipo ?? '');
  const n = t === 'retirada' || t === 'local' ? Number(cfg?.tempoRetiradaMin) : Number(cfg?.tempoEntregaMin);
  return Number.isFinite(n) && n > 0 ? n : t === 'retirada' || t === 'local' ? 20 : 40;
}

/**
 * O PEDIDO AGENDADO na consulta de pedidos do atendente (a avaliação do atendente, 02/12/2026 — C11): aceito pela loja, ele
 * fica "confirmado" horas antes de a cozinha começar, e a consulta dizia "EM PRODUÇÃO" — o atendente recusava mudar o
 * horário sem tentar. Até o preparo começar (a MESMA conta do `situacaoDoAgendado` do cardápio: o horário menos o preparo do
 * tipo) diz que está agendado, quando a cozinha começa e que o horário ainda muda; depois, em produção. Null = não é um
 * agendado por acontecer (ou ainda espera o Pix): vale o texto de sempre.
 */
export function situacaoDoAgendadoParaOAtendente(
  p: { status: string; statusPagamento?: string | null; tipo?: string | null; retiradaTipo?: string | null; agendamento?: Date | string | null },
  cfg: any,
  agora: Date = new Date(),
): string | null {
  if (p.retiradaTipo !== 'agendado' || !p.agendamento || !['novo', 'confirmado'].includes(p.status)) return null;
  if (p.status === 'novo' && p.statusPagamento === 'aguardando') return null;
  const ag = new Date(p.agendamento);
  if (isNaN(ag.getTime())) return null;
  const quando = quandoDoAgendado(ag, agora).texto;
  const comeca = inicioDoPreparo(ag, preparoDoTipo(cfg, p.tipo));
  if (agora.getTime() >= comeca.getTime())
    return p.status === 'confirmado' ? `Seu pedido agendado para ${quando} está EM PRODUÇÃO. 👨‍🍳` : `Seu pedido agendado para ${quando} entra em preparo já já.`;
  const aceito = p.status === 'confirmado' ? ' e a loja já aceitou' : '';
  const cozinha = quandoDaCozinha(comeca, agora);
  return `Seu pedido está AGENDADO para ${quando}${aceito}. Ainda não está em produção: a cozinha começa ${cozinha}, e até lá o horário pode mudar.`;
}
