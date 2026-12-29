import { sql } from 'drizzle-orm';
import { emMs, type Executor, linhas, listaPg } from '../../manutencao/manutencao.comum';

// OS ORÇAMENTOS PEDIDOS (mig 641): o que se pediu, para qual serviço da agenda ou aparelho, e cada empresa com o que ela respondeu. A mensagem
// que saiu, e no que deu, fica no envio numerado das compras (`rascunho_id`); aqui, só o que alguém da loja anotou.

export interface EmpresaLida {
  id: string;
  /** Nulo = a pessoa falou com ela por fora do cadastro. */
  fornecedorId: string | null;
  nome: string;
  rascunhoId: string | null;
  /** O preço que alguém anotou; zero = não cobram. Nulo = ainda não respondeu, ou não faz. */
  precoCentavos: number | null;
  vemEm: string | null;
  inclui: string | null;
  naoFaz: boolean;
  anotadoEm: number | null;
  anotadoPor: string | null;
  anotadoPorNome: string | null;
  escolhidaEm: number | null;
  escolhidaPorNome: string | null;
}

export interface OrcamentoLido {
  id: string;
  lojaId: string;
  servicoId: string | null;
  aparelhoId: string | null;
  oQue: string;
  ate: string | null;
  encerradoEm: number | null;
  versao: number;
  criadoEm: number;
  criadoPorNome: string | null;
  /** Na ordem em que entraram. */
  empresas: EmpresaLida[];
}

const texto = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** `abertos` = só os que ninguém encerrou. `travar` segura a linha do orçamento até o fim da transação (só com `id`). */
export async function lerOrcamentos(
  ex: Executor,
  tenantId: string,
  lojas: readonly string[],
  so: { id?: string; servicos?: readonly string[]; aparelhos?: readonly string[]; abertos?: boolean; travar?: boolean } = {},
): Promise<OrcamentoLido[]> {
  if (!lojas.length) return [];
  if (so.travar && so.id) await ex.execute(sql`select 1 from manutencao_orcamento where id = ${so.id}::uuid and tenant_id = ${tenantId}::uuid for update`);
  const lidos = linhas(
    await ex.execute(sql`
      select o.id::text as id, o.unidade_id::text as "lojaId", o.servico_id::text as "servicoId", o.aparelho_id::text as "aparelhoId", o.o_que as "oQue", o.ate::text as ate,
             ${emMs(sql`o.encerrado_em`)} as "encerradoEm", o.versao, ${emMs(sql`o.criado_em`)} as "criadoEm", o.criado_por_nome as "criadoPorNome"
        from manutencao_orcamento o
       where o.tenant_id = ${tenantId}::uuid and o.unidade_id = any(${listaPg(lojas)}::uuid[])
         ${so.id ? sql`and o.id = ${so.id}::uuid` : sql``} ${so.abertos ? sql`and o.encerrado_em is null` : sql``}
         ${so.servicos ? sql`and o.servico_id = any(${listaPg(so.servicos)}::uuid[])` : sql``}
         ${so.aparelhos ? sql`and o.aparelho_id = any(${listaPg(so.aparelhos)}::uuid[])` : sql``}
       order by o.criado_em desc, o.id`),
  );
  if (!lidos.length) return [];
  const empresas = linhas(
    await ex.execute(sql`
      select e.id::text as id, e.orcamento_id::text as "orcamentoId", e.fornecedor_id::text as "fornecedorId", e.nome, e.rascunho_id::text as "rascunhoId",
             e.preco_centavos::text as "precoCentavos", e.vem_em::text as "vemEm", e.inclui, e.nao_faz as "naoFaz", ${emMs(sql`e.anotado_em`)} as "anotadoEm", e.anotado_por::text as "anotadoPor",
             e.anotado_por_nome as "anotadoPorNome", ${emMs(sql`e.escolhida_em`)} as "escolhidaEm", e.escolhida_por_nome as "escolhidaPorNome"
        from manutencao_orcamento_empresa e
       where e.tenant_id = ${tenantId}::uuid and e.orcamento_id = any(${listaPg(lidos.map((o) => String(o.id)))}::uuid[])
       order by e.ordem`),
  );
  return lidos.map((o) => ({
    id: String(o.id),
    lojaId: String(o.lojaId),
    servicoId: texto(o.servicoId),
    aparelhoId: texto(o.aparelhoId),
    oQue: String(o.oQue),
    ate: texto(o.ate),
    encerradoEm: num(o.encerradoEm),
    versao: Number(o.versao),
    criadoEm: Number(o.criadoEm),
    criadoPorNome: texto(o.criadoPorNome),
    empresas: empresas
      .filter((e) => e.orcamentoId === o.id)
      .map((e) => ({
        id: String(e.id),
        fornecedorId: texto(e.fornecedorId),
        nome: String(e.nome),
        rascunhoId: texto(e.rascunhoId),
        precoCentavos: num(e.precoCentavos),
        vemEm: texto(e.vemEm),
        inclui: texto(e.inclui),
        naoFaz: e.naoFaz === true,
        anotadoEm: num(e.anotadoEm),
        anotadoPor: texto(e.anotadoPor),
        anotadoPorNome: texto(e.anotadoPorNome),
        escolhidaEm: num(e.escolhidaEm),
        escolhidaPorNome: texto(e.escolhidaPorNome),
      })),
  }));
}
