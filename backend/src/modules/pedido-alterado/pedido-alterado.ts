import { BadRequestException } from '@nestjs/common';
import { exigirBooleano } from '../../common/exigir';
import { misterAutorizacoesLigado } from '../../common/mister-autorizacoes';
import { caixaAltaNaVia, textoNaVia } from '../../common/texto-na-via';
import { type LimiteDeCancelamentos, lerLimiteDeCancelamentos } from '../cardapio/limite-de-cancelamentos';
import { parcelasReconciliadas, pedidoSemCusto } from '../delivery/valor-na-porta';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO ALTERADO (pedido do dono, 03/11/2026; protótipo `mockups/regem-alteracao-pedido.html`, aprovado no mesmo dia —
// decisões 3A, 4A, 5A, 6A, 7 e 8; mig 362). As regras puras da alteração do pedido de canal — quem chama é
// `DeliveryService.alterar` (a equipe, pelo painel) e, no PR 3, o robô do WhatsApp, pelo mesmo caminho.
//
// O que a alteração de antes deixava de fazer (medido em 03/11): a lista de itens que o painel, o app do entregador, a
// página do pedido e o robô leem (`pedido_externo.itens`) continuava a antiga; o valor a cobrar e o troco do entregador
// também; a cozinha recebia o item novo num cartão separado e o tirado sumia sem aviso; a via saía sem destaque, numa
// impressora só; e ninguém sabia quem tinha alterado. Em 60 dias, `alterado` = 0: a alteração nunca foi usada.

/** Os canais em que quem manda no pedido é a plataforma: o Regem não altera (o pedido e o pagamento são dela). */
export const CANAIS_SEM_ALTERACAO = ['ifood', '99food', 'keeta', 'rappi'];

/** O pedido de canal aceito e ainda na loja: dá para mudar os itens e o endereço. Depois que sai, vai para a equipe. */
export const STATUS_ALTERAVEL = ['confirmado', 'pronto'];

export const podeAlterarNoCanal = (canal: unknown) => !CANAIS_SEM_ALTERACAO.includes(String(canal ?? '').toLowerCase());

// ===== A alteração pedida na NUVEM para a loja que tem servidor ligado (V53) =====
// A tela da nuvem (e o robô, que roda na nuvem) não mexe na cozinha nem nas impressoras da loja: grava a alteração como
// "pedida" e manda um comando ao servidor da loja; QUEM DECIDE (aplicada | recusada) é só o servidor da loja, pelo mesmo
// `alterar` da equipe. A nuvem nunca decide — assim os dois lados nunca discordam (o sincronismo só garante que a decisão
// não volta a "pedida": `naoVoltaAPedida`/`decisaoVence` no sync.service e `condicaoSobrescrever` no sync-daemon).

/** A versão do servidor da loja que aplica a alteração vinda da nuvem. Mais antigo: a tela da nuvem recusa com o motivo. */
export const VERSAO_QUE_APLICA_ALTERACAO = '1.30.13';

/**
 * A versão do servidor da loja que aplica a TROCA DE TIPO (retirada ↔ entrega — C9, protótipo
 * `mockups/regem-retirada-entrega.html`, aprovado pelo dono em 30/11/2026): a mais antiga aplicaria só o endereço e a taxa
 * e deixaria o tipo como estava. Mais antigo: a troca vai para a equipe (o robô diz antes — V74) e a gravação recusa. Vale
 * também para a OBSERVAÇÃO NOVA (RE-7, a mesma release): a mais antiga não a conhece e não mudaria nada.
 */
export const VERSAO_QUE_TROCA_O_TIPO = '1.30.17';

export type TipoDoPedido = 'entrega' | 'retirada';

/**
 * O tipo que a alteração pede (C9): ausente = não muda. Só "entrega" ou "retirada" — o pedido no local (mesa) e o resto não
 * trocam por aqui.
 */
export function lerTipoDaAlteracao(v: unknown): TipoDoPedido | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (v !== 'entrega' && v !== 'retirada') throw new BadRequestException('Tipo do pedido: "entrega" ou "retirada".');
  return v;
}

/** A origem do cartão da cozinha pelo tipo do pedido de canal (a regra do aceite): retirada → balcão; entrega → delivery. */
export const origemDoCartaoPeloTipo = (tipo: TipoDoPedido) => (tipo === 'retirada' ? 'balcao' : 'delivery');

/** A "pedida" tem validade: o servidor da loja que a recebe depois disso recusa ("chegou tarde") — a mesma regra que a
 *  tela usa para mostrar "a loja não respondeu" (V80: a regra é UMA). */
export const VALIDADE_DA_PEDIDA_MIN = 5;

export const pedidaVencida = (criadaEm: Date | string | null | undefined, agora = Date.now()) =>
  criadaEm != null && agora - new Date(criadaEm).getTime() > VALIDADE_DA_PEDIDA_MIN * 60_000;

/** O som do KDS no pedido alterado (decisão 6A): toca ao chegar e repete até o "Visto" — o padrão é a cada 1 minuto. */
export const SONS_DO_ALTERADO = ['uma', '1min', '2min'] as const;
export type SomDoAlterado = (typeof SONS_DO_ALTERADO)[number];
export const SOM_DO_ALTERADO_PADRAO: SomDoAlterado = '1min';

/**
 * O grupo "Pedido alterado" dos ajustes do atendimento, conferido antes de gravar qualquer grupo: o som do KDS (`som`)
 * e "O robô faz mudanças simples" (`roboMuda` — `robo_config.muda_pedido`, mig 363). O que não vem fica como estava (V16);
 * o liga/desliga só como verdadeiro/falso (V15). Nada dos dois: recusa.
 */
