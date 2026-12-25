import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { funcao, perfilAcesso } from '../../db/schema';
import { AuthUser } from '../../auth/auth-user';
import { podeEditarNivel } from '../../auth/permissoes';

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

/**
 * A régua de toda operação que TIRA o acesso de alguém (desligar, encerrar a admissão), a mesma do editar e do excluir de
 * Cadastros (V96): quem age está ACIMA do nível que vale da pessoa — o presidente também sobre o presidente, que é sociedade —
 * e nunca é ela mesma. `common/quem-muda-a-pessoa.spec.ts` reprova a porta nova que grava no cadastro sem se classificar.
 */
export async function exigirAcimaDaPessoa(
  db: any,
  ator: Pick<AuthUser, 'tenantId' | 'categoria' | 'colaboradorId'>,
  pessoa: { id: string; perfilAcessoId?: string | null; funcaoId?: string | null },
  frases: { aSiMesmo: string; oQue: string },
): Promise<void> {
  if (ator.colaboradorId && ator.colaboradorId === pessoa.id) throw new BadRequestException(frases.aSiMesmo);
  const nivel = await nivelDoColaborador(db, ator.tenantId, pessoa.perfilAcessoId, pessoa.funcaoId);
  if (!podeEditarNivel(ator.categoria, nivel))
    throw new ForbiddenException(`Seu perfil não pode ${frases.oQue} um colaborador de nível igual ou superior ao seu.`);
}
