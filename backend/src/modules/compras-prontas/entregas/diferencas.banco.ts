import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import type { Conversao } from '../../../common/conversao-unidade';
import { lerDivergencia, type Divergencia } from '../../../common/divergencia';
import { linhas, listaPg, sqlInstante, type Executor } from '../compras-prontas.comum';
import { sqlConversoes } from '../insumos-da-loja.leitura';
import { embalagemDaCompra } from '../quanto-pedir';
import { fecharRascunhos, reservarNumeros, type Quem } from '../rascunhos.banco';
import type { Resposta } from '../envio/envio.banco';
import type { SituacaoGravada } from '../envio/envio';
import type { Medida } from './diferenca.textos';
import type { RespostaLida } from './diferenca';
import { fechaSozinha, type CobrancaAberta, type Conta, type Guardada, type Mudou, type Origem, type Plano, type PlanoDaCobranca, type Retrato } from './diferencas.plano';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS DIFERENÇAS NO BANCO (`compra_diferenca`) e as cobranças prontas (`compra_rascunho`, tipo 'cobranca'): só ler e gravar. O que nasce, muda e
// some é de `diferencas.plano.ts`; quem grava já está na vez da loja (`naVezDaLoja`).

const dia = (c: SQL): SQL => sql`to_char(${c}, 'YYYY-MM-DD')`;
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

const COLUNAS = sql`
  d.id::text as id, d.unidade_id::text as loja, d.fornecedor_id::text as fornecedor_id, d.item_id::text as item_id, d.origem, d.documento_id::text as documento_id,
  d.linha_id::text as linha_id, ${dia(sql`d.dia`)} as dia, d.nota_ref, d.motivo, d.pedido::float8 as pedido, d.chegou::float8 as chegou, d.custo::float8 as custo,
  ${dia(sql`d.validade`)} as validade, d.foto_ref, d.nota::float8 as nota, d.nota_de, d.nao_serve::float8 as nao_serve, d.preco_dito, d.fornecedor_dito, d.foto_dita,
  d.quantidade::float8 as quantidade, d.valor_centavos, d.falta, d.mudou, d.acertada_como, d.versao`;

const montarRetrato = (d: any): Retrato & Conta & { id: string; linhaId: string; origem: Origem; documentoId: string; mudou: Mudou | null } => ({
  id: d.id, linhaId: d.linha_id, origem: d.origem, documentoId: d.documento_id, fornecedorId: d.fornecedor_id ?? null, itemId: d.item_id, dia: d.dia,
  notaRef: d.nota_ref ?? null, motivo: lerDivergencia(d.motivo), pedido: num(d.pedido), chegou: Number(d.chegou), custo: num(d.custo), validade: d.validade ?? null,
  fotoRef: d.foto_ref ?? null, nota: num(d.nota), notaDe: d.nota_de ?? null, naoServe: num(d.nao_serve), precoDito: !!d.preco_dito,
  fornecedorDito: !!d.fornecedor_dito, fotoDita: !!d.foto_dita, quantidade: num(d.quantidade),
  valorCentavos: num(d.valor_centavos), falta: d.falta ?? null, mudou: (d.mudou ?? null) as Mudou | null,
});

/** A mensagem dela está saindo, foi, ou não se sabe se foi. */
const COM_ENVIO = sql`exists (select 1 from compra_envio e where e.rascunho_id in (d.rascunho_id, d.cobranca_id) and e.tenant_id = d.tenant_id
                                 and e.situacao in ('mandando', 'mandado', 'nao_sei'))`;

/** As da loja que ainda podem mudar: as abertas, e as acertadas de pouco tempo (o recebimento corrigido pode reabrir a que se fechou sozinha). */
export async function lerGuardadas(ex: Executor, tenantId: string, lojaId: string, desde: string): Promise<Guardada[]> {
  return linhas(
    await ex.execute(sql`
      select ${COLUNAS}, (d.falou_em is not null or d.resposta_lida_em is not null or d.acertada_como in ('abatida', 'pessoa') or ${COM_ENVIO}) as presa
        from compra_diferenca d
       where d.tenant_id = ${tenantId}::uuid and d.unidade_id = ${lojaId}::uuid
         and (d.acertada_em is null or d.dia >= ${desde}::date or d.conferida_em >= ${desde}::date - 1)
       order by d.id`),
  ).map((d) => ({ ...montarRetrato(d), presa: !!d.presa, soOQueChegou: d.acertada_como === 'so_o_que_chegou' }));
}