export function lerAjusteAlterado(dto: unknown): {
  som?: SomDoAlterado;
  roboMuda?: boolean;
  roboCobraPix?: boolean;
  clienteCancela?: boolean;
  cancelaPorDia?: LimiteDeCancelamentos;
  roboMudaForma?: boolean;
  roboTrocaNotaCpf?: boolean;
  roboDevolvePix?: boolean;
} {
  const d = (dto ?? {}) as any;
  const r: {
    som?: SomDoAlterado;
    roboMuda?: boolean;
    roboCobraPix?: boolean;
    clienteCancela?: boolean;
    cancelaPorDia?: LimiteDeCancelamentos;
    roboMudaForma?: boolean;
    roboTrocaNotaCpf?: boolean;
    roboDevolvePix?: boolean;
  } = {};
  if (d.som !== undefined) {
    if (!(SONS_DO_ALTERADO as readonly string[]).includes(d.som))
      throw new BadRequestException('Som do pedido alterado: escolha "uma vez", "a cada 1 minuto" ou "a cada 2 minutos".');
    r.som = d.som;
  }
  if (d.roboMuda !== undefined) r.roboMuda = exigirBooleano(d.roboMuda, 'O robô faz mudanças simples');
  // "O robô cobra no Pix o item posto em pedido já pago" (mig 373; nasce desligado).
  if (d.roboCobraPix !== undefined) r.roboCobraPix = exigirBooleano(d.roboCobraPix, 'O robô cobra no Pix o item posto em pedido já pago');
  // "O cliente cancela pelo atendente" (mig 529, C12; nasce ligado).
  if (d.clienteCancela !== undefined) r.clienteCancela = exigirBooleano(d.clienteCancela, 'O cliente cancela pelo atendente');
  // O limite de cancelamentos por dia (mig 651, SQ-12; nasce sem limite). Com a parte desligada, a tela não o mostra e ele não vale.
  if (d.cancelaPorDia !== undefined && misterAutorizacoesLigado()) r.cancelaPorDia = lerLimiteDeCancelamentos(d.cancelaPorDia);
  // C14/E4 (mig 539; nascem ligados).
  if (d.roboMudaForma !== undefined) r.roboMudaForma = exigirBooleano(d.roboMudaForma, 'O cliente muda a forma de pagamento pelo atendente');
  if (d.roboTrocaNotaCpf !== undefined) r.roboTrocaNotaCpf = exigirBooleano(d.roboTrocaNotaCpf, 'O atendente troca a nota para pôr o CPF');
  // Mig 557 (EP-10; nasce desligado).
  if (d.roboDevolvePix !== undefined) r.roboDevolvePix = exigirBooleano(d.roboDevolvePix, 'O atendente devolve no Pix o item tirado de pedido pago');
  if (Object.values(r).every((v) => v === undefined))
    throw new BadRequestException('Pedido alterado: nada para salvar (o som do KDS ou os ajustes do robô).');
  return r;
}

export interface ItemDaMudanca {
  acao: 'por' | 'tirar';
  descricao: string;
  quantidade: number;
  valor: number; // o valor da linha (unitário × quantidade)
}

export interface Mudanca {
  itens: ItemDaMudanca[];
  endereco: { de: string | null; para: string; referencia: string | null } | null;
  taxa: { de: number; para: number } | null;
  troco: { de: number | null; para: number | null } | null;
  /** C9: o pedido trocou de tipo (retirada ↔ entrega). Ausente nas alterações de antes. */
  // `em` (KDS-R5-03): a revisão da troca nos cartões do KDS (o `alterado_em` gravado nela) — ausente nas trocas de antes.
  tipo?: { de: TipoDoPedido; para: TipoDoPedido; em?: string } | null;
  /** C9 (RE-7): a observação para o entregador dita depois de pedir — `nova` é o que entrou; `para`, a observação inteira. */
  observacao?: { de: string | null; nova: string; para: string } | null;
  /**
   * C14 (FP-1, FP-7): a forma de pagar NA PORTA mudou — os textos de antes e de agora; `maquininha` = alguma parte no cartão.
   * P1b (FP-2, FP-7b): `pix` = o que foi pago agora no Pix; `nadaACobrar` = a porta ficou com zero.
   */
  pagamento?: { de: string; para: string; maquininha: boolean; pix?: number; nadaACobrar?: boolean } | null;
  /**
   * Mig 557 (EP-2): o item saiu do pedido pago no Pix e `valor` volta ao cliente no Pix (o preço cheio menos `desconto`, a parte
   * dele no cupom). O painel, a via e a linha do tempo mostram "Devolver R$ X no Pix"; a devolução anda na fila da nuvem.
   */
  devolucaoPix?: { valor: number; desconto: number } | null;
}

// ===== C14 (FP-1, FP-7 — `mockups/regem-forma-pagamento-cpf.html`, aprovado pelo dono em 01/12/2026): a forma NA PORTA =====
// O cliente troca entre as formas de pagar na entrega (dinheiro, cartão na maquininha, vale-refeição, as da loja) ou divide em
// duas (cartão + dinheiro). Não muda o valor: muda o que o entregador cobra e de que jeito — gravado no pedido (as parcelas
// `pagamentos`, mig 241, o troco e a forma), como a alteração da equipe. A venda segue como nasceu ("A combinar" na entrega): o
// caixa é refeito com as formas de verdade na conclusão da entrega (`gravarRecebimento`). O que já foi pago antes (a parcela
// pré-paga) fica como está; o Pix agora é da fase seguinte (FP-2).

/** A versão do servidor da loja que aplica a forma de pagamento nova (a mesma release da troca de tipo, ainda não cortada). */
export const VERSAO_QUE_MUDA_A_FORMA = '1.30.17';
/** Quantas formas na porta (FP-7: "pagar em duas formas"). */
export const MAX_FORMAS_NA_PORTA = 2;
/** O nome da parte paga agora no Pix (P1b), no pedido, na via e no painel. */
export const ROTULO_DO_PIX_AGORA = 'Pix';

export type MeioNaPorta = 'dinheiro' | 'cartao';
/** Uma parte do pagamento na porta como pedida: a forma da loja ("entrega", "vr", as dela), o meio, o valor e a nota do troco. */
export interface ParcelaPedida {
  forma: string;
  meio: MeioNaPorta | null;
  valor: number | null; // null = o que falta pagar inteiro (só com uma forma)
  troco: number | null; // a nota com que o cliente paga a parte em dinheiro
}

/** As formas que não são de pagar na porta: o Pix agora e o cartão pelo link (fases seguintes). */
const FORA_DA_PORTA = new Set(['pix', 'cartao', 'online']);

/** Um valor em reais que vale (V158): NÚMERO, maior que zero, menor que um milhão e com no máximo 2 casas — nada se arredonda calado. */
const ehReais = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 1_000_000 && Math.abs(Math.round(v * 100) - v * 100) < 1e-6;
/** Os campos que a porta aceita (V158): o resto é recusado com o nome, antes de gravar. */
const CAMPOS_DO_PAGAMENTO = new Set(['parcelas']);
const CAMPOS_DA_PARCELA = new Set(['forma', 'meio', 'valor', 'troco']);
const centavos = (v: number) => Math.round(v * 100);
const ehDinheiroNaForma = (forma: string) =>
  forma
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .includes('dinheiro');

/**
 * A forma de pagamento que a alteração pede (C14): ausente = não muda. `{ parcelas: [{ forma, meio, valor, troco }] }` — uma
 * ou duas; com duas, cada uma com o valor; o troco só na parte em dinheiro. A forma é a da loja (quem chama confere a lista).
 */
