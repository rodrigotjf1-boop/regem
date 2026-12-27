import { sql } from 'drizzle-orm';
import { fatorParaEstoque } from '../../common/conversao-unidade';
import { somarDias } from '../../common/data';
import type { RelogioDaLoja } from '../cozinha/cozinha-contas';
import { lerAjustes as lerAjustesDaCozinha, lerPorcoesFritas } from '../cozinha/cozinha-dados';
import { FOLGA_DA_EMPRESA, FOLGA_DA_EQUIPE, ORIGENS_DO_PRAZO, type OrigemDoPrazo, type Parada, type Prazo, prazoValido, type Registro } from './manutencao-contas';
import { emMs, type Executor, linhas, listaPg, versaoDe } from './manutencao.comum';
import { type TipoDeAparelho, tipoConhecido } from './prazos-sugeridos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS LEITURAS DA MANUTENÇÃO (mig 627). Cada uma diz a empresa e a loja; as contas ficam em `manutencao-contas.ts` e as frases em
// `manutencao-tela.ts`. As datas do banco chegam como texto (AAAA-MM-DD) e os instantes, em milissegundos.

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const texto = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));

// ───────────────────────────────────────────── os ajustes ──────────────────────────────────

export type PrazoCurto = 'propor' | 'avisar';
export interface AjustesDaManutencao {
  lembrar: boolean;
  folgaEquipe: number;
  prazoCurto: PrazoCurto;
  gerenteVeValor: boolean;
  /** Os nomes das tarefas de todo dia que a agenda mostra. */
  tarefas: string[];
  /** "0" = a loja ainda não mexeu: valem os de fábrica. */
  versao: string;
  mudadoEm: number | null;
  mudadoPor: string | null;
}
export const DE_FABRICA: AjustesDaManutencao = {
  lembrar: false,
  folgaEquipe: FOLGA_DA_EQUIPE,
  prazoCurto: 'propor',
  gerenteVeValor: false,
  tarefas: [],
  versao: '0',
  mudadoEm: null,
  mudadoPor: null,
};

/** Os ajustes de cada loja. A que nunca mexeu tem os de fábrica: não há ajuste da empresa inteira. */
export async function lerAjustes(ex: Executor, tenantId: string, lojas: readonly string[], travar = false): Promise<Map<string, AjustesDaManutencao>> {
  const de = new Map(lojas.map((l) => [l, DE_FABRICA]));
  if (!lojas.length) return de;
  const lidos = linhas(
    await ex.execute(sql`
      select unidade_id::text as loja, lembrar, folga_equipe as "folgaEquipe", prazo_curto as "prazoCurto", gerente_ve_valor as "gerenteVeValor", tarefas,
             ${versaoDe(sql`updated_at`)} as versao, ${emMs(sql`updated_at`)} as "mudadoEm", mudado_por_nome as "mudadoPor"
        from manutencao_config
       where tenant_id = ${tenantId}::uuid and unidade_id = any(${listaPg(lojas)}::uuid[]) ${travar ? sql`for update` : sql``}`),
  );
  for (const l of lidos)
    de.set(String(l.loja), {
      lembrar: l.lembrar === true,
      folgaEquipe: Number(l.folgaEquipe),
      prazoCurto: l.prazoCurto === 'avisar' ? 'avisar' : 'propor',
      gerenteVeValor: l.gerenteVeValor === true,
      tarefas: Array.isArray(l.tarefas) ? l.tarefas.filter((t: unknown): t is string => typeof t === 'string') : [],
      versao: String(l.versao),
      mudadoEm: num(l.mudadoEm),
      mudadoPor: texto(l.mudadoPor),
    });
  return de;
}

// ───────────────────────────────────────────── os aparelhos ─────────────────────────────────

