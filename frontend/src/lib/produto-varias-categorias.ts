/* eslint-disable @typescript-eslint/no-explicit-any */

// O MESMO PRODUTO EM VÁRIAS CATEGORIAS (mig 610; protótipo `mockups/regem-produto-varias-categorias.html`): as regras PURAS das
// telas — o "Também aparece em" do cadastro, a lista de categorias dos banners e os textos do "Juntar a cópia ao original".
// Sem import (o `npm run check:varias-categorias` transpila este arquivo e roda os casos no Node).

/** O teto do servidor (`categorias-extras.ts` → `MAX_CATEGORIAS_EXTRAS`) e a MESMA frase da recusa (V40, V158). */
export const MAX_CATEGORIAS_EXTRAS = 20;
export const FRASE_CATEGORIAS_EXTRAS_DEMAIS = `Um produto aparece em no máximo ${MAX_CATEGORIAS_EXTRAS} categorias além da principal.`;

// ───────────────────────── "Também aparece em" ─────────────────────────

/** Marcar ou desmarcar uma categoria: desmarcar sempre pode; marcar a 21ª é recusado com a frase do servidor. */
export function alternarCategoria(valor: readonly string[], id: string, max = MAX_CATEGORIAS_EXTRAS): { lista: string[]; recusa: string | null } {
  if (valor.includes(id)) return { lista: valor.filter((c) => c !== id), recusa: null };
  if (valor.length >= max) return { lista: [...valor], recusa: FRASE_CATEGORIAS_EXTRAS_DEMAIS };
  return { lista: [...valor, id], recusa: null };
}

/**
 * A categoria recém-criada pelo "＋ cadastrar nova" entra na lista de AGORA (a que a pessoa pode ter mudado enquanto a criação
 * rodava — nunca a lida antes da espera), menos se for a principal, se já estiver ou se a lista estiver cheia.
 */
export function acrescentarCategoriaNova(
  valorDeAgora: readonly string[],
  id: string | null,
  principalDeAgora: string | null | undefined,
  max = MAX_CATEGORIAS_EXTRAS,
): { lista: string[]; recusa: string | null } {
  if (!id || id === principalDeAgora || valorDeAgora.includes(id)) return { lista: [...valorDeAgora], recusa: null };
  if (valorDeAgora.length >= max) return { lista: [...valorDeAgora], recusa: FRASE_CATEGORIAS_EXTRAS_DEMAIS };
  return { lista: [...valorDeAgora, id], recusa: null };
}

/** A categoria que saiu da lista por ter virado a principal, e de qual principal se veio. */
export type Tirada = { categoria: string; principalAnterior: string | null } | null;
/** O aviso da troca da principal: `saiu` = a nova principal, que saiu da lista; `antiga` = a principal de antes, fora da lista. */
export type AvisoDaPrincipal = { saiu: string | null; antiga: string | null } | null;

/**
 * A principal mudou (VC-1). A categoria da lista que vira a principal sai da lista; se a principal muda DE NOVO, a que tinha
 * saído volta à lista (ela só saiu por ter virado a principal — voltar à principal antiga não perde nada calado). O aviso diz a
 * que saiu e, quando a principal SALVA do produto não está na lista nem é a nova, que ela pode entrar ("se o produto deve
 * continuar lá" — a frase do protótipo): sem marcar, o produto sai dela ao salvar. É a SALVA que conta (2ª revisão): depois de
 * duas trocas (A salva → B → C), a "de antes" é B, que voltou à lista — mas o produto sai de A, e o aviso tem de dizer. Produto
 * novo (nada salvo): nenhuma "antiga" — ele ainda não está em categoria nenhuma.
 */