export function lerPagamentoDaAlteracao(v: unknown, o: { comPixNaHora?: boolean } = {}): ParcelaPedida[] | undefined {
  if (v === undefined || v === null) return undefined;
  // P1b: com o Pix pago agora cobrindo tudo, a porta fica sem parte nenhuma (só por chamada interna — `pagoNaHora`).
  if (o.comPixNaHora && Array.isArray((v as any)?.parcelas) && (v as any).parcelas.length === 0 && Object.keys(v as object).every((k) => CAMPOS_DO_PAGAMENTO.has(k)))
    return [];
  if (typeof v !== 'object' || Array.isArray(v)) throw new BadRequestException('Forma de pagamento: mande { parcelas: [...] }.');
  const fora = Object.keys(v as object).filter((k) => !CAMPOS_DO_PAGAMENTO.has(k));
  if (fora.length) throw new BadRequestException(`Forma de pagamento: campo que não existe (${fora.join(', ')}).`);
  const ps = Array.isArray((v as any)?.parcelas) ? ((v as any).parcelas as any[]) : null;
  if (!ps || !ps.length) throw new BadRequestException('Forma de pagamento: diga como o cliente vai pagar.');
  if (ps.length > MAX_FORMAS_NA_PORTA) throw new BadRequestException(`Forma de pagamento: até ${MAX_FORMAS_NA_PORTA} formas na entrega.`);
  return ps.map((p) => {
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw new BadRequestException('Forma de pagamento: cada forma é { forma, meio, valor, troco }.');
    const foraDaParte = Object.keys(p).filter((k) => !CAMPOS_DA_PARCELA.has(k));
    if (foraDaParte.length) throw new BadRequestException(`Forma de pagamento: campo que não existe (${foraDaParte.join(', ')}).`);
    const forma = String(p?.forma ?? '').trim();
    if (!forma || forma.length > 60) throw new BadRequestException('Forma de pagamento: escolha uma das formas da loja.');
    if (FORA_DA_PORTA.has(forma.toLowerCase()))
      throw new BadRequestException('Forma de pagamento: o Pix agora e o cartão pelo link não são pagamento na entrega.');
    const m = p?.meio;
    if (m != null && m !== '' && m !== 'dinheiro' && m !== 'cartao') throw new BadRequestException('Forma de pagamento: o meio é "dinheiro" ou "cartao".');
    const meio: MeioNaPorta | null = m === 'dinheiro' || m === 'cartao' ? m : null;
    let valor: number | null = null;
    if (p?.valor != null && p.valor !== '') {
      if (!ehReais(p.valor)) throw new BadRequestException('Forma de pagamento: o valor de cada forma em reais, com até 2 casas (ex.: 30 ou 30.5).');
      valor = centavos(Number(p.valor)) / 100;
    }
    if (ps.length > 1 && valor == null) throw new BadRequestException('Com duas formas, diga quanto vai em cada uma.');
    let troco: number | null = null;
    if (p?.troco != null && p.troco !== '' && Number(p.troco) !== 0) {
      if (!ehReais(p.troco)) throw new BadRequestException('Informe o troco em reais, com até 2 casas (ex.: 50), ou deixe vazio para "sem troco".');
      troco = centavos(Number(p.troco)) / 100;
    }
    const emDinheiro = meio === 'dinheiro' || (meio == null && ehDinheiroNaForma(forma));
    if (troco != null && !emDinheiro) throw new BadRequestException('O troco é só da parte paga em dinheiro.');
    return { forma, meio: emDinheiro && meio == null ? 'dinheiro' : meio, valor, troco };
  });
}

/** O nome da parte na via, no app do entregador e no painel: "Dinheiro", "Cartão (maquininha)", "Vale-refeição" ou o da loja. */
export function rotuloDaParcela(forma: string, meio: MeioNaPorta | null): string {
  if (meio === 'dinheiro') return 'Dinheiro';
  if (forma === 'vr') return 'Vale-refeição';
  if (meio === 'cartao') return 'Cartão (maquininha)';
  if (forma === 'entrega') return 'Na entrega';
  return forma;
}

const ROTULO_DA_FORMA_CRUA: Record<string, string> = { entrega: 'Na entrega', vr: 'Vale-refeição', pix: 'Pix', online: 'Pago online', a_combinar: 'A combinar' };

/** "Dinheiro (troco para R$ 50,00)" ou "Cartão (maquininha) R$ 30,00 + Dinheiro R$ 20,00 (troco para R$ 50,00)". */
export function textoDasParcelas(ps: { rotulo: string; valor: number; troco?: number | null }[]): string {
  const troco = ps.find((p) => p.troco != null && Number(p.troco) > 0)?.troco;
  const partes = ps.length > 1 ? ps.map((p) => `${p.rotulo} ${brl(p.valor)}`).join(' + ') : (ps[0]?.rotulo ?? '—');
  return `${partes}${troco != null ? ` (troco para ${brl(Number(troco))})` : ''}`;
}

/**
 * As parcelas do pedido que valem para a porta (FIN-R14-01): as RECONCILIADAS do formato antigo com sinal (o sinal pago
 * separado do resto — `parcelasReconciliadas`, a mesma regra do recebimento) ou as gravadas.
 */
export function parcelasQueValemNaPorta(atual: any): any[] {
  const r = parcelasReconciliadas(atual?.total, atual?.pagamentos, atual);
  return (r ?? (Array.isArray(atual?.pagamentos) ? atual.pagamentos : [])) as any[];
}

/**
 * O pedido está quitado para a forma da porta? Pelo saldo (FIN-R14-01): pago (canal, caixa), aprovado ou nada a pagar na porta
 * pelas parcelas reconciliadas — nunca "todas as parcelas pré-pagas" cru (a encomenda antiga com o sinal numa parcela só do
 * total parecia paga, com o resto em aberto).
 */
export function quitadoNaPorta(atual: any, devidoCent: number): boolean {
  return !!(atual?.pago || atual?.pagoOnline) || String(atual?.statusPagamento ?? '') === 'aprovado' || devidoCent <= 0;
}

