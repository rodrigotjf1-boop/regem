import { ConflictException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PRODUTO TIRADO DE VENDA (segurança dos alimentos, `mockups/regem-seguranca-dos-alimentos.html`): o cliente passou mal, ou o produto
// comprado está na lista de recolhidos. Sai do balcão, do cardápio digital, do iFood e da 99 NA LOJA e só volta com o PIN do gerente ou do
// presidente: nenhuma conta automática (o estoque que foi reposto), nenhuma edição e nenhum canal o religa.
//
// A trava É a linha da pausa por loja (`produto_pausa_estoque`, mig 260) com este motivo. Assim todo lugar que já respeita a pausa por loja
// respeita a trava, as filas do iFood e da 99 andam pelos gatilhos de sempre, e ela chega ao servidor da loja pelo mesmo sincronismo. A empresa
// sem loja cadastrada usa o campo do produto (`pausado_estoque` com `pausa_motivo`), como a pausa por estoque.
//
// ⚠️ A trava nasce e morre só na NUVEM (é lá que o PIN é conferido); o servidor da loja só a obedece. Quem põe e quem tira é
// `CardapioService.travarForaDeVenda` / `destravarForaDeVenda`; quem mais grava esta tabela pula a linha travada.

/**
 * O motivo que faz de uma pausa a trava. Também está escrito, igual, em `condicaoSobrescrever` do `edge/sync-daemon.mjs` (o programa da
 * loja não importa daqui): `common/fora-de-venda.spec.ts` confere os dois. Não muda: a linha gravada com o texto antigo deixaria de ser trava.
 */
export const MOTIVO_FORA_DE_VENDA = 'Tirado de venda: volta com o PIN';

/** O que vai em `produto.pausa_motivo` quando o produto está pausado em todas as lojas e uma das pausas é a trava (que mora na linha da loja). */
export const MOTIVO_EM_TODAS = 'Fora de venda em todas as lojas';

/** Onde se volta a vender (o caminho do menu, V65). */
export const ONDE_VOLTA_A_VENDER = 'Cadastros › Cardápio';

export const ehTrava = (motivo: unknown): boolean => motivo === MOTIVO_FORA_DE_VENDA;

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** O que não é um id fica de fora: quem confere o formato é a porta que recebeu, com a recusa dela. */
const soIds = (l: readonly (string | null | undefined)[]): string[] => [...new Set(l.filter((x): x is string => typeof x === 'string' && UUID.test(x)))];
const listaDeIds = (ids: readonly string[]): SQL => sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);

// ─── Os pedaços de consulta ─────────────────────────────────────────────────

/** A linha da pausa por loja é a trava? `pe` = o apelido de `produto_pausa_estoque` na consulta. */
export const sqlTrava = (pe: string): SQL =>
  sql`(${sql.raw(pe)}.pausado and ${sql.raw(pe)}.deleted_at is null and coalesce(${sql.raw(pe)}.motivo, '') = ${MOTIVO_FORA_DE_VENDA}::text)`;

/** A trava no próprio produto (empresa sem loja). `p` = o apelido de `produto`. */
export const sqlTravaNoProduto = (p: string): SQL =>
  sql`(coalesce(${sql.raw(p)}.pausado_estoque, false) and coalesce(${sql.raw(p)}.pausa_motivo, '') = ${MOTIVO_FORA_DE_VENDA}::text)`;

/**
 * Tirado de venda aqui? `p` = o apelido de `produto`. Com a loja, a dela. SEM a loja (o cardápio da rede, a 99 e a TV ligadas sem loja, a
 * planilha), em ALGUMA loja viva: ali não se sabe de que loja o produto sai, e a trava é por segurança.
 */
export const sqlForaDeVenda = (p: string, unidadeId: string | null): SQL => sql`(${sqlTravaNoProduto(p)} or exists (
  select 1 from produto_pausa_estoque trava
    join unidade loja_da_trava on loja_da_trava.id = trava.unidade_id and loja_da_trava.deleted_at is null
   where trava.tenant_id = ${sql.raw(p)}.tenant_id and trava.produto_id = ${sql.raw(p)}.id
     ${unidadeId ? sql`and trava.unidade_id = ${unidadeId}::uuid` : sql``}
     and ${sqlTrava('trava')}))`;

/** Tirado de venda em TODAS as lojas vivas (ou no próprio produto). `p` = o apelido de `produto`. */
export const sqlForaDeVendaEmTodas = (p: string): SQL => sql`(${sqlTravaNoProduto(p)} or (
  exists (select 1 from unidade lj where lj.tenant_id = ${sql.raw(p)}.tenant_id and lj.deleted_at is null)
  and not exists (
    select 1 from unidade lj
     where lj.tenant_id = ${sql.raw(p)}.tenant_id and lj.deleted_at is null
       and not exists (select 1 from produto_pausa_estoque trava
                        where trava.tenant_id = lj.tenant_id and trava.produto_id = ${sql.raw(p)}.id and trava.unidade_id = lj.id
                          and ${sqlTrava('trava')}))))`;

// ─── Ler ────────────────────────────────────────────────────────────────────

