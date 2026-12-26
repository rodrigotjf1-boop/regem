// O QUE O CLIENTE DEVE NA PORTA — revisão do cardápio e delivery de 25/11/2026 (CAR-C-03, CAR-C-04, CAR-D-04).
//
// O total do pedido (`pedido_externo.total`) já é o que o cliente paga: os itens, mais o frete, menos o desconto. Desse total sai o que
// ele já pagou ANTES — a parcela pré-paga que o canal informa (`pedido_externo.pagamentos[].prepago`, mig 241: na Anota Aí, R$ 30 de
// Pix antecipado e R$ 20 em dinheiro na entrega). O resto é o que o entregador (ou o balcão) recebe e o que a gaveta tem de esperar.
// Tudo em CENTAVOS inteiros. A tela tem a mesma conta em `frontend/src/lib/valor-na-porta.ts`.
import { sql, type SQL } from 'drizzle-orm';

type Parcela = { valor?: unknown; prepago?: unknown; sinal?: unknown; rotulo?: unknown; troco?: unknown };

/** O sinal gravado no próprio pedido (`pedido_externo.sinal_valor` / `sinal_status`), nos dois formatos de nome. */
export type SinalDoPedido = { sinalValor?: unknown; sinalStatus?: unknown; sinal_valor?: unknown; sinal_status?: unknown } | null | undefined;

/**
 * As parcelas do pedido RECONCILIADAS com o sinal confirmado nele (FIN-R1-01, retestado na rodada 4). O checkout ANTIGO gravava a
 * encomenda com sinal como UMA parcela pré-paga do total inteiro (a forma ficava "online" só por causa do sinal): na porta,
 * "total − pré-pago" dava R$ 0 — a tela não pedia os R$ 70 do resto e o caixa fechava com R$ 100 online e nada na gaveta.
 * Formato antigo = há sinal no pedido, nenhuma parcela marcada `sinal` e TODAS pré-pagas. Aí valem as parcelas do formato novo
 * (`parcelasDoCheckout`): o sinal PAGO como pré-pago e o resto na porta, na forma de antes; sinal não pago = nada pré-pago.
 * `null` = o pedido não está no formato antigo (as parcelas valem como estão).
 */
export function parcelasReconciliadas(total: unknown, pagamentos: unknown, pedido: SinalDoPedido): Parcela[] | null {
  const sinalCent = Math.round((Number(pedido?.sinalValor ?? pedido?.sinal_valor) || 0) * 100);
  const ps = parcelas(pagamentos);
  if (sinalCent <= 0 || !ps.length || ps.some((p) => p?.sinal === true || p?.sinal === 'true')) return null;
  if (!ps.every((p) => p?.prepago === true || p?.prepago === 'true')) return null;
  const totalCent = Math.round((Number(total) || 0) * 100);
  const rotulo = String(ps[0]?.rotulo ?? 'online');
  const pago = String(pedido?.sinalStatus ?? pedido?.sinal_status ?? '') === 'pago';
  if (!pago) return [{ rotulo, valor: totalCent / 100, prepago: false, troco: null }];
  if (sinalCent >= totalCent) return [{ rotulo: 'pix', valor: totalCent / 100, prepago: true, troco: null, sinal: true }];
  return [
    { rotulo: 'pix', valor: sinalCent / 100, prepago: true, troco: null, sinal: true },
    { rotulo, valor: (totalCent - sinalCent) / 100, prepago: false, troco: null },
  ];
}

/** As parcelas que valem para a conta da porta: as reconciliadas (formato antigo com sinal) ou as gravadas. */
function parcelasQueValem(total: unknown, pagamentos: unknown, pedido?: SinalDoPedido): unknown {
  return (pedido && parcelasReconciliadas(total, pagamentos, pedido)) ?? pagamentos;
}

