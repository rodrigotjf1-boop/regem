import type { AuthUser } from '../../auth/auth-user';
import { idDoAutor } from '../../common/autor-da-acao';
import { treinoDaEquipeDisponivel } from '../../common/treino-da-equipe';
import type { AuditoriaService } from '../auditoria/auditoria.service';
import { conflito, naoAchei, type Executor } from '../regras-do-salao/salao.comum';

// As peças que os serviços dos treinos dividem (fase ST3; protótipo `mockups/regem-salao-e-treino.html`; mig 663). Quem pede, as lojas que ele
// vê, a vez de quem grava e as recusas são os do salão, que mora na mesma tela. Só a chave e a trilha são daqui.

/** Toda porta confere antes de ler o pedido e o banco: desligada, nada é lido nem gravado. */
export function exigirTreino(): void {
  if (!treinoDaEquipeDisponivel()) throw conflito('Os treinos da equipe ainda não estão disponíveis.', 'TREINO_INDISPONIVEL');
}
export const aulaNaoAchada = () => naoAchei('Esta aula não está mais aqui. Atualize a tela.', 'AULA_NAO_ENCONTRADA');

/** A linha da auditoria entra na mesma transação, e é sempre a ÚLTIMA instrução (ela segura a corrente da empresa). */
export async function anotarTreino(
  auditoria: Pick<AuditoriaService, 'registrarNaTransacao'>, tx: Executor, u: AuthUser, acao: string, detalhe: Record<string, unknown>, de: { unidadeId: string; id: string; tipo?: string },
): Promise<void> {
  await auditoria.registrarNaTransacao(tx, {
    tenantId: u.tenantId, atorId: idDoAutor(u), atorPerfil: u.categoria, tipo: 'treino_equipe', acao: `treino_${acao}`, detalhe, origem: u.origem ?? 'web', unidadeId: de.unidadeId, entidadeTipo: de.tipo ?? 'treino_aula',
    entidadeId: de.id,
  });
}
