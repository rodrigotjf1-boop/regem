import { BadRequestException } from '@nestjs/common';
import { paraCentavos, percentualCentavos } from '../../util/dinheiro';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS REGRAS DO CUPOM DO CARDÁPIO — auditoria de Promoções, rodada 1 (04/12/2026). Funções puras: o serviço do cardápio
// (`cardapio.service.ts`) lê e grava; aqui só se decide.
//
// · PROMO-R1-05 (V109, V158): o cadastro do gestor aceitava −10% e o pedido de R$ 20 virava R$ 22. Agora a mesma régua da
//   integração (`integracao-api/cupom-integracao.ts`, `validarCriacaoCupom`): percentual maior que 0 e até 100, valor maior
//   que zero, teto maior que zero, pedido mínimo de zero em diante, limites inteiros de 1 em diante, início antes do fim — e
//   a recusa diz o motivo. Na aplicação, o desconto fica entre zero e o subtotal, também para o cupom que já estava gravado.
// · PROMO-R1-06 (V74): a vitrine e a sugestão do fechamento mostravam o cupom que só começa amanhã e o que já esgotou — o
//   fechamento recusava. Uma regra só (`cupomForaDeVigor`) para as duas listas e para a aplicação; a reserva do uso no
//   fechamento continua conferindo o teto na própria gravação (`cardapio.service.ts`, `reservarUsoDoCupom`).
// · PROMO-R1-22: R$ 10,35 com 50% dava R$ 5,17 de desconto (ponto flutuante); o percentual sai pelos centavos
//   (`percentualCentavos`, o arredondamento do resto do dinheiro do projeto): R$ 5,18.

export type TipoDoCupom = 'percentual' | 'valor' | 'fretegratis';

/** O que o gestor mandou, conferido e pronto para gravar (valores em reais como TEXTO numérico, datas AAAA-MM-DD). */
export type CupomDoGestor = {
  tipo: TipoDoCupom;
  valor: string;
  tetoDesconto: string | null;
  minimo: string | null;
  maxUsos: number | null;
  maxPorCliente: number | null;
  minDiasSemCompra: number | null;
  validoDe: string | null;
  validade: string | null;
};

const MAX_REAIS = 999_999.99;
const MAX_INTEIRO = 2_147_483_647;
const DATA = /^\d{4}-\d{2}-\d{2}$/;

const vazio = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
const numero = (v: unknown) =>
  typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v.trim().replace(',', '.')) : NaN;
const duasCasas = (n: number) => Math.abs(Math.round(n * 100) - n * 100) <= 1e-6;

/**
 * Confere o cupom que o gestor criou ou editou (Delivery › Configurações › Cupons). Tudo o que foge vira UMA recusa com
 * todos os motivos (400) — nunca um padrão calado. Vazio = sem a condição (como a tela manda).
 */
