import { ratearCentavos } from '../../common/rateio';
import { centavosDaLinha } from '../../common/total-da-venda';
import { GATEWAYS_DO_PIX } from '../../common/prazo-estorno-pix';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A DEVOLUÇÃO PARCIAL DO PIX (pedido do dono de 05/12/2026 — "tem que ser algo bem feito e testado para só estornar o valor
// correto"; protótipo `mockups/regem-estorno-parcial-pix.html`, versão 1 aprovada no mesmo dia, decisões EP-1 a EP-11). As regras
// PURAS: quanto volta ao cliente quando sai um item do pedido pago no Pix e quando a devolução fica com a equipe. A conferência
// que o cliente vê (o atendente), o diálogo da equipe e a gravação (`DeliveryService.alterar`, com o pedido travado) usam ESTAS
// funções com os mesmos dados — a conta tem de bater centavo a centavo (V74); diferente, a gravação recusa e nada sai.

/** A versão do servidor da loja que aplica a alteração com a devolução (a anterior recusaria com "já pago"). */
export const VERSAO_QUE_DEVOLVE_NO_PIX = '1.30.18';

/** Quantas tentativas a rotina faz antes do caso urgente (a mesma régua do estorno do cancelamento). */
export const TENTATIVAS_DA_DEVOLUCAO = 3;

/** O que o pedido guarda dos descontos (`pedido_externo.descontos`, mig 241) que importa para a devolução. */
export type DescontosDoPedido = {
  /** O desconto do cupom, em centavos (o que se rateia entre os itens — EP-2). */
  cupomCent: number;
  cupomCodigo: string | null;
  /** O pedido saiu com frete grátis (a linha "frete" dos descontos) e se foi pelo cupom. */
  freteGratis: boolean;
  freteDoCupom: boolean;
  /** Os descontos que mandam a devolução à equipe (EP-3): o cashback (saldo e vales) e o resgate da fidelidade. */
  beneficios: string[];
};

const centavos = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

/** Lê os descontos gravados no pedido. O que não tem a forma esperada não conta (nem cupom, nem benefício). */
export function lerDescontos(descontos: unknown): DescontosDoPedido {
  const lista: any[] = Array.isArray(descontos) ? descontos : [];
  let cupomCent = 0;
  let cupomCodigo: string | null = null;
  let freteGratis = false;
  let freteDoCupom = false;
  const beneficios: string[] = [];
  for (const d of lista) {
    const origem = String(d?.origem ?? '').toLowerCase();
    const cent = centavos(d?.valor);
    if (origem === 'cupom' && cent > 0) {
      cupomCent += cent;
      cupomCodigo = d?.campanha ? String(d.campanha) : cupomCodigo;
    } else if (origem === 'frete' && cent > 0) {
      freteGratis = true;
      freteDoCupom = /^cupom\b/i.test(String(d?.rotulo ?? ''));
    } else if ((origem === 'cashback' || origem === 'fidelidade') && cent > 0) {
      beneficios.push(origem);
    }
  }
  return { cupomCent, cupomCodigo, freteGratis, freteDoCupom, beneficios };
}

/**
 * A parte do cupom que JÁ ficou com a loja nas devoluções anteriores deste pedido (o `depois.devolucaoPix.desconto` de cada
 * alteração aplicada, em reais). A segunda devolução rateia só o que sobrou do cupom.
 */
export function descontoJaUsadoCent(depoisDasAplicadas: unknown[]): number {
  let total = 0;
  for (const d of depoisDasAplicadas ?? []) total += centavos((d as any)?.devolucaoPix?.desconto);
  return Math.max(0, total);
}

/** Os itens da venda em centavos (a regra única do total da venda — `centavosDaLinha`). */
export function centavosDosItens(itens: { precoUnitario: unknown; quantidade: unknown }[]): number {
  return (itens ?? []).reduce((s, i) => s + centavosDaLinha(i.precoUnitario as any, i.quantidade as any), 0);
}

/**
 * QUANTO VOLTA (EP-2): o valor do que sai menos a parte dele no cupom. O desconto que sobra do cupom é rateado entre o que sai e
 * o que fica, em centavos, com o resto para a maior fração (`ratearCentavos`, a mesma regra do rateio da NFC-e). O frete fica.
 * Ex.: R$ 10 de cupom num pedido de R$ 71, saindo R$ 32 → a parte é R$ 4,51 e voltam R$ 27,49.
 */
export function valorDaDevolucao(o: { itensAntesCent: number; removidoCent: number; descontoRestanteCent: number }): {
  valorCent: number;
  descontoCent: number;
} {
  const removido = Math.max(0, Math.round(o.removidoCent));
  const fica = Math.max(0, Math.round(o.itensAntesCent) - removido);
  const desconto = Math.max(0, Math.round(o.descontoRestanteCent));
  if (removido === 0) return { valorCent: 0, descontoCent: 0 };
  const parte = desconto > 0 ? Math.min(removido, ratearCentavos([removido, fica], desconto)[0]) : 0;
  return { valorCent: removido - parte, descontoCent: parte };
}

/** Um limite que a devolução não pode cruzar sem a equipe (EP-3), em centavos dos itens. */
export type LimiteDoPedido = { nome: string; valorCent: number };

/**
 * O primeiro limite que a saída do item CRUZA: o pedido estava nele (ou acima) e fica abaixo. Valem o pedido mínimo (entrega),
 * o frete grátis (quando o pedido saiu com ele) e o mínimo do cupom. Null = nenhum.
 */
export function limiteCruzado(o: { antesCent: number; depoisCent: number; limites: LimiteDoPedido[] }): LimiteDoPedido | null {
  for (const l of o.limites ?? []) {
    if (!(l.valorCent > 0)) continue;
    if (o.depoisCent < l.valorCent && o.antesCent >= l.valorCent) return l;
  }
  return null;
}

/** Por que a devolução não sai pelo atendente (EP-1, EP-3, EP-6, EP-8) — `motivo` para o registro, `mensagem` para o cliente. */
export type MotivoDaDevolucao = { motivo: string; mensagem: string; chamaEquipe: boolean };

/** O que a devolução precisa saber do pedido, ANTES da operação (os motivos que não dependem do item que sai). */
export type BaseDaDevolucao = {
  /** "O atendente devolve no Pix o item tirado de pedido pago" (`robo_config.devolve_item_pix`, mig 557; nasce desligado). */
  ligado: boolean;
  /** O pedido foi pago no Pix online por um dos gateways (`pagoNoPixOnline`). */
  pagoNoPix: boolean;
  provedor: string | null;
  canal: string;
  status: string;
  comNota: boolean;
  /** O pedido tem um Pix de item novo (mig 373) pago ou aberto: o dinheiro está em dois pagamentos — a equipe (EP-6, v1). */
  comAdicionalPix: boolean;
  /** A loja tem o servidor numa versão que ainda não aplica a devolução. */
  lojaSemVersao: boolean;
  /** O atendente passou do limite dele (`cardapio/teto-do-atendente.ts`): por quê, para a equipe. Só o atendente preenche. */
  passouDoTeto?: string | null;
  descontos: DescontosDoPedido;
  /** O desconto do cupom que ainda não ficou com a loja (centavos). */
  descontoRestanteCent: number;
  /** Os itens da venda agora (centavos) e os limites do pedido. */
  itensCent: number;
  limites: LimiteDoPedido[];
};

const n = (numero: string | null | undefined) => (numero ? `pedido nº ${numero}` : 'pedido');

/** Os motivos que valem para qualquer item (null = o pedido aceita a devolução pelo atendente). */
export function motivoDaBase(b: BaseDaDevolucao | null | undefined, numero: string | null): MotivoDaDevolucao | null {
  const pedido = n(numero);
  const equipe = (motivo: string, mensagem: string): MotivoDaDevolucao => ({ motivo, mensagem, chamaEquipe: true });
  if (!b || !b.ligado) return equipe('devolucao_desligada', `O ${pedido} já foi pago no Pix: para tirar um item e devolver o valor, alguém da equipe ajuda.`);
  if (!b.pagoNoPix || !b.provedor || !(GATEWAYS_DO_PIX as readonly string[]).includes(b.provedor) || b.canal !== 'cardapio')
    return equipe('devolucao_sem_pix', `O ${pedido} já foi pago: para tirar um item e devolver o valor, alguém da equipe ajuda.`);
  if (b.status !== 'confirmado')
    return equipe('devolucao_pronto', `O ${pedido} já está pronto: para tirar um item e devolver o valor, alguém da equipe ajuda.`);
  if (b.lojaSemVersao) return equipe('loja_sem_versao', `A devolução do ${pedido} é feita pela equipe da loja.`);
  if (b.comNota) return equipe('nota', `O ${pedido} já tem nota fiscal: a mudança precisa de alguém da equipe.`);
  if (b.comAdicionalPix)
    return equipe('devolucao_dois_pix', `O ${pedido} foi pago em dois Pix: para tirar um item e devolver o valor certo, alguém da equipe ajuda.`);
  if (b.descontos.beneficios.length)
    return equipe(
      'devolucao_beneficio',
      `O ${pedido} usou ${b.descontos.beneficios.includes('cashback') ? 'cashback' : 'o resgate da fidelidade'}: para tirar um item e devolver o valor certo, alguém da equipe confere a conta com você.`,
    );
  // O cliente não lê o limite: para ele, quem devolve é a equipe.
  if (b.passouDoTeto) return equipe('devolucao_teto', `O ${pedido} já foi pago no Pix: para tirar um item e devolver o valor, alguém da equipe ajuda.`);
  return null;
}

/**
 * A devolução de UMA saída (o item inteiro, ou parte da quantidade): o valor e a parte no cupom — ou o motivo de ir à equipe.
 * `removidoCent` = o valor cheio do que sai (preço × quantidade que sai). O último item não sai por aqui: é cancelamento.
 */
export function devolucaoDaSaida(
  b: BaseDaDevolucao | null | undefined,
  numero: string | null,
  removidoCent: number,
): { ok: true; valorCent: number; descontoCent: number } | { ok: false; motivo: MotivoDaDevolucao } {
  const base = motivoDaBase(b, numero);
  if (base) return { ok: false, motivo: base };
  const x = b as BaseDaDevolucao;
  const pedido = n(numero);
  if (!(removidoCent > 0)) return { ok: false, motivo: { motivo: 'devolucao_sem_valor', mensagem: `Essa mudança no ${pedido} não tira valor do pedido.`, chamaEquipe: true } };
  const depois = x.itensCent - removidoCent;
  if (depois <= 0)
    return {
      ok: false,
      motivo: {
        motivo: 'devolucao_ultimo_item',
        mensagem: `Esse é o último item do ${pedido}: sem ele, o caminho é cancelar o pedido — o Pix volta inteiro para a conta que pagou.`,
        chamaEquipe: false,
      },
    };
  const cruzou = limiteCruzado({ antesCent: x.itensCent, depoisCent: depois, limites: x.limites });
  if (cruzou)
    return {
      ok: false,
      motivo: {
        motivo: 'devolucao_limite',
        mensagem: `Sem esse item, o ${pedido} fica abaixo do ${cruzou.nome} (${reaisDe(cruzou.valorCent)}): alguém da equipe confere a conta com você.`,
        chamaEquipe: true,
      },
    };
  const v = valorDaDevolucao({ itensAntesCent: x.itensCent, removidoCent, descontoRestanteCent: x.descontoRestanteCent });
  if (!(v.valorCent > 0)) return { ok: false, motivo: { motivo: 'devolucao_sem_valor', mensagem: `Essa mudança no ${pedido} não tem valor a devolver.`, chamaEquipe: true } };
  return { ok: true, valorCent: v.valorCent, descontoCent: v.descontoCent };
}

type LinhaDaSaida = { produtoId?: string | null; variacaoId?: string | null; descricao: string; quantidade: number; precoUnitario: number };

const mesmaCoisa = (a: LinhaDaSaida, b: LinhaDaSaida) =>
  (a.produtoId ?? null) === (b.produtoId ?? null) &&
  (a.variacaoId ?? null) === (b.variacaoId ?? null) &&
  Math.round(Number(a.precoUnitario) * 100) === Math.round(Number(b.precoUnitario) * 100);

/**
 * A mudança SÓ TIRA (EP-1): a linha inteira sai, ou fica com menos da mesma coisa (o "tirar parcial" do atendente = a linha sai e
 * entra a mesma — produto, variação e preço — com menos). Item novo, troca por outro produto ou por outro preço não é devolução:
 * a gravação recusa e a equipe resolve.
 */
export function soTiraItem(tirados: LinhaDaSaida[], postos: LinhaDaSaida[]): boolean {
  if (!(tirados ?? []).length) return false;
  const usados = new Set<number>();
  for (const p of postos ?? []) {
    const q = Number(p.quantidade) || 0;
    const i = tirados.findIndex((t, k) => !usados.has(k) && mesmaCoisa(t, p) && q > 0 && q < (Number(t.quantidade) || 0));
    if (i < 0) return false;
    usados.add(i);
  }
  return true;
}

/**
 * O que sai, para o caso, o painel e o cliente: "1x X-Bacon" (a linha inteira) ou a diferença da quantidade quando o item fica com
 * menos ("tira um dos 2 X-Bacon" = a linha de 2 sai e a de 1 entra: "1x X-Bacon").
 */
export function descricaoDoQueSai(tirados: LinhaDaSaida[], postos: LinhaDaSaida[]): string {
  const usados = new Set<number>();
  const partes: string[] = [];
  for (const t of tirados ?? []) {
    const i = (postos ?? []).findIndex((p, k) => !usados.has(k) && mesmaCoisa(p, t));
    const fica = i >= 0 ? Number(postos[i].quantidade) || 0 : 0;
    if (i >= 0) usados.add(i);
    const sai = (Number(t.quantidade) || 0) - fica;
    if (sai > 0) partes.push(`${sai}x ${t.descricao}`);
  }
  return partes.join(', ') || 'item tirado';
}

const doPedido = (numero: string | null | undefined) => (numero ? `do pedido nº ${numero}` : 'do pedido');

/**
 * O que saiu e o total de agora, na resposta do "Tirar e devolver" (o protótipo: "Tirei 1 X-Bacon do pedido nº 123, que agora
 * fica em R$ 47,00"). `oQueSai` ("1 X-Bacon") e `totalCent` (o total que a gravação devolveu) são opcionais: sem eles, a frase
 * curta ("Tirei do pedido nº 123").
 */
export type DoQueSaiu = { oQueSai?: string | null; totalCent?: number | null };
function tirei(numero: string | null, t?: DoQueSaiu): { frase: string; comTotal: boolean } {
  const oQue = String(t?.oQueSai ?? '').trim();
  const comTotal = t?.totalCent != null && Number.isFinite(t.totalCent) && t.totalCent >= 0;
  return {
    frase: `Tirei ${oQue ? `${oQue} ` : ''}do ${n(numero)}${comTotal ? `, que agora fica em ${reaisDe(Number(t?.totalCent))}` : ''}`,
    comTotal,
  };
}

/** O "feito" na hora, na resposta do "Tirar e devolver" (o banco confirmou dentro do prazo do atendente). */
export function textoDaDevolucaoFeita(numero: string | null, valorCent: number, t?: DoQueSaiu): string {
  const { frase, comTotal } = tirei(numero, t);
  return (
    `✅ Pronto! ${frase}${comTotal ? ',' : ''} e devolvi ${reaisDe(valorCent)} no Pix, para a conta que pagou.` +
    (t ? ' No extrato do seu banco, aparece como devolução de Pix.' : '')
  );
}

/** O banco ainda não confirmou (em processamento, ou a resposta não chegou no prazo): "devolvi" só quando cair (EP-5). */
export function textoDaDevolucaoPedida(numero: string | null, valorCent: number, t?: DoQueSaiu): string {
  return (
    `✅ Pronto! ${tirei(numero, t).frase}. Já pedi ao banco a devolução de ${reaisDe(valorCent)} no Pix, para a conta que pagou — ` +
    'te aviso aqui quando cair.'
  );
}

/**
 * Não saiu NA HORA (o "Tirar e devolver" respondido com a devolução já fechada como falha — o caso urgente abriu na mesma
 * transação): o item saiu, e a equipe devolve. Sem `t`, o texto da rotina (`textoDaDevolucaoNaoSaiu`).
 */
export function textoDaDevolucaoNaoSaiuNaHora(numero: string | null, valorCent: number, t: DoQueSaiu): string {
  return (
    `${tirei(numero, t).frase}. A devolução de ${reaisDe(valorCent)} não saiu pelo sistema. Já passei para a equipe da loja, com o ` +
    'valor anotado no pedido: ela faz a devolução para a conta que pagou o Pix e te avisa por aqui.'
  );
}

/**
 * A loja com servidor APLICOU a mudança com devolução (a decisão chega pela rotina da nuvem): o item saiu e a devolução entra na
 * fila da nuvem quando a alteração aplicada sobe — "peço ao banco… te aviso quando cair" (nunca "devolvi", EP-5).
 */
export function textoDaDevolucaoConfirmadaPelaLoja(numero: string | null, valorCent: number, t?: DoQueSaiu): string {
  return (
    `✅ A loja confirmou. ${tirei(numero, t).frase}. Agora peço ao banco a devolução de ${reaisDe(valorCent)} no Pix, para a ` +
    'conta que pagou, e te aviso aqui assim que cair.'
  );
}

/** A rotina confirmou depois: a devolução caiu. */
export function textoDaDevolucaoCaiu(numero: string | null, valorCent: number): string {
  return `💠 A devolução de ${reaisDe(valorCent)} ${doPedido(numero)} caiu no seu Pix, na conta que pagou.`;
}

/** Não saiu pelo sistema (3 tentativas, ou o banco não confirma): a equipe devolve — o cliente sabe na hora. */
export function textoDaDevolucaoNaoSaiu(numero: string | null, valorCent: number): string {
  return (
    `A devolução de ${reaisDe(valorCent)} ${doPedido(numero)} não saiu pelo sistema. Já passei para a equipe da loja, que faz a ` +
    'devolução para a conta que pagou o Pix.'
  );
}

/**
 * EP-9: por que a devolução automática não vale no diálogo da EQUIPE (o `motivo` de `devolucaoDaSaida`) — o texto para quem
 * está no painel, não para o cliente. O caminho é o que o SERVIDOR aceita (V39): salvar sem devolver NÃO existe — o pedido
 * pago que mudaria de valor é recusado na gravação (`valoresDepois`, PAGO_ONLINE, decisão 4A de 03/11; ERR-1473). Para tirar,
 * cancela-se o pedido — a prévia só chega aqui com o pedido pago no Pix online (`pagoNoPixOnline`), e o cancelado pago assim
 * entra na fila do estorno inteiro (`EstornoPixService.enfileirar`, também o cancelado no servidor da loja) — e faz-se de novo.
 */
export function textoDaEquipeSemDevolucao(motivo: string): string {
  const refazer = 'Para tirar, cancele o pedido — o Pix volta inteiro para a conta que pagou — e faça de novo só com os itens que ficam.';
  switch (motivo) {
    case 'devolucao_ultimo_item':
      return 'Sem esses itens o pedido fica vazio: cancele o pedido — o Pix volta inteiro para a conta que pagou.';
    case 'devolucao_pronto':
      return `O pedido já está pronto: a devolução automática vale só antes do pronto. ${refazer}`;
    case 'loja_sem_versao':
      return `O servidor da loja ainda não tem a versão que devolve no Pix (a atualização do servidor da loja traz). ${refazer}`;
    case 'nota':
      return 'O pedido já tem nota fiscal: cancele a nota antes de mudar os valores (Fiscal › Notas).';
    case 'devolucao_dois_pix':
      return `O pedido foi pago em dois Pix: a devolução automática não sabe de qual devolver. ${refazer}`;
    case 'devolucao_beneficio':
      return `O pedido usou cashback ou fidelidade: a devolução automática não refaz essa conta. ${refazer}`;
    case 'devolucao_limite':
      return `Sem esses itens o pedido fica abaixo de um limite (pedido mínimo, frete grátis ou cupom): a devolução automática não refaz essa conta. ${refazer}`;
    case 'devolucao_sem_pix':
      return `A devolução automática vale só no pedido do cardápio pago no Pix online. ${refazer}`;
    default:
      return `A devolução automática não vale para esta mudança. ${refazer}`;
  }
}

/** "R$ 32,00" com espaço comum. */
export function reaisDe(cent: number): string {
  const v = Math.round(Number(cent) || 0);
  const s = (Math.abs(v) / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${v < 0 ? '-' : ''}R$ ${s}`;
}

/**
 * Os limites do pedido (EP-3) a partir da configuração da loja: o pedido mínimo (só na entrega), o frete grátis (só quando o
 * pedido saiu com ele; o do cupom de frete grátis entra pelo mínimo do cupom) e o mínimo do cupom usado. Na área desenhada no
 * mapa a área do pedido não fica gravada: valem os limites de TODAS as áreas (o mais cuidadoso — a dúvida vai à equipe).
 */
export function limitesDoPedido(o: {
  tipo: string;
  descontos: DescontosDoPedido;
  cupomMinimo: number | null;
  areaModo: string | null;
  pedidoMinimo: number | null;
  freteGratisAcima: number | null;
  areas: { pedidoMinimo: number | null; freteGratisAcima: number | null }[];
}): LimiteDoPedido[] {
  const out: LimiteDoPedido[] = [];
  const pos = (v: unknown) => (Number(v) > 0 ? Math.round(Number(v) * 100) : 0);
  const mapa = o.areaModo === 'mapa';
  if (o.tipo === 'entrega') {
    const minimos = [pos(o.pedidoMinimo), ...(mapa ? o.areas.map((a) => pos(a.pedidoMinimo)) : [])].filter((v) => v > 0);
    for (const v of minimos) out.push({ nome: 'pedido mínimo', valorCent: v });
    if (o.descontos.freteGratis && !o.descontos.freteDoCupom) {
      const gratis = mapa ? [pos(o.freteGratisAcima), ...o.areas.map((a) => pos(a.freteGratisAcima))] : [pos(o.freteGratisAcima)];
      for (const v of gratis.filter((x) => x > 0)) out.push({ nome: 'valor do frete grátis', valorCent: v });
    }
  }
  // O mínimo do cupom: quem lê acha o cupom pelo código gravado no pedido (`pedido_externo.cupom`) — o de frete grátis não deixa a
  // linha "cupom" nos descontos, só a de "frete".
  const v = pos(o.cupomMinimo);
  if (v > 0) out.push({ nome: 'mínimo do cupom', valorCent: v });
  return out;
}
