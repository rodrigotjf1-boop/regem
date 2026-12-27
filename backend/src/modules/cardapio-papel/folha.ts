import { BadRequestException } from '@nestjs/common';
import { ASTERISCO, nomeNoCardapio, textoCompletoDoAviso, type AvisosDoPrato } from '../../common/avisos-do-prato';
import { exigirBooleano } from '../../common/exigir';
import { minimoDasEscolhas } from '../../common/minimo-das-escolhas';
import { precoBaseDoCanal } from '../../common/preco-do-canal';
import { opcaoForaDeVenda } from '../cardapio/opcao-fora-de-venda';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CARDÁPIO DE PAPEL (protótipo `mockups/regem-cardapio-de-papel.html`, PA-1 a PA-12; mig 616, só nuvem). No estado do Rio, em
// Goiás, no Ceará e em Santa Catarina, e em cidades como Campinas e Belo Horizonte, a lei pede o cardápio impresso na loja, com
// o nome e o preço de cada prato: o QR code vale só como um extra. Puro: sem banco e sem rede.
//
// PA-1: o preço é o do BALCÃO (`precoBaseDoCanal('balcao')`), sem a promoção — ela só vale no cardápio digital (P-5).
// PA-2: entra o produto ativo que a loja vende no balcão, em cada categoria ligada em que ele aparece (a principal e o "Também
//       aparece em", mig 610). O esgotado por estoque continua (papel não muda por dia); o pausado à mão fica de fora, com aviso.
// PA-5: os avisos do prato com o MESMO texto do cardápio digital (`common/avisos-do-prato.ts`): o que contém, ou "não informado"
//       (SA-8 do `mockups/regem-seguranca-dos-alimentos.html`). A folha nunca escreve "não contém". O prato cru ou mal passado leva
//       o asterisco no nome e a frase da regra no pé, também na folha sem os alérgenos (SA-9); a lista da porta não leva nenhum dos dois.
// PA-7: cada folha guarda os preços que escreveu, para dizer depois o que mudou.
// PA-11: os adicionais pagos numa linha só da categoria quando são os mesmos em todos os produtos dela.

export const TIPOS_DA_FOLHA = ['mesa', 'porta', 'braile'] as const;
export type TipoDaFolha = (typeof TIPOS_DA_FOLHA)[number];
export const LETRAS_DA_FOLHA = ['normal', 'grande'] as const;
export type LetraDaFolha = (typeof LETRAS_DA_FOLHA)[number];

/** A seção dos produtos que não aparecem em nenhuma categoria ligada. */
export const OUTROS = 'outros';
const MAX_CATEGORIAS = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type OpcoesDaFolha = {
  tipo: TipoDaFolha;
  letra: LetraDaFolha;
  descricao: boolean;
  adicionais: boolean;
  alergenos: boolean;
  taxaServico: boolean;
  /** Pôr também os produtos e adicionais pausados à mão agora. */
  pausados: boolean;
  /** As categorias marcadas; `null` = todas (a categoria nova entra sozinha na conferência). */
  categorias: string[] | null;
};

const CAMPOS = ['tipo', 'letra', 'descricao', 'adicionais', 'alergenos', 'taxaServico', 'pausados', 'categorias'];

