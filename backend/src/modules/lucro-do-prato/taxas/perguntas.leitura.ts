import { sql, type SQL } from 'drizzle-orm';
import { linhas, listaPg, sqlInstante, type Executor } from '../lucro.comum';
import { nomeIgual } from '../vale-da-lei';
import type { Cadastrado } from './pergunta-a-operadora';

// AS PERGUNTAS ÀS OPERADORAS NO BANCO (`lucro_reclamacao`): uma por operadora em cada mês de cada loja. Só leitura.

export interface PerguntaLida {
  id: string;
  unidadeId: string;
  /** AAAA-MM */
  mes: string;
  operadora: string;
  chave: string;
  rascunhoId: string | null;
  versao: number;
  numeros: unknown;
  /** A última vez que alguém abriu a mensagem sem a leitura da norma no dia. */
  esperaEm: string | null;
  mandadaEm: string | null;
  mandadaPor: string | null;
  responderAte: string | null;
  desfecho: 'resolveu' | 'nao_resolveu' | null;
  desfechoEm: string | null;
  desfechoPor: string | null;
}

const COLUNAS: SQL = sql`
  p.id::text as id, p.unidade_id::text as loja, to_char(p.mes, 'YYYY-MM') as mes, p.operadora, p.operadora_chave, p.rascunho_id::text as rascunho, p.versao, p.numeros,
  ${sqlInstante(sql`p.espera_leitura_em`)} as espera, ${sqlInstante(sql`p.enviada_em`)} as mandada, p.enviada_por_nome, to_char(p.responder_ate, 'YYYY-MM-DD') as ate,
  p.desfecho, ${sqlInstante(sql`p.desfecho_em`)} as desfecho_em, p.desfecho_por_nome`;

const montar = (r: any): PerguntaLida => ({
  id: r.id, unidadeId: r.loja, mes: r.mes, operadora: r.operadora, chave: r.operadora_chave, rascunhoId: r.rascunho ?? null, versao: Number(r.versao), numeros: r.numeros ?? {},
  esperaEm: r.espera ?? null, mandadaEm: r.mandada ?? null, mandadaPor: r.enviada_por_nome ?? null, responderAte: r.ate ?? null, desfecho: r.desfecho ?? null,
  desfechoEm: r.desfecho_em ?? null, desfechoPor: r.desfecho_por_nome ?? null,
});

/** As perguntas de um mês nestas lojas. */
export async function lerPerguntas(ex: Executor, tenantId: string, lojas: readonly string[], mes: string): Promise<PerguntaLida[]> {
  if (!lojas.length) return [];
  return linhas(
    await ex.execute(sql`
      select ${COLUNAS} from lucro_reclamacao p
       where p.tenant_id = ${tenantId}::uuid and p.unidade_id = any(${listaPg(lojas)}::uuid[]) and p.mes = ${`${mes}-01`}::date
       order by p.unidade_id, p.operadora_chave`),
  ).map(montar);
}

/** Uma pergunta, nas lojas de quem olha; travada até o fim da transação quando `travar`. */
export async function lerPergunta(ex: Executor, tenantId: string, lojas: readonly string[], id: string, travar = false): Promise<PerguntaLida | null> {
  if (!lojas.length) return null;
  const [r] = linhas(
    await ex.execute(sql`
      select ${COLUNAS} from lucro_reclamacao p
       where p.tenant_id = ${tenantId}::uuid and p.unidade_id = any(${listaPg(lojas)}::uuid[]) and p.id = ${id}::uuid ${travar ? sql`for update of p` : sql``}`),
  );
  return r ? montar(r) : null;
}

/** A pergunta desta operadora neste mês, criada se ainda não houver, e travada. */
export async function abrirPergunta(tx: Executor, tenantId: string, unidadeId: string, mes: string, operadora: string): Promise<PerguntaLida> {
  const chave = nomeIgual(operadora);
  await tx.execute(sql`
    insert into lucro_reclamacao (tenant_id, unidade_id, mes, operadora, operadora_chave)
    values (${tenantId}::uuid, ${unidadeId}::uuid, ${`${mes}-01`}::date, ${operadora}, ${chave})
    on conflict (tenant_id, unidade_id, mes, operadora_chave) do nothing`);
  const [r] = linhas(
    await tx.execute(sql`
      select ${COLUNAS} from lucro_reclamacao p
       where p.tenant_id = ${tenantId}::uuid and p.unidade_id = ${unidadeId}::uuid and p.mes = ${`${mes}-01`}::date and p.operadora_chave = ${chave} for update of p`),
  );
  return montar(r);
}

/** Os fornecedores da empresa, para achar a operadora pelo nome. */
export const lerFornecedores = async (ex: Executor, tenantId: string): Promise<Cadastrado[]> =>
  linhas(await ex.execute(sql`select id::text as id, nome from fornecedor where tenant_id = ${tenantId}::uuid and deleted_at is null order by nome, id`)).map((f) => ({ id: f.id, nome: String(f.nome ?? '') }));

/** O CNPJ que a loja põe na nota; sem ele, o da empresa. */
export async function lerCnpj(ex: Executor, tenantId: string, unidadeId: string): Promise<string | null> {
  const [r] = linhas(
    await ex.execute(sql`
      select coalesce((select nullif(btrim(f.cnpj), '') from fiscal_config f where f.tenant_id = e.id and f.unidade_id = ${unidadeId}::uuid order by f.id limit 1), nullif(btrim(e.cnpj), '')) as cnpj
        from empresa e where e.id = ${tenantId}::uuid`),
  );
  return r?.cnpj ?? null;
}
