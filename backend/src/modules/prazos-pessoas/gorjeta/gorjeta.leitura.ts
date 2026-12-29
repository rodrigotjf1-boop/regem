// O QUE A DIVISÃO DA GORJETA LÊ DO BANCO: a regra e os pontos que cada loja disse, até quanto ela pode ficar, o mês de cada pessoa no ponto, o
// que já foi fechado e o que aconteceu. Uma consulta por assunto, com a empresa em todo `where` (V130). As contas ficam em `mes-da-gorjeta.ts`, e
// as palavras em `gorjeta-na-tela.ts`.
import { sql } from 'drizzle-orm';
import { noPeriodoAte } from '../../../common/fuso-sql';
import { VINCULOS_DE_EMPREGADO } from '../../colaborador/vinculo';
import { daLojaOuDaEmpresa } from '../../fiscal-conferencia/fiscal-conferencia.leitura';
import { aliquotaDaLoja } from '../../fiscal-conferencia/fiscal-conferencia.prontidao';
import { inteiro, noMes, type Recorte } from '../../pacote-contador/fontes/comum';
import { lerCadaPessoa, type CartoesDoMes } from '../../pacote-contador/fontes/ponto';
import { primeiroDiaDoMes, ultimoDiaDoMes } from '../../pacote-contador/pacote.prazos';
import type { PontoService } from '../../ponto/ponto.service';
import { convencaoDaLoja, lerConvencoes } from '../convencao.leitura';
import { linhas, listaPg, type Executor } from '../prazos-pessoas.comum';
import type { Lojas } from '../prazos-pessoas.leitura';
import type { FormaDeDividir } from './conta-da-gorjeta';
import type { ForaDaDivisao, FuncaoNaGorjeta, NaDivisao, PessoaDoMes, RegraDaLoja } from './mes-da-gorjeta';
import { noPonto, semAHoraDeNinguem } from './ponto-do-mes';
import { tetoDaLoja, type OrigemDaRegra, type Teto } from './regras-da-gorjeta';
import type { FormaDaTaxa } from './taxa-do-mes.leitura';

/* eslint-disable @typescript-eslint/no-explicit-any */

const quandoIso = (v: unknown): string => new Date(v as string).toISOString();

// ─── A regra e os pontos ───────────────────────────────────────────────────────

export interface RegraGravada extends RegraDaLoja {
  /** Quem confirmou, e quando. */
  em: string;
  por: string | null;
}
/** A regra que cada loja confirmou. Quem não está aqui ainda não disse. */
export async function lerRegras(ex: Executor, tenantId: string): Promise<Map<string, RegraGravada>> {
  const lidas = linhas(await ex.execute(sql`
    select unidade_id::text as loja, forma, origem, retem, confirmada_em, confirmada_por_nome
      from gorjeta_regra where tenant_id = ${tenantId}::uuid and forma is not null`));
  return new Map(lidas.map((l): [string, RegraGravada] => [
    l.loja, { forma: l.forma as FormaDeDividir, origem: l.origem as OrigemDaRegra, retem: inteiro(l.retem), em: quandoIso(l.confirmada_em), por: l.confirmada_por_nome ?? null },
  ]));
}

/** Cada loja da empresa com a regra dela, para os Ajustes. */
export async function lerRegraDeCadaLoja(ex: Executor, tenantId: string): Promise<{ id: string; nome: string; regra: RegraGravada | null }[]> {
  const lojas = linhas(await ex.execute(sql`select id::text as id, nome from unidade where tenant_id = ${tenantId}::uuid and deleted_at is null order by nome, id`));
  const regras = await lerRegras(ex, tenantId);
  return lojas.map((l) => ({ id: l.id, nome: l.nome, regra: regras.get(l.id) ?? null }));
}

/** A função é da gerência: nasce fora da divisão. */
export const DA_GERENCIA: readonly string[] = ['gerente', 'presidente'];

