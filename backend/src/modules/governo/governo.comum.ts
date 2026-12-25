import { ConflictException, ForbiddenException, HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFusoDaLoja } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { ehServidorLocal } from '../../common/modo';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import type { DrizzleDB } from '../../db/drizzle.module';
import type { AuditoriaService } from '../auditoria/auditoria.service';
import { emailParaEnvio, linkDoWhatsapp, telefoneParaWhatsapp } from '../compras/pedido-texto';
import { CADASTRO_DO_CONTADOR } from '../fiscal-conferencia/fiscal-conferencia.textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As peças que os serviços das certidões, das caixas e do Diário dividem: a chave de ligar, quem está pedindo e as lojas que vê, o contador,
// o advogado, a trilha, a vez de quem grava e as recusas com o motivo em `code`. Nenhuma conta de prazo mora aqui.

/** O banco, ou a transação aberta: dentro dela, tudo passa por ela (V136). */
export type Executor = Pick<DrizzleDB, 'execute'>;

export const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A lista de ids para `any(…::uuid[])`, num parâmetro só (V31). */
export const listaPg = (ids: readonly string[]): string => `{${ids.join(',')}}`;
export const instante = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);

export const recusa = (message: string, code: string, details?: unknown) =>
  new HttpException({ message, code, ...(details ? { details } : {}) }, HttpStatus.BAD_REQUEST);
export const conflito = (message: string, code: string, details?: unknown) =>
  new ConflictException({ message, code, ...(details ? { details } : {}) });
export const proibido = (message: string, code: string, details?: unknown) =>
  new ForbiddenException({ message, code, ...(details ? { details } : {}) });
export const naoAchei = (message: string, code: string) => new NotFoundException({ message, code });

/** Outra pessoa mudou antes: a tela recebe o estado de agora e mostra de novo, sem gravar por cima. */
export const mudou = (agora: unknown) => conflito('Isto mudou enquanto a tela estava aberta. Confira e faça de novo.', 'MUDOU', { agora });

// ─── A chave ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Nasce desligada: quem liga é o dono, com `CERTIDOES_E_CAIXAS=1` no serviço da nuvem. No servidor da loja não existe (CG-15). */
export function governoDisponivel(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = String(env.CERTIDOES_E_CAIXAS ?? '').trim().toLowerCase();
  return !ehServidorLocal() && (v === '1' || v === 'true' || v === 'sim');
}

/** Toda porta confere antes de ler o pedido e o banco: desligada, nada é lido, gravado, nem gasta PIN. */
export function exigirDisponivel(): void {
  if (!governoDisponivel()) throw conflito('As certidões e as caixas do governo ainda não estão disponíveis.', 'GOVERNO_INDISPONIVEL');
}

// ─── Quem pede ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Quem fez, para as colunas e a trilha. A sessão de suporte não tem o id de uma pessoa da empresa: a coluna fica vazia (ERR-1947). */
export type QuemFaz = { id: string | null; nome: string | null; perfil: string };
export const quemFaz = (u: AuthUser): QuemFaz => ({ id: UUID.test(u.colaboradorId) ? u.colaboradorId : null, nome: u.nome ?? null, perfil: u.categoria });

export const ehPresidente = (u: Pick<AuthUser, 'categoria'>): boolean => u.categoria === 'presidente';

/** CG-12: certidão, caixa e Diário são do presidente. O papel da rota já recusa os outros; aqui, de novo. */
export function exigirPresidente(u: Pick<AuthUser, 'categoria'>): void {
  if (!ehPresidente(u)) throw proibido('Só o presidente faz isto.', 'SO_PRESIDENTE');
}

/**
 * Quem vê alguma certidão: o presidente e o gerente (só a que o presidente liberou). O suporte da DMS passa pelo papel da rota como
 * gerente, mas ninguém liberou nada a ele.
 */
export function exigirPresidenteOuGerente(u: Pick<AuthUser, 'categoria'>): void {
  if (!ehPresidente(u) && u.categoria !== 'gerente') throw proibido('Só o presidente e o gerente veem as certidões.', 'SO_PRESIDENTE_E_GERENTE');
}

