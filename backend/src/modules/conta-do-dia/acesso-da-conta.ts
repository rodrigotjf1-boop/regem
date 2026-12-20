import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AuthUser } from '../../auth/auth-user';
import { podeAcessar } from '../../auth/permissoes';
import { lojasDaLeitura } from '../convocacao/lojas-da-leitura';
import type { ModuloService } from '../modulo/modulo.service';
import { lerConta, UUID, type ContaLida } from './conta-lida';

/* eslint-disable @typescript-eslint/no-explicit-any */

// QUEM LÊ E AGE NAS CONTAS DO DIA (frente 3 da contratação, fase 8; V96, V86, V48). A guarda da rota confere o perfil, a
// permissão e o módulo pela loja do cabeçalho; o serviço confere de novo o nível, a loja da LINHA e o módulo nela.

export const NAO_ACHOU_A_CONTA = 'Conta não encontrada.';

/** O presidente, ou o gerente com a permissão "Admissões" (a supervisão nunca). */
export function exigirQuemPaga(user: AuthUser): void {
  if (user.categoria === 'presidente') return;
  if (user.categoria === 'gerente' && podeAcessar(user.permissoes, 'admissoes')) return;
  throw new ForbiddenException(
    'As contas do dia são do presidente ou do gerente com a permissão "Admissões". Quem muda o perfil é o presidente.',
  );
}

/** Quem pode abrir Pessoas › Gerenciamento de ponto (a permissão do item do menu). */
export function podeAbrirOPonto(user: AuthUser): boolean {
  return user.categoria === 'presidente' || podeAcessar(user.permissoes, 'ponto_gerencial');
}

/** O corpo vazio (`{}` ou nada): qualquer campo é recusado (V158). */
export function exigirCorpoVazio(corpo: unknown): void {
  if (corpo === undefined || corpo === null) return;
  const campo = typeof corpo === 'object' && !Array.isArray(corpo) ? Object.keys(corpo as object)[0] : 'corpo';
  if (campo !== undefined) throw new BadRequestException({ message: `Campo que a tela não manda: "${campo}".`, code: 'CORPO_INVALIDO' });
}

/**
 * A conta da convocação, de uma das lojas que a tela lê; fora delas, de outra empresa ou sem conta: a mesma resposta, 404.
 * `exec`: o banco, ou a transação de quem grava (aí, com a linha já travada).
 */
export async function contaDaLeitura(
  exec: any,
  modulos: ModuloService,
  user: AuthUser,
  unidade: string | null,
  convocacaoId: string,
): Promise<ContaLida & { id: string }> {
  if (!UUID.test(String(convocacaoId))) throw new NotFoundException(NAO_ACHOU_A_CONTA);
  const lojas = await lojasDaLeitura(exec, modulos, user.tenantId, unidade);
  const c = await lerConta(exec, user.tenantId, convocacaoId);
  if (!c?.id || !lojas.includes(c.unidadeId)) throw new NotFoundException(NAO_ACHOU_A_CONTA);
  return c as ContaLida & { id: string };
}
