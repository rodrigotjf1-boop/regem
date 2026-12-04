/* eslint-disable @typescript-eslint/no-explicit-any */
import { centavosDevidosNaPorta, todasPrePagas } from './valor-na-porta';
import { instanteDoRelogio } from '../../common/relogio-no-fuso';
import { contatoDa99 } from '../../common/telefone-da-99';
import { codigoDaOpcaoCW, codigoDoItemCW, codigoExplicitoCW, origemDaOpcaoCW } from '../integracoes/cardapio-web/catalogo-cw';
// Adaptadores de canal → modelo interno. O cliente real do iFood (OAuth +
// polling de eventos) roda no EDGE e faz POST /delivery/ingest com o pedido
// bruto; aqui só mapeamos o formato. Adicionar novos canais = novo adaptador.

export interface PedidoNormalizado {
  externalId?: string;
  displayId?: string;
  clienteNome?: string;
  clienteTelefone?: string;
  tipo: 'entrega' | 'retirada';
  endereco?: string;
  itens: {
    produtoId?: string; // quando a origem já conhece o produto (ex.: cardápio)
    // Variação escolhida (só origem interna: nosso cardápio, pedido manual). O canal externo
    // resolve a variação pelo código PDV no aceite.
    variacaoId?: string;
    codigo?: string;
    descricao: string;
    quantidade: number;
    precoUnitario: number;
    observacao?: string; // observação REAL do cliente ("sem cebola")
    complementos?: string; // complementos escolhidos (batata, bebida…) — NÃO é observação
    opcaoIds?: string[]; // ids das opções escolhidas (só origem interna: cardápio Regem/totem) — roteamento por opção/etapa (Fase 1). Marketplaces não mandam nossos ids.
    // Adicionais COM código PDV — é por eles que o canal externo baixa estoque.
    complementosItens?: ComplementoCanal[];
  }[];
  total: number;
  formaPagamento?: string;
  // true = pago online/antecipado (PIX online, cartão online, carteira) → NÃO é "a
  // pagar". Quando indefinido, o ingest assume pagamento na entrega (dinheiro).
  pago?: boolean;
  // ===== Dinheiro separado por origem (mig 241) =====
  // Preenchidos pelos adaptadores que recebem o detalhe do canal. Quem não recebe deixa
  // undefined — o ingest então mantém o comportamento antigo, sem inventar número.
  valorBruto?: number; // itens a preço cheio, antes de desconto
  descontos?: DescontoCanal[];
  pagamentos?: PagamentoCanal[];
  taxaEntregaDono?: 'loja' | 'marketplace';
  valorPagoCliente?: number;
  taxasExtras?: TaxaExtraCanal[];
  // ===== O que a NFC-e precisa (mig 285) =====
  // CPF/CNPJ que o cliente informou AO CANAL para receber a nota, e o endereço em campos
  // separados. O `endereco` acima é texto para o entregador ler; o grupo `enderDest` do XML
  // precisa de bairro, município e UF cada um no seu lugar.
  documentoCliente?: string;
  enderecoFiscal?: EnderecoFiscalCanal;
}

export interface EnderecoFiscalCanal {
  rua?: string;
  numero?: string;
  complemento?: string;
  bairro?: string;
  cidade?: string;
  uf?: string;
  cep?: string;
}

// Complemento/adicional escolhido no canal.
//
// O CÓDIGO é o que importa: nos canais externos o produto é linkado por CÓDIGO PDV, e o
// mesmo vale para o adicional. Sem código não há como achar a opção no nosso catálogo —
// logo não há ficha, não há custo e não há baixa de estoque. Guardar só o nome (que era
// o que os 5 adaptadores faziam) jogava fora exatamente o campo que liga as duas pontas.
export interface ComplementoCanal {
  nome: string;
  codigo?: string; // código PDV da opção no canal
  quantidade: number;
  // A identidade da opção no canal, que não muda com o código (Cardápio Web: `cardapio_web:<grupo>:<opção>`, mig 552 — INT-R1-51).
  // A venda casa por ela antes do código. Só o canal que a tem manda.
  origem?: string;
}

// Texto para impressão/KDS, derivado da lista estruturada (fonte única).
/**
 * CPF/CNPJ do cliente no payload do canal.
 *
 * Cada canal escreve esse campo de um jeito, e a documentação de um deles muda sem avisar. Ler
 * todas as grafias conhecidas é seguro porque o valor NÃO é usado às cegas: quem emite confere
 * os dígitos verificadores (`documentoUtilizavel`), e documento que não fecha vale como
 * ausente. O pior caso é a nota sair sem o CPF — nunca sair com o CPF errado.
 */
export function documentoDoCliente(raw: any): string | undefined {
  const c = raw?.customer ?? raw?.client ?? {};
  const bruto =
    c.documentNumber ?? c.document?.value ?? c.document?.number ?? c.document ??
    c.cpf ?? c.taxId ?? raw?.documentNumber ?? raw?.cpf;
  const d = String(bruto ?? '').replace(/\D/g, '');
  return d.length === 11 || d.length === 14 ? d : undefined;
}

/** Endereço da entrega em campos separados, nas grafias que os canais usam. */
export function enderecoFiscalCanal(a: any): EnderecoFiscalCanal | undefined {
  if (!a || typeof a !== 'object') return undefined;
  const e: EnderecoFiscalCanal = {
    // `poi_address`/`house_number` são a grafia da 99Food (DiDi), que não segue Open Delivery.
    rua: a.streetName ?? a.street ?? a.poi_address ?? a.address ?? a.logradouro ?? undefined,
    numero:
      a.streetNumber != null
        ? String(a.streetNumber)
        : a.number != null
          ? String(a.number)
          : a.house_number != null
            ? String(a.house_number)
            : undefined,
    complemento: a.complement ?? a.complemento ?? undefined,
    bairro: a.neighborhood ?? a.district ?? a.bairro ?? undefined,
    cidade: a.city ?? a.cidade ?? undefined,
    uf: a.state ?? a.uf ?? undefined,
    cep: a.postalCode ?? a.zipCode ?? a.zip_code ?? a.cep ?? undefined,
  };
  return Object.values(e).some(Boolean) ? e : undefined;
}

export function textoComplementos(l: ComplementoCanal[]): string | undefined {
  return (
    l.map((c) => (c.quantidade > 1 ? `${c.quantidade}x ${c.nome}` : c.nome)).join(' · ') ||
    undefined
  );
}

/**
 * O unitário de uma LINHA que o canal mandou com o total (item + adicionais), sem perder centavo (INT-R1-01).
 *
 * Arredondar o unitário em 2 casas perdia o resto: a linha de R$ 100,00 com 3 unidades virava 3 × 33,33 = 99,99 na comanda e no
 * caixa. Com 6 casas (a coluna `comanda_item.preco_unitario` é `numeric` sem escala; a NFC-e usa 4 no unitário e o valor do
 * produto em 2), quantidade × unitário volta ao total da linha em centavos — e a divisão exata não muda (51,90 segue 51,9).
 */
export function unitarioDaLinha(linha: number, quantidade: number): number {
  const q = Number(quantidade) > 0 ? Number(quantidade) : 1;
  return Number((Number(linha) / q).toFixed(6));
}

// Normaliza a opção crua de qualquer canal. `campos` diz onde procurar código e qtd.
function complementoDe(o: any, cod: string[], qtd: string[]): ComplementoCanal | null {
  const nome = o?.name ?? o?.nome;
  if (!nome) return null;
  const codigo = cod.map((k) => o?.[k]).find((v) => v != null && v !== '');
  const q = qtd.map((k) => Number(o?.[k])).find((v) => Number.isFinite(v) && v > 0);
  return { nome: String(nome), codigo: codigo != null ? String(codigo) : undefined, quantidade: q ?? 1 };
}

// Taxa que o cliente paga mas NÃO é receita de produto: gorjeta do garçom (repassada a ele)
// e taxa de serviço do pagamento online. Entra no total do pedido e precisa sair do bruto.
export interface TaxaExtraCanal {
  tipo: string; // código cru do canal ('waiter_tip', 'addition_pol'…)
  rotulo: string;
  valor: number;
  /**
   * Quem RECEBE a taxa, quando o canal diz: 'plataforma' (receita do marketplace, cobrada do cliente — fica fora do faturamento
   * da loja) ou 'loja'. Sem o campo, o faturamento decide pelo canal (`common/faturamento.ts`, `taxaDaPlataforma`).
   */
  dono?: 'loja' | 'plataforma';
}

// Um desconto como o canal informou. `quemBanca` é o campo que decide tudo: bancado pela
// LOJA sai do bolso do lojista; bancado pelo MARKETPLACE volta no repasse semanal. Quando o
// canal não diz, fica 'indefinido' — nunca chutar, senão o faturamento mente.
export interface DescontoCanal {
  origem: 'fidelidade' | 'cupom' | 'promocao' | 'cashback' | 'frete' | 'manual' | 'outro';
  rotulo: string; // como o canal chamou (ex.: "fidelidade") — preserva o original
  valor: number;
  alvo?: 'CART' | 'ITEM' | 'DELIVERY_FEE' | string;
  quemBanca: 'loja' | 'marketplace' | 'indefinido';
  campanha?: string;
}

export interface PagamentoCanal {
  codigo?: string; // código cru do canal (ex.: 'ifood-online-pix-payin')
  rotulo: string; // pt-BR p/ exibir
  valor: number;
  prepago: boolean; // true = já pago online (não é "a pagar" na entrega)
  troco?: number | null;
  bandeira?: string;
}

