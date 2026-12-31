import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { DE_PE } from '../compras-prontas/envio/envio';
import { reservarNumeros } from '../compras-prontas/rascunhos.banco';
import { linhas, listaPg, type Executor } from './contratos.comum';
import type { QualRecado, RecadoDoContrato } from './recados.textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS RECADOS NO BANCO. Cada um é um rascunho numerado das compras (`compra_rascunho`), com a marca daqui, e uma linha em `contrato_loja_recado` que
// diz de que contrato e de que assunto ele é. O envio, a resposta que chega e o "não sei se foi" são os de lá (`compra_envio`). O índice único por
// assunto é o que não deixa o mesmo recado nascer duas vezes.

/**
 * A marca no rascunho (`compra_rascunho.dados`): o id do contrato, ou "compra" para o recado do caixa dos próximos dias. O número é um só para todas
 * as mensagens da empresa; por ela, as compras sabem que este não é delas.
 */
export const MARCA_DO_RECADO = 'contratoDaLoja';

export interface RecadoLido {
  /** O rascunho numerado. */
  id: string;
  numero: number;
  versao: number;
  lojaId: string;
  contratoId: string | null;
  qual: QualRecado;
  sobre: string;
  fornecedorId: string;
  /** O texto como o Regem o escreveu quando a pessoa abriu. O que ela mudou depois vai no envio. */
  texto: string;
  assunto: string;
  /** Há uma mensagem dele que saiu, está saindo ou não se sabe se foi. */
  dePe: boolean;
}

const ler = async (ex: Executor, onde: SQL): Promise<RecadoLido | null> => {
  const [r] = linhas(
    await ex.execute(sql`
      select c.id::text as id, c.numero, c.versao, c.unidade_id::text as "lojaId", r.contrato_id::text as "contratoId", r.qual, r.sobre, r.fornecedor_id::text as "fornecedorId",
             c.dados ->> 'texto' as texto, c.dados ->> 'assunto' as assunto,
             exists (select 1 from compra_envio e where e.rascunho_id = c.id and e.tenant_id = c.tenant_id and e.situacao = any(${`{${DE_PE.join(',')}}`}::text[])) as "dePe"
        from contrato_loja_recado r join compra_rascunho c on c.id = r.rascunho_id and c.tenant_id = r.tenant_id
       where ${onde}`),
  );
  return r ? ({ ...r, numero: Number(r.numero), versao: Number(r.versao), texto: String(r.texto ?? ''), assunto: String(r.assunto ?? ''), dePe: !!r.dePe } as RecadoLido) : null;
};

/** O recado deste rascunho numerado. */
export const lerRecado = (ex: Executor, tenantId: string, rascunhoId: string): Promise<RecadoLido | null> =>
  ler(ex, sql`r.tenant_id = ${tenantId}::uuid and r.rascunho_id = ${rascunhoId}::uuid`);

/** "Enviar 9": os recados daqui com estes números. O número é um só para todas as mensagens da empresa. */
export async function lerRecadosPelosNumeros(ex: Executor, tenantId: string, numeros: readonly number[]): Promise<RecadoLido[]> {
  const L: RecadoLido[] = [];
  for (const n of numeros) {
    const r = await ler(ex, sql`r.tenant_id = ${tenantId}::uuid and c.numero = ${n}::int`);
    if (r) L.push(r);
  }
  return L;
}

export interface Assunto {
  /** Nulo: o recado de uma compra do caixa. */
  contratoId: string | null;
  qual: QualRecado;
  sobre: string;
  fornecedorId: string;
}
/** O recado deste assunto, se alguém já o abriu. */
export const lerDoAssunto = (ex: Executor, tenantId: string, a: Assunto): Promise<RecadoLido | null> =>
  ler(
    ex,
    sql`r.tenant_id = ${tenantId}::uuid and r.qual = ${a.qual} and r.sobre = ${a.sobre} and r.fornecedor_id = ${a.fornecedorId}::uuid
        and ${a.contratoId ? sql`r.contrato_id = ${a.contratoId}::uuid` : sql`r.contrato_id is null`}`,
  );

/**
 * O recado com o número dele: nasce na primeira vez que alguém o abre, e fica sendo o deste assunto. O texto que mudou desde então (chegou outra queda,
 * o seguro passou a cobrir mais) entra no lugar do antigo, com a versão nova; com a mensagem de pé, nada muda.
 */