export function conferirCupomDoGestor(dto: any): CupomDoGestor {
  const erros: string[] = [];
  const tipoBruto = vazio(dto?.tipo) ? 'percentual' : dto.tipo;
  const tipo: TipoDoCupom | null = ['percentual', 'valor', 'fretegratis'].includes(tipoBruto) ? tipoBruto : null;
  if (!tipo) erros.push('Escolha o tipo de desconto: percentual, valor fixo ou frete grátis.');

  let valor = '0';
  if (tipo === 'percentual') {
    const n = numero(dto?.valor);
    if (!Number.isFinite(n) || n <= 0 || n > 100) erros.push('O percentual do cupom tem de ser maior que 0 e até 100.');
    else if (!duasCasas(n)) erros.push('O percentual do cupom aceita até 2 casas decimais.');
    else valor = String(n);
  } else if (tipo === 'valor') {
    const n = numero(dto?.valor);
    if (!Number.isFinite(n) || n <= 0 || n > MAX_REAIS) erros.push('O valor do cupom tem de ser maior que zero.');
    else if (!duasCasas(n)) erros.push('O valor do cupom aceita só centavos (2 casas decimais).');
    else valor = n.toFixed(2);
  }

  let tetoDesconto: string | null = null;
  if (tipo === 'percentual' && !vazio(dto?.tetoDesconto)) {
    const n = numero(dto.tetoDesconto);
    if (!Number.isFinite(n) || n <= 0 || n > MAX_REAIS) erros.push('O teto do desconto tem de ser maior que zero (vazio = sem teto).');
    else if (!duasCasas(n)) erros.push('O teto do desconto aceita só centavos (2 casas decimais).');
    else tetoDesconto = n.toFixed(2);
  }

  let minimo: string | null = null;
  if (!vazio(dto?.minimo)) {
    const n = numero(dto.minimo);
    if (!Number.isFinite(n) || n < 0 || n > MAX_REAIS) erros.push('O pedido mínimo do cupom não pode ser negativo (vazio = sem mínimo).');
    else if (!duasCasas(n)) erros.push('O pedido mínimo do cupom aceita só centavos (2 casas decimais).');
    else if (n > 0) minimo = n.toFixed(2);
  }

  // Limites: inteiro de 1 em diante; vazio ou 0 = sem limite (o "se tem valor" de sempre).
  const limite = (v: unknown, frase: string): number | null => {
    if (vazio(v)) return null;
    const n = numero(v);
    if (n === 0) return null;
    if (!Number.isInteger(n) || n < 1 || n > MAX_INTEIRO) {
      erros.push(frase);
      return null;
    }
    return n;
  };
  const maxUsos = limite(dto?.maxUsos, 'O limite total de usos tem de ser um número inteiro de 1 em diante (vazio = ilimitado).');
  const maxPorCliente = limite(dto?.maxPorCliente, 'O máximo de usos por cliente tem de ser um número inteiro de 1 em diante.');
  const minDiasSemCompra = limite(dto?.minDiasSemCompra, 'Os dias sem comprar têm de ser um número inteiro de 1 em diante.');

  const data = (v: unknown, frase: string): string | null => {
    if (vazio(v)) return null;
    if (typeof v !== 'string' || !DATA.test(v.trim()) || Number.isNaN(Date.parse(`${v.trim()}T12:00:00Z`))) {
      erros.push(frase);
      return null;
    }
    return v.trim();
  };
  const validoDe = data(dto?.validoDe, 'A data "Válido de" não é uma data.');
  const validade = data(dto?.validade, 'A data "Válido até" não é uma data.');
  if (validoDe && validade && validoDe > validade) erros.push('O "Válido de" vem depois do "Válido até": o cupom nunca valeria.');

  if (erros.length || !tipo) throw new BadRequestException(erros.join(' '));
  return { tipo, valor, tetoDesconto, minimo, maxUsos, maxPorCliente, minDiasSemCompra, validoDe, validade };
}

