// A VIA DO DELIVERY: a via geral do pedido de canal (delivery, retirada, telefone, marketplaces), que sai no caixa e vai
// com o entregador — perfil "Cliente — delivery" (`entregador` em cupom-perfis.ts). Uma montagem só para a 1ª via (no
// servidor da loja), a reimpressão e a comanda do entregador.
//
// Pedido do dono (22/10/2026): a via do caixa do pedido de canal saía pelo modelo do BALCÃO — sem nome, telefone,
// endereço, número do pedido e troco, com "Venda balcão" e com o total só dos itens (sem a taxa de entrega e sem o
// desconto). O valor a cobrar e o troco vêm de `entregador/cobranca.ts`: a mesma conta que o app do entregador mostra.

import { dataHoraNoFuso } from '../../common/data';
import type { Escolha } from '../../common/adicionais';
import { canalNaVia, enderecoDoPedido, rotuloDoCanal, tipoDoPedido } from '../../common/via-do-pedido';
import { textoNaVia } from '../../common/texto-na-via';
import { DESCONTO_DA_FIDELIDADE, ehDescontoDaFidelidade, linhasDeDesconto } from '../../common/desconto-da-fidelidade';
import { paraCentavos } from '../../util/dinheiro';
import { calcularCobranca } from '../entregador/cobranca';
import { adaptar } from './adapters';
import { pedidoSemCusto } from './valor-na-porta';

/** Os canais de fora cujo pacote (`raw`) o adaptador do aceite lê — o pedido do nosso cardápio guarda a referência na coluna. */
const CANAIS_COM_O_ENDERECO_NO_PACOTE = new Set(['ifood', 'anotaai', 'cardapio_web', '99food']);

/** Texto aparado, ou vazio (o canal manda número e nulo em campo de texto). */
function textoDoCanal(v: unknown): string {
  return v == null ? '' : String(v).trim();
}

/**
 * O pedido com o complemento e a referência que o cliente escreveu no canal (iFood, Anota AI, Cardápio Web, 99). O pedido não
 * guarda o complemento numa coluna e, do canal, só a rua, o número e o bairro iam para os campos separados: a via saía sem
 * "apto 12" nem "perto da padaria" (pedido do dono, 21/12/2026). Os dois ficam no pacote do canal (`raw`), lido pelo MESMO
 * adaptador do aceite (`adaptar`). A referência gravada no pedido (a do nosso cardápio) vence. Pacote ilegível = o pedido como está.
 */
