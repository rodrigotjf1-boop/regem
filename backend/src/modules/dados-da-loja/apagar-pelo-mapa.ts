import { SQL, sql } from 'drizzle-orm';
import { PedidoEmAndamentoError, Pessoa, chaveDePessoa, linhas, sqlMesmoTelefone, sqlPedidoEmAndamento, uuids } from './a-pessoa';
import { LinhaDoMapa, Meio } from './mapa-dos-dados';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O MOTOR DO APAGAR (CD1): executa as linhas do mapa (`mapa-dos-dados.ts`) sobre a pessoa achada (`a-pessoa.ts`), na ordem do mapa e na
// transação de quem chama. A porta é a `esquecerCliente`; aqui não há regra de quem pode nem de quando.
//
// Um PEDIDO EM ANDAMENTO segura TUDO: a linha dos pedidos é a primeira do mapa e pula o que está em andamento; se algum ficou para trás, o
// erro sobe antes de qualquer outra tabela, e a transação inteira volta. Nada muda.

const textos = (ids: readonly string[]): SQL => sql`${`{${ids.join(',')}}`}::text[]`;

/** O id da linha é um dos dela: a coluna, ou o campo de um jsonb (`dados->>'pedidoId'`), que se compara como texto. */
const umDos = (onde: string, ids: readonly string[]): SQL | null =>
  ids.length ? sql`(${sql.raw(onde)}) = any(${onde.includes('->>') ? textos(ids) : uuids(ids)})` : null;

/** O PAPEL do pedido de outra pessoa que leva o telefone dela também sai: o texto da via não se corrige. */
const PAPEL = new Set(['impressao_job', 'edge_comando']);

/** A condição da linha do mapa para esta pessoa; `null` = nada dela pode estar ali. Quem conta e quem apaga usam a mesma. */
export function condicaoDaLinha(l: LinhaDoMapa, p: Pessoa): SQL | null {
  const papel = PAPEL.has(l.tabela);
  const partes = (Object.entries(l.achar ?? {}) as [Meio, string][]).map(([meio, onde]) => {
    switch (meio) {
      case 'cadastro':
        return umDos(onde, p.clientes);
      case 'candidato':
        return umDos(onde, p.candidatos);
      case 'pedido':
        return umDos(onde, papel ? [...p.pedidos, ...p.emOutros] : p.pedidos);
      case 'comanda':
        return umDos(onde, papel ? [...p.comandas, ...p.comandasDeOutros] : p.comandas);
      case 'cozinha':
        return umDos(onde, p.cozinha);
      case 'telefone':
        return p.chave ? sqlMesmoTelefone(sql.raw(onde), p.chave) : null;
      case 'chave':
        return p.chave ? sql`${sql.raw(onde)} = ${p.chave}` : null;
      case 'conversa':
        return p.chave
          ? sql`(split_part(${sql.raw(onde)}, ':', 1) = ${p.tenantId} and ${sqlMesmoTelefone(sql`split_part(${sql.raw(onde)}, ':', 2)`, p.chave)})`
          : null;
    }
  });
  const valem = partes.filter((x): x is SQL => !!x);
  return valem.length ? sql`(${sql.join(valem, sql` or `)})` : null;
}

/** As que existem neste banco: o servidor da loja não tem as tabelas que são só da nuvem. */
async function asQueExistem(tx: any, tabelas: readonly string[]): Promise<Set<string>> {
  const r = linhas(await tx.execute(sql`select t from unnest(${textos(tabelas)}) as t where to_regclass(t) is not null`));
  return new Set(r.map((l) => l.t));
}

const oQueLimpa = (l: LinhaDoMapa): SQL =>
  sql.join(Object.entries(l.limpar ?? {}).map(([coluna, valor]) => sql`${sql.raw(coluna)} = ${sql.raw(valor)}`), sql`, `);

const quantas = (r: any): number => Number(r?.rowCount ?? 0);

/** Os pedidos dela perdem a pessoa; o de outro cadastro perde só o telefone dela. Algum em andamento: nada muda. */
async function osPedidos(tx: any, l: LinhaDoMapa, p: Pessoa): Promise<number> {
  const daEmpresa = sql`tenant_id = ${p.tenantId}::uuid`;
  const naoAnda = sql`not ${sqlPedidoEmAndamento('pedido_externo')}`;
  const n = p.pedidos.length
    ? quantas(await tx.execute(sql`update pedido_externo set ${oQueLimpa(l)} where ${daEmpresa} and id = any(${uuids(p.pedidos)}) and ${naoAnda}`))
    : 0;
  if (n < p.pedidos.length) throw new PedidoEmAndamentoError();
  if (p.emOutros.length && p.chave) {
    const semODela = (c: string) => sql`${sql.raw(c)} = case when ${sqlMesmoTelefone(sql.raw(c), p.chave!)} then null else ${sql.raw(c)} end`;
    // O que o canal mandou repete o telefone: sai junto, só quando o número está nele.
    const outros = quantas(await tx.execute(sql`
      update pedido_externo set ${semODela('cliente_telefone')}, ${semODela('cliente_telefone2')},
             raw = case when regexp_replace(raw::text, '[^0-9]', '', 'g') like ${`%${p.chave.slice(-8)}%`} then null else raw end, updated_at = now()
       where ${daEmpresa} and id = any(${uuids(p.emOutros)}) and ${naoAnda}`));
    if (outros < p.emOutros.length) throw new PedidoEmAndamentoError();
  }
  return n;
}

