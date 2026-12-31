/* eslint-disable @typescript-eslint/no-explicit-any */

// "FALTOU ITEM" DO PEDIDO QUE NÃO SAIU DA LOJA (a noite de 30/12/2026, ERR-2133): o cliente reclamava da demora, o atendente chamou a
// equipe por "item faltando" e pediu a foto do que veio — e nada tinha vindo. O caso é aberto do mesmo jeito (a reclamação existe, e a
// marca de "saiu" pode estar atrasada); o que muda é o que o atendente diz: a resposta da ferramenta leva este aviso.

const NA_LOJA = new Set(['novo', 'confirmado', 'pronto']);
const JA_SAIU = new Set(['despachado', 'entregue', 'concluido']);
const UM_DIA_MS = 24 * 60 * 60_000;

/**
 * O aviso, ou null. `lista` = a do `pedidos_do_cliente` (do mais novo ao mais velho). Só quando o pedido de que se fala (o citado, ou o
 * mais recente) ainda está na loja e nenhum outro dele saiu nas últimas 24 horas — com um que saiu, a reclamação pode ser desse.
 */
export function avisoDoPedidoQueNaoSaiu(lista: unknown, numero: unknown, agora: Date = new Date()): string | null {
  if (!Array.isArray(lista) || !lista.length) return null;
  const digitos = (x: unknown) => String(x ?? '').replace(/\D/g, '').replace(/^0+/, '');
  const dito = digitos(numero);
  const recente = (p: any) => {
    const t = p?.criadoEm ? new Date(p.criadoEm).getTime() : NaN;
    return !Number.isNaN(t) && agora.getTime() - t < UM_DIA_MS;
  };
  if (lista.some((p: any) => JA_SAIU.has(String(p?.status)) && recente(p))) return null;
  const citado = dito ? lista.find((p: any) => [p?.numeroParaOCliente, p?.numero, p?.displayId].some((n) => digitos(n) === dito)) : null;
  const dele: any = citado ?? lista[0];
  if (!NA_LOJA.has(String(dele?.status)) || !recente(dele)) return null;
  const qual = dele.numeroParaOCliente ?? dele.numero;
  return (
    `O pedido${qual ? ` nº ${qual}` : ''} ainda NÃO saiu da loja: o cliente não recebeu nada, então não é item faltando nem errado — é DEMORA. ` +
    'Na sua resposta, siga PEDIDO ATRASADO (a situação e a hora do acompanhar) e diga que chamou alguém da equipe para ver o pedido; ' +
    'não peça foto do que veio nem diga que veio algo faltando. Só se ele disser que JÁ RECEBEU o pedido, acredite nele e peça a foto.'
  );
}