export interface AparelhoLido {
  id: string;
  lojaId: string;
  nome: string;
  tipo: TipoDeAparelho;
  emUso: boolean;
  marcaModelo: string | null;
  serie: string | null;
  compradoEm: string | null;
  garantiaMeses: number | null;
  btu: number | null;
  etiquetaRef: string | null;
  /** A última anotação de "parou" ou "voltou". */
  ultimaParada: { tipo: 'parou' | 'voltou'; dia: string } | null;
  /** A linha do aparelho e quantas vezes se anotou que parou ou voltou: as duas mudam a versão que a tela confere. */
  versao: string;
}

/** Os aparelhos das lojas, também os fora de uso. `id` = só este; `travar` segura a linha dele até o fim da transação. */
export async function lerAparelhos(ex: Executor, tenantId: string, lojas: readonly string[], so: { id?: string; travar?: boolean } = {}): Promise<AparelhoLido[]> {
  if (!lojas.length) return [];
  if (so.travar && so.id) await ex.execute(sql`select 1 from aparelho where id = ${so.id}::uuid and tenant_id = ${tenantId}::uuid for update`);
  return linhas(
    await ex.execute(sql`
      select a.id::text as id, a.unidade_id::text as "lojaId", a.nome, a.tipo, a.em_uso as "emUso", a.marca_modelo as "marcaModelo", a.serie, a.comprado_em::text as "compradoEm",
             a.garantia_meses as "garantiaMeses", a.btu, a.etiqueta_ref as "etiquetaRef", p.tipo as "paradaTipo", p.dia::text as "paradaDia",
             ${versaoDe(sql`a.updated_at`)} || '-' || (select count(*) from aparelho_parada x where x.aparelho_id = a.id and x.tenant_id = a.tenant_id) as versao
        from aparelho a
        left join lateral (
          select x.tipo, x.dia from aparelho_parada x where x.aparelho_id = a.id and x.tenant_id = a.tenant_id order by x.em desc, x.id desc limit 1) p on true
       where a.tenant_id = ${tenantId}::uuid and a.unidade_id = any(${listaPg(lojas)}::uuid[]) and a.deleted_at is null ${so.id ? sql`and a.id = ${so.id}::uuid` : sql``}
       order by lower(a.nome) collate "C", a.id`),
  ).map((l) => ({
    id: String(l.id),
    lojaId: String(l.lojaId),
    nome: String(l.nome),
    tipo: tipoConhecido(l.tipo),
    emUso: l.emUso === true,
    marcaModelo: texto(l.marcaModelo),
    serie: texto(l.serie),
    compradoEm: texto(l.compradoEm),
    garantiaMeses: num(l.garantiaMeses),
    btu: num(l.btu),
    etiquetaRef: texto(l.etiquetaRef),
    ultimaParada: l.paradaTipo ? { tipo: l.paradaTipo === 'parou' ? 'parou' : 'voltou', dia: String(l.paradaDia) } : null,
    versao: String(l.versao),
  }));
}

export interface ParadaLida extends Parada {
  nota: string | null;
  porNome: string | null;
}

/** Quando este aparelho parou e voltou, do mais novo para o mais antigo. */
export async function lerParadas(ex: Executor, tenantId: string, aparelhoId: string, limite: number): Promise<ParadaLida[]> {
  return linhas(
    await ex.execute(sql`
      select id::text as id, tipo, dia::text as dia, nota, por_nome as "porNome", ${emMs(sql`em`)} as em
        from aparelho_parada where aparelho_id = ${aparelhoId}::uuid and tenant_id = ${tenantId}::uuid order by aparelho_parada.em desc, id desc limit ${limite}`),
  ).map((l) => ({ id: String(l.id), tipo: l.tipo === 'parou' ? 'parou' : 'voltou', dia: String(l.dia), em: Number(l.em), nota: texto(l.nota), porNome: texto(l.porNome) }));
}

// ───────────────────────────────────────────── os serviços da agenda ─────────────────────────────