export type EnvioDaDiferenca = { id: string; situacao: SituacaoGravada; terminouEm: string | null; respostas: Resposta[] };
/** A diferença com tudo o que a lista, a gaveta, a cobrança e o aviso mostram. */
export type DiferencaLida = Omit<Guardada, 'presa' | 'soOQueChegou'> & {
  lojaId: string;
  versao: number;
  produto: string;
  medida: Medida;
  fornecedor: { nome: string; contato: string | null; telefone: string | null } | null;
  conferidaEm: string;
  conferiu: string | null;
  rascunho: { id: string; numero: number; versao: number } | null;
  /** O último envio da cobrança que vale: a que saiu, ou a que está saindo. */
  envio: EnvioDaDiferenca | null;
  falouEm: string | null;
  resposta: { diz: RespostaLida; texto: string; dia: string | null; lidaEm: string; quem: string | null } | null;
  abate: { contaId: string; centavos: number } | null;
  acertada: { em: string; como: 'abatida' | 'pessoa' | 'so_o_que_chegou'; texto: string | null; quem: string | null } | null;
};

/**
 * Quais: esta (`id`), as de uma cobrança pronta (`rascunho`), as abatidas numa conta (`conta`), ou as abertas e as acertadas desde `desde`.
 * `fornecedor`: destas, só as dele.
 */
export type Quais = { id?: string; rascunho?: string; conta?: string; desde?: string | null; fornecedor?: string };

