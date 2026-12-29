import { sql } from 'drizzle-orm';
import { lerQuemRecebe } from '../../compras-prontas/envio/envio.banco';
import { type Executor, linhas } from '../../manutencao/manutencao.comum';
import type { DeQue } from './orcamentos-de-pe';

// QUEM PODE FAZER O SERVIÇO: o cadastro de fornecedores (Cadastros › Fornecedores, um só para a empresa inteira) e os nomes de quem já fez alguma
// manutenção aqui. "Contato novo" é quem nunca entregou nada nem fez um serviço: por isso o envio a ele pede o PIN de aprovação.

export interface EmpresaDoCadastro {
  id: string;
  nome: string;
  contato: string | null;
  /** Já entregou alguma compra a esta empresa. */
  vendeu: boolean;
}

/** O nome para comparar: sem espaço sobrando nem diferença de maiúscula. */
export const chaveDoNome = (nome: string): string => nome.replace(/\s+/g, ' ').trim().toLowerCase();

/** Quem já fez um serviço de empresa aqui, do mais recente para o mais antigo. A anotação desfeita não conta. */
export async function lerQuemJaFez(ex: Executor, tenantId: string): Promise<string[]> {
  return linhas(
    await ex.execute(sql`
      select r.quem_fez as nome, max(r.dia) as ultima
        from manutencao_registro r
        join manutencao_servico s on s.id = r.servico_id and s.tenant_id = r.tenant_id and s.empresa
       where r.tenant_id = ${tenantId}::uuid and r.tipo = 'feito' and r.quem_fez is not null
         and not exists (select 1 from manutencao_registro d where d.desfaz_id = r.id and d.tenant_id = r.tenant_id)
       group by r.quem_fez order by ultima desc, r.quem_fez`),
  ).map((l) => String(l.nome));
}

/** Estes fornecedores, pelo id. O excluído e o de outra empresa não vêm. */
export async function lerDoCadastro(ex: Executor, tenantId: string, ids: readonly string[]): Promise<Map<string, EmpresaDoCadastro>> {
  const lidos = await lerQuemRecebe(ex, tenantId, ids);
  return new Map([...lidos.values()].map((f) => [f.id, { id: f.id, nome: f.nome.trim(), contato: f.contato, vendeu: f.vendeu > 0 }]));
}

const naOrdem = async (ex: Executor, tenantId: string, ids: readonly string[]): Promise<EmpresaDoCadastro[]> => {
  const lidos = await lerDoCadastro(ex, tenantId, ids);
  return ids.flatMap((id) => lidos.get(id) ?? []);
};

/** Pelo pedaço do nome, em ordem alfabética; sem a busca, os primeiros. */
export async function procurarNoCadastro(ex: Executor, tenantId: string, busca: string, limite: number): Promise<EmpresaDoCadastro[]> {
  const pedaco = busca.trim();
  const padrao = `%${pedaco.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const achados = linhas(
    await ex.execute(sql`
      select f.id::text as id from fornecedor f
       where f.tenant_id = ${tenantId}::uuid and f.deleted_at is null ${pedaco ? sql`and f.nome ilike ${padrao}` : sql``}
       order by f.nome, f.id limit ${limite}`),
  );
  return naOrdem(ex, tenantId, achados.map((f) => String(f.id)));
}

/** Os que têm exatamente um destes nomes: é como se acha no cadastro quem a agenda só conhece pelo nome. */
export async function acharPelosNomes(ex: Executor, tenantId: string, nomes: readonly string[]): Promise<Map<string, EmpresaDoCadastro>> {
  if (!nomes.length) return new Map();
  const achados = linhas(
    await ex.execute(sql`
      select f.id::text as id from fornecedor f
       where f.tenant_id = ${tenantId}::uuid and f.deleted_at is null
         and lower(btrim(f.nome)) in (select lower(btrim(n)) from jsonb_array_elements_text(${JSON.stringify(nomes)}::jsonb) as n)
       order by f.created_at, f.id`),
  );
  const de = new Map<string, EmpresaDoCadastro>();
  for (const e of await naOrdem(ex, tenantId, achados.map((f) => String(f.id)))) if (!de.has(chaveDoNome(e.nome))) de.set(chaveDoNome(e.nome), e);
  return de;
}

/** Quantas a tela sugere, sem a pessoa procurar. */
const SUGERIDAS = 6;
/** Os nomes de quem a loja já conhece, sem repetir: quem fez este serviço, quem costuma fazer e quem já veio por outro. */
export const quemConhece = (de: Pick<DeQue, 'fez' | 'costuma'>, jaFez: readonly string[]): string[] =>
  [...new Map([de.fez, de.costuma, ...jaFez].flatMap((n) => (n?.trim() ? [[chaveDoNome(n), n.trim()] as const] : []))).values()].slice(0, SUGERIDAS);

/** Nunca entregou nada nem fez um serviço aqui. */
export const ehContatoNovo = (e: { nome: string; vendeu: boolean }, jaFez: readonly string[]): boolean =>
  !e.vendeu && !jaFez.some((n) => chaveDoNome(n) === chaveDoNome(e.nome));

const FEZ_A_ULTIMA = 'Fez a última vez';
const COSTUMA_FAZER = 'Costuma fazer';
/** De onde a loja conhece esta empresa, embaixo do nome. */
export function notaDaEmpresa(e: { nome: string; vendeu: boolean }, de: Pick<DeQue, 'fez' | 'costuma'>, jaFez: readonly string[]): string {
  const ela = (nome: string | null): boolean => nome !== null && chaveDoNome(nome) === chaveDoNome(e.nome);
  if (ela(de.fez)) return FEZ_A_ULTIMA;
  if (ela(de.costuma)) return COSTUMA_FAZER;
  if (jaFez.some(ela)) return 'Já fez um serviço aqui';
  return e.vendeu ? 'Já entregou aqui' : 'Contato novo';
}
/** É quem faz este serviço, e não só alguém que já veio à loja por outro. */
export const fazEste = (e: { nota: string }): boolean => e.nota === FEZ_A_ULTIMA || e.nota === COSTUMA_FAZER;
