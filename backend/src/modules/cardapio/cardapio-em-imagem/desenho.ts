import { createHash } from 'node:crypto';
import { minimoDasEscolhas } from '../../../common/minimo-das-escolhas';
import { AtlasDeLetras, Tela } from '../../mister/grafico/tela';
import { BYTES_DO_CARDAPIO, DADOS_DO_CARDAPIO, INDICE_DO_CARDAPIO, TamanhoDoCardapio } from './fonte-do-cardapio';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CARDÁPIO EM IMAGEM (pedido do dono de 11/12/2026: "um arquivo png criado uma vez só do cardápio da loja com base no
// cardápio digital… duas folhas mais ou menos, para pessoas com dificuldades de acesso à internet ou planos limitados").
// Puro: sem banco e sem rede. Recebe o cardápio PÚBLICO (o mesmo que o cliente vê em /c/…, `menuParaOPublico`) e devolve
// as folhas em PNG — 1240 × 1754 (a proporção de uma folha A4), duas colunas, desenhadas pela tela de pixels do Mister com
// o atlas próprio (`fonte-do-cardapio.ts`). As decisões do dono (11/12/2026):
//   PC-1: cada item com o nome, o preço e UMA linha da descrição;
//   PC-2: duas folhas; se não couber, três no máximo (primeiro sem perder a descrição, depois sem ela);
//   PC-3 e PC-4 (o botão e o atendente) mandam estas folhas — `cardapio-em-imagem.service.ts`.

export const VERSAO_DO_DESENHO = 1;

const ATLAS: AtlasDeLetras = { nome: 'cardápio', indice: INDICE_DO_CARDAPIO, dados: DADOS_DO_CARDAPIO, bytes: BYTES_DO_CARDAPIO };
type T = TamanhoDoCardapio;

/** Um item como sai na folha: os textos prontos (o preço já escrito). */
export interface ItemDaFolha {
  nome: string;
  desc: string;
  preco: string;
  /** O preço de antes (a promoção), riscado ao lado; null sem promoção. */
  de: string | null;
  /** Cru ou mal passado: o nome leva o asterisco, e a legenda da última folha, a frase dele. */
  cru?: true;
}

/** Tudo o que a folha escreve — a "impressão digital" sai daqui: o mesmo conteúdo, as mesmas imagens. */
export interface FolhaDoCardapio {
  loja: string;
  sub: string;
  cor: string;
  link: string;
  categorias: { nome: string; itens: ItemDaFolha[] }[];
}

export interface FolhasDesenhadas {
  pngs: Buffer[];
  comDescricao: boolean;
  /** Quantos itens a folha mostra. */
  itens: number;
  /** Quantos ficaram de fora (cardápio enorme: nem 3 folhas sem descrição bastaram) — a última folha manda ao link. */
  fora: number;
}

// ───────────────────────────── os textos ─────────────────────────────

const LETRAS = new Set(Object.keys(INDICE_DO_CARDAPIO.item.glifos));

/**
 * O texto que a folha consegue escrever: espaços juntos (o espaço fixo do "R$" vira espaço comum), a letra que o atlas
 * não tem vira a mesma sem o acento (ã → a) e a que nem assim existe (emoji, outro alfabeto) sai.
 */
export function textoDaFolha(v: unknown): string {
  const s = String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  let r = '';
  for (const ch of s) {
    if (LETRAS.has(ch)) r += ch;
    else {
      const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
      if (base && [...base].every((c) => LETRAS.has(c))) r += base;
    }
  }
  return r.replace(/ {2,}/g, ' ').trim();
}

const reais = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
/** "R$ 29,00" (com espaço comum). */
export const brl = (n: number) => reais.format(n).replace(/\s/g, ' ');

const numero = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * O preço que a folha escreve — a regra do cardápio digital (`frontend/.../preco-anunciado.ts`, `precoAnunciado` no
 * servidor): com variação, o menor preço dela (sem o "de"), "a partir de" quando os preços variam; sem variação, o preço e
 * o "de" da promoção. O produto de preço zero que se monta pelas escolhas obrigatórias sai "a partir de" a soma das mais
 * baratas; sem nada que dê preço, "Monte o seu" (com escolhas) ou "Consulte".
 */
export function precoDoItem(p: any): { preco: string; de: string | null } {
  const vars = (Array.isArray(p?.variacoes) ? p.variacoes : [])
    .map((v: any) => numero(v?.precoVenda ?? v?.preco))
    .filter((n: number | null): n is number => n !== null && n >= 0);
  if (vars.length) {
    const menor = Math.min(...vars);
    return { preco: `${new Set(vars).size > 1 ? 'a partir de ' : ''}${brl(menor)}`, de: null };
  }
  const venda = numero(p?.precoVenda) ?? 0;
  if (venda > 0) {
    const de = numero(p?.precoDe);
    return { preco: brl(venda), de: de !== null && de > venda ? brl(de) : null };
  }
  const grupos = Array.isArray(p?.grupos) ? p.grupos : [];
  const minimo = minimoDasEscolhas(grupos);
  if (minimo > 0) return { preco: `a partir de ${brl(minimo)}`, de: null };
  return { preco: grupos.length ? 'Monte o seu' : 'Consulte', de: null };
}

/** A cor da marca que se lê sobre o branco (contraste ≥ 4,5): a clara escurece aos poucos; sem cor válida, um âmbar escuro. */
export function corLegivel(cor: unknown): string {
  const h = /^#?([0-9a-f]{6})$/i.exec(String(cor ?? '').trim())?.[1];
  if (!h) return '#B45309';
  let c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  const lum = (x: number[]) => {
    const [r, g, b] = x.map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (let i = 0; i < 20 && 1.05 / (lum(c) + 0.05) < 4.5; i++) c = c.map((v) => Math.round(v * 0.9));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

/**
 * A folha a partir do cardápio público: as categorias na ordem do cardápio, os produtos de cada uma na ordem em que vêm —
 * pela principal e pelo "Também aparece em" (mig 610: o mesmo produto em cada categoria marcada, como no link — C-2) —, e os
 * que não aparecem em nenhuma categoria conhecida numa "Outros" no fim. O esgotado continua (a folha não acompanha o estoque;
 * o pedido confere). A impressão digital (`impressaoDaFolha`) muda junto: a categoria extra nova desenha as folhas de novo.
 */
export function folhaDoMenu(menu: any, link: string): FolhaDoCardapio {
  const produtos: any[] = Array.isArray(menu?.produtos) ? menu.produtos : [];
  const cats: any[] = Array.isArray(menu?.categorias) ? menu.categorias : [];
  const item = (p: any): ItemDaFolha => ({
    nome: textoDaFolha(p?.nome),
    desc: textoDaFolha(p?.descricao),
    ...precoDoItem(p),
    ...(p?.avisos?.cru === true ? { cru: true as const } : {}),
  });
  const conhecidas = new Set(cats.map((c) => c?.id));
  const extrasDe = (p: any): any[] => (Array.isArray(p?.categoriasExtras) ? p.categoriasExtras : []);
  const estaEm = (p: any, id: unknown) => p?.categoriaId === id || extrasDe(p).includes(id);
  const categorias = cats
    .map((c) => ({ nome: textoDaFolha(c?.nome), itens: produtos.filter((p) => estaEm(p, c?.id)).map(item) }))
    .filter((c) => c.itens.length);
  const soltos = produtos.filter((p) => !conhecidas.has(p?.categoriaId) && !extrasDe(p).some((c) => conhecidas.has(c))).map(item);
  if (soltos.length) categorias.push({ nome: 'Outros', itens: soltos });
  for (const c of categorias) for (const i of c.itens) if (!i.nome) i.nome = 'Item';
  return {
    loja: textoDaFolha(menu?.loja?.nome) || 'Cardápio',
    sub: textoDaFolha(menu?.loja?.subtitulo),
    cor: corLegivel(menu?.loja?.temaConfig?.corPrimaria),
    link: textoDaFolha(String(link ?? '').replace(/^https?:\/\//i, '')),
    categorias,
  };
}

/** A impressão digital da folha (16 letras): muda quando muda o que ela escreve ou o desenho (`VERSAO_DO_DESENHO`). */
export function impressaoDaFolha(f: FolhaDoCardapio): string {
  return createHash('sha256')
    .update(JSON.stringify({ v: VERSAO_DO_DESENHO, f }))
    .digest('hex')
    .slice(0, 16);
}

// ───────────────────────────── o desenho ─────────────────────────────

// A folha (1240 × 1754): margens, o vão entre as colunas, as alturas do cabeçalho (o da 1ª folha é maior), do rodapé, do
// item (sem e com a linha da descrição) e do título da categoria.
const L = { largura: 1240, altura: 1754, colunas: 2, margem: 56, vao: 44, cabeca1: 196, cabeca: 104, rodape: 74, item: 40, itemDesc: 70, cat: 66, catAntes: 18 };
const TINTA = '#111827';
const CINZA = '#4B5563';
const LINHA = '#E5E7EB';
const FUNDO_DO_RODAPE = '#F3F4F6';

interface Bloco {
  it: ItemDaFolha;
  /** A categoria do item. */
  cat: string;
  /** O título antes do item: o da categoria (1º item) ou o "(continuação)" no alto da coluna que segue a categoria. */
  titulo: 'categoria' | 'continuacao' | null;
  /** A altura só do item (sem o título). */
  hi: number;
}

const alturaDoTitulo = (b: Bloco) => (b.titulo === 'categoria' ? L.cat + L.catAntes : b.titulo === 'continuacao' ? L.cat : 0);
const alturaDoBloco = (b: Bloco) => b.hi + alturaDoTitulo(b);

/** Os blocos em ordem: o título da categoria vai junto do primeiro item (nunca sozinho no pé da coluna). */
function blocos(f: FolhaDoCardapio, comDesc: boolean): Bloco[] {
  const r: Bloco[] = [];
  for (const c of f.categorias)
    c.itens.forEach((it, i) => r.push({ it, cat: c.nome, titulo: i === 0 ? 'categoria' : null, hi: comDesc && it.desc ? L.itemDesc : L.item }));
  return r;
}

/**
 * Enche coluna por coluna, folha por folha; a coluna que começa no meio de uma categoria repete o título dela. `null` =
 * não coube em `n` folhas (com `cortar`, para no que coube).
 */
function paginar(bs: Bloco[], n: number, cortar = false): { paginas: Bloco[][][]; usados: number } | null {
  const paginas: Bloco[][][] = [];
  let i = 0;
  for (let p = 0; p < n && i < bs.length; p++) {
    // Na última folha cortada, a linha "e mais N itens" ocupa o lugar de um item.
    const util = L.altura - (p === 0 ? L.cabeca1 : L.cabeca) - L.rodape - (cortar && p === n - 1 ? L.item : 0);
    const cols: Bloco[][] = [];
    for (let c = 0; c < L.colunas && i < bs.length; c++) {
      const col: Bloco[] = [];
      let h = 0;
      while (i < bs.length) {
        const b: Bloco = !col.length && !bs[i].titulo ? { ...bs[i], titulo: 'continuacao' } : bs[i];
        if (h + alturaDoBloco(b) > util) break;
        col.push(b);
        h += alturaDoBloco(b);
        i++;
      }
      cols.push(col);
    }
    paginas.push(cols);
  }
  if (i >= bs.length || cortar) return { paginas, usados: i };
  return null;
}

/** Como o cardápio se divide nas folhas — só contas, sem desenhar (serve para conferir as folhas já guardadas). */
export interface PlanoDasFolhas {
  folhas: number;
  comDescricao: boolean;
  itens: number;
  fora: number;
  /** As colunas de cada folha (interno do desenho). */
  readonly paginas: unknown[];
}

/**
 * O plano (PC-2): duas folhas com a descrição; não cabendo, três com ela; depois três sem ela. Nem assim (cardápio enorme):
 * três sem descrição até onde couber, e a última diz quantos ficaram de fora e manda ao link.
 */
export function planoDasFolhas(f: FolhaDoCardapio): PlanoDasFolhas {
  const total = f.categorias.reduce((n, c) => n + c.itens.length, 0);
  for (const [n, comDesc] of [
    [2, true],
    [3, true],
    [3, false],
  ] as const) {
    const r = paginar(blocos(f, comDesc), n);
    if (r) return { folhas: r.paginas.length, comDescricao: comDesc, itens: total, fora: 0, paginas: r.paginas };
  }
  const r = paginar(blocos(f, false), 3, true)!;
  return { folhas: r.paginas.length, comDescricao: false, itens: r.usados, fora: total - r.usados, paginas: r.paginas };
}

/**
 * As folhas desenhadas. Cada folha se desenha de uma vez (dezenas de ms) e a compressão do PNG, a parte pesada, vai ao pool
 * de threads do Node — a API segue atendendo as outras lojas enquanto isso.
 */
export async function desenharCardapio(f: FolhaDoCardapio, plano = planoDasFolhas(f)): Promise<FolhasDesenhadas> {
  const paginas = plano.paginas as Bloco[][][];
  const pngs: Buffer[] = [];
  for (let p = 0; p < paginas.length; p++) {
    pngs.push(await desenharFolha(f, paginas, p, plano.comDescricao, plano.fora).pngSemTravar({ filtro: 'sub' }));
    // Entre uma folha e outra, a vez das outras requisições.
    await new Promise<void>((r) => setImmediate(r));
  }
  return { pngs, comDescricao: plano.comDescricao, itens: plano.itens, fora: plano.fora };
}

function desenharFolha(f: FolhaDoCardapio, paginas: Bloco[][][], p: number, comDesc: boolean, fora: number): Tela<T> {
  const n = paginas.length;
  const larguraUtil = L.largura - 2 * L.margem;
  const larguraCol = (larguraUtil - (L.colunas - 1) * L.vao) / L.colunas;
  const cols = paginas[p];
  const t = new Tela<T>(L.largura, L.altura, '#FFFFFF', ATLAS);
  const cabeca = p === 0 ? L.cabeca1 : L.cabeca;
  // O cabeçalho: a faixa da cor da loja; na 1ª folha o nome no meio e a linha de baixo; nas outras, o nome e "2 de 3".
  t.retangulo(0, 0, L.largura, 12, f.cor);
  if (p === 0) {
    t.texto(t.caber(f.loja, 'loja', larguraUtil), L.largura / 2, 40, { tamanho: 'loja', cor: TINTA, alinhar: 'centro' });
    const linha2 = [f.sub, 'Cardápio'].filter(Boolean).join(' · ');
    t.texto(t.caber(linha2, 'sub', larguraUtil), L.largura / 2, 112, { tamanho: 'sub', cor: CINZA, alinhar: 'centro' });
    t.retangulo(L.margem, cabeca - 26, larguraUtil, 2, LINHA);
  } else {
    const pag = `${p + 1} de ${n}`;
    const wPag = t.medir(pag, 'sub');
    t.texto(t.caber(`${f.loja} · cardápio`, 'cat', larguraUtil - wPag - 24), L.margem, 40, { tamanho: 'cat', cor: TINTA });
    t.texto(pag, L.largura - L.margem, 46, { tamanho: 'sub', cor: CINZA, alinhar: 'dir' });
    t.retangulo(L.margem, cabeca - 22, larguraUtil, 2, LINHA);
  }
  // As colunas.
  cols.forEach((col, ci) => {
    const x = L.margem + ci * (larguraCol + L.vao);
    let y = cabeca;
    for (const b of col) {
      if (b.titulo) {
        if (b.titulo === 'categoria') y += L.catAntes;
        t.retangulo(x, y + 4, 8, t.alturaDaLinha('cat') - 8, f.cor);
        // A categoria de nome comprido desce um tamanho antes de ser cortada.
        const tc: T = t.medir(b.cat, 'cat') <= larguraCol - 22 ? 'cat' : 'preco';
        const w = t.texto(t.caber(b.cat, tc, larguraCol - 22), x + 22, y + (t.baseDaLinha('cat') - t.baseDaLinha(tc)), { tamanho: tc, cor: f.cor });
        // No alto da coluna que continua a categoria, o "(continuação)" menor e cinza, se couber ao lado.
        if (b.titulo === 'continuacao' && w + 22 + 12 + t.medir('(continuação)', 'peq') <= larguraCol)
          t.texto('(continuação)', x + 22 + w + 12, y + (t.baseDaLinha('cat') - t.baseDaLinha('peq')), { tamanho: 'peq', cor: CINZA });
        y += L.cat;
      }
      const it = b.it;
      const wPreco = t.medir(it.preco, 'preco');
      t.texto(it.preco, x + larguraCol, y, { tamanho: 'preco', cor: TINTA, alinhar: 'dir' });
      let fimDoNome = x + larguraCol - wPreco - 18;
      if (it.de) {
        // O preço de antes, menor e riscado, à esquerda do de agora.
        const wDe = t.medir(it.de, 'peq');
        const xDe = x + larguraCol - wPreco - 12;
        const yDe = y + (t.baseDaLinha('preco') - t.baseDaLinha('peq'));
        t.texto(it.de, xDe, yDe, { tamanho: 'peq', cor: CINZA, alinhar: 'dir' });
        t.retangulo(xDe - wDe, yDe + Math.round(t.baseDaLinha('peq') * 0.62), wDe, 2, CINZA);
        fimDoNome = xDe - wDe - 18;
      }
      // O asterisco vem depois do corte: o nome comprido perde letras, nunca a marca.
      const marca = it.cru ? ' *' : '';
      t.texto(`${t.caber(it.nome, 'item', Math.max(40, fimDoNome - x - (marca ? t.medir(marca, 'item') : 0)))}${marca}`, x, y, { tamanho: 'item', cor: TINTA });
      if (comDesc && it.desc) t.texto(t.caber(it.desc, 'desc', larguraCol), x, y + 33, { tamanho: 'desc', cor: CINZA });
      y += b.hi;
      t.retangulo(x, y - 9, larguraCol, 1, LINHA);
    }
  });
  // O que ficou de fora (só no cardápio enorme), no pé da última folha.
  if (fora > 0 && p === n - 1) {
    const aviso = `E mais ${fora} ${fora === 1 ? 'item' : 'itens'}: veja tudo em ${f.link}`;
    t.texto(t.caber(aviso, 'item', larguraUtil), L.largura / 2, L.altura - L.rodape - L.item - 4, { tamanho: 'item', cor: f.cor, alinhar: 'centro' });
  }
  // O rodapé.
  t.retangulo(0, L.altura - L.rodape, L.largura, L.rodape, FUNDO_DO_RODAPE);
  const rod = `${n > 1 ? `Página ${p + 1} de ${n} · ` : ''}Peça por aqui, no WhatsApp${f.link ? ` · com fotos: ${f.link}` : ''}`;
  t.texto(t.caber(rod, 'peq', larguraUtil), L.largura / 2, L.altura - L.rodape / 2 - t.alturaDaLinha('peq') / 2, { tamanho: 'peq', cor: CINZA, alinhar: 'centro' });
  return t;
}
