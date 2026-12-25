import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { escolhasDoTexto } from '../../common/adicionais';
import { complementoGrupo, complementoOpcao, produto, produtoVariacao } from '../../db/schema';
import { type VariacaoDoCodigo, ligarItemDoCanal, variacoesPorCodigo } from '../delivery/ligacao-do-item';
import { quantidadeDoCardapio } from './quantidade-do-cardapio';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * "PEÇA DE NOVO" E "PEDIR DE NOVO" (ERR-1917, 24/12/2026): os itens de um pedido antigo ligados ao cardápio de HOJE.
 *
 * A tela recebia os itens como estavam gravados. O do nosso cardápio traz o produto e as opções; o do Anota AI, do iFood e da 99
 * traz o código PDV e os nomes, sem `produtoId` — a sacola levava um item sem produto, e o fechamento respondia erro 500
 * (`produto_id in ()`): três clientes desistiram em 21 e 23/12. E em TODO pedido as escolhas se perdiam: faltava a opção
 * obrigatória no fechamento, e o adicional sumia calado.
 *
 * Aqui cada item ganha o produto, a variação e as opções de hoje, pela regra do aceite (`ligarItemDoCanal`: código do produto,
 * código de uma variação, nome igual). Se dá para pedir (à venda agora, escolha obrigatória, preço), quem diz é a tela, pelo menu
 * que ela já tem (`montarDeNovo`); o fechamento confere tudo de novo.
 */

/** Uma escolha do pedido: a opção de hoje do mesmo produto (`id` null = não existe mais nele) e quantas vezes. */
export type EscolhaDeNovo = { id: string | null; nome: string; vezes: number };

export type ItemDeNovo = {
  /** O produto de hoje; null = não está mais no cadastro (a tela diz que não tem). */
  produtoId: string | null;
  variacaoId: string | null;
  escolhas: EscolhaDeNovo[];
  /** O nome do produto de hoje; sem par, como estava no pedido. */
  nome: string;
  descricao: string;
  imagemRef: string | null;
  quantidade: number;
  observacao: string | null;
  /** O preço DAQUELE dia. A tela mostra o de hoje; fica para a aba aberta desde antes desta versão, que ainda o lê. */
  precoUnitario: number;
};

/** O que o pedido diz de uma escolha. `origemOpcaoId` e `grupo` vêm da opção antiga, lida pelo id dela. */
export type EscolhaDoPedido = {
  nome: string;
  vezes: number;
  codigo?: string | null;
  /** A identidade da opção no canal (Cardápio Web, mig 552): a venda casa por ela antes do código. */
  origem?: string | null;
  origemOpcaoId?: string | null;
  grupo?: string | null;
};

export type OpcaoDeHoje = {
  id: string;
  produtoId: string;
  grupo: string;
  nome: string;
  codigo: string | null;
  origemOpcaoId: string | null;
  origemExterna: string | null;
};

type ProdutoLido = {
  id: string;
  codigo: string | null;
  nome: string;
  imagemRef: string | null;
  ativo: boolean;
  deletedAt: Date | null;
  noCardapio: boolean;
};

type Ligado = { produtoId: string | null; variacaoId: string | null };

const texto = (v: unknown) => String(v ?? '').trim();
const chave = (v: unknown) => texto(v).toLowerCase();
const semRepetir = <T>(l: T[]) => [...new Set(l)];
const preenchidos = (l: string[]) => semRepetir(l.filter(Boolean));
const vezesDe = (v: unknown) => Math.min(quantidadeDoCardapio(v) ?? 1, 99);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** O id de um produto, variação ou opção que veio de fora: só o que é uuid chega a uma consulta. */
export const ehUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** O item da sacola que não aponta produto nenhum (ERR-1917): a recusa do fechamento, antes de qualquer consulta. */
export const RECUSA_DO_ITEM_SEM_PRODUTO =
  'Um item da sacola não está no cardápio de hoje. Tire da sacola e escolha de novo pelo cardápio.';