/** As partes da porta como o pedido está AGORA (o que não é pré-pago), com o nome legível — o "de" da mudança. */
function partesNaPortaDe(atual: any): { rotulo: string; forma: string; meio: MeioNaPorta | null; valor: number; troco: number | null }[] {
  const ps: any[] = parcelasQueValemNaPorta(atual);
  const naPorta = ps.filter((p) => p && !p.prepago);
  const troco = atual?.trocoPara != null && Number(atual.trocoPara) > 0 ? r2(Number(atual.trocoPara)) : null;
  if (!naPorta.length) {
    const forma = String(atual?.formaPagamento ?? 'entrega');
    return [{ rotulo: ROTULO_DA_FORMA_CRUA[forma] ?? forma, forma, meio: null, valor: r2(Number(atual?.total ?? 0)), troco }];
  }
  return naPorta.map((p) => {
    const forma = String(p.forma ?? p.rotulo ?? '');
    const meio: MeioNaPorta | null = p.meio === 'dinheiro' || p.meio === 'cartao' ? p.meio : null;
    const rotuloGravado = String(p.rotulo ?? forma);
    // a nota mora na parte (o formato novo e o da Anota) ou, com uma parte só, no pedido
    const trocoDaParte = p.troco != null && Number(p.troco) > 0 ? r2(Number(p.troco)) : naPorta.length === 1 ? troco : null;
    return {
      // "pagar na entrega" com troco é dinheiro (o robô grava só "entrega" e o troco)
      rotulo: rotuloGravado === 'entrega' && !meio && trocoDaParte != null ? 'Dinheiro' : (ROTULO_DA_FORMA_CRUA[rotuloGravado] ?? rotuloGravado),
      forma,
      meio,
      valor: r2(Number(p.valor) || 0),
      troco: trocoDaParte,
    };
  });
}

/** As formas gravadas CRUAS, sem o meio (o rótulo do pedido manual, o "pagar na entrega"), pela chave sem acento. */
const FORMA_CRUA_DA_PORTA = new Set(['cartao', 'cartao (maquininha)', 'cartao na entrega', 'cartao na retirada', 'maquininha', 'dinheiro', 'entrega', 'na entrega']);

/** O meio da parte gravada: o gravado; sem ele, pelo nome ("Cartão" = maquininha; "Dinheiro", ou o "pagar na entrega" com a nota). */
function meioDaParteGravada(a: { forma: string; meio: MeioNaPorta | null; rotulo: string }): MeioNaPorta | null {
  if (a.meio) return a.meio;
  const t = chaveDoItem(`${a.forma} ${a.rotulo}`);
  if (/cart|maquin|debito|credito/.test(t)) return 'cartao';
  if (/dinheiro/.test(t)) return 'dinheiro';
  return null;
}

export type PagamentoNaPorta = {
  pagamentos: any[];
  trocoPara: string | null;
  formaPagamento: string;
  aReceber: number;
  mudanca: NonNullable<Mudanca['pagamento']>;
};

/**
 * O pedido com a forma nova NA PORTA (C14): a soma das partes tem de dar o que falta pagar (o total menos o pré-pago, em
 * centavos — V115); com uma forma só e sem valor, ela leva tudo; o troco é da parte em dinheiro e não pode ser menor que ela. O
 * pedido já pago inteiro não muda (FP-4: "já está pago" — devolver é com a equipe). `igual` = o pedido já está assim.
 * `pixCent` (P1b — FP-2, FP-7b): a parte que o cliente ACABOU de pagar no Pix agora (o Pix do adicional, mig 373 — só por
 * chamada interna, `pagoNaHora`): entra como parcela pré-paga e a porta fica com o resto (zero = "nada a cobrar").
 */
export function pagamentoNaPorta(
  atual: any,
  pedidas: ParcelaPedida[],
  devidoCent: number,
  o: { pixCent?: number | null } = {},
): { ok: true; igual: boolean; mesmoSentido: boolean; valores: PagamentoNaPorta } | { ok: false; recusa: RecusaDosValores } {
  // O pedido que saiu de graça não está "pago", e não há o que devolver: a recusa diz o que é (pedido do dono, 25/12/2026).
  if (pedidoSemCusto(atual)) {
    return { ok: false, recusa: { code: 'SEM_CUSTO', message: 'Este pedido saiu sem custo: não há nada a pagar.' } };
  }
  // FIN-R14-01: quitado pelo SALDO reconciliado (o mesmo do recebimento — V74, V115): a encomenda antiga com o sinal numa
  // parcela só não é "já pago" — o resto continua em aberto. O pedido com o sinal que cobre o total segue recusado.
  if (quitadoNaPorta(atual, devidoCent)) {
    return {
      ok: false,
      recusa: {
        code: 'PAGO_ONLINE',
        message: 'O pedido já está pago: não precisa pagar de novo. Para pagar de outro jeito e receber de volta, a equipe resolve.',
      },
    };
  }
  const pixCent = o.pixCent != null && o.pixCent > 0 ? Math.round(o.pixCent) : 0;
  if (pixCent > devidoCent) {
    return {
      ok: false,
      recusa: { code: 'SOMA_DAS_FORMAS', message: `O Pix (${brl(pixCent / 100)}) passa do que falta pagar (${brl(devidoCent / 100)}).` },
    };
  }
  // A porta fica com o que sobra depois do Pix agora.
  const portaCent = devidoCent - pixCent;
  const partes = pedidas.map((p) => ({ ...p, valor: p.valor ?? (pedidas.length === 1 ? portaCent / 100 : 0) }));
  const somaCent = partes.reduce((s, p) => s + centavos(p.valor), 0);
  if (somaCent !== portaCent) {
    return {
      ok: false,
      recusa: {
        code: 'SOMA_DAS_FORMAS',
        message: `A soma das formas (${brl((somaCent + pixCent) / 100)}) não fecha com o que falta pagar (${brl(devidoCent / 100)}): confira os valores com o cliente.`,
      },
    };
  }
  for (const p of partes) {
    if (p.troco != null && centavos(p.troco) < centavos(p.valor)) {
      return {
        ok: false,
        recusa: {
          code: 'TROCO_INSUFICIENTE',
          message: `O troco para ${brl(p.troco)} não cobre a parte em dinheiro (${brl(p.valor)}): pergunte ao cliente com quanto vai pagar.`,
        },
      };
    }
  }
  const prepagas = parcelasQueValemNaPorta(atual).filter((p: any) => p && p.prepago);
  const novas = partes.map((p) => ({
    rotulo: rotuloDaParcela(p.forma, p.meio),
    forma: p.forma,
    meio: p.meio,
    valor: r2(p.valor),
    prepago: false,
    // a nota igual ao valor é "sem troco"
    troco: p.troco != null && centavos(p.troco) > centavos(p.valor) ? r2(p.troco) : null,
  }));
  const trocoDaParte = novas.find((p) => p.troco != null)?.troco ?? null;
  // P1b: o Pix pago agora, pré-pago (fora da porta e do troco) — o mesmo jeito da parcela do Pix do adicional.
  const doPix = pixCent
    ? [{ rotulo: ROTULO_DO_PIX_AGORA, forma: 'pix', meio: null, valor: pixCent / 100, prepago: true, troco: null, adicional: true }]
    : [];
  const de = textoDasParcelas(partesNaPortaDe(atual));
  const para = textoDasParcelas([...doPix, ...novas]);
  const antes = partesNaPortaDe(atual);
  const igual =
    !pixCent &&
    antes.length === novas.length &&
    antes.every(
      (a, i) =>
        a.forma === novas[i].forma &&
        (a.meio ?? null) === (novas[i].meio ?? null) &&
        centavos(a.valor) === centavos(novas[i].valor) &&
        (a.troco ?? null) === (novas[i].troco ?? null),
    );
  // A 27ª rodada da avaliação do atendente (ERR-1460): o pedido gravado com a forma CRUA ("Cartão", o pedido manual do painel
  // com "cartao", o "pagar na entrega" com a nota) e a forma nova na porta com o meio ("Cartão (maquininha)") são o MESMO
  // pagamento — o atendente mandava "Cartão → Cartão (maquininha)" para o cliente confirmar. Só o atendente usa (diz "já está
  // assim"); o painel segue pelo `igual` e pode gravar o meio.
  const mesmoSentido =
    igual ||
    (!pixCent &&
      antes.length === novas.length &&
      antes.every(
        (a, i) =>
          novas[i].forma === 'entrega' &&
          novas[i].meio != null &&
          FORMA_CRUA_DA_PORTA.has(chaveDoItem(a.forma)) &&
          meioDaParteGravada(a) === novas[i].meio &&
          centavos(a.valor) === centavos(novas[i].valor) &&
          (a.troco ?? null) === (novas[i].troco ?? null),
      ));
  return {
    ok: true,
    igual,
    mesmoSentido,
    valores: {
      pagamentos: [...prepagas, ...doPix, ...novas],
      trocoPara: trocoDaParte != null ? trocoDaParte.toFixed(2) : null,
      formaPagamento: novas[0]?.forma ?? 'pix',
      aReceber: portaCent / 100,
      mudanca: {
        de,
        para,
        maquininha: novas.some((p) => p.meio === 'cartao' || p.forma === 'vr'),
        ...(pixCent ? { pix: pixCent / 100, nadaACobrar: portaCent === 0 } : {}),
      },
    },
  };
}