export async function deixarPronto(tx: Executor, tenantId: string, lojaId: string, a: Assunto, dito: { texto: string; assunto: string }, agora: Date): Promise<RecadoLido> {
  const ja = await lerDoAssunto(tx, tenantId, a);
  const em = agora.toISOString();
  if (ja) {
    if (ja.dePe || (ja.texto === dito.texto && ja.assunto === dito.assunto)) return ja;
    await tx.execute(sql`
      update compra_rascunho set dados = dados || ${JSON.stringify(dito)}::jsonb, versao = versao + 1, conta_em = ${em}::timestamptz
       where id = ${ja.id}::uuid and tenant_id = ${tenantId}::uuid`);
    return { ...ja, ...dito, versao: ja.versao + 1 };
  }
  const id = randomUUID();
  const numero = await reservarNumeros(tx, tenantId, 1);
  const dados = { [MARCA_DO_RECADO]: a.contratoId ?? 'compra', ...dito };
  await tx.execute(sql`
    insert into compra_rascunho (id, tenant_id, unidade_id, fornecedor_id, tipo, numero, dados, conta_em, criado_em)
    values (${id}::uuid, ${tenantId}::uuid, ${lojaId}::uuid, ${a.fornecedorId}::uuid, 'cotacao', ${numero}, ${JSON.stringify(dados)}::jsonb, ${em}::timestamptz, ${em}::timestamptz)`);
  await tx.execute(sql`
    insert into contrato_loja_recado (tenant_id, contrato_id, qual, sobre, fornecedor_id, rascunho_id)
    values (${tenantId}::uuid, ${a.contratoId}::uuid, ${a.qual}, ${a.sobre}, ${a.fornecedorId}::uuid, ${id}::uuid)`);
  return { id, numero, versao: 1, lojaId, ...a, ...dito, dePe: false };
}

// ─── O que já saiu ─────────────────────────────────────────────────────────────────────

export interface RecadoMandado {
  contratoId: string;
  qual: RecadoDoContrato;
  sobre: string;
  em: Date;
  respondidoEm: Date | null;
  /** A resposta chegou pelo WhatsApp da loja, e ninguém disse ainda que a viu. */
  porMensagem: boolean;
}
/** O último recado de cada tipo que foi, em cada contrato. */
export async function lerMandados(ex: Executor, tenantId: string, contratos: readonly string[]): Promise<RecadoMandado[]> {
  if (!contratos.length) return [];
  const L = linhas(
    await ex.execute(sql`
      select distinct on (r.contrato_id, r.qual) r.contrato_id::text as "contratoId", r.qual, r.sobre, e.reservado_em as em, e.respondido_em as respondido,
             exists (select 1 from jsonb_array_elements(e.respostas) x where x ->> 'quem' is null)
             and not exists (select 1 from jsonb_array_elements(e.respostas) x where x ->> 'quem' is not null) as "porMensagem"
        from contrato_loja_recado r join compra_envio e on e.rascunho_id = r.rascunho_id and e.tenant_id = r.tenant_id and e.situacao = 'mandado'
       where r.tenant_id = ${tenantId}::uuid and r.contrato_id = any(${listaPg(contratos)}::uuid[])
       order by r.contrato_id, r.qual, e.reservado_em desc, e.id`),
  );
  return L.map((l) => ({ contratoId: l.contratoId, qual: l.qual, sobre: String(l.sobre), em: new Date(l.em), respondidoEm: l.respondido ? new Date(l.respondido) : null, porMensagem: !!l.porMensagem }));
}

const ULTIMOS = 12;
/** Os recados deste contrato que alguém já mandou, ou tentou mandar: do mais novo para o mais antigo. */
export async function lerDoContrato(ex: Executor, tenantId: string, contratoId: string): Promise<{ rascunhoId: string; qual: RecadoDoContrato; sobre: string }[]> {
  return linhas(
    await ex.execute(sql`
      select r.rascunho_id::text as "rascunhoId", r.qual, r.sobre from contrato_loja_recado r
       where r.tenant_id = ${tenantId}::uuid and r.contrato_id = ${contratoId}::uuid and exists (select 1 from compra_envio e where e.rascunho_id = r.rascunho_id and e.tenant_id = r.tenant_id)
       order by r.criado_em desc, r.id limit ${ULTIMOS}`),
  );
}