export function aoTrocarPrincipal(o: {
  valor: readonly string[];
  /** A principal escolhida antes desta troca (a que pode ter saído da lista e volta). */
  principalAntes: string | null;
  principalNova: string | null;
  /** A principal SALVA do produto, como o servidor a mandou (null = produto novo). */
  principalSalva: string | null;
  tirada: Tirada;
}): { valor: string[]; tirada: Tirada; aviso: AvisoDaPrincipal } {
  let valor = [...o.valor];
  // A principal que está saindo tinha vindo da lista: ela volta, na posição do fim.
  if (o.tirada && o.tirada.categoria === o.principalAntes && o.principalAntes !== o.principalNova && !valor.includes(o.principalAntes)) {
    valor.push(o.principalAntes);
  }
  let tirada: Tirada = null;
  let saiu: string | null = null;
  if (o.principalNova && valor.includes(o.principalNova)) {
    valor = valor.filter((c) => c !== o.principalNova);
    tirada = { categoria: o.principalNova, principalAnterior: o.principalAntes };
    saiu = o.principalNova;
  }
  const antiga = o.principalSalva && o.principalSalva !== o.principalNova && !valor.includes(o.principalSalva) ? o.principalSalva : null;
  return { valor, tirada, aviso: saiu || antiga ? { saiu, antiga } : null };
}

// ───────────────────────── banners: "Ao tocar, abre › Categoria" ─────────────────────────

/**
 * As categorias que podem ser destino do banner: toda categoria com algum produto — pela principal OU pelo "Também aparece em"
 * (a categoria que só tem produtos pela lista existe no cardápio, e o toque abre). O nome sai do cadastro de categorias; sem
 * ele, o da principal no produto; sem nenhum, a categoria fica de fora (não se oferece destino sem nome).
 */
export function categoriasDosBanners(produtos: readonly any[], categorias: readonly { id: string; nome: string }[]): { id: string; nome: string }[] {
  const nomes = new Map<string, string>();
  for (const c of categorias) if (c?.id) nomes.set(String(c.id), String(c.nome ?? ''));
  const saida = new Map<string, string>();
  for (const p of produtos) {
    const principal = p?.categoriaId ? String(p.categoriaId) : null;
    if (principal && !saida.has(principal)) {
      const nome = nomes.get(principal) || p?.categoriaNome;
      if (nome) saida.set(principal, String(nome));
    }
    for (const e of Array.isArray(p?.categoriasExtras) ? p.categoriasExtras : []) {
      const id = String(e);
      if (saida.has(id)) continue;
      const nome = nomes.get(id);
      if (nome) saida.set(id, nome);
    }
  }
  return Array.from(saida.entries()).map(([id, nome]) => ({ id, nome }));
}

/**
 * A confirmação de excluir uma categoria, pelo que o servidor faz (`excluirCategoria` → `categoriaExcluida` — V39): quem a tem
 * como principal passa à primeira categoria do "Também aparece em" dele; quem não tem outra fica sem categoria; ela sai do
 * "Também aparece em" dos outros; nenhum produto é apagado.
 */
export function fraseDeExcluirCategoria(nome: string): string {
  return (
    `Excluir a categoria "${nome}"? O produto que a tem como principal passa para a primeira categoria do "Também aparece em" ` +
    'dele; o que não tem outra fica sem categoria. Ela também sai do "Também aparece em" dos outros produtos. Nenhum produto é apagado.'
  );
}

// ───────────────────────── Gestão do catálogo: só o que vende ─────────────────────────

/**
 * A Gestão do catálogo (preço e pausa por canal) só com o que vende: fica de fora o produto INATIVO (a cópia que o "Juntar ao
 * original" inativou) que NÃO está marcado "Está no iFood" nem "Está na 99" — o Regem não o vende (o inativo sai do balcão, do
 * cardápio digital, do QR da mesa, do atendente e do totem) e não o manda a app nenhum. O inativo ainda marcado num app FICA
 * (revisão 3): o envio ao app e o aceite do pedido não olham o `ativo`, e a pausa dele no app é por aqui. O "Ligar a um produto"
 * e o "Marcar pelo código" não marcam o inativo (o servidor recusa). Ele continua em Cadastros › Cardápio, marcado "inativo",
 * com o "Reativar". `inativos` = quantos ficaram de fora (a tela diz, com `fraseDosInativos`).
 */
export function produtosQueVendem<T extends { ativo?: unknown; noIfood?: unknown; na99?: unknown }>(
  produtos: readonly T[],
): { lista: T[]; inativos: number } {
  const lista = produtos.filter((p) => p?.ativo !== false || p?.noIfood === true || p?.na99 === true);
  return { lista, inativos: produtos.length - lista.length };
}

