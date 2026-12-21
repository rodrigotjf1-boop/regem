import { areaDoAviso } from './mister-areas';

// QUANDO O MISTER PODE FALAR COM CADA PESSOA (AG2, passo 1; mig 595). Regras puras, que o código cumpre e a IA não muda.
//
//  • O HORÁRIO DE FICAR QUIETO (trava 4 do plano): segura e entrega no fim. Quem decide o horário é a pessoa; nasce sem.
//    Furam o silêncio só os avisos obrigatórios da lista curta `FURAM_O_SILENCIO`. Os outros obrigatórios (acesso encerrado,
//    certificado, chave de IA) esperam o fim dele. O que tem HORA MARCADA pela própria pessoa (o lembrete, a regra "às 23h")
//    sai na hora: foi ela quem marcou.
//  • "NÃO ME MANDE ISSO" (o caso, o tipo só hoje, ou a área inteira): não vai ao WhatsApp e continua na tela. Nunca cala o
//    aviso obrigatório: esse, só PARAR AVISOS tira do WhatsApp.

/** O horário de ficar quieto de uma pessoa, no fuso da operação. */
export interface Quieto {
  das: string;
  as: string;
}
export const QUIETO_SUGERIDO: Quieto = { das: '22:00', as: '07:00' };

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutos = (h: string): number => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const DIA_MIN = 24 * 60;

/** O que está gravado vira um horário que vale, ou null (sem horário, ou estragado: ninguém fica calado por engano). */
export function lerQuieto(das: unknown, as: unknown): Quieto | null {
  const d = String(das ?? '');
  const a = String(as ?? '');
  return HORA.test(d) && HORA.test(a) && d !== a ? { das: d, as: a } : null;
}

/** A hora 'HH:MM' cai dentro do horário de ficar quieto? O fim não conta: às 07:00 ele já pode falar. */
export function estaQuieto(q: Quieto | null, hora: string): boolean {
  if (!q || !HORA.test(hora)) return false;
  const [d, a, h] = [minutos(q.das), minutos(q.as), minutos(hora)];
  return d < a ? h >= d && h < a : h >= d || h < a;
}

/** Quantos minutos o horário de ficar quieto dura. */
export const duracaoDoQuieto = (q: Quieto): number => (minutos(q.as) - minutos(q.das) + DIA_MIN) % DIA_MIN;

/**
 * Quanto o relatório marcado para `hora` espera por esta pessoa: 0 fora do horário de ficar quieto; dentro dele, os minutos
 * até o fim. O período do relatório não muda (é o da hora marcada): só a entrega espera.
 */
export function esperaDoRelatorio(q: Quieto | null, hora: string): number {
  if (!q || !estaQuieto(q, hora)) return 0;
  return (minutos(q.as) - minutos(hora) + DIA_MIN) % DIA_MIN;
}

/** Há quantos minutos o horário de ficar quieto terminou (0 no minuto do fim); null enquanto ele está valendo. */
export function minutosDesdeOFim(q: Quieto, hora: string): number | null {
  if (estaQuieto(q, hora) || !HORA.test(hora)) return null;
  return (minutos(hora) - minutos(q.as) + DIA_MIN) % DIA_MIN;
}

/** Os avisos obrigatórios que furam o silêncio (5.13 do plano). Nota parada e acesso suspeito entram aqui quando existirem. */
export const FURAM_O_SILENCIO = ['servidor_sem_sinal', 'telefone_ligado'] as const;
export const furaOSilencio = (tipo: unknown): boolean => (FURAM_O_SILENCIO as readonly string[]).includes(String(tipo));

export type EscopoDoCalado = 'caso' | 'tipo' | 'area';
export interface Calado {
  escopo: EscopoDoCalado;
  alvo: string;
  ate: Date | string | null;
}

/** A ordem de calar ainda vale neste instante? */
export const aindaCala = (c: Pick<Calado, 'ate'>, agora: Date): boolean => c.ate === null || new Date(c.ate).getTime() > agora.getTime();

/** Alguma ordem viva da pessoa cala este aviso? `caso` = o id do aviso; `tipo` = o tipo dele (a área sai do tipo). */
export function estaCalado(calados: readonly Calado[], a: { tipo: string; caso?: string | null }, agora: Date): boolean {
  return calados.some(
    (c) =>
      aindaCala(c, agora) &&
      ((c.escopo === 'caso' && !!a.caso && c.alvo === a.caso) || (c.escopo === 'tipo' && c.alvo === a.tipo) || (c.escopo === 'area' && c.alvo === areaDoAviso(a.tipo))),
  );
}

/** O `resultado` da regra que esperou o horário de ficar quieto (`mister_regra_envio`): sai na mensagem do fim dele. */
export const GUARDADA_NO_SILENCIO = 'guardado: horário de ficar quieto';

/** O `assunto` no diário da mensagem única do fim do silêncio. */
export const FIM_DO_SILENCIO = 'fim_do_silencio';

export type OrdemDaPessoa = 'silencio' | 'calado';

/**
 * A ordem da pessoa que segura esta mensagem, ou null quando ela pode sair. Puro.
 *  • o calado só olha aviso e sugestão: a regra e o relatório a própria pessoa (ou o presidente) liga e desliga na tela deles;
 *  • o que tem hora marcada pela pessoa não espera o silêncio;
 *  • o obrigatório nunca é calado; espera o silêncio, menos os que furam.
 */
export function ordemQueSegura(
  p: { origem: string; assunto: string; ref?: string | null; obrigatorio?: boolean; horaMarcada?: boolean },
  da: { quieto: Quieto | null; calados: readonly Calado[] },
  agora: { instante: Date; hora: string },
): OrdemDaPessoa | null {
  if ((p.origem === 'aviso' || p.origem === 'sugestao') && !p.obrigatorio && estaCalado(da.calados, { tipo: p.assunto, caso: p.ref }, agora.instante)) return 'calado';
  if (p.horaMarcada || (p.obrigatorio && furaOSilencio(p.assunto))) return null;
  return estaQuieto(da.quieto, agora.hora) ? 'silencio' : null;
}