// Classifica o desconto pela ETIQUETA que o canal mandou. O texto varia por plataforma, e
// errar aqui joga o custo no balde errado — por isso casa por palavra-chave e cai em
// 'outro' quando não reconhece (em vez de adivinhar).
export function classificarDesconto(tag: any): DescontoCanal['origem'] {
  const bruto = String(tag ?? '').trim();
  const t = bruto.toLowerCase();
  if (!t) return 'outro';
  // "Desconto via PDV" (tag oficial da Anota Aí) = o operador abateu na mão. Não é programa:
  // é decisão de alguém no balcão, e por isso merece balde próprio (vira trilha de auditoria).
  if (/via pdv|no pdv|manual|operador|gerente/.test(t)) return 'manual';
  if (/fidel|loyal|clube|club|ponto|point|selo|stamp/.test(t)) return 'fidelidade';
  if (/cashback|volta|reembols/.test(t)) return 'cashback';
  if (/cupom|coupon|voucher|promocode/.test(t)) return 'cupom';
  if (/frete|delivery|entrega|shipping/.test(t)) return 'frete';
  if (/promo|desconto|discount|oferta|campanha|campaign/.test(t)) return 'promocao';
  // A Anota Aí documenta que, em cupom, a TAG É O PRÓPRIO CÓDIGO ("CUPOMDENATAL", "NATAL10").
  // Heurística de último recurso: token único, sem espaço, em CAIXA ALTA, com dígito ou 4+
  // letras → é código de cupom. O rótulo original fica guardado de qualquer forma.
  if (/^[A-Z0-9][A-Z0-9._-]{3,}$/.test(bruto)) return 'cupom';
  return 'outro';
}

// Normaliza a forma de pagamento de cada canal para pt-BR (é o que o card mostra).
// Aceita os códigos crus das plataformas ("money", "credit"…) e devolve rótulo pt-BR.
const FORMA_PT: Record<string, string> = {
  money: 'Dinheiro', cash: 'Dinheiro', dinheiro: 'Dinheiro',
  credit: 'Cartão de crédito', credit_card: 'Cartão de crédito', creditcard: 'Cartão de crédito',
  cartao_credito: 'Cartão de crédito', 'crédito': 'Cartão de crédito',
  debit: 'Cartão de débito', debit_card: 'Cartão de débito', cartao_debito: 'Cartão de débito',
  'débito': 'Cartão de débito',
  cartao: 'Cartão', 'cartão': 'Cartão', card: 'Cartão', pos: 'Cartão (maquininha)',
  pix: 'Pix',
  meal_voucher: 'Vale-refeição', food_voucher: 'Vale-alimentação', voucher: 'Vale',
  vr: 'Vale-refeição', va: 'Vale-alimentação',
  online: 'Pago online', prepaid: 'Pago online', wallet: 'Pago online', digital_wallet: 'Pago online',
};
export function formaPtBr(v: any): string {
  const k = String(v ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!k) return 'Não informado';
  if (FORMA_PT[k]) return FORMA_PT[k];
  const s = String(v).trim();
  return s.charAt(0).toUpperCase() + s.slice(1); // fallback: capitaliza o rótulo cru
}

// Mapeia um pedido do iFood (payload da API de pedidos) para o modelo interno.
// `target` do benefit do iFood — enum documentado, ao contrário de campaign.name (texto
// livre, que chega como código interno tipo "FD_DESPIT_27D7135"). null = não reconhecido,
// e aí o chamador tenta pelo nome da campanha.
function classificarAlvoIfood(alvo?: string): DescontoCanal['origem'] | null {
  switch (String(alvo ?? '').toUpperCase()) {
    case 'DELIVERY_FEE': return 'frete';
    case 'ITEM':
    case 'PROGRESSIVE_DISCOUNT_ITEM': return 'promocao'; // desconto no item / combo progressivo
    case 'CART': return 'cupom'; // desconto no subtotal do carrinho
    default: return null;
  }
}

export function adaptarIfood(raw: any): PedidoNormalizado {
  const itens = (raw?.items ?? []).map((it: any) => {
    const compl: ComplementoCanal[] = (it.options ?? [])
      .map((o: any) => complementoDe(o, ['externalCode', 'uniqueId', 'id'], ['quantity']))
      .filter(Boolean) as ComplementoCanal[];
    return {
      codigo: it.externalCode ?? it.uniqueId ?? undefined,
      descricao: it.name ?? 'Item',
      quantidade: Number(it.quantity) || 1,
      // `totalPrice` é a linha COM complementos (doc do iFood: "preço total (item +
      // complementos)", e é o que soma em total.subTotal). `unitPrice` sozinho perdia os
      // adicionais e o item entrava no caixa abaixo do que vendeu.
      precoUnitario: (() => {
        const qtd = Number(it.quantity) || 1;
        const linha = Number(it.totalPrice);
        if (Number.isFinite(linha) && linha > 0) return unitarioDaLinha(linha, qtd);
        // Sem totalPrice: base + adição + complementos, na fórmula da própria doc.
        const base = Number(it.unitPrice ?? it.price) || 0;
        const add = Number(it.addition) || 0;
        const compl = (Number(it.optionsPrice) || 0) / qtd;
        return Number((base + add + compl).toFixed(2));
      })(),
      observacao: it.observations || undefined, // observação real do cliente
      complementos: textoComplementos(compl), // texto p/ KDS/impressão
      complementosItens: compl.length ? compl : undefined,
    };
  });
  const tipo =
    String(raw?.orderType ?? 'DELIVERY').toUpperCase() === 'TAKEOUT'
      ? 'retirada'
      : 'entrega';
  // Pagamento iFood: payments.pending = valor a receber na entrega (dinheiro);
  // methods[].type = PREPAID/ONLINE (pago no app) vs OFFLINE/PENDING (na entrega).
  const pay: any = raw?.payments ?? {};
  const metodo: any = pay?.methods?.[0] ?? (Array.isArray(pay) ? pay[0] : {}) ?? {};
  const pendente = pay?.pending ?? pay?.pendingAmount;
  const tipoPg = String(metodo?.type ?? '').toUpperCase();
  const pago =
    pendente != null ? Number(pendente) <= 0 : tipoPg === 'PREPAID' || tipoPg === 'ONLINE';
  // ===== Dinheiro detalhado (mig 241) =====
  // benefits[] é o ÚNICO lugar onde o iFood diz QUEM BANCOU o desconto, e é o dado que
  // permite conferir o repasse semanal. A regra é da própria doc do iFood:
  //   MERCHANT              → DESCONTO (sai do bolso da loja)
  //   IFOOD/EXTERNAL/CHAIN  → PAGAMENTO (o iFood repassa o valor à loja)
  // Um mesmo benefit pode ser CO-PATROCINADO, então cada patrocinador vira uma linha —
  // somar tudo junto perderia exatamente a separação que interessa.
  const descontos: DescontoCanal[] = [];
  for (const b of raw?.benefits ?? []) {
    const alvo = b?.target ? String(b.target) : undefined;
    const campanha = b?.campaign?.name ? String(b.campaign.name) : undefined;
    const patrocinios = Array.isArray(b?.sponsorshipValues) ? b.sponsorshipValues : [];
    // Sem detalhe de patrocínio não dá para afirmar quem pagou → 'indefinido'.
    if (!patrocinios.length) {
      const v = Number(b?.value) || 0;
      if (v > 0)
        descontos.push({
          origem: classificarDesconto(campanha),
          rotulo: campanha ?? 'benefício',
          valor: v,
          alvo,
          quemBanca: 'indefinido',
          campanha,
        });
      continue;
    }
    for (const s of patrocinios) {
      const v = Number(s?.value) || 0;
      if (v <= 0) continue; // o iFood manda patrocinador com 0 — não é desconto
      const quem = String(s?.name ?? '').toUpperCase();
      descontos.push({
        // Classifica pelo `target`, que é ENUM DOCUMENTADO (CART / ITEM / DELIVERY_FEE /
        // PROGRESSIVE_DISCOUNT_ITEM). O `campaign.name` do iFood é texto livre e vem como
        // código interno opaco ("FD_DESPIT_27D7135_a63_647"), então classificar por ele
        // jogava tudo em "outro". O nome continua guardado como rótulo/campanha, que é o
        // que permite agrupar por campanha específica no relatório.
        origem: classificarAlvoIfood(alvo) ?? classificarDesconto(campanha ?? s?.description),
        // Preserva o patrocinador no rótulo: é o que separa "promoção minha" de
        // "incentivo do iFood" no relatório, já que não existe campo de tipo.
        rotulo: `${quem || 'PATROCINADOR'}${campanha ? ` · ${campanha}` : ''}`,
        valor: v,
        alvo,
        quemBanca: quem === 'MERCHANT' ? 'loja' : quem ? 'marketplace' : 'indefinido',
        campanha,
      });
    }
  }

  // additionalFees do iFood são RECEITA DO IFOOD cobrada do cliente (serviço, intermediação).
  // A doc é explícita: "não devem ser adicionadas à nota fiscal" — logo não é receita da loja
  // e não pode entrar no bruto. O array traz o detalhe (type/description); `total.additionalFees`
  // é só o somatório. Guardamos o detalhe quando vier, para o relatório nomear cada taxa.
  // QUEM RECEBE cada taxa vem em `liabilities` (pedido do dono, 29/11/2026): a "Taxa de serviço" do iFood
  // (`RESTAURANT_SERVICE_FEE_…`, R$ 1,55 no pedido 9295) vem com `[{ name: 'IFOOD', percentage: 100 }]` — receita do iFood, e
  // o faturamento a somava como serviço da loja (R$ 1.499,64 em 1.329 pedidos desde 13/09). A parte do MERCHANT (se o iFood um
  // dia mandar) é da loja; o resto, da plataforma. Sem `liabilities`, a taxa adicional do iFood é dele (a doc).
  const lista = Array.isArray(raw?.additionalFees) ? raw.additionalFees : [];
  const taxasExtras: TaxaExtraCanal[] = [];
  for (const f of lista) {
    const tipo = String(f?.type ?? 'ifood_fee');
    const rotulo = String(f?.description ?? f?.fullDescription ?? f?.type ?? 'Taxa do iFood');
    const valorCent = Math.round((Number(f?.value) || 0) * 100);
    if (valorCent <= 0) continue;
    const pctLoja = Array.isArray(f?.liabilities)
      ? f.liabilities
          .filter((l: any) => String(l?.name ?? '').toUpperCase() === 'MERCHANT')
          .reduce((s: number, l: any) => s + (Number(l?.percentage) || 0), 0)
      : 0;
    const daLojaCent = Math.min(valorCent, Math.round((valorCent * Math.min(100, Math.max(0, pctLoja))) / 100));
    if (valorCent - daLojaCent > 0) taxasExtras.push({ tipo, rotulo, valor: (valorCent - daLojaCent) / 100, dono: 'plataforma' });
    if (daLojaCent > 0) taxasExtras.push({ tipo, rotulo, valor: daLojaCent / 100, dono: 'loja' });
  }
  // Sem o array (payload antigo), cai no somatório para não perder o valor (do iFood, como diz a doc).
  const somaFees = Number(raw?.total?.additionalFees) || 0;
  if (!taxasExtras.length && somaFees > 0)
    taxasExtras.push({ tipo: 'ifood_additional_fees', rotulo: 'Taxas do iFood', valor: somaFees, dono: 'plataforma' });

  const pagamentos: PagamentoCanal[] = (pay?.methods ?? []).map((m: any) => {
    const t = String(m?.type ?? '').toUpperCase();
    return {
      codigo: m?.method ? String(m.method) : undefined,
      rotulo: formaPtBr(m?.method),
      valor: Number(m?.value) || 0,
      prepago: t === 'ONLINE' || t === 'PREPAID',
      // changeFor = a nota com que o cliente vai pagar (o troco sai daí), não o troco.
      troco: m?.cash?.changeFor != null ? Number(m.cash.changeFor) : null,
      bandeira: m?.card?.brand ?? m?.wallet?.name ?? undefined,
    };
  });

  // subTotal é o somatório dos itens — o "valor real do produto" que faltava.
  const subTotal = Number(raw?.total?.subTotal);
  const pagoCliente = Number(raw?.total?.orderAmount ?? raw?.totalAmount) || 0;
  // Quem entrega decide de quem é a taxa: com logística do iFood, o frete cobrado do cliente
  // não é receita da loja (o custo do entregador vem como débito no repasse).
  const entregaPor = String(raw?.delivery?.deliveredBy ?? '').toUpperCase();

  return {
    externalId: raw?.id ? String(raw.id) : undefined,
    displayId: raw?.displayId ? String(raw.displayId) : undefined,
    clienteNome: raw?.customer?.name,
    clienteTelefone: raw?.customer?.phone?.number ?? raw?.customer?.phone,
    documentoCliente: documentoDoCliente(raw),
    tipo,
    endereco: raw?.delivery?.deliveryAddress?.formattedAddress,
    enderecoFiscal: enderecoFiscalCanal(raw?.delivery?.deliveryAddress ?? raw?.delivery?.address),
    itens,
    total: pagoCliente,
    formaPagamento: formaPtBr(metodo?.method ?? (pago ? 'online' : 'money')),
    pago,
    valorBruto: Number.isFinite(subTotal) ? subTotal : undefined,
    descontos: descontos.length ? descontos : undefined,
    pagamentos: pagamentos.length ? pagamentos : undefined,
    taxaEntregaDono: entregaPor === 'MERCHANT' ? 'loja' : entregaPor ? 'marketplace' : undefined,
    valorPagoCliente: pagoCliente,
    taxasExtras: taxasExtras.length ? taxasExtras : undefined,
  };
}