export interface ServicoLido {
  id: string;
  lojaId: string;
  aparelhoId: string | null;
  aparelhoTipo: TipoDeAparelho | null;
  chave: string;
  /** O nome do aparelho de agora; no que não é de um aparelho, o que foi escrito. */
  nome: string;
  que: string;
  prazo: Prazo | null;
  origem: OrigemDoPrazo | null;
  origemTexto: string | null;
  origemUrl: string | null;
  empresa: boolean;
  empresaNome: string | null;
  folga: number | null;
  ultimaInformada: string | null;
  quandoEncher: boolean;
  cabe: number | null;
  tem: number | null;
  temNoDia: string | null;
  temEm: number | null;
  /** O que a pessoa informou. O que se conta pela venda vem de `oleoPorDia`. */
  porDia: number | null;
  papelTipo: string | null;
  papelId: string | null;
  emUso: boolean;
  /** O aparelho dele está em uso? Verdadeiro também no que não é de um aparelho. */
  aparelhoEmUso: boolean;
  /** A linha do serviço e quantas anotações ele tem: as duas mudam a versão que a tela confere. */
  versao: string;
}

/** Do serviço, só o que decide a data e diz de onde ela veio. */
export type ServicoParaAConta = Pick<
  ServicoLido,
  'prazo' | 'origemTexto' | 'empresa' | 'folga' | 'ultimaInformada' | 'quandoEncher' | 'cabe' | 'tem' | 'temNoDia' | 'temEm' | 'porDia'
>;

/** Sem a origem, não há prazo (MT-3): o número sozinho no banco não vale. */
function prazoDaLinha(l: any): { prazo: Prazo | null; origem: OrigemDoPrazo | null } {
  const prazo: Prazo = { n: Number(l.prazoN), u: l.prazoUnidade };
  const origem = (ORIGENS_DO_PRAZO as readonly unknown[]).includes(l.origem) ? (l.origem as OrigemDoPrazo) : null;
  return l.prazoN !== null && prazoValido(prazo) && origem ? { prazo, origem } : { prazo: null, origem: null };
}

/** As colunas da conta: as mesmas para a tela e para o aviso do Mister. */
const COLUNAS_DA_CONTA = sql`s.prazo_n as "prazoN", s.prazo_unidade as "prazoUnidade", s.origem, s.origem_texto as "origemTexto", s.empresa, s.folga,
             s.ultima_em::text as "ultimaInformada", s.quando_encher as "quandoEncher", s.cabe::float8 as cabe, s.tem::float8 as tem, s.tem_dia::text as "temNoDia",
             ${emMs(sql`s.tem_em`)} as "temEm", s.por_dia::float8 as "porDia"`;

const daConta = (l: any): ServicoParaAConta & Pick<ServicoLido, 'origem'> => ({
  ...prazoDaLinha(l),
  origemTexto: texto(l.origemTexto),
  empresa: l.empresa === true,
  folga: num(l.folga),
  ultimaInformada: texto(l.ultimaInformada),
  quandoEncher: l.quandoEncher === true,
  cabe: num(l.cabe),
  tem: num(l.tem),
  temNoDia: texto(l.temNoDia),
  temEm: num(l.temEm),
  porDia: num(l.porDia),
});

/**
 * O que está na agenda das lojas. O serviço de um aparelho tirado de uso sai da agenda sozinho, sem perder nada: volta quando ele volta.
 * `id` = só este, esteja em uso ou não; `aparelhoId` = só os deste aparelho; `tirados` = os que alguém tirou da agenda.
 */