/** `travar`: até o fim da transação. */
export async function lerDiferencas(ex: Executor, tenantId: string, lojas: readonly string[], o: Quais, travar = false): Promise<DiferencaLida[]> {
  if (!lojas.length) return [];
  const quais = o.id
    ? sql`d.id = ${o.id}::uuid`
    : o.rascunho
      ? sql`d.rascunho_id = ${o.rascunho}::uuid`
      : o.conta
        ? sql`d.conta_id = ${o.conta}::uuid`
        : o.desde
          ? sql`(d.acertada_em is null or d.dia >= ${o.desde}::date)`
          : sql`d.acertada_em is null`;
  const nome = (coluna: SQL): SQL => sql`(select c.nome from colaborador c where c.id = ${coluna} and c.tenant_id = d.tenant_id)`;
  const lidas = linhas(
    await ex.execute(sql`
      select ${COLUNAS}, coalesce(nullif(btrim(i.nome_comercial), ''), i.nome) as produto, i.unidade_medida as unidade, ${sqlConversoes(tenantId)} as conversoes,
             f.nome as fornecedor, f.contato, f.telefone, ${sqlInstante(sql`d.conferida_em`)} as conferida_em, ${nome(sql`d.conferida_por`)} as conferiu,
             r.id::text as rascunho_id, r.numero, r.versao as rascunho_versao, e.id::text as envio_id, e.situacao as envio_situacao, e.terminou_em, e.respostas,
             ${sqlInstante(sql`d.falou_em`)} as falou_em, d.resposta_diz, d.resposta_texto, ${dia(sql`d.resposta_dia`)} as resposta_dia,
             ${sqlInstante(sql`d.resposta_lida_em`)} as resposta_lida_em, ${nome(sql`d.resposta_por`)} as resposta_quem, d.conta_id::text as conta_id, d.abatido_centavos,
             ${sqlInstante(sql`d.acertada_em`)} as acertada_em, d.acertada_texto, ${nome(sql`d.acertada_por`)} as acertada_quem
        from compra_diferenca d
        join item_estoque i on i.id = d.item_id and i.tenant_id = d.tenant_id
        left join fornecedor f on f.id = d.fornecedor_id and f.tenant_id = d.tenant_id
        left join compra_rascunho r on r.id = d.rascunho_id and r.tenant_id = d.tenant_id
        left join lateral (
          select x.id, x.situacao, ${sqlInstante(sql`x.terminou_em`)} as terminou_em, x.respostas from compra_envio x
           where x.tenant_id = d.tenant_id and x.rascunho_id in (d.rascunho_id, d.cobranca_id)
           order by x.situacao in ('mandando', 'mandado', 'nao_sei') desc, x.reservado_em desc, x.id limit 1
        ) e on true
       where d.tenant_id = ${tenantId}::uuid and d.unidade_id = any(${listaPg(lojas)}::uuid[]) and ${quais}
         ${o.fornecedor ? sql`and d.fornecedor_id = ${o.fornecedor}::uuid` : sql``}
       order by d.dia, d.id ${travar ? sql`for update of d` : sql``}`),
  );
  return lidas.map((d): DiferencaLida => {
    const retrato = montarRetrato(d);
    const compras = [retrato.pedido, retrato.nota].filter((q): q is number => q !== null && q > 0);
    return {
      ...retrato,
      lojaId: d.loja,
      versao: Number(d.versao),
      produto: String(d.produto ?? ''),
      medida: { unidade: d.unidade, embalagem: embalagemDaCompra(d.unidade, (d.conversoes ?? []) as Conversao[], compras) },
      fornecedor: retrato.fornecedorId ? { nome: String(d.fornecedor ?? ''), contato: d.contato ?? null, telefone: d.telefone ?? null } : null,
      conferidaEm: d.conferida_em,
      conferiu: d.conferiu ?? null,
      rascunho: d.rascunho_id ? { id: d.rascunho_id, numero: Number(d.numero), versao: Number(d.rascunho_versao) } : null,
      envio: d.envio_id ? { id: d.envio_id, situacao: d.envio_situacao, terminouEm: d.terminou_em ?? null, respostas: (d.respostas ?? []) as Resposta[] } : null,
      falouEm: d.falou_em ?? null,
      resposta: d.resposta_diz
        ? { diz: d.resposta_diz, texto: d.resposta_texto, dia: d.resposta_dia ?? null, lidaEm: d.resposta_lida_em, quem: d.resposta_quem ?? null }
        : null,
      abate: d.conta_id ? { contaId: d.conta_id, centavos: Number(d.abatido_centavos) } : null,
      acertada: d.acertada_em ? { em: d.acertada_em, como: d.acertada_como, texto: d.acertada_texto ?? null, quem: d.acertada_quem ?? null } : null,
    };
  });
}

// ─── Gravar ──────────────────────────────────────────────────────────────────

