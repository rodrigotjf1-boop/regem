// Os dados do PEDIDO DE CANAL (delivery, retirada) como saem impressos — escritos uma vez só, para a via do caixa (a via
// do delivery, que vai com o entregador), a reimpressão, a comanda do entregador e a via de produção saírem iguais.
// Pedido do dono (22–23/10/2026): a via do caixa saía pelo modelo do balcão, sem nome, telefone, endereço, número do
// pedido e troco, com "Venda balcão" e com o total só dos itens (sem a taxa de entrega e sem o desconto). O troco e o
// valor a cobrar vêm de `entregador/cobranca.ts` (a mesma conta do app do entregador).
import { grupoDoCanal } from './grupo-do-canal';

/** Nome do canal como o cliente e o entregador o conhecem. Canal desconhecido sai como veio. */
export const ROTULO_CANAL: Record<string, string> = {
  cardapio: 'Regem', // o cardápio próprio da loja (pedido do dono, 16/11/2026: "iFood, 99Food, Anota Aí, Regem")
  // O cartão da cozinha guarda o canal do cardápio próprio já escrito ("Cardápio" — `delivery.service` › PLAT): na via de
  // produção ele também sai "Regem".
  'cardápio': 'Regem',
  manual: 'Telefone',
  n8n: 'WhatsApp',
  ifood: 'iFood',
  '99food': '99Food',
  keeta: 'Keeta',
  anotaai: 'Anota Aí',
  cardapio_web: 'Cardápio Web',
  rappi: 'Rappi',
  totem: 'Totem',
  gogem: 'Totem',
  balcao: 'Balcão',
};

export function rotuloDoCanal(canal: string | null | undefined): string {
  const c = String(canal ?? '').trim();
  return ROTULO_CANAL[c.toLowerCase()] ?? c;
}

/** O pedido nasce no Regem (cardápio, telefone, robô do WhatsApp)? O cartão do totem do GoGeM guarda "GoGeM Totem": é totem. */
function nasceNoRegem(canal: string | null | undefined): boolean {
  const c = String(canal ?? '').trim();
  return !!c && grupoDoCanal(c) === 'regem' && !/totem/i.test(c);
}

/**
 * O código do pedido no sistema de onde ele veio, para sair AO LADO do número do pedido no Regem. O pedido que nasce no Regem
 * (cardápio, telefone, robô do WhatsApp) tem um número só (pedido do dono, 24/12/2026: "nao tem logica ter dois numeros"; "o
 * numero externo … e para associar e ficar facil a localização no outro sistema"): o código gravado é o próprio número, e
 * repetido ao lado dele não diz nada. No pedido de outra plataforma e no do totem o código é de lá e continua, mesmo quando
 * calha de ser igual ao número — só o "#46", que o Regem grava quando a plataforma não manda código, é o número de novo. Sem o
 * número do pedido não há com que comparar: sai o código. A tela tem a mesma regra (`codigoExterno`, `lib/numero-do-pedido.ts`).
 */