/**
 * Taxa de ENTREGA de um pedido Open Delivery (INT-R1-05). No contrato (o do Delivery Direto e o da Abrasel) ela vem em
 * `otherFees[]` com `type: 'DELIVERY_FEE'` e o preço como objeto `{ value, currency }` — `total` não tem campo de frete. O poller
 * lia `total.deliveryFee` e a taxa de R$ 10,50 entrava como zero (o total do pedido chegava certo). Soma todas as DELIVERY_FEE
 * em reais (moeda ausente ou BRL); `total.deliveryFee` fica só como reserva para provedor fora do padrão.
 */
export function taxaEntregaOpenDelivery(raw: any): number {
  const fees: any[] = Array.isArray(raw?.otherFees) ? raw.otherFees : [];
  const entrega = fees.filter((f) => String(f?.type ?? '').toUpperCase() === 'DELIVERY_FEE');
  if (entrega.length) {
    const centavos = entrega
      .filter((f) => {
        const moeda = String(f?.price?.currency ?? f?.currency ?? 'BRL').toUpperCase();
        return moeda === 'BRL';
      })
      .reduce((s, f) => s + Math.max(0, Math.round((Number(f?.price?.value ?? f?.price) || 0) * 100)), 0);
    return centavos / 100;
  }
  const reserva = Number(raw?.total?.deliveryFee?.value ?? raw?.total?.deliveryFee);
  return Number.isFinite(reserva) && reserva > 0 ? reserva : 0;
}

/**
 * Início da janela de um pedido Open Delivery AGENDADO (`orderTiming: 'SCHEDULED'`, `schedule.scheduledDateTimeStart` /
 * `scheduledDateTimeEnd`); null se imediato. O poller não mandava a janela e o pedido agendado ia para a cozinha na hora
 * (INT-R1-12). Mesma regra do iFood e da Anota Aí: o Regem guarda o INÍCIO da janela em `pedido_externo.agendamento`.
 */
export function agendamentoOpenDelivery(raw: any): Date | null {
  const timing = String(raw?.orderTiming ?? raw?.timing ?? '').toUpperCase();
  if (timing !== 'SCHEDULED') return null;
  const s = raw?.schedule ?? raw?.scheduling ?? {};
  const inicio = s?.scheduledDateTimeStart ?? s?.scheduledDateTime ?? s?.deliveryDateTimeStart ?? null;
  if (!inicio) return null;
  const d = new Date(inicio);
  return isNaN(d.getTime()) ? null : d;
}

// Retorna o INÍCIO da janela de entrega quando o pedido do iFood é AGENDADO
// (orderTiming === 'SCHEDULED'); null se for imediato. Usado para NÃO despachar
// antes da hora marcada (regra do iFood p/ pedidos agendados). Lê os vários
// caminhos possíveis do payload (schedule.deliveryDateTimeStart etc.).
export function agendamentoIfood(raw: any): Date | null {
  const timing = String(raw?.orderTiming ?? raw?.timing ?? '').toUpperCase();
  // O iFood expõe a janela do agendado em `schedule` e/ou `scheduling` (ex.:
  // scheduling.from / .to). Só é agendado quando orderTiming === 'SCHEDULED'.
  const sched = raw?.schedule ?? raw?.scheduling ?? raw?.scheduled ?? {};
  const inicio =
    sched?.deliveryDateTimeStart ??
    sched?.deliveryDateTimeStartLocal ??
    sched?.from ??
    sched?.deliveryDateTime ??
    raw?.delivery?.deliveryDateTime ??
    null;
  if (timing !== 'SCHEDULED') return null;
  if (!inicio) return null;
  const d = new Date(inicio);
  return isNaN(d.getTime()) ? null : d;
}

// Canal genérico: já recebe no formato interno (ou próximo dele).
export function adaptarGenerico(raw: any): PedidoNormalizado {
  return {
    externalId: raw?.externalId ?? raw?.id,
    displayId: raw?.displayId,
    clienteNome: raw?.clienteNome ?? raw?.cliente,
    clienteTelefone: raw?.clienteTelefone,
    tipo: raw?.tipo === 'retirada' ? 'retirada' : 'entrega',
    endereco: raw?.endereco,
    itens: (raw?.itens ?? []).map((it: any) => ({
      produtoId: it.produtoId,
      // Sem isto a variação escolhida no nosso cardápio não chegava à venda: o Suco Grande
      // baixava a ficha do pequeno (o preço vinha certo, calculado pelo cardápio).
      variacaoId: typeof it.variacaoId === 'string' && it.variacaoId ? it.variacaoId : undefined,
      codigo: it.codigo,
      descricao: it.descricao ?? it.nome ?? 'Item',
      quantidade: Number(it.quantidade) || 1,
      precoUnitario: Number(it.precoUnitario ?? it.preco) || 0,
      observacao: it.observacao,
      opcaoIds: Array.isArray(it.opcaoIds) ? it.opcaoIds : undefined, // origem interna (cardápio/totem)
      // Totem: os adicionais vêm por CÓDIGO PDV (o totem não conhece os nossos ids) e o texto
      // deles vai para a cozinha. Sem estes dois campos o pedido retido perdia os adicionais.
      complementos: typeof it.complementos === 'string' && it.complementos ? it.complementos : undefined,
      complementosItens: Array.isArray(it.complementosItens) && it.complementosItens.length ? it.complementosItens : undefined,
    })),
    total: Number(raw?.total) || 0,
    formaPagamento: formaPtBr(raw?.formaPagamento ?? (raw?.pago ? 'online' : 'money')),
    pago: raw?.pago != null ? Boolean(raw.pago) : undefined,
    // ===== Detalhe por origem (mig 241) =====
    // O canal PRÓPRIO (cardápio/totem) é quem calcula os próprios descontos, então ele
    // manda o detalhe pronto aqui — este adaptador só repassa. Quem não mandar continua
    // undefined, e o ingest não inventa nada.
    valorBruto: raw?.valorBruto != null ? Number(raw.valorBruto) : undefined,
    descontos: Array.isArray(raw?.descontos) && raw.descontos.length ? raw.descontos : undefined,
    pagamentos: Array.isArray(raw?.pagamentos) && raw.pagamentos.length ? raw.pagamentos : undefined,
    taxaEntregaDono:
      raw?.taxaEntregaDono === 'loja' || raw?.taxaEntregaDono === 'marketplace'
        ? raw.taxaEntregaDono
        : undefined,
    valorPagoCliente: raw?.valorPagoCliente != null ? Number(raw.valorPagoCliente) : undefined,
    taxasExtras:
      Array.isArray(raw?.taxasExtras) && raw.taxasExtras.length ? raw.taxasExtras : undefined,
  };
}