/** As opções que a tela manda: só os campos conhecidos, cada um com o valor exato (V158). */
export function lerOpcoesDaFolha(corpo: unknown): OpcoesDaFolha {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) throw new BadRequestException('Diga qual folha quer imprimir.');
  const c = corpo as Record<string, unknown>;
  const demais = Object.keys(c).filter((k) => !CAMPOS.includes(k));
  if (demais.length) throw new BadRequestException(`O cardápio de papel não conhece o campo "${demais[0].slice(0, 40)}".`);
  if (!TIPOS_DA_FOLHA.includes(c.tipo as TipoDaFolha)) {
    throw new BadRequestException('Escolha a folha: o cardápio da mesa, a lista de preços da porta ou o texto para a gráfica de braile.');
  }
  if (!LETRAS_DA_FOLHA.includes(c.letra as LetraDaFolha)) throw new BadRequestException('Escolha o tamanho da letra: normal ou grande.');
  let categorias: string[] | null = null;
  if (c.categorias !== null && c.categorias !== undefined) {
    if (!Array.isArray(c.categorias) || c.categorias.length > MAX_CATEGORIAS || c.categorias.some((x) => typeof x !== 'string' || (x !== OUTROS && !UUID.test(x)))) {
      throw new BadRequestException('Categoria inválida.');
    }
    if (!c.categorias.length) throw new BadRequestException('Marque ao menos uma categoria.');
    categorias = [...new Set((c.categorias as string[]).map((x) => x.toLowerCase()))].sort();
  }
  const tipo = c.tipo as TipoDaFolha;
  // A lista da porta é só o nome e o preço; o texto da gráfica não tem tamanho de letra. O que não vale na folha fica gravado
  // desligado, para a conferência não cobrar um preço que ela não escreveu.
  const daPorta = tipo === 'porta';
  return {
    tipo,
    letra: tipo === 'braile' ? 'normal' : (c.letra as LetraDaFolha),
    descricao: exigirBooleano(c.descricao, 'descricao') && !daPorta,
    adicionais: exigirBooleano(c.adicionais, 'adicionais') && !daPorta,
    alergenos: exigirBooleano(c.alergenos, 'alergenos') && !daPorta,
    taxaServico: exigirBooleano(c.taxaServico, 'taxaServico') && !daPorta,
    pausados: exigirBooleano(c.pausados, 'pausados'),
    categorias,
  };
}

/** A mesma folha de antes: o tipo e as categorias. A folha nova de mesma chave toma o lugar da anterior na conferência. */
export const chaveDaFolha = (o: Pick<OpcoesDaFolha, 'tipo' | 'categorias'>) => `${o.tipo}|${o.categorias ? o.categorias.join(',') : 'todas'}`;

// ───────────────────────────── o cadastro ─────────────────────────────

export type OpcaoLida = { nome: string; centavos: number; pausada: boolean };
export type GrupoLido = { nome: string; opcoes: OpcaoLida[] };
export type VariacaoLida = { id: string; nome: string; centavos: number };
export type ProdutoLido = {
  id: string;
  nome: string;
  descricao: string | null;
  /** O preço no balcão; 0 = sem preço (fica de fora da folha). Com variação, vale o preço de cada uma. */
  centavos: number;
  /** O preço vem das escolhas obrigatórias (o produto custa zero): sai "a partir de". */
  aPartirDe: boolean;
  /** Pausado à mão no Regem (os dois canais desligados com o produto ativo — `produto-canais.ts`). */
  pausado: boolean;
  /** As categorias ligadas em que aparece; vazio = "Outros". */
  categorias: string[];
  variacoes: VariacaoLida[];
  grupos: GrupoLido[];
};
export type CategoriaLida = { id: string; nome: string; horario: string | null };
export type CadastroLido = { categorias: CategoriaLida[]; produtos: ProdutoLido[] };
export const CATEGORIA_OUTROS: CategoriaLida = { id: OUTROS, nome: 'Outros', horario: null };

/** As linhas do banco (as quatro consultas do serviço). */
export type LinhasDoCadastro = {
  categorias: Array<{ id: string; nome: string; disponibilidade: unknown }>;
  produtos: Array<{
    id: string;
    nome: string;
    descricao: string | null;
    preco_venda: unknown;
    disponivel_balcao: boolean;
    categoria_id: string | null;
    extras: string[] | null;
  }>;
  variacoes: Array<{ id: string; produto_id: string; nome: string; preco_venda: unknown }>;
  opcoes: Array<{
    produto_id: string;
    grupo_id: string;
    grupo: string;
    min: unknown;
    obrigatorio: boolean;
    nome: string;
    preco_delta: unknown;
    codigo_pdv: string | null;
    origem_id: string | null;
    origem_ativo: boolean | null;
    origem_esgotado: boolean | null;
    origem_apagada: boolean | null;
    origem_pausas: unknown;
  }>;
};