export async function lerServicos(
  ex: Executor,
  tenantId: string,
  lojas: readonly string[],
  so: { id?: string; aparelhoId?: string; travar?: boolean; tirados?: boolean } = {},
): Promise<ServicoLido[]> {
  if (!lojas.length) return [];
  if (so.travar && so.id) await ex.execute(sql`select 1 from manutencao_servico where id = ${so.id}::uuid and tenant_id = ${tenantId}::uuid for update`);
  return linhas(
    await ex.execute(sql`
      select s.id::text as id, s.unidade_id::text as "lojaId", s.aparelho_id::text as "aparelhoId", a.tipo as "aparelhoTipo", s.chave, coalesce(a.nome, s.nome) as nome, s.que,
             ${COLUNAS_DA_CONTA}, s.origem_url as "origemUrl", s.empresa_nome as "empresaNome", s.papel_tipo as "papelTipo", s.papel_id::text as "papelId",
             s.em_uso as "emUso", (s.aparelho_id is null or coalesce(a.em_uso and a.deleted_at is null, false)) as "aparelhoEmUso",
             ${versaoDe(sql`s.updated_at`)} || '-' || (select count(*) from manutencao_registro r where r.servico_id = s.id and r.tenant_id = s.tenant_id) as versao
        from manutencao_servico s
        left join aparelho a on a.id = s.aparelho_id and a.tenant_id = s.tenant_id
       where s.tenant_id = ${tenantId}::uuid and s.unidade_id = any(${listaPg(lojas)}::uuid[])
         ${so.id ? sql`and s.id = ${so.id}::uuid` : sql`and s.em_uso = ${!so.tirados} and (s.aparelho_id is null or (a.em_uso and a.deleted_at is null))`}
         ${so.aparelhoId ? sql`and s.aparelho_id = ${so.aparelhoId}::uuid` : sql``}
       order by s.id`),
  ).map((l) => ({
    id: String(l.id),
    lojaId: String(l.lojaId),
    aparelhoId: texto(l.aparelhoId),
    aparelhoTipo: l.aparelhoTipo ? tipoConhecido(l.aparelhoTipo) : null,
    chave: String(l.chave),
    nome: String(l.nome),
    que: String(l.que),
    ...daConta(l),
    origemUrl: texto(l.origemUrl),
    empresaNome: texto(l.empresaNome),
    papelTipo: texto(l.papelTipo),
    papelId: texto(l.papelId),
    emUso: l.emUso === true,
    aparelhoEmUso: l.aparelhoEmUso === true,
    versao: String(l.versao),
  }));
}

export interface RegistroLido extends Registro {
  quemFez: string | null;
  /** Nulo também quando quem pediu não vê valores: a consulta nem lê a coluna. */
  valorCentavos: number | null;
  fotoRef: string | null;
  nota: string | null;
  por: string | null;
  porNome: string | null;
}

/** As anotações de cada serviço, da mais nova para a mais antiga. `comValor`: só quem vê quanto custou manda ler a coluna (MT-13). */
export async function lerRegistros(ex: Executor, tenantId: string, servicos: readonly string[], porServico: number, comValor: boolean): Promise<Map<string, RegistroLido[]>> {
  const de = new Map<string, RegistroLido[]>(servicos.map((s) => [s, []]));
  if (!servicos.length) return de;
  const lidos = linhas(
    await ex.execute(sql`
      select u.*, s.id::text as "servicoId" from unnest(${listaPg(servicos)}::uuid[]) as s(id)
       cross join lateral (
         select r.id::text as id, r.tipo, r.dia::text as dia, r.quem_fez as "quemFez", ${comValor ? sql`r.valor_centavos` : sql`null::int`} as "valorCentavos", r.foto_ref as "fotoRef",
                r.nota, r.desfaz_id::text as "desfazId", r.por::text as por, r.por_nome as "porNome", ${emMs(sql`r.em`)} as em
           from manutencao_registro r
          where r.servico_id = s.id and r.tenant_id = ${tenantId}::uuid
          order by r.dia desc, r.em desc, r.id desc limit ${porServico}) u`),
  );
  for (const l of lidos)
    de.get(String(l.servicoId))?.push({
      id: String(l.id),
      tipo: l.tipo === 'falha' || l.tipo === 'desfez' ? l.tipo : 'feito',
      dia: String(l.dia),
      em: Number(l.em),
      desfazId: texto(l.desfazId),
      quemFez: texto(l.quemFez),
      valorCentavos: num(l.valorCentavos),
      fotoRef: texto(l.fotoRef),
      nota: texto(l.nota),
      por: texto(l.por),
      porNome: texto(l.porNome),
    });
  return de;
}

