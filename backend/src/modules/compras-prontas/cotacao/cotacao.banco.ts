import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { linhas, listaPg, sqlInstante, type Executor, type Loja } from '../compras-prontas.comum';
import { reservarNumeros, type Quem } from '../rascunhos.banco';
import type { Medida, Proposta } from './cotacao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS COTAÇÕES NO BANCO: `compra_cotacao` e, de cada fornecedor, o texto dele em `compra_rascunho`, com o que ele respondeu em `dados`.
// Só ler e gravar; quem grava já está na vez da loja (`naVezDaLoja`).

export type DadosDoTexto = {
  /** O preço que uma pessoa conferiu e anotou. */
  proposta?: Proposta & { em: string; quem: string | null };
  /** O que ele escreveu, colado sem a mensagem ter ido pelo Regem. Dado, nunca ordem (CF-9). */
  colado?: { em: string; texto: string; quem: string | null };
  /** O pedido que nasceu dele. */
  virou?: { id: string; numero: number };
};

export type TextoDaCotacao = {
  /** O rascunho deste texto: é por ele que a mensagem sai. */
  id: string;
  numero: number;
  versao: number;
  situacao: string;
  fornecedor: { id: string; nome: string; contato: string | null; telefone: string | null; noCadastro: boolean };
  dados: DadosDoTexto;
};

export type SituacaoDaCotacao = 'aberta' | 'virou_pedido' | 'encerrada' | 'venceu';
export type CotacaoLida = {
  id: string;
  versao: number;
  situacao: SituacaoDaCotacao;
  loja: { id: string; nome: string };
  /** `unidade`: a do cadastro agora. */
  item: { id: string; nome: string; unidade: string };
  /** Em `unidade`, a do estoque de quando ela nasceu. */
  quantidade: number;
  unidade: string;
  medida: Medida;
  criadaEm: string;
  criadaPorNome: string | null;
  venceEm: string;
  fechadaPorNome: string | null;
  textos: TextoDaCotacao[];
};

/** Esta; a deste texto; a deste toque; a que está aberta para um insumo; ou todas as abertas. */
export type Quais = { id: string } | { texto: string } | { chave: string } | { itemId: string } | 'abertas';
function sqlDeQuais(q: Quais, agora: Date): SQL {
  if (q === 'abertas') return sql`c.situacao = 'aberta' and c.vence_em > ${agora.toISOString()}::timestamptz`;
  if ('id' in q) return sql`c.id = ${q.id}::uuid`;
  if ('chave' in q) return sql`c.chave = ${q.chave}::uuid`;
  if ('itemId' in q) return sql`c.item_id = ${q.itemId}::uuid and c.situacao = 'aberta'`;
  return sql`c.id = (select t.cotacao_id from compra_rascunho t where t.id = ${q.texto}::uuid and t.tenant_id = c.tenant_id and t.tipo = 'cotacao')`;
}

/** Da mais nova para a mais antiga. A que passou do dia já vem como `venceu`, antes de a rotina fechá-la. `travar`: até o fim da transação. */
export async function lerCotacoes(
  ex: Executor, tenantId: string, lojas: readonly Pick<Loja, 'id' | 'nome'>[], quais: Quais, agora: Date, travar = false,
): Promise<CotacaoLida[]> {
  if (!lojas.length) return [];
  const lidas = linhas(
    await ex.execute(sql`
      select c.id::text as id, c.versao, c.unidade_id::text as loja, c.item_id::text as item, coalesce(nullif(btrim(i.nome_comercial), ''), i.nome) as nome,
             i.unidade_medida, c.quantidade::float8 as quantidade, c.unidade, c.medida, c.medida_fator::float8 as medida_fator,
             case when c.situacao = 'aberta' and c.vence_em <= ${agora.toISOString()}::timestamptz then 'venceu' else c.situacao end as situacao,
             ${sqlInstante(sql`c.criada_em`)} as criada_em, c.criada_por_nome, ${sqlInstante(sql`c.vence_em`)} as vence_em, c.fechada_por_nome
        from compra_cotacao c join item_estoque i on i.id = c.item_id and i.tenant_id = c.tenant_id
       where c.tenant_id = ${tenantId}::uuid and c.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]) and ${sqlDeQuais(quais, agora)}
       order by c.criada_em desc, c.id ${travar ? sql`for update of c` : sql``}`),
  );
  const textos = new Map<string, TextoDaCotacao[]>(lidas.map((c) => [c.id, []]));
  if (lidas.length)
    for (const t of linhas(
      await ex.execute(sql`
        select r.id::text as id, r.cotacao_id::text as cotacao, r.numero, r.versao, r.situacao, r.dados, f.id::text as fornecedor, f.nome, f.contato, f.telefone,
               f.deleted_at is null as no_cadastro
          from compra_rascunho r join fornecedor f on f.id = r.fornecedor_id and f.tenant_id = r.tenant_id
         where r.tenant_id = ${tenantId}::uuid and r.tipo = 'cotacao' and r.cotacao_id = any(${listaPg([...textos.keys()])}::uuid[])
         order by r.numero ${travar ? sql`for update of r` : sql``}`),
    ))
      textos.get(t.cotacao)?.push({
        id: t.id, numero: Number(t.numero), versao: Number(t.versao), situacao: t.situacao, dados: (t.dados ?? {}) as DadosDoTexto,
        fornecedor: { id: t.fornecedor, nome: String(t.nome ?? ''), contato: t.contato ?? null, telefone: t.telefone ?? null, noCadastro: !!t.no_cadastro },
      });
  return lidas.map((c) => ({
    id: c.id,
    versao: Number(c.versao),
    situacao: c.situacao,
    loja: { id: c.loja, nome: lojas.find((l) => l.id === c.loja)?.nome ?? '' },
    item: { id: c.item, nome: String(c.nome ?? ''), unidade: String(c.unidade_medida ?? '') },
    quantidade: Number(c.quantidade),
    unidade: c.unidade,
    medida: { unidade: c.medida, fator: Number(c.medida_fator) },
    criadaEm: c.criada_em,
    criadaPorNome: c.criada_por_nome ?? null,
    venceEm: c.vence_em,
    fechadaPorNome: c.fechada_por_nome ?? null,
    textos: textos.get(c.id) as TextoDaCotacao[],
  }));
}