export interface FuncaoDaLoja {
  id: string;
  nome: string;
  gerencia: boolean;
  /** O que a loja disse dela. Nulo: ainda não mexeu, e vale o de fábrica. */
  dito: FuncaoNaGorjeta | null;
  /** Quantas pessoas da loja estão nela hoje. */
  pessoas: number;
}
/** As funções que alguém da loja tem, ou teve nos meses que ainda dá para fechar, e as que ela já disse. */
export async function lerFuncoes(ex: Executor, tenantId: string, loja: string, soUma: boolean, desde: string): Promise<FuncaoDaLoja[]> {
  const daLoja = soUma ? sql`(c.unidade_id = ${loja}::uuid or c.unidade_id is null)` : sql`c.unidade_id = ${loja}::uuid`;
  const lidas = linhas(await ex.execute(sql`
    select f.id::text as id, f.nome, f.categoria::text as categoria, g.entra, g.pontos, coalesce(p.hoje, 0)::int as hoje
      from funcao f
      left join gorjeta_funcao g on g.funcao_id = f.id and g.unidade_id = ${loja}::uuid and g.tenant_id = f.tenant_id
      left join (select c.funcao_id, count(*) filter (where c.deleted_at is null) as hoje
                   from colaborador c
                  where c.tenant_id = ${tenantId}::uuid and ${daLoja} and (c.deleted_at is null or ${noPeriodoAte('c.deleted_at', `${desde} 00:00:00`, null)})
                  group by 1) p on p.funcao_id = f.id
     where f.tenant_id = ${tenantId}::uuid and (p.funcao_id is not null or g.funcao_id is not null)
     order by f.nome, f.id`));
  return lidas.map((l) => ({
    id: l.id, nome: String(l.nome).trim(), gerencia: DA_GERENCIA.includes(l.categoria), pessoas: inteiro(l.hoje),
    dito: l.entra === null ? null : { entra: l.entra === true, pontos: l.pontos === null ? null : inteiro(l.pontos) },
  }));
}

// ─── Até quanto a loja pode ficar, e o imposto dela ─────────────────────────────────────────

export interface DaLojaNoFisco {
  teto: Teto;
  /** Nulo: a loja não está no Simples, e a conta de 2027 não é a dela. */
  aliquota: { efetiva: number | null } | null;
}
/** Os regimes com tributação federal diferenciada, pelo CRT da nota: o Simples, o Simples acima do sublimite e o MEI. */
const NO_SIMPLES = [1, 2, 4];

export async function lerNoFisco(ex: Executor, tenantId: string, lojas: Lojas, agora: Date): Promise<Map<string, DaLojaNoFisco>> {
  const configs = linhas(await ex.execute(sql`
    select unidade_id::text as loja, crt, uf, ibscbs_aliquota as "ibscbsAliquota" from fiscal_config where tenant_id = ${tenantId}::uuid order by id`));
  // Sempre com os valores: o teto é o mesmo para quem os vê e para quem não vê.
  const convencoes = await lerConvencoes(ex, { tenantId, comValores: true }, lojas);
  return new Map(lojas.todas.map((l): [string, DaLojaNoFisco] => {
    const cfg = daLojaOuDaEmpresa(configs, l.id!, (c: any) => c.loja ?? null) as any;
    const convencao = convencaoDaLoja(convencoes, l.id, lojas);
    const crt = cfg ? inteiro(cfg.crt) || 1 : null;
    const a = crt === 1 ? aliquotaDaLoja(cfg, agora) : null;
    return [l.id!, {
      teto: tetoDaLoja({ simples: crt === null ? null : NO_SIMPLES.includes(crt), clausula: convencao?.valores.gorjetaNaLoja ?? null, conferida: !!convencao?.conferida }),
      aliquota: a && { efetiva: a.vale ? Number(a.efetiva) : null },
    }];
  }));
}

// ─── As pessoas do mês ─────────────────────────────────────────────────────────

export interface EquipeDoMes {
  pessoas: PessoaDoMes[];
  /** Não há a hora de ninguém: o porquê. */
  semPonto: string | null;
}
/** Quem teve turno, batida ou ajuste no mês, com as horas de cada um. `r.loja` diz a loja; na empresa de uma só, ela é a de todos. */
export async function lerEquipeDoMes(ex: Executor, r: Recorte, ponto: Pick<PontoService, 'espelho'>, cartoes: CartoesDoMes): Promise<EquipeDoMes> {
  const lidas = (await lerCadaPessoa(ex, r, ponto, cartoes, { comPrestador: true })).flatMap((p) => {
    const mes = noPonto(p);
    return mes ? [{ p, mes }] : [];
  });
  const naOutra = r.loja ? await lerQuemEntrouNaOutra(ex, r.tenantId, r.mes, r.loja) : new Map<string, string>();
  return {
    pessoas: lidas.map(({ p, mes }): PessoaDoMes => ({
      id: p.id, nome: p.nome, funcaoId: p.funcaoId, funcao: p.funcao ?? 'Sem função', gerencia: DA_GERENCIA.includes(p.categoria ?? ''), nivel: p.nivel, vinculo: p.vinculo,
      jaEntrouEm: naOutra.get(p.id) ?? null, ponto: mes,
    })),
    semPonto: semAHoraDeNinguem(r.mes, lidas.map((x) => x.mes), lidas.some((x) => x.p.naSecullum !== null)),
  };
}