/**
 * A observação de preparo do item do Open Delivery (INT-R1-48, auditoria de Integrações R1 refeita, 03/12/2026). O contrato
 * (spec do Delivery Direto, `OrderDetails.items[].specialInstructions` — "Instruções especiais para o item", exemplo
 * "Sem cebola"; e `options[].specialInstructions` — "Instruções adicionais para o preparo da opção") manda a instrução em
 * `specialInstructions`; antes só `observation`/`observations` eram lidos e o "Sem cebola" do exemplo oficial chegava à
 * cozinha vazio. Os campos já aceitos continuam valendo: os textos diferentes se juntam com " · ", e a instrução de uma opção
 * entra com o nome dela ("Bacon: bem passado"). Sem texto nenhum → `undefined` (nada de observação vazia).
 */
export function observacaoDoItemOpenDelivery(it: any): string | undefined {
  const texto = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const partes: string[] = [];
  const somar = (t: string) => {
    if (t && !partes.includes(t)) partes.push(t);
  };
  for (const v of [it?.specialInstructions, it?.observation, it?.observations]) somar(texto(v));
  const opcoes: any[] = (Array.isArray(it?.options) ? it.options : Array.isArray(it?.optionsGroups) ? it.optionsGroups : []).flatMap(
    (g: any) => (Array.isArray(g?.options) ? g.options : [g]),
  );
  for (const o of opcoes) {
    const t = texto(o?.specialInstructions);
    if (t) somar(texto(o?.name) ? `${texto(o.name)}: ${t}` : t);
  }
  return partes.length ? partes.join(' · ') : undefined;
}

// Open Delivery (Abrasel): mapeia o pedido do padrão aberto → modelo interno.
// Cobre marketplaces que falam Open Delivery (ex.: Cardápio Web).
export function adaptarOpenDelivery(raw: any): PedidoNormalizado {
  const itens = (raw?.items ?? []).map((it: any) => {
    const compl: ComplementoCanal[] = (it.options ?? it.optionsGroups ?? [])
      .flatMap((g: any) => (g?.options ? g.options : [g]))
      .map((o: any) => complementoDe(o, ['externalCode', 'sku', 'id'], ['quantity']))
      .filter(Boolean) as ComplementoCanal[];
    return {
      codigo: it.externalCode ?? it.sku ?? undefined,
      descricao: it.name ?? 'Item',
      quantidade: Number(it.quantity) || 1,
      // Spec Open Delivery: totalPrice = quantity * (unitPrice + optionsPrice) — é a linha
      // COM os adicionais, e é o que soma em total.itemsPrice. unitPrice sozinho perdia os
      // complementos. A doc manda confiar no totalPrice recebido, não recalcular.
      precoUnitario: (() => {
        const qtd = Number(it.quantity) || 1;
        const linha = Number(it.totalPrice?.value ?? it.totalPrice);
        if (Number.isFinite(linha) && linha > 0) return unitarioDaLinha(linha, qtd);
        const base = Number(it.unitPrice?.value ?? it.unitPrice ?? it.price) || 0;
        const opc = Number(it.optionsPrice?.value ?? it.optionsPrice) || 0;
        return Number((base + opc).toFixed(2));
      })(),
      observacao: observacaoDoItemOpenDelivery(it),
      complementos: textoComplementos(compl),
      complementosItens: compl.length ? compl : undefined,
    };
  });
  const tipoRaw = String(raw?.type ?? raw?.orderType ?? 'DELIVERY').toUpperCase();
  const tipo = tipoRaw === 'TAKEOUT' || tipoRaw === 'TAKEAWAY' ? 'retirada' : 'entrega';
  const addr = raw?.delivery?.deliveryAddress ?? raw?.delivery?.address;
  const endereco =
    addr?.formattedAddress ||
    [addr?.street, addr?.number, addr?.neighborhood, addr?.city].filter(Boolean).join(', ') ||
    undefined;
  // ===== Dinheiro detalhado (mig 241) — spec Open Delivery v1.7.1 (Abrasel) =====
  // ARMADILHA do padrão: em `total.*`, `otherFees[].price` e `discounts[].amount` o valor é
  // um OBJETO Price {value,currency}; já em `payments.methods[].value` é número puro.
  const pv = (x: any) => Number(x?.value ?? x) || 0;

  // discounts[].sponsorshipValues[] diz QUEM BANCA, com rateio explícito:
  //   MERCHANT              → desconto da loja (sai do bolso dela)
  //   MARKETPLACE / CHAIN   → bancado por terceiro (volta no acerto)
  // O código do cupom vem em `discountCode` — é o único campo de rótulo que o padrão tem.
  const descontosOD: DescontoCanal[] = [];
  for (const d of raw?.discounts ?? []) {
    const alvo = d?.target ? String(d.target) : undefined;
    const patroc = Array.isArray(d?.sponsorshipValues) ? d.sponsorshipValues : [];
    if (!patroc.length) {
      const v = pv(d?.amount);
      if (v > 0) descontosOD.push({ origem: 'promocao', rotulo: 'desconto', valor: v, alvo, quemBanca: 'indefinido' });
      continue;
    }
    for (const s of patroc) {
      const v = pv(s?.amount);
      if (v <= 0) continue;
      const quem = String(s?.name ?? '').toUpperCase();
      const codigo = s?.discountCode ? String(s.discountCode) : undefined;
      descontosOD.push({
        origem: codigo ? 'cupom' : alvo === 'DELIVERY_FEE' ? 'frete' : 'promocao',
        rotulo: `${quem || 'PATROCINADOR'}${codigo ? ` · ${codigo}` : ''}`,
        valor: v,
        alvo,
        quemBanca: quem === 'MERCHANT' ? 'loja' : quem ? 'marketplace' : 'indefinido',
        campanha: codigo,
      });
    }
  }

  // otherFees[]: a taxa de ENTREGA tem dono declarado em `receivedBy` — e a doc é explícita
  // que é o destino ECONÔMICO final, não quem coletou o dinheiro. As demais (serviço,
  // gorjeta, pedido mínimo) não são receita de produto.
  const fees = raw?.otherFees ?? [];
  const feeEntrega = fees.find((f: any) => String(f?.type ?? '').toUpperCase() === 'DELIVERY_FEE');
  const recebedor = String(feeEntrega?.receivedBy ?? raw?.delivery?.deliveredBy ?? '').toUpperCase();
  const taxasOD: TaxaExtraCanal[] = fees
    .filter((f: any) => String(f?.type ?? '').toUpperCase() !== 'DELIVERY_FEE')
    .map((f: any) => ({
      tipo: String(f?.type ?? 'outro'),
      rotulo: String(f?.name ?? f?.type ?? 'Taxa'),
      valor: pv(f?.price),
    }))
    .filter((f: TaxaExtraCanal) => f.valor > 0);

  const metodos = raw?.payments?.methods ?? (Array.isArray(raw?.payments) ? raw.payments : []);
  const pagamentosOD: PagamentoCanal[] = metodos.map((m: any) => {
    const t = String(m?.type ?? '').toUpperCase();
    return {
      codigo: m?.method ? String(m.method) : undefined,
      rotulo: formaPtBr(m?.method),
      valor: Number(m?.value) || 0, // número puro neste ponto do padrão
      prepago: t === 'PREPAID' || t === 'ONLINE' || m?.prepaid === true,
      // changeFor = a nota com que o cliente paga (o troco sai daí), não o troco.
      troco: m?.changeFor != null && Number(m.changeFor) > 0 ? Number(m.changeFor) : null,
      bandeira: m?.brand ?? m?.methodInfo ?? undefined,
    };
  });

  const pagoClienteOD = pv(raw?.total?.orderAmount) || Number(raw?.totalAmount) || 0;
  const itemsPrice = raw?.total?.itemsPrice != null ? pv(raw.total.itemsPrice) : undefined;

  return {
    externalId: raw?.id ? String(raw.id) : undefined,
    displayId: raw?.displayId ? String(raw.displayId) : raw?.orderExternalCode,
    clienteNome: raw?.customer?.name,
    clienteTelefone: raw?.customer?.phone?.number ?? raw?.customer?.phoneNumber ?? raw?.customer?.phone,
    documentoCliente: documentoDoCliente(raw),
    tipo,
    endereco,
    enderecoFiscal: enderecoFiscalCanal(addr),
    itens,
    total: pagoClienteOD,
    ...(() => {
      // QUITADO só com o saldo zero (INT-R1-04, como o CAR-D-04 da Anota Aí): antes valia o tipo da PRIMEIRA parcela — Pix
      // pré-pago de R$ 30 e R$ 20,50 em dinheiro na entrega entravam como pagos ou não conforme a ordem da lista, e o pago
      // tirava o dinheiro da conferência da porta. O saldo é o total menos as parcelas pré-pagas; o `payments.pending` do
      // contrato, quando vem, também tem de ser zero. A forma do pedido é a que se cobra na porta (a primeira a receber).
      const temPendenteNoContrato = Number(raw?.payments?.pending?.value ?? raw?.payments?.pending) > 0;
      const comValor = pagamentosOD.some((p) => p.valor > 0);
      const pago = comValor
        ? centavosDevidosNaPorta(pagoClienteOD, pagamentosOD) === 0 &&
          !pagamentosOD.some((p) => !p.prepago && p.valor > 0) &&
          !temPendenteNoContrato
        : !temPendenteNoContrato &&
          (() => {
            // Parcela sem valor (fora do padrão): só o tipo da forma diz alguma coisa.
            const m: any = metodos[0] ?? {};
            const t = String(m?.type ?? m?.prepaid ?? '').toUpperCase();
            return m?.prepaid === true || t === 'PREPAID' || t === 'ONLINE' || t === 'TRUE';
          })();
      const naPorta = pagamentosOD.findIndex((p) => !p.prepago && p.valor > 0);
      const m: any = (naPorta >= 0 && !pago ? metodos[naPorta] : metodos[0]) ?? {};
      return { formaPagamento: formaPtBr(m?.method ?? (pago ? 'online' : 'money')), pago };
    })(),
    valorBruto: itemsPrice,
    descontos: descontosOD.length ? descontosOD : undefined,
    pagamentos: pagamentosOD.length ? pagamentosOD : undefined,
    taxaEntregaDono: recebedor === 'MERCHANT' ? 'loja' : recebedor ? 'marketplace' : undefined,
    valorPagoCliente: pagoClienteOD,
    taxasExtras: taxasOD.length ? taxasOD : undefined,
  };
}