/** As parcelas do canal como vieram (jsonb): lista, texto JSON ou nada. */
function parcelas(pagamentos: unknown): Parcela[] {
  if (Array.isArray(pagamentos)) return pagamentos as Parcela[];
  if (typeof pagamentos === 'string') {
    try {
      const v = JSON.parse(pagamentos);
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Centavos já pagos antes da entrega (as parcelas marcadas como pré-pagas). Com `total` e o `pedido` (o sinal dele), o formato
 * antigo do checkout é reconciliado antes (FIN-R1-01).
 */
export function centavosPrePagos(pagamentos: unknown, total?: unknown, pedido?: SinalDoPedido): number {
  return parcelas(pedido ? parcelasQueValem(total, pagamentos, pedido) : pagamentos)
    .filter((p) => p?.prepago === true || p?.prepago === 'true')
    .reduce((s, p) => s + Math.max(0, Math.round((Number(p?.valor) || 0) * 100)), 0);
}

/** Centavos que o cliente deve na porta: o total menos o pré-pago (nunca negativo). 0 = nada a conferir. */
export function centavosDevidosNaPorta(total: unknown, pagamentos: unknown, pedido?: SinalDoPedido): number {
  const t = Math.round((Number(total) || 0) * 100);
  return Math.max(0, t - centavosPrePagos(pagamentos, total, pedido));
}

/** O pedido está quitado pelas parcelas do canal? Só quando TODAS são pré-pagas (a ordem das parcelas não muda nada — CAR-D-04). */
export function todasPrePagas(pagamentos: unknown): boolean {
  const ps = parcelas(pagamentos).filter((p) => (Number(p?.valor) || 0) > 0);
  return ps.length > 0 && ps.every((p) => p?.prepago === true || p?.prepago === 'true');
}

// ── O PEDIDO SEM CUSTO (pedido do dono, 25/12/2026) ──────────────────────────────────────────────────────────────────────────────
//
// "Se escolher retirada é só selecionar o resgate, a nota sai zerada, sem custo… e como não tem custo, não tem forma de pagamento":
// o prêmio da fidelidade, o cupom ou o cashback cobriu o pedido inteiro. Não há o que receber — nem forma a escolher, nem caixa a
// abrir —, mas o pedido não está "pago": marcar pago ao nascer deixaria sem cobrança o item que o cliente acrescenta depois. Por isso
// a resposta é uma CONTA feita na hora, a mesma no servidor, na tela e na consulta (`sqlPedidoSemCusto`).

/** O que a conta lê do pedido, nos dois formatos de nome (o objeto do sistema e a linha crua do banco). */
export type PedidoNaPorta =
  | (NonNullable<SinalDoPedido> & {
      total?: unknown;
      /** O desconto do nosso cardápio (cupom, cashback e fidelidade somados). */
      desconto?: unknown;
      /** O detalhe por parte (mig 241), que é onde o desconto dos outros canais vem. */
      descontos?: unknown;
      pago?: unknown;
      pagamentos?: unknown;
      statusPagamento?: unknown;
      status_pagamento?: unknown;
    })
  | null
  | undefined;

/** Centavos de um valor como o banco o guarda (número ou "12.34"). Vazio, negativo ou outro texto não é valor: 0. */
function centavosDoValor(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) ? Number(v) : 0;
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
}

/**
 * Centavos de desconto do pedido. A coluna `desconto` e o detalhe `descontos` contam o MESMO desconto (o nosso cardápio grava os
 * dois; a Anota AI, só o detalhe): vale o maior, nunca a soma.
 */
export function centavosDeDesconto(p: PedidoNaPorta): number {
  const doDetalhe = parcelas(p?.descontos).reduce((s, d) => s + centavosDoValor(d?.valor), 0);
  return Math.max(centavosDoValor(p?.desconto), doDetalhe);
}

/**
 * O pedido saiu DE GRAÇA: total R$ 0,00 com um desconto que explica o zero. O total que falta, que não dá para ler ou que é zero sem
 * desconto nenhum (o canal que não mandou o valor) NÃO é de graça — esse segue com a conferência de sempre.
 */
export function pedidoSemCusto(p: PedidoNaPorta): boolean {
  const total = p?.total;
  if (total == null || (typeof total === 'string' && !total.trim())) return false;
  const n = Number(total);
  return Number.isFinite(n) && Math.round(n * 100) <= 0 && centavosDeDesconto(p) > 0;
}

/**
 * NADA A RECEBER NA PORTA: o pedido já pago, o que saiu de graça ou o de sinal de 100% já pago. Quem conclui um destes não pede forma
 * nem caixa. O Pix que ainda não caiu nunca conta, nem quando o canal marca a parcela como pré-paga antes de ele cair (o Cardápio Web).
 */
export function nadaAReceberNaPorta(p: PedidoNaPorta): boolean {
  if (!p) return false;
  if (p.pago === true) return true;
  const sinal = String(p.sinalStatus ?? p.sinal_status ?? '');
  if (String(p.statusPagamento ?? p.status_pagamento ?? '') === 'aguardando' || sinal === 'pendente') return false;
  if (pedidoSemCusto(p)) return true;
  return sinal === 'pago' && Math.round((Number(p.total) || 0) * 100) > 0 && centavosDevidosNaPorta(p.total, p.pagamentos, p) === 0;
}

/**
 * O entregue que FINALIZA SOZINHO (AE-14): o pago e o que saiu de graça. O de sinal de 100% não entra aqui: ele conclui sem forma e
 * sem caixa quando alguém o finaliza, mas a rotina continua deixando a conferência com a loja, como sempre foi.
 */
export function pagoOuSemCusto(p: PedidoNaPorta): boolean {
  return p?.pago === true || (pedidoSemCusto(p) && nadaAReceberNaPorta(p));
}

/** `pagoOuSemCusto` para a consulta (V84: a condição vai no `where`, nunca depois do `limit`). `tabela` como em `sqlPedidoSemCusto`. */
export function sqlPagoOuSemCusto(tabela = 'pedido_externo'): SQL {
  const semCusto = sqlPedidoSemCusto(tabela); // confere o apelido
  const t = sql.raw(tabela);
  return sql`(${t}.pago = true or (${semCusto} and ${t}.status_pagamento is distinct from 'aguardando' and ${t}.sinal_status is distinct from 'pendente'))`;
}

/**
 * A regra de `pedidoSemCusto` escrita para a consulta. `tabela`: o nome ou o apelido de `pedido_externo` — só texto fixo do código,
 * nunca dado de fora. Quem mudar uma muda a outra: `valor-na-porta-pg.spec.ts` confere caso a caso.
 */
export function sqlPedidoSemCusto(tabela = 'pedido_externo'): SQL {
  if (!/^[a-z_][a-z0-9_]*$/.test(tabela)) throw new Error(`apelido de tabela inválido: ${tabela}`);
  const t = sql.raw(tabela);
  return sql`(round(${t}.total, 2) <= 0 and (
    round(coalesce(${t}.desconto, 0), 2) > 0
    or exists (
      select 1
        from jsonb_array_elements(case when jsonb_typeof(${t}.descontos) = 'array' then ${t}.descontos else '[]'::jsonb end) d(parte)
       where case when d.parte->>'valor' ~ '^[0-9]+([.][0-9]+)?$' then round((d.parte->>'valor')::numeric, 2) else 0 end > 0
    )
  ))`;
}

/** "R$ 1.234,56" a partir de centavos (para a frase de recusa). */
export function reaisDeCentavos(c: number): string {
  return (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