/**
 * O PEDIDO DE DADOS ainda aberto só se fecha quando não sobra nada dela na empresa: quem excluiu a conta no cardápio pode ter uma ficha de
 * vaga, e quem teve a ficha apagada pode ser cliente. Sobrando, ele segue aberto e com o nome, ligado ao que sobrou.
 */
async function osQueSeguemAbertos(tx: any, dela: SQL, p: Pessoa): Promise<void> {
  const abertos = sql`${dela} and feito_em is null and quer <> 'gravacao'`;
  if (!linhas(await tx.execute(sql`select 1 from dados_pedido where ${abertos} limit 1`)).length) return;
  const daEmpresa = sql`tenant_id = ${p.tenantId}::uuid`;
  const telefones = linhas(await tx.execute(sql`
    select telefone from cliente where ${daEmpresa} and id = any(${uuids(p.clientes)})
    union all select telefone from candidato where ${daEmpresa} and id = any(${uuids(p.candidatos)})`));
  const chave = telefones.map((t) => chaveDePessoa(t.telefone)).find(Boolean);
  if (!chave) return;
  const outro = async (tabela: 'cliente' | 'candidato', menos: string[]): Promise<string | null> =>
    linhas(await tx.execute(sql`
      select id::text as id from ${sql.raw(tabela)}
       where ${daEmpresa} and ${sqlMesmoTelefone(sql.raw('telefone'), chave)} and id <> all(${uuids(menos)}) order by id limit 1`))[0]?.id ?? null;
  const cliente = await outro('cliente', p.clientes);
  const candidato = cliente ? null : await outro('candidato', p.candidatos);
  if (!cliente && !candidato) return;
  await tx.execute(sql`
    update dados_pedido set cliente_id = ${cliente}::uuid, candidato_id = ${candidato}::uuid, versao = versao + 1, atualizado_em = now() where ${abertos}`);
}

async function umaLinha(tx: any, l: LinhaDoMapa, onde: SQL, p: Pessoa): Promise<number> {
  const tabela = sql.raw(l.tabela);
  const dela = sql`tenant_id = ${p.tenantId}::uuid and ${onde}`;
  if (l.tabela === 'dados_pedido') await osQueSeguemAbertos(tx, dela, p);
  // O cupom que só ela usava sai do ar ANTES de perder a regra: sem a regra, ele valeria para qualquer um.
  if (l.tabela === 'cupom_regra') {
    await tx.execute(sql`
      update cupom set ativo = false, updated_at = now()
       where tenant_id = ${p.tenantId}::uuid and ativo and id in (select cupom_id from cupom_regra where ${dela})`);
  }
  // O uso do cupom só desce à loja quando a linha NASCE: a mesma sai e volta, sem a pessoa. A contagem de usos do cupom não muda.
  if (l.tabela === 'cupom_uso') {
    return quantas(await tx.execute(sql`
      with velha as (delete from cupom_uso where ${dela} returning tenant_id, cupom_id, pedido_id, usado_em)
      insert into cupom_uso (tenant_id, cupom_id, pedido_id, usado_em, created_at)
      select tenant_id, cupom_id, pedido_id, usado_em, clock_timestamp() from velha`));
  }
  if (l.destino === 'sem_nome') return quantas(await tx.execute(sql`update ${tabela} set ${oQueLimpa(l)} where ${dela}`));
  if (l.tabela !== 'cliente') return quantas(await tx.execute(sql`delete from ${tabela} where ${dela}`));
  try {
    // Num savepoint: a recusa esperada (um pedido que chegou ligado ao cadastro) não confunde o erro da transação.
    return quantas(await tx.transaction((sp: any) => sp.execute(sql`delete from cliente where ${dela}`)));
  } catch (e: any) {
    if (e?.code === '23503' || e?.cause?.code === '23503') throw new PedidoEmAndamentoError();
    throw e;
  }
}

/** Executa as linhas, na ordem, na transação `tx`. Devolve quantas linhas de cada tabela mudaram (só as que mudaram). */
export async function apagarPeloMapa(tx: any, p: Pessoa, doMapa: readonly LinhaDoMapa[]): Promise<Record<string, number>> {
  const existem = await asQueExistem(tx, doMapa.map((l) => l.tabela));
  const mudou: Record<string, number> = {};
  for (const l of doMapa) {
    if (!existem.has(l.tabela)) continue;
    const onde = condicaoDaLinha(l, p);
    const n = l.tabela === 'pedido_externo' ? await osPedidos(tx, l, p) : onde ? await umaLinha(tx, l, onde, p) : 0;
    if (n) mudou[l.tabela] = n;
  }
  return mudou;
}