/** Uma loja que a pessoa vê, com o dia de hoje no fuso dela (V46). */
export type Loja = { id: string; nome: string; hoje: string };

/**
 * As lojas desta requisição: a do `@UnidadeAtual()` (a fixa do gerente, a do seletor do presidente) ou, sem ela, todas. Quem não é
 * presidente e está sem loja numa empresa de várias não vê nenhuma.
 */
export async function lojasVisiveis(ex: Executor, u: Pick<AuthUser, 'tenantId' | 'categoria'>, unidade: string | null, agora: Date): Promise<Loja[]> {
  if (unidade && !UUID.test(unidade)) return [];
  const lidas = linhas(await ex.execute(sql`
    select id::text as id, nome, timezone from unidade
     where tenant_id = ${u.tenantId}::uuid and deleted_at is null ${unidade ? sql`and id = ${unidade}::uuid` : sql``}
     order by created_at, id`));
  if (!unidade && !ehPresidente(u) && lidas.length > 1) return [];
  return lidas.map((l) => ({ id: String(l.id), nome: String(l.nome), hoje: dataNoFusoDaLoja(agora, fusoValido(l.timezone)) }));
}

// ─── O contador e o advogado ─────────────────────────────────────────────────────────────────────────────────────────────

export type Contador = { nome: string; whatsapp: string | null };

/** O nome da empresa e o contador dela: o mesmo cadastro do ponto e do desligamento (tabela `contador`). Aqui só se lê. */
export async function empresaEContador(ex: Executor, tenantId: string): Promise<{ empresa: string; contador: Contador | null }> {
  const [l] = linhas(await ex.execute(sql`
    select e.nome as empresa, c.nome, c.whatsapp
      from empresa e
      left join lateral (select nome, whatsapp from contador where tenant_id = e.id and ativo order by created_at desc, id limit 1) c on true
     where e.id = ${tenantId}::uuid`));
  const nome = String(l?.nome ?? '').trim();
  return { empresa: String(l?.empresa ?? '').trim(), contador: nome ? { nome, whatsapp: telefoneParaWhatsapp(l.whatsapp) } : null };
}

export type Advogado = { escritorio: string | null; whatsapp: string | null; email: string | null };

/** O advogado da empresa; `null` = ninguém cadastrou. */
export async function lerAdvogado(ex: Executor, tenantId: string): Promise<Advogado | null> {
  const [l] = linhas(await ex.execute(sql`select escritorio, whatsapp, email from advogado where tenant_id = ${tenantId}::uuid`));
  if (!l || !(l.escritorio || l.whatsapp || l.email)) return null;
  return { escritorio: l.escritorio ?? null, whatsapp: telefoneParaWhatsapp(l.whatsapp ? `+${l.whatsapp}` : null), email: emailParaEnvio(l.email) };
}

/** O que a tela mostra de cada um: o número e o e-mail só aparecem nos ajustes. */
export const contadorNaTela = (c: Contador | null) => ({ nome: c?.nome ?? null, temWhatsapp: !!c?.whatsapp, onde: CADASTRO_DO_CONTADOR });
export const advogadoNaTela = (a: Advogado | null) => (a ? { nome: a.escritorio, temWhatsapp: !!a.whatsapp } : null);
export const semContador = () => conflito('Falta o contador da empresa no cadastro.', 'SEM_CONTADOR', { onde: CADASTRO_DO_CONTADOR });
export const semAdvogado = () => conflito('Falta o contato do advogado, nos ajustes.', 'SEM_ADVOGADO');

export type ParaQuem = 'contador' | 'advogado';
export type MensagemPronta = { mensagem: string; link: string; para: { quem: ParaQuem; nome: string | null; temWhatsapp: boolean } };

/** O link abre o WhatsApp de quem clica, com a mensagem pronta: quem manda é a pessoa. Sem o número, ela escolhe a conversa. */
export function mensagemPronta(quem: ParaQuem, nome: string | null, whatsapp: string | null, texto: string): MensagemPronta {
  const mensagem = `Olá${nome ? `, ${nome}` : ''}. ${texto}`;
  const link = whatsapp ? linkDoWhatsapp(whatsapp, mensagem) : `https://wa.me/?text=${encodeURIComponent(mensagem)}`;
  return { mensagem, link, para: { quem, nome, temWhatsapp: !!whatsapp } };
}