// Cardápio Web (API Aberta nativa): mapeia o objeto Order (docs.cardapioweb.com)
// → modelo interno. De-para de item por CÓDIGO/SKU: o código PDV que o item
// carrega no CW (`items[].external_code`, pode vir null — "Consultar detalhes do
// pedido", conferido em 03/12/2026); sem ele, "cw" + `item_id`, a regra do importador.
export function adaptarCardapioWeb(raw: any): PedidoNormalizado {
  const itens = (raw?.items ?? []).map((it: any) => {
    // De-para: código PDV (external_code) se a loja preencheu; senão o item_id do Cardápio Web prefixado com "cw" — a MESMA
    // função do importador de catálogo (`codigoDoItemCW`), então o item casa com o produto do Regem sem cadastro manual.
    const codigoItem = codigoDoItemCW(it?.external_code, it?.item_id);
    const compl: ComplementoCanal[] = (it.options ?? [])
      .map((o: any) => {
        const c = complementoDe(o, ['external_code'], ['quantity']);
        if (!c) return null;
        // INT-R1-51: sem código PDV, a chave estável da opção — item + `option_group_id` + `option_id` (contrato: "Consultar
        // detalhes do pedido") —, a mesma que o importador grava (`codigoDaOpcaoCW`). Antes procurava `o.item_id`, que a
        // opção não tem: duas opções "Molho" de grupos diferentes chegavam iguais, sem código, e não ligavam a nada.
        c.codigo = codigoExplicitoCW(o?.external_code) ?? codigoDaOpcaoCW(codigoItem, o?.option_group_id, o?.option_id) ?? undefined;
        // INT-R1-51, rodada 2: a identidade da opção lá (grupo + opção), que não muda quando a loja preenche, troca ou tira o
        // `external_code` — a venda casa por ela (`origem_externa`, mig 552) mesmo com o código do Regem diferente.
        const origem = origemDaOpcaoCW(o?.option_group_id, o?.option_id);
        if (origem) c.origem = origem;
        return c;
      })
      .filter(Boolean) as ComplementoCanal[];
    return {
      codigo: codigoItem ?? undefined,
      descricao: it.name ?? 'Item',
      quantidade: Number(it.quantity) || 1,
      // `total_price` é a LINHA com os adicionais (exemplo oficial da API: Hamburguer unit_price 12,90, total_price 28,90 — e a
      // equação do total do pedido soma `items.total_price`). O `unit_price` é só o preço-BASE: usado primeiro, dois
      // hambúrgueres de R$ 51,90 com adicionais entravam na comanda e no caixa por R$ 25,80 (INT-R1-01). Como nos outros canais,
      // a linha dividida pela quantidade, sem perder o centavo (`unitarioDaLinha`); o preço-base só quando a linha não vier.
      precoUnitario: (() => {
        const qtd = Number(it.quantity) || 1;
        const linha = Number(it.total_price);
        if (Number.isFinite(linha) && linha > 0) return unitarioDaLinha(linha, qtd);
        const un = Number(it.unit_price);
        return Number.isFinite(un) && un > 0 ? un : 0;
      })(),
      observacao: it.observation || undefined,
      complementos: textoComplementos(compl),
      complementosItens: compl.length ? compl : undefined,
    };
  });
  const t = String(raw?.order_type ?? 'delivery').toLowerCase();
  const tipo = t === 'delivery' ? 'entrega' : 'retirada'; // takeout/onsite/closed_table → retirada
  const a = raw?.delivery_address ?? {};
  const endereco =
    [a.street, a.number, a.neighborhood, a.city, a.state].filter(Boolean).join(', ') || undefined;
  const pgtos = raw?.payments ?? [];
  const pgto = pgtos[0] ?? {};
  // A API do CW usa payment_type 'online'|'offline' (e status 'paid'). Os campos
  // prepaid/paid/online que checávamos antes NÃO EXISTEM nesse payload — todo pedido
  // pré-pago do Cardápio Web entrava como "a cobrar na entrega".
  const onlinePg = (p: any) =>
    String(p?.payment_type ?? '').toLowerCase() === 'online' || String(p?.status ?? '').toLowerCase() === 'paid';

  // ===== Dinheiro detalhado (mig 241) — spec oficial api-pedidos.json =====
  // discounts[] é o mais bem classificado de todos os canais:
  //   category    → coupon | loyalty | other  (a ORIGEM)
  //   sponsorship → merchant | ifood          (QUEM BANCA)
  //   total_points → pontos de fidelidade gastos (só em category 'loyalty')
  const descontosCW: DescontoCanal[] = (raw?.discounts ?? [])
    .map((d: any) => {
      const cat = String(d?.category ?? '').toLowerCase();
      const kind = String(d?.kind ?? '').toLowerCase();
      const patroc = String(d?.sponsorship ?? '').toLowerCase();
      const origem: DescontoCanal['origem'] =
        cat === 'loyalty' ? 'fidelidade'
        : cat === 'coupon' ? 'cupom'
        : kind === 'free_delivery' ? 'frete'
        : 'outro'; // 'other' = desconto avulso aplicado no pedido
      const rotulo =
        d?.coupon_name ?? d?.coupon_code ??
        (cat === 'loyalty' ? (d?.item_name ? `Resgate: ${d.item_name}` : 'Fidelidade') : 'Desconto');
      return {
        origem,
        rotulo: String(rotulo),
        valor: Number(d?.total) || 0,
        alvo: kind === 'free_delivery' ? 'DELIVERY_FEE' : kind === 'item' ? 'ITEM' : 'CART',
        // O enum de sponsorship só tem merchant|ifood. Ausente = pedido nativo do CW, cujo
        // cupom/fidelidade é programa DA LOJA — por isso 'loja' em vez de 'indefinido'.
        quemBanca: (patroc === 'ifood' ? 'marketplace' : 'loja') as DescontoCanal['quemBanca'],
        campanha: d?.coupon_code ?? (d?.total_points ? `${d.total_points} pontos` : undefined),
      };
    })
    .filter((d: DescontoCanal) => d.valor > 0);

  // Taxas que o cliente paga e NÃO são produto. Atenção: `payment_fee` SOMA no total (é taxa
  // cobrada do cliente atrelada à forma de pagamento), não é desconto de adquirência.
  const taxaPgto = pgtos.reduce((a: number, p: any) => a + (Number(p?.payment_fee) || 0), 0);
  const taxasCW: TaxaExtraCanal[] = [
    { tipo: 'service_fee', rotulo: 'Taxa de serviço', valor: Number(raw?.service_fee) || 0 },
    { tipo: 'additional_fee', rotulo: 'Taxa adicional', valor: Number(raw?.additional_fee) || 0 },
    { tipo: 'payment_fee', rotulo: 'Taxa da forma de pagamento', valor: taxaPgto },
  ].filter((f) => f.valor > 0);

  const pagamentosCW: PagamentoCanal[] = pgtos.map((p: any) => ({
    codigo: p?.payment_method ? String(p.payment_method) : undefined,
    rotulo: formaPtBr(p?.payment_method),
    valor: Number(p?.total) || 0,
    prepago: onlinePg(p),
    // O schema declara `change_for`, mas um exemplo do próprio spec usa `change_of` —
    // aceita os dois para não perder o troco por causa da inconsistência da doc.
    troco: p?.change_for ?? p?.change_of ?? null,
    bandeira: p?.card_brand ?? undefined,
  }));

  // NÃO existe subtotal nesse payload: o bruto é a soma da linha dos itens (a doc declara
  // total = Σ items.total_price + taxas + payment_fee − Σ discounts.total).
  const brutoCW = (raw?.items ?? []).reduce((a: number, it: any) => a + (Number(it?.total_price) || 0), 0);
  const entregaPorCW = String(raw?.delivered_by ?? '').toLowerCase();

  return {
    externalId: raw?.id != null ? String(raw.id) : undefined,
    displayId: raw?.display_id != null ? String(raw.display_id) : undefined,
    clienteNome: raw?.customer?.name,
    clienteTelefone: raw?.customer?.phone,
    documentoCliente: documentoDoCliente(raw),
    tipo,
    endereco,
    enderecoFiscal: enderecoFiscalCanal(a),
    itens,
    total: Number(raw?.total) || 0,
    formaPagamento: formaPtBr(pgto.payment_method ?? (onlinePg(pgto) ? 'online' : 'money')),
    pago: pgtos.length ? pgtos.every(onlinePg) : false,
    valorBruto: brutoCW > 0 ? Number(brutoCW.toFixed(2)) : undefined,
    descontos: descontosCW.length ? descontosCW : undefined,
    pagamentos: pagamentosCW.length ? pagamentosCW : undefined,
    taxaEntregaDono:
      tipo !== 'entrega' ? undefined : entregaPorCW === 'merchant' ? 'loja' : entregaPorCW ? 'marketplace' : undefined,
    valorPagoCliente: Number(raw?.total) || 0,
    taxasExtras: taxasCW.length ? taxasCW : undefined,
  };
}

