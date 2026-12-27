import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { linhas, listaPg, sqlInstante, type Executor, type Loja } from './compras-prontas.comum';
import { marcasDe } from './insumos-da-loja.leitura';
import { entregaDe, totalDasLinhas, type ContaGuardada, type LinhaDoRascunho, type Plano, type RascunhoAberto } from './pedidos-prontos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS RASCUNHOS NO BANCO (`compra_rascunho` e as linhas dele): só ler e gravar. A regra do que fazer com cada um é de `pedidos-prontos.ts`.
// Quem grava já está na vez da loja (`naVezDaLoja`).

const dia = (c: SQL): SQL => sql`to_char(${c}, 'YYYY-MM-DD')`;
const hora = (c: SQL): SQL => sql`to_char(${c}, 'HH24:MI')`;

const COLUNAS = sql`
  r.id::text as id, r.numero, r.versao, r.situacao, r.fornecedor_id::text as fornecedor_id, ${dia(sql`r.entrega_em`)} as entrega_em,
  ${hora(sql`r.entrega_as`)} as entrega_as, ${dia(sql`r.seguinte_em`)} as seguinte_em, ${dia(sql`r.limite_dia`)} as limite_dia,
  ${hora(sql`r.limite_hora`)} as limite_hora, r.mexido_em is not null as mexido,
  exists (select 1 from compra_envio e where e.rascunho_id = r.id and e.situacao in ('mandando', 'mandado', 'nao_sei')) as preso`;

const montar = (r: any): Omit<RascunhoAberto, 'linhas'> => ({
  id: r.id,
  numero: Number(r.numero),
  versao: Number(r.versao),
  fornecedorId: r.fornecedor_id,
  entregaEm: r.entrega_em,
  entregaAs: r.entrega_as ?? null,
  seguinteEm: r.seguinte_em,
  limiteDia: r.limite_dia,
  limiteHora: r.limite_hora ?? null,
  mexido: !!r.mexido,
  preso: !!r.preso,
});

// ─── Ler ─────────────────────────────────────────────────────────────────────

/** A linha, com o nome e as marcas que o insumo tem agora no cadastro. */
export type LinhaLida = LinhaDoRascunho & { nome: string; marcas: string[] };

/** As linhas de cada rascunho, pelo id dele, na ordem do nome. */
async function lerLinhas(ex: Executor, tenantId: string, rascunhos: readonly string[]): Promise<Map<string, LinhaLida[]>> {
  const mapa = new Map<string, LinhaLida[]>(rascunhos.map((id) => [id, []]));
  if (!rascunhos.length) return mapa;
  const lidas = linhas(
    await ex.execute(sql`
      select x.rascunho_id::text as rascunho, x.item_id::text as item, coalesce(nullif(btrim(i.nome_comercial), ''), i.nome) as nome, i.marcas,
             x.embalagens::float8 as embalagens, x.quantidade::float8 as quantidade, x.embalagens_da_conta::float8 as da_conta, x.preco_centavos, x.marca,
             x.conta, ${sqlInstante(sql`x.mexido_em`)} as mexido_em, x.mexido_por_nome
        from compra_rascunho_item x join item_estoque i on i.id = x.item_id and i.tenant_id = x.tenant_id
       where x.tenant_id = ${tenantId}::uuid and x.rascunho_id = any(${listaPg(rascunhos)}::uuid[])
       order by lower(coalesce(nullif(btrim(i.nome_comercial), ''), i.nome)), x.item_id`),
  );
  for (const l of lidas)
    mapa.get(l.rascunho)?.push({
      itemId: String(l.item),
      nome: String(l.nome ?? ''),
      marcas: marcasDe(l.marcas),
      embalagens: Number(l.embalagens),
      quantidade: Number(l.quantidade),
      embalagensDaConta: Number(l.da_conta),
      precoCentavos: l.preco_centavos === null ? null : Number(l.preco_centavos),
      marca: l.marca ?? null,
      conta: l.conta as ContaGuardada,
      mexidoEm: l.mexido_em ?? null,
      mexidoPorNome: l.mexido_por_nome ?? null,
    });
  return mapa;
}

/** Os pedidos abertos da loja, travados até o fim da transação. */
export async function lerRascunhosAbertos(tx: Executor, tenantId: string, lojaId: string): Promise<RascunhoAberto[]> {
  const lidos = linhas(
    await tx.execute(sql`
      select ${COLUNAS} from compra_rascunho r
       where r.tenant_id = ${tenantId}::uuid and r.unidade_id = ${lojaId}::uuid and r.tipo = 'pedido' and r.situacao = 'aberto'
       order by r.id for update`),
  );
  const dele = await lerLinhas(tx, tenantId, lidos.map((r) => r.id));
  return lidos.map((r) => ({ ...montar(r), linhas: dele.get(r.id) ?? [] }));
}