export function fraseDosInativos(n: number): string | null {
  if (n <= 0) return null;
  return n === 1
    ? '1 produto inativo não aparece aqui: ele não está no balcão, no cardápio digital, no iFood nem na 99. Está em Cadastros › Cardápio, com o "Reativar".'
    : `${n} produtos inativos não aparecem aqui: eles não estão no balcão, no cardápio digital, no iFood nem na 99. Estão em Cadastros › Cardápio, com o "Reativar".`;
}

// ───────────────────────── "Juntar a cópia ao original" ─────────────────────────

export type Canal = 'balcao' | 'cardapio';
export const ROTULO_DO_CANAL: Record<Canal, string> = { balcao: 'balcão (PDV)', cardapio: 'cardápio digital' };
export const CAIXA_DO_CANAL: Record<Canal, string> = { balcao: '"Ativo no balcão (PDV)"', cardapio: '"Ativo no cardápio digital"' };

export type UsoDaCopia = { tipo: string; id: string; nome: string; de?: string | null; falta?: string | null };
export type ParteDoPar = {
  id: string;
  nome: string;
  codigo: string | null;
  categoriaId: string | null;
  categoriaNome: string | null;
  precoVenda: string | null;
  /** O preço no cardápio digital (mig 609); null = vale o do balcão. */
  precoCardapio: string | null;
  fichaId: string | null;
  categoriasExtras: string[];
  disponivelBalcao: boolean;
  disponivelCardapio: boolean;
};
export type EfeitoDoJuntar = {
  categoriasAcrescentadas: { id: string; nome: string }[];
  canaisLigadosNoOriginal: Canal[];
  /** As encomendas recorrentes de clientes que passam da cópia para o original (só vem quando há alguma). */
  recorrenciasTrocadas?: { id: string; nome: string }[];
};
export type ParParaJuntar = { copia: ParteDoPar; original: ParteDoPar; usos: UsoDaCopia[]; efeito: EfeitoDoJuntar };

const centavosDe = (v: string | null) => Math.round(Number(v ?? 0) * 100);

/**
 * Os preços que mudam na categoria da cópia ao juntar: depois do "Juntar" quem pede ali leva o original e paga o preço DELE — no
 * balcão e no cardápio digital (mig 609; o do cardápio em branco = o do balcão, a mesma regra do servidor, `sqlPrecoDoCardapio`).
 * Cada um só quando difere em centavos. O diálogo e a coluna "Diferenças" mostram os dois (V74: a tela diz o que acontece).
 */
export function precosQueMudam(
  copia: Pick<ParteDoPar, 'precoVenda' | 'precoCardapio'>,
  original: Pick<ParteDoPar, 'precoVenda' | 'precoCardapio'>,
): { onde: 'balcão' | 'cardápio digital'; copia: string | null; original: string | null }[] {
  const noCardapio = (p: Pick<ParteDoPar, 'precoVenda' | 'precoCardapio'>) => p.precoCardapio ?? p.precoVenda;
  const muda: { onde: 'balcão' | 'cardápio digital'; copia: string | null; original: string | null }[] = [];
  if (centavosDe(copia.precoVenda) !== centavosDe(original.precoVenda))
    muda.push({ onde: 'balcão', copia: copia.precoVenda, original: original.precoVenda });
  if (centavosDe(noCardapio(copia)) !== centavosDe(noCardapio(original)))
    muda.push({ onde: 'cardápio digital', copia: noCardapio(copia), original: noCardapio(original) });
  return muda;
}

/** "A", "A e B", "A, B e C". */
export function emLista(itens: readonly string[]): string {
  if (itens.length <= 1) return itens[0] ?? '';
  return `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`;
}

