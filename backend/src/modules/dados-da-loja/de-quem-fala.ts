import { nomeDaLoja } from '../admissao/link-da-admissao';
import { cadastroDaEmpresa } from '../governo/cadastro-da-empresa';
import type { DeQuemFala } from './caso-textos';
import type { Executor } from './dados.comum';

/**
 * Quem fala pela loja nos textos de um caso de vazamento: o nome que o cliente conhece (o do cardápio), a empresa com o CNPJ dela e quem responde
 * por ela, que é o presidente que está olhando. O que o cadastro não tem volta nulo, e o texto deixa o espaço para completar.
 */
export async function deQuemFala(ex: Executor, u: { tenantId: string; nome?: string | null }, lojaId: string | null): Promise<DeQuemFala> {
  const marca = await nomeDaLoja(ex, u.tenantId, lojaId);
  const { razaoSocial, fantasia, cnpj, cnpjDaLoja } = await cadastroDaEmpresa(ex, u.tenantId);
  return { marca, empresa: razaoSocial ?? fantasia, cnpj: cnpj ?? (lojaId ? cnpjDaLoja(lojaId) : null), pessoa: u.nome?.trim() || null };
}