export type ProdutoForaDeVenda = { id: string; nome: string };

/**
 * A opção `o` (`complemento_opcao`, com a de origem em `origem`) É o produto `p`? Ligada a ele — a opção "informativa", sem código PDV,
 * perde a ligação no produto e a guarda na origem — ou, sem ligação nenhuma, com o código PDV dele, como na venda.
 */
const LIGACAO = sql.raw('coalesce(o.produto_ref_id, origem.produto_ref_id)');
export const COM_A_ORIGEM = sql.raw('left join opcao origem on origem.id = o.origem_opcao_id and origem.tenant_id = o.tenant_id');
export const opcaoEhOProduto = sql`(p.id = ${LIGACAO} or (${LIGACAO} is null and btrim(coalesce(o.codigo_pdv, '')) <> '' and p.codigo = btrim(o.codigo_pdv)))`;

/**
 * Do que se quer vender, os produtos tirados de venda nesta loja (nula = em alguma): o próprio, a parte FIXA do combo (o combo dentro do
 * combo também) e a opção escolhida que É o produto. Devolve o produto travado — é o nome que a pessoa precisa ler —, sem repetir.
 */
export async function foraDeVendaAqui(
  db: any,
  tenantId: string,
  unidadeId: string | null,
  produtoIds: readonly (string | null | undefined)[],
  opcaoIds: readonly (string | null | undefined)[] = [],
): Promise<ProdutoForaDeVenda[]> {
  const ids = soIds(produtoIds);
  const opcoes = soIds(opcaoIds);
  if (!ids.length && !opcoes.length) return [];
  const raizes: SQL[] = [];
  if (ids.length) raizes.push(sql`select p.id from produto p where p.tenant_id = ${tenantId}::uuid and p.id in (${listaDeIds(ids)})`);
  if (opcoes.length)
    raizes.push(sql`
      select p.id from complemento_opcao o ${COM_A_ORIGEM}
        join produto p on p.tenant_id = o.tenant_id and p.deleted_at is null and ${opcaoEhOProduto}
       where o.tenant_id = ${tenantId}::uuid and o.id in (${listaDeIds(opcoes)})`);
  const r = await db.execute(sql`
    with recursive raiz as (${sql.join(raizes, sql` union `)}), partes as (
      select id, 0 as nivel from raiz
      union
      select ci.componente_produto_id, partes.nivel + 1
        from partes
        join produto_combo_item ci on ci.combo_produto_id = partes.id and ci.tenant_id = ${tenantId}::uuid and ci.deleted_at is null
       where partes.nivel < 6
    )
    select p.id::text as id, p.nome from produto p
     where p.tenant_id = ${tenantId}::uuid and p.id in (select id from partes) and ${sqlForaDeVenda('p', unidadeId)}
     order by p.nome, p.id`);
  return linhas(r).map((x) => ({ id: String(x.id), nome: String(x.nome) }));
}

/** Todos os produtos da empresa tirados de venda nesta loja (nula = em alguma) — para quem mostra a lista inteira sem loja. */
export async function produtosForaDeVenda(db: any, tenantId: string, unidadeId: string | null): Promise<Set<string>> {
  const r = await db.execute(sql`
    select p.id::text as id from produto p where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null and ${sqlForaDeVenda('p', unidadeId)}`);
  return new Set(linhas(r).map((x) => String(x.id)));
}

/**
 * As opções do cardápio (`complemento_opcao`) que SÃO um destes produtos tirados de venda, pela mesma ligação da venda. Sem nenhum produto
 * travado não vai ao banco: é o caso de sempre.
 */
export async function opcoesDosForaDeVenda(db: any, tenantId: string, foraDeVenda: ReadonlySet<string>): Promise<Set<string>> {
  if (!foraDeVenda.size) return new Set();
  const r = await db.execute(sql`
    select o.id::text as id from complemento_opcao o ${COM_A_ORIGEM}
     where o.tenant_id = ${tenantId}::uuid and o.deleted_at is null
       and exists (select 1 from produto p where p.tenant_id = o.tenant_id and p.id in (${listaDeIds([...foraDeVenda])}) and ${opcaoEhOProduto})`);
  return new Set(linhas(r).map((x) => String(x.id)));
}

export type OndeEstaTravado = { nome: string; todas: boolean; lojas: { id: string; nome: string }[] };

/** Em que lojas cada produto está fora de venda. Só vem quem está em alguma; `todas` = nenhuma loja da empresa pode vendê-lo. */
export async function ondeEstaTravado(db: any, tenantId: string, produtoIds: readonly string[] | null = null): Promise<Map<string, OndeEstaTravado>> {
  if (produtoIds && !produtoIds.length) return new Map();
  const r = await db.execute(sql`
    select p.id::text as id, p.nome, ${sqlTravaNoProduto('p')} as no_produto,
           (select count(*)::int from unidade u where u.tenant_id = p.tenant_id and u.deleted_at is null) as lojas_vivas,
           coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'nome', u.nome) order by u.nome, u.id)
                       from produto_pausa_estoque pe
                       join unidade u on u.id = pe.unidade_id and u.deleted_at is null
                      where pe.tenant_id = p.tenant_id and pe.produto_id = p.id and ${sqlTrava('pe')}), '[]'::jsonb) as lojas
      from produto p
     where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null
       ${produtoIds ? sql`and p.id in (${listaDeIds(produtoIds)})` : sql``} and ${sqlForaDeVenda('p', null)}`);
  return new Map(
    linhas(r).map((x) => {
      const lojas = (x.lojas ?? []) as { id: string; nome: string }[];
      return [String(x.id), { nome: String(x.nome), todas: x.no_produto === true || (lojas.length > 0 && lojas.length === Number(x.lojas_vivas)), lojas }];
    }),
  );
}

