import { sql } from 'drizzle-orm';
import { conflito, linhas, listaPg, nomeDoAutor, type Autor, type Executor } from './contratos.comum';
import type { ContaPaga, PapelNaPasta, PecaDaPasta } from './pasta.itens';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PASTA NO BANCO: os papéis do contrato, as contas pagas dos últimos meses, a foto do boleto e o que já foi ao advogado. As contas são as do
// Financeiro, com a baixa que vale (sem as desfeitas); de que contrato cada uma é, quem diz é `pasta.itens.ts`.

/** Os papéis, na ordem em que foram pedidos (o contrato antes dos aditivos). */
export async function lerPapeisDaPasta(ex: Executor, tenantId: string, tipo: string, ids: readonly string[]): Promise<PapelNaPasta[]> {
  if (!ids.length) return [];
  const r = linhas(
    await ex.execute(sql`
      select id::text as id, nome, arquivo_bytes is not null as "temArquivo", arquivo_sha256 as marca from vencimento_papel
       where tenant_id = ${tenantId}::uuid and id = any(${listaPg(ids)}::uuid[]) and tipo = ${tipo} and apagado_em is null`),
  );
  const de = new Map(r.map((l) => [String(l.id), { id: String(l.id), nome: String(l.nome), temArquivo: !!l.temArquivo, marca: l.marca ?? null } as PapelNaPasta]));
  return ids.flatMap((id) => de.get(id) ?? []);
}

/** O que a empresa pagou entre dois dias, em contas lançadas. `lojaId` nulo: de todas as lojas. */
export async function lerContasPagas(ex: Executor, tenantId: string, lojaId: string | null, de: string, ate: string): Promise<ContaPaga[]> {
  return linhas(
    await ex.execute(sql`
      select b.id::text as id, b.data::text as dia, round(b.valor * 100)::bigint as centavos, t.unidade_id::text as loja, t.fornecedor_id::text as fornecedor, f.nome as "deQuem", t.categoria, t.descricao,
             x.prova, x.comprovante_ref as foto
        from lancamento_caixa b
        join titulo_financeiro t on t.id = b.titulo_id and t.tenant_id = b.tenant_id
        left join fornecedor f on f.id = t.fornecedor_id and f.tenant_id = t.tenant_id
        left join conta_pagar_baixa x on x.lancamento_id = b.id and x.tenant_id = b.tenant_id and x.situacao = 'feita'
       where b.tenant_id = ${tenantId}::uuid and b.tipo = 'saida' and b.estorno_de is null and t.tipo = 'pagar' and b.data between ${de}::date and ${ate}::date
         and (${lojaId}::uuid is null or t.unidade_id is null or t.unidade_id = ${lojaId}::uuid)
         and not exists (select 1 from lancamento_caixa e where e.tenant_id = b.tenant_id and e.estorno_de = b.id)
       order by b.data, b.created_at, b.id`),
  ).map((l) => comoConta(l));
}
/** As contas com foto que vencem entre dois dias: a do boleto do reajuste está entre elas. */
export async function lerBoletosComFoto(ex: Executor, tenantId: string, de: string, ate: string): Promise<ContaPaga[]> {
  return linhas(
    await ex.execute(sql`
      select k.id::text as id, t.vencimento::text as dia, round(t.valor * 100)::bigint as centavos, t.unidade_id::text as loja, t.fornecedor_id::text as fornecedor, f.nome as "deQuem", t.categoria, t.descricao,
             null as prova, k.foto_ref as foto
        from conta_pagar k join titulo_financeiro t on t.id = k.titulo_id and t.tenant_id = k.tenant_id
        left join fornecedor f on f.id = t.fornecedor_id and f.tenant_id = t.tenant_id
       where k.tenant_id = ${tenantId}::uuid and k.foto_ref is not null and t.status <> 'cancelado' and t.vencimento between ${de}::date and ${ate}::date
       order by t.vencimento, k.id`),
  ).map((l) => comoConta(l));
}
const comoConta = (l: any): ContaPaga => ({
  id: l.id, dia: String(l.dia), centavos: Number(l.centavos), nome: String(l.descricao ?? l.deQuem ?? 'Conta'), prova: l.prova ?? null, foto: l.foto ?? null, lojaId: l.loja ?? null, fornecedorId: l.fornecedor ?? null,
  textos: [l.categoria ?? null, l.descricao ?? null, l.deQuem ?? null],
});

