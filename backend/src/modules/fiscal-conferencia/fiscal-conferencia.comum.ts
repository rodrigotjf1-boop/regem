import { ConflictException, ForbiddenException, HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { podeAcessar } from '../../auth/permissoes';
import { ehServidorLocal } from '../../common/modo';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import type { DrizzleDB } from '../../db/drizzle.module';
import { linkDoWhatsapp, telefoneParaWhatsapp } from '../compras/pedido-texto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As peças que os serviços da conferência fiscal dividem: a chave de ligar, quem está pedindo, quais lojas ele vê, o contador da
// empresa, a vez de quem grava e as recusas com o motivo em `code`. Nenhuma regra fiscal mora aqui (`fiscal-conferencia.regras.ts`).

/** O banco, ou a transação aberta: dentro dela, tudo passa por ela (V136). */
export type Executor = Pick<DrizzleDB, 'execute'>;

export const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A lista de ids para `any(…::uuid[])`, num parâmetro só (V31). */
export const listaPg = (ids: readonly string[]): string => `{${ids.join(',')}}`;

export const recusa = (message: string, code: string, details?: unknown) =>
  new HttpException({ message, code, ...(details ? { details } : {}) }, HttpStatus.BAD_REQUEST);
export const conflito = (message: string, code: string, details?: unknown) =>
  new ConflictException({ message, code, ...(details ? { details } : {}) });
export const proibido = (message: string, code: string, details?: unknown) =>
  new ForbiddenException({ message, code, ...(details ? { details } : {}) });
export const naoAchei = (message: string, code: string) => new NotFoundException({ message, code });

// ─── A chave ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Nasce desligada: quem liga é a DMS, com `FISCAL_CONFERENCIA=1` no serviço da nuvem. No servidor da loja não existe (FR-14). */
export function conferenciaFiscalDisponivel(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = String(env.FISCAL_CONFERENCIA ?? '').trim().toLowerCase();
  return !ehServidorLocal() && (v === '1' || v === 'true' || v === 'sim');
}

/** Toda porta confere antes de ler o pedido e o banco: desligada, nada é lido, gravado, nem gasta PIN. */
export function exigirDisponivel(): void {
  if (!conferenciaFiscalDisponivel()) throw conflito('A conferência fiscal ainda não está disponível.', 'CONFERENCIA_INDISPONIVEL');
}

// ─── Quem pede ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Quem age, venha pela tela ou pelo Mister. */
export type QuemFaz = { id: string; nome: string | null; perfil: string };
export const quemFaz = (u: AuthUser): QuemFaz => ({ id: u.colaboradorId, nome: u.nome ?? null, perfil: u.categoria });

export const ehPresidente = (u: Pick<AuthUser, 'categoria'>): boolean => u.categoria === 'presidente';
/** A sessão de suporte da DMS passa pelo papel da rota como gerente: ela lê, e não pede ao presidente em nome dele. */
export const ehGerente = (u: Pick<AuthUser, 'categoria'>): boolean => u.categoria === 'gerente';

/** FR-3 e FR-12: quem manda ao contador, marca a resposta e corrige é só o presidente. O papel da rota já recusa; aqui, de novo. */
export function exigirPresidente(u: Pick<AuthUser, 'categoria'>): void {
  if (!ehPresidente(u)) throw proibido('Só o presidente faz isto.', 'SO_PRESIDENTE');
}

/** O caminho da Configuração fiscal só é oferecido a quem pode abri-la. */
export const podeConfigurar = (u: Pick<AuthUser, 'categoria' | 'permissoes'>): boolean =>
  ehPresidente(u) || podeAcessar(u.permissoes, 'fiscal_config');

export type Loja = { id: string; nome: string };

/**
 * As lojas que a pessoa vê: o presidente, a do seletor ou todas; o gerente, a dele. Sem nenhuma, a recusa diz o motivo — uma lista
 * vazia passaria por "nada a conferir".
 */
export async function lojasVisiveis(ex: Executor, u: AuthUser, unidade: string | null): Promise<Loja[]> {
  const lidas = unidade && !UUID.test(unidade)
    ? []
    : linhas(await ex.execute(sql`
        select id::text as id, nome from unidade
         where tenant_id = ${u.tenantId}::uuid and deleted_at is null ${unidade ? sql`and id = ${unidade}::uuid` : sql``}
         order by nome, id`));
  // Sem a loja escolhida, a lista inteira é só do presidente. O gerente chega aqui sem ela quando a empresa tem uma loja só.
  const lojas = !unidade && !ehPresidente(u) && lidas.length > 1 ? [] : lidas;
  if (lojas.length) return lojas.map((l) => ({ id: String(l.id), nome: String(l.nome ?? '') }));
  if (ehPresidente(u)) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
  throw proibido('O seu acesso não está ligado a uma loja. Peça ao presidente para ligar.', 'SEM_LOJA');
}

/** A empresa emite nota com valor fiscal? É só a elas que o Mister avisa por conta própria: as outras ainda estão se preparando. */
export const emiteDeVerdade = (tenantId: SQL): SQL =>
  sql`exists (select 1 from fiscal_config fc where fc.tenant_id = ${tenantId} and fc.ativo and fc.ambiente = '1')`;

// ─── O contador ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export type Contador = { nome: string; whatsapp: string | null };

/**
 * O nome da empresa e o contador dela, para a mensagem. O contador é o mesmo cadastro que o ponto e o desligamento usam (tabela
 * `contador`); sem nenhum ativo, `null`.
 */
export async function empresaEContador(ex: Executor, tenantId: string): Promise<{ empresa: string; contador: Contador | null }> {
  const [l] = linhas(await ex.execute(sql`
    select e.nome as empresa, c.nome, c.whatsapp
      from empresa e
      left join lateral (select nome, whatsapp from contador where tenant_id = e.id and ativo order by created_at desc, id limit 1) c on true
     where e.id = ${tenantId}::uuid`));
  const nome = String(l?.nome ?? '').trim();
  return { empresa: String(l?.empresa ?? '').trim(), contador: nome ? { nome, whatsapp: telefoneParaWhatsapp(l.whatsapp) } : null };
}

/** Abre o WhatsApp de quem clica com a mensagem pronta. Sem o número do contador, a pessoa escolhe a conversa. */
export const linkParaOContador = (c: Contador | null, mensagem: string): string =>
  c?.whatsapp ? linkDoWhatsapp(c.whatsapp, mensagem) : `https://wa.me/?text=${encodeURIComponent(mensagem)}`;

// ─── A vez de quem grava ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Uma gravação da conferência por vez em cada empresa, até o fim da transação: quem chega depois lê o que a primeira gravou — a
 * mesma chave repetida, a resposta do contador já marcada. Sempre a PRIMEIRA instrução da transação.
 */
export async function pegarAVez(tx: Executor, tenantId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`fiscal-conferencia:${tenantId}`}), 0)`);
}

/** Uma gravação inteira na vez da empresa. No impasse ela se repete do começo: `fn` só mexe no banco, e só pelo `tx`. */
export const naVezDaEmpresa = <T>(db: DrizzleDB, tenantId: string, fn: (tx: Executor) => Promise<T>): Promise<T> =>
  repetirNoImpasse(() =>
    db.transaction(async (tx) => {
      await pegarAVez(tx, tenantId);
      return fn(tx);
    }),
  );