/** Aplica o plano da loja. `quem`: quem conferiu cada documento. */
export async function gravarPlano(tx: Executor, tenantId: string, lojaId: string, plano: Plano, quem: ReadonlyMap<string, string>, agora: Date): Promise<void> {
  const em = agora.toISOString();
  if (plano.somem.length)
    await tx.execute(sql`delete from compra_diferenca where tenant_id = ${tenantId}::uuid and id = any(${listaPg(plano.somem)}::uuid[])`);
  if (plano.avisam.length)
    await tx.execute(sql`
      update compra_diferenca d set mudou = a.mudou, versao = d.versao + 1, updated_at = ${em}::timestamptz
        from jsonb_to_recordset(${JSON.stringify(plano.avisam)}::jsonb) as a(id uuid, mudou jsonb)
       where d.id = a.id and d.tenant_id = ${tenantId}::uuid`);
  if (plano.mudam.length)
    await tx.execute(sql`
      update compra_diferenca d
         set fornecedor_id = m."fornecedorId", item_id = m."itemId", dia = m.dia, nota_ref = m."notaRef", motivo = m.motivo, pedido = m.pedido, chegou = m.chegou,
             custo = m.custo, validade = m.validade, foto_ref = m."fotoRef", nota = m.nota, nota_de = m."notaDe", nao_serve = m."naoServe",
             preco_dito = m."precoDito", fornecedor_dito = m."fornecedorDito", foto_dita = m."fotoDita", quantidade = m.quantidade, valor_centavos = m."valorCentavos", falta = m.falta, versao = d.versao + 1, updated_at = ${em}::timestamptz,
             acertada_em = case when m.fecha then coalesce(d.acertada_em, ${em}::timestamptz) end, acertada_como = case when m.fecha then 'so_o_que_chegou' end
        from jsonb_to_recordset(${JSON.stringify(plano.mudam.map((m) => ({ ...m, fecha: fechaSozinha(m) })))}::jsonb)
          as m(id uuid, "fornecedorId" uuid, "itemId" uuid, dia date, "notaRef" text, motivo text, pedido numeric, chegou numeric, custo numeric, validade date,
               "fotoRef" text, nota numeric, "notaDe" text, "naoServe" numeric, "precoDito" boolean, "fornecedorDito" boolean, "fotoDita" boolean, quantidade numeric,
               "valorCentavos" bigint, falta text, fecha boolean)
       where d.id = m.id and d.tenant_id = ${tenantId}::uuid`);
  if (plano.nascem.length)
    await tx.execute(sql`
      insert into compra_diferenca (tenant_id, unidade_id, fornecedor_id, item_id, origem, documento_id, linha_id, dia, conferida_em, conferida_por, nota_ref, motivo,
                                    pedido, chegou, custo, validade, foto_ref, nota, nota_de, quantidade, valor_centavos, falta, created_at, updated_at)
      select ${tenantId}::uuid, ${lojaId}::uuid, n."fornecedorId", n."itemId", n.origem, n."documentoId", n."linhaId", n.dia, n."conferidaEm", n.quem, n."notaRef",
             n.motivo, n.pedido, n.chegou, n.custo, n.validade, n."fotoRef", n.nota, n."notaDe", n.quantidade, n."valorCentavos", n.falta,
             ${em}::timestamptz, ${em}::timestamptz
        from jsonb_to_recordset(${JSON.stringify(plano.nascem.map((n) => ({ ...n, quem: quem.get(n.documentoId) ?? null })))}::jsonb)
          as n("fornecedorId" uuid, "itemId" uuid, origem text, "documentoId" uuid, "linhaId" uuid, dia date, "conferidaEm" timestamptz, quem uuid, "notaRef" text,
               motivo text, pedido numeric, chegou numeric, custo numeric, validade date, "fotoRef" text, nota numeric, "notaDe" text, quantidade numeric,
               "valorCentavos" bigint, falta text)
      on conflict (linha_id) do nothing`);
}

/** O que a pessoa disse de cada uma, e a conta refeita com isso. */
export async function gravarAsContas(tx: Executor, tenantId: string, mudam: (Retrato & Conta & { id: string })[], agora: Date): Promise<void> {
  await gravarPlano(tx, tenantId, '', { nascem: [], somem: [], avisam: [], mudam }, new Map(), agora);
}

/** Um passo da pessoa (falar, ler a resposta, acertar, reabrir). A versão sobe: quem olhava vê que mudou. */
export async function gravarPasso(tx: Executor, tenantId: string, ids: readonly string[], muda: SQL, agora: Date): Promise<void> {
  await tx.execute(sql`
    update compra_diferenca set ${muda}, versao = versao + 1, updated_at = ${agora.toISOString()}::timestamptz
     where id = any(${listaPg(ids)}::uuid[]) and tenant_id = ${tenantId}::uuid`);
}

// ─── As cobranças prontas ────────────────────────────────────────────────────

export async function lerCobrancasAbertas(ex: Executor, tenantId: string, lojaId: string): Promise<CobrancaAberta[]> {
  return linhas(
    await ex.execute(sql`
      select r.id::text as id, r.fornecedor_id::text as fornecedor, r.dados->>'leva' as leva,
             exists (select 1 from compra_envio e where e.rascunho_id = r.id and e.situacao in ('mandando', 'mandado', 'nao_sei')) as de_pe
        from compra_rascunho r
       where r.tenant_id = ${tenantId}::uuid and r.unidade_id = ${lojaId}::uuid and r.tipo = 'cobranca' and r.situacao = 'aberto'
       order by r.id`),
  ).map((r) => ({ id: r.id, fornecedorId: r.fornecedor, leva: r.leva ?? '', dePe: !!r.de_pe }));
}

