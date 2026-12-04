import { dataNoFusoDaLoja } from './data';
import { fusoDaLojaDoEstoque } from './dia-do-estoque';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O DIA DO VENCIMENTO DE UM LOTE no dia civil da LOJA DELE (EST-R1-33 da auditoria do Estoque do prompt único — V46). O painel
// "Validades (FEFO)", o alerta das 06:10 e a aba Validades contavam os dias pelo dia de São Paulo: às 23h30 de 31/12 em Manaus (já
// 00h30 de 01/01 em São Paulo) o lote que vence em 31/12 — ainda no último dia lá — aparecia "vencido há 1 dia". Agora cada lote é
// contado pelo fuso da loja dele (`unidade.timezone`), também na visão de várias lojas; o lote sem loja (o antigo, que serve a todas)
// pelo fuso da loja escolhida, ou da única loja da empresa (`fusoDaLojaDoEstoque`); sem nenhuma, o da operação. O instante vem do
// serviço (nunca o `current_date` do banco, que na nuvem é UTC).

/** O fuso que vale para o lote SEM loja: o da loja escolhida, ou o da única loja da empresa; `null` = o da operação. */
export function fusoDoLoteSemLoja(exec: any, tenantId: string, atual: string | null | undefined): Promise<string | null> {
  return fusoDaLojaDoEstoque(exec, tenantId, atual);
}

/** Dias de hoje (no fuso `fuso`) até a validade — negativo = venceu; `null` sem validade. Pelo meio-dia UTC: nenhum fuso do servidor vira o dia. */
export function diasParaVencerNaLoja(validade: unknown, fuso: string | null | undefined, agora: Date = new Date()): number | null {
  if (validade == null || validade === '') return null;
  const hoje = dataNoFusoDaLoja(agora, fuso);
  return Math.round((Date.parse(`${String(validade).slice(0, 10)}T12:00:00Z`) - Date.parse(`${hoje}T12:00:00Z`)) / 86_400_000);
}