/**
 * Início da janela de um pedido AGENDADO do Cardápio Web; null se imediato (INT-R2-03, auditoria de Integrações, 30/11/2026).
 * Contrato (docs.cardapioweb.com › Pedidos › Consultar detalhes do pedido, lido em 01/12/2026): `order_timing: 'scheduled'`
 * ("o pedido deve ficar pronto apenas na data agendada, que é enviada no campo `schedule`") e
 * `schedule.scheduled_date_time_start` / `scheduled_date_time_end` em ISO 8601 COM o deslocamento ("2023-06-27T07:40:00-03:00").
 * Antes a consulta e o aviso gravavam `agendamento` nulo (a janela ficava só no bruto) e o pedido ia para a cozinha na hora —
 * a mesma regra do iFood, da Anota Aí e do Open Delivery: o Regem guarda o INÍCIO da janela. O texto sem deslocamento (fora
 * do contrato) é lido como o relógio de parede no fuso da operação, nunca no do servidor (a nuvem roda em UTC).
 */
export function agendamentoCardapioWeb(raw: any, fuso = 'America/Sao_Paulo'): Date | null {
  if (String(raw?.order_timing ?? '').trim().toLowerCase() !== 'scheduled') return null;
  const inicio = raw?.schedule?.scheduled_date_time_start;
  if (typeof inicio !== 'string' || !inicio.trim()) return null;
  const v = inicio.trim();
  // Com o deslocamento (Z ou ±HH:MM) o instante é o do texto; sem ele, o relógio de parede da loja (sem os milissegundos).
  if (/(?:z|[+-]\d{2}:?\d{2})$/i.test(v)) {
    const d = new Date(v);
    return isNaN(d.getTime()) ? null : d;
  }
  return instanteDoRelogio(v.replace(/\.\d+$/, ''), fuso);
}

// 99Food / DiDi Food (openapi.didi-food.com): mapeia o OrderModel da API própria
// do DiDi → modelo interno. Preços vêm em CENTAVOS (int) → dividimos por 100.
// De-para de item por `app_item_id` (o código PDV que subimos no menu do 99food).
// O externalId vem como STRING (order_id 64-bit — nunca convertido a number).
// Tabela oficial de `promo_type` do 99food. Sem ela, toda promoção virava "promoção" genérica
// e o lojista não conseguia saber quanto gastou com cupom vs. clube vs. frete grátis.
// O NOME de cada código vem da coluna "Name" da tabela "Types of Promotions Supported" (Order API › Promotion), nunca da
// descrição: o 3 é "Free Delivery Event" e virou "Frete grátis por valor" pela descrição ("quando o cliente atinge um valor").
// Na Mister Burger, o 3 é a entrega grátis do 1º e do 2º pedido do cliente novo, do contrato da 99 (o dono, 03/12/2026), e
// o nome "por valor" escondia isso (ERR-1233). Quem BANCA não sai daqui — sai de `shop_subside_price`, por promoção: a própria
// doc avisa que o tipo não decide o que vale, e o exemplo dela tem um 3 pago pela 99.
const PROMO_99: Record<number, { nome: string; origem: DescontoCanal['origem'] }> = {
  1: { nome: 'Desconto por pedido mínimo', origem: 'promocao' },
  2: { nome: 'Item em promoção', origem: 'promocao' },
  3: { nome: 'Campanha de entrega grátis', origem: 'frete' },
  4: { nome: 'Leve X pague Y', origem: 'promocao' },
  10: { nome: 'Cupom no pedido', origem: 'cupom' },
  11: { nome: 'Cupom em item', origem: 'cupom' },
  12: { nome: 'Cupom de entrega', origem: 'cupom' },
  20: { nome: 'Desconto de entrega (membro 99food)', origem: 'frete' },
  30: { nome: 'Entrega compartilhada', origem: 'frete' },
  34: { nome: 'Clube 99food', origem: 'fidelidade' },
  100: { nome: 'Cliente novo', origem: 'promocao' },
  101: { nome: 'Cliente recorrente', origem: 'promocao' },
};