// ─── Recusar ────────────────────────────────────────────────────────────────

const nomes = (l: readonly { nome: string }[]) => l.map((p) => p.nome).join(', ');

/** "na loja Centro", "nas lojas Centro, Norte" ou "em todas as lojas"; vazio na empresa sem loja cadastrada. */
export function emQueLojas(o: Pick<OndeEstaTravado, 'todas' | 'lojas'>): string {
  if (!o.lojas.length) return '';
  if (o.lojas.length === 1) return `na loja ${o.lojas[0].nome}`;
  return o.todas ? 'em todas as lojas' : `nas lojas ${o.lojas.map((l) => l.nome).join(', ')}`;
}

/** A frase de quem é da loja: o quê, onde e quem devolve. Nunca diz por que saiu de venda. */
export const fraseForaDeVenda = (travados: readonly { nome: string }[], onde = 'nesta loja'): string =>
  `${nomes(travados)}: fora de venda${onde ? ` ${onde}` : ''}. ` +
  `Quem volta a vender é o gerente ou o presidente, com o PIN, em ${ONDE_VOLTA_A_VENDER}.`;

/** A recusa de quem vende ou religa à mão. O `code` é o que a tela lê. */
export function recusaForaDeVenda(travados: readonly ProdutoForaDeVenda[], onde?: string): ConflictException {
  return new ConflictException({
    statusCode: 409,
    code: 'FORA_DE_VENDA',
    message: fraseForaDeVenda(travados, onde),
    details: { produtos: travados, onde: ONDE_VOLTA_A_VENDER },
  });
}

/** O que o CLIENTE lê no cardápio digital: sem o motivo e sem o caminho de dentro da loja. */
export const textoAoCliente = (travados: readonly ProdutoForaDeVenda[]): string =>
  `${nomes(travados)}: não está disponível no momento. Tire do pedido para continuar.`;

/** Recusa (409) o lançamento que leva um produto tirado de venda. Antes da 1ª gravação e antes de cobrar. */
export async function exigirEmVenda(
  db: any,
  tenantId: string,
  unidadeId: string | null,
  produtoIds: readonly (string | null | undefined)[],
  opcaoIds: readonly (string | null | undefined)[] = [],
): Promise<void> {
  const travados = await foraDeVendaAqui(db, tenantId, unidadeId, produtoIds, opcaoIds);
  if (travados.length) throw recusaForaDeVenda(travados);
}

/** Religar à mão com ESTA loja em uso (nula = todas) esbarra na trava? Travado só em outra loja não esbarra: a trava continua lá. */
export const travaValeAqui = (onde: OndeEstaTravado | undefined, unidadeAtual: string | null): boolean =>
  !!onde && (onde.todas || (!!unidadeAtual && onde.lojas.some((l) => l.id === unidadeAtual)));

/**
 * Recusa (409) o "voltar a vender" por outro caminho que não o PIN: reativar no canal, no estoque ou no cadastro. Travado só em outra loja,
 * devolve onde: o que se religou vale para as outras, e a resposta diz em quais ele segue fora de venda.
 */
export async function exigirQueNaoEstejaTravado(
  db: any,
  tenantId: string,
  unidadeAtual: string | null,
  produtoId: string,
): Promise<OndeEstaTravado | null> {
  if (!UUID.test(produtoId)) return null;
  const onde = (await ondeEstaTravado(db, tenantId, [produtoId])).get(produtoId.toLowerCase());
  if (onde && travaValeAqui(onde, unidadeAtual)) throw recusaForaDeVenda([{ id: produtoId, nome: onde.nome }], emQueLojas(onde));
  return onde ?? null;
}

/**
 * Recusa (409) copiar o produto, pô-lo num combo ou juntá-lo a outro enquanto ele está fora de venda em ALGUMA loja: o cadastro novo não
 * tem trava nenhuma e venderia o mesmo prato.
 */
export async function exigirLivreEmTodasAsLojas(db: any, tenantId: string, produtoIds: readonly (string | null | undefined)[]): Promise<void> {
  const travados = [...(await ondeEstaTravado(db, tenantId, soIds(produtoIds)))];
  if (!travados.length) return;
  const lojas = new Map(travados.flatMap(([, o]) => o.lojas.map((l) => [l.id, l] as const)));
  throw recusaForaDeVenda(
    travados.map(([id, o]) => ({ id, nome: o.nome })),
    emQueLojas({ todas: travados.every(([, o]) => o.todas), lojas: [...lojas.values()] }),
  );
}