export type Quem = { id: string | null; nome: string | null };
export const quemE = (u: Pick<AuthUser, 'colaboradorId' | 'nome'>): Quem => ({ id: u.colaboradorId ?? null, nome: u.nome ?? null });

/** O rascunho com tudo o que a tela mostra, em qualquer situação. */
export type RascunhoLido = Omit<RascunhoAberto, 'linhas'> & {
  situacao: string;
  loja: { id: string; nome: string };
  fornecedor: { id: string; nome: string; contato: string | null; telefone: string | null; email: string | null };
  totalCentavos: number;
  contaEm: string;
  mexidoEm: string | null;
  mexidoPorNome: string | null;
  /** Passa do teto, e quem não pode mandar pediu ao presidente. */
  pediu: { em: string; nome: string | null } | null;
  fechadoEm: string | null;
  fechadoPorNome: string | null;
  /** O pedido em Estoque › Pedidos que nasceu dele, enquanto existir: excluído, volta nulo. */
  listaId: string | null;
  linhas: LinhaLida[];
};

/** Os abertos das lojas, o que vence primeiro na frente; com `so`, este, em qualquer situação. `travar`: até o fim da transação. */
export async function lerRascunhos(ex: Executor, tenantId: string, lojas: readonly Loja[], so?: string, travar = false): Promise<RascunhoLido[]> {
  if (!lojas.length) return [];
  const lidos = linhas(
    await ex.execute(sql`
      select ${COLUNAS}, r.unidade_id::text as loja, f.nome as fornecedor, f.contato, f.telefone, f.email, r.total_centavos,
             ${sqlInstante(sql`r.conta_em`)} as conta_em, ${sqlInstante(sql`r.mexido_em`)} as mexido_em, r.mexido_por_nome,
             ${sqlInstante(sql`r.pediu_em`)} as pediu_em, r.pediu_por_nome, ${sqlInstante(sql`r.fechado_em`)} as fechado_em, r.fechado_por_nome,
             l.id::text as lista_id
        from compra_rascunho r join fornecedor f on f.id = r.fornecedor_id and f.tenant_id = r.tenant_id
        left join compra_lista l on l.id = r.compra_lista_id and l.tenant_id = r.tenant_id and l.deleted_at is null
       where r.tenant_id = ${tenantId}::uuid and r.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]) and r.tipo = 'pedido'
         and ${so ? sql`r.id = ${so}::uuid` : sql`r.situacao = 'aberto'`}
       order by r.limite_dia, r.limite_hora nulls last, r.numero ${travar ? sql`for update of r` : sql``}`),
  );
  const dele = await lerLinhas(ex, tenantId, lidos.map((r) => r.id));
  return lidos.map((r) => ({
    ...montar(r),
    situacao: r.situacao,
    loja: { id: r.loja, nome: lojas.find((l) => l.id === r.loja)?.nome ?? '' },
    fornecedor: { id: r.fornecedor_id, nome: String(r.fornecedor ?? ''), contato: r.contato ?? null, telefone: r.telefone ?? null, email: r.email ?? null },
    totalCentavos: Number(r.total_centavos),
    contaEm: r.conta_em,
    mexidoEm: r.mexido_em ?? null,
    mexidoPorNome: r.mexido_por_nome ?? null,
    pediu: r.pediu_em ? { em: r.pediu_em, nome: r.pediu_por_nome ?? null } : null,
    fechadoEm: r.fechado_em ?? null,
    fechadoPorNome: r.fechado_por_nome ?? null,
    listaId: r.lista_id ?? null,
    linhas: dele.get(r.id) ?? [],
  }));
}

/**
 * As entregas que já têm resposta: o rascunho virou pedido (e o pedido segue de pé: excluído, a conta volta a valer), foi enviado, ou a
 * pessoa disse que não pede desta vez.
 */
export async function lerResolvidas(tx: Executor, tenantId: string, lojaId: string, hoje: string): Promise<Set<string>> {
  const lidas = linhas(
    await tx.execute(sql`
      select r.fornecedor_id::text as fornecedor_id, ${dia(sql`r.entrega_em`)} as entrega_em
        from compra_rascunho r
        left join compra_lista l on l.id = r.compra_lista_id and l.tenant_id = r.tenant_id and l.deleted_at is null
       where r.tenant_id = ${tenantId}::uuid and r.unidade_id = ${lojaId}::uuid and r.tipo = 'pedido' and r.entrega_em >= ${hoje}::date
         and (r.situacao = 'enviado' or (r.situacao = 'virou_pedido' and l.id is not null) or (r.situacao = 'descartado' and r.fechado_por is not null))`),
  );
  return new Set(lidas.map((r) => entregaDe(r.fornecedor_id, r.entrega_em)));
}