// ───────────────────────────────────────────── o que o Mister avisa ─────────────────────────────────

/** O que pode ter chegado à hora, com a loja dele e a última vez que foi feito. */
export interface ServicoParaAvisar extends ServicoParaAConta {
  id: string;
  tenantId: string;
  lojaId: string;
  loja: string;
  fuso: string | null;
  /** O ajuste "Avisar a equipe antes" da loja. */
  folgaEquipe: number;
  nome: string;
  que: string;
  /** A última anotação de "feito" que vale. O dia contado no cadastro vem em `ultimaInformada`. */
  feito: { id: string; dia: string; em: number } | null;
}

/**
 * O que pode ter chegado à hora até o dia `ate`, nas lojas que ligaram o lembrete: uma consulta só, para todas as empresas, porque a volta
 * dos avisos passa de minuto em minuto. O corte pela data é mais largo que a conta (a folga ainda encolhe no prazo curto): quem decide é
 * `estadoDoServico`, como na tela. Quanto custou nem é lido (MT-13).
 */
export async function lerParaAvisar(ex: Executor, empresas: readonly string[] | null, ate: string): Promise<ServicoParaAvisar[]> {
  return linhas(
    await ex.execute(sql`
      select s.id::text as id, s.tenant_id::text as "tenantId", s.unidade_id::text as "lojaId", u.nome as loja, u.timezone as fuso, c.folga_equipe as "folgaEquipe",
             coalesce(a.nome, s.nome) as nome, s.que, ${COLUNAS_DA_CONTA}, f.id::text as "feitoId", f.dia::text as "feitoDia", ${emMs(sql`f.em`)} as "feitoEm"
        from manutencao_config c
        join empresa e on e.id = c.tenant_id and e.deleted_at is null
        join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id and u.deleted_at is null
        join manutencao_servico s on s.tenant_id = c.tenant_id and s.unidade_id = c.unidade_id and s.em_uso
        left join aparelho a on a.id = s.aparelho_id and a.tenant_id = s.tenant_id
        left join lateral (
          select r.id, r.dia, r.em from manutencao_registro r
           where r.servico_id = s.id and r.tenant_id = s.tenant_id and r.tipo = 'feito'
             and not exists (select 1 from manutencao_registro d
                              where d.servico_id = r.servico_id and d.tenant_id = r.tenant_id and d.tipo = 'desfez' and d.desfaz_id = r.id)
           order by r.dia desc, r.em desc, r.id desc limit 1) f on true
       where c.lembrar ${empresas ? sql`and c.tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``}
         and (s.aparelho_id is null or (a.em_uso and a.deleted_at is null))
         and (s.quando_encher
              or (greatest(f.dia, s.ultima_em) + case s.prazo_unidade when 'dia' then make_interval(days => s.prazo_n) when 'mes' then make_interval(months => s.prazo_n) end)::date
                 - greatest(coalesce(s.folga, ${FOLGA_DA_EMPRESA}), c.folga_equipe) <= ${ate}::date)
       order by s.id`),
  ).map((l) => ({
    id: String(l.id),
    tenantId: String(l.tenantId),
    lojaId: String(l.lojaId),
    loja: String(l.loja),
    fuso: texto(l.fuso),
    folgaEquipe: Number(l.folgaEquipe),
    nome: String(l.nome),
    que: String(l.que),
    ...daConta(l),
    feito: l.feitoId ? { id: String(l.feitoId), dia: String(l.feitoDia), em: Number(l.feitoEm) } : null,
  }));
}

// ───────────────────────────────────────────── o óleo usado, pela venda ────────────────────────────

/** Duas semanas juntam dois fins de semana. */
export const DIAS_DA_MEDIA = 14;

/**
 * Quantos litros de óleo usado saem por dia, pela venda de fritura (fase S1 da cozinha): as porções dos últimos 14 dias × os litros por
 * porção das trocas anotadas. Nulo = a loja não marcou os produtos fritos, ou nenhuma troca disse quantos litros foram: ninguém estima.
 * São dias inteiros da loja, até ontem: o número, e com ele a data, não muda no meio do expediente.
 */
export async function oleoPorDia(ex: Executor, tenantId: string, lojaId: string, relogio: RelogioDaLoja, agora: number): Promise<number | null> {
  const { oleoProdutos } = await lerAjustesDaCozinha(ex, tenantId, lojaId);
  if (!oleoProdutos.length) return null;
  const trocas = linhas(
    await ex.execute(sql`
      select o.porcoes::float8 as porcoes, o.quantidade::float8 as quantidade, i.unidade_medida as unidade
        from cozinha_oleo o join item_estoque i on i.id = o.insumo_id and i.tenant_id = o.tenant_id
       where o.tenant_id = ${tenantId}::uuid and o.unidade_id = ${lojaId}::uuid and o.tipo = 'trocou' and o.porcoes > 0 and o.quantidade > 0
       order by o.em desc, o.id desc limit 20`),
  );
  let litros = 0;
  let porcoes = 0;
  for (const t of trocas) {
    // O óleo controlado por balde ou por quilo não diz quantos litros são: essa troca fica de fora da conta.
    const fator = t.unidade ? fatorParaEstoque(t.unidade, 'litro', []) : null;
    if (fator === null) continue;
    litros += Number(t.quantidade) * fator;
    porcoes += Number(t.porcoes);
  }
  if (!(litros > 0) || !(porcoes > 0)) return null;
  const hoje = relogio.dia(agora);
  const vendidas = await lerPorcoesFritas(ex, tenantId, lojaId, oleoProdutos, relogio.instante(somarDias(hoje, -DIAS_DA_MEDIA), '00:00'), relogio.instante(hoje, '00:00'));
  const porDia = Math.round(((vendidas * litros) / porcoes / DIAS_DA_MEDIA) * 100) / 100;
  return porDia > 0 ? porDia : null;
}

// ───────────────────────────────────────────── o que é de todo dia ──────────────────────────────

export interface UltimaTarefa {
  nome: string;
  /** Nulo = ninguém marcou como feita, até onde se olhou. */
  em: number | null;
  por: string | null;
}

/** Até quando se procura a última vez de uma tarefa de todo dia. */
export const DIAS_DA_TAREFA = 60;

/**
 * A última vez que cada tarefa de todo dia foi marcada como feita na loja. A tarefa nasce de novo a cada dia, em Tarefas: o que se repete
 * é o nome, e é por ele que se procura (a comparação é toda do banco: o da loja e o da nuvem tratam o acento de jeitos diferentes).
 */
export async function lerTodoDia(ex: Executor, tenantId: string, lojaId: string, nomes: readonly string[], hoje: string): Promise<UltimaTarefa[]> {
  if (!nomes.length) return [];
  const feitas = linhas(
    await ex.execute(sql`
      select distinct on (n.nome) n.nome, ${emMs(sql`i.concluido_em`)} as em, c.nome as por
        from tarefa_instancia i
        join tarefa_def d on d.id = i.tarefa_def_id and d.tenant_id = i.tenant_id
        join jsonb_array_elements_text(${JSON.stringify(nomes)}::jsonb) as n(nome) on lower(btrim(n.nome)) = lower(btrim(d.titulo))
        left join colaborador c on c.id = i.concluido_por_id and c.tenant_id = i.tenant_id
       where i.tenant_id = ${tenantId}::uuid and i.unidade_id = ${lojaId}::uuid and i.data >= ${somarDias(hoje, -DIAS_DA_TAREFA)}::date
         and i.deleted_at is null and i.estado = 'feita' and i.concluido_em is not null
       order by n.nome, i.concluido_em desc, i.id`),
  );
  return nomes.map((nome) => {
    const f = feitas.find((x) => x.nome === nome);
    return { nome, em: f ? Number(f.em) : null, por: texto(f?.por) };
  });
}