/** O texto que se imprime: letras, números, pontuação e os símbolos de preço e medida. O emoji sai (a letra do papel não tem). */
const limpo = (v: unknown) =>
  String(v ?? '')
    .normalize('NFC')
    .replace(/[´`]/g, "'")
    .replace(/[\uFE00-\uFE0F\u20E3]|[^\p{L}\p{M}\p{N}\p{P}\p{Z}\p{Sc}\s+=<>|~°×]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
const emCentavos = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
};
const agrupar = <T>(linhas: T[], chave: (x: T) => string) => {
  const m = new Map<string, T[]>();
  for (const x of linhas) {
    const k = chave(x);
    const lista = m.get(k);
    if (lista) lista.push(x);
    else m.set(k, [x]);
  }
  return m;
};

/** O cadastro como a folha lê, a partir das linhas do banco (na ordem em que elas vêm). */
export function cadastroDasLinhas(l: LinhasDoCadastro): CadastroLido {
  const categorias = l.categorias.map((c) => ({ id: c.id, nome: limpo(c.nome) || 'Categoria', horario: horarioDaCategoria(c.disponibilidade) }));
  const ligadas = new Set(categorias.map((c) => c.id));
  const variacoesDe = agrupar(l.variacoes, (v) => v.produto_id);
  const opcoesDe = agrupar(l.opcoes, (o) => o.produto_id);
  const produtos = l.produtos.map((p): ProdutoLido => {
    const daVariacao = variacoesDe.get(p.id) ?? [];
    const variacoes = daVariacao
      .map((v) => ({ id: v.id, nome: limpo(v.nome) || 'Tamanho', centavos: emCentavos(precoBaseDoCanal('balcao', v.preco_venda, null)) }))
      .filter((v) => v.centavos > 0);
    // Desativada ou apagada na origem: nunca entra. Esgotada ou pausada à mão: como o produto pausado, com aviso.
    const linhas = (opcoesDe.get(p.id) ?? []).filter((o) => !(o.origem_id && (o.origem_ativo === false || o.origem_apagada === true)));
    const grupos = [...agrupar(linhas, (o) => o.grupo_id).values()];
    // Com variação o balcão cobra o preço DELA: o do produto não se anuncia, nem quando nenhuma tem preço.
    let centavos = daVariacao.length ? 0 : emCentavos(precoBaseDoCanal('balcao', p.preco_venda, null));
    let aPartirDe = false;
    if (!centavos && !daVariacao.length) {
      // O produto de preço zero que se monta pelas escolhas: a mesma conta do cardápio em imagem, só com o que o balcão cobra.
      const minimo = minimoDasEscolhas(
        grupos.map((g) => ({ min: g[0].min, obrigatorio: g[0].obrigatorio, opcoes: g.map((o) => ({ precoDelta: o.preco_delta, informativa: !limpo(o.codigo_pdv) })) })),
      );
      centavos = emCentavos(minimo);
      aPartirDe = centavos > 0;
    }
    return {
      id: p.id,
      nome: limpo(p.nome) || 'Item',
      descricao: limpo(p.descricao) || null,
      centavos,
      aPartirDe,
      pausado: p.disponivel_balcao === false,
      categorias: [...new Set([p.categoria_id, ...(p.extras ?? [])].filter((id): id is string => !!id && ligadas.has(id)))],
      variacoes,
      grupos: grupos
        .map((g) => ({
          nome: limpo(g[0].grupo) || 'Adicionais',
          // Só o que o balcão cobra: sem código PDV a opção é observação de preparo e não soma preço (mig 126).
          opcoes: g
            .filter((o) => limpo(o.codigo_pdv) && emCentavos(o.preco_delta) > 0)
            .map((o) => ({
              nome: limpo(o.nome),
              centavos: emCentavos(o.preco_delta),
              pausada: !!o.origem_id && opcaoForaDeVenda({ ativo: o.origem_ativo, esgotado: o.origem_esgotado, canaisPausados: o.origem_pausas }),
            })),
        }))
        .filter((g) => g.opcoes.length),
    };
  });
  return { categorias, produtos };
}

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
/** A semana começando na segunda, como se fala. */
const SEMANA = [1, 2, 3, 4, 5, 6, 0];
const HORA = /^\d{2}:\d{2}$/;

function nomeDosDias(dias: number[]): string {
  const posicoes = SEMANA.map((d, i) => (dias.includes(d) ? i : -1)).filter((i) => i >= 0);
  if (posicoes.length === 7) return 'todos os dias';
  const nomes = posicoes.map((i) => DIAS[SEMANA[i]]);
  const seguidos = posicoes.every((p, i) => i === 0 || p === posicoes[i - 1] + 1);
  if (seguidos && posicoes.length > 2) return `${nomes[0]} a ${nomes[nomes.length - 1]}`;
  return juntar(nomes);
}

/** O horário em que a categoria é servida ("segunda a sexta, das 11:00 às 15:00"); `null` = sempre. */
export function horarioDaCategoria(janelas: unknown): string | null {
  const validas = (Array.isArray(janelas) ? janelas : [])
    .map((j: any) => ({
      dias: (Array.isArray(j?.dias) ? j.dias : []).map(Number).filter((d: number) => Number.isInteger(d) && d >= 0 && d <= 6) as number[],
      inicio: String(j?.inicio ?? ''),
      fim: String(j?.fim ?? ''),
    }))
    .filter((j) => j.dias.length && HORA.test(j.inicio) && HORA.test(j.fim));
  if (!validas.length) return null;
  const partes = validas.map((j) => {
    const diaTodo = j.inicio === '00:00' && j.fim === '23:59';
    return { sempre: diaTodo && new Set(j.dias).size === 7, texto: diaTodo ? nomeDosDias(j.dias) : `${nomeDosDias(j.dias)}, das ${j.inicio} às ${j.fim}` };
  });
  return partes.some((p) => p.sempre) ? null : partes.map((p) => p.texto).join('; ');
}

function juntar(itens: string[]): string {
  return itens.length <= 1 ? itens.join('') : `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`;
}

// ───────────────────────────── a folha ─────────────────────────────

export type ItemDaFolha = {
  id: string;
  nome: string;
  descricao: string | null;
  /** `null` = o preço está nas variações. */
  centavos: number | null;
  aPartirDe: boolean;
  variacoes: Array<{ nome: string; centavos: number }>;
  grupos: Array<{ nome: string; opcoes: Array<{ nome: string; centavos: number }> }>;
  alergenos: string | null;
  /** O nome leva o asterisco: a folha escreve a frase dele no pé. */
  cru?: true;
};
export type SecaoDaFolha = { id: string; nome: string; horario: string | null; grupos: ItemDaFolha['grupos']; itens: ItemDaFolha[] };
/**
 * Um preço que a folha escreveu: `c` = a chave estável, `n` = o nome, `p` = o preço (ou os preços do adicional) em centavos,
 * `g` = o nome do produto, na variação.
 */
export type PrecoNaFolha = { c: string; n: string; p: number[]; g?: string };
export type Folha = { secoes: SecaoDaFolha[]; precos: PrecoNaFolha[]; produtos: number };

const temPreco = (p: ProdutoLido) => p.variacoes.length > 0 || p.centavos > 0;

/** A descrição comprida é da página do produto; no papel ela para na palavra, com reticências. */
const LETRAS_DA_DESCRICAO = 300;
function encurtar(t: string): string {
  if (t.length <= LETRAS_DA_DESCRICAO) return t;
  const corte = t.slice(0, LETRAS_DA_DESCRICAO);
  const palavra = corte.lastIndexOf(' ');
  return `${(palavra > LETRAS_DA_DESCRICAO / 2 ? corte.slice(0, palavra) : corte).replace(/[\s.,;:–-]+$/, '')}…`;
}

/** O que a folha escreve dos avisos de um produto (PA-5): o texto, o mesmo do cardápio digital, e se o nome leva o asterisco. */
export type AvisoNaFolha = { texto: string; cru: boolean };
export const avisoNaFolha = (a: AvisosDoPrato): AvisoNaFolha => ({ texto: textoCompletoDoAviso(a), cru: a.cru === true });

/** Monta a folha do cadastro com as opções escolhidas. `avisos`: o de cada produto (`avisoNaFolha`), na empresa que marcou algum. */
export function montarFolha(c: CadastroLido, o: OpcoesDaFolha, avisos: ReadonlyMap<string, AvisoNaFolha> = new Map()): Folha {
  const porCategoria = new Map<string, ProdutoLido[]>();
  for (const p of c.produtos) {
    if (!temPreco(p) || (p.pausado && !o.pausados)) continue;
    for (const id of p.categorias.length ? p.categorias : [OUTROS]) {
      const lista = porCategoria.get(id);
      if (lista) lista.push(p);
      else porCategoria.set(id, [p]);
    }
  }
  const marcadas = o.categorias ? new Set(o.categorias) : null;
  const secoes: SecaoDaFolha[] = [];
  const precos = new Map<string, PrecoNaFolha>();
  const escritos = new Set<string>();
  for (const cat of [...c.categorias, CATEGORIA_OUTROS]) {
    const produtos = porCategoria.get(cat.id);
    if (!produtos || (marcadas && !marcadas.has(cat.id))) continue;
    const itens = produtos.map((p): ItemDaFolha => {
      escritos.add(p.id);
      const grupos = o.adicionais
        ? p.grupos.map((g) => ({ nome: g.nome, opcoes: g.opcoes.filter((x) => o.pausados || !x.pausada).map((x) => ({ nome: x.nome, centavos: x.centavos })) })).filter((g) => g.opcoes.length)
        : [];
      for (const v of p.variacoes) precos.set(`v:${p.id}:${v.id}`, { c: `v:${p.id}:${v.id}`, n: `${p.nome} · ${v.nome}`, p: [v.centavos], g: p.nome });
      if (!p.variacoes.length) precos.set(`p:${p.id}`, { c: `p:${p.id}`, n: p.nome, p: [p.centavos] });
      for (const g of grupos) {
        for (const x of g.opcoes) {
          // O adicional pelo NOME: a opção do produto nasce de novo a cada edição do cadastro (o id muda) e a mesma aparece em
          // vários produtos. Os preços diferentes do mesmo nome ficam juntos, em ordem.
          const chave = `o:${x.nome.toLowerCase()}`;
          const ja = precos.get(chave);
          if (!ja) precos.set(chave, { c: chave, n: x.nome, p: [x.centavos] });
          else if (!ja.p.includes(x.centavos)) ja.p = [...ja.p, x.centavos].sort((a, b) => a - b);
        }
      }
      const aviso = avisos.get(p.id);
      return {
        id: p.id,
        nome: nomeNoCardapio(p.nome, aviso),
        descricao: o.descricao && p.descricao ? encurtar(p.descricao) : null,
        centavos: p.variacoes.length ? null : p.centavos,
        aPartirDe: !p.variacoes.length && p.aPartirDe,
        variacoes: p.variacoes.map((v) => ({ nome: v.nome, centavos: v.centavos })),
        grupos,
        alergenos: o.alergenos ? (aviso?.texto ?? null) : null,
        ...(aviso?.cru ? { cru: true as const } : {}),
      };
    });
    // PA-11: os mesmos adicionais em todos os produtos (dois ou mais) saem uma vez, embaixo do título da categoria.
    const assinatura = JSON.stringify(itens[0].grupos);
    const iguais = itens.length > 1 && itens[0].grupos.length > 0 && itens.every((i) => JSON.stringify(i.grupos) === assinatura);
    secoes.push({
      id: cat.id,
      nome: cat.nome,
      horario: cat.horario,
      grupos: iguais ? itens[0].grupos : [],
      itens: iguais ? itens.map((i) => ({ ...i, grupos: [] })) : itens,
    });
  }
  return { secoes, precos: [...precos.values()], produtos: escritos.size };
}

/** O que a tela precisa saber antes de imprimir: as categorias com produto e o que fica de fora, com o nome. */
export function avisosDoCadastro(c: CadastroLido): {
  categorias: Array<{ id: string; nome: string }>;
  pausados: string[];
  adicionaisPausados: string[];
  semPreco: string[];
} {
  const comProduto = new Set<string>();
  const pausados: string[] = [];
  const semPreco: string[] = [];
  const adicionais = new Map<string, string>();
  for (const p of c.produtos) {
    if (!temPreco(p)) {
      if (!p.pausado) semPreco.push(p.nome);
      continue;
    }
    if (p.pausado) pausados.push(p.nome);
    for (const id of p.categorias.length ? p.categorias : [OUTROS]) comProduto.add(id);
    // O mesmo adicional em vários produtos aparece uma vez.
    for (const g of p.grupos) for (const x of g.opcoes) if (x.pausada) adicionais.set(x.nome.toLowerCase(), x.nome);
  }
  return {
    categorias: [...c.categorias, CATEGORIA_OUTROS].filter((x) => comProduto.has(x.id)).map((x) => ({ id: x.id, nome: x.nome })),
    pausados,
    adicionaisPausados: [...adicionais.values()],
    semPreco,
  };
}

// ───────────────────────────── o que mudou ─────────────────────────────

export type MudancasDaFolha = {
  precos: Array<{ nome: string; de: number[]; para: number[] }>;
  sairam: string[];
  entraram: string[];
};

/** O produto de uma chave de preço ("p:<produto>", "v:<produto>:<variação>"); o adicional não é produto. */
const produtoDaChave = (c: string) => (c.startsWith('o:') ? null : c.split(':')[1]);

/** Na faixa, o adicional não pode passar por produto. */
const nomeNaFaixa = (x: PrecoNaFolha) => (x.c.startsWith('o:') ? `${x.n} (adicional)` : x.n);

/** O que mudou entre os preços que a folha escreveu e os de agora. */
export function oQueMudou(antes: PrecoNaFolha[], agora: PrecoNaFolha[]): MudancasDaFolha {
  const deAntes = new Map(antes.map((x) => [x.c, x]));
  const deAgora = new Map(agora.map((x) => [x.c, x]));
  const precos: MudancasDaFolha['precos'] = [];
  for (const [c, x] of deAgora) {
    const a = deAntes.get(c);
    if (a && JSON.stringify(a.p) !== JSON.stringify(x.p)) precos.push({ nome: nomeNaFaixa(x), de: a.p, para: x.p });
  }
  // O produto que entrou (ou saiu) inteiro conta uma vez, pelo nome dele; a variação nova de um produto que já estava, pelo
  // nome completo.
  const so = (de: Map<string, PrecoNaFolha>, contra: Map<string, PrecoNaFolha>) => {
    const doOutro = new Set([...contra.keys()].map(produtoDaChave).filter(Boolean));
    const nomes = new Set<string>();
    for (const [c, x] of de) {
      if (contra.has(c)) continue;
      const produto = produtoDaChave(c);
      nomes.add(x.g && produto && !doOutro.has(produto) ? x.g : nomeNaFaixa(x));
    }
    return [...nomes];
  };
  return { precos, sairam: so(deAntes, deAgora), entraram: so(deAgora, deAntes) };
}

/**
 * O que mudou desde a folha que saiu (PA-7). O produto pausado à mão agora continua contando como presente: a pausa é do dia, o
 * papel não — só não vale como produto novo.
 */
export function mudancasDaFolha(antes: PrecoNaFolha[], cadastro: CadastroLido, opcoes: OpcoesDaFolha): MudancasDaFolha {
  const comPausados = oQueMudou(antes, montarFolha(cadastro, { ...opcoes, pausados: true }).precos);
  return opcoes.pausados ? comPausados : { ...comPausados, entraram: oQueMudou(antes, montarFolha(cadastro, opcoes).precos).entraram };
}

/** A lista de preços gravada no banco, conferida na leitura (o que não tem a forma sai). */
export function precosGravados(v: unknown): PrecoNaFolha[] {
  return (Array.isArray(v) ? v : []).filter(
    (x: any): x is PrecoNaFolha => typeof x?.c === 'string' && typeof x?.n === 'string' && Array.isArray(x?.p) && x.p.length > 0 && x.p.every((n: unknown) => Number.isInteger(n)),
  );
}

// ───────────────────────────── os textos ─────────────────────────────

/** "R$ 1.234,50" com espaço comum. */
export const reais = (centavos: number) => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s/g, ' ');

export const TAXA_OPCIONAL = 'A taxa de serviço de 10% é opcional.';

const itensDe = (f: Folha) => f.secoes.flatMap((s) => s.itens);

/**
 * A frase do pé da folha com os avisos: onde ainda há dúvida, a pergunta; os adicionais mudam a conta; e a cautela da loja. Sem nenhuma
 * linha de aviso escrita, ela não teria a que se referir.
 */
export function peDosAlergenos(f: Folha, cautela: string): string | null {
  const escritos = itensDe(f).filter((i) => i.alergenos);
  if (!escritos.length) return null;
  const emDuvida = escritos.some((i) => /não informado|a conferir/i.test(i.alergenos ?? ''));
  const comAdicionais = f.secoes.some((s) => s.grupos.length) || itensDe(f).some((i) => i.grupos.length);
  return [emDuvida ? 'Onde está "não informado" ou "a conferir", pergunte à equipe.' : '', comAdicionais ? 'Os adicionais podem mudar os alérgenos.' : '', cautela].filter(Boolean).join(' ');
}

/** A frase da regra, no pé da folha em que algum nome leva o asterisco (SA-9). */
export const peDoAsterisco = (f: Folha): string | null => (itensDe(f).some((i) => i.cru) ? `* ${ASTERISCO}` : null);

/** O texto corrido para a gráfica de braile (PA-3): sem tabela nem desenho, uma linha por produto. */
export function textoParaBraile(f: Folha, cab: { loja: string; data: string; cautela: string | null; asterisco?: string | null; taxaServico: boolean }): string {
  const frase = (t: string) => (/[.!?]$/.test(t) ? t : `${t}.`);
  const grupos = (gs: ItemDaFolha['grupos']) => gs.map((g) => `${g.nome}: ${g.opcoes.map((x) => `${x.nome}, mais ${reais(x.centavos)}`).join('; ')}.`);
  const linhas: string[] = [cab.loja.toUpperCase(), `Cardápio com os preços de ${cab.data}`];
  for (const s of f.secoes) {
    linhas.push('', s.nome.toUpperCase());
    if (s.horario) linhas.push(`Horário: ${s.horario}.`);
    linhas.push(...grupos(s.grupos));
    for (const i of s.itens) {
      const preco = i.centavos === null ? i.variacoes.map((v) => `${v.nome}: ${reais(v.centavos)}.`).join(' ') : `${i.aPartirDe ? 'A partir de ' : ''}${reais(i.centavos)}.`;
      linhas.push([frase(i.nome), preco, i.descricao ? frase(i.descricao) : '', ...grupos(i.grupos), i.alergenos ?? ''].filter(Boolean).join(' '));
    }
  }
  const pe = [cab.asterisco ?? '', cab.taxaServico ? TAXA_OPCIONAL : '', cab.cautela ?? ''].filter(Boolean);
  if (pe.length) linhas.push('', ...pe);
  return `\uFEFF${linhas.join('\r\n')}\r\n`;
}
