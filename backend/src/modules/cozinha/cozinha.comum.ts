import { ConflictException, ForbiddenException, HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { ehGestor } from '../../auth/niveis';
import type { DrizzleDB } from '../../db/drizzle.module';
import { municipioValido, ufValida } from '../vencimento-regras/vencimento-regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As peças que os serviços da cozinha dividem: quem está pedindo, qual loja ele vê, o estado da loja (que decide a regra), o aviso de que
// algo mudou e as recusas com o motivo em `code`. Nada de conta aqui (`cozinha-contas.ts`) nem de número de regra
// (`regras-da-cozinha.ts`).

/** Quem anota: a pessoa da tela. No KDS que entra só com o código do aparelho não há pessoa: a anotação diz quem foi. */
export interface QuemPede {
  tenantId: string;
  categoria: string;
  colaboradorId: string | null;
  nome?: string | null;
}

/** Uma medida entrou, ou foi corrigida: o pedido dela sai das telas do KDS na hora. */
export const EVENTO_DA_MEDIDA = 'cozinha.medida';
export interface MedidaAnotada {
  tenantId: string;
  unidadeId: string;
  aparelhoId: string | null;
  medidaId: string;
  fora: boolean;
}
/** O resto que muda o que a cozinha espera: o que se fez da comida, o que esfria, os ajustes e os equipamentos. */
export const EVENTO_DA_COZINHA = 'cozinha.mudou';
export interface CozinhaMudou {
  tenantId: string;
  unidadeId: string;
}

/** O banco, ou a transação aberta: dentro dela, tudo passa por ela (V136). */
export type Executor = Pick<DrizzleDB, 'execute'>;

export const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A lista de ids para `any(…::uuid[])`. */
export const listaPg = (ids: readonly string[]): string => `{${ids.join(',')}}`;
export const cortar = (v: unknown, n: number): string => {
  const t = String(v ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

/** O instante de uma coluna, em milissegundos inteiros. O resto da cozinha só conhece instantes assim (o fuso é o da loja). */
export const emMs = (coluna: SQL): SQL => sql`floor(extract(epoch from ${coluna}) * 1000)::float8`;
/** Um instante (ms) para o banco. */
export const instante = (ms: number): SQL => sql`${new Date(ms).toISOString()}::timestamptz`;
/** A versão que a pessoa viu: o `updated_at` com os microssegundos, em texto (a mesma nos dois lados do sync). */
export const versaoDe = (coluna: SQL): SQL => sql`(extract(epoch from ${coluna}) * 1000000)::bigint::text`;

export function recusar(message: string, code: string, status: number = HttpStatus.BAD_REQUEST, details?: unknown): never {
  throw new HttpException({ message, code, ...(details ? { details } : {}) }, status);
}
export const conflito = (message: string, code: string, details?: unknown) => new ConflictException({ message, code, ...(details ? { details } : {}) });
export const naoAchei = (message: string, code: string) => new NotFoundException({ message, code });
export const proibido = (message: string, code: string, details?: unknown) => new ForbiddenException({ message, code, ...(details ? { details } : {}) });

/** Equipamento, hora e faixa são do gerente da loja e do presidente; medir é de quem está no turno. */
export const podeMudar = (u: { categoria: string }): boolean => ehGestor(u.categoria);

export interface LojaDaCozinha {
  id: string;
  nome: string;
  fuso: string | null;
}

/** As lojas que a pessoa vê: o presidente, a do seletor ou todas; os outros, a deles (ou a única da empresa). */
export async function lojasVisiveis(ex: Executor, u: { tenantId: string; categoria: string }, unidade: string | null): Promise<LojaDaCozinha[]> {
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

/** Das lojas que a pessoa vê, as que ligaram a rotina das medidas. */
export async function lojasComARotina(ex: Executor, tenantId: string, lojas: readonly LojaDaCozinha[]): Promise<LojaDaCozinha[]> {
  if (!lojas.length) return [];
  const ligadas = linhas(
    await ex.execute(sql`select unidade_id::text as id from cozinha_config where tenant_id = ${tenantId}::uuid and unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]) and ligada`),
  );
  return lojas.filter((l) => ligadas.some((x) => x.id === l.id));
}

const lojaNaoEncontrada = () => naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');

/** A loja que a tela mostra: a pedida; sem pedido, a primeira. A tela mostra uma por vez, com o seletor quando há mais. */
export function lojaDaTela<L extends LojaDaCozinha>(lojas: readonly L[], lojaId: string | null | undefined): L {
  const alvo = lojaId ? lojas.find((l) => l.id === lojaId) : lojas[0];
  if (!alvo) throw lojaNaoEncontrada();
  return alvo;
}

/** A loja da escrita: a escolhida, conferida entre as que a pessoa vê; sem escolha, só quando há uma. */
export async function lojaDaEscrita(ex: Executor, u: { tenantId: string; categoria: string }, unidade: string | null, lojaId: string | null | undefined): Promise<LojaDaCozinha> {
  const lojas = await lojasVisiveis(ex, u, unidade);
  if (!lojaId && lojas.length > 1) recusar('Escolha a loja.', 'ESCOLHA_A_LOJA');
  return lojaDaTela(lojas, lojaId);
}

/**
 * O estado da loja, que decide qual regra vale: a configuração fiscal dela; depois, o endereço do cardápio. A da empresa inteira (sem
 * loja) só serve à empresa de uma loja — com duas, não se sabe de qual delas ela fala. É a ordem de `VencimentoRegrasService`, lida
 * aqui direto porque aquele módulo é só da nuvem e a cozinha roda também no servidor da loja (as duas tabelas existem nos dois lados).
 * Nulo = não se sabe: vale a regra nacional. Uma leitura para todas as lojas pedidas, na ordem delas.
 */
export async function ufsDasLojas(ex: Executor, tenantId: string, lojaIds: readonly string[]): Promise<(string | null)[]> {
  const cadastros = linhas(
    await ex.execute(sql`
      select 'fiscal' as de, unidade_id::text as loja, uf, codigo_municipio::text as codigo
        from fiscal_config where tenant_id = ${tenantId}::uuid and (unidade_id = any(${listaPg(lojaIds)}::uuid[]) or unidade_id is null)
      union all
      select 'cardapio', unidade_id::text, end_estado, null
        from cardapio_config where tenant_id = ${tenantId}::uuid and (unidade_id = any(${listaPg(lojaIds)}::uuid[]) or unidade_id is null)`),
  );
  const [{ n }] = linhas(await ex.execute(sql`select count(*)::int as n from unidade where tenant_id = ${tenantId}::uuid and deleted_at is null`));
  const unica = Number(n) <= 1;
  const daLojaPedida = (lojaId: string): string | null => {
    for (const de of ['fiscal', 'cardapio'])
      for (const daLoja of [true, false]) {
        if (!daLoja && !unica) continue;
        const c = cadastros.find((x) => x.de === de && (daLoja ? x.loja === lojaId : !x.loja));
        if (!c) continue;
        const uf = ufValida(c.uf);
        const municipio = municipioValido(c.codigo);
        // O estado e o município que não combinam não dizem nada: o cadastro seguinte decide.
        if (uf && municipio && uf !== municipio.uf) continue;
        const achado = municipio?.uf ?? uf;
        if (achado) return achado;
      }
    return null;
  };
  return lojaIds.map(daLojaPedida);
}
/** O estado de uma loja (`ufsDasLojas`). */
export const ufDaLoja = async (ex: Executor, tenantId: string, lojaId: string): Promise<string | null> => (await ufsDasLojas(ex, tenantId, [lojaId]))[0];

/**
 * Uma mudança por vez nos ajustes de cada loja: o cadastro do equipamento, a hora e a faixa conversam entre si, e a versão da rotina
 * nasce da leitura dos três. Vale até o fim da transação.
 */
export async function travarALoja(tx: Executor, lojaId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`cozinha:${lojaId}`}, 622))`);
}

const ARQUIVO_DE_FOTO = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(jpg|png|webp|gif)$/i;
/** A referência de uma foto que ESTA empresa enviou (o endereço que o envio de mídia devolve). Outro endereço não entra na medida. */
export function fotoDaEmpresa(ref: string | null | undefined, tenantId: string): string | null {
  if (!ref) return null;
  let partes: string[] = [];
  try {
    const u = new URL(ref);
    if (['http:', 'https:'].includes(u.protocol) && !u.search && !u.hash && !u.username) partes = u.pathname.split('/');
  } catch {
    partes = [];
  }
  if (partes[partes.length - 2] !== tenantId || !ARQUIVO_DE_FOTO.test(partes[partes.length - 1] ?? '')) recusar('A foto não veio pelo Regem. Tire de novo.', 'FOTO_INVALIDA');
  return ref;
}

export const TEXTOS = {
  desligada: 'A rotina das medidas está desligada nesta loja.',
  naoAcheiEquipamento: 'Equipamento não encontrado.',
  naoAcheiMedida: 'Medida não encontrada.',
  mudou: 'Alguém mudou estes ajustes enquanto você olhava. Confira como estão agora e salve de novo.',
  outraNoLugar: 'Esta anotação já foi gravada com outros dados. Confira na lista e anote de novo.',
} as const;
