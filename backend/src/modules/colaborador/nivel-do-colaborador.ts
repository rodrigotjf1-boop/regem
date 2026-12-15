import { and, eq } from 'drizzle-orm';
import { funcao, perfilAcesso } from '../../db/schema';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O NÍVEL QUE VALE de um colaborador (a categoria): o do perfil de acesso (`perfil_acesso.nivel`) manda; sem perfil, a
// categoria da função; sem os dois, 'execucao'. É a MESMA regra do login e do `JwtAuthGuard` (V96, ERR-487): a hierarquia de
// editar, excluir, trocar a senha (`ColaboradorService`) e ler ou mudar os dados pessoais (`DadosPessoaisService`) confere
// por ela — uma função só, para as portas não divergirem. `db` é a conexão de quem chama: dentro de uma transação, o `tx`
// (V136 — nada de pool no meio da transação).
export async function nivelDoColaborador(
  db: any,
  tenantId: string,
  perfilAcessoId?: string | null,
  funcaoId?: string | null,
): Promise<string> {
  if (perfilAcessoId) {
    const [p] = await db
      .select({ nivel: perfilAcesso.nivel })
      .from(perfilAcesso)
      .where(and(eq(perfilAcesso.id, perfilAcessoId), eq(perfilAcesso.tenantId, tenantId)));
    if (p?.nivel) return p.nivel as string;
  }
  if (funcaoId) {
    const [f] = await db
      .select({ categoria: funcao.categoria })
      .from(funcao)
      .where(and(eq(funcao.id, funcaoId), eq(funcao.tenantId, tenantId)));
    if (f?.categoria) return f.categoria as string;
  }
  return 'execucao';
}