export function adaptarDidiFood(raw: any): PedidoNormalizado {
  const itens = (raw?.order_items ?? []).map((it: any) => {
    const compl: ComplementoCanal[] = (it.sub_item_list ?? [])
      .map((s: any) => complementoDe(s, ['app_item_id', 'sku_id'], ['amount']))
      .filter(Boolean) as ComplementoCanal[];
    const qtd = Number(it.amount) || 1;
    const unitCents = Number(it.sku_price ?? (Number(it.total_price) || 0) / qtd) || 0;
    return {
      codigo: it.app_item_id ?? undefined,
      descricao: it.name ?? 'Item',
      quantidade: qtd,
      precoUnitario: unitCents / 100,
      observacao: it.remark || undefined,
      complementos: textoComplementos(compl),
      complementosItens: compl.length ? compl : undefined,
    };
  });
  const addr = raw?.receive_address ?? {};
  const endereco =
    [addr.poi_address, addr.house_number, addr.city].filter(Boolean).join(', ') || undefined;
  // O telefone do cliente (o dono, 02/12/2026): a 99 manda o `calling_code` JÁ com o "+" ("+55") e o pedido saía
  // "++55 21…" desde agosto. E desde 01/12 o `phone` vem igual ao número virtual da 99 (`common/telefone-da-99.ts`): sem o
  // celular, fica o número virtual (sem o 0 da frente) para a tela e a via — o localizador vai junto no `raw`, como a
  // central do iFood. Quem precisa do CELULAR (cadastro, WhatsApp, código sem internet) usa `contatoDa99(raw).celular`.
  const contato = contatoDa99(raw);
  const tel = contato.celular ?? contato.virtual ?? undefined;
  const totalCents =
    Number(
      raw?.price?.customer_need_paying_money ??
        raw?.price?.real_pay_price ??
        raw?.price?.real_price ??
        raw?.price?.order_price,
    ) || 0;
  // pay_type: 1 online · 2 dinheiro · 3 pos(cartão) · 4 wallet(online) — LEGADO, diz a doc "Get Order Details" da 99 ("use
  // pay_channel"). O dono, 02/12/2026: a maquininha da entrega (262 crédito, 263 débito, 264 vale-refeição) chega com
  // pay_type 2 — o do dinheiro — e o pedido saía "Dinheiro" (133 pedidos desde agosto, nenhum de dinheiro de verdade). O
  // `pay_channel` decide quando é um dos que se pagam NA ENTREGA; o resto (Pix, cartão online, vale online, carteira) é
  // pago no app, como antes; sem o canal, o `pay_type`.
  const PAY: Record<number, string> = { 1: 'online', 2: 'money', 3: 'cartao', 4: 'online' };
  const NA_ENTREGA_99: Record<number, string> = { 153: 'money', 154: 'pos', 262: 'credit', 263: 'debit', 264: 'meal_voucher' };
  const payType = Number(raw?.pay_type);
  const formaNaEntrega = NA_ENTREGA_99[Number(raw?.pay_channel)];
  const forma99 = formaNaEntrega ?? PAY[payType] ?? 'online';
  const pagoOnline = formaNaEntrega ? false : payType === 1 || payType === 4;
  const p = raw?.price ?? {};
  const cent = (v: any) => (Number(v) || 0) / 100;

  // ===== Dinheiro detalhado (mig 241) =====
  // `shop_subside_price` é o campo que diz QUEM BANCA: é a parte da promoção que a LOJA
  // subsidiou. O resto (promo_discount − shop_subside_price) é o 99food que pagou e que
  // volta no repasse. Sem isso, toda promoção do 99food virava custo da loja.
  const promocoes = raw?.promotions ?? [];
  const descontos: DescontoCanal[] = [];
  for (const pr of promocoes) {
    const total = Number(pr?.promo_discount) || 0;
    const daLoja = Number(pr?.shop_subside_price) || 0;
    const doApp = total - daLoja;
    const t = Number(pr?.promo_type);
    // Código fora da tabela oficial (o 1000 chegou 7 vezes, pago pela 99, sobre os itens): diz que a 99 não o lista, com o
    // número, em vez do "promo_type 1000" cru. Sem alvo, conta como desconto de produto — o que os 7 pedidos mostram.
    const nome = PROMO_99[t]?.nome ?? (pr?.promo_type != null ? `Promoção não listada pela 99 (tipo ${pr.promo_type})` : 'promoção');
    const origem = PROMO_99[t]?.origem ?? 'promocao';
    // O "Cupom de entrega" (12, "Coupon on the delivery fee" — Order API › Promotion) também é desconto da TAXA: a 99 o soma
    // no `delivery_discount` e o `delivery_price` já vem sem ele (conferido em 139 de 139 pedidos da nuvem em 03/12/2026).
    // Sem o alvo, entrava como desconto de produto — o da loja tiraria o mesmo dinheiro duas vezes (faturamento.ts).
    const alvo = origem === 'frete' || t === 12 ? 'DELIVERY_FEE' : undefined;
    if (daLoja > 0)
      descontos.push({ origem, rotulo: `Loja · ${nome}`, valor: cent(daLoja), alvo, quemBanca: 'loja', campanha: nome });
    if (doApp > 0)
      descontos.push({ origem, rotulo: `99food · ${nome}`, valor: cent(doApp), alvo, quemBanca: 'marketplace', campanha: nome });
  }
  // ATENÇÃO: `promotions[]` JÁ INCLUI as promoções de entrega (confirmado no exemplo oficial:
  // items_discount 2.488.000 + delivery_discount 400.000 = soma de promotions[]). Somar
  // `delivery_discount` por cima contaria o desconto de frete DUAS VEZES. Ele só entra como
  // fallback quando o pedido vem sem `promotions[]` (modelo de preço 1, que não tem o array).
  const descEntrega = Number(p?.delivery_discount) || 0;
  if (!promocoes.length && descEntrega > 0)
    descontos.push({ origem: 'frete', rotulo: 'Desconto na entrega', valor: cent(descEntrega), alvo: 'DELIVERY_FEE', quemBanca: 'indefinido' });

  // others_fees: gorjeta do entregador, taxa de serviço e taxa de pedido mínimo. Nenhuma é
  // receita de produto — a gorjeta inclusive é do entregador, não da loja.
  const of = p?.others_fees ?? {};
  const taxasExtras: TaxaExtraCanal[] = [
    { tipo: 'total_tip_money', rotulo: 'Gorjeta do entregador', valor: cent(of?.total_tip_money) },
    { tipo: 'service_price', rotulo: 'Taxa de serviço', valor: cent(of?.service_price ?? p?.service_price) },
    { tipo: 'small_order_price', rotulo: 'Taxa de pedido mínimo', valor: cent(of?.small_order_price) },
    { tipo: 'meal_top_up_price', rotulo: 'Complemento de pedido mínimo', valor: cent(of?.meal_top_up_price ?? p?.meal_top_up_price) },
  ].filter((f) => f.valor > 0);

  // O TROCO (Order API › Get Order Details, conferida em 03/12/2026): `change_for` é a nota que o cliente informa no app para
  // o entregador levar o troco — "Both platform delivery and merchant self-delivery require cash payment scenarios" —, e o
  // Regem guarda em `troco` a nota (como o `changeFor` do iFood), não a diferença. O Regem dizia "o 99food não informa troco"
  // (ERR-1227). A página põe todo PREÇO em inteiro na menor unidade (centavos); a unidade do `change_for` não vem escrita e a
  // loja nunca teve pedido em dinheiro na 99 (0 de 1.038 até 03/12) — então só vale a nota que cobre o valor a pagar: uma
  // nota menor que a conta não existe, e nada de troco errado na via. Só no pagamento na entrega em dinheiro.
  const notaDoCliente = Number(raw?.change_for) / 100;
  const troco99 =
    forma99 === 'money' && Number.isFinite(notaDoCliente) && notaDoCliente > 0 && notaDoCliente >= totalCents / 100
      ? notaDoCliente
      : null;
  const pagamentos: PagamentoCanal[] = [
    {
      codigo: raw?.pay_channel != null ? `pay_channel_${raw.pay_channel}` : payType ? `pay_type_${payType}` : undefined,
      rotulo: formaPtBr(forma99),
      valor: totalCents / 100,
      prepago: pagoOnline,
      troco: troco99,
    },
  ];

  // delivery_type: 1 = entrega do 99food · 2 = entrega da loja · 0 = retirada.
  // Com a logística do 99food, o frete cobrado do cliente NÃO é receita da loja.
  const delivType = Number(raw?.delivery_type);
  // fulfillment_mode 1 = retirada no balcão. Antes o tipo era 'entrega' fixo e TODO pedido
  // de retirada da 99 entrava como entrega no Regem.
  const retirada = Number(raw?.fulfillment_mode) === 1 || delivType === 0;

  return {
    externalId: raw?.order_id != null ? String(raw.order_id) : undefined,
    displayId: raw?.order_index != null ? String(raw.order_index) : undefined,
    clienteNome: addr.name ?? addr.first_name,
    clienteTelefone: tel,
    documentoCliente: documentoDoCliente(raw),
    tipo: retirada ? 'retirada' : 'entrega',
    endereco,
    enderecoFiscal: enderecoFiscalCanal(addr),
    itens,
    total: totalCents / 100,
    formaPagamento: formaPtBr(forma99),
    pago: pagoOnline, // online/wallet = pago; dinheiro/pos = na entrega
    // order_price = soma dos itens SEM promoção e SEM entrega: é o bruto do produto.
    valorBruto: p?.order_price != null ? cent(p.order_price) : undefined,
    descontos: descontos.length ? descontos : undefined,
    pagamentos,
    taxaEntregaDono: retirada ? undefined : delivType === 2 ? 'loja' : delivType === 1 ? 'marketplace' : undefined,
    valorPagoCliente: totalCents / 100,
    taxasExtras: taxasExtras.length ? taxasExtras : undefined,
  };
}

// Anota Aí (api-parceiros.anota.ai): mapeia o Order Model → modelo interno. O objeto
// pode vir dentro de `info` (PING - GET ORDER: { success, info: {...} }) ou já ser o
// pedido. Preços em REAIS (não centavos). De-para de item por `externalId` (código PDV).
/**
 * O id do pedido no detalhe do Anota Aí (`info._id`, ou `id`), como texto — o MESMO que o adaptador grava como `externalId`.
 * O ciclo confere que é o id que a lista trouxe ANTES de gravar (INT-R1-65): o detalhe de outro pedido, ou sem id, não vale.
 * Sem id (ausente, vazio, objeto) → `null`.
 */
export function idDoPedidoAnotaAi(raw: any): string | null {
  const o = raw?.info ?? raw ?? {};
  const id = o?._id ?? o?.id;
  if (typeof id === 'number' && Number.isFinite(id)) return String(id);
  return typeof id === 'string' && id.trim() ? id.trim() : null;
}

