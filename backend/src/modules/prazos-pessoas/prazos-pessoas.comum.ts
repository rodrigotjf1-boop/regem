import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { podeAcessar, podeEditarNivel } from '../../auth/permissoes';
import { NIL_UUID } from '../../auth/unidade-atual.decorator';
import { idDoAutor, nomeDoAutor } from '../../common/autor-da-acao';
import { ehServidorLocal } from '../../common/modo';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import type { DrizzleDB } from '../../db/drizzle.module';
import { SO_O_PRESIDENTE_LE, type AuditoriaService } from '../auditoria/auditoria.service';
import { conflito, ehGerente, ehPresidente, linhas, naoAchei, proibido, UUID, type Executor } from '../fiscal-conferencia/fiscal-conferencia.comum';
import { DE_FABRICA, type AjustesDosPrazos } from './ajustes';

// As peças que os serviços dos prazos dividem: a chave de ligar, quem está pedindo e o que ele pode ver, a vez de quem grava, a versão do
// que a pessoa viu e a trilha. As genéricas (as recusas, o contador, a leitura das linhas do banco) são as da conferência fiscal.

export {
  conflito, ehPresidente, empresaEContador, exigirPresidente, linhas, linkParaOContador, listaPg, naoAchei, proibido, recusa, UUID, type Contador, type Executor,
} from '../fiscal-conferencia/fiscal-conferencia.comum';

// ─── A chave ─────────────────────────────────────────────────────────────────

/** Nasce desligada: quem liga é a DMS, com `PRAZOS_DAS_PESSOAS=1` no serviço da nuvem. No servidor da loja não existe. */
export function prazosDasPessoasDisponivel(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = String(env.PRAZOS_DAS_PESSOAS ?? '').trim().toLowerCase();
  return !ehServidorLocal() && (v === '1' || v === 'true' || v === 'sim');
}

/** Toda porta confere antes de ler o pedido e o banco: desligada, nada é lido, gravado, nem gasta PIN. */
export function exigirDisponivel(): void {
  if (!prazosDasPessoasDisponivel()) throw conflito('Os prazos das pessoas ainda não estão disponíveis.', 'PRAZOS_INDISPONIVEIS');
}

// ─── Quem pede ────────────────────────────────────────────────────────────────

export type Quem = { id: string | null; nome: string | null; perfil: string };
/** A sessão de suporte da DMS não é ninguém da loja: a linha fica sem o id e com o nome dela. */
export const quemFaz = (u: AuthUser): Quem => ({ id: idDoAutor(u), nome: nomeDoAutor(u), perfil: u.categoria });

/** O que a empresa escolheu nos ajustes. Sem a linha dela, os de fábrica. */
export async function lerAjustes(ex: Executor, tenantId: string): Promise<AjustesDosPrazos> {
  const [l] = linhas(
    await ex.execute(sql`
      select a.tenant_id as dos_prazos, a.aviso_experiencia, a.primeiro_aviso_ferias, a.afastamento_com, a.lembrar_reajuste, a.mostrar_meses, a.ferias_juntas,
             a.gerencia_ve, a.preparar_recado, g.tenant_id as da_gorjeta, g.pessoa_ve, g.gerencia_ve as gorjeta_gerencia_ve
        from (select ${tenantId}::uuid as id) e
        left join prazo_pessoa_ajuste a on a.tenant_id = e.id
        left join gorjeta_ajuste g on g.tenant_id = e.id`),
  );
  return {
    ...DE_FABRICA,
    ...(l.dos_prazos && {
      avisoDaExperiencia: l.aviso_experiencia, primeiroAvisoDeFerias: l.primeiro_aviso_ferias, afastamentoCom: l.afastamento_com,
      lembrarDoReajuste: l.lembrar_reajuste, mostrarOsMeses: l.mostrar_meses, feriasJuntas: l.ferias_juntas, gerenciaVe: l.gerencia_ve,
      prepararRecado: l.preparar_recado,
    }),
    ...(l.da_gorjeta && { gorjetaPessoaVe: l.pessoa_ve, gorjetaGerenciaVe: l.gorjeta_gerencia_ve }),
  };
}

/** Se a tela existe para esta pessoa: a frente ligada e, para quem não é o presidente, o ajuste dele ("A gerência vê os prazos da loja dela"). */
export async function prazosParaEla(ex: Executor, u: Pick<AuthUser, 'tenantId' | 'categoria'>): Promise<boolean> {
  return prazosDasPessoasDisponivel() && (ehPresidente(u) || (await lerAjustes(ex, u.tenantId)).gerenciaVe);
}