// ─── Gravar ──────────────────────────────────────────────────────────────────

export type CotacaoNova = { itemId: string; quantidade: number; unidade: string; medida: Medida; fornecedores: readonly string[]; chave: string; venceEm: Date };

/** A cotação, e um texto numerado por fornecedor, na ordem em que a pessoa os escolheu. Nulo: a chave já é de outra. */
export async function criarCotacao(tx: Executor, tenantId: string, lojaId: string, c: CotacaoNova, agora: Date, quem: Quem): Promise<string | null> {
  const em = agora.toISOString();
  const [nova] = linhas(
    await tx.execute(sql`
      insert into compra_cotacao (id, tenant_id, unidade_id, item_id, quantidade, unidade, medida, medida_fator, chave, criada_em, criada_por, criada_por_nome, vence_em)
      values (${randomUUID()}::uuid, ${tenantId}::uuid, ${lojaId}::uuid, ${c.itemId}::uuid, ${c.quantidade}::numeric, ${c.unidade}, ${c.medida.unidade},
              ${c.medida.fator}::numeric, ${c.chave}::uuid, ${em}::timestamptz, ${quem.id}::uuid, ${quem.nome}::text, ${c.venceEm.toISOString()}::timestamptz)
      on conflict (tenant_id, chave) do nothing returning id::text as id`),
  );
  if (!nova) return null;
  const primeiro = await reservarNumeros(tx, tenantId, c.fornecedores.length);
  await tx.execute(sql`
    insert into compra_rascunho (tenant_id, unidade_id, fornecedor_id, tipo, numero, cotacao_id, conta_em, criado_em)
    select ${tenantId}::uuid, ${lojaId}::uuid, f.id, 'cotacao', ${primeiro}::int + f.ordem::int - 1, ${nova.id}::uuid, ${em}::timestamptz, ${em}::timestamptz
      from unnest(${listaPg(c.fornecedores)}::uuid[]) with ordinality as f(id, ordem)`);
  return nova.id;
}

/** O que mudou neste texto. Sobe a versão dele e a da cotação: quem olhava as duas vê que mudou. */
export async function gravarNoTexto(tx: Executor, tenantId: string, cotacaoId: string, textoId: string, dados: DadosDoTexto): Promise<void> {
  await tx.execute(sql`
    update compra_rascunho set dados = dados || ${JSON.stringify(dados)}::jsonb, versao = versao + 1 where id = ${textoId}::uuid and tenant_id = ${tenantId}::uuid`);
  await tx.execute(sql`update compra_cotacao set versao = versao + 1 where id = ${cotacaoId}::uuid and tenant_id = ${tenantId}::uuid`);
}

/** Fecha a aberta, e os textos dela que não foram. O que está saindo, ou não se sabe se foi, se fecha pelo próprio desfecho. */
export async function fecharCotacao(
  tx: Executor, tenantId: string, id: string, situacao: Exclude<SituacaoDaCotacao, 'aberta'>, agora: Date, quem: Quem = { id: null, nome: null },
): Promise<boolean> {
  const em = agora.toISOString();
  const [fechou] = linhas(
    await tx.execute(sql`
      update compra_cotacao
         set situacao = ${situacao}, versao = versao + 1, fechada_em = ${em}::timestamptz, fechada_por = ${quem.id}::uuid, fechada_por_nome = ${quem.nome}::text
       where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and situacao = 'aberta' returning id`),
  );
  if (!fechou) return false;
  await tx.execute(sql`
    update compra_rascunho r
       set situacao = 'descartado', fechado_em = ${em}::timestamptz, fechado_por = ${quem.id}::uuid, fechado_por_nome = ${quem.nome}::text
     where r.cotacao_id = ${id}::uuid and r.tenant_id = ${tenantId}::uuid and r.tipo = 'cotacao' and r.situacao = 'aberto'
       and not exists (select 1 from compra_envio e where e.rascunho_id = r.id and e.situacao in ('mandando', 'mandado', 'nao_sei'))`);
  return true;
}