/** O tamanho da observação nova (a mesma régua da observação do pedido em montagem, 140 letras). */
export const TAMANHO_DA_OBSERVACAO_NOVA = 140;

/**
 * A observação que a alteração pede (C9, RE-7): ausente = não muda; texto vazio ou maior que a régua, recusa. O texto só como
 * veio (sem linha nova: vai à via numa linha).
 */
export function lerObservacaoDaAlteracao(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  const t = String(v).replace(/\s+/g, ' ').trim();
  if (!t) throw new BadRequestException('Escreva a observação para o entregador.');
  if (t.length > TAMANHO_DA_OBSERVACAO_NOVA)
    throw new BadRequestException(`A observação para o entregador tem até ${TAMANHO_DA_OBSERVACAO_NOVA} letras.`);
  return t;
}

/** A observação do pedido depois da nova: a de antes e a nova, nesta ordem (a de antes nunca some). */
export const observacaoDepois = (antes: unknown, nova: string) =>
  [String(antes ?? '').trim(), nova].filter(Boolean).join(' · ');

export const mudancaVazia = (): Mudanca => ({ itens: [], endereco: null, taxa: null, troco: null, tipo: null });

/**
 * O aviso de STATUS ao cliente depois de uma alteração (ERR-1460): só quando a troca de tipo muda o aviso do status em que o
 * pedido está (o pronto: o da entrega não avisa; o da retirada é o "pronto para retirar"). Nos outros casos o status não mudou —
 * o aviso repetia "Recebemos seu pedido e ele já está em produção" junto do "Pronto!" da mudança (a 27ª rodada da avaliação do
 * atendente, B15; a C10 da 25ª), no WhatsApp e no cardápio online.
 */
export const avisaOStatusDepoisDaAlteracao = (m: Pick<Mudanca, 'tipo'> | null | undefined, status: unknown): boolean =>
  !!m?.tipo && String(status ?? '') === 'pronto';

/** A cozinha recebe aviso (via, KDS, som) só quando os ITENS mudam — endereço e troco não mudam nada para ela. */
export const mudaACozinha = (m: Mudanca) => m.itens.length > 0;

const r2 = (v: number) => Math.round((Number(v) || 0) * 100) / 100;