// ─── Gravar ──────────────────────────────────────────────────────────────────

/** Reserva `quantos` números seguidos da empresa e devolve o primeiro. Nunca voltam a ser usados. */
export async function reservarNumeros(tx: Executor, tenantId: string, quantos: number): Promise<number> {
  const [r] = linhas(
    await tx.execute(sql`
      insert into compra_ajuste as a (tenant_id, ultimo_numero) values (${tenantId}::uuid, ${quantos}::int)
      on conflict (tenant_id) do update set ultimo_numero = a.ultimo_numero + excluded.ultimo_numero
      returning a.ultimo_numero`),
  );
  return Number(r.ultimo_numero) - quantos + 1;
}

/** Fecha os rascunhos. A linha dele deixa de segurar o insumo (`vale`), e o que a pessoa viu continua guardado. */
export async function fecharRascunhos(
  tx: Executor, tenantId: string, fechar: readonly { id: string; situacao: string; listaId?: string }[], agora: Date, quem: Quem = { id: null, nome: null },
): Promise<void> {
  if (!fechar.length) return;
  await tx.execute(sql`
    update compra_rascunho r
       set situacao = f.situacao, compra_lista_id = coalesce(f."listaId", r.compra_lista_id), fechado_em = ${agora.toISOString()}::timestamptz,
           fechado_por = ${quem.id}::uuid, fechado_por_nome = ${quem.nome}::text
      from jsonb_to_recordset(${JSON.stringify(fechar)}::jsonb) as f(id uuid, situacao text, "listaId" uuid)
     where r.id = f.id and r.tenant_id = ${tenantId}::uuid`);
  await tx.execute(sql`
    update compra_rascunho_item set vale = false
     where tenant_id = ${tenantId}::uuid and rascunho_id = any(${listaPg(fechar.map((f) => f.id))}::uuid[]) and vale`);
}

/** A marca que a pessoa escolheu ao mandar: o pedido que nasce depois do envio lê daqui. */
export async function gravarMarcas(tx: Executor, tenantId: string, rascunhoId: string, marcas: ReadonlyMap<string, string>): Promise<void> {
  if (!marcas.size) return;
  await tx.execute(sql`
    update compra_rascunho_item x set marca = m.marca
      from jsonb_to_recordset(${JSON.stringify([...marcas].map(([item, marca]) => ({ item, marca })))}::jsonb) as m(item uuid, marca text)
     where x.rascunho_id = ${rascunhoId}::uuid and x.tenant_id = ${tenantId}::uuid and x.item_id = m.item`);
}

/** Quem não pode mandar pediu ao presidente. Quem pediu primeiro fica. */
export async function gravarQuemPediu(tx: Executor, tenantId: string, rascunhoId: string, agora: Date, quem: Quem): Promise<void> {
  await tx.execute(sql`
    update compra_rascunho set pediu_em = ${agora.toISOString()}::timestamptz, pediu_por = ${quem.id}::uuid, pediu_por_nome = ${quem.nome}::text
     where id = ${rascunhoId}::uuid and tenant_id = ${tenantId}::uuid and pediu_em is null`);
}

/** Troca as linhas dos rascunhos por estas. Primeiro saem as de todos: o insumo que mudou de fornecedor não esbarra no índice. */
async function trocarLinhas(
  tx: Executor, tenantId: string, lojaId: string, rascunhos: readonly string[], novas: readonly (LinhaDoRascunho & { rascunho: string })[],
): Promise<void> {
  await tx.execute(sql`delete from compra_rascunho_item where tenant_id = ${tenantId}::uuid and rascunho_id = any(${listaPg(rascunhos)}::uuid[])`);
  await tx.execute(sql`
    insert into compra_rascunho_item (rascunho_id, item_id, tenant_id, unidade_id, embalagens, quantidade, embalagens_da_conta, preco_centavos, marca, conta,
                                      mexido_em, mexido_por_nome)
    select l.rascunho, l."itemId", ${tenantId}::uuid, ${lojaId}::uuid, l.embalagens, l.quantidade, l."embalagensDaConta", l."precoCentavos", l.marca, l.conta,
           l."mexidoEm", l."mexidoPorNome"
      from jsonb_to_recordset(${JSON.stringify(novas)}::jsonb)
        as l(rascunho uuid, "itemId" uuid, embalagens numeric, quantidade numeric, "embalagensDaConta" numeric, "precoCentavos" bigint, marca text, conta jsonb,
             "mexidoEm" timestamptz, "mexidoPorNome" text)`);
}