/**
 * A opção de hoje de uma escolha, entre as do MESMO produto — do mais preciso ao menos: a identidade no canal, a opção do
 * catálogo que a criou, o código PDV e o nome. Salvar o cadastro recria as opções com outro id (19 das 283 escolhas do nosso
 * cardápio já não existiam em 24/12), por isso o id antigo não basta. Mais de uma candidata: a de mesmo nome, depois a da etapa
 * de mesmo nome; ainda mais de uma é ambíguo e não liga — o cliente escolhe de novo.
 */
export function opcaoDeHoje(e: EscolhaDoPedido, doProduto: OpcaoDeHoje[]): OpcaoDeHoje | null {
  const mesmoNome = (o: OpcaoDeHoje) => chave(o.nome) === chave(e.nome);
  const mesmaEtapa = (o: OpcaoDeHoje) => mesmoNome(o) && chave(o.grupo) === chave(e.grupo);
  const degraus = [
    e.origem ? (o: OpcaoDeHoje) => o.origemExterna === e.origem : null,
    e.origemOpcaoId ? (o: OpcaoDeHoje) => o.origemOpcaoId === e.origemOpcaoId : null,
    texto(e.codigo) ? (o: OpcaoDeHoje) => texto(o.codigo) === texto(e.codigo) : null,
    texto(e.nome) ? mesmoNome : null,
  ];
  for (const degrau of degraus) {
    const candidatas = degrau ? doProduto.filter(degrau) : [];
    if (!candidatas.length) continue;
    for (const l of [candidatas, candidatas.filter(mesmoNome), candidatas.filter(mesmaEtapa)]) if (l.length === 1) return l[0];
    return null;
  }
  return null;
}

/** As escolhas que o canal mandou no item: a lista com código; sem ela (pedido de até 16/09/2026), o texto. */
function escolhasDoCanal(it: any): EscolhaDoPedido[] {
  const lista: any[] = Array.isArray(it?.complementosItens) ? it.complementosItens : [];
  if (lista.length)
    return lista.map((c) => ({ nome: texto(c?.nome), vezes: vezesDe(c?.quantidade), codigo: c?.codigo ?? null, origem: c?.origem ?? null }));
  return escolhasDoTexto(it?.complementos).map(({ tipo, nome }) => {
    const m = /^(\d{1,2})\s*x\s+(.+)$/i.exec(nome);
    return { nome: `${tipo === 'remover' ? 'Sem ' : ''}${m ? m[2] : nome}`, vezes: vezesDe(m?.[1]) };
  });
}

/** Quantas vezes cada opção foi escolhida, na ordem do pedido ("2x Bacon" é gravado como o id duas vezes). */
function vezesPorId(ids: unknown): Map<string, number> {
  const vezes = new Map<string, number>();
  for (const id of Array.isArray(ids) ? ids.filter(ehUuid) : []) vezes.set(id, (vezes.get(id) ?? 0) + 1);
  return vezes;
}

/** Uma linha por opção: a mesma escolha em duas linhas do pedido (duas etapas que viraram uma) soma as vezes. */
function juntarRepetidas(escolhas: EscolhaDeNovo[]): EscolhaDeNovo[] {
  const juntas = new Map<string, EscolhaDeNovo>();
  for (const e of escolhas) {
    if (!e.id && !e.nome) continue;
    const k = e.id ?? chave(e.nome);
    const antes = juntas.get(k);
    juntas.set(k, antes ? { ...antes, vezes: antes.vezes + e.vezes } : e);
  }
  return [...juntas.values()];
}