export function codigoDoCanal(
  canal: string | null | undefined,
  displayId: string | null | undefined,
  numero: string | number | null | undefined,
): string | null {
  const gravado = String(displayId ?? '').trim();
  const codigo = gravado.replace(/^#+/, '').trim();
  if (!codigo) return null;
  if (codigo !== String(numero ?? '').trim().replace(/^#+/, '').trim()) return codigo;
  return nasceNoRegem(canal) || gravado.startsWith('#') ? null : codigo;
}

/**
 * "iFood 6214" — o canal e o número do pedido nele (o que o entregador procura no app do canal). Sem "#": o "#" é do
 * número do pedido no Regem ("PEDIDO #10"), o que o painel mostra — pedido do dono, 28/10/2026. Com o `numero` do Regem, o
 * pedido feito aqui sai só com o canal ("Regem"): o número dele já está no "PEDIDO #10" (`codigoDoCanal`).
 */
export function pedidoNoCanal(
  canal: string | null | undefined,
  displayId: string | null | undefined,
  numero?: string | number | null,
): string | undefined {
  const rotulo = rotuloDoCanal(canal);
  const num = codigoDoCanal(canal, displayId, numero) ?? '';
  if (!rotulo && !num) return undefined;
  if (!num) return rotulo;
  return `${rotulo} ${num}`.trim();
}

/**
 * A linha do canal nas duas formas que o modelo de via usa (`renderCupomPerfil`): `plataforma`, com a senha ou o "PEDIDO #46" à
 * vista ("Regem", "iFood 6214"), e `plataformaComNumero`, para a loja que tirou os dois do modelo ("Regem 46"): a via do pedido
 * de canal nunca sai sem número. Sem código de lá, entra o número do pedido — o que essa linha já mostrava.
 */
export function canalNaVia(
  canal: string | null | undefined,
  displayId: string | null | undefined,
  numero: string | number | null | undefined,
): { plataforma?: string; plataformaComNumero?: string } {
  const doPedido = String(canal ?? '').trim() && numero != null ? String(numero) : null;
  return {
    plataforma: pedidoNoCanal(canal, displayId, numero),
    plataformaComNumero: pedidoNoCanal(canal, String(displayId ?? '').trim() || doPedido),
  };
}

/** "PEDIDO #10" — o número do pedido no Regem, o mesmo do painel do delivery. Vazio = não imprime. */
export function linhaDoPedido(numero: string | number | null | undefined): string | undefined {
  const n = String(numero ?? '').trim().replace(/^#+/, '');
  return n ? `PEDIDO #${n}` : undefined;
}

/**
 * A senha da via É o número do pedido? Desde 24/12/2026 a senha do delivery (série D) é o próprio número do pedido
 * (`delivery/serie-da-senha.ts`): a via não mostra "21 - DELIVERY" e "PEDIDO #21" juntos (o dono: "nao tem logica ter dois
 * numeros") — sai o campo maior do modelo, e no empate o primeiro (`renderCupomPerfil`); a via de produção sem modelo fica com o
 * "PEDIDO #21" do alto (`renderTicket`). Só na série do delivery (ou sem série): "SENHA 12 - TOTEM" e "PEDIDO #12" são de
 * séries diferentes e saem os dois. Faltando um dos dois números, não é o mesmo — cada um sai como sempre.
 */
export function senhaEhONumeroDoPedido(
  senha: string | number | null | undefined,
  senhaPrefixo: string | null | undefined,
  pedidoNumero: string | number | null | undefined,
): boolean {
  const prefixo = String(senhaPrefixo ?? '').trim().toUpperCase();
  if (prefixo && prefixo !== 'D') return false;
  const s = String(senha ?? '').trim();
  const p = String(pedidoNumero ?? '').trim().replace(/^#+/, '');
  return !!s && !!p && /^\d+$/.test(s) && /^\d+$/.test(p) && Number(s) === Number(p);
}

type EnderecoDoPedido = {
  endereco?: string | null;
  enderecoRua?: string | null;
  enderecoNumero?: string | null;
  enderecoBairro?: string | null;
  enderecoReferencia?: string | null;
  enderecoCidade?: string | null;
  /** O complemento (apartamento, bloco, casa dos fundos): o pedido não tem a coluna — vem do pacote do canal (`comOEnderecoDoCanal`). */
  enderecoComplemento?: string | null;
};

/** O mesmo texto, sem diferença de maiúscula e de espaço: o complemento igual à referência sai uma vez só. */
function mesmoTexto(a: string, b: string): boolean {
  const n = (s: string) => s.toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ').trim();
  return n(a) === n(b);
}

/**
 * Endereço em linhas: "Rua, nº", "Compl: …", "Bairro - Cidade", "Ref: …". Com os campos separados (cardápio, canais que
 * mandam o endereço fiscal), monta deles; sem eles, usa o texto inteiro do pedido, e o complemento e a referência entram
 * depois dele só quando o texto ainda não os traz. A comanda do entregador juntava o texto inteiro COM os campos separados
 * e, no pedido do cardápio (onde o texto já traz número, bairro e referência), repetia tudo. Até 21/12/2026 o complemento
 * não saía (o pedido do Anota AI e do iFood tem a rua separada e o complemento ficava só no pacote do canal).
 */
export function enderecoDoPedido(p: EnderecoDoPedido): string | undefined {
  // Texto do cliente numa linha só: a quebra no meio começaria outra linha da via, e a linha não pode começar com o texto dele.
  const umaLinha = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
  const compl = umaLinha(p.enderecoComplemento);
  const refInformada = umaLinha(p.enderecoReferencia);
  const ref = refInformada && !(compl && mesmoTexto(compl, refInformada)) ? refInformada : '';
  const rua = String(p.enderecoRua ?? '').trim();
  if (rua) {
    const linhas: string[] = [];
    const numero = String(p.enderecoNumero ?? '').trim();
    linhas.push(numero ? `${rua}, ${numero}` : rua);
    if (compl) linhas.push(`Compl: ${compl}`);
    const bairro = String(p.enderecoBairro ?? '').trim();
    const cidade = String(p.enderecoCidade ?? '').trim();
    const local = [bairro, cidade].filter(Boolean).join(' - ');
    if (local) linhas.push(local);
    if (ref) linhas.push(`Ref: ${ref}`);
    return linhas.join('\n');
  }
  const texto = String(p.endereco ?? '').trim();
  if (!texto) return undefined;
  const jaNoTexto = (s: string) => texto.toLocaleLowerCase('pt-BR').includes(s.toLocaleLowerCase('pt-BR'));
  const linhas = [texto];
  if (compl && !jaNoTexto(compl)) linhas.push(`Compl: ${compl}`);
  if (ref && !jaNoTexto(ref)) linhas.push(`Ref: ${ref}`);
  return linhas.join('\n');
}

/** Pedido do totem (o nosso e o do GoGeM): é venda de balcão — a via dele segue o modelo do balcão, não o do delivery. */
export function ehDoTotem(canal: string | null | undefined): boolean {
  const c = String(canal ?? '').trim().toLowerCase();
  return c === 'totem' || c === 'gogem';
}

/** "DELIVERY", "RETIRADA" ou "ENCOMENDA" — a linha que diz, na via, como o pedido sai da loja. */
export function tipoDoPedido(p: { tipo?: string | null; retiradaTipo?: string | null }): string {
  if (p.retiradaTipo === 'encomenda') return 'ENCOMENDA';
  const t = String(p.tipo ?? '').trim().toLowerCase();
  if (t === 'retirada') return 'RETIRADA';
  if (!t || t === 'entrega') return 'DELIVERY';
  return t.toUpperCase();
}

/**
 * O modelo da VIA DE PRODUÇÃO. Pedido de canal — entrega ou retirada — usa o do delivery: o cabeçalho dele (nº do pedido
 * no canal e nome do cliente) é o que liga a embalagem ao pedido. Balcão, mesa e totem usam o do balcão.
 */
export function perfilDeProducao(
  origem: string | null | undefined,
  plataforma: string | null | undefined,
): 'producao_delivery' | 'producao_balcao' {
  if (origem === 'delivery') return 'producao_delivery';
  if (origem === 'totem') return 'producao_balcao';
  const canal = rotuloDoCanal(plataforma);
  return canal && canal !== 'Totem' && canal !== 'Balcão' ? 'producao_delivery' : 'producao_balcao';
}

/** O tipo na via de produção: só no pedido de canal — o que veio do pedido, senão DELIVERY (entrega) ou RETIRADA. */
export function tipoNaProducao(ctx: {
  origem?: string | null;
  plataforma?: string | null;
  tipoPedido?: string | null;
}): string | undefined {
  if (perfilDeProducao(ctx.origem, ctx.plataforma) !== 'producao_delivery') return undefined;
  return ctx.tipoPedido || (ctx.origem === 'delivery' ? 'DELIVERY' : 'RETIRADA');
}