/** Quem já tem a parte dela neste mês em outra loja, já fechada: a pessoa que mudou de loja no cadastro não recebe duas vezes pelas mesmas horas. */
async function lerQuemEntrouNaOutra(ex: Executor, tenantId: string, mes: string, loja: string): Promise<Map<string, string>> {
  return new Map(linhas(await ex.execute(sql`
    select p.colaborador_id::text as id, u.nome
      from gorjeta_fechamento f
      join gorjeta_parte p on p.fechamento_id = f.id and p.tenant_id = f.tenant_id and p.centavos is not null
      left join unidade u on u.id = f.unidade_id and u.tenant_id = f.tenant_id
     where f.tenant_id = ${tenantId}::uuid and f.mes = ${mes} and f.reaberto_em is null and f.unidade_id <> ${loja}::uuid`))
    .map((l): [string, string] => [l.id, String(l.nome ?? 'que saiu do cadastro').trim()]));
}

/** Destas pessoas, as que hoje são de outra loja: o mês fechado delas não mudou, só o cadastro. */
export async function lerQuemMudouDeLoja(ex: Executor, tenantId: string, loja: string, pessoas: readonly string[]): Promise<Set<string>> {
  if (!pessoas.length) return new Set();
  return new Set(linhas(await ex.execute(sql`
    select id::text as id from colaborador
     where tenant_id = ${tenantId}::uuid and id = any(${listaPg(pessoas)}::uuid[]) and unidade_id is distinct from ${loja}::uuid`)).map((l) => String(l.id)));
}

/** Numa empresa de várias lojas, quem trabalhou no mês e não tem loja no cadastro: a gorjeta dela não entra na divisão de nenhuma. */
export async function lerSemLoja(ex: Executor, tenantId: string, mes: string): Promise<string[]> {
  const [de, ate] = [primeiroDiaDoMes(mes), ultimoDiaDoMes(mes)];
  return linhas(await ex.execute(sql`
    select c.nome from colaborador c
     where c.tenant_id = ${tenantId}::uuid and c.unidade_id is null and c.vinculo::text = any(${`{${VINCULOS_DE_EMPREGADO.join(',')}}`}::text[])
       and (exists (select 1 from ponto_marcacao m where m.tenant_id = c.tenant_id and m.colaborador_id = c.id and ${noMes('m.marcado_em', mes)})
         or exists (select 1 from escala_alocacao ea where ea.tenant_id = c.tenant_id and ea.colaborador_id = c.id and ea.deleted_at is null and ea.status = 'ativa'
                       and ea.data between ${de}::date and ${ate}::date))
     order by c.nome, c.id`)).map((l) => String(l.nome).trim());
}

// ─── O mês fechado ───────────────────────────────────────────────────────────

export interface Fechamento {
  id: string;
  loja: string;
  mes: string;
  regra: RegraGravada;
  /** As funções de quem estava no mês, com os pontos do dia do fechamento. */
  funcoes: { id: string; nome: string; entra: boolean; pontos: number | null }[];
  entrou: FormaDaTaxa[];
  total: number;
  fica: number;
  dividido: number;
  pessoas: number;
  em: string;
  porId: string | null;
  por: string | null;
}
export interface Reabertura {
  em: string;
  por: string | null;
  motivo: string;
}
const COLUNAS_DO_FECHAMENTO = sql`f.id::text as id, f.unidade_id::text as loja, f.mes, f.forma, f.origem, f.retem, f.regra_em, f.regra_por_nome, f.funcoes, f.entrou, f.total, f.fica,
  f.dividido, f.pessoas, f.fechado_em, f.fechado_por::text as fechado_por, f.fechado_por_nome, f.reaberto_em, f.reaberto_por_nome, f.reaberto_motivo`;
const fechamento = (l: any): Fechamento => ({
  id: l.id, loja: l.loja, mes: l.mes,
  regra: { forma: l.forma, origem: l.origem, retem: inteiro(l.retem), em: quandoIso(l.regra_em), por: l.regra_por_nome ?? null },
  funcoes: Array.isArray(l.funcoes) ? l.funcoes : [], entrou: Array.isArray(l.entrou) ? l.entrou : [],
  total: inteiro(l.total), fica: inteiro(l.fica), dividido: inteiro(l.dividido), pessoas: inteiro(l.pessoas),
  em: quandoIso(l.fechado_em), porId: l.fechado_por ?? null, por: l.fechado_por_nome ?? null,
});

/** O mês fechado de cada loja e, onde ele está aberto de novo, a última reabertura. */
export async function lerFechados(ex: Executor, tenantId: string, mes: string): Promise<{ fechados: Map<string, Fechamento>; reabertos: Map<string, Reabertura> }> {
  const lidos = linhas(await ex.execute(sql`
    select ${COLUNAS_DO_FECHAMENTO} from gorjeta_fechamento f where f.tenant_id = ${tenantId}::uuid and f.mes = ${mes} order by f.fechado_em, f.id`));
  const fechados = new Map<string, Fechamento>();
  const reabertos = new Map<string, Reabertura>();
  for (const l of lidos) {
    if (l.reaberto_em === null) fechados.set(l.loja, fechamento(l));
    else reabertos.set(l.loja, { em: quandoIso(l.reaberto_em), por: l.reaberto_por_nome ?? null, motivo: String(l.reaberto_motivo) });
  }
  for (const loja of fechados.keys()) reabertos.delete(loja);
  return { fechados, reabertos };
}

