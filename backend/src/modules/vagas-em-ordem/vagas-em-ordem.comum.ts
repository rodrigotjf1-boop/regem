import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { idDoAutor } from '../../common/autor-da-acao';
import { vagasEmOrdem } from '../../common/vagas-em-ordem';
import type { AuditoriaService } from '../auditoria/auditoria.service';
import { conflito, linhas, naoAchei, proibido, type Executor } from '../cozinha/cozinha.comum';
import type { Lembrete, Peso } from './vagas.contas';

// O que os serviços das vagas em ordem dividem (fase CV4; protótipo `mockups/regem-campanhas-e-vagas.html`; mig 664): a chave de ligar, quem
// pode o quê, os ajustes e a trilha. As lojas, as horas e as recusas são as das peças vizinhas.

export { conflito, cortar, emMs, instante, linhas, listaPg, lojaDaEscrita, naoAchei, proibido, recusar, UUID, type Executor, type LojaDaCozinha as Loja } from '../cozinha/cozinha.comum';
export { asLojasDe, diaDe, ehPresidente, horaDe, oErro, pedidoUsado, quemFaz, type Quem } from '../avaliacoes-resposta/avaliacoes.comum';

/** Toda porta confere antes de ler o pedido e o banco: desligada, nada é lido, gravado, nem gasta PIN. */
export function exigirDisponivel(): void {
  if (!vagasEmOrdem()) throw conflito('As vagas em ordem ainda não estão disponíveis.', 'VAGAS_EM_ORDEM_INDISPONIVEL');
}

export function exigirPresidente(u: Pick<AuthUser, 'categoria'>, message: string): void {
  if (u.categoria !== 'presidente') throw proibido(message, 'SO_PRESIDENTE');
}

export const naoAcheiAVaga = () => naoAchei('Não achei esta vaga.', 'VAGA_NAO_ENCONTRADA');
export const naoAcheiAFicha = () => naoAchei('Não achei esta ficha.', 'FICHA_NAO_ENCONTRADA');
/** A vaga mudou (ou fechou) desde que a tela a leu. */
export const mudouAVaga = () => conflito('A vaga mudou desde que você abriu. Atualize a tela e confira.', 'VAGA_MUDOU');

/** As situações em que a ficha entra na ordem: quem está no banco de talentos, decidida ou no meio da conversa fica de fora. */
export const NA_ORDEM = ['novo', 'analise', 'entrevista'] as const;

/** O recado que a loja mandou a uma pessoa, no histórico da ficha. O aviso ao banco de talentos não é resposta. */
export const DE_DA_RESPOSTA = 'resposta_da_loja';

export interface AjustesDasVagas {
  peso: Peso;
  diasSemResposta: number;
  lembrete: Lembrete;
  versao: number;
}
/** Os de fábrica valem enquanto ninguém mexe: a empresa não tem linha. */
export const AJUSTES_DE_FABRICA: AjustesDasVagas = { peso: 'iguais', diasSemResposta: 3, lembrete: 'os_dois', versao: 0 };

export async function lerAjustes(ex: Executor, tenantId: string): Promise<AjustesDasVagas> {
  const [a] = linhas(await ex.execute(sql`select peso, dias_sem_resposta::int as dias, lembrete, versao from vaga_ajuste where tenant_id = ${tenantId}::uuid`));
  return a ? { peso: a.peso, diasSemResposta: a.dias, lembrete: a.lembrete, versao: a.versao } : AJUSTES_DE_FABRICA;
}

/** A linha do histórico da ficha, com a hora de quem fez: é por ela que a tela diz "respondida há 2 dias". */
export async function noHistorico(
  tx: Executor, c: { id: string; tenantId: string }, autor: { id: string | null; nome: string | null }, e: { tipo: string; texto: string; de?: string | null; para?: string | null }, agora: Date,
): Promise<void> {
  await tx.execute(sql`
    insert into candidato_evento (candidato_id, tenant_id, tipo, de, para, texto, autor_id, autor_nome, criado_em)
    values (${c.id}::uuid, ${c.tenantId}::uuid, ${e.tipo}, ${e.de ?? null}, ${e.para ?? null}, ${e.texto}, ${autor.id}::uuid, ${autor.nome}, ${agora.toISOString()}::timestamptz)`);
}

/** A linha da trilha: o que se fez e onde. O nome, o telefone e o que a pessoa escreveu não entram aqui. */
export const naTrilha = (
  auditoria: Pick<AuditoriaService, 'registrar'>, u: AuthUser, acao: string, detalhe: Record<string, unknown>, de: { unidadeId: string | null; tipo: string; id: string | null },
): Promise<unknown> =>
  auditoria.registrar({
    tenantId: u.tenantId, atorId: idDoAutor(u), atorPerfil: u.categoria, tipo: 'pessoas', acao: `vagas_${acao}`, detalhe, origem: u.origem ?? 'web',
    unidadeId: de.unidadeId, entidadeTipo: de.tipo, entidadeId: de.id ?? undefined,
  });
