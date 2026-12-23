import { BadRequestException, ConflictException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { idCategoriaExtra } from '../../common/id-deterministico';

// "TAMBÉM APARECE EM" — o mesmo produto em várias categorias, com um código PDV só (mig 610; protótipo
// `mockups/regem-produto-varias-categorias.html`, VC-1 a VC-12).
//
// A categoria de sempre (`produto.categoria_id`) continua a PRINCIPAL: é por ela que o totem, a TV, as exportações, a
// fidelidade e qualquer agrupamento "por categoria" contam. As OUTRAS ficam em `produto_categoria_extra` e só decidem ONDE o
// produto aparece (cardápio digital, QR da mesa, PDV, garçom e o atendente). Cada aparição é o mesmo produto — o mesmo id na
// venda —, então o relatório conta uma vez só.
//
// Uma regra de leitura para todos (V74): a categoria extra vale se a linha está viva, a categoria está viva e não é a principal
// de agora. `categoriasExtrasDosProdutos` é a única leitura — a lista do cadastro, o produto aberto, o cardápio, o atendente e a
// conferência do "antes" no salvar usam a mesma.

export const MAX_CATEGORIAS_EXTRAS = 20;
/** A recusa de mais de 20 — a mesma frase no DTO, no serviço e na tela (V40, V158). */
export const FRASE_CATEGORIAS_EXTRAS_DEMAIS = `Um produto aparece em no máximo ${MAX_CATEGORIAS_EXTRAS} categorias além da principal.`;

/**
 * A primeira versão do servidor da loja que lê o "Também aparece em" (a mig 610, o PDV, o garçom e o cardápio pelo servidor)
 * e sobe e desce a tabela nova pelo daemon do sync (o `.zip` troca os arquivos de `edge\`). O "Juntar a cópia" feito na nuvem
 * só vale com TODOS os servidores de loja da empresa nela: o servidor antigo recebe a cópia inativa (o `produto` sincroniza
 * desde sempre) e não recebe a linha extra — o produto sumiria da categoria da cópia no PDV da loja até o `.zip`.
 */
export const VERSAO_MINIMA_CATEGORIAS_EXTRAS = '1.30.23';

/**
 * A recusa do "Juntar a cópia" no SERVIDOR DA LOJA (`JUNTAR_SO_NA_NUVEM`): só a nuvem conhece a versão dos servidores de
 * todas as lojas da empresa (a `edge_status` é dela) e o prêmio do Clube que ainda usa a cópia (a `clube_premio` também).
 * A mesma frase na resposta da lista e na recusa do "Juntar"; a tela mostra a que chega.
 */
export const FRASE_JUNTAR_SO_NA_NUVEM =
  'O "Juntar" é feito pelo Regem na internet (app.dmsregem.com): só lá dá para conferir os servidores de todas as lojas ' +
  'da empresa e onde a cópia ainda é usada. Aqui, ponha a categoria no "Também aparece em" do original à mão.';

type Executor = { execute: (q: any) => Promise<any> };
const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const listaSql = (ids: string[]) => `{${ids.join(',')}}`;

/**
 * As categorias extras VIVAS de cada produto, na ordem do cadastro: a linha sem `deleted_at`, a categoria viva e diferente da
 * principal de agora. `produtoIds` nulo = todos os produtos da empresa (a lista do cadastro e o cardápio leem tudo de uma vez —
 * uma consulta, nunca uma por produto).
 */
export async function categoriasExtrasDosProdutos(
  db: Executor,
  tenantId: string,
  produtoIds?: string[] | null,
): Promise<Map<string, string[]>> {
  const mapa = new Map<string, string[]>();
  if (produtoIds && !produtoIds.length) return mapa;
  const soEstes = produtoIds ? sql`and e.produto_id = any(${listaSql(produtoIds)}::uuid[])` : sql``;
  const r = await db.execute(sql`
    select e.produto_id::text as "produtoId", e.categoria_id::text as "categoriaId"
      from produto_categoria_extra e
      join produto p on p.id = e.produto_id and p.tenant_id = e.tenant_id
      join categoria_produto c on c.id = e.categoria_id and c.tenant_id = e.tenant_id and c.deleted_at is null
     where e.tenant_id = ${tenantId} and e.deleted_at is null
       and e.categoria_id is distinct from p.categoria_id
       ${soEstes}
     order by e.produto_id, e.ordem, c.ordem, e.categoria_id
  `);
  for (const l of linhas(r)) {
    const lista = mapa.get(l.produtoId);
    if (lista) lista.push(l.categoriaId);
    else mapa.set(l.produtoId, [l.categoriaId]);
  }
  return mapa;
}

/**
 * Confere a lista que a tela (ou um caminho interno) manda: ids de categoria, sem repetir, até 20. Ausente (`undefined`) =
 * "não mexe" (V16); `null` não é um valor aceito — a lista vazia é o "nenhuma". A recusa diz o motivo (V158).
 */
export function lerListaDeCategorias(bruto: unknown, campo = 'categoriasExtras'): string[] | undefined {
  if (bruto === undefined) return undefined;
  if (!Array.isArray(bruto)) {
    throw new BadRequestException({ code: 'CATEGORIAS_EXTRAS_INVALIDAS', message: `"${campo}" precisa ser uma lista de categorias.` });
  }
  const ids = bruto.map((v) => (typeof v === 'string' ? v.trim().toLowerCase() : ''));
  if (ids.some((v) => !UUID.test(v))) {
    throw new BadRequestException({ code: 'CATEGORIAS_EXTRAS_INVALIDAS', message: `"${campo}" tem um item que não é uma categoria.` });
  }
  if (new Set(ids).size !== ids.length) {
    throw new BadRequestException({ code: 'CATEGORIA_REPETIDA', message: 'A mesma categoria apareceu duas vezes em "Também aparece em".' });
  }
  if (ids.length > MAX_CATEGORIAS_EXTRAS) {
    throw new BadRequestException({ code: 'CATEGORIAS_EXTRAS_DEMAIS', message: FRASE_CATEGORIAS_EXTRAS_DEMAIS });
  }
  return ids;
}

/**
 * Onde o produto aparece AGORA no cardápio digital (e no QR da mesa), com a categoria fechada (desligada ou fora da janela)
 * de fora — a MESMA regra no menu e no fechamento do pedido (VC-4, V74):
 *   • a principal aberta (ou o produto sem categoria, como sempre) → ela, e as extras abertas;
 *   • a principal fechada e alguma extra aberta → a primeira extra aberta faz as vezes da principal (o menu antigo, que só
 *     conhece `categoriaId`, continua mostrando o produto), e as outras abertas seguem como extras;
 *   • nenhuma aberta → `null`: o produto sai do menu e o pedido com ele é recusado ("não está disponível neste horário").
 */
export function ondeApareceAgora(
  principal: string | null | undefined,
  extras: readonly string[] | undefined,
  fechada: (categoriaId: string) => boolean,
): { categoriaId: string | null; categoriasExtras: string[] } | null {
  const abertas = (extras ?? []).filter((c) => c !== principal && !fechada(c));
  if (!principal || !fechada(principal)) return { categoriaId: principal ?? null, categoriasExtras: abertas };
  if (abertas.length) return { categoriaId: abertas[0], categoriasExtras: abertas.slice(1) };
  return null;
}

const mesmoConjunto = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * O "Também aparece em" que a tela leu (`categoriasExtrasAntes`) ainda é o gravado? Diferente → 409 com a lista de agora (V171:
 * o conjunto trocado inteiro leva a versão lida). Roda com a linha do produto travada e ANTES de a principal mudar: a leitura
 * tira a principal da lista, e comparar depois de trocá-la acusaria mudança onde não houve (a principal que saiu da lista).
 */
export async function conferirCategoriasExtrasLidas(tx: Executor, tenantId: string, produtoId: string, antes: string[]) {
  const atuais = (await categoriasExtrasDosProdutos(tx, tenantId, [produtoId])).get(produtoId) ?? [];
  if (!mesmoConjunto(antes, atuais)) {
    throw new ConflictException({
      code: 'CATEGORIAS_EXTRAS_ALTERADAS',
      message: 'Alguém mudou o "Também aparece em" deste produto enquanto você editava. Confira a lista de agora e salve de novo.',
      atual: atuais,
      details: { atual: atuais },
    });
  }
}

/**
 * Grava o "Também aparece em" de UM produto, dentro da transação que já travou a linha do produto (o `update ... returning`
 * do salvar, ou o `select ... for update` de quem chama). Ordem: as recusas todas antes da primeira gravação (V86).
 *
 * • `antes` (o que a tela leu) diferente do gravado → 409 com a lista de agora (V171: o conjunto trocado inteiro leva a versão
 *   lida). Sem `antes` (criar, duplicar, juntar), quem chama já sabe o que está gravado.
 * • a principal na lista → 400 (VC-1); lista sem principal → 400; categoria de outra empresa ou excluída → 400.
 * • grava pela chave (`idCategoriaExtra`): a que volta reaproveita a linha; a que sai ganha `deleted_at`; nada muda → nada
 *   se grava (o sync não leva mudança vazia).
 *
 * Devolve a lista gravada, na ordem.
 */
export async function trocarCategoriasExtras(
  tx: Executor,
  tenantId: string,
  produtoId: string,
  principal: string | null,
  lista: string[],
  antes?: string[] | null,
): Promise<string[]> {
  if (antes != null) await conferirCategoriasExtrasLidas(tx, tenantId, produtoId, antes);
  if (lista.length && !principal) {
    throw new BadRequestException({
      code: 'SEM_CATEGORIA_PRINCIPAL',
      message: 'Escolha a categoria principal antes de pôr o produto em outras categorias.',
    });
  }
  if (principal && lista.includes(principal)) {
    throw new BadRequestException({
      code: 'PRINCIPAL_NA_LISTA',
      message: 'A categoria principal não entra em "Também aparece em" — o produto já aparece nela.',
    });
  }
  if (lista.length) {
    const r = await tx.execute(sql`
      select count(*)::int as n from categoria_produto
       where tenant_id = ${tenantId} and deleted_at is null and id = any(${listaSql(lista)}::uuid[])
    `);
    if (Number(linhas(r)[0]?.n ?? 0) !== lista.length) {
      throw new BadRequestException({
        code: 'CATEGORIA_INVALIDA',
        message: 'Uma das categorias de "Também aparece em" não existe mais. Atualize a tela e escolha de novo.',
      });
    }
  }
  // Grava: cada categoria da lista viva e na posição dela (só toca a linha que muda), e as outras do produto saem.
  for (let i = 0; i < lista.length; i++) {
    const categoriaId = lista[i];
    await tx.execute(sql`
      insert into produto_categoria_extra (id, tenant_id, produto_id, categoria_id, ordem)
      values (${idCategoriaExtra(produtoId, categoriaId)}, ${tenantId}, ${produtoId}, ${categoriaId}, ${i})
      on conflict (tenant_id, produto_id, categoria_id) do update
        set ordem = excluded.ordem, deleted_at = null, updated_at = now()
        where produto_categoria_extra.deleted_at is not null or produto_categoria_extra.ordem <> excluded.ordem
    `);
  }
  const fora = lista.length ? sql`and categoria_id <> all(${listaSql(lista)}::uuid[])` : sql``;
  await tx.execute(sql`
    update produto_categoria_extra set deleted_at = now(), updated_at = now()
     where tenant_id = ${tenantId} and produto_id = ${produtoId} and deleted_at is null ${fora}
  `);
  return lista;
}

/**
 * A principal mudou e a tela não mandou a lista: a nova principal sai do "Também aparece em" (VC-1 — "a categoria da lista que
 * vira principal sai da lista"), para não voltar a aparecer como extra se a principal mudar de novo.
 */
export async function tirarPrincipalDasExtras(tx: Executor, tenantId: string, produtoId: string, principal: string | null) {
  if (!principal) return;
  await tx.execute(sql`
    update produto_categoria_extra set deleted_at = now(), updated_at = now()
     where tenant_id = ${tenantId} and produto_id = ${produtoId} and categoria_id = ${principal} and deleted_at is null
  `);
}

/**
 * A categoria foi excluída: as ligações "também aparece em" dela saem (todas as do produto que estavam nela), e o produto que
 * tinha nela a PRINCIPAL passa a ter como principal a primeira categoria viva do "Também aparece em" — assim ele continua à
 * venda onde a loja o pôs. Sem nenhuma, fica sem categoria, como sempre foi. Na mesma transação da exclusão.
 */
export async function categoriaExcluida(tx: Executor, tenantId: string, categoriaId: string) {
  await tx.execute(sql`
    update produto_categoria_extra set deleted_at = now(), updated_at = now()
     where tenant_id = ${tenantId} and categoria_id = ${categoriaId} and deleted_at is null
  `);
  const promovidos = await tx.execute(sql`
    with nova as (
      select distinct on (e.produto_id) e.produto_id, e.categoria_id
        from produto_categoria_extra e
        join produto p on p.id = e.produto_id and p.tenant_id = e.tenant_id
        join categoria_produto c on c.id = e.categoria_id and c.tenant_id = e.tenant_id and c.deleted_at is null
       where e.tenant_id = ${tenantId} and e.deleted_at is null and p.categoria_id = ${categoriaId} and p.deleted_at is null
       order by e.produto_id, e.ordem, c.ordem, e.categoria_id
    )
    update produto p set categoria_id = nova.categoria_id, updated_at = now()
      from nova
     where p.id = nova.produto_id and p.tenant_id = ${tenantId}
    returning p.id
  `);
  if (!linhas(promovidos).length) return 0;
  // A que virou principal sai da lista (numa instrução só, para todos os promovidos).
  await tx.execute(sql`
    update produto_categoria_extra e set deleted_at = now(), updated_at = now()
      from produto p
     where p.id = e.produto_id and p.tenant_id = e.tenant_id and e.tenant_id = ${tenantId}
       and e.deleted_at is null and e.categoria_id = p.categoria_id
  `);
  return linhas(promovidos).length;
}
