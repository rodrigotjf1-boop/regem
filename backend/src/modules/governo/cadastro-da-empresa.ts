import { sql } from 'drizzle-orm';
import { cnpjLimpo, cnpjValido } from '../../common/cnpj';
import { nomeServe } from './diario.regras';
import { linhas, type Executor } from './governo.comum';
import { deFora } from './governo.textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O CADASTRO FISCAL DIZ DA EMPRESA, para conferir a certidão (o CNPJ) e propor os nomes que se procuram no Diário. Aqui só se lê.

export interface CadastroDaEmpresa {
  /** Só letras e números, com os dígitos certos; `null` = o cadastro não tem um CNPJ que sirva. */
  cnpj: string | null;
  razaoSocial: string | null;
  fantasia: string | null;
  /** O CNPJ de uma loja: o do cadastro fiscal dela; na empresa de loja única, o da empresa. */
  cnpjDaLoja(unidadeId: string): string | null;
}

const cnpjCerto = (v: unknown): string | null => (cnpjValido(v) ? cnpjLimpo(v) : null);

/**
 * O da empresa é o do cadastro fiscal geral; sem ele, o da matriz; sem os dois, o do cadastro da empresa. O de uma filial nunca responde
 * pela empresa, nem o geral por uma loja quando há mais de uma.
 */
export async function cadastroDaEmpresa(ex: Executor, tenantId: string): Promise<CadastroDaEmpresa> {
  const r = linhas(await ex.execute(sql`
    select e.nome as empresa, e.cnpj as "cnpjDaEmpresa",
           (select count(*)::int from unidade x where x.tenant_id = e.id and x.deleted_at is null) as lojas,
           fc.unidade_id::text as "unidadeId", u.id is not null as viva, u.tipo::text as tipo,
           fc.cnpj, fc.razao_social as "razaoSocial", fc.nome_fantasia as fantasia
      from empresa e
      left join fiscal_config fc on fc.tenant_id = e.id
      left join unidade u on u.id = fc.unidade_id and u.tenant_id = e.id and u.deleted_at is null
     where e.id = ${tenantId}::uuid
     order by (fc.unidade_id is null) desc, (u.tipo::text = 'matriz') desc nulls last, u.created_at, u.id`));
  const umaSo = Number(r[0]?.lojas ?? 0) === 1;
  const fiscais = r.filter((l) => !l.unidadeId || l.viva);
  const daEmpresa = fiscais.filter((l) => !l.unidadeId || l.tipo === 'matriz' || umaSo);
  const primeiro = <T>(de: (l: any) => T | null): T | null => daEmpresa.map(de).find((v) => v !== null) ?? null;
  const nome = (v: unknown): string | null => {
    const limpo = deFora(v, 150);
    return nomeServe(limpo) ? limpo : null;
  };

  const cnpj = primeiro((l) => cnpjCerto(l.cnpj)) ?? cnpjCerto(r[0]?.cnpjDaEmpresa);
  return {
    cnpj,
    razaoSocial: primeiro((l) => nome(l.razaoSocial)) ?? nome(r[0]?.empresa),
    fantasia: primeiro((l) => nome(l.fantasia)),
    cnpjDaLoja: (unidadeId) => cnpjCerto(fiscais.find((l) => l.unidadeId === unidadeId)?.cnpj) ?? (umaSo ? cnpj : null),
  };
}