export function adaptarAnotaAi(raw: any): PedidoNormalizado {
  const o = raw?.info ?? raw ?? {};
  const itens = (o.items ?? []).map((it: any) => {
    const compl: ComplementoCanal[] = (it.subItems ?? [])
      .map((s: any) => complementoDe(s, ['externalId', 'internalId'], ['quantity']))
      .filter(Boolean) as ComplementoCanal[];
    const qtd = Number(it.quantity) || 1;
    return {
      codigo: it.externalId ?? it.internalId ?? undefined,
      descricao: it.name ?? 'Item',
      quantidade: qtd,
      // `total` é a linha COM os adicionais (payload real: price 13 + bacon 2,50 + ovo 2,00
      // = total 17,50). Usar `price` gravava só a base e perdia os adicionais — o item
      // entrava no caixa abaixo do que de fato vendeu. Prefere `total`; cai em `price`
      // (mais os subitens) só quando a plataforma não mandar o total da linha.
      // A doc da Anota Aí nomeia os campos como `amount`/`totalPrice`; o payload real de
      // produção manda `price`/`total`. Aceita os dois para não depender da versão.
      precoUnitario:
        Number(it.total ?? it.totalPrice) > 0
          ? unitarioDaLinha(Number(it.total ?? it.totalPrice), qtd)
          : Number(
              (
                (Number(it.price ?? it.amount) || 0) +
                (it.subItems ?? []).reduce(
                  (a: number, s: any) => a + (Number(s?.total ?? s?.totalPrice ?? s?.price ?? s?.amount) || 0),
                  0,
                )
              ).toFixed(2),
            ),
      observacao: (it.observation ?? it.obs ?? it.note ?? it.comment) || undefined,
      complementos: textoComplementos(compl),
      complementosItens: compl.length ? compl : undefined,
    };
  });
  // type: DELIVERY → entrega · TAKE (retirada no local) / LOCAL (consumo no local) → retirada
  const tipo = String(o.type ?? 'DELIVERY').toUpperCase() === 'DELIVERY' ? 'entrega' : 'retirada';
  const a = o.deliveryAddress ?? {};
  const endereco =
    a.formattedAddress ||
    [a.streetName, a.streetNumber, a.neighborhood, a.city, a.state].filter(Boolean).join(', ') ||
    undefined;
  const pgto = (o.payments ?? [])[0] ?? {};
  const eid = idDoPedidoAnotaAi(raw) ?? undefined;
  // Anota Aí: pagamento online quando o pedido já vem pago (flag online/prepaid) ou
  // quando o método é PIX/cartão online. Dinheiro = na entrega.
  const online = Boolean(
    pgto.online ?? pgto.prepaid ?? pgto.paid ?? o.paidOnline ?? o.isPaid ?? o.online,
  );

  // ===== Dinheiro detalhado (mig 241) =====
  // A Anota Aí manda `discounts[]` com a ETIQUETA do programa: {tag:'fidelidade',
  // amount:32.5, target:'CART'}. Sem ler isso, um resgate de fidelidade que zera o pedido
  // chega ao Regem como um pedido de R$0,00 e o custo do programa some.
  // QUEM BANCA: a Anota Aí é o canal PRÓPRIO da loja (white-label) — cupom, fidelidade e
  // cashback ali saem do bolso dela. MAS `salesChannel` pode vir 'ifood' (pedido do iFood
  // importado pela integração deles); nesse caso não dá para afirmar quem patrocinou, e
  // chutar 'loja' viraria custo falso — então fica 'indefinido' e o ingest trata com
  // prudência. Só afirmamos 'loja' quando o pedido nasceu mesmo na Anota Aí.
  const daCasa = String(o.salesChannel ?? 'anotaai').toLowerCase() !== 'ifood';
  const descontos: DescontoCanal[] = (o.discounts ?? [])
    .map((d: any) => ({
      origem: classificarDesconto(d?.tag ?? d?.description ?? d?.name),
      rotulo: String(d?.tag ?? d?.description ?? d?.name ?? 'desconto'),
      valor: Number(d?.amount ?? d?.value) || 0,
      alvo: d?.target ? String(d.target) : undefined,
      quemBanca: (daCasa ? 'loja' : 'indefinido') as DescontoCanal['quemBanca'],
    }))
    .filter((d: DescontoCanal) => d.valor > 0);

  // payments[] traz muito mais do que a flag de pago: valor por método (pagamento dividido),
  // `changeFor` (o TROCO, que hoje se perde e o entregador sai sem saber) e `cardSelected`
  // (a bandeira). Guardamos o detalhe inteiro.
  const pagamentos: PagamentoCanal[] = (o.payments ?? []).map((p: any) => ({
    codigo: p?.code ? String(p.code) : undefined,
    rotulo: formaPtBr(p?.name ?? p?.code),
    valor: Number(p?.value) || 0,
    prepago: Boolean(p?.prepaid ?? p?.online ?? p?.paid),
    troco: p?.changeFor != null && Number(p.changeFor) > 0 ? Number(p.changeFor) : null,
    bandeira: p?.cardSelected ? String(p.cardSelected) : undefined,
  }));

  // Gorjeta do garçom / taxa de serviço do pagamento online. Entram no total do pedido mas
  // não são produto — somá-las ao faturamento infla a margem e tira a base do rateio do garçom.
  const taxasExtras: TaxaExtraCanal[] = (o.additionalFees ?? [])
    .map((f: any) => ({
      tipo: String(f?.type ?? 'outro'),
      rotulo: String(f?.description ?? f?.type ?? 'Taxa'),
      valor: Number(f?.value) || 0,
    }))
    .filter((f: TaxaExtraCanal) => f.valor > 0);

  const taxa = Number(o.deliveryFee) || 0;
  const somaDesc = descontos.reduce((a, d) => a + d.valor, 0);
  const somaExtras = taxasExtras.reduce((a, f) => a + f.valor, 0);
  const pagoCliente = Number(o.total) || 0;
  // Bruto dos PRODUTOS = o que o cliente pagou + o que foi abatido − entrega − taxas extras.
  // Confirmado nos payloads oficiais: itens 10 + gorjeta 1 = total 11 → bruto 10.
  // São todos valores DECLARADOS pela plataforma; não é estimativa nossa.
  const bruto = Number((pagoCliente + somaDesc - taxa - somaExtras).toFixed(2));

  return {
    externalId: eid != null ? String(eid) : undefined,
    displayId: o.shortReference != null ? String(o.shortReference) : undefined,
    clienteNome: o.customer?.name,
    clienteTelefone: o.customer?.phone,
    documentoCliente: documentoDoCliente(o),
    enderecoFiscal: enderecoFiscalCanal(a),
    tipo,
    endereco,
    itens,
    total: pagoCliente,
    formaPagamento: formaPtBr(pgto.name ?? pgto.code ?? (online ? 'online' : 'money')),
    // Quitado só quando TODAS as parcelas vieram pré-pagas (CAR-D-04 da revisão de 25/11/2026): antes valia a flag da PRIMEIRA — R$ 30
    // de Pix antecipado e R$ 20 em dinheiro na entrega entravam como pago (o dinheiro nunca era conferido) ou não, conforme a ordem
    // da lista. Com parcela a receber, o pedido fica a receber e a porta cobra só o resto (`valor-na-porta.ts`).
    pago: pagamentos.length ? Boolean(o.paidOnline ?? o.isPaid ?? o.online) || todasPrePagas(pagamentos) : online,
    valorBruto: bruto >= 0 ? bruto : undefined,
    descontos: descontos.length ? descontos : undefined,
    pagamentos: pagamentos.length ? pagamentos : undefined,
    // A taxa da Anota Aí é cobrada do cliente e compõe o pedido → é receita da LOJA.
    taxaEntregaDono: taxa > 0 ? 'loja' : undefined,
    valorPagoCliente: pagoCliente,
    taxasExtras: taxasExtras.length ? taxasExtras : undefined,
  };
}

// Início da janela de um pedido AGENDADO do Anota Aí (schedule_order.date, em UTC-0);
// null se imediato. Usado p/ não despachar antes da hora (igual ao iFood agendado).
export function agendamentoAnotaAi(raw: any): Date | null {
  const o = raw?.info ?? raw ?? {};
  const inicio = o?.schedule_order?.date;
  if (!inicio) return null;
  const d = new Date(inicio);
  return isNaN(d.getTime()) ? null : d;
}

// Mapeia um status EXTERNO (string livre, PT/EN, de qualquer plataforma) para o
// estágio do fluxo do Regem. Lenient por palavra-chave — robusto a valores que a
// doc não documenta. Retorna null quando é "novo/confirmado/em produção" (o pedido
// segue o fluxo normal de ingestão) ou quando não reconhece.
//
// Hoje só o Cardápio Web usa (a lista e o aviso dele). As 12 situações da API dele (docs.cardapioweb.com › Pedidos ›
// Polling de pedidos, lidas em 16/11/2026): waiting_confirmation, pending_payment, pending_online_payment,
// scheduled_confirmed, confirmed, ready, released, waiting_to_catch, delivered, canceling, canceled, closed.
// Três não casavam com palavra nenhuma e caíam em "fluxo normal" (ERR-496): o pedido que a loja despachava ou
// finalizava no painel do Cardápio Web ficava parado no Regem — 137 pedidos `closed` seguiam "novo" numa empresa.
const SITUACOES_DO_CARDAPIO_WEB: Record<string, 'pronto' | 'despachado' | 'concluido'> = {
  waiting_to_catch: 'pronto', // "Despachar pedido" de retirada/mesa: liberado, esperando o cliente
  released: 'despachado', // "Despachar pedido" de entrega: liberado para a saída (a retirada vira "pronto" no reflexo)
  closed: 'concluido', // "Finalizar pedido": estado final, não volta
};

/** A situação do Cardápio Web que é SOLICITAÇÃO de cancelamento, reversível (INT-R2-01) — não muda o pedido. */
export const SOLICITACAO_DE_CANCELAMENTO_CW = 'canceling';

export function mapStatusExterno(
  valor: unknown,
): 'pronto' | 'despachado' | 'concluido' | 'cancelado' | null {
  const s = String(valor ?? '').toLowerCase().trim();
  if (!s) return null;
  // O vocabulário do canal pelo valor EXATO, antes das palavras soltas (V20: a lista oficial, não a adivinhação).
  if (Object.prototype.hasOwnProperty.call(SITUACOES_DO_CARDAPIO_WEB, s)) return SITUACOES_DO_CARDAPIO_WEB[s];
  // `canceling` NÃO é cancelado (INT-R2-01; o ERR-496 deixava em aberto). A documentação define (Polling de pedidos e
  // Detalhe do pedido, lidos em 01/12/2026): "pedido em processo de cancelamento. Uma vez nesse status o pedido irá para o
  // status `canceled` ou então voltará para o status anterior. Usado no caso de pedidos com pagamento por cartão de crédito
  // online". Casava com "cancel" e virava cancelado — terminal: o estorno saía e o retorno ao estado anterior era barrado.
  // Agora não anda o pedido; quem chama abre a solicitação na central (`CardapioWebService.aplicarSituacao`). Só `canceled`
  // cancela.
  if (s === SOLICITACAO_DE_CANCELAMENTO_CW) return null;
  if (/cancel|reject|negad|denied|recus|declin/.test(s)) return 'cancelado';
  if (/deliver(ed)?|conclu|finish|finaliz|complet|entreg|done/.test(s)) return 'concluido';
  if (/rota|route|dispatch|transit|saiu|out.?for|shipping|a.?caminho|em.?entrega/.test(s)) return 'despachado';
  if (/ready|pronto|prepared/.test(s)) return 'pronto';
  return null; // pending | confirmed | production | preparo → fluxo normal
}

export function adaptar(canal: string, raw: any): PedidoNormalizado {
  if (canal === 'ifood') return adaptarIfood(raw);
  if (canal === 'anotaai') return adaptarAnotaAi(raw);
  if (canal === 'open_delivery' || canal === 'delivery_direto') return adaptarOpenDelivery(raw);
  if (canal === 'cardapio_web') return adaptarCardapioWeb(raw);
  if (canal === '99food') return adaptarDidiFood(raw);
  return adaptarGenerico(raw);
}