/** As cobranças que mudaram, as novas (com o número) e as que ficaram sem nada. A diferença passa a dizer em qual está. */
export async function gravarCobrancas(
  tx: Executor, tenantId: string, lojaId: string, plano: { gravar: readonly PlanoDaCobranca[]; fechar: readonly string[] }, agora: Date,
): Promise<void> {
  const em = agora.toISOString();
  const novas = plano.gravar.filter((g) => !g.id).length;
  let numero = novas ? await reservarNumeros(tx, tenantId, novas) : 0;
  const delas = plano.gravar.map((g) => ({
    id: g.id ?? randomUUID(), numero: g.id ? null : numero++, fornecedor: g.fornecedorId, total: g.valorCentavos, leva: g.leva, diferencas: g.diferencas,
  }));
  if (delas.length) {
    const lidas = sql`jsonb_to_recordset(${JSON.stringify(delas)}::jsonb) as g(id uuid, numero int, fornecedor uuid, total bigint, leva text)`;
    await tx.execute(sql`
      update compra_rascunho r
         set versao = r.versao + 1, total_centavos = g.total, conta_em = ${em}::timestamptz, dados = r.dados || jsonb_build_object('leva', g.leva)
        from ${lidas} where r.id = g.id and g.numero is null and r.tenant_id = ${tenantId}::uuid`);
    await tx.execute(sql`
      insert into compra_rascunho (id, tenant_id, unidade_id, fornecedor_id, tipo, numero, total_centavos, dados, conta_em, criado_em)
      select g.id, ${tenantId}::uuid, ${lojaId}::uuid, g.fornecedor, 'cobranca', g.numero, g.total, jsonb_build_object('leva', g.leva), ${em}::timestamptz, ${em}::timestamptz
        from ${lidas} where g.numero is not null`);
  }
  await fecharRascunhos(tx, tenantId, plano.fechar.map((id) => ({ id, situacao: 'descartado' })), agora);
  const mexidas = [...delas.map((g) => g.id), ...plano.fechar];
  if (!mexidas.length) return;
  // Em qual cobrança ela está não muda a diferença: a versão dela não sobe, senão a cobrança mudaria sem parar.
  await tx.execute(sql`
    update compra_diferenca d set rascunho_id = n.rascunho
      from (select x.id, v.rascunho
              from compra_diferenca x
              left join jsonb_to_recordset(${JSON.stringify(delas.flatMap((g) => g.diferencas.map((id) => ({ id, rascunho: g.id }))))}::jsonb) as v(id uuid, rascunho uuid)
                on v.id = x.id
             where x.tenant_id = ${tenantId}::uuid and (x.rascunho_id = any(${listaPg(mexidas)}::uuid[]) or v.id is not null)) n
     where d.id = n.id and d.rascunho_id is distinct from n.rascunho`);
}

/** A cobrança saiu: as diferenças que estavam nela esperam a resposta por ela. */
export async function cobrancaSaiu(tx: Executor, tenantId: string, rascunhoId: string, agora: Date): Promise<void> {
  await tx.execute(sql`
    update compra_diferenca set cobranca_id = rascunho_id, rascunho_id = null, versao = versao + 1, updated_at = ${agora.toISOString()}::timestamptz
     where tenant_id = ${tenantId}::uuid and rascunho_id = ${rascunhoId}::uuid`);
}

// ─── Os outros rascunhos: a cobrança e os recados ────────────────────────────

export type Recado = 'licenca' | 'hora' | 'contato';
export type OutroRascunho = {
  id: string;
  tipo: 'cobranca' | 'licenca';
  recado: Recado | null;
  lojaId: string;
  numero: number;
  versao: number;
  situacao: string;
  fornecedor: { id: string; nome: string; contato: string | null };
  dados: Record<string, unknown>;
};

