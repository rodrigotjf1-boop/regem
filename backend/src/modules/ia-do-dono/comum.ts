import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { iaDoDonoAberta } from '../../common/ia-do-dono';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import type { DrizzleDB } from '../../db/drizzle.module';
import { comEmpresaNoBanco } from '../../db/pool-com-empresa';
import { caminhoComEmpresaPara } from '../../db/tenant-context';
import { SO_O_PRESIDENTE_LE, type AuditEntry } from '../auditoria/auditoria.service';
import { naoAchei } from '../compras-prontas/compras-prontas.comum';

export {
  conflito, exigirPresidente, linhas, listaPg, naoAchei, proibido, recusa, semOsDados, semTabela, sqlInstante, UUID, ehPresidente, type Executor,
} from '../compras-prontas/compras-prontas.comum';
export { lerCorpo, lerVersao } from '../mister/autorizacoes/comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As peças que os serviços da porta dividem (fase VI3): a chave, os segredos, a vez da empresa, a trilha e o caminho do banco. Nenhuma conta
// mora aqui (`ligacao.contas.ts`, `consulta.contas.ts`).

/** A segunda camada da chave: a primeira é o `porta-fechada.middleware.ts`, que responde antes de qualquer guarda. */
export function exigirAberta(): void {
  if (!iaDoDonoAberta()) throw naoAchei('Não encontrado.', 'NAO_EXISTE');
}
export const naoEncontrada = () => naoAchei('Ligação não encontrada.', 'LIGACAO_NAO_ENCONTRADA');

// ── os segredos ──
// O endereço da ligação, o código, o acesso e a renovação têm a mesma forma: 32 bytes sorteados. No banco fica só a impressão (SHA-256): com
// tanto acaso, ela não precisa de sal nem de conta lenta. Nenhum deles vai a log, trilha ou mensagem de erro.

export { ehSegredo } from './enderecos';
export const segredoNovo = (): string => randomBytes(32).toString('base64url');
export const marcaDe = (segredo: string): string => createHash('sha256').update(segredo).digest('hex');
/** O desafio do PKCE (S256) de um `code_verifier`. */
export const desafioDe = (verificador: string): string => createHash('sha256').update(verificador).digest('base64url');
export function iguais(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// ── o banco ──

/** Uma mudança por vez na empresa. No impasse a transação se repete do começo: `fn` só mexe no banco, e só pelo `tx` (V136). */
export const naVezDaIa = <T>(db: DrizzleDB, tenantId: string, fn: (tx: any) => Promise<T>): Promise<T> =>
  repetirNoImpasse(() =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`ia-do-dono:${tenantId}`}), 0)`);
      return fn(tx);
    }),
  );

/**
 * A porta não tem sessão: a empresa sai da ligação. Daqui para dentro, a empresa que está no caminho com a separação no banco (mig 615) passa
 * por ele, como num pedido da tela.
 */
export const comoAEmpresa = <T>(tenantId: string, fn: () => Promise<T>): Promise<T> => (caminhoComEmpresaPara(tenantId) ? comEmpresaNoBanco(tenantId, fn) : fn());

// ── a trilha ──

export type Quem = Pick<AuthUser, 'tenantId' | 'colaboradorId' | 'categoria' | 'origem'>;
const ENTIDADE = 'ia_dono_ligacao';
/** Só o presidente lê: o gerente não vê esta parte do Regem. */
const acaoNaTrilha = (acao: string): string => `${SO_O_PRESIDENTE_LE}ia_do_dono_${acao}`;
export const naAuditoria = (u: Quem, acao: string, detalhe: Record<string, unknown>, id: string | null = null, unidadeId: string | null = null): AuditEntry => ({
  tenantId: u.tenantId, unidadeId, atorId: u.colaboradorId ?? null, atorPerfil: u.categoria, tipo: 'integracao', acao: acaoNaTrilha(acao), detalhe, origem: u.origem ?? 'web', entidadeTipo: ENTIDADE, entidadeId: id,
});
/** O que a porta fez sozinha: sem pessoa. */
export const daPorta = (tenantId: string, acao: string, detalhe: Record<string, unknown>, id: string, unidadeId: string | null = null): AuditEntry => ({
  tenantId, unidadeId, atorId: null, atorPerfil: null, tipo: 'integracao', acao: acaoNaTrilha(acao), detalhe, origem: 'ia_do_dono', entidadeTipo: ENTIDADE, entidadeId: id,
});
