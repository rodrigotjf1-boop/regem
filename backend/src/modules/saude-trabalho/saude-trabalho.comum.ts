import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { podeAcessar } from '../../auth/permissoes';
import { NIL_UUID } from '../../auth/unidade-atual.decorator';
import { idDoAutor } from '../../common/autor-da-acao';
import { ehServidorLocal } from '../../common/modo';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import type { DrizzleDB } from '../../db/drizzle.module';
import { SO_O_PRESIDENTE_LE, type AuditoriaService } from '../auditoria/auditoria.service';
import { ehGerente } from '../fiscal-conferencia/fiscal-conferencia.comum';
import { conflito, ehPresidente, podeGravar, podeMexer, proibido, UUID, type Executor } from '../prazos-pessoas/prazos-pessoas.comum';

// As peças que os serviços da saúde e segurança dividem: a chave de ligar, quem está pedindo e o que ele vê, a vez de quem grava e a trilha.
// As que não falam de saúde (as recusas, a hierarquia, a versão do que a pessoa viu) são as dos prazos das pessoas.

export {
  conflito, ehPresidente, exigirPresidente, exigirQueGrave, idDaPessoa, linhas, listaPg, naoAchei, podeGravar, podeMexer, proibido, quemFaz, recusa, UUID, versaoDe,
  type Executor, type Quem,
} from '../prazos-pessoas/prazos-pessoas.comum';

/** O id que veio no endereço, ou nulo: torto, ele não acha linha nenhuma, e a recusa é a de quem procurou. */
export const uuidOuNada = (id: string): string | null => (UUID.test(id) ? id.toLowerCase() : null);

// ─── A chave ─────────────────────────────────────────────────────────────────

/** Nasce desligada: quem liga é a DMS, com `SAUDE_E_SEGURANCA=1` no serviço da nuvem. No servidor da loja não existe. */
export function saudeESegurancaDisponivel(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = String(env.SAUDE_E_SEGURANCA ?? '').trim().toLowerCase();
  return !ehServidorLocal() && (v === '1' || v === 'true' || v === 'sim');
}

/** Toda porta confere antes de ler o pedido e o banco: desligada, nada é lido nem gravado. */
export function exigirDisponivel(): void {
  if (!saudeESegurancaDisponivel()) throw conflito('A saúde e segurança ainda não está disponível.', 'SAUDE_INDISPONIVEL');
}

// ─── Quem pede ────────────────────────────────────────────────────────────────

/** O recorte de quem pede. O que é de outra loja nem sai do banco. */
export interface Visao {
  tenantId: string;
  /** Nula: todas as lojas. */
  unidade: string | null;
  presidente: boolean;
}

/**
 * O que esta pessoa vê. O presidente, a loja escolhida ou todas; o gerente, quem é da loja dele e quem ainda não tem loja (V4); o suporte da
 * DMS lê como o gerente, e só com o acesso às admissões, que o presidente libera.
 */
export function oQueVe(u: AuthUser, unidade: string | null): Visao {
  if (unidade && !UUID.test(unidade)) throw proibido('Loja não encontrada.', 'SEM_LOJA');
  const { tenantId } = u;
  if (ehPresidente(u)) return { tenantId, unidade, presidente: true };
  if (!ehGerente(u) && !podeAcessar(u.permissoes, 'admissoes')) throw proibido('O seu acesso não abre a saúde e segurança da equipe.', 'SEM_ACESSO');
  if (unidade === NIL_UUID) throw proibido('O seu acesso não está ligado a uma loja. Peça ao presidente para ligar.', 'SEM_LOJA');
  return { tenantId, unidade, presidente: false };
}

/** Para uma pessoa só: o presidente abre e anota em quem escolheu, esteja qual loja estiver na tela. */
export const oQueVeDaPessoa = (u: AuthUser, unidade: string | null): Visao => {
  const v = oQueVe(u, unidade);
  return v.presidente ? { ...v, unidade: null } : v;
};

/** Por que quem pede só lê os dados desta pessoa. Nulo: pode anotar. É a frase da gaveta e a da recusa. */
export function porQueSoLe(u: AuthUser, pessoa: { id: string; nivel: string }): string | null {
  if (!podeGravar(u)) return 'Você vê, e quem anota é o presidente ou o gerente da loja.';
  if (podeMexer(u, pessoa)) return null;
  return u.colaboradorId === pessoa.id ? 'Os seus dados quem anota é o presidente.' : 'Os dados de quem é do seu nível, quem anota é o presidente.';
}
export function exigirQueMexa(u: AuthUser, pessoa: { id: string; nivel: string }): void {
  const porque = porQueSoLe(u, pessoa);
  if (porque) throw proibido(porque, 'NIVEL');
}

// ─── A vez de quem grava ───────────────────────────────────────────────────────────

/**
 * Uma gravação da saúde e segurança por vez em cada empresa, inteira: quem chega depois lê o que a primeira gravou. A trava é sempre a
 * PRIMEIRA instrução, e no impasse tudo se repete do começo: `fn` só mexe no banco, e só pelo `tx`.
 */
export const naVezDaEmpresa = <T>(db: DrizzleDB, tenantId: string, fn: (tx: Executor) => Promise<T>): Promise<T> =>
  repetirNoImpasse(() =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${travaDaEmpresa(tenantId)}), 0)`);
      return fn(tx);
    }),
  );
export const travaDaEmpresa = (tenantId: string): string => `saude-trabalho:${tenantId}`;

/** O erro que vai ao log: só o código e a primeira linha, nada do que a consulta levava. */
export function oErro(e: unknown): string {
  const erro = ((e as { cause?: unknown } | null)?.cause ?? e) as { code?: string; message?: string } | null;
  return `${erro?.code ? `[${erro.code}] ` : ''}${String(erro?.message ?? erro).split('\n')[0].slice(0, 200)}`;
}

/**
 * A linha da auditoria entra na mesma transação: ou as duas, ou nenhuma. Sempre a ÚLTIMA instrução (ela segura a corrente da empresa).
 * A trilha guarda QUE mudou, com o dia e o tipo. O que o papel do exame diz não vai para ela. `soPresidente`: a gerência não a vê na tela da
 * Auditoria, e quem chama não põe o nome nem o id da pessoa (o acidente).
 */
export async function anotar(
  auditoria: Pick<AuditoriaService, 'registrarNaTransacao'>, tx: Executor, u: AuthUser, acao: string, detalhe: Record<string, unknown>,
  de?: { colaboradorId?: string | null; unidadeId?: string | null; soPresidente?: boolean },
): Promise<void> {
  await auditoria.registrarNaTransacao(tx, {
    tenantId: u.tenantId, atorId: idDoAutor(u), atorPerfil: u.categoria, tipo: 'colaborador', acao: `${de?.soPresidente ? SO_O_PRESIDENTE_LE : ''}saude_trabalho_${acao}`, detalhe,
    origem: u.origem ?? 'web',
    unidadeId: de?.unidadeId ?? null, entidadeTipo: de?.colaboradorId ? 'colaborador' : null, entidadeId: de?.colaboradorId ?? null,
  });
}