/** A cobrança ou o recado, nas lojas à vista. Nulo: não é um destes. */
export async function lerOutroRascunho(ex: Executor, tenantId: string, lojas: readonly string[], id: string, travar = false): Promise<OutroRascunho | null> {
  if (!lojas.length) return null;
  const [r] = linhas(
    await ex.execute(sql`
      select r.id::text as id, r.tipo, r.dados, r.unidade_id::text as loja, r.numero, r.versao, r.situacao, f.id::text as fornecedor_id, f.nome, f.contato
        from compra_rascunho r join fornecedor f on f.id = r.fornecedor_id and f.tenant_id = r.tenant_id
       where r.tenant_id = ${tenantId}::uuid and r.id = ${id}::uuid and r.tipo in ('cobranca', 'licenca') and r.unidade_id = any(${listaPg(lojas)}::uuid[])
       ${travar ? sql`for update of r` : sql``}`),
  );
  return r
    ? {
        id: r.id, tipo: r.tipo, recado: r.tipo === 'licenca' ? r.dados?.recado : null, lojaId: r.loja, numero: Number(r.numero), versao: Number(r.versao), situacao: r.situacao,
        fornecedor: { id: r.fornecedor_id, nome: String(r.nome ?? ''), contato: r.contato ?? null }, dados: r.dados ?? {},
      }
    : null;
}

/** O recado pronto deste fornecedor, com o que ele diz agora: o que já estava aberto se atualiza, e o que não muda fica como está. */
export async function gravarRecado(
  tx: Executor, tenantId: string, lojaId: string, fornecedorId: string, dados: { recado: Recado } & Record<string, unknown>, agora: Date, quem: Quem,
): Promise<string> {
  const em = agora.toISOString();
  const [ja] = linhas(
    await tx.execute(sql`
      select r.id::text as id, r.dados = ${JSON.stringify(dados)}::jsonb as igual,
             exists (select 1 from compra_envio e where e.rascunho_id = r.id and e.situacao in ('mandando', 'mandado', 'nao_sei')) as de_pe
        from compra_rascunho r
       where r.tenant_id = ${tenantId}::uuid and r.unidade_id = ${lojaId}::uuid and r.fornecedor_id = ${fornecedorId}::uuid and r.tipo = 'licenca' and r.situacao = 'aberto'
         and r.dados->>'recado' = ${dados.recado} for update`),
  );
  if (ja) {
    if (!ja.igual && !ja.de_pe)
      await tx.execute(sql`
        update compra_rascunho set dados = ${JSON.stringify(dados)}::jsonb, versao = versao + 1, conta_em = ${em}::timestamptz
         where id = ${ja.id}::uuid and tenant_id = ${tenantId}::uuid`);
    return ja.id;
  }
  const id = randomUUID();
  await tx.execute(sql`
    insert into compra_rascunho (id, tenant_id, unidade_id, fornecedor_id, tipo, numero, dados, conta_em, criado_em, mexido_em, mexido_por, mexido_por_nome)
    values (${id}::uuid, ${tenantId}::uuid, ${lojaId}::uuid, ${fornecedorId}::uuid, 'licenca', ${await reservarNumeros(tx, tenantId, 1)}::int, ${JSON.stringify(dados)}::jsonb,
            ${em}::timestamptz, ${em}::timestamptz, ${em}::timestamptz, ${quem.id}::uuid, ${quem.nome}::text)`);
  return id;
}

/** O recado que ficou aberto de outra vez sai da frente: um que está saindo, ou que não se sabe se foi, não sai de novo. */
export async function fecharRecado(tx: Executor, tenantId: string, lojaId: string, fornecedorId: string, recado: Recado, agora: Date, quem: Quem): Promise<void> {
  const abertos = linhas(
    await tx.execute(sql`
      select id::text as id from compra_rascunho
       where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and fornecedor_id = ${fornecedorId}::uuid and tipo = 'licenca' and situacao = 'aberto'
         and dados->>'recado' = ${recado} for update`),
  );
  await fecharRascunhos(tx, tenantId, abertos.map((r) => ({ id: r.id, situacao: 'descartado' })), agora, quem);
}

/** Os motivos em palavras curtas, para a auditoria. */
export const MOTIVO: Readonly<Record<Divergencia, string>> = {
  ok: 'certo', parcial: 'veio menos', nao_veio: 'não veio', danificado: 'estragado', excedente: 'veio a mais', validade_curta: 'validade curta', item_trocado: 'outro item',
};
