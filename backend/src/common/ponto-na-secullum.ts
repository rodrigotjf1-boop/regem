import { ConflictException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { ehServidorLocal } from './modo';
import { FUSO_SQL } from './fuso-sql';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A MARCA "O PONTO DESTA LOJA É NA SECULLUM" (parte 2 da fase P1 do ponto oficial — PS-4 e PS-5, aprovadas pelo dono em
// 19/12/2026 com o protótipo `mockups/regem-ponto-secullum.html`, aba "Terminal do Regem"; `docs/plano-ponto-secullum.md` § 15).
//
// Com o ponto oficial ligado numa loja, o terminal de ponto do Regem e o "Meu ponto" NÃO marcam nela — a loja não pode ter dois
// registros de ponto (Portaria 671, art. 100). A trava vale também no servidor da loja SEM internet: a marca desce para ele. As
// tabelas `secullum_*` são só da nuvem (mig 588, @cloud-only), então a marca mora numa tabela que JÁ desce: a linha
// `modulo = 'ponto_oficial'` de `modulo_ativacao` (só a nuvem escreve; o servidor da loja só lê — `sync-config`: 'desce').
// A chave fica FORA da lista dos módulos (`MODULOS`): a tela de módulos não a mostra e o `POST /modulos` a recusa.
//
//   linha com `ativo = true`  → 'secullum':  a loja bate o ponto na Secullum desde `updated_at` (= o `ligada_em` da nuvem, na
//                                 mesma transação) → 409 `PONTO_NA_SECULLUM`;
//   linha com `ativo = false` → 'desligado': a loja saiu da Secullum com "continua sem marcar" (PS-5) — o ponto do Regem segue
//                                 desligado até o presidente religar o Terminal de Ponto em Visão C&O › Módulos do produto
//                                 (o caminho que já existe; o `ModuloService.setar` tira a linha) → 409 `PONTO_DO_REGEM_DESLIGADO`;
//   sem linha                 → 'normal'.
//
// O `ativo()` dos módulos NUNCA lê esta chave (chave fora da lista vale "ligado" lá): a leitura é só por aqui.

export const MARCA_DO_PONTO_OFICIAL = 'ponto_oficial';

export const CODIGO_PONTO_NA_SECULLUM = 'PONTO_NA_SECULLUM';
export const CODIGO_PONTO_DO_REGEM_DESLIGADO = 'PONTO_DO_REGEM_DESLIGADO';

/** A frase para quem tenta marcar (o terminal e o "Meu ponto"). */
export const FRASE_PONTO_NA_SECULLUM = 'O ponto desta loja é batido no relógio da Secullum.';
/** A frase para a gestão que tenta incluir a marcação esquecida (a tela e o Mister). */
export const FRASE_INCLUIR_NA_SECULLUM =
  'O ponto desta loja é batido no relógio da Secullum: a marcação esquecida se inclui na Secullum, com o motivo.';
export const FRASE_PONTO_DO_REGEM_DESLIGADO =
  'O ponto do Regem está desligado nesta loja desde que ela saiu da Secullum. O presidente religa o Terminal de Ponto em Visão C&O › Módulos do produto.';

/** Por quantos dias a marcação que não foi gravada aparece para a pessoa (o terminal e o "Meu ponto"). */
export const DIAS_DAS_NAO_GRAVADAS = 7;

export type EstadoDoPontoNaLoja = 'normal' | 'secullum' | 'desligado';
export interface PontoNaLoja {
  estado: EstadoDoPontoNaLoja;
  /** 'secullum': desde quando a loja bate o ponto na Secullum; 'desligado': desde quando saiu; 'normal': nulo. */
  desde: Date | null;
}

/** Uma marcação do terminal do Regem feita depois da ligação, que a nuvem não gravou. */
export interface MarcacaoNaoGravada {
  id: string;
  colaboradorId: string | null;
  unidadeId: string | null;
  tipo: string;
  /** A hora como o aparelho marcou (ISO). */
  marcadoEm: string;
  /** Desde quando a loja bate o ponto na Secullum (ISO; nulo quando não se sabe). */
  desde: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NORMAL: PontoNaLoja = { estado: 'normal', desde: null };
const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const iso = (v: unknown): string | null => {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
};
const semTabela = (e: any) => ['42P01', '42703'].includes(e?.code ?? e?.cause?.code);

/** A marca de cada loja pedida (a chave como veio, em minúsculas); loja sem linha = 'normal'. Uma consulta. */
export async function pontoNasLojas(exec: any, tenantId: string, unidadeIds: Array<string | null | undefined>): Promise<Map<string, PontoNaLoja>> {
  const ids = [...new Set(unidadeIds.filter((u): u is string => typeof u === 'string' && UUID.test(u)).map((u) => u.toLowerCase()))];
  const fora = new Map<string, PontoNaLoja>(ids.map((u) => [u, NORMAL]));
  if (!ids.length || typeof tenantId !== 'string' || !UUID.test(tenantId)) return fora;
  const r = linhas(
    await exec.execute(sql`
      select unidade_id::text as "unidadeId", ativo, updated_at as "desde" from modulo_ativacao
       where tenant_id = ${tenantId}::uuid and modulo = ${MARCA_DO_PONTO_OFICIAL}
         and unidade_id = any(${`{${ids.join(',')}}`}::uuid[])`),
  );
  for (const l of r) {
    const desde = iso(l.desde);
    fora.set(String(l.unidadeId).toLowerCase(), { estado: l.ativo ? 'secullum' : 'desligado', desde: desde ? new Date(desde) : null });
  }
  return fora;
}

export async function pontoNaLoja(exec: any, tenantId: string, unidadeId: string | null | undefined): Promise<PontoNaLoja> {
  if (typeof unidadeId !== 'string' || !UUID.test(unidadeId)) return NORMAL;
  return (await pontoNasLojas(exec, tenantId, [unidadeId])).get(unidadeId.toLowerCase()) ?? NORMAL;
}

/** A recusa de quem tenta marcar numa das lojas (o terminal, o "Meu ponto"): a Secullum vence o desligado; nada → nulo. */
export function recusaDaMarcacao(lojas: PontoNaLoja[]): ConflictException | null {
  const sec = lojas.find((p) => p.estado === 'secullum');
  if (sec)
    return new ConflictException({ statusCode: 409, code: CODIGO_PONTO_NA_SECULLUM, message: FRASE_PONTO_NA_SECULLUM, desde: iso(sec.desde) });
  const desl = lojas.find((p) => p.estado === 'desligado');
  if (desl)
    return new ConflictException({ statusCode: 409, code: CODIGO_PONTO_DO_REGEM_DESLIGADO, message: FRASE_PONTO_DO_REGEM_DESLIGADO, desde: iso(desl.desde) });
  return null;
}

/** A trava das portas de marcação (terminal, "Meu ponto"): lê a marca das lojas e recusa (409) se alguma bate na Secullum. */
export async function exigirPontoDoRegemNaLoja(exec: any, tenantId: string, unidadeIds: Array<string | null | undefined>): Promise<void> {
  const r = recusaDaMarcacao([...(await pontoNasLojas(exec, tenantId, unidadeIds)).values()]);
  if (r) throw r;
}

// ── Na NUVEM: os períodos em que cada loja teve o ponto oficial ligado (`secullum_loja_periodo`, mig 588) — a régua da
// marcação que chega pelo sincronismo e da marcação esquecida incluída pela gestão. A hora é a do aparelho corrigida pela hora
// do servidor (PS-4): `corrigida = marcado_em − desvio` (+ adiantado). Dentro de um período = recusada.

export interface PeriodoDaSecullum {
  unidadeId: string;
  de: Date;
  /** Nulo = a loja continua ligada. */
  ate: Date | null;
}

/** O teto do desvio aceito (a assinatura do envio já recusa mais de 15 minutos). */
const DESVIO_MAXIMO_MS = 15 * 60_000;

/**
 * O desvio do relógio do servidor da loja no ENVIO, pela hora da assinatura (`ts`, a hora da loja quando assinou) contra a da
 * nuvem agora: + adiantado, − atrasado, em ms; sem a hora (o envio sem assinatura) ou ilegível = 0; no máximo 15 minutos.
 */
export function desvioDoEnvioMs(ts: unknown, agoraMs = Date.now()): number {
  const t = typeof ts === 'string' && ts ? Date.parse(ts) : NaN;
  if (!Number.isFinite(t)) return 0;
  return Math.max(-DESVIO_MAXIMO_MS, Math.min(DESVIO_MAXIMO_MS, Math.round(t - agoraMs)));
}

/** Os períodos das lojas pedidas; o banco sem a 588 (o servidor da loja, o banco de teste da loja) = nenhum. */
export async function periodosDaSecullum(exec: any, tenantId: string, unidadeIds: Array<string | null | undefined>): Promise<PeriodoDaSecullum[]> {
  const ids = [...new Set(unidadeIds.filter((u): u is string => typeof u === 'string' && UUID.test(u)).map((u) => u.toLowerCase()))];
  if (!ids.length || !UUID.test(tenantId) || ehServidorLocal()) return [];
  try {
    return linhas(
      await exec.execute(sql`
        select unidade_id::text as "unidadeId", de, ate from secullum_loja_periodo
         where tenant_id = ${tenantId}::uuid and unidade_id = any(${`{${ids.join(',')}}`}::uuid[])`),
    ).map((p) => ({ unidadeId: String(p.unidadeId).toLowerCase(), de: new Date(p.de), ate: p.ate ? new Date(p.ate) : null }));
  } catch (e: any) {
    if (semTabela(e)) return [];
    throw e;
  }
}

/** O período da loja que cobre o instante (já corrigido), ou nulo. `de` entra; `ate` não (a hora em que saiu já é do Regem). */
export function periodoQueCobre(periodos: PeriodoDaSecullum[], unidadeId: unknown, instanteMs: number): PeriodoDaSecullum | null {
  if (typeof unidadeId !== 'string' || !Number.isFinite(instanteMs)) return null;
  const u = unidadeId.toLowerCase();
  return periodos.find((p) => p.unidadeId === u && instanteMs >= p.de.getTime() && (p.ate === null || instanteMs < p.ate.getTime())) ?? null;
}

export interface MarcacaoRecusadaNoEnvio {
  linha: any;
  periodo: PeriodoDaSecullum;
  corrigidaMs: number;
}

/**
 * O lote de `ponto_marcacao` que chegou da loja, separado: as que entram como sempre e as feitas DENTRO de um período da
 * Secullum (recusadas). Linha sem loja ou sem hora legível entra (não há como decidir — a porta da loja já recusa o que sabe).
 */
export async function separarMarcacoesDaSecullum(
  exec: any,
  tenantId: string,
  linhasDoLote: any[],
  desvioMs: number,
): Promise<{ aceitas: any[]; recusadas: MarcacaoRecusadaNoEnvio[] }> {
  const periodos = await periodosDaSecullum(exec, tenantId, linhasDoLote.map((l) => l?.unidade_id));
  if (!periodos.length) return { aceitas: linhasDoLote, recusadas: [] };
  const aceitas: any[] = [];
  const recusadas: MarcacaoRecusadaNoEnvio[] = [];
  for (const l of linhasDoLote) {
    const t = Date.parse(String(l?.marcado_em ?? ''));
    const corrigidaMs = Number.isFinite(t) ? t - desvioMs : NaN;
    const periodo = Number.isFinite(corrigidaMs) ? periodoQueCobre(periodos, l?.unidade_id, corrigidaMs) : null;
    if (periodo) recusadas.push({ linha: l, periodo, corrigidaMs });
    else aceitas.push(l);
  }
  return { aceitas, recusadas };
}

const uuidOuNulo = (v: unknown) => (typeof v === 'string' && UUID.test(v) ? v.toLowerCase() : null);
const textoCurto = (v: unknown, max: number) => (typeof v === 'string' && v ? v.slice(0, max) : null);

/**
 * Guarda as recusadas (sem a foto) em `ponto_marcacao_recusada`, pelo id da marcação na loja: o reenvio não duplica
 * (`on conflict (id) do nothing`). Um comando só para o lote. Devolve quantas entraram agora.
 */
export async function gravarMarcacoesRecusadas(exec: any, tenantId: string, recusadas: MarcacaoRecusadaNoEnvio[], desvioMs: number): Promise<number> {
  const itens = recusadas
    .map((r) => ({
      id: uuidOuNulo(r.linha?.id),
      unidade_id: uuidOuNulo(r.linha?.unidade_id),
      colaborador_id: uuidOuNulo(r.linha?.colaborador_id),
      equipamento_id: uuidOuNulo(r.linha?.equipamento_id),
      nsr: Number.isSafeInteger(Number(r.linha?.nsr)) ? Number(r.linha.nsr) : null,
      tipo: textoCurto(r.linha?.tipo, 30) ?? 'desconhecido',
      marcado_em: new Date(r.corrigidaMs + desvioMs).toISOString(),
      marcado_em_corrigido: new Date(r.corrigidaMs).toISOString(),
      desvio_ms: desvioMs,
      origem: textoCurto(r.linha?.origem, 20),
      registrado_por_id: uuidOuNulo(r.linha?.registrado_por_id),
      hash: textoCurto(r.linha?.hash, 64),
      periodo_de: r.periodo.de.toISOString(),
    }))
    .filter((x) => x.id);
  if (!itens.length) return 0;
  const r: any = await exec.execute(sql`
    insert into ponto_marcacao_recusada (id, tenant_id, unidade_id, colaborador_id, equipamento_id, nsr, tipo, marcado_em,
                                         marcado_em_corrigido, desvio_ms, origem, registrado_por_id, hash, periodo_de)
    select x.id, ${tenantId}::uuid, x.unidade_id, x.colaborador_id, x.equipamento_id, x.nsr, x.tipo, x.marcado_em,
           x.marcado_em_corrigido, x.desvio_ms, x.origem, x.registrado_por_id, x.hash, x.periodo_de
      from jsonb_to_recordset(${JSON.stringify(itens)}::jsonb)
           as x(id uuid, unidade_id uuid, colaborador_id uuid, equipamento_id uuid, nsr bigint, tipo text, marcado_em timestamptz,
                marcado_em_corrigido timestamptz, desvio_ms int, origem text, registrado_por_id uuid, hash text, periodo_de timestamptz)
    on conflict (id) do nothing`);
  return Number(r?.rowCount ?? 0);
}

/**
 * PS-11 (o arquivo do ponto do mês): as lojas que bateram o ponto na Secullum em algum dia do mês (`competencia` =
 * "AAAA-MM-01", o mês no fuso da operação). Na NUVEM, pelos períodos (`secullum_loja_periodo`); no SERVIDOR DA LOJA (que não
 * tem os períodos), as lojas com a marca ligada agora. O arquivo do Regem do mês deixa as pessoas dessas lojas de fora — o
 * oficial delas sai da Secullum. O banco sem a tabela = nenhuma.
 */
export async function lojasDaSecullumNoMes(exec: any, tenantId: string, competencia: string): Promise<string[]> {
  if (!UUID.test(tenantId) || !/^\d{4}-\d{2}-01$/.test(String(competencia))) return [];
  try {
    if (ehServidorLocal())
      return linhas(
        await exec.execute(sql`
          select unidade_id::text as u from modulo_ativacao
           where tenant_id = ${tenantId}::uuid and modulo = ${MARCA_DO_PONTO_OFICIAL} and ativo and unidade_id is not null`),
      ).map((l) => String(l.u).toLowerCase());
    return linhas(
      await exec.execute(sql`
        select distinct unidade_id::text as u from secullum_loja_periodo
         where tenant_id = ${tenantId}::uuid
           and de < ((${competencia}::date + interval '1 month')::timestamp at time zone ${FUSO_SQL})
           and (ate is null or ate > (${competencia}::date::timestamp at time zone ${FUSO_SQL}))`),
    ).map((l) => String(l.u).toLowerCase());
  } catch (e: any) {
    if (semTabela(e)) return [];
    throw e;
  }
}

/**
 * O mês da troca, CADA DIA DE UMA FONTE SÓ (item 4 das lacunas da PR, decidido pela regra das recomendadas em 19/12/2026): antes
 * do dia da ligação da loja, o arquivo e o fechamento do Regem; do dia da ligação em diante, a Secullum; o dia em que a loja saiu
 * da Secullum já volta a ser do Regem. Devolve, por loja (a chave em minúsculas), os dias do mês ("AAAA-MM-DD", no fuso da
 * operação) que são da Secullum — a loja fora do mapa é do Regem o mês inteiro. Na NUVEM, pelos períodos
 * (`secullum_loja_periodo`); no SERVIDOR DA LOJA (que não tem os períodos), pela marca ligada agora: do dia dela até o fim do
 * mês. O banco sem a tabela = nenhuma. Uma consulta.
 */
export async function diasDaSecullumNoMes(exec: any, tenantId: string, competencia: string): Promise<Map<string, Set<string>>> {
  const mapa = new Map<string, Set<string>>();
  if (!UUID.test(tenantId) || !/^\d{4}-\d{2}-01$/.test(String(competencia))) return mapa;
  const ultimo = sql`(${competencia}::date + interval '1 month' - interval '1 day')::date`;
  try {
    const r = ehServidorLocal()
      ? linhas(
          await exec.execute(sql`
            select ma.unidade_id::text as u, d::date::text as dia
              from modulo_ativacao ma,
                   generate_series(greatest((ma.updated_at at time zone ${FUSO_SQL})::date, ${competencia}::date), ${ultimo}, interval '1 day') d
             where ma.tenant_id = ${tenantId}::uuid and ma.modulo = ${MARCA_DO_PONTO_OFICIAL} and ma.ativo and ma.unidade_id is not null`),
        )
      : linhas(
          await exec.execute(sql`
            select p.unidade_id::text as u, d::date::text as dia
              from secullum_loja_periodo p,
                   generate_series(greatest((p.de at time zone ${FUSO_SQL})::date, ${competencia}::date),
                                   least(coalesce((p.ate at time zone ${FUSO_SQL})::date - 1, ${ultimo}), ${ultimo}),
                                   interval '1 day') d
             where p.tenant_id = ${tenantId}::uuid
               and p.de < ((${competencia}::date + interval '1 month')::timestamp at time zone ${FUSO_SQL})
               and (p.ate is null or p.ate > (${competencia}::date::timestamp at time zone ${FUSO_SQL}))`),
        );
    for (const l of r) {
      const u = String(l.u).toLowerCase();
      if (!mapa.has(u)) mapa.set(u, new Set());
      (mapa.get(u) as Set<string>).add(String(l.dia));
    }
    return mapa;
  } catch (e: any) {
    if (semTabela(e)) return mapa;
    throw e;
  }
}

/** Quantos dias tem o mês da competência ("AAAA-MM-01"). */
export function diasNoMes(competencia: string): number {
  const [a, m] = String(competencia).split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).getUTCDate();
}

/** As lojas que estão na Secullum o MÊS INTEIRO (o arquivo do Regem não leva ninguém delas). */
export function lojasComOMesInteiroNaSecullum(dias: Map<string, Set<string>>, competencia: string): string[] {
  const n = diasNoMes(competencia);
  return [...dias.entries()].filter(([, s]) => s.size >= n).map(([u]) => u);
}

/** O dia ("AAAA-MM-DD") da pessoa da loja é do Regem? (A pessoa sem loja é sempre do Regem.) */
export function diaDoRegem(dias: Map<string, Set<string>>, unidadeId: string | null | undefined, dia: string): boolean {
  if (typeof unidadeId !== 'string') return true;
  return !dias.get(unidadeId.toLowerCase())?.has(dia);
}

/** O desvio do relógio DESTE servidor da loja contra a nuvem, medido pelo daemon (+ adiantado, − atrasado), em ms; nada = 0. */
export async function desvioDoRelogioDaLojaMs(exec: any): Promise<number> {
  try {
    const [l] = linhas(await exec.execute(sql`select valor from sync_state where chave = 'relogio_desvio_s'`));
    const s = Number(l?.valor);
    return Number.isFinite(s) ? Math.round(s * 1000) : 0;
  } catch (e: any) {
    if (semTabela(e)) return 0; // o daemon ainda não rodou nesta instalação: nada medido
    throw e;
  }
}

/**
 * As marcações da PESSOA feitas no terminal do Regem depois da ligação, que a nuvem não gravou — dos últimos 7 dias. Na
 * NUVEM, as que ela recusou quando chegaram (`ponto_marcacao_recusada`, mig 588); no SERVIDOR DA LOJA, as que ele gravou antes
 * de a marca descer (sem internet), pela mesma régua da nuvem: feitas numa loja com a marca 'secullum', com a hora do aparelho
 * corrigida pelo desvio medido (`relogio_desvio_s`) igual ou depois do `desde`. "Não li" não vira lista vazia calada: a falha
 * sobe; a tabela que não existe (o banco sem a 588) = nada.
 */
export async function marcacoesNaoGravadasDaPessoa(exec: any, tenantId: string, colaboradorId: string | null | undefined): Promise<MarcacaoNaoGravada[]> {
  if (typeof colaboradorId !== 'string' || !UUID.test(colaboradorId) || !UUID.test(tenantId)) return [];
  if (!ehServidorLocal()) {
    try {
      return linhas(
        await exec.execute(sql`
          select id::text as id, colaborador_id::text as "colaboradorId", unidade_id::text as "unidadeId", tipo,
                 marcado_em as "marcadoEm", periodo_de as desde
            from ponto_marcacao_recusada
           where tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid
             and marcado_em > now() - make_interval(days => ${DIAS_DAS_NAO_GRAVADAS}::int)
           order by marcado_em desc, id
           limit 20`),
      ).map(paraNaoGravada);
    } catch (e: any) {
      if (semTabela(e)) return [];
      throw e;
    }
  }
  const desvio = await desvioDoRelogioDaLojaMs(exec);
  return linhas(
    await exec.execute(sql`
      select m.id::text as id, m.colaborador_id::text as "colaboradorId", m.unidade_id::text as "unidadeId", m.tipo,
             m.marcado_em as "marcadoEm", ma.updated_at as desde
        from ponto_marcacao m
        join modulo_ativacao ma on ma.tenant_id = m.tenant_id and ma.unidade_id = m.unidade_id
                               and ma.modulo = ${MARCA_DO_PONTO_OFICIAL} and ma.ativo
       where m.tenant_id = ${tenantId}::uuid and m.colaborador_id = ${colaboradorId}::uuid
         and m.marcado_em - make_interval(secs => ${desvio / 1000}::double precision) >= ma.updated_at
         and m.marcado_em > now() - make_interval(days => ${DIAS_DAS_NAO_GRAVADAS}::int)
       order by m.marcado_em desc, m.id
       limit 20`),
  ).map(paraNaoGravada);
}

function paraNaoGravada(l: any): MarcacaoNaoGravada {
  return {
    id: String(l.id),
    colaboradorId: l.colaboradorId ?? null,
    unidadeId: l.unidadeId ?? null,
    tipo: String(l.tipo),
    marcadoEm: iso(l.marcadoEm) as string,
    desde: iso(l.desde),
  };
}

/** O que o terminal e o "Meu ponto" leem antes de tentar marcar (a resposta do PIN e o `GET /ponto/situacao`). */
export interface SituacaoDoPontoParaATela {
  unidadeId: string | null;
  /** A loja bate o ponto na Secullum: o terminal e o "Meu ponto" não marcam. Nulo = não deu para ler (a porta confere de novo). */
  pontoNaSecullum: boolean | null;
  pontoNaSecullumDesde: string | null;
  /** A loja saiu da Secullum com "continua sem marcar" (PS-5): o ponto do Regem segue desligado até o presidente religar. */
  pontoDoRegemDesligado: boolean | null;
  /** O código e a frase da recusa que a marcação teria agora (nulo = marca). */
  codigo: typeof CODIGO_PONTO_NA_SECULLUM | typeof CODIGO_PONTO_DO_REGEM_DESLIGADO | null;
  frase: string | null;
  /** As marcações da pessoa que não foram gravadas (feitas no terminal sem internet depois da ligação). */
  marcacoesNaoGravadas: MarcacaoNaoGravada[];
  /** A lista acima foi lida? `false` = não deu para ler (V37: "não li" ≠ "nenhuma"). */
  marcacoesNaoGravadasLidas: boolean;
}

/** A situação do ponto de uma loja para a tela, com as marcações não gravadas da pessoa. Nunca lança: o que não leu vira nulo. */
export async function situacaoDoPontoParaATela(
  exec: any,
  tenantId: string,
  unidadeId: string | null | undefined,
  colaboradorId: string | null | undefined,
  aviso?: (e: unknown) => void,
): Promise<SituacaoDoPontoParaATela> {
  const loja = typeof unidadeId === 'string' && UUID.test(unidadeId) ? unidadeId.toLowerCase() : null;
  const fora: SituacaoDoPontoParaATela = {
    unidadeId: loja,
    pontoNaSecullum: null,
    pontoNaSecullumDesde: null,
    pontoDoRegemDesligado: null,
    codigo: null,
    frase: null,
    marcacoesNaoGravadas: [],
    marcacoesNaoGravadasLidas: false,
  };
  try {
    const p = loja ? await pontoNaLoja(exec, tenantId, loja) : NORMAL;
    fora.pontoNaSecullum = p.estado === 'secullum';
    fora.pontoNaSecullumDesde = p.estado === 'secullum' ? iso(p.desde) : null;
    fora.pontoDoRegemDesligado = p.estado === 'desligado';
    const recusa = recusaDaMarcacao([p])?.getResponse() as any;
    fora.codigo = recusa?.code ?? null;
    fora.frase = recusa?.message ?? null;
  } catch (e) {
    aviso?.(e);
  }
  try {
    fora.marcacoesNaoGravadas = await marcacoesNaoGravadasDaPessoa(exec, tenantId, colaboradorId);
    fora.marcacoesNaoGravadasLidas = true;
  } catch (e) {
    aviso?.(e);
  }
  return fora;
}