/** O produto e a variação de hoje de cada item. "Vivo" é o que o menu lista: ativo e não excluído. */
async function ligarProdutos(db: any, tenantId: string, itens: any[]): Promise<{ ligados: Ligado[]; vivos: Map<string, ProdutoLido> }> {
  const ler = async (ids: string[], codigos: string[], nomes: string[]): Promise<ProdutoLido[]> => {
    const por = [
      ...(ids.length ? [inArray(produto.id, ids)] : []),
      ...(codigos.length ? [inArray(sql`trim(${produto.codigo})`, codigos)] : []),
      ...(nomes.length ? [inArray(sql`lower(trim(${produto.nome}))`, nomes)] : []),
    ];
    if (!por.length) return [];
    return db
      .select({
        id: produto.id, codigo: produto.codigo, nome: produto.nome, imagemRef: produto.imagemRef, ativo: produto.ativo,
        deletedAt: produto.deletedAt, noCardapio: produto.disponivelCardapio,
      })
      .from(produto)
      .where(and(eq(produto.tenantId, tenantId), or(...por)))
      .orderBy(asc(produto.id));
  };
  const vive = (p: ProdutoLido) => p.ativo && !p.deletedAt;
  const codigos = preenchidos(itens.map((i) => texto(i.codigo)));
  const lidos = await ler(semRepetir(itens.map((i) => i.produtoId).filter(ehUuid)), codigos, preenchidos(itens.map((i) => chave(i.descricao))));

  // O produto do pedido saiu do cadastro (excluído, desligado, a cópia juntada ao original): vale o de mesmo código ou nome.
  const mortos = new Map(lidos.filter((p) => !vive(p)).map((p) => [p.id, p]));
  const doPedido = itens.flatMap((i) => mortos.get(i.produtoId) ?? []);
  const substitutos = await ler([], preenchidos(doPedido.map((p) => texto(p.codigo))), preenchidos(doPedido.map((p) => chave(p.nome))));
  const vivos = new Map([...lidos, ...substitutos].filter(vive).map((p) => [p.id, p]));

  // O código é único entre os vivos (`idx_produto_codigo`, mig 021); o nome pode repetir: passa na frente o que está à venda no cardápio.
  const porCodigo = new Map<string, string>();
  const porNome = new Map<string, string>();
  for (const p of [...vivos.values()].sort((a, b) => Number(b.noCardapio) - Number(a.noCardapio))) {
    if (texto(p.codigo)) porCodigo.set(texto(p.codigo), p.id);
    if (!porNome.has(chave(p.nome))) porNome.set(chave(p.nome), p.id);
  }

  const variacaoIds = semRepetir(itens.map((i) => i.variacaoId).filter(ehUuid));
  const porQual = [
    ...(variacaoIds.length ? [inArray(produtoVariacao.id, variacaoIds)] : []),
    ...(codigos.length ? [inArray(sql`trim(${produtoVariacao.codigo})`, codigos)] : []),
  ];
  const variacoes: VariacaoDoCodigo[] = porQual.length
    ? await db
        .select({ id: produtoVariacao.id, produtoId: produtoVariacao.produtoId, codigo: produtoVariacao.codigo })
        .from(produtoVariacao)
        .where(and(eq(produtoVariacao.tenantId, tenantId), eq(produtoVariacao.ativo, true), isNull(produtoVariacao.deletedAt), or(...porQual)))
    : [];
  // O código é de uma variação: o produto dela entra se estiver vivo.
  for (const p of await ler(semRepetir(variacoes.map((v) => v.produtoId)).filter((id) => !vivos.has(id)), [], [])) if (vive(p)) vivos.set(p.id, p);
  const porCodigoDaVariacao = variacoesPorCodigo(variacoes.filter((v) => vivos.has(v.produtoId)));

  const ligados = itens.map((i) => {
    const morto = mortos.get(i.produtoId);
    const item = morto
      ? { codigo: morto.codigo, descricao: morto.nome }
      : { codigo: i.codigo, descricao: i.descricao, produtoId: vivos.has(i.produtoId) ? i.produtoId : null, variacaoId: i.variacaoId };
    const l = ligarItemDoCanal(item, porCodigo, porCodigoDaVariacao, porNome);
    const vale = variacoes.some((v) => v.id === l.variacaoId && v.produtoId === l.produtoId);
    return { produtoId: l.produtoId, variacaoId: vale ? l.variacaoId : null };
  });
  return { ligados, vivos };
}

