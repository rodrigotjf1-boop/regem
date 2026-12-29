import { aberturaDeAgora, type DiaEspecialDoHorario, especiaisDoTipo } from '../../../common/horario-da-data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// FOI QUEDA DE LUZ? (Manutenção, M3; protótipo `mockups/regem-manutencao-preventiva.html`, MT-8). Funções puras.
//
// O QUE SE SABE é só isto: o servidor da loja parou de dar sinal e, depois, voltou. Quem dá o sinal é a batida dele (`edge_status`), que já
// existe; aqui não nasce outro vigia. Por isso:
//  • É PERGUNTA, NUNCA AFIRMAÇÃO. A internet que cai apaga o sinal do mesmo jeito.
//  • UMA PERGUNTA POR QUEDA: a queda é o último sinal de um servidor. Lida de novo, é a mesma; duas quedas na mesma noite têm dois últimos
//    sinais, e são duas perguntas.
//  • SÓ COM A LOJA ABERTA, no horário dela ou com um caixa aberto. Fechada, desligar o computador é o normal do fim da noite.
//  • Nasce DESLIGADO, loja por loja.
//  • O NOSSO LADO TAMBÉM CAI: quando o Regem reinicia ou fica sem o banco, o sinal de todos envelhece junto. Nos minutos seguintes ninguém é
//    dado como fora do ar (`ESPERA_DEPOIS_DE_PARAR_MS`): o servidor que está de pé manda o sinal de novo nesse tempo.

/** "A partir de quanto tempo fora", em minutos. */
export const MINUTOS_FORA = [2, 5, 15] as const;
export type MinutosFora = (typeof MINUTOS_FORA)[number];
export const MINUTOS_FORA_DE_FABRICA: MinutosFora = 5;

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
/** Depois que o Regem volta, o sinal mais demorado chega em até 5 minutos (o recuo do servidor da loja). */
export const ESPERA_DEPOIS_DE_PARAR_MS = 6 * MINUTO;
/** A volta da rotina é a cada minuto; um buraco maior que este quer dizer que o nosso lado parou. */
export const BURACO_DA_ROTINA_MS = 3 * MINUTO;
/** Sem voltar em 1 hora, a pergunta sai assim mesmo: o próprio servidor pode ter queimado. */
export const PERGUNTA_SEM_A_VOLTA_MS = HORA;
/** Sem resposta em 3 dias, a pergunta sai da tela. O caso continua podendo ser aberto pela ficha do aparelho. */
export const PERGUNTA_VALE_MS = 72 * HORA;

/** O servidor está fora do ar pelo tempo que a loja escolheu. */
export const foraDoAr = (ultimoSinal: number, agora: number, minutos: number): boolean => agora - ultimoSinal >= minutos * MINUTO;

/** O nosso lado esteve parado, ou acabou de subir? Enquanto isso, ninguém é dado como fora do ar. */
export function nossoLadoParou(p: { subiuEm: number; ultimaVoltaEm: number | null; voltouEm: number | null }, agora: number): { espera: boolean; voltouEm: number } {
  const voltouEm = p.ultimaVoltaEm === null ? p.subiuEm : agora - p.ultimaVoltaEm > BURACO_DA_ROTINA_MS ? agora : (p.voltouEm ?? p.subiuEm);
  return { espera: agora - voltouEm < ESPERA_DEPOIS_DE_PARAR_MS, voltouEm };
}

export interface HorarioDaLoja {
  semana: { entrega: readonly any[]; retirada: readonly any[] };
  especiais: readonly DiaEspecialDoHorario[];
  /** Havia caixa aberto naquele instante, e ele seguiu aberto (`CAIXA_SEGUE_MS`). */
  caixaAberto: boolean;
}
/** Quem fecha o caixa e desliga o computador não teve queda: o caixa conta quando seguia aberto tantos minutos depois do último sinal. */
export const CAIXA_SEGUE_MS = 10 * MINUTO;
/** O caixa que ficou aberto de um dia para o outro não diz que a loja estava aberta. */
export const CAIXA_ESQUECIDO_MS = 24 * HORA;

/**
 * O que dizia que a loja estava aberta naquele instante: o horário da entrega ou da retirada, com os dias especiais; ou, fora dele, só um caixa
 * aberto (o balcão que passa do horário). Nulo = estava fechada. Sem horário cadastrado a loja vale o dia inteiro nos outros lugares; aqui, só
 * o caixa aberto diz.
 */
export function comoEstava(h: HorarioDaLoja, quando: number): 'horario' | 'caixa' | null {
  const noHorario = (['entrega', 'retirada'] as const).some((t) => {
    const a = aberturaDeAgora(h.semana[t], especiaisDoTipo(h.especiais, t), new Date(quando));
    return a !== null && a !== 'dia_inteiro';
  });
  return noHorario ? 'horario' : h.caixaAberto ? 'caixa' : null;
}

/** O que a pessoa respondeu: tudo voltou, não foi a luz, ou algum aparelho não ligou (e aí nasce o caso). */
export const RESPOSTAS_DA_QUEDA = ['nada_parou', 'nao_foi_luz', 'parou'] as const;
export type RespostaDaQueda = (typeof RESPOSTAS_DA_QUEDA)[number];

export interface QuedaNaConta {
  caiuEm: number;
  voltouEm: number | null;
  resposta: RespostaDaQueda | null;
  /** Fora do horário, só um caixa aberto dizia que a loja estava aberta. */
  peloCaixa: boolean;
}

/**
 * A pergunta está de pé: ninguém respondeu, o servidor voltou (ou demorou demais), e não passou da validade. A que só o caixa sustenta espera
 * o servidor voltar: só ele diz se o caixa seguia aberto.
 */
export const perguntaDePe = (q: QuedaNaConta, agora: number): boolean =>
  q.resposta === null && (q.voltouEm !== null || (!q.peloCaixa && agora - q.caiuEm >= PERGUNTA_SEM_A_VOLTA_MS)) && agora - (q.voltouEm ?? q.caiuEm) <= PERGUNTA_VALE_MS;

/** Quanto tempo ficou fora, em minutos (para baixo, e nunca menos de 1). Nulo = ainda não voltou. */
export const minutosFora = (q: Pick<QuedaNaConta, 'caiuEm' | 'voltouEm'>): number | null =>
  q.voltouEm === null ? null : Math.max(1, Math.floor((q.voltouEm - q.caiuEm) / MINUTO));
