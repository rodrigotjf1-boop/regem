import { sql } from 'drizzle-orm';
import { perfilPadrao, podeAcessar, type Permissoes } from '../../auth/permissoes';
import { pessoaVale } from '../mister/mister-vinculo.service';
import { linhas, type Executor } from './comum';
import { ASSUNTOS, naOrdem, type Assunto } from './ligacao.contas';

// O QUE A PESSOA DA LIGAÇÃO VÊ AGORA. A ligação nunca vê mais do que ela vê na tela do Regem, e isto é lido de novo a cada consulta: quem saiu, foi
// rebaixado, perdeu a permissão ou mudou de loja perde a ligação na hora (V75, V130).
//
// É a mesma régua do Mister (`MisterFerramentasService.escopoDaTela`), sem o módulo Mister: a loja que não usa o Mister também liga a IA dela.

export interface AcessoDaPessoa {
  tenantId: string;
  colaboradorId: string;
  nome: string;
  nivel: 'presidente' | 'gerente';
  /** As lojas que ela vê; a do gerente é uma só. Vazia: o acesso não está ligado a loja nenhuma. */
  lojas: { id: string; nome: string }[];
  /** A empresa inteira tem uma loja só. */
  lojaUnica: boolean;
  /** Presa a uma loja: o gerente, ou o presidente com loja fixa. */
  presa: boolean;
  assuntos: Assunto[];
}

/** Os assuntos que a pessoa abre no Regem, pela permissão da tela de cada um. Vendas e contas são dinheiro: pedem também "Ver valores em R$". */
export function assuntosQueVe(nivel: 'presidente' | 'gerente', permissoes: Permissoes | null | undefined): Assunto[] {
  if (nivel === 'presidente') return [...ASSUNTOS];
  const p = permissoes ?? perfilPadrao(nivel).permissoes;
  const valores = !!p?.ver_financeiro;
  const ve: Record<Assunto, boolean> = {
    vendas: valores && podeAcessar(p, 'relatorios_vendas'),
    pedidos: podeAcessar(p, 'relatorios_vendas'),
    estoque: podeAcessar(p, 'estoque'),
    contas: valores && podeAcessar(p, 'financeiro'),
  };
  return ASSUNTOS.filter((a) => ve[a]);
}

/** Todos os que entram no Regem como presidente ou gerente, pelo nome. `so`: uma pessoa. */
export async function acessosDaEmpresa(ex: Executor, tenantId: string, so?: string): Promise<AcessoDaPessoa[]> {
  const pessoas = linhas(
    await ex.execute(sql`
      select c.id::text as id, c.nome, coalesce(p.nivel, f.categoria::text) as nivel, c.unidade_id::text as "unidadeId", p.permissoes
        from colaborador c
        left join funcao f on f.id = c.funcao_id
        left join perfil_acesso p on p.id = c.perfil_acesso_id
        join empresa emp on emp.id = c.tenant_id
       where c.tenant_id = ${tenantId}::uuid ${so ? sql`and c.id = ${so}::uuid` : sql``} and ${pessoaVale()}
       order by c.nome, c.id`),
  ).filter((p) => p.nivel === 'presidente' || p.nivel === 'gerente');
  if (!pessoas.length) return [];
  const todas = linhas(await ex.execute(sql`select id::text as id, nome from unidade where tenant_id = ${tenantId}::uuid and deleted_at is null order by nome, id`)) as { id: string; nome: string }[];
  const lojaUnica = todas.length <= 1;
  return pessoas.map((p) => {
    const minha = p.unidadeId ? todas.filter((l) => l.id === p.unidadeId) : null;
    // A régua do `@UnidadeAtual()`: presa à loja dela; sem loja fixa, só o presidente vê todas.
    const lojas = lojaUnica && (!p.unidadeId || minha?.length) ? todas : (minha ?? (p.nivel === 'presidente' ? todas : []));
    return {
      tenantId, colaboradorId: p.id, nome: String(p.nome ?? ''), nivel: p.nivel, lojas, lojaUnica, presa: !!p.unidadeId || p.nivel !== 'presidente',
      assuntos: assuntosQueVe(p.nivel, p.permissoes as Permissoes | null),
    };
  });
}

/** Nulo: não entra mais no Regem como presidente nem como gerente. */
export const acessoDaPessoa = async (ex: Executor, tenantId: string, colaboradorId: string): Promise<AcessoDaPessoa | null> => (await acessosDaEmpresa(ex, tenantId, colaboradorId))[0] ?? null;

export interface Alcance {
  lojas: { id: string; nome: string }[];
  /** Uma loja só na empresa: a consulta não filtra, para não esconder o registro antigo sem loja. */
  lojaUnica: boolean;
  assuntos: Assunto[];
}

/** O que a ligação alcança agora: o que foi liberado nela, dentro do que a pessoa vê. Nulo = ela não vale mais. */
export function alcanceDaLigacao(l: { unidadeId: string | null; assuntos: readonly string[] }, a: AcessoDaPessoa | null): Alcance | null {
  if (!a) return null;
  const lojas = l.unidadeId ? a.lojas.filter((x) => x.id === l.unidadeId) : a.lojas;
  const assuntos = naOrdem(l.assuntos).filter((x) => a.assuntos.includes(x));
  return lojas.length && assuntos.length ? { lojas, lojaUnica: a.lojaUnica, assuntos } : null;
}