export function comOEnderecoDoCanal<T extends Record<string, any>>(p: T): T & { enderecoComplemento?: string | null } {
  const canal = textoDoCanal(p?.canal).toLowerCase();
  if (!p?.raw || !CANAIS_COM_O_ENDERECO_NO_PACOTE.has(canal)) return p;
  let complemento = '';
  let referencia = '';
  try {
    const e = adaptar(canal, p.raw)?.enderecoFiscal;
    complemento = textoDoCanal(e?.complemento);
    referencia = textoDoCanal(e?.referencia);
  } catch {
    return p;
  }
  return {
    ...p,
    enderecoComplemento: textoDoCanal(p.enderecoComplemento) || complemento || null,
    enderecoReferencia: textoDoCanal(p.enderecoReferencia) || referencia || null,
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Um item como a via o imprime (da venda, ou do próprio pedido quando ainda não há venda). */
export interface ItemDaVia {
  quantidade: number;
  descricao: string;
  precoUnitario: number;
  complementosTexto?: string | null;
  observacao?: string | null;
  escolhas?: Escolha[];
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * O valor que o pedido INFORMA (o que o cliente paga, `valor_pago_cliente` ou `total`): o zero vale como zero. IMP-R1-01 da
 * auditoria da Impressão (28/11/2026): com `Number(x) || conta`, o pedido de R$ 20 com R$ 20 de desconto bancado pelo canal
 * (total 0) saía "TOTAL: R$ 20,00" ao lado de "PAGO - NADA A COBRAR". Só a AUSÊNCIA do valor cai na conta da própria via.
 */
export function valorInformado(v: unknown): number | null {
  if (v == null || (typeof v === 'string' && v.trim() === '')) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Uma linha de valor entre a entrega e o total ("Desconto da loja", "Taxa de servico"). */
export interface LinhaDeValor {
  rotulo: string;
  valor: number;
}

const centavos = (v: unknown) => paraCentavos(Number(v) || 0);

/**
 * AS LINHAS DO MEIO — entre "Entrega" e "TOTAL" (pedido do dono, 29/11/2026, com as vias do iFood 9295 e 6013 lado a lado
 * com as da Eclética): a via mostrava Subtotal R$ 81,98 e Entrega R$ 5,00 e pulava para TOTAL R$ 63,53, porque lia o campo
 * velho `desconto` (0 nos pedidos de canal: o detalhe da mig 241 fica em `descontos` e `taxas_extras_detalhe`). A conta
 * não fechava no papel. Agora: o desconto da LOJA, o que a PLATAFORMA pagou (a entrega grátis do iFood) e as taxas extras
 * com o rótulo gravado, até fechar no total que o cliente pagou (o mesmo do app dele). O prêmio do plano da loja sai com o nome
 * dele, "Desconto plano fidelidade" (pedido do dono, 25/12/2026), e não mais dentro do "Desconto da loja".
 *
 * Só vale se FECHAR, centavo a centavo. Duas leituras, nesta ordem: com todos os descontos; depois sem os de frete — no
 * 99Food a `taxa_entrega` já chega líquida da promoção de entrega (memória faturamento: o mesmo desconto não sai duas vezes).
 * Não fechou (pedido antigo sem o detalhe, canal com outra forma de contar): `null` e a via sai como antes.
 */
export function linhasDoMeio(
  p: any,
  subtotal: number,
  taxaEntrega: number,
  total: number | null,
): { descontos: LinhaDeValor[]; taxas: LinhaDeValor[] } | null {
  if (total == null) return null;
  const descontos = Array.isArray(p?.descontos) ? (p.descontos as any[]) : null;
  const detalheTaxas = Array.isArray(p?.taxasExtrasDetalhe) ? (p.taxasExtrasDetalhe as any[]) : [];
  if (!descontos && !detalheTaxas.length) return null;
  const canal = rotuloDoCanal(p?.canal);
  const taxas: LinhaDeValor[] = detalheTaxas
    .map((t) => ({ rotulo: textoNaVia(t?.rotulo || 'Taxa') || 'Taxa', valor: centavos(t?.valor) / 100 }))
    .filter((t) => t.valor !== 0);
  const somaTaxas = taxas.reduce((s, t) => s + paraCentavos(t.valor), 0);
  for (const semFrete of [false, true]) {
    const lista = (descontos ?? []).filter((d) => !(semFrete && d?.alvo === 'DELIVERY_FEE'));
    let fidelidade = 0;
    let loja = 0;
    let freteDoCanal = 0;
    let outroDoCanal = 0;
    for (const d of lista) {
      const v = centavos(d?.valor);
      if (d?.quemBanca === 'marketplace') {
        if (d?.alvo === 'DELIVERY_FEE') freteDoCanal += v;
        else outroDoCanal += v;
      } else if (ehDescontoDaFidelidade(d, p?.canal)) fidelidade += v;
      else loja += v;
    }
    const linhas: LinhaDeValor[] = [];
    if (fidelidade) linhas.push({ rotulo: DESCONTO_DA_FIDELIDADE, valor: fidelidade / 100 });
    if (loja) linhas.push({ rotulo: 'Desconto da loja', valor: loja / 100 });
    if (freteDoCanal) linhas.push({ rotulo: `Entrega gratis (${canal})`, valor: freteDoCanal / 100 });
    if (outroDoCanal) linhas.push({ rotulo: `Desconto ${canal}`, valor: outroDoCanal / 100 });
    const conta = paraCentavos(subtotal) + paraCentavos(taxaEntrega) + somaTaxas - fidelidade - loja - freteDoCanal - outroDoCanal;
    if (conta === paraCentavos(total)) return { descontos: linhas, taxas };
    if (!descontos) break;
  }
  return null;
}

/** A data do pedido (no fuso da loja); sem ela, ou inválida, a hora de agora. */
function quando(v: unknown): string {
  const d = v instanceof Date ? v : v ? new Date(String(v)) : null;
  return dataHoraNoFuso(d && !Number.isNaN(d.getTime()) ? d : new Date());
}

/** Os dados do perfil "Cliente — delivery" (`renderCupomPerfil`) a partir do pedido de canal e dos itens da venda. */
export function dadosDaViaDoDelivery(
  ped: any, // linha de pedido_externo
  itens: ItemDaVia[],
  extra: {
    senha?: number | null;
    senhaPrefixo?: string | null;
    nomeLoja?: string;
    qrData?: string | null;
    forma?: string | null; // a forma já traduzida da venda ("Dinheiro", "PIX"); sem ela, a do canal
    mostrarValoresItem?: boolean;
  } = {},
): Record<string, unknown> {
  const p = ped ?? {};
  const cobranca = calcularCobranca(p);
  const subtotal = r2(itens.reduce((s, it) => s + (Number(it.precoUnitario) || 0) * (Number(it.quantidade) || 0), 0));
  const taxa = Number(p.taxaEntrega) || 0;
  const desconto = Number(p.desconto) || 0;
  const totalInformado = valorInformado(p.valorPagoCliente ?? p.total);
  const meio = linhasDoMeio(p, subtotal, taxa, totalInformado);
  // As linhas do meio não fecharam, mas parte do desconto é o prêmio do plano: ele sai com o nome, separado do resto.
  const separadas = !meio && desconto > 0 ? linhasDeDesconto(p) : [];
  const comOPlano = separadas.some((l) => l.rotulo === DESCONTO_DA_FIDELIDADE) ? separadas : null;
  const descontos = meio?.descontos ?? comOPlano ?? [];
  // O pedido que saiu de graça não tem forma de pagamento (pedido do dono, 25/12/2026): nada de "Pagamento: A combinar" nem "PAGO".
  const semCusto = pedidoSemCusto(p);
  return {
    nomeLoja: extra.nomeLoja,
    senha: extra.senha ?? null,
    senhaPrefixo: extra.senhaPrefixo ?? null,
    tipoPedido: tipoDoPedido(p),
    // "iFood 6214": o código de lá. O do cardápio sai só "Regem" — o número dele é um só e está no "PEDIDO #46" (24/12/2026).
    ...canalNaVia(p.canal, p.displayId, p.numero),
    pedidoRegem: p.numero != null ? `#${p.numero}` : undefined,
    dataHora: quando(p.criadoEm),
    cliente: p.clienteNome || undefined,
    telefone: p.clienteTelefone || undefined,
    endereco: p.tipo === 'retirada' ? undefined : enderecoDoPedido(comOEnderecoDoCanal(p)),
    // A observação GERAL do pedido (mig 346) — na entrega e na retirada.
    observacao: p.observacao || undefined,
    itens,
    mostrarValoresItem: extra.mostrarValoresItem !== false,
    subtotal,
    taxaEntrega: taxa > 0 ? taxa : undefined,
    // Com as linhas do meio que fecham no total, elas substituem o "Desconto" único (que no canal era sempre 0).
    desconto: meio || comOPlano ? undefined : desconto > 0 ? desconto : undefined,
    descontos: descontos.length ? descontos : undefined,
    taxasExtras: meio?.taxas.length ? meio.taxas : undefined,
    // O que o cliente paga — a mesma base da cobrança do entregador; sem ela, a conta da própria via.
    totalGeral: totalInformado ?? r2(subtotal + taxa - desconto),
    cobrarCliente: cobranca.aReceber,
    semCusto: semCusto || undefined,
    pagamento: semCusto ? undefined : extra.forma || p.formaPagamento || undefined,
    // Troco só quando há o que levar (dinheiro na entrega, nota maior que o valor a receber).
    troco: cobranca.troco != null ? cobranca.trocoPara : undefined,
    trocoLevar: cobranca.troco ?? undefined,
    bandeiras: semCusto ? undefined : p.bandeira || undefined,
    qrData: extra.qrData || undefined,
    fiscal: false,
  };
}