/** As opções de hoje dos produtos ligados e, por id, também as antigas do pedido: elas dizem o código e o nome do id que saiu. */
async function lerOpcoes(db: any, tenantId: string, itens: any[], ligados: Ligado[]): Promise<{ deHoje: OpcaoDeHoje[]; porId: Map<string, OpcaoDeHoje> }> {
  const ler = (condicao: any): Promise<OpcaoDeHoje[]> =>
    db
      .select({
        id: complementoOpcao.id, produtoId: complementoGrupo.produtoId, grupo: complementoGrupo.nome, nome: complementoOpcao.nome,
        codigo: complementoOpcao.codigoPdv, origemOpcaoId: complementoOpcao.origemOpcaoId, origemExterna: complementoOpcao.origemExterna,
      })
      .from(complementoOpcao)
      .innerJoin(complementoGrupo, eq(complementoGrupo.id, complementoOpcao.grupoId))
      .where(and(eq(complementoOpcao.tenantId, tenantId), eq(complementoGrupo.tenantId, tenantId), condicao));
  const produtoIds = semRepetir(ligados.flatMap((l) => l.produtoId ?? []));
  const deHoje = produtoIds.length
    ? await ler(and(inArray(complementoGrupo.produtoId, produtoIds), isNull(complementoOpcao.deletedAt), isNull(complementoGrupo.deletedAt)))
    : [];
  const porId = new Map(deHoje.map((o) => [o.id, o]));
  const sairam = semRepetir(itens.flatMap((i) => [...vezesPorId(i.opcaoIds).keys()])).filter((id) => !porId.has(id));
  for (const o of sairam.length ? await ler(inArray(complementoOpcao.id, sairam)) : []) porId.set(o.id, o);
  return { deHoje, porId };
}

/** Os itens gravados de um pedido (de qualquer canal) ligados ao cadastro de agora. Só lê, e só desta empresa. */
export async function itensParaPedirDeNovo(db: any, tenantId: string, gravados: unknown): Promise<ItemDeNovo[]> {
  const itens: any[] = (Array.isArray(gravados) ? gravados : []).filter((i) => i && typeof i === 'object');
  if (!itens.length) return [];
  const { ligados, vivos } = await ligarProdutos(db, tenantId, itens);
  const { deHoje, porId } = await lerOpcoes(db, tenantId, itens, ligados);

  return itens.map((i, n) => {
    const { produtoId, variacaoId } = ligados[n];
    const doProduto = deHoje.filter((o) => o.produtoId === produtoId);
    const doCardapio = vezesPorId(i.opcaoIds);
    const escolhas = doCardapio.size
      ? [...doCardapio].map(([id, vezes]) => {
          const antes = porId.get(id);
          const hoje =
            doProduto.find((o) => o.id === id) ?? (antes ? opcaoDeHoje({ ...antes, origem: antes.origemExterna, vezes }, doProduto) : null);
          return { id: hoje?.id ?? null, nome: hoje?.nome ?? antes?.nome ?? '', vezes };
        })
      : escolhasDoCanal(i).map((e) => {
          const hoje = opcaoDeHoje(e, doProduto);
          return { id: hoje?.id ?? null, nome: hoje?.nome ?? e.nome, vezes: e.vezes };
        });
    const p = produtoId ? vivos.get(produtoId) : undefined;
    const descricao = texto(i.descricao) || p?.nome || 'Item';
    return {
      produtoId,
      variacaoId,
      escolhas: juntarRepetidas(escolhas),
      nome: p?.nome ?? descricao,
      descricao,
      imagemRef: p?.imagemRef ?? null,
      quantidade: quantidadeDoCardapio(i.quantidade) ?? 1,
      observacao: texto(i.observacao) || null,
      precoUnitario: Number(i.precoUnitario) || 0,
    };
  });
}