/** A descrição do item para casar a linha da venda com a do pedido (sem acento, sem caixa, sem espaço sobrando). */
export function chaveDoItem(descricao: unknown): string {
  return String(descricao ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * A lista de itens do pedido (o `pedido_externo.itens` que o painel, o app do entregador, a página do pedido e o robô
 * leem) depois da mudança. Cada linha TIRADA da venda leva a primeira linha do pedido com a mesma descrição e a mesma
 * quantidade (o aceite cria uma linha da venda por linha do pedido, com a mesma descrição); as POSTAS entram no fim, no
 * formato do cardápio do Regem. `naoAchados` = linhas tiradas sem par na lista (a lista do canal veio diferente da venda):
 * quem chama registra no log, e a lista fica sem aquela retirada — nunca tira a linha errada.
 */
export function itensDoPedidoDepois(
  itens: unknown,
  tirados: { descricao: string; quantidade: number; precoUnitario?: number | null }[],
  postos: any[],
): { itens: any[]; naoAchados: number } {
  const lista: any[] = Array.isArray(itens) ? [...itens] : [];
  let naoAchados = 0;
  for (const t of tirados) {
    const chave = chaveDoItem(t.descricao);
    const qtd = Number(t.quantidade) || 1;
    let ix = lista.findIndex(
      (it) => chaveDoItem(it?.descricao ?? it?.nome) === chave && (Number(it?.quantidade) || 1) === qtd,
    );
    // Sem a mesma quantidade, a mesma descrição (o canal pode ter mandado 2× numa linha que a venda guardou assim).
    if (ix < 0) ix = lista.findIndex((it) => chaveDoItem(it?.descricao ?? it?.nome) === chave);
    if (ix < 0) {
      naoAchados++;
      continue;
    }
    lista.splice(ix, 1);
  }
  return { itens: [...lista, ...postos], naoAchados };
}

export interface ValoresDoPedido {
  total: string;
  valorBruto: string | null;
  valorPagoCliente: string | null;
  pagamentos: any[] | null;
  trocoPara: string | null;
  taxaEntrega: string;
}

export type RecusaDosValores = {
  code: 'PAGO_ONLINE' | 'SEM_CUSTO' | 'TROCO_INSUFICIENTE' | 'VALOR_NEGATIVO' | 'VALOR_DO_PIX' | 'SOMA_DAS_FORMAS' | 'VALOR_DA_DEVOLUCAO';
  message: string;
};

const brl = (n: number) => `R$ ${r2(n).toFixed(2).replace('.', ',')}`;

/** O pedido já foi pago fora da entrega (link, canal, totem): a diferença não tem como ser cobrada nem devolvida aqui. */
export function pagoAntes(ped: any): boolean {
  const pgtos: any[] = Array.isArray(ped?.pagamentos) ? ped.pagamentos : [];
  if (ped?.pago || ped?.pagoOnline) return true;
  if (String(ped?.statusPagamento ?? '') === 'aprovado') return true;
  return pgtos.length > 0 && pgtos.every((p) => p?.prepago);
}

/**
 * Os valores do pedido depois da mudança, pela DIFERENÇA — nunca pela soma dos itens: no pedido do Anota AI o adicional
 * vem sem preço, e a soma dos itens fica abaixo do total; refazer o total pela soma baixaria o valor sem ninguém mexer.
 * A diferença vai para a forma paga NA ENTREGA (a primeira); o troco é conferido contra o que o entregador vai receber.
 * Pedido pago antes (link, canal, totem) que mudaria de valor é RECUSADO (decisão 4A) — a não ser a diferença que o
 * cliente ACABOU de pagar no Pix do adicional (mig 373, `pagoNaHora`: só o robô, por chamada interna): ela entra como
 * mais um pagamento já feito, o total sobe e o entregador continua sem nada a receber. O valor pago tem de ser a
 * diferença, centavo a centavo; tirar item de pedido pago (devolver parte) continua com a equipe.
 */
export function valoresDepois(
  ped: any,
  o: { deltaItens: number; taxaNova: number; trocoPara?: number | null; pagoNaHora?: number | null; devolvidoNoPix?: number | null },
): { ok: true; valores: ValoresDoPedido; aReceber: number } | { ok: false; recusa: RecusaDosValores } {
  const taxaAntes = r2(Number(ped?.taxaEntrega ?? 0));
  const taxaNova = r2(o.taxaNova);
  // A DEVOLUÇÃO PARCIAL DO PIX (mig 557, EP-2): o item sai do pedido pago no Pix e volta ao cliente o valor dele MENOS a parte
  // no cupom — o total cai pelo que volta, não pelo preço cheio (o desconto que fica com a loja some junto com o item).
  if (o.devolvidoNoPix != null && Number(o.devolvidoNoPix) > 0) return valoresComDevolucao(ped, o, taxaAntes, taxaNova);
  const delta = r2(o.deltaItens + (taxaNova - taxaAntes));
  const pagoAgora = o.pagoNaHora != null && Number(o.pagoNaHora) > 0;
  if (pagoAgora && r2(Number(o.pagoNaHora)) !== delta) {
    return {
      ok: false,
      recusa: {
        code: 'VALOR_DO_PIX',
        message: `O Pix do adicional (${brl(Number(o.pagoNaHora))}) não bate com a diferença do pedido (${brl(delta)}): a equipe confere com o cliente.`,
      },
    };
  }
  if (delta !== 0 && pagoAntes(ped) && !pagoAgora) {
    return {
      ok: false,
      recusa: {
        code: 'PAGO_ONLINE',
        message:
          'Pedido já pago fora da entrega: cobrar ou devolver a diferença ainda não dá por aqui. ' +
          'Para pôr um item, faça um pedido novo; para tirar, cancele e refaça o pedido.',
      },
    };
  }
  const total = r2(Number(ped?.total ?? 0) + delta);
  if (total < 0) return { ok: false, recusa: { code: 'VALOR_NEGATIVO', message: 'O pedido ficaria com valor negativo.' } };

  // A forma paga na entrega recebe a diferença; a pré-paga fica como está. A diferença paga agora no Pix do adicional é
  // um pagamento a mais, já feito: nada muda no que o entregador recebe.
  let pagamentos: any[] | null = Array.isArray(ped?.pagamentos) && ped.pagamentos.length ? ped.pagamentos.map((p: any) => ({ ...p })) : null;
  const trocoPara =
    o.trocoPara !== undefined ? (o.trocoPara == null || !(Number(o.trocoPara) > 0) ? null : r2(Number(o.trocoPara))) : ped?.trocoPara != null ? r2(Number(ped.trocoPara)) : null;
  let aReceber: number;
  // C14 (FP-7): com DUAS formas na porta (cartão + dinheiro), a nota paga só a parte em dinheiro — o troco mora nela e é
  // contra ela que se confere (como `calcularCobranca`); a diferença continua na primeira parte da porta.
  let baseDoTroco: number | null = null;
  if (pagoAgora) {
    if (pagamentos) pagamentos.push({ forma: 'pix', valor: delta, prepago: true, adicional: true });
    aReceber = pagamentos
      ? r2(pagamentos.filter((p) => !p?.prepago).reduce((a, p) => a + (Number(p?.valor) || 0), 0))
      : ped?.pago
        ? 0
        : r2(Number(ped?.valorPagoCliente ?? ped?.total ?? 0));
  } else if (pagamentos) {
    const ix = pagamentos.findIndex((p) => !p?.prepago);
    if (ix >= 0) {
      const novo = r2((Number(pagamentos[ix].valor) || 0) + delta);
      if (novo < 0) return { ok: false, recusa: { code: 'VALOR_NEGATIVO', message: 'A forma paga na entrega ficaria com valor negativo.' } };
      pagamentos[ix].valor = novo;
      const portas = pagamentos.map((p, i) => ({ p, i })).filter(({ p }) => !p?.prepago);
      const emDinheiro = portas.length > 1 ? portas.filter(({ p }) => p?.meio === 'dinheiro' || /dinheiro/i.test(String(p?.rotulo ?? ''))) : [];
      const ixTroco = emDinheiro.length === 1 ? emDinheiro[0].i : ix;
      if (emDinheiro.length === 1) baseDoTroco = r2(Number(pagamentos[ixTroco].valor) || 0);
      // O troco mora também na forma em dinheiro (o Anota AI manda assim): segue o troco do pedido.
      if (o.trocoPara !== undefined || pagamentos[ixTroco].troco != null) pagamentos[ixTroco].troco = trocoPara;
    }
    aReceber = r2(pagamentos.filter((p) => !p?.prepago).reduce((a, p) => a + (Number(p?.valor) || 0), 0));
  } else {
    aReceber = ped?.pago ? 0 : r2(Number(ped?.valorPagoCliente ?? ped?.total ?? 0) + delta);
  }
  const cobreOTroco = baseDoTroco ?? aReceber;
  if (trocoPara != null && aReceber > 0 && cobreOTroco > 0 && trocoPara < cobreOTroco) {
    return {
      ok: false,
      recusa: {
        code: 'TROCO_INSUFICIENTE',
        message: `O troco para ${brl(trocoPara)} não cobre o novo valor (${brl(cobreOTroco)}): pergunte ao cliente com quanto vai pagar.`,
      },
    };
  }
  return {
    ok: true,
    aReceber,
    valores: {
      total: total.toFixed(2),
      valorBruto: ped?.valorBruto != null ? r2(Number(ped.valorBruto) + o.deltaItens).toFixed(2) : null,
      valorPagoCliente: ped?.valorPagoCliente != null ? r2(Number(ped.valorPagoCliente) + delta).toFixed(2) : null,
      pagamentos,
      trocoPara: trocoPara != null ? trocoPara.toFixed(2) : null,
      taxaEntrega: taxaNova.toFixed(2),
    },
  };
}

/**
 * Os valores do pedido PAGO NO PIX depois que um item sai com a devolução (mig 557). Só a saída de itens (sem taxa nova, sem Pix
 * de adicional); o que volta (`devolvidoNoPix`) é o valor cheio do que sai menos a parte dele no cupom — nunca mais que o valor
 * cheio. O total e o valor pago pelo cliente caem pelo que volta; o bruto (itens a preço cheio) cai pelo preço cheio; a parcela
 * do Pix (a pré-paga do pedido) cai pelo que volta — o pré-pago continua igual ao total e o entregador segue sem nada a receber.
 */
function valoresComDevolucao(
  ped: any,
  o: { deltaItens: number; trocoPara?: number | null; pagoNaHora?: number | null; devolvidoNoPix?: number | null },
  taxaAntes: number,
  taxaNova: number,
): { ok: true; valores: ValoresDoPedido; aReceber: number } | { ok: false; recusa: RecusaDosValores } {
  const recusa = (message: string) => ({ ok: false as const, recusa: { code: 'VALOR_DA_DEVOLUCAO' as const, message } });
  const devolvidoCent = Math.round(Number(o.devolvidoNoPix) * 100);
  const saiCent = -Math.round(Number(o.deltaItens) * 100);
  if (!pagoAntes(ped)) return recusa('O pedido não está pago: não há o que devolver no Pix.');
  if (o.pagoNaHora != null && Number(o.pagoNaHora) > 0) return recusa('A devolução não vai junto com um Pix de item novo.');
  if (taxaNova !== taxaAntes) return recusa('A devolução vale só para a saída de itens (a taxa de entrega não muda).');
  if (!(saiCent > 0)) return recusa('A mudança não tira valor do pedido: não há o que devolver.');
  if (devolvidoCent > saiCent) return recusa(`A devolução (${brl(devolvidoCent / 100)}) passa do valor do que sai (${brl(saiCent / 100)}).`);
  const totalCent = Math.round(Number(ped?.total ?? 0) * 100) - devolvidoCent;
  if (totalCent <= 0) return { ok: false, recusa: { code: 'VALOR_NEGATIVO', message: 'O pedido ficaria sem valor: para tirar tudo, cancele o pedido.' } };
  let pagamentos: any[] | null = Array.isArray(ped?.pagamentos) && ped.pagamentos.length ? ped.pagamentos.map((p: any) => ({ ...p })) : null;
  if (pagamentos) {
    const ix = pagamentos.findIndex((p) => p?.prepago && !p?.adicional && !p?.sinal);
    if (ix >= 0) {
      const novo = Math.round((Number(pagamentos[ix].valor) || 0) * 100) - devolvidoCent;
      if (novo < 0) return { ok: false, recusa: { code: 'VALOR_NEGATIVO', message: 'A parcela do Pix ficaria com valor negativo.' } };
      pagamentos[ix].valor = novo / 100;
    }
  }
  const aReceber = pagamentos
    ? r2(pagamentos.filter((p) => !p?.prepago).reduce((a, p) => a + (Number(p?.valor) || 0), 0))
    : ped?.pago
      ? 0
      : r2(Number(ped?.valorPagoCliente ?? ped?.total ?? 0) - devolvidoCent / 100);
  return {
    ok: true,
    aReceber,
    valores: {
      total: (totalCent / 100).toFixed(2),
      valorBruto: ped?.valorBruto != null ? r2(Number(ped.valorBruto) + o.deltaItens).toFixed(2) : null,
      valorPagoCliente: ped?.valorPagoCliente != null ? ((Math.round(Number(ped.valorPagoCliente) * 100) - devolvidoCent) / 100).toFixed(2) : null,
      pagamentos,
      trocoPara: ped?.trocoPara != null && Number(ped.trocoPara) > 0 ? r2(Number(ped.trocoPara)).toFixed(2) : null,
      taxaEntrega: taxaNova.toFixed(2),
    },
  };
}

/** O endereço do pedido numa linha ("Rua Ipê, 45 · Jardim América"), como o painel e a via mostram. */
export function enderecoEmLinha(e: { rua?: string | null; numero?: string | null; bairro?: string | null; endereco?: string | null }): string {
  const ruaNum = [e.rua, e.numero].map((v) => String(v ?? '').trim()).filter(Boolean).join(', ');
  const partes = [ruaNum, String(e.bairro ?? '').trim()].filter(Boolean);
  return partes.length ? partes.join(' · ') : String(e.endereco ?? '').trim();
}

const qtd = (n: number) => String(Number(n) || 1);

/**
 * O resumo da mudança PARA A TRILHA (`alterou_pedido`): "+ 1 Batata frita média", "troca de 1 Coca-Cola lata por 1
 * Guaraná", "tirar 1 Coca-Cola lata", "endereço novo". A trilha não se apaga: do endereço e do recado ao entregador vai só
 * que mudaram, e o texto fica no `pedido_alteracao`, de onde o painel e o app leem.
 */
export function resumoDaMudanca(m: Mudanca): string {
  const postos = m.itens.filter((i) => i.acao === 'por');
  const tirados = m.itens.filter((i) => i.acao === 'tirar');
  const partes: string[] = [];
  if (m.tipo) partes.push(m.tipo.para === 'entrega' ? 'agora é entrega' : 'agora é retirada');
  if (postos.length === 1 && tirados.length === 1) {
    partes.push(`troca de ${qtd(tirados[0].quantidade)} ${tirados[0].descricao} por ${qtd(postos[0].quantidade)} ${postos[0].descricao}`);
  } else {
    for (const p of postos) partes.push(`+ ${qtd(p.quantidade)} ${p.descricao}`);
    for (const t of tirados) partes.push(`tirar ${qtd(t.quantidade)} ${t.descricao}`);
  }
  if (m.endereco) partes.push('endereço novo');
  if (m.observacao) partes.push('recado para o entregador');
  // C14: a forma na porta (o troco dela já vai no texto)
  if (m.pagamento) partes.push(`pagamento: ${m.pagamento.para}`);
  if (m.troco && !m.itens.length && !m.endereco && !m.tipo && !m.observacao && !m.pagamento)
    partes.push(`troco para ${m.troco.para != null ? brl(m.troco.para) : 'sem troco'}`);
  return partes.join(' · ');
}

const valorNaVia = (n: number) => r2(n).toFixed(2).replace('.', ',');
const SEPARADOR = '@C ========================';

/**
 * "Descarte TODAS as vias anteriores" em letra DOBRADA (2×), como no protótipo aprovado (`regem-alteracao-pedido.html`, a
 * frase em `p2`): até 28/11 ela saía no tamanho normal, só em negrito, e não chamava atenção (o dono: "verifique se a
 * reimpressão sai com a frase para descartar a via anterior em destaque"). Em 2× cabem 16 letras por linha no papel de
 * 58 mm (24 no de 80): três linhas que servem aos dois papéis.
 */
export const LINHAS_DO_DESCARTE = ['@CBD Descarte TODAS', '@CBD as vias', '@CBD anteriores'] as const;
const DESTAQUE_DO_ALTERADO = ['@CBD4 PEDIDO', '@CBD4 ALTERADO', ...LINHAS_DO_DESCARTE];

/**
 * O DESTAQUE no alto da via da COZINHA (decisão 5A): "PEDIDO" e "ALTERADO" no tamanho máximo da impressora (4×), um em
 * cada linha — cabem nos dois papéis (8 letras em 58 mm) —, "Descarte TODAS as vias anteriores" em 2× e o que mudou. A
 * impressora não imprime branco no preto: o destaque é o tamanho, o negrito e as linhas duplas. Sem "·" e "→" (fora do
 * ASCII, somem na impressora sem página de código).
 */
export function linhasDoAlteradoNaCozinha(m: Mudanca, hora: string): string {
  const l = [...DESTAQUE_DO_ALTERADO, SEPARADOR, `@CB O QUE MUDOU - ${hora}`];
  for (const i of m.itens) {
    l.push(`@B ${i.acao === 'por' ? '+ NOVO ' : '- TIRAR'} ${qtd(i.quantidade)} ${textoNaVia(i.descricao)}`);
  }
  l.push(SEPARADOR);
  return l.join('\n') + '\n';
}

/**
 * O destaque da via quando o cliente pediu algo pelo chat do iFood ou da 99 (CH-9): o mesmo "PEDIDO ALTERADO" e "Descarte TODAS",
 * e no lugar do que mudou, o que ele pediu — nenhum item entra nem sai. O recado em 2×: é a única coisa nova da via.
 */
export function linhasDoRecadoNaCozinha(o: { hora: string; texto: string; itens: string[]; pedidoTodo: boolean }): string {
  const nomes = o.pedidoTodo ? [] : [...new Set(o.itens.map((i) => textoNaVia(i)).filter(Boolean))];
  return (
    [
      ...DESTAQUE_DO_ALTERADO,
      SEPARADOR,
      `@CB O CLIENTE PEDIU - ${o.hora}`,
      ...(nomes.length ? nomes.map((n) => `@B ${n}`) : ['@B NO PEDIDO TODO']),
      `@BD ${caixaAltaNaVia(o.texto)}`,
      SEPARADOR,
    ].join('\n') + '\n'
  );
}

/**
 * O mesmo destaque na via do CAIXA e do ENTREGADOR, com os valores, o endereço novo e a taxa. C9 (RE-6): a troca de tipo
 * vem logo abaixo, em 2× ("AGORA E ENTREGA" e "AGORA E RETIRADA" cabem nas 16 letras do papel de 58 mm), e o endereço da
 * retirada que virou entrega sai como "ENTREGAR EM".
 */
export function linhasDoAlteradoNoEntregador(m: Mudanca, hora: string): string {
  const l = [...DESTAQUE_DO_ALTERADO, SEPARADOR, `@CB O QUE MUDOU - ${hora}`];
  if (m.tipo) l.push(m.tipo.para === 'entrega' ? '@CBD AGORA E ENTREGA' : '@CBD AGORA E RETIRADA');
  for (const i of m.itens) {
    const sinal = i.acao === 'por' ? '+' : '-';
    // A barra separa as duas colunas da linha: na descrição ela vira "/".
    const desc = textoNaVia(i.descricao).replace(/\|/g, '/');
    l.push(`@LR${sinal} ${qtd(i.quantidade)} ${desc}|${i.acao === 'por' ? '' : '-'}${valorNaVia(i.valor)}`);
  }
  if (m.endereco) {
    l.push(m.tipo?.para === 'entrega' ? '@B ENTREGAR EM:' : '@B ENDERECO NOVO:');
    l.push(`@B ${textoNaVia(m.endereco.para)}`);
    if (m.endereco.referencia) l.push(`Ref.: ${textoNaVia(m.endereco.referencia)}`);
    if (m.endereco.de) l.push(`(era ${textoNaVia(m.endereco.de)})`);
  }
  // C9 (RE-7): a observação que o cliente pediu depois — o entregador lê na via.
  if (m.observacao) {
    l.push('@B OBS PARA O ENTREGADOR:');
    l.push(`@B ${textoNaVia(m.observacao.nova)}`);
  }
  if (m.taxa && m.taxa.de !== m.taxa.para) l.push(`@B Entrega: de ${valorNaVia(m.taxa.de)} para ${valorNaVia(m.taxa.para)}`);
  // C14 (FP-1): a forma nova na porta — em 2× o "LEVE A MAQUININHA" quando alguma parte é no cartão (o protótipo).
  if (m.pagamento) {
    // P1b (FP-2): o Pix pago agora — tudo pago: "PAGO NO PIX / NAO COBRAR" em 2× (o protótipo).
    if (m.pagamento.pix) l.push(`@B PAGO NO PIX: ${valorNaVia(m.pagamento.pix)}`);
    if (m.pagamento.nadaACobrar) l.push('@CBD NAO COBRAR');
    l.push(m.pagamento.nadaACobrar ? '@B PAGAMENTO:' : '@B PAGAMENTO NA ENTREGA:');
    l.push(`@B ${textoNaVia(m.pagamento.para)}`);
    l.push(`(era ${textoNaVia(m.pagamento.de)})`);
    // em 2× cabem 16 letras no papel de 58 mm: duas linhas
    if (m.pagamento.maquininha) l.push('@CBD LEVE A', '@CBD MAQUININHA');
  }
  if (m.troco && m.troco.de !== m.troco.para && !m.pagamento) {
    l.push(`@B Troco para: ${m.troco.para != null ? valorNaVia(m.troco.para) : 'sem troco'}${m.troco.de != null ? ` (era ${valorNaVia(m.troco.de)})` : ''}`);
  }
  l.push(SEPARADOR);
  return l.join('\n') + '\n';
}