/** Onde a cópia ainda é usada, em uma frase — a mesma do servidor (`juntar-copias.ts` → `descreverUso`). */
export function textoDoUso(u: UsoDaCopia): string {
  switch (u.tipo) {
    case 'combo':
      return `o combo "${u.nome}"`;
    case 'opcao_do_catalogo':
      return `a opção "${u.nome}" (Cadastros › Cardápio › Opções)`;
    case 'opcao_do_produto':
      return `a opção "${u.nome}" do produto "${u.de ?? ''}"`;
    case 'sugestao':
      return `o "Peça também" do produto "${u.nome}"`;
    case 'premio_do_clube':
      return `o prêmio "${u.nome}" do Clube`;
    case 'fidelidade':
      return `o plano de fidelidade "${u.nome}"`;
    case 'cashback':
      return 'o valor próprio do produto no cashback';
    case 'encomenda_recorrente':
      return `a encomenda recorrente de um cliente (${u.nome}), que ${u.falta ?? 'leva o que o original não tem'} — ajuste o original em Cadastros › Cardápio e junte de novo`;
    case 'banner':
      return `o banner "${u.nome}" (Delivery › Configurações › Banners)`;
    default:
      return `"${u.nome}"`;
  }
}

/** Os canais em que a cópia vendia antes do "Juntar" (o "de" que a auditoria também guarda). */
export const canaisDaCopia = (par: ParParaJuntar): Canal[] =>
  (['balcao', 'cardapio'] as Canal[]).filter((c) => (c === 'balcao' ? par.copia.disponivelBalcao : par.copia.disponivelCardapio) !== false);

/**
 * O "Para desfazer" do diálogo, pelo efeito que o servidor calculou (V39): a cópia volta pelo "Reativar" do cadastro e os canais
 * em que ELA vendia (não os dois sempre); no original saem as categorias que o "Juntar" acrescentou e desliga-se o canal que ele
 * ligou.
 */
export function comoDesfazer(par: ParParaJuntar): string {
  const partes: string[] = [];
  const canais = canaisDaCopia(par);
  partes.push(
    `na cópia, em Cadastros › Cardápio, toque em "Reativar"${canais.length ? ` e marque de novo ${emLista(canais.map((c) => CAIXA_DO_CANAL[c]))}` : ''}`,
  );
  const noOriginal: string[] = [];
  const cats = par.efeito.categoriasAcrescentadas.map((c) => c.nome);
  if (cats.length) noOriginal.push(`tire ${emLista(cats)} do "Também aparece em"`);
  if (par.efeito.canaisLigadosNoOriginal.length)
    noOriginal.push(`desmarque ${emLista(par.efeito.canaisLigadosNoOriginal.map((c) => CAIXA_DO_CANAL[c]))}`);
  if (noOriginal.length) partes.push(`no original, ${emLista(noOriginal)}`);
  // As recorrências ficam com o original (é o mesmo produto) — o desfazer não as volta; a auditoria guarda como estavam.
  if (par.efeito.recorrenciasTrocadas?.length) partes.push('as encomendas recorrentes continuam com o original (é o mesmo produto)');
  return `Para desfazer: ${partes.join('; ')}. Fica registrado na auditoria, com como cada um estava.`;
}

/**
 * O item do diálogo sobre as encomendas recorrentes que passam ao original (revisão 3), pelo efeito que o servidor calculou (V39:
 * a troca é a da transação do "Juntar" — a mesma conta). Sem nenhuma, nada.
 */
export function fraseDasRecorrencias(par: ParParaJuntar): string | null {
  const recs = par.efeito.recorrenciasTrocadas ?? [];
  if (!recs.length) return null;
  const quando = recs.map((r) => r.nome).join('; ');
  return recs.length === 1
    ? `A encomenda recorrente de um cliente (${quando}) passa a levar o original no lugar da cópia, com a mesma variação e as mesmas escolhas.`
    : `As ${recs.length} encomendas recorrentes de clientes (${quando}) passam a levar o original no lugar da cópia, com a mesma variação e as mesmas escolhas.`;
}

/**
 * Depois de uma recusa, a lista relida decide o diálogo: a mesma cópia ainda na lista → o diálogo continua com o par de AGORA
 * (o efeito novo, com o motivo); fora da lista (ou a releitura falhou e não há lista) → o diálogo fecha e o motivo vai num aviso
 * que fica na tela — nunca some calado.
 */
export function depoisDaReleitura(pares: readonly ParParaJuntar[] | null, copiaId: string): { par: ParParaJuntar | null } {
  return { par: pares?.find((p) => p.copia.id === copiaId) ?? null };
}