// ─── A trilha ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type AlvoDaTrilha = 'certidao' | 'dependencia' | 'caixa' | 'publicacao' | 'tarefa' | 'ajuste' | 'advogado';

/** "O que aconteceu", na mesma transação da mudança: sem ela, a mudança não entra. Nunca leva o PIN nem o texto de uma publicação. */
export async function anotar(tx: Executor, u: AuthUser, alvo: AlvoDaTrilha, alvoId: string, acao: string, detalhe: Record<string, unknown> = {}): Promise<void> {
  const q = quemFaz(u);
  await tx.execute(sql`
    insert into governo_evento (tenant_id, alvo, alvo_id, acao, detalhe, por_id, por_nome, perfil)
    values (${u.tenantId}::uuid, ${alvo}, ${alvoId}, ${acao}, ${JSON.stringify(detalhe)}::jsonb, ${q.id}::uuid, ${q.nome}, ${q.perfil})`);
}

export type LinhaDaTrilha = { acao: string; detalhe: Record<string, any>; quem: string | null; em: string };

/** Os últimos acontecimentos de uma coisa, do mais novo para o mais antigo. */
export async function trilhaDe(ex: Executor, tenantId: string, alvo: AlvoDaTrilha, alvoId: string): Promise<LinhaDaTrilha[]> {
  const r = linhas(await ex.execute(sql`
    select acao, detalhe, por_nome, criado_em from governo_evento
     where tenant_id = ${tenantId}::uuid and alvo = ${alvo} and alvo_id = ${alvoId}
     order by ordem desc limit 100`));
  return r.map((l) => ({ acao: String(l.acao), detalhe: l.detalhe ?? {}, quem: l.por_nome ?? null, em: instante(l.criado_em)! }));
}

/** Uma linha de "O que aconteceu", como a tela mostra. */
export type Acontecimento = { em: string; quem: string | null; frase: string };

/**
 * A linha da auditoria da empresa, sempre DEPOIS do commit (V167). Aquela lista também é lida pelo gerente com a permissão "Auditoria":
 * vai só o que foi mexido e o id. O conteúdo (a pendência, o que a caixa tinha, a resposta sobre a publicação) fica em `governo_evento`,
 * que só o presidente lê (CG-12).
 */
export async function auditar(
  auditoria: Pick<AuditoriaService, 'registrar'>, u: AuthUser, oQue: 'certidao' | 'dependencia' | 'caixa' | 'diario' | 'tarefa' | 'ajustes' | 'advogado',
  id: string | null = null, detalhe: Record<string, unknown> = {},
): Promise<void> {
  const q = quemFaz(u);
  await auditoria.registrar({
    tenantId: u.tenantId, atorId: q.id, atorPerfil: q.perfil, tipo: 'governo', acao: `governo_${oQue}`, detalhe, origem: u.origem ?? 'web',
    entidadeTipo: `governo_${oQue}`, entidadeId: id,
  });
}

// ─── A vez de quem grava ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Uma gravação por vez em cada empresa, até o fim da transação: quem chega depois lê o que a primeira gravou (a mesma chave repetida, a
 * versão que já mudou). Sempre a PRIMEIRA instrução da transação. No impasse ela se repete do começo: `fn` só mexe no banco, e só pelo
 * `tx` — a rede, a auditoria e o aviso ficam para depois do commit (V167).
 */
export const naVezDaEmpresa = <T>(db: DrizzleDB, tenantId: string, fn: (tx: Executor) => Promise<T>): Promise<T> =>
  repetirNoImpasse(() =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`governo:${tenantId}`}), 0)`);
      return fn(tx);
    }),
  );

/** O erro no log diz só o código: a mensagem do banco traz os valores da consulta (o nome, o número do processo). */
export function codigoDoErro(e: unknown): string {
  const x = e as { code?: string; constraint?: string; name?: string; cause?: { code?: string; constraint?: string } } | null;
  const codigo = x?.code ?? x?.cause?.code ?? x?.name ?? 'erro';
  const regra = x?.constraint ?? x?.cause?.constraint;
  return regra ? `${codigo} (${regra})` : String(codigo);
}