/** O recorte de quem pede: a empresa, a loja e se os valores podem ir a ele. A leitura não busca no banco o que ele não pode ver. */
export interface Visao {
  tenantId: string;
  /** Nula: todas as lojas. */
  unidade: string | null;
  /** Salário, piso, custo e proteção: só o presidente (DP-4). */
  comValores: boolean;
  ajustes: AjustesDosPrazos;
}

/**
 * O que esta pessoa vê. O presidente, a loja escolhida ou todas; o gerente, as pessoas da loja dele e as que ainda não têm loja, sem
 * nenhum valor, e só enquanto o presidente deixar; o suporte da DMS lê como o gerente, com o acesso às admissões.
 */
export async function oQueVe(ex: Executor, u: AuthUser, unidade: string | null): Promise<Visao> {
  if (unidade && !UUID.test(unidade)) throw proibido('Loja não encontrada.', 'SEM_LOJA');
  const { tenantId } = u;
  if (ehPresidente(u)) return { tenantId, unidade, comValores: true, ajustes: await lerAjustes(ex, tenantId) };
  if (!ehGerente(u) && !podeAcessar(u.permissoes, 'admissoes')) throw proibido('O seu acesso não abre os prazos das pessoas.', 'SEM_ACESSO');
  if (unidade === NIL_UUID) throw proibido('O seu acesso não está ligado a uma loja. Peça ao presidente para ligar.', 'SEM_LOJA');
  const ajustes = await lerAjustes(ex, tenantId);
  if (!ajustes.gerenciaVe) throw proibido('O presidente deixou os prazos das pessoas só com ele.', 'SO_PRESIDENTE');
  return { tenantId, unidade, comValores: false, ajustes };
}

/** Quem grava é da loja: o presidente ou o gerente. O suporte da DMS só lê. */
export const podeGravar = (u: AuthUser): boolean => ehPresidente(u) || ehGerente(u);
export function exigirQueGrave(u: AuthUser): void {
  if (!podeGravar(u)) throw proibido('Este acesso só lê. Quem anota é o presidente ou o gerente.', 'SO_LEITURA');
}

/** A hierarquia de sempre (V96): ninguém anota de si mesmo, nem de quem está no mesmo nível ou acima. */
export const podeMexer = (u: AuthUser, pessoa: { id: string; nivel: string }): boolean =>
  u.colaboradorId !== pessoa.id && podeEditarNivel(u.categoria, pessoa.nivel);

/** O id da pessoa, do endereço da rota. O que não é um id não é ninguém. */
export function idDaPessoa(v: unknown): string {
  const id = String(v ?? '').toLowerCase();
  if (!UUID.test(id)) throw naoAchei('Esta pessoa não está na equipe de hoje.', 'PESSOA_NAO_ENCONTRADA');
  return id;
}

// ─── A vez de quem grava ───────────────────────────────────────────────────────────

/**
 * Uma gravação dos prazos por vez em cada empresa, inteira: quem chega depois lê o que a primeira gravou. A trava é sempre a PRIMEIRA
 * instrução, e no impasse tudo se repete do começo: `fn` só mexe no banco, e só pelo `tx`.
 */
export const naVezDaEmpresa = <T>(db: DrizzleDB, tenantId: string, fn: (tx: Executor) => Promise<T>): Promise<T> =>
  repetirNoImpasse(() =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${travaDaEmpresa(tenantId)}), 0)`);
      return fn(tx);
    }),
  );
export const travaDaEmpresa = (tenantId: string): string => `prazos-pessoas:${tenantId}`;

/** A assinatura curta do que a pessoa viu: mudou depois, a gravação volta com o estado de agora (V141). */
export const versaoDe = (oQueViu: unknown): string => createHash('sha256').update(JSON.stringify(oQueViu)).digest('hex').slice(0, 24);

/**
 * A linha da auditoria entra na mesma transação: ou as duas, ou nenhuma. Sempre a ÚLTIMA instrução (ela segura a corrente da empresa).
 * `soPresidente`: a gerência não a vê na tela da Auditoria.
 */
export async function anotar(
  auditoria: Pick<AuditoriaService, 'registrarNaTransacao'>, tx: Executor, u: AuthUser, acao: string, detalhe: Record<string, unknown>,
  de?: { colaboradorId?: string | null; unidadeId?: string | null; soPresidente?: boolean },
): Promise<void> {
  await auditoria.registrarNaTransacao(tx, {
    tenantId: u.tenantId, atorId: idDoAutor(u), atorPerfil: u.categoria, tipo: 'colaborador', acao: `${de?.soPresidente ? SO_O_PRESIDENTE_LE : ''}prazos_pessoas_${acao}`,
    detalhe, origem: u.origem ?? 'web',
    unidadeId: de?.unidadeId ?? null, entidadeTipo: de?.colaboradorId ? 'colaborador' : null, entidadeId: de?.colaboradorId ?? null,
  });
}