// ─── O que já foi ──────────────────────────────────────────────────────────────────────

export interface PastaGravada {
  id: string;
  contratoId: string;
  itens: PecaDaPasta[];
  /** Como o advogado se chamava no dia. */
  nomes: string;
  em: Date;
  quem: string | null;
}
const daLinha = (l: any): PastaGravada => ({ id: l.id, contratoId: l.contratoId, itens: l.itens, nomes: String(l.nomes), em: new Date(l.em), quem: l.quem ?? null });
const CAMPOS = sql.raw(`id::text as id, contrato_id::text as "contratoId", itens, nomes, criado_em as em, mandado_por_nome as quem`);

const ULTIMAS = 6;
/** As pastas deste contrato, da mais nova para a mais antiga. */
export const lerPastas = async (ex: Executor, tenantId: string, contratoId: string): Promise<PastaGravada[]> =>
  linhas(await ex.execute(sql`select ${CAMPOS} from contrato_loja_pasta where tenant_id = ${tenantId}::uuid and contrato_id = ${contratoId}::uuid order by ordem desc limit ${ULTIMAS}`)).map(daLinha);
/** A última pasta de cada contrato. */
export async function lerUltimasPastas(ex: Executor, tenantId: string, contratos: readonly string[]): Promise<PastaGravada[]> {
  if (!contratos.length) return [];
  return linhas(
    await ex.execute(sql`
      select distinct on (contrato_id) ${CAMPOS} from contrato_loja_pasta where tenant_id = ${tenantId}::uuid and contrato_id = any(${listaPg(contratos)}::uuid[]) order by contrato_id, ordem desc`),
  ).map(daLinha);
}
export const pastaDoContrato = async (ex: Executor, tenantId: string, contratoId: string, id: string): Promise<PastaGravada | null> =>
  linhas(await ex.execute(sql`select ${CAMPOS} from contrato_loja_pasta where tenant_id = ${tenantId}::uuid and contrato_id = ${contratoId}::uuid and id = ${id}::uuid`)).map(daLinha)[0] ?? null;

/** A pasta deste mesmo toque. O toque usado em outro contrato, ou com outros papéis, é recusado: nunca responde "já foi" ao que não foi (V149). */
export async function pastaDoToque(ex: Executor, tenantId: string, chave: string, contratoId: string, itens: readonly PecaDaPasta[]): Promise<PastaGravada | null> {
  const [p] = linhas(await ex.execute(sql`select ${CAMPOS} from contrato_loja_pasta where tenant_id = ${tenantId}::uuid and chave = ${chave}::uuid`)).map(daLinha);
  if (!p) return null;
  if (p.contratoId !== contratoId || [...p.itens].sort().join() !== [...itens].sort().join()) throw conflito('Este envio já foi usado para outra pasta. Atualize a tela e tente de novo.', 'CHAVE_USADA');
  return p;
}
export async function gravarPasta(tx: Executor, autor: Autor, p: { id: string; contratoId: string; itens: readonly PecaDaPasta[]; nomes: string; chave: string }): Promise<void> {
  await tx.execute(sql`
    insert into contrato_loja_pasta (id, tenant_id, contrato_id, itens, nomes, chave, mandado_por, mandado_por_nome)
    values (${p.id}::uuid, ${autor.tenantId}::uuid, ${p.contratoId}::uuid, ${listaPg(p.itens)}::text[], ${p.nomes.slice(0, 300)}, ${p.chave}::uuid, ${autor.colaboradorId}::uuid, ${nomeDoAutor(autor)})`);
}