/** O dia (AAAA-MM-DD) de uma coluna `date` — texto do banco ou `Date`. */
function dia(v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

/**
 * O cupom está fora de vigor HOJE (o dia da operação, `hojeISO()`)? O motivo que o cliente lê, ou `null` (vale). A MESMA
 * regra na vitrine (`promosPublico`), na sugestão do fechamento (`cuponsDisponiveis`) e na aplicação (`avaliarCupom`) — V74.
 * `usos` = os usos gravados do cupom (todos os clientes). Limite 0/nulo = sem limite; negativo (dado antigo) = esgotado.
 */
export function cupomForaDeVigor(c: { validoDe?: unknown; validade?: unknown; maxUsos?: unknown }, usos: number, hoje: string): string | null {
  const de = dia(c.validoDe);
  if (de && de > hoje) return 'Este cupom ainda não está disponível.';
  const ate = dia(c.validade);
  if (ate && ate < hoje) return 'Cupom expirado.';
  const teto = Number(c.maxUsos ?? 0);
  if (teto && Number(usos) >= teto) return 'Este cupom esgotou.';
  return null;
}

/**
 * O desconto do cupom em CENTAVOS sobre o subtotal (em centavos), sempre entre zero e o subtotal (V109): o cupom de valor
 * negativo, o percentual negativo ou acima de 100 e o teto negativo gravados antes desta conferência nunca aumentam o pedido
 * nem passam dele. Frete grátis não desconta nos itens (zera a entrega, à parte). O percentual sai pelos centavos
 * (`percentualCentavos`) — o mesmo arredondamento do resto do dinheiro do projeto (PROMO-R1-22).
 */
export function descontoDoCupomCent(c: { tipo?: unknown; valor?: unknown; tetoDesconto?: unknown }, subtotalCent: number): number {
  const sub = Math.max(0, Math.round(Number(subtotalCent) || 0));
  if (c.tipo === 'fretegratis') return 0;
  const valor = numero(c.valor);
  if (!Number.isFinite(valor) || valor <= 0) return 0;
  let desconto: number;
  if (c.tipo === 'valor') {
    desconto = paraCentavos(valor);
  } else {
    desconto = percentualCentavos(sub, Math.min(valor, 100));
    // Teto só no percentual (como sempre foi); o teto gravado (mesmo 0) limita, o negativo não vira desconto negativo.
    if (!vazio(c.tetoDesconto)) {
      const teto = numero(c.tetoDesconto);
      if (Number.isFinite(teto)) desconto = Math.min(desconto, Math.max(0, paraCentavos(teto)));
    }
  }
  return Math.min(sub, Math.max(0, desconto));
}

/**
 * O cupom de FRETE GRÁTIS não dá nada neste pedido? O motivo que o cliente lê, ou `null` (ele tira uma taxa, ou ainda não se
 * sabe). PROMO-R1-45: na retirada ele era aceito com desconto zero e GASTAVA um uso — o de uso único "esgotava" para a entrega
 * seguinte. A mesma régua no fechamento (que só reserva o uso com efeito), na prévia e na sugestão (V74).
 * `tipo` null = o cliente ainda não escolheu; `taxa` = a taxa de entrega ANTES do cupom (com o "frete grátis acima de" já
 * aplicado), null = ainda não se sabe (sem o endereço) — nos dois casos o cupom segue valendo até a conta que sabe.
 */
export function cupomDeFreteSemEfeito(tipo: 'entrega' | 'retirada' | null | undefined, taxa: number | null | undefined): string | null {
  if (tipo == null) return null;
  if (tipo !== 'entrega') return 'Este cupom é de frete grátis: vale só na entrega.';
  if (taxa == null || !Number.isFinite(Number(taxa))) return null;
  return paraCentavos(Number(taxa)) > 0 ? null : 'A entrega deste pedido já sai sem taxa: o cupom de frete grátis fica para outro pedido.';
}

/**
 * O tipo e a taxa que a tela manda na prévia do cupom e na sugestão (PROMO-R1-45). Só leitura: o que não vier certo vira
 * "não se sabe" (`null`) — a tela antiga, sem os campos, segue como antes; quem decide de verdade é o fechamento.
 */
export function freteDaConsulta(tipo: unknown, taxa: unknown): { tipo: 'entrega' | 'retirada' | null; taxa: number | null } {
  const t = tipo === 'entrega' || tipo === 'retirada' ? tipo : null;
  const n = typeof taxa === 'number' ? taxa : typeof taxa === 'string' && taxa.trim() !== '' ? Number(taxa.trim().replace(',', '.')) : NaN;
  return { tipo: t, taxa: t === 'entrega' && Number.isFinite(n) && n >= 0 ? n : null };
}

/** Por que a reserva do uso não coube (PROMO-R1-01): a frase ao cliente, com o pedido já desfeito. */
export function usoDoCupomNaoCabe(motivo: 'esgotou' | 'por_cliente' | 'indisponivel', codigo: string | null | undefined): string {
  const cod = String(codigo ?? '').trim();
  const oCupom = cod ? `o cupom ${cod}` : 'o cupom';
  const OCupom = `${oCupom.charAt(0).toUpperCase()}${oCupom.slice(1)}`;
  if (motivo === 'por_cliente') return `Você já usou ${oCupom} o máximo de vezes. Confira o total do carrinho e confirme de novo.`;
  if (motivo === 'indisponivel') return `${OCupom} não está mais disponível. Confira o total do carrinho e confirme de novo.`;
  return `${OCupom} acabou de esgotar. Confira o total do carrinho e confirme de novo.`;
}
