import { BadRequestException, ConflictException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { conferirEtapasDaLinha, regraDaEtapa, type EtapaDaLinha } from '../../common/adicionais';
import { hojeISO } from '../../common/data';
import { exigirLivreEmTodasAsLojas } from '../../common/fora-de-venda';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { categoriasExtrasDosProdutos, trocarCategoriasExtras } from './categorias-extras';

// "JUNTAR A CÓPIA AO ORIGINAL" (protótipo `mockups/regem-produto-varias-categorias.html`, aba "Juntar cópias", VC-8).
//
// Antes do "Também aparece em" (mig 610), a loja que queria o produto em outra categoria DUPLICAVA — e a cópia nascia sem código
// PDV: a venda se dividia em dois produtos e a cópia não ligava ao iFood nem à 99. Aqui o Regem acha essas cópias e junta cada
// uma ao original: a categoria da cópia (e as extras dela) passa a ser "Também aparece em" do original, o canal em que só a
// cópia vendia passa a valer no original, e a cópia é INATIVADA (C-5: `ativo = false` e "Ativo no balcão (PDV)" e "Ativo no
// cardápio digital" desmarcados) — sai do balcão, do garçom, do cardápio digital, do QR da mesa, do atendente e do totem, sem o
// cartão "Esgotado" que o menu mostra do produto só desmarcado. NUNCA apaga: as vendas da cópia continuam nos relatórios com
// o nome dela (nenhum relatório filtra `ativo`), e a auditoria guarda como cada um estava (o "de" — V57) para desfazer.
//
// Quem é cópia (uma regra só, a mesma na lista e no "Juntar" — V74):
//   • produto vivo e ativo, sem código PDV, ainda à venda (no balcão ou no cardápio digital), com categoria;
//   • o nome, sem acento, sem caixa e sem o "(cópia)" que o Duplicar põe, igual ao de UM produto vivo COM código (dois ou mais
//     com o mesmo nome: não se sabe qual é o original — fica de fora);
//   • a categoria principal diferente da do original (na mesma categoria não há o que juntar).
// A cópia que outro cadastro ainda aponta (combo, opção ligada a produto, "Peça também", prêmio do Clube, fidelidade, cashback
// por produto, banner do cardápio — V171) vem com a lista de onde é usada e NÃO junta: eles seguiriam na cópia inativa (a venda
// do combo baixaria o estoque pela cópia; a sugestão, o prêmio e o banner sumiriam calados). A ENCOMENDA RECORRENTE de um
// cliente é diferente (revisão 3): a loja não a vê nem a muda (só o cliente, em "Minha conta"), então recusar não teria saída —
// o "Juntar" a passa para o original na mesma transação (é o mesmo produto, pela premissa do "Juntar"), com a variação e as
// escolhas do original de MESMO nome (`trocaDaRecorrencia`); o diálogo diz quais, e a auditoria guarda como cada item estava.
// Só a recorrência que leva o que o original NÃO tem (a variação, a escolha, a etapa que não fecha) segura o "Juntar", com a saída
// escrita: ajustar o original — as etapas conferidas com a MESMA conta da rotina das 05:40 (`conferirEtapasDaLinha`, a repetição
// incluída). A que nem na cópia passa (a rotina já a recusa hoje) fica como está e não segura nada. Ficam de FORA, de propósito, os que guardam o id só como histórico ou análise (a venda, o pedido
// do canal, o carrinho do robô, o "você viu" do cliente, a etiqueta, a leitura da conferência com os apps), os que são da
// própria cópia (a pausa por estoque, o destino na cozinha — inativa, ela não vende) e os de texto livre (o Mister).

type Executor = { execute: (q: any) => Promise<any>; transaction?: any };

export type Canal = 'balcao' | 'cardapio';
const CANAIS: readonly Canal[] = ['balcao', 'cardapio'];

/** Onde a cópia ainda é usada por outro cadastro — com algum, o "Juntar" é recusado. */
export type TipoDeUso =
  | 'combo'
  | 'opcao_do_catalogo'
  | 'opcao_do_produto'
  | 'sugestao'
  | 'premio_do_clube'
  | 'fidelidade'
  | 'cashback'
  | 'encomenda_recorrente'
  | 'banner';
export interface UsoDaCopia {
  tipo: TipoDeUso;
  /** O id do cadastro que aponta (o combo, a opção, o produto que sugere, o prêmio, o plano, a recorrência). */
  id: string;
  nome: string;
  /** O produto dono da opção (só em `opcao_do_produto`). */
  de?: string | null;
  /** Só em `encomenda_recorrente`: o que a recorrência leva e o original não tem (a frase vem pronta — `trocaDaRecorrencia`). */
  falta?: string;
}

/** A encomenda recorrente de um cliente que o "Juntar" passa da cópia para o original. `nome` = os dias e a hora (LGPD). */
export interface RecorrenciaDoJuntar {
  id: string;
  nome: string;
}

/** O que o "Juntar" faz, calculado pelo servidor — o diálogo mostra isto e o pedido devolve o que viu (V39, V141). */
export interface EfeitoDoJuntar {
  /** As categorias da cópia (a principal e as extras) que o original ainda não tem: viram "Também aparece em" dele. */
  categoriasAcrescentadas: { id: string; nome: string }[];
  /** O canal em que a cópia vende e o original não: passa a valer no original (senão o produto sairia dele calado). */
  canaisLigadosNoOriginal: Canal[];
  /**
   * As encomendas recorrentes de clientes que levam a cópia e passam a levar o original (a mesma variação e as mesmas escolhas,
   * pelo nome — `trocaDaRecorrencia`). Só vem quando há alguma.
   */
  recorrenciasTrocadas?: RecorrenciaDoJuntar[];
}

/** O que o "Juntar ao original" devolve. `repetido` = o mesmo pedido de novo (a resposta do 1º se perdeu): nada foi refeito. */
export type ResultadoDoJuntar = {
  original: {
    id: string;
    nome: string;
    codigo: string | null;
    categoriaId: string | null;
    categoriasExtras: string[];
    disponivelBalcao: boolean;
    disponivelCardapio: boolean;
  };
  copia: { id: string; nome: string; ativo: false; disponivelBalcao: false; disponivelCardapio: false };
  categoriasAcrescentadas: string[];
  canaisLigadosNoOriginal: Canal[];
  /** As encomendas recorrentes que passaram a levar o original. */
  recorrenciasTrocadas: string[];
  repetido: boolean;
};

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** O nome para comparar a cópia com o original: sem acento, sem caixa, sem o "(cópia)" do Duplicar (quantos houver). */
export function nomeBase(nome: string): string {
  let n = String(nome ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  for (;;) {
    const sem = n.replace(/\s*\(\s*copia\s*\)\s*$/, '').trim();
    if (sem === n) return n;
    n = sem;
  }
}

export interface ProdutoDoCadastro {
  id: string;
  nome: string;
  codigo: string | null;
  categoriaId: string | null;
  categoriaNome: string | null;
  precoVenda: string | null;
  /** O preço no cardápio digital (mig 609; null = vale o do balcão): a tela mostra se ele muda na categoria da cópia (V74). */
  precoCardapio: string | null;
  fichaId: string | null;
  tipo: string | null;
  ativo: boolean;
  disponivelBalcao: boolean;
  disponivelCardapio: boolean;
}

export interface ParteDoPar extends ProdutoDoCadastro {
  categoriasExtras: string[];
}

export interface ParParaJuntar {
  copia: ParteDoPar;
  original: ParteDoPar;
  /** Onde a cópia ainda é usada (combo, opção, sugestão, prêmio, plano). Com algum, o "Juntar" é recusado (VC-8, V171). */
  usos: UsoDaCopia[];
  efeito: EfeitoDoJuntar;
}

const temCodigo = (p: Pick<ProdutoDoCadastro, 'codigo'>) => !!(p.codigo && p.codigo.trim());
const vendeNo = (p: Pick<ProdutoDoCadastro, 'disponivelBalcao' | 'disponivelCardapio'>, c: Canal) =>
  c === 'balcao' ? p.disponivelBalcao !== false : p.disponivelCardapio !== false;

/**
 * O efeito do "Juntar" sobre um par — a mesma conta na lista (o diálogo) e na gravação (V74). As categorias novas saem na
 * ordem da cópia (a principal, depois as extras), só as vivas (com nome) e que o original ainda não tem.
 */
export function efeitoDoJuntar(
  copia: ParteDoPar,
  original: ParteDoPar,
  nomeDaCategoria: (id: string) => string | null | undefined,
): EfeitoDoJuntar {
  const categoriasAcrescentadas: { id: string; nome: string }[] = [];
  for (const c of [copia.categoriaId, ...copia.categoriasExtras]) {
    if (!c || c === original.categoriaId || original.categoriasExtras.includes(c)) continue;
    if (categoriasAcrescentadas.some((x) => x.id === c)) continue;
    const nome = c === copia.categoriaId ? copia.categoriaNome : nomeDaCategoria(c);
    if (nome == null) continue; // categoria excluída: não entra
    categoriasAcrescentadas.push({ id: c, nome });
  }
  const canaisLigadosNoOriginal = CANAIS.filter((c) => vendeNo(copia, c) && !vendeNo(original, c));
  return { categoriasAcrescentadas, canaisLigadosNoOriginal };
}

/** A regra, sem banco: os pares cópia → original. Pura, para a lista, o "Juntar" e os testes. */
export function paresParaJuntar(
  produtos: ProdutoDoCadastro[],
  usosDe: Map<string, UsoDaCopia[]>,
  extrasDe: Map<string, string[]>,
  nomeDaCategoria: (id: string) => string | null | undefined = () => null,
): ParParaJuntar[] {
  const originais = new Map<string, ProdutoDoCadastro[]>();
  for (const p of produtos) {
    if (!temCodigo(p) || p.ativo === false) continue;
    const chave = nomeBase(p.nome);
    const lista = originais.get(chave);
    if (lista) lista.push(p);
    else originais.set(chave, [p]);
  }
  const pares: ParParaJuntar[] = [];
  for (const c of produtos) {
    if (temCodigo(c) || c.ativo === false || !c.categoriaId) continue;
    if (!c.disponivelBalcao && !c.disponivelCardapio) continue;
    const candidatos = originais.get(nomeBase(c.nome)) ?? [];
    if (candidatos.length !== 1) continue;
    const o = candidatos[0];
    if (o.categoriaId === c.categoriaId) continue;
    const copia = { ...c, categoriasExtras: extrasDe.get(c.id) ?? [] };
    const original = { ...o, categoriasExtras: extrasDe.get(o.id) ?? [] };
    pares.push({ copia, original, usos: usosDe.get(c.id) ?? [], efeito: efeitoDoJuntar(copia, original, nomeDaCategoria) });
  }
  return pares.sort((a, b) => a.copia.nome.localeCompare(b.copia.nome, 'pt-BR') || (a.copia.id < b.copia.id ? -1 : 1));
}

/** A frase de cada uso, para a recusa (a tela monta a dela com os mesmos campos). */
export function descreverUso(u: UsoDaCopia): string {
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
  }
}

const existeTabela = async (db: Executor, tabela: string) =>
  linhas(await db.execute(sql`select to_regclass(${tabela}) is not null as tem`))[0]?.tem === true;

/**
 * Todo cadastro vivo que aponta para um produto e continuaria apontando depois do "Juntar" (V171) — de TODOS os produtos da
 * empresa numa leitura por tipo, nunca uma por produto. Em sequência: dentro da transação do "Juntar" o `db` é a conexão dela
 * (V136). O que só existe na nuvem (o prêmio do Clube) é lido só onde a tabela existe.
 */
export async function usosDosProdutos(db: Executor, tenantId: string): Promise<Map<string, UsoDaCopia[]>> {
  const usos = new Map<string, UsoDaCopia[]>();
  const anotar = (produtoId: string, u: UsoDaCopia) => {
    const lista = usos.get(produtoId) ?? [];
    if (!lista.some((x) => x.tipo === u.tipo && x.id === u.id)) lista.push(u);
    usos.set(produtoId, lista);
  };
  const ler = async (consulta: any, tipo: TipoDeUso) => {
    for (const l of linhas(await db.execute(consulta))) anotar(l.produtoId, { tipo, id: l.id, nome: l.nome, ...(l.de != null ? { de: l.de } : {}) });
  };
  // O combo vivo de que o produto é parte.
  await ler(
    sql`select ci.componente_produto_id::text as "produtoId", cb.id::text as id, cb.nome
          from produto_combo_item ci
          join produto cb on cb.id = ci.combo_produto_id and cb.tenant_id = ci.tenant_id and cb.deleted_at is null
         where ci.tenant_id = ${tenantId} and ci.deleted_at is null
         order by cb.nome, cb.id`,
    'combo',
  );
  // A opção do catálogo (a etapa do combo) ligada ao produto: a venda baixa o estoque e a ficha pelo produto ligado.
  await ler(
    sql`select o.produto_ref_id::text as "produtoId", o.id::text as id, o.nome
          from opcao o
         where o.tenant_id = ${tenantId} and o.deleted_at is null and o.produto_ref_id is not null
         order by o.nome, o.id`,
    'opcao_do_catalogo',
  );
  // A opção de um complemento de outro produto ligada ao produto (a mesma baixa).
  await ler(
    sql`select co.produto_ref_id::text as "produtoId", co.id::text as id, co.nome, dono.nome as de
          from complemento_opcao co
          join complemento_grupo g on g.id = co.grupo_id and g.tenant_id = co.tenant_id and g.deleted_at is null
          join produto dono on dono.id = g.produto_id and dono.tenant_id = g.tenant_id and dono.deleted_at is null
         where co.tenant_id = ${tenantId} and co.deleted_at is null and co.produto_ref_id is not null
         order by dono.nome, co.nome, co.id`,
    'opcao_do_produto',
  );
  // O "Peça também" de outro produto vivo que sugere este (o próprio produto não conta).
  await ler(
    sql`select s.sugerido_id::text as "produtoId", dono.id::text as id, dono.nome
          from produto_sugestao s
          join produto dono on dono.id = s.produto_id and dono.tenant_id = s.tenant_id and dono.deleted_at is null
         where s.tenant_id = ${tenantId} and s.produto_id <> s.sugerido_id
         order by dono.nome, dono.id`,
    'sugestao',
  );
  // O plano de fidelidade em vigor que pontua pelo produto ou o dá de prêmio.
  await ler(
    sql`select x.produto as "produtoId", f.id::text as id, f.nome
          from fidelidade_plano f
          cross join lateral (
            select f.qualificador_id::text as produto where f.qualificador_tipo = 'produto' and f.qualificador_id is not null
            union
            select jsonb_array_elements_text(case when f.qualificador_tipo = 'produto' and jsonb_typeof(f.qualificador_ids) = 'array'
                                                  then f.qualificador_ids else '[]'::jsonb end)
            union
            select jsonb_array_elements_text(case when jsonb_typeof(f.recompensa_produtos) = 'array' then f.recompensa_produtos else '[]'::jsonb end)
          ) x
         where f.tenant_id = ${tenantId} and f.ativo and f.status <> 'encerrado'
         order by f.nome, f.id`,
    'fidelidade',
  );
  // O plano de cashback em vigor com valor próprio para o produto.
  await ler(
    sql`select v.produto_id::text as "produtoId", pl.id::text as id, 'Cashback' as nome
          from cashback_produto_valor v
          join cashback_plano pl on pl.id = v.plano_id and pl.tenant_id = v.tenant_id
         where v.tenant_id = ${tenantId} and pl.ativo and pl.status <> 'encerrado'
         order by pl.id`,
    'cashback',
  );
  // A encomenda recorrente de um cliente NÃO entra aqui: o "Juntar" a passa para o original (`recorrenciasDosPares`); só a que
  // leva o que o original não tem vira uso, lá.
  // O banner ativo do cardápio que abre o produto (`item:<id>`, o formato de `cardapio/banner-destino.ts`), em qualquer período
  // — o que já passou pode ser estendido: abriria a cópia inativa.
  await ler(
    sql`select substr(b.link, 6) as "produtoId", b.id::text as id,
               coalesce(nullif(btrim(b.texto_titulo), ''), nullif(btrim(b.titulo), ''), 'sem título') as nome
          from banner b
         where b.tenant_id = ${tenantId} and b.ativo and b.link like 'item:%'
         order by b.ordem, b.id`,
    'banner',
  );
  // O prêmio do Clube que é o produto (só na nuvem; no servidor da loja o "Juntar" é recusado antes — `JUNTAR_SO_NA_NUVEM`).
  if (await existeTabela(db, 'clube_premio'))
    await ler(
      sql`select cp.produto_id::text as "produtoId", cp.id::text as id, cp.nome
            from clube_premio cp
           where cp.tenant_id = ${tenantId} and cp.excluido_em is null and cp.produto_id is not null
           order by cp.nome, cp.id`,
      'premio_do_clube',
    );
  return usos;
}

// ───────────────────────── A encomenda recorrente que leva a cópia (revisão 3) ─────────────────────────

/**
 * O que a rotina das 05:40 confere no item (`resolverOpcoes` e a variação do produto), de um produto: só o vivo e ativo. Cada
 * etapa com a regra dela (`regraDaEtapa`, pelo complemento de origem — a repetição só na 'varias_com_repeticao').
 */
export interface EstruturaDoProduto {
  variacoes: { id: string; nome: string }[];
  opcoes: { id: string; grupoId: string; grupo: string; nome: string }[];
  grupos: (EtapaDaLinha & { obrigatorio: boolean })[];
}
/** Como o item da recorrência estava antes do "Juntar" (a auditoria guarda — V57). Nunca a observação do cliente (LGPD). */
export interface ItemDeAntes {
  indice: number;
  produtoId: string;
  variacaoId: string | null;
  complementos: string[];
}
export type TrocaDaRecorrencia =
  | { tipo: 'trocar'; itens: unknown[]; de: ItemDeAntes[] }
  | { tipo: 'falta'; falta: string }
  /** Leva uma variação ou escolha que nem a cópia tem mais: a rotina já a recusa hoje — o "Juntar" não a mexe nem a segura. */
  | { tipo: 'quebrada' };

const normal = (s: unknown) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** As escolhas de um item (os ids, com a repetição como o cliente mandou; o vazio a rotina ignora — `filter(Boolean)`). */
const escolhasDoItem = (item: Record<string, unknown>) =>
  Array.isArray(item.complementos) ? item.complementos.filter((c): c is string => typeof c === 'string' && c !== '') : [];

/** As etapas de um produto na conta da rotina (`conferirEtapasDaLinha`): a etapa de cada opção pelo id. */
const etapasNaConta = (p: EstruturaDoProduto, escolhas: string[]) => {
  const etapaDe = new Map(p.opcoes.map((o) => [o.id, o.grupoId]));
  return conferirEtapasDaLinha(p.grupos, escolhas, (id) => etapaDe.get(id));
};

/**
 * A recorrência passada da cópia para o original (pura), em duas passadas:
 *   1. cada item da cópia conferido NA CÓPIA, como a rotina das 05:40 confere hoje (a variação e as escolhas da cópia, e as
 *      etapas dela pela conta do cardápio — `conferirEtapasDaLinha`, a repetição incluída). Algum não passa = a rotina já recusa
 *      a recorrência inteira hoje (o pedido é um só): `quebrada` — o "Juntar" não a mexe nem a segura;
 *   2. cada item ganha o id do original, a variação do original de MESMO nome e, em cada escolha, a opção do original de mesma
 *      etapa e mesmo nome — o Duplicar copia as variações e os complementos com ids novos, e a rotina recusa a variação ou a
 *      opção de outro produto. A escolha repetida fica repetida só as vezes que a cópia conta (a que a etapa da cópia não repete
 *      vai uma vez, como o cliente recebe hoje). Depois, as etapas do ORIGINAL pela MESMA conta, com a regra de cada etapa dele:
 *      a escolha que o original conta menos vezes (a etapa dele não repete), o mínimo e o máximo.
 * O que não casa vira `falta`, com a frase; o item de outro produto fica como está.
 */
export function trocaDaRecorrencia(
  itens: unknown,
  copiaId: string,
  originalId: string,
  copia: EstruturaDoProduto,
  original: EstruturaDoProduto,
): TrocaDaRecorrencia {
  const lista = Array.isArray(itens) ? itens : [];
  const daCopia = (it: unknown): it is Record<string, unknown> =>
    !!it && typeof it === 'object' && (it as Record<string, unknown>).produtoId === copiaId;
  // 1) Na cópia, todos os itens antes de qualquer `falta`: a que a rotina já recusa não segura o "Juntar".
  const vezesNaCopia = new Map<number, Map<string, number>>();
  for (const [indice, item] of lista.entries()) {
    if (!daCopia(item)) continue;
    const variacaoId = typeof item.variacaoId === 'string' && item.variacaoId ? item.variacaoId : null;
    if (variacaoId && !copia.variacoes.some((v) => v.id === variacaoId)) return { tipo: 'quebrada' };
    const escolhas = escolhasDoItem(item);
    if (escolhas.some((c) => !copia.opcoes.some((o) => o.id === c))) return { tipo: 'quebrada' };
    const naCopia = etapasNaConta(copia, escolhas);
    if (naCopia.naoFecha) return { tipo: 'quebrada' };
    vezesNaCopia.set(indice, naCopia.vezes);
  }
  // 2) No original.
  const novos: unknown[] = [];
  const de: ItemDeAntes[] = [];
  for (const [indice, item] of lista.entries()) {
    if (!daCopia(item)) {
      novos.push(item);
      continue;
    }
    const novo: Record<string, unknown> = { ...item, produtoId: originalId };
    const variacaoId = typeof item.variacaoId === 'string' && item.variacaoId ? item.variacaoId : null;
    if (variacaoId) {
      const vCopia = copia.variacoes.find((v) => v.id === variacaoId)!;
      const doOriginal = original.variacoes.filter((v) => normal(v.nome) === normal(vCopia.nome));
      if (doOriginal.length !== 1) return { tipo: 'falta', falta: `escolheu a variação "${vCopia.nome}", que o original não tem` };
      novo.variacaoId = doOriginal[0].id;
    }
    const escolhas = escolhasDoItem(item);
    const vezes = vezesNaCopia.get(indice)!;
    const postas = new Map<string, number>();
    const trocadas: string[] = [];
    const nomeDe = new Map<string, { nome: string; grupo: string; vezes: number }>();
    for (const c of escolhas) {
      // A repetição que a etapa da cópia não conta não passa ao original (o cliente recebe uma hoje).
      if ((postas.get(c) ?? 0) >= (vezes.get(c) ?? 0)) continue;
      postas.set(c, (postas.get(c) ?? 0) + 1);
      const oCopia = copia.opcoes.find((o) => o.id === c)!;
      const doOriginal = original.opcoes.filter((o) => normal(o.grupo) === normal(oCopia.grupo) && normal(o.nome) === normal(oCopia.nome));
      if (doOriginal.length !== 1) return { tipo: 'falta', falta: `escolheu "${oCopia.nome}" em "${oCopia.grupo}", que o original não tem` };
      trocadas.push(doOriginal[0].id);
      nomeDe.set(doOriginal[0].id, { nome: oCopia.nome, grupo: oCopia.grupo, vezes: vezes.get(c) ?? 1 });
    }
    const noOriginal = etapasNaConta(original, trocadas);
    for (const [id, n] of noOriginal.vezes) {
      const o = nomeDe.get(id)!;
      if (n < o.vezes) return { tipo: 'falta', falta: `escolheu ${o.vezes}x "${o.nome}" em "${o.grupo}", e o original não repete a escolha` };
    }
    const nf = noOriginal.naoFecha;
    if (nf?.tipo === 'minimo') {
      return {
        tipo: 'falta',
        falta: `não tem ${nf.min === 1 ? 'a escolha' : `as ${nf.min} escolhas`} em "${nf.etapa.nome}", que o original pede`,
      };
    }
    if (nf?.tipo === 'maximo') return { tipo: 'falta', falta: `passa do máximo de ${nf.max} em "${nf.etapa.nome}" do original` };
    if (Array.isArray(item.complementos)) novo.complementos = trocadas;
    novos.push(novo);
    de.push({ indice, produtoId: copiaId, variacaoId, complementos: escolhas });
  }
  return { tipo: 'trocar', itens: novos, de };
}

const ITENS_DA_RECORRENCIA = sql`case when jsonb_typeof(r.itens) = 'array' then r.itens else '[]'::jsonb end`;

/**
 * As recorrências VIVAS (ativa ou pausada — o cliente retoma —, sem fim ou com o fim de hoje em diante) que levam uma das
 * cópias. O `nome` leva os dias e a hora (nada do cliente — LGPD, o mínimo). `travar`: na transação do "Juntar", as linhas
 * ficam presas até o fim (o cliente pausando no meio espera — V114).
 */
export async function recorrenciasDasCopias(db: Executor, tenantId: string, copias: string[], travar = false) {
  if (!copias.length) return [] as { id: string; itens: unknown; nome: string }[];
  const r = await db.execute(sql`
    select r.id::text as id, r.itens,
           coalesce(nullif(concat_ws(' ',
             (select string_agg((array['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'])[d::int + 1], ', ' order by d::int)
                from jsonb_array_elements_text(case when jsonb_typeof(r.dias) = 'array' then r.dias else '[]'::jsonb end) d
               where d ~ '^[0-6]$'),
             case when coalesce(r.hora, '') <> '' then 'às ' || r.hora end), ''), 'sem dia marcado') as nome
      from encomenda_recorrencia r
     where r.tenant_id = ${tenantId} and r.status in ('ativa', 'pausada')
       and (r.fim is null or r.fim >= ${hojeISO()}::date)
       and exists (
         select 1 from jsonb_array_elements(${ITENS_DA_RECORRENCIA}) e
          where jsonb_typeof(e) = 'object' and e ->> 'produtoId' = any(${`{${copias.join(',')}}`}::text[]))
     order by r.id
     ${travar ? sql`for update of r` : sql``}
  `);
  return linhas(r) as { id: string; itens: unknown; nome: string }[];
}

/** As variações, as etapas e as opções vivas de cada produto (uma leitura por tipo, nunca uma por produto). */
async function estruturasDosProdutos(db: Executor, tenantId: string, ids: string[]): Promise<Map<string, EstruturaDoProduto>> {
  const out = new Map<string, EstruturaDoProduto>(ids.map((id) => [id, { variacoes: [], opcoes: [], grupos: [] }]));
  if (!ids.length) return out;
  const lista = `{${ids.join(',')}}`;
  for (const v of linhas(
    await db.execute(sql`
      select id::text as id, produto_id::text as "produtoId", nome from produto_variacao
       where tenant_id = ${tenantId} and produto_id = any(${lista}::uuid[]) and deleted_at is null and coalesce(ativo, true)
       order by id`),
  ))
    out.get(v.produtoId)?.variacoes.push({ id: v.id, nome: v.nome });
  // A regra de cada etapa como o cardápio a lê (`etapasDosProdutos` do cardápio): a do complemento de origem, senão pelo máximo.
  for (const g of linhas(
    await db.execute(sql`
      select g.id::text as id, g.produto_id::text as "produtoId", g.nome, g.min, g.max, coalesce(g.obrigatorio, false) as obrigatorio,
             c.regra as "regraDaOrigem"
        from complemento_grupo g
        left join complemento c on c.id = g.origem_complemento_id and c.tenant_id = g.tenant_id
       where g.tenant_id = ${tenantId} and g.produto_id = any(${lista}::uuid[]) and g.deleted_at is null
       order by g.id`),
  )) {
    const max = g.max == null ? null : Number(g.max);
    out.get(g.produtoId)?.grupos.push({
      id: g.id,
      nome: g.nome,
      min: g.min == null ? null : Number(g.min),
      max,
      obrigatorio: g.obrigatorio === true,
      regra: regraDaEtapa(g.regraDaOrigem, max),
    });
  }
  for (const o of linhas(
    await db.execute(sql`
      select o.id::text as id, o.grupo_id::text as "grupoId", g.produto_id::text as "produtoId", g.nome as grupo, o.nome
        from complemento_opcao o
        join complemento_grupo g on g.id = o.grupo_id and g.tenant_id = o.tenant_id and g.deleted_at is null
       where o.tenant_id = ${tenantId} and o.deleted_at is null and g.produto_id = any(${lista}::uuid[])
       order by o.id`),
  ))
    out.get(o.produtoId)?.opcoes.push({ id: o.id, grupoId: o.grupoId, grupo: o.grupo, nome: o.nome });
  return out;
}

/** A troca que o "Juntar" de uma cópia grava: a recorrência com os itens novos e como cada item estava. */
export interface RecorrenciaATrocar {
  id: string;
  nome: string;
  itens: unknown[];
  de: ItemDeAntes[];
  /** Os itens como foram lidos: a gravação só troca se ainda forem estes (o cliente mudou no meio = 409). */
  antes: unknown;
}

/**
 * As recorrências de cada par: a que dá para passar ao original entra no efeito (`recorrenciasTrocadas` — o diálogo mostra) e
 * na troca que a transação grava; a que leva o que o original não tem vira uso (`encomenda_recorrente`, com a `falta`) e segura
 * o "Juntar". A mesma conta na lista e na gravação (V74).
 */
async function recorrenciasDosPares(db: Executor, tenantId: string, pares: ParParaJuntar[]): Promise<Map<string, RecorrenciaATrocar[]>> {
  const trocas = new Map<string, RecorrenciaATrocar[]>();
  const recs = await recorrenciasDasCopias(db, tenantId, pares.map((p) => p.copia.id));
  if (!recs.length) return trocas;
  const comRecorrencia = pares.filter((p) =>
    recs.some((r) => Array.isArray(r.itens) && r.itens.some((i: any) => i && typeof i === 'object' && i.produtoId === p.copia.id)),
  );
  const estruturas = await estruturasDosProdutos(db, tenantId, [...new Set(comRecorrencia.flatMap((p) => [p.copia.id, p.original.id]))]);
  const vazia: EstruturaDoProduto = { variacoes: [], opcoes: [], grupos: [] };
  for (const par of comRecorrencia) {
    const daCopia = estruturas.get(par.copia.id) ?? vazia;
    const doOriginal = estruturas.get(par.original.id) ?? vazia;
    for (const r of recs) {
      const t = trocaDaRecorrencia(r.itens, par.copia.id, par.original.id, daCopia, doOriginal);
      if (t.tipo === 'quebrada' || (t.tipo === 'trocar' && !t.de.length)) continue;
      if (t.tipo === 'falta') {
        par.usos.push({ tipo: 'encomenda_recorrente', id: r.id, nome: r.nome, falta: t.falta });
        continue;
      }
      (par.efeito.recorrenciasTrocadas ??= []).push({ id: r.id, nome: r.nome });
      const lista = trocas.get(par.copia.id) ?? [];
      lista.push({ id: r.id, nome: r.nome, itens: t.itens, de: t.de, antes: r.itens });
      trocas.set(par.copia.id, lista);
    }
  }
  return trocas;
}

/**
 * Os pares da empresa, lidos do banco (uma consulta por tipo, nunca uma por produto). Em sequência: dentro da transação do
 * "Juntar" o `db` é a conexão dela (V136).
 */
export async function lerParesParaJuntar(db: Executor, tenantId: string): Promise<ParParaJuntar[]> {
  return (await lerParesETrocas(db, tenantId)).pares;
}

async function lerParesETrocas(db: Executor, tenantId: string): Promise<{ pares: ParParaJuntar[]; trocas: Map<string, RecorrenciaATrocar[]> }> {
  const rp = await db.execute(sql`
      select p.id::text as id, p.nome, p.codigo, p.categoria_id::text as "categoriaId", c.nome as "categoriaNome",
             p.preco_venda::text as "precoVenda", p.preco_cardapio::text as "precoCardapio", p.ficha_id::text as "fichaId", p.tipo, p.ativo,
             p.disponivel_balcao as "disponivelBalcao", p.disponivel_cardapio as "disponivelCardapio"
        from produto p
        left join categoria_produto c on c.id = p.categoria_id and c.tenant_id = p.tenant_id and c.deleted_at is null
       where p.tenant_id = ${tenantId} and p.deleted_at is null
    `);
  const rc = await db.execute(sql`
      select id::text as id, nome from categoria_produto where tenant_id = ${tenantId} and deleted_at is null
    `);
  const nomes = new Map<string, string>(linhas(rc).map((l) => [l.id, l.nome]));
  const usos = await usosDosProdutos(db, tenantId);
  const extras = await categoriasExtrasDosProdutos(db, tenantId);
  // A categoria excluída não vale como principal (a leitura acima a deixa sem nome): a cópia sem categoria viva fica de fora.
  const produtos = (linhas(rp) as ProdutoDoCadastro[]).map((p) => ({
    ...p,
    categoriaId: p.categoriaNome == null ? null : p.categoriaId,
  }));
  const pares = paresParaJuntar(produtos, usos, extras, (id) => nomes.get(id));
  const trocas = await recorrenciasDosPares(db, tenantId, pares);
  return { pares, trocas };
}

export interface Auditor {
  registrarNaTransacao(tx: any, e: any): Promise<void>;
}

/** O que a tela viu no diálogo e manda junto (V141): o efeito que o servidor calculou na lista. */
export interface VistoNoJuntar {
  categoriasAcrescentadas: string[];
  canaisLigadosNoOriginal: Canal[];
  /**
   * As encomendas recorrentes que o diálogo disse que passam ao original (vazia quando não há). Obrigatória: o "Juntar" nunca
   * foi a produção sem ela — não existe "tela de antes" (V141, V158).
   */
  recorrenciasTrocadas: string[];
}

/**
 * O corpo do "Juntar" (V158): `originalId` e `esperado` (o efeito que o diálogo mostrou), cada um com o valor exato. Campo a
 * mais, id que não é id, canal desconhecido → 400 com o motivo, antes de qualquer leitura.
 */
export function lerPedidoDoJuntar(corpo: unknown): { originalId: string; esperado: VistoNoJuntar } {
  const c = (corpo ?? {}) as Record<string, unknown>;
  const recusa = (message: string) => new BadRequestException({ code: 'JUNTAR_INVALIDO', message });
  if (typeof c !== 'object' || Array.isArray(c)) throw recusa('O pedido do "Juntar" precisa ser um objeto.');
  const sobra = Object.keys(c).filter((k) => k !== 'originalId' && k !== 'esperado');
  if (sobra.length) throw recusa(`Campo que o "Juntar" não aceita: ${sobra.join(', ')}.`);
  const originalId = typeof c.originalId === 'string' ? c.originalId.trim().toLowerCase() : '';
  if (!UUID.test(originalId)) {
    throw new BadRequestException({ code: 'ORIGINAL_INVALIDO', message: 'Diga qual é o produto original ("originalId").' });
  }
  const e = c.esperado as Record<string, unknown> | undefined;
  if (!e || typeof e !== 'object' || Array.isArray(e)) {
    throw recusa('Falta o que a tela mostrou ("esperado"). Atualize a lista de cópias e tente de novo.');
  }
  const sobraE = Object.keys(e).filter((k) => k !== 'categoriasAcrescentadas' && k !== 'canaisLigadosNoOriginal' && k !== 'recorrenciasTrocadas');
  if (sobraE.length) throw recusa(`Campo que o "esperado" não aceita: ${sobraE.join(', ')}.`);
  // Obrigatória (revisão 4): sem ela o servidor trocaria as recorrências que ninguém viu no diálogo.
  const recs = e.recorrenciasTrocadas;
  if (recs === undefined) {
    throw recusa('Falta "esperado.recorrenciasTrocadas" (as encomendas recorrentes que o diálogo mostrou). Atualize a lista de cópias e tente de novo.');
  }
  if (!Array.isArray(recs) || recs.some((x) => typeof x !== 'string' || !UUID.test(x.trim()))) {
    throw recusa('"esperado.recorrenciasTrocadas" precisa ser uma lista de encomendas recorrentes.');
  }
  const cats = e.categoriasAcrescentadas;
  if (!Array.isArray(cats) || cats.some((x) => typeof x !== 'string' || !UUID.test(x.trim()))) {
    throw recusa('"esperado.categoriasAcrescentadas" precisa ser uma lista de categorias.');
  }
  const canais = e.canaisLigadosNoOriginal;
  if (!Array.isArray(canais) || canais.some((x) => !CANAIS.includes(x as Canal))) {
    throw recusa('"esperado.canaisLigadosNoOriginal" só aceita "balcao" e "cardapio".');
  }
  return {
    originalId,
    esperado: {
      categoriasAcrescentadas: cats.map((x) => (x as string).trim().toLowerCase()),
      canaisLigadosNoOriginal: canais as Canal[],
      recorrenciasTrocadas: (recs as string[]).map((x) => x.trim().toLowerCase()),
    },
  };
}

const mesmaLista = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const ordenados = (a: readonly string[]) => [...a].sort();

/**
 * O mesmo "Juntar" chegou de novo (a resposta do 1º se perdeu — V149): a cópia já está inativa, sem código, com o nome do
 * original, e o original já tem TUDO o que o pedido esperava (as categorias e os canais). Devolve o que ficou, marcado
 * `repetido`; qualquer diferença = não é repetição (null → 409 de quem chama).
 */
async function jaJuntada(
  tx: Executor,
  tenantId: string,
  copiaId: string,
  originalId: string,
  esperado: VistoNoJuntar,
): Promise<ResultadoDoJuntar | null> {
  const r = await tx.execute(sql`
    select id::text as id, nome, codigo, categoria_id::text as "categoriaId", ativo,
           disponivel_balcao as "disponivelBalcao", disponivel_cardapio as "disponivelCardapio"
      from produto
     where tenant_id = ${tenantId} and deleted_at is null and id = any(${`{${[copiaId, originalId].join(',')}}`}::uuid[])
  `);
  const copia = linhas(r).find((l) => l.id === copiaId);
  const original = linhas(r).find((l) => l.id === originalId);
  if (!copia || !original) return null;
  if (copia.ativo !== false || copia.disponivelBalcao || copia.disponivelCardapio || temCodigo(copia)) return null;
  if (!temCodigo(original) || original.ativo === false || nomeBase(copia.nome) !== nomeBase(original.nome)) return null;
  const extras = (await categoriasExtrasDosProdutos(tx, tenantId, [originalId])).get(originalId) ?? [];
  const tem = new Set([original.categoriaId, ...extras]);
  if (!copia.categoriaId || !tem.has(copia.categoriaId)) return null;
  if (!esperado.categoriasAcrescentadas.every((c) => tem.has(c))) return null;
  if (!esperado.canaisLigadosNoOriginal.every((c) => vendeNo(original, c))) return null;
  // As recorrências que o diálogo mostrou já não levam a cópia (o 1º "Juntar" as passou ao original).
  if ((await recorrenciasDasCopias(tx, tenantId, [copiaId])).some((r) => esperado.recorrenciasTrocadas.includes(r.id))) return null;
  return {
    original: {
      id: original.id,
      nome: original.nome,
      codigo: original.codigo,
      categoriaId: original.categoriaId,
      categoriasExtras: extras,
      disponivelBalcao: original.disponivelBalcao !== false,
      disponivelCardapio: original.disponivelCardapio !== false,
    },
    copia: { id: copia.id, nome: copia.nome, ativo: false, disponivelBalcao: false, disponivelCardapio: false },
    categoriasAcrescentadas: esperado.categoriasAcrescentadas,
    canaisLigadosNoOriginal: esperado.canaisLigadosNoOriginal,
    recorrenciasTrocadas: esperado.recorrenciasTrocadas,
    repetido: true,
  };
}

/**
 * Junta UMA cópia ao original, numa transação: as duas linhas travadas (na ordem do id — V114), a regra relida sobre elas
 * (a lista da tela pode estar velha: 409 com o motivo), o efeito conferido com o que o diálogo mostrou (V141: mudou = 409 com
 * o de agora), a categoria da cópia (e as extras dela) no "Também aparece em" do original, o canal em que só a cópia vendia
 * ligado no original, a cópia inativada e a auditoria com o "de" — tudo junto ou nada.
 */
export async function juntarCopia(
  db: Executor & { transaction: (fn: (tx: any) => Promise<any>) => Promise<any> },
  auditor: Auditor,
  tenantId: string,
  copiaId: string,
  corpo: unknown,
  ator: { id: string | null; perfil: string | null },
): Promise<ResultadoDoJuntar> {
  const { originalId, esperado } = lerPedidoDoJuntar(corpo);
  const copia = copiaId.toLowerCase();
  if (copia === originalId) {
    throw new BadRequestException({ code: 'ORIGINAL_INVALIDO', message: 'A cópia e o original são o mesmo produto.' });
  }
  return repetirNoImpasse<ResultadoDoJuntar>(() =>
    db.transaction(async (tx: any): Promise<ResultadoDoJuntar> => {
      const ids = [copia, originalId].sort();
      await tx.execute(sql`
        select id from produto where tenant_id = ${tenantId} and id = any(${`{${ids.join(',')}}`}::uuid[]) order by id for update
      `);
      // As encomendas recorrentes que levam a cópia, presas até o fim (depois dos produtos, sempre nesta ordem — V114): o cliente
      // que pausa no meio espera, e a troca grava sobre os itens que a conta leu.
      await recorrenciasDasCopias(tx, tenantId, [copia], true);
      const { pares, trocas } = await lerParesETrocas(tx, tenantId);
      const par = pares.find((p) => p.copia.id === copia);
      if (!par || par.original.id !== originalId) {
        const repetido = await jaJuntada(tx, tenantId, copia, originalId, esperado);
        if (repetido) return repetido;
        throw new ConflictException({
          code: 'COPIA_MUDOU',
          message:
            'Este produto não é mais uma cópia para juntar (ganhou código, saiu de venda, mudou de nome ou o original mudou). Atualize a lista.',
        });
      }
      if (par.usos.length) {
        throw new ConflictException({
          code: 'COPIA_EM_USO',
          message: `"${par.copia.nome}" ainda é usada em ${par.usos.map(descreverUso).join('; ')}. Resolva cada um antes de juntar (troque a cópia pelo original${par.usos.some((u) => u.tipo === 'encomenda_recorrente') ? '; na encomenda recorrente, ajuste o original' : ''}): senão eles seguiriam apontando para a cópia inativa (a venda do combo baixaria o estoque pela cópia; a sugestão e o prêmio sumiriam).`,
          usos: par.usos,
          details: { usos: par.usos },
        });
      }
      // Tirado de venda em alguma loja (a cópia ou o original): juntar venderia pelo outro cadastro o que só o PIN devolve.
      await exigirLivreEmTodasAsLojas(tx, tenantId, [copia, originalId]);
      const { original, efeito } = par;
      const novas = efeito.categoriasAcrescentadas.map((c) => c.id);
      const recorrencias = trocas.get(copia) ?? [];
      if (
        !mesmaLista(ordenados(novas), ordenados(esperado.categoriasAcrescentadas)) ||
        !mesmaLista(ordenados(efeito.canaisLigadosNoOriginal), ordenados(esperado.canaisLigadosNoOriginal)) ||
        // A recorrência que entrou (ou saiu) depois do diálogo: a pessoa confere de novo.
        !mesmaLista(ordenados(recorrencias.map((r) => r.id)), ordenados(esperado.recorrenciasTrocadas))
      ) {
        throw new ConflictException({
          code: 'JUNTAR_MUDOU',
          message: 'A cópia ou o original mudou desde que a lista foi aberta, e o "Juntar" faria outra coisa. Confira de novo antes de juntar.',
          efeito,
          details: { efeito },
        });
      }
      const extras = novas.length
        ? await trocarCategoriasExtras(tx, tenantId, original.id, original.categoriaId, [...original.categoriasExtras, ...novas])
        : original.categoriasExtras;
      const ligaBalcao = efeito.canaisLigadosNoOriginal.includes('balcao');
      const ligaCardapio = efeito.canaisLigadosNoOriginal.includes('cardapio');
      if (ligaBalcao || ligaCardapio) {
        await tx.execute(sql`
          update produto
             set disponivel_balcao = disponivel_balcao or ${ligaBalcao},
                 disponivel_cardapio = disponivel_cardapio or ${ligaCardapio},
                 updated_at = now()
           where tenant_id = ${tenantId} and id = ${original.id}
        `);
      }
      await tx.execute(sql`
        update produto set ativo = false, disponivel_balcao = false, disponivel_cardapio = false, updated_at = now()
         where tenant_id = ${tenantId} and id = ${copia}
      `);
      // As encomendas recorrentes passam a levar o original — numa instrução só (V-massa). O `updated_at` anda: a recorrência
      // desce ao servidor da loja (sync-config: `desce`, cursor `updated_at`). Gravação condicional: só a que ainda está viva e
      // com os itens que a conta leu (a que entrou depois da trava acima foi lida sem ela) — senão 409 e nada fica (V141).
      if (recorrencias.length) {
        const trocadas = linhas(
          await tx.execute(sql`
            update encomenda_recorrencia r
               set itens = v.itens, updated_at = now()
              from jsonb_to_recordset(${JSON.stringify(recorrencias.map((r) => ({ id: r.id, itens: r.itens, antes: r.antes })))}::jsonb)
                     as v(id uuid, itens jsonb, antes jsonb)
             where r.tenant_id = ${tenantId} and r.id = v.id and r.itens = v.antes and r.status in ('ativa', 'pausada')
            returning r.id
          `),
        );
        if (trocadas.length !== recorrencias.length) {
          throw new ConflictException({
            code: 'JUNTAR_MUDOU',
            message: 'Uma encomenda recorrente que leva a cópia mudou enquanto o "Juntar" era feito. Confira de novo antes de juntar.',
            efeito,
            details: { efeito },
          });
        }
      }
      await auditor.registrarNaTransacao(tx, {
        tenantId,
        atorId: ator.id,
        atorPerfil: ator.perfil,
        tipo: 'cadastro',
        acao: 'juntou_copia_ao_original',
        entidadeTipo: 'produto',
        entidadeId: original.id,
        detalhe: {
          // Como cada um estava (o "de" — V57): desfazer volta exatamente a isto.
          copia: {
            id: par.copia.id,
            nome: par.copia.nome,
            categoriaId: par.copia.categoriaId,
            categoriasExtras: par.copia.categoriasExtras,
            de: { ativo: true, disponivelBalcao: par.copia.disponivelBalcao, disponivelCardapio: par.copia.disponivelCardapio },
          },
          original: {
            id: original.id,
            nome: original.nome,
            codigo: original.codigo,
            de: {
              categoriasExtras: original.categoriasExtras,
              disponivelBalcao: original.disponivelBalcao,
              disponivelCardapio: original.disponivelCardapio,
            },
          },
          categoriasAcrescentadas: novas,
          canaisLigadosNoOriginal: efeito.canaisLigadosNoOriginal,
          // Como cada item da recorrência estava (o produto, a variação e as escolhas — nunca a observação do cliente).
          ...(recorrencias.length ? { recorrenciasTrocadas: recorrencias.map((r) => ({ id: r.id, de: r.de })) } : {}),
        },
      });
      return {
        original: {
          id: original.id,
          nome: original.nome,
          codigo: original.codigo,
          categoriaId: original.categoriaId,
          categoriasExtras: extras,
          disponivelBalcao: original.disponivelBalcao !== false || ligaBalcao,
          disponivelCardapio: original.disponivelCardapio !== false || ligaCardapio,
        },
        copia: { id: par.copia.id, nome: par.copia.nome, ativo: false, disponivelBalcao: false, disponivelCardapio: false },
        categoriasAcrescentadas: novas,
        canaisLigadosNoOriginal: efeito.canaisLigadosNoOriginal,
        recorrenciasTrocadas: recorrencias.map((r) => r.id),
        repetido: false,
      };
    }),
  );
}
