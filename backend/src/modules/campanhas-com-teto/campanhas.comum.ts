import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { idDoAutor } from '../../common/autor-da-acao';
import { campanhasComTeto } from '../../common/campanhas-com-teto';
import type { AuditoriaService } from '../auditoria/auditoria.service';
import { conflito, linhas, naoAchei, proibido, type Executor } from '../cozinha/cozinha.comum';

// O que os serviços das campanhas com teto dividem (fases CV1 a CV3; protótipo `mockups/regem-campanhas-e-vagas.html`; mig 650): a chave de
// ligar, quem pode o quê, o número da proposta e a trilha. As lojas, as horas e as recusas são as das peças vizinhas.

export { conflito, cortar, emMs, instante, linhas, listaPg, naoAchei, proibido, recusar, UUID, type Executor, type LojaDaCozinha as Loja } from '../cozinha/cozinha.comum';
export { asLojasDe, diaCurto, diaDe, ehPresidente, horaDe, oErro, pedidoUsado, quemFaz, type Quem } from '../avaliacoes-resposta/avaliacoes.comum';

/** Toda porta confere antes de ler o pedido e o banco: desligada, nada é lido, gravado, nem gasta PIN. */
export function exigirDisponivel(): void {
  if (!campanhasComTeto()) throw conflito('As campanhas com teto ainda não estão disponíveis.', 'CAMPANHAS_INDISPONIVEL');
}

/** O teto e a ordem de mandar são do presidente; o gerente vê as propostas e pede. */
export function exigirPresidente(u: Pick<AuthUser, 'categoria'>, message = 'Quem define o teto e manda a campanha é o presidente. Você pode pedir uma.'): void {
  if (u.categoria !== 'presidente') throw proibido(message, 'SO_PRESIDENTE');
}

/** O segmento gravado na campanha que nasceu de uma proposta. */
export const SEGMENTO_DA_PROPOSTA = 'proposta';

export const naoAcheiAProposta = () => naoAchei('Não achei esta campanha.', 'PROPOSTA_NAO_ENCONTRADA');

/** O número da proposta nova, o que se escreve para mandar. A linha dos ajustes é a fila: duas que nascem juntas não pegam o mesmo. */
export async function proximoNumero(tx: Executor, tenantId: string): Promise<number> {
  await tx.execute(sql`insert into campanha_teto (tenant_id) values (${tenantId}::uuid) on conflict do nothing`);
  await tx.execute(sql`select 1 from campanha_teto where tenant_id = ${tenantId}::uuid for update`);
  const [n] = linhas(await tx.execute(sql`select coalesce(max(numero), 0)::int + 1 as proximo from campanha_proposta where tenant_id = ${tenantId}::uuid`));
  return Number(n.proximo);
}

/** A linha da trilha: o que se fez e com que números. O telefone e o nome de quem recebe não entram aqui. */
export const naTrilha = (
  auditoria: Pick<AuditoriaService, 'registrar'>, u: AuthUser, acao: string, detalhe: Record<string, unknown>, de: { unidadeId: string | null; tipo: string; id: string | null },
): Promise<unknown> =>
  auditoria.registrar({
    tenantId: u.tenantId, atorId: idDoAutor(u), atorPerfil: u.categoria, tipo: 'campanhas', acao: `campanha_${acao}`, detalhe, origem: u.origem ?? 'web',
    unidadeId: de.unidadeId, entidadeTipo: de.tipo, entidadeId: de.id ?? undefined,
  });