/** Um fechamento pelo id, mesmo que já tenha sido reaberto. */
export async function lerFechamento(ex: Executor, tenantId: string, id: string): Promise<(Fechamento & { reaberto: boolean }) | null> {
  const [l] = linhas(await ex.execute(sql`select ${COLUNAS_DO_FECHAMENTO} from gorjeta_fechamento f where f.tenant_id = ${tenantId}::uuid and f.id = ${id}::uuid`));
  return l ? { ...fechamento(l), reaberto: l.reaberto_em !== null } : null;
}

/** A parte de cada um no mês fechado, e quem ficou de fora. */
export async function lerPartes(ex: Executor, tenantId: string, fechamentos: readonly string[]): Promise<Map<string, { dentro: (NaDivisao & { funcaoId: string | null })[]; fora: ForaDaDivisao[] }>> {
  const partes = new Map(fechamentos.map((id) => [id, { dentro: [] as (NaDivisao & { funcaoId: string | null })[], fora: [] as ForaDaDivisao[] }]));
  if (!fechamentos.length) return partes;
  const lidas = linhas(await ex.execute(sql`
    select fechamento_id::text as fechamento, colaborador_id::text as id, nome, funcao_id::text as funcao_id, funcao, pontos, minutos, centavos, nota, fora, por_escolha, so_presidente
      from gorjeta_parte where tenant_id = ${tenantId}::uuid and fechamento_id = any(${listaPg(fechamentos)}::uuid[]) order by fechamento_id, ordem, colaborador_id`));
  for (const l of lidas) {
    const { id, nome, funcao } = l;
    const p = partes.get(l.fechamento)!;
    if (l.fora !== null) p.fora.push({ id, nome, funcao, porque: l.fora, porEscolha: l.por_escolha === true, soPresidente: l.so_presidente === true });
    else
      p.dentro.push({
        id, nome, funcao, funcaoId: l.funcao_id ?? null, pontos: l.pontos === null ? null : inteiro(l.pontos), minutos: l.minutos === null ? null : inteiro(l.minutos),
        nota: l.nota ?? null, pendente: false, centavos: inteiro(l.centavos),
      });
  }
  return partes;
}

// ─── O que aconteceu ──────────────────────────────────────────────────────────

export const ACOES_DA_GORJETA = ['regra', 'conferiu', 'fechou', 'reabriu', 'mandou', 'perguntou', 'folha'] as const;
export type AcaoDaGorjeta = (typeof ACOES_DA_GORJETA)[number];
export interface EventoDaGorjeta {
  id: string;
  acao: AcaoDaGorjeta;
  mes: string | null;
  fechamentoId: string | null;
  detalhe: Record<string, any>;
  porId: string | null;
  nome: string | null;
  perfil: string | null;
  em: string;
}
/** Quando cada empresa mexeu na gorjeta pela última vez: o que se leu antes disso não vale mais. */
export async function lerUltimasMudancas(ex: Executor, empresas: readonly string[]): Promise<Map<string, Date>> {
  if (!empresas.length) return new Map();
  const lidas = linhas(await ex.execute(sql`
    select tenant_id::text as empresa, to_char(max(criado_em) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as em
      from gorjeta_evento where tenant_id = any(${listaPg(empresas)}::uuid[]) group by tenant_id`));
  return new Map(lidas.map((l) => [l.empresa as string, new Date(l.em)]));
}

/** Os de um mês da loja e as mudanças da regra dela, do mais novo ao mais velho. Quem não é o presidente não recebe os que são só dele. */
export async function lerEventos(ex: Executor, tenantId: string, loja: string, mes: string, ehPresidente: boolean): Promise<EventoDaGorjeta[]> {
  return linhas(await ex.execute(sql`
    select id::text as id, acao, mes, fechamento_id::text as fechamento_id, detalhe, quem_id::text as quem_id, quem_nome, perfil, criado_em
      from gorjeta_evento
     where tenant_id = ${tenantId}::uuid and unidade_id = ${loja}::uuid and (mes = ${mes} or mes is null) ${ehPresidente ? sql`` : sql`and not so_presidente`}
     order by ordem desc limit 60`)).map((l) => ({
    id: l.id, acao: l.acao, mes: l.mes ?? null, fechamentoId: l.fechamento_id ?? null, detalhe: l.detalhe ?? {}, porId: l.quem_id ?? null, nome: l.quem_nome ?? null,
    perfil: l.perfil ?? null, em: quandoIso(l.criado_em),
  }));
}

