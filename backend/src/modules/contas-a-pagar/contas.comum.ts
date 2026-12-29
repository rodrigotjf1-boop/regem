import { ConflictException, ForbiddenException, HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { sqlCnpjLimpo } from '../../common/cnpj-sql';
import { contasConferidasLigada } from '../../common/contas-conferidas';
import type { DrizzleDB } from '../../db/drizzle.module';
import { DE_FABRICA, soDoPresidente, type Categoria } from './contas.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As peças que os serviços de Contas a pagar dividem: quem está pedindo, quais lojas ele vê, as recusas com o motivo em `code` e a
// trilha de cada conta. Nada de regra de negócio aqui (`quem-recebe.ts`, `contas.regras.ts`).

/** O banco, ou a transação aberta: dentro dela, tudo passa por ela (V136). */
export type Executor = Pick<DrizzleDB, 'execute'>;

export const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A lista de ids para `any(…::uuid[])`. */
export const listaPg = (ids: readonly string[]): string => `{${ids.join(',')}}`;
export const inteiro = (v: unknown): number | null => (v == null ? null : Number(v));
/** O valor em reais do banco (numeric) em centavos inteiros. */
export const centavos = (v: unknown): number => Math.round(Number(v ?? 0) * 100);
export const cortar = (v: unknown, n: number): string => { const t = String(v ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };

export function recusar(message: string, code: string, status: number = HttpStatus.BAD_REQUEST): never {
  throw new HttpException({ message, code }, status);
}
export const conflito = (message: string, code: string, details?: unknown) => new ConflictException({ message, code, ...(details ? { details } : {}) });
export const naoAchei = (message: string, code: string) => new NotFoundException({ message, code });
export const proibido = (message: string, code: string) => new ForbiddenException({ message, code });

/** A tabela (ou a coluna) ainda não existe neste banco: a migration não entrou. */
export const semTabela = (e: any): boolean => ['42P01', '42703'].includes(String(e?.code ?? e?.cause?.code ?? ''));
/** Recusa pelo índice único: `nome` diz qual. */
export const repetiuChave = (e: any, nome?: string): boolean => {
  const x = e?.code === '23505' ? e : e?.cause?.code === '23505' ? e.cause : null;
  return !!x && (!nome || x.constraint === nome);
};

export const TEXTOS_DAS_CONTAS = {
  desligadas: 'A conferência das contas a pagar ainda não está ligada nesta empresa.',
  soPresidente: 'Só o presidente faz isto.',
  naoAchei: 'Conta não encontrada.',
  mudou: 'Esta conta mudou enquanto você olhava. Veja como ela está agora e tente de novo.',
  escolhaALoja: 'Escolha a loja.',
  bloqueadoPeloPin: 'O PIN foi errado 5 vezes aqui. Tente de novo amanhã.',
  travadoNoDia: 'O PIN de aprovação foi errado vezes demais hoje. Tente de novo amanhã.',
} as const;

/** Quem faz, venha pela tela ou pelo Mister. */
export interface QuemFaz { tenantId: string; colaboradorId: string; categoria: string; nome: string | null }
export const quemFaz = (u: AuthUser): QuemFaz => ({ tenantId: u.tenantId, colaboradorId: u.colaboradorId, categoria: u.categoria, nome: u.nome ?? null });

/** Os valores só para quem vê valores ("Ver valores em R$" do perfil); o presidente sempre vê. */
export const veValores = (u: Pick<AuthUser, 'categoria' | 'permissoes'>): boolean => u.categoria === 'presidente' || !!u.permissoes?.ver_financeiro;
export const ehPresidente = (u: { categoria: string }): boolean => u.categoria === 'presidente';

/** Toda porta que grava recusa com a conferência desligada, antes de ler o corpo e o banco: nada se grava, nenhum PIN se gasta. */
export function exigirLigada(): void {
  if (!contasConferidasLigada()) throw conflito(TEXTOS_DAS_CONTAS.desligadas, 'CONTAS_DESLIGADAS');
}
export function exigirPresidente(u: { categoria: string }): void {
  if (!ehPresidente(u)) throw proibido(TEXTOS_DAS_CONTAS.soPresidente, 'SO_PRESIDENTE');
}

export interface Loja { id: string; nome: string; fuso: string | null }

/** As lojas que a pessoa vê: o presidente, a do seletor ou todas; o gerente, a dele (ou a única da empresa). */
export async function lojasVisiveis(ex: Executor, u: { tenantId: string; categoria: string }, unidade: string | null): Promise<Loja[]> {
  if (unidade && !UUID.test(unidade)) return [];
  const lidas = linhas(
    await ex.execute(sql`
      select id::text as id, nome, timezone as fuso from unidade
       where tenant_id = ${u.tenantId}::uuid and deleted_at is null ${unidade ? sql`and id = ${unidade}::uuid` : sql``}
       order by nome, id`),
  );
  if (!unidade && u.categoria !== 'presidente' && lidas.length > 1) return [];
  return lidas.map((l) => ({ id: String(l.id), nome: String(l.nome ?? ''), fuso: l.fuso ?? null }));
}

/**
 * Esta pessoa vê esta conta? O presidente em "todas as lojas" vê todas, com loja ou sem; fora disso, só a de uma loja que a pessoa vê.
 * Aluguel e seguro são do presidente: o contrato não é do gerente.
 */
export function veAConta(u: { categoria: string }, unidade: string | null, lojas: readonly Loja[], c: { lojaId: string | null; categoria: Categoria }): boolean {
  if (!ehPresidente(u) && soDoPresidente(c.categoria)) return false;
  if (ehPresidente(u) && unidade === null) return true;
  return !!c.lojaId && lojas.some((l) => l.id === c.lojaId);
}

/** A loja da escrita: a escolhida, conferida entre as que a pessoa vê; sem escolha, só quando há uma. */
export async function lojaDaEscrita(ex: Executor, u: { tenantId: string; categoria: string }, unidade: string | null, lojaId: string | null | undefined): Promise<Loja> {
  const lojas = await lojasVisiveis(ex, u, unidade);
  const alvo = lojaId ? lojas.find((l) => l.id === lojaId) : lojas.length === 1 ? lojas[0] : undefined;
  if (alvo) return alvo;
  if (!lojaId && lojas.length > 1) recusar(TEXTOS_DAS_CONTAS.escolhaALoja, 'ESCOLHA_A_LOJA');
  throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
}

/**
 * O RETRATO do cadastro: o CNPJ, o telefone e o e-mail que valem até alguém mudar com o PIN (CB-7). Nasce uma vez por fornecedor — o que
 * mudar no cadastro por outro caminho aparece como diferença, nunca vira o certo sozinho. Sem o id, o de todos os que ainda não têm.
 * `criado_em = updated_at` diz que ninguém mexeu nele ainda (a versão que a tela viu continua valendo).
 */
export async function retratar(ex: Executor, tenantId: string, fornecedorId: string | null): Promise<void> {
  const limpo = sqlCnpjLimpo(sql`f.cnpj`);
  await ex.execute(sql`
    insert into fornecedor_recebe (fornecedor_id, tenant_id, cnpj, telefone, email, criado_em, updated_at)
    select f.id, f.tenant_id, case when ${limpo} ~ '^[0-9A-Z]{12}[0-9]{2}$' then ${limpo} end, nullif(btrim(f.telefone), ''), nullif(btrim(f.email), ''), now(), now()
      from fornecedor f
     where f.tenant_id = ${tenantId}::uuid and f.deleted_at is null ${fornecedorId ? sql`and f.id = ${fornecedorId}::uuid` : sql``}
       and not exists (select 1 from fornecedor_recebe r where r.tenant_id = f.tenant_id and r.fornecedor_id = f.id)
    on conflict do nothing`);
}

/** Luz, água, gás e internet nascem uma vez em cada loja (CB-8). Sem a loja, em todas da empresa. */
export async function garantirDeTodoMes(ex: Executor, tenantId: string, lojaId: string | null): Promise<void> {
  const deFabrica = sql.join(DE_FABRICA.map((d) => sql`(${d.tipo}::text, ${d.nome}::text, ${d.corta}::boolean)`), sql`, `);
  await ex.execute(sql`
    insert into conta_todo_mes (tenant_id, unidade_id, tipo, nome, corta, de_fabrica)
    select u.tenant_id, u.id, d.tipo, d.nome, d.corta, true
      from unidade u cross join (values ${deFabrica}) as d(tipo, nome, corta)
     where u.tenant_id = ${tenantId}::uuid and u.deleted_at is null ${lojaId ? sql`and u.id = ${lojaId}::uuid` : sql``}
       and not exists (select 1 from conta_todo_mes m where m.tenant_id = u.tenant_id and m.unidade_id = u.id and m.tipo = d.tipo and m.de_fabrica)
    on conflict do nothing`);
}

/** O telefone que a pessoa usa para conferir: o confirmado (ou o do retrato), nunca o que mudou no cadastro sem o PIN. */
export async function telefoneDoCadastro(ex: Executor, tenantId: string, fornecedorId: string | null): Promise<string | null> {
  if (!fornecedorId) return null;
  const [l] = linhas(
    await ex.execute(sql`
      select nullif(btrim(case when r.fornecedor_id is not null then r.telefone else f.telefone end), '') as telefone
        from fornecedor f left join fornecedor_recebe r on r.fornecedor_id = f.id and r.tenant_id = f.tenant_id
       where f.id = ${fornecedorId}::uuid and f.tenant_id = ${tenantId}::uuid`),
  );
  return l?.telefone ?? null;
}

const ARQUIVO_DE_FOTO = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(jpg|png|webp|gif)$/i;
const ARQUIVO_DE_DOCUMENTO = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(jpg|png|webp|gif|pdf)$/i;
/** A referência de uma foto que ESTA empresa enviou — o endereço que o envio de mídia devolve. Outro endereço não entra nas contas. */
export const fotoDaEmpresa = (ref: string | null | undefined, tenantId: string): string | null => arquivoDaEmpresa(ref, tenantId, ARQUIVO_DE_FOTO, 'A foto');
/** A mesma conferência, onde o papel também pode ser um PDF (a guia, o comprovante e o recibo da agenda de impostos). */
export const documentoDaEmpresa = (ref: string | null | undefined, tenantId: string): string | null => arquivoDaEmpresa(ref, tenantId, ARQUIVO_DE_DOCUMENTO, 'O arquivo');
function arquivoDaEmpresa(ref: string | null | undefined, tenantId: string, nome: RegExp, oQue: string): string | null {
  if (!ref) return null;
  let partes: string[] = [];
  try {
    const u = new URL(ref);
    if (['http:', 'https:'].includes(u.protocol) && !u.search && !u.hash && !u.username) partes = u.pathname.split('/');
  } catch {
    partes = [];
  }
  if (partes[partes.length - 2] !== tenantId || !nome.test(partes[partes.length - 1] ?? '')) recusar(`${oQue} não veio pelo Regem. Envie de novo.`, 'FOTO_INVALIDA');
  return ref;
}

/** O que aconteceu com a conta, na ordem. O detalhe nunca leva o documento, a conta do banco nem a chave Pix. */
export const ACOES_DA_CONTA = [
  'chegou', 'segurada', 'conferida', 'lancada', 'lancada_sozinha', 'lancada_do_recebimento', 'liberada', 'descartada', 'desfeita', 'voltou',
  'ja_paguei', 'desfez_ja_paguei', 'baixa_extrato', 'baixa_pin', 'baixa_cupom', 'desfez_baixa', 'apareceu_no_extrato', 'abriu_a_foto', 'mudou_o_vencimento', 'adotada',
  'repetiu', 'paga_na_loja', 'mudou_na_loja',
  'aviso_de_corte', 'nao_e_este', 'avisou_o_presidente', 'golpe_do_pix', 'provas_do_pix', 'pediu_devolucao', 'golpe_encerrado',
  'abateu', 'desfez_abatimento',
] as const;
export type AcaoDaConta = (typeof ACOES_DA_CONTA)[number];

export async function anotar(
  ex: Executor, contaId: string, quem: { tenantId: string; colaboradorId?: string | null; categoria?: string | null; nome?: string | null }, acao: AcaoDaConta, detalhe: Record<string, unknown> = {},
): Promise<void> {
  await ex.execute(sql`
    insert into conta_pagar_evento (tenant_id, conta_id, acao, quem_id, quem_nome, perfil, detalhe)
    values (${quem.tenantId}::uuid, ${contaId}::uuid, ${acao}, ${quem.colaboradorId ?? null}::uuid,
            coalesce(${quem.nome ?? null}::text, (select nome from colaborador where id = ${quem.colaboradorId ?? null}::uuid and tenant_id = ${quem.tenantId}::uuid)),
            ${quem.categoria ?? null}, ${JSON.stringify(detalhe)}::jsonb)`);
}
