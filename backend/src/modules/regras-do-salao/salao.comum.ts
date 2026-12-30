import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { idDoAutor } from '../../common/autor-da-acao';
import { regrasDoSalaoDisponivel } from '../../common/regras-do-salao';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import type { DrizzleDB } from '../../db/drizzle.module';
import type { AuditoriaService } from '../auditoria/auditoria.service';
import { conflito, type Executor } from '../cozinha/cozinha.comum';

// As peças que os serviços do salão dividem (fases ST1 e ST2; protótipo `mockups/regem-salao-e-treino.html`; migs 649 e 658): a chave, a vez de
// quem grava e a trilha. Quem pede, as lojas que ele vê e as recusas são os da segurança dos alimentos, que mora na mesma tela.

export {
  aLojaDaGravacao, asLojasDe, conflito, ehPresidente, exigirPresidente, exigirQueGrave, fotoDaEmpresa, linhas, listaPg, naoAchei, oErro, pedidoUsado, podeGravar, quemFaz, recusar, UUID,
  type Executor, type LojaDaCozinha as LojaVista, type Quem,
} from '../seguranca-alimentos/alimentos.comum';

/** Toda porta confere antes de ler o pedido e o banco: desligada, nada é lido nem gravado. */
export function exigirDisponivel(): void {
  if (!regrasDoSalaoDisponivel()) throw conflito('As regras do salão ainda não estão disponíveis.', 'SALAO_INDISPONIVEL');
}

/** Outra pessoa mudou no meio: a tela mostra como está agora e a pessoa decide de novo. */
export const mudouNoMeio = () => conflito('Alguém mudou isto enquanto você olhava. Confira como está agora e tente de novo.', 'MUDOU_NO_MEIO');

/**
 * O instante que o banco guarda, em texto, com os microssegundos e em UTC. Tudo o que se compara como texto (a conta fechada, a decisão, a foto da
 * porta) sai DAQUI: o relógio do app corta nos milésimos, e a conta das 23:40:12,345678 ficaria "depois" da decisão que a viu.
 */
export const emMicros = (coluna: SQL): SQL => sql`to_char(${coluna} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
/** O mesmo formato para um instante do relógio do app. */
export const instanteDoApp = (ms: number): string => new Date(ms).toISOString().replace('Z', '000Z');

/**
 * Uma gravação do salão por vez em cada empresa, inteira: quem chega depois lê o que a primeira gravou, e o que desce à loja sai de uma leitura
 * só. A trava é sempre a PRIMEIRA instrução, e no impasse tudo se repete do começo: `fn` só mexe no banco, e só pelo `tx`.
 */
export const naVezDoSalao = <T>(db: DrizzleDB, tenantId: string, fn: (tx: Executor) => Promise<T>): Promise<T> =>
  repetirNoImpasse(() =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`salao:${tenantId}`}), 0)`);
      return fn(tx);
    }),
  );

/** A linha da auditoria entra na mesma transação, e é sempre a ÚLTIMA instrução (ela segura a corrente da empresa). */
export async function anotar(
  auditoria: Pick<AuditoriaService, 'registrarNaTransacao'>, tx: Executor, u: Pick<AuthUser, 'tenantId' | 'categoria'> & Partial<AuthUser>, acao: string, detalhe: Record<string, unknown>,
  de: { unidadeId: string | null; tipo: string; id: string | null },
): Promise<void> {
  await auditoria.registrarNaTransacao(tx, {
    tenantId: u.tenantId, atorId: idDoAutor(u as AuthUser), atorPerfil: u.categoria, tipo: 'regras_do_salao', acao: `salao_${acao}`, detalhe, origem: u.origem ?? 'web',
    unidadeId: de.unidadeId, entidadeTipo: de.tipo, entidadeId: de.id,
  });
}
