import { conferirBandeira, grupoDoTipo, type BandeiraConferida, type FormaComBandeiras } from '../../common/bandeiras-de-pagamento';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS BANDEIRAS PARA O ATENDENTE (protótipo `mockups/regem-bandeiras-pagamento.html`, aprovado pelo dono em 03/12/2026): o
// `consultar_loja` traz, em cada tipo de pedido, as formas com bandeira que o atendente OFERECE ali (cartão e vale — o vale
// refeição e o vale alimentação, os dois do tipo "Vale") com as bandeiras que a loja marcou; e, quando o cliente perguntou por
// uma, a resposta "passa / não passa / não informado" (`conferirBandeira`). A regra do nome fica em `common/bandeiras-de-pagamento.ts`.

/** A forma de pagamento como o banco guarda (Financeiro › Formas de pagamento). */
export type LinhaDaForma = { nome: string; tipo: string; ativo: boolean; tiposPedido: unknown; bandeiras: unknown };

const norm = (v: unknown) =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Os códigos da lista de pagamentos do cardápio de antes (`cardapio_config.pagamentos`). */
const CODIGOS_DO_CARDAPIO = new Set(['entrega', 'vr', 'pix', 'cartao', 'dinheiro']);

const aceitasDa = (l: LinhaDaForma): string[] =>
  Array.isArray(l.bandeiras) ? l.bandeiras.filter((b): b is string => typeof b === 'string' && !!b.trim()).map((b) => b.trim()) : [];

/**
 * As formas com bandeira de UM tipo de pedido, na ordem do cadastro (BP-4): só as ativas, que aceitam o tipo (Delivery para a
 * entrega, Retirada para a retirada) e que o atendente oferece:
 * - o cardápio pelas formas MARCADAS para ele (os nomes do cadastro na lista do cardápio): as de cartão e de vale entre elas;
 * - o cardápio pelos códigos de antes: o "pagar na entrega" (`entrega`) traz os cartões (crédito e débito) e o `vr` traz os vales.
 *   Oferecido sem forma do cadastro → a linha do que o atendente oferece, sem lista ("Cartão na entrega", "Vale-refeição").
 */
export function formasComBandeirasDoTipo(linhas: LinhaDaForma[] | null | undefined, pagamentosDoMenu: unknown, tipo: 'entrega' | 'retirada'): FormaComBandeiras[] {
  const pag = (Array.isArray(pagamentosDoMenu) ? pagamentosDoMenu : []).filter((p): p is string => typeof p === 'string');
  const noMenu = new Set(pag.map(norm));
  const chaveDoTipo = tipo === 'entrega' ? 'delivery' : 'retirada';
  const todas = (linhas ?? []).filter((l) => l && l.ativo !== false);
  const aceitaOTipo = (l: LinhaDaForma) => !Array.isArray(l.tiposPedido) || l.tiposPedido.includes(chaveDoTipo);
  const comBandeira = todas.filter((l) => grupoDoTipo(l.tipo) && aceitaOTipo(l));
  const virar = (l: LinhaDaForma): FormaComBandeiras => ({ forma: String(l.nome).trim(), grupo: grupoDoTipo(l.tipo)!, aceitas: aceitasDa(l) });

  // O cardápio pelas formas marcadas para ele: a lista dele são os nomes do cadastro. A forma chamada como um código de antes
  // ("Pix") não decide — o "pix" está nas duas listas.
  if (todas.some((l) => !CODIGOS_DO_CARDAPIO.has(norm(l.nome)) && noMenu.has(norm(l.nome))))
    return comBandeira.filter((l) => noMenu.has(norm(l.nome))).map(virar);

  const saida: FormaComBandeiras[] = [];
  const doGrupo = (g: 'cartao' | 'vale', semCadastro: string) => {
    const daqui = comBandeira.filter((l) => grupoDoTipo(l.tipo) === g).map(virar);
    saida.push(...(daqui.length ? daqui : [{ forma: semCadastro, grupo: g, aceitas: [] }]));
  };
  if (noMenu.has('entrega')) doGrupo('cartao', tipo === 'retirada' ? 'Cartão na retirada' : 'Cartão na entrega');
  if (noMenu.has('vr')) doGrupo('vale', 'Vale-refeição');
  return saida;
}

/** Como vai ao atendente: cada forma com as aceitas, ou "não informado" quando a loja não marcou nenhuma (BP-5). */
export function bandeirasParaOAtendente(formas: FormaComBandeiras[]): { forma: string; aceitas: string[] | 'não informado' }[] {
  return formas.map((f) => ({ forma: f.forma, aceitas: f.aceitas.length ? f.aceitas : 'não informado' }));
}

/**
 * O que entra em `atende.entrega` / `atende.retirada` do `consultar_loja`: `bandeiras` (sempre que há forma com bandeira) e
 * `bandeira` (a resposta para a que o cliente perguntou, quando a IA mandou o nome). Sem a leitura do cadastro: nada.
 */
export function bandeirasDoTipo(
  linhas: LinhaDaForma[] | null | undefined,
  pagamentosDoMenu: unknown,
  tipo: 'entrega' | 'retirada',
  perguntada: unknown,
): { bandeiras?: { forma: string; aceitas: string[] | 'não informado' }[]; bandeira?: BandeiraConferida } {
  if (!linhas) return {};
  const formas = formasComBandeirasDoTipo(linhas, pagamentosDoMenu, tipo);
  const conferida = String(perguntada ?? '').trim() ? conferirBandeira(perguntada, formas) : null;
  return {
    ...(formas.length ? { bandeiras: bandeirasParaOAtendente(formas) } : {}),
    ...(conferida ? { bandeira: conferida } : {}),
  };
}

/** Os pagamentos da lista do cardápio (o que o atendente oferece). */
export const pagamentosDoMenu = (menu: any): unknown => menu?.loja?.pagamentos;