/** Aplica o plano inteiro da loja. Devolve o id e o número dos rascunhos novos. */
export async function gravarPlano(tx: Executor, tenantId: string, lojaId: string, plano: Plano, agora: Date): Promise<{ id: string; numero: number }[]> {
  await fecharRascunhos(tx, tenantId, plano.fechar, agora);
  if (!plano.gravar.length) return [];
  const em = agora.toISOString();
  const novos = plano.gravar.filter((g) => !g.id).length;
  let numero = novos ? await reservarNumeros(tx, tenantId, novos) : 0;
  const cabecalhos = plano.gravar.map((g) => ({
    id: g.id ?? randomUUID(), numero: g.id ? null : numero++, fornecedor: g.fornecedorId, versao: g.versao, total: g.totalCentavos,
    chega: g.quando.chega, as: g.entregaAs, volta: g.quando.volta, dia: g.quando.limiteDia, hora: g.quando.limiteHora,
  }));
  const lidos = sql`jsonb_to_recordset(${JSON.stringify(cabecalhos)}::jsonb)
    as g(id uuid, numero int, fornecedor uuid, versao int, total bigint, chega date, "as" time, volta date, dia date, hora time)`;
  await tx.execute(sql`
    update compra_rascunho r
       set versao = g.versao, entrega_em = g.chega, entrega_as = g."as", seguinte_em = g.volta, limite_dia = g.dia, limite_hora = g.hora,
           total_centavos = g.total, conta_em = ${em}::timestamptz
      from ${lidos} where r.id = g.id and g.numero is null and r.tenant_id = ${tenantId}::uuid`);
  await tx.execute(sql`
    insert into compra_rascunho (id, tenant_id, unidade_id, fornecedor_id, numero, versao, entrega_em, entrega_as, seguinte_em, limite_dia, limite_hora,
                                 total_centavos, conta_em, criado_em)
    select g.id, ${tenantId}::uuid, ${lojaId}::uuid, g.fornecedor, g.numero, g.versao, g.chega, g."as", g.volta, g.dia, g.hora, g.total,
           ${em}::timestamptz, ${em}::timestamptz
      from ${lidos} where g.numero is not null`);
  await trocarLinhas(tx, tenantId, lojaId, cabecalhos.map((c) => c.id), plano.gravar.flatMap((g, i) => g.linhas.map((l) => ({ ...l, rascunho: cabecalhos[i].id }))));
  return cabecalhos.flatMap((c) => (c.numero === null ? [] : [{ id: c.id, numero: c.numero }]));
}

/** O que a pessoa mudou, ou desfez (`quem` nulo): a versão sobe, e com `quem` a conta não passa mais por cima. */
export async function gravarMudanca(
  tx: Executor, tenantId: string, lojaId: string, r: { id: string; linhas: readonly LinhaDoRascunho[]; totalCentavos: number }, agora: Date, quem: Quem | null,
): Promise<void> {
  await tx.execute(sql`
    update compra_rascunho
       set versao = versao + 1, total_centavos = ${r.totalCentavos}::bigint, mexido_em = ${quem ? agora.toISOString() : null}::timestamptz,
           mexido_por = ${quem?.id ?? null}::uuid, mexido_por_nome = ${quem?.nome ?? null}::text
     where id = ${r.id}::uuid and tenant_id = ${tenantId}::uuid`);
  await trocarLinhas(tx, tenantId, lojaId, [r.id], r.linhas.map((l) => ({ ...l, rascunho: r.id })));
}

/** O rascunho novo que nasce de uma cotação já é da pessoa: a conta não passa por cima. */
export async function marcarDaCotacao(tx: Executor, tenantId: string, id: string, cotacaoId: string, agora: Date, quem: Quem): Promise<void> {
  await tx.execute(sql`
    update compra_rascunho
       set cotacao_id = ${cotacaoId}::uuid, mexido_em = ${agora.toISOString()}::timestamptz, mexido_por = ${quem.id}::uuid, mexido_por_nome = ${quem.nome}::text
     where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`);
}

/** O insumo vai em outro pedido, e sai deste. Quem mexeu nele, se alguém mexeu, continua dito; sem mais nada a pedir, ele se fecha. */
export async function tirarInsumo(tx: Executor, tenantId: string, r: RascunhoAberto, itemId: string, agora: Date): Promise<void> {
  const ficam = r.linhas.filter((l) => l.itemId !== itemId);
  await tx.execute(sql`
    delete from compra_rascunho_item where tenant_id = ${tenantId}::uuid and rascunho_id = ${r.id}::uuid and item_id = ${itemId}::uuid`);
  await tx.execute(sql`
    update compra_rascunho set versao = versao + 1, total_centavos = ${totalDasLinhas(ficam)}::bigint where id = ${r.id}::uuid and tenant_id = ${tenantId}::uuid`);
  if (!ficam.some((l) => l.embalagens > 0)) await fecharRascunhos(tx, tenantId, [{ id: r.id, situacao: 'sem_itens' }], agora);
}
