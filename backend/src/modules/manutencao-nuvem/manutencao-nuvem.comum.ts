import type { AuthUser } from '../../auth/auth-user';
import type { AuditEntry, AuditoriaService } from '../auditoria/auditoria.service';
import { relogioDaLoja } from '../cozinha/cozinha-contas';
import { nomeCurto } from '../etiqueta-validade/etiqueta-conteudo';
import { type AparelhoLido, lerAjustes, lerAparelhos, lerServicos, type ServicoLido } from '../manutencao/manutencao-dados';
import type { LojaDeAgora } from '../manutencao/manutencao-tela';
import { type Executor, lojasVisiveis, naoAcheiOAparelho, naoAcheiOServico, proibido, veQuantoCustou } from '../manutencao/manutencao.comum';
import { type AjustesDaNuvem, lerAjustesDaNuvem } from './ajustes/ajustes-da-nuvem';

// AS PEÇAS QUE OS SERVIÇOS DAQUI DIVIDEM (Manutenção, M2 a M4; mig 641; só nuvem): a loja vista de agora com os ajustes dos dois lados, quem vê
// quanto custou, e achar o aparelho ou o serviço só entre os das lojas que a pessoa vê. O cadastro, a versão e as recusas são os da M1.

/** A loja vista de agora, com os ajustes da M1 (`ajustes`) e os da nuvem (`nuvem`). */
export interface LojaNaNuvem extends LojaDeAgora {
  nuvem: AjustesDaNuvem;
}

/** As lojas que a pessoa vê, cada uma com o dia dela. */
export async function lojasNaNuvem(ex: Executor, u: Pick<AuthUser, 'tenantId' | 'categoria'>, unidade: string | null, agora: number): Promise<LojaNaNuvem[]> {
  const lojas = await lojasVisiveis(ex, u, unidade);
  const ids = lojas.map((l) => l.id);
  const daLoja = await lerAjustes(ex, u.tenantId, ids);
  const daNuvem = await lerAjustesDaNuvem(ex, u.tenantId, ids);
  return lojas.map((l) => {
    const relogio = relogioDaLoja(l.fuso);
    return { ...l, agora, hoje: relogio.dia(agora), relogio, ajustes: daLoja.get(l.id)!, nuvem: daNuvem.get(l.id)! };
  });
}

/** O valor em reais: o presidente; e o gerente, com o ajuste da loja e a permissão (MT-13). A mesma régua da M1. */
export const veValoresNa = (u: Pick<AuthUser, 'categoria' | 'permissoes'>, loja: Pick<LojaDeAgora, 'ajustes'>): boolean => veQuantoCustou(u, loja.ajustes.gerenteVeValor);
export const semValores = () => proibido('Os valores ficam com o presidente.', 'SEM_VALORES');

/** O aparelho, se é de uma das lojas que a pessoa vê; o de outra loja responde como o que não existe. `travar` = até o fim da transação. */
export async function acharAparelho(ex: Executor, tenantId: string, lojas: readonly LojaNaNuvem[], id: string, travar = false): Promise<{ aparelho: AparelhoLido; loja: LojaNaNuvem }> {
  const [aparelho] = await lerAparelhos(ex, tenantId, lojas.map((l) => l.id), { id, travar });
  const loja = aparelho && lojas.find((l) => l.id === aparelho.lojaId);
  if (!aparelho || !loja) throw naoAcheiOAparelho();
  return { aparelho, loja };
}
export async function acharServico(ex: Executor, tenantId: string, lojas: readonly LojaNaNuvem[], id: string, travar = false): Promise<{ servico: ServicoLido; loja: LojaNaNuvem }> {
  const [servico] = await lerServicos(ex, tenantId, lojas.map((l) => l.id), { id, travar });
  const loja = servico && lojas.find((l) => l.id === servico.lojaId);
  if (!servico || !loja) throw naoAcheiOServico();
  return { servico, loja };
}

/** O nome como a tela mostra: "Ana", ou "Alguém da equipe". */
export const quemFoi = (nome: string | null | undefined): string => nomeCurto(nome ?? null) || 'Alguém da equipe';

export type EntidadeDaqui = 'aparelho' | 'manutencao_orcamento' | 'queda_de_luz' | 'caso_de_luz' | 'manutencao_ajuste';
interface NaTrilha {
  lojaId: string;
  entidade: EntidadeDaqui;
  id: string;
  acao: string;
  detalhe: unknown;
}
/** Quem fez, em que loja e o quê. Quanto custou nunca vai para a trilha: quem a lê pode não ver valores (MT-13). */
export const linhaDaTrilha = (u: AuthUser, p: NaTrilha): AuditEntry => ({
  tenantId: u.tenantId,
  atorId: u.colaboradorId,
  atorPerfil: u.categoria,
  tipo: 'modulos',
  acao: p.acao,
  unidadeId: p.lojaId,
  entidadeTipo: p.entidade,
  entidadeId: p.id,
  detalhe: p.detalhe,
});
/** A trilha entra na mesma transação da mudança. */
export const naTrilha = (auditoria: AuditoriaService, tx: Executor, u: AuthUser, p: NaTrilha): Promise<void> => auditoria.registrarNaTransacao(tx, linhaDaTrilha(u, p));
