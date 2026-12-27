// O QUE O PACOTE GUARDA, lido e gravado: o mês, o retrato de cada parte, a lista dos arquivos e a história dos links. Toda consulta leva a empresa, e quem
// chama decide a transação. Uma lista nunca lê o conteúdo de uma parte nem os bytes de um arquivo: só a gaveta, a comparação e quem baixa os abrem.
import { sql } from 'drizzle-orm';
import { linhas, listaDeTexto, listaPg, type Executor } from './fontes/comum';
import type { TipoDeArquivo } from './pacote.fatos';
import { PARTES, type Cuida, type ParteId } from './pacote.partes';
import type { Correcao, Envio, Historico, Mudou, PorQueParou, Recibo } from './pacote.recebimento';
import { abrir, fechar, type Conteudo, type Linhas, type Retrato } from './pacote.retrato';
import type { ASoma } from './pacote.soma';

const data = (v: unknown): Date | null => (v ? new Date(v as string) : null);
const naOrdem = <T extends { parte: ParteId }>(L: T[]): T[] => L.sort((a, b) => PARTES.indexOf(a.parte) - PARTES.indexOf(b.parte));

// ─── O mês ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** `soma` e `empresa` são do dia da última leitura guardada: num mês mandado, do dia do envio. */
export type MesGuardado = {
  id: string; mes: string; faltas: number; soma: ASoma | null; empresa: string | null; lidoEm: Date | null; lidoDia: string | null; mandadoEm: Date | null; mandadoPor: string | null;
  chave: string | null; versao: number;
};

async function lerOsMeses(ex: Executor, tenantId: string, mes: string | null, travar: boolean): Promise<MesGuardado[]> {
  const r = linhas(await ex.execute(sql`
    select id::text as id, mes, faltas, numeros, lido_em as "lidoEm", to_char(lido_dia, 'YYYY-MM-DD') as "lidoDia", mandado_em as "mandadoEm", mandado_por_nome as "mandadoPor",
           chave::text as chave, versao
      from pacote_mes where tenant_id = ${tenantId}::uuid ${mes ? sql`and mes = ${mes}` : sql``} order by mes desc ${travar ? sql`for update` : sql``}`));
  return r.map(({ numeros, ...m }) => ({
    ...m, faltas: Number(m.faltas), versao: Number(m.versao), lidoEm: data(m.lidoEm), mandadoEm: data(m.mandadoEm), soma: numeros?.soma ?? null, empresa: numeros?.empresa ?? null,
  }));
}
/** Do mais novo para o mais antigo. */
export const lerMeses = (ex: Executor, tenantId: string): Promise<MesGuardado[]> => lerOsMeses(ex, tenantId, null, false);
export const lerMes = async (ex: Executor, tenantId: string, mes: string, travar = false): Promise<MesGuardado | null> => (await lerOsMeses(ex, tenantId, mes, travar))[0] ?? null;

/** A linha do mês, travada; nasce aqui, se ainda não existe. */
export async function mesPara(tx: Executor, tenantId: string, mes: string): Promise<MesGuardado> {
  await tx.execute(sql`insert into pacote_mes (tenant_id, mes) values (${tenantId}::uuid, ${mes}) on conflict (tenant_id, mes) do nothing`);
  return (await lerMes(tx, tenantId, mes, true))!;
}

/** O que a última leitura disse do mês: quantas coisas faltam e a soma. `dia`: o da rotina, que lê uma vez por dia. */
export async function gravarLeitura(tx: Executor, tenantId: string, mesId: string, l: { em: Date; dia: string | null; faltas: number; soma: ASoma | null; empresa: string }): Promise<void> {
  await tx.execute(sql`
    update pacote_mes
       set montado_em = coalesce(montado_em, clock_timestamp()), lido_em = ${l.em.toISOString()}::timestamptz, lido_dia = coalesce(${l.dia}::date, lido_dia), faltas = ${l.faltas},
           numeros = ${JSON.stringify({ soma: l.soma, empresa: l.empresa })}::jsonb, erros = 0, proxima_em = null, atualizado_em = clock_timestamp()
     where id = ${mesId}::uuid and tenant_id = ${tenantId}::uuid`);
}

// ─── O retrato de cada parte ─────────────────────────────────────────────────────────────────────────────────────────────

export type ResumoDaParte = { parte: ParteId; ligada: boolean; vai: [string, string]; faltas: number };
/** Para a lista: sem abrir o conteúdo de nenhuma. */
export async function resumosDasPartes(ex: Executor, tenantId: string, mesId: string): Promise<ResumoDaParte[]> {
  const r = linhas(await ex.execute(sql`select parte, ligada, vai, faltas from pacote_parte where mes_id = ${mesId}::uuid and tenant_id = ${tenantId}::uuid`));
  return naOrdem(r.map((p): ResumoDaParte => ({ parte: p.parte, ligada: p.ligada, vai: p.vai, faltas: Number(p.faltas) })));
}

export type RetratoGuardado = Retrato & { parte: ParteId; lidaEm: Date };
export async function lerRetratos(ex: Executor, tenantId: string, mesId: string, quais: readonly ParteId[] = PARTES): Promise<RetratoGuardado[]> {
  const r = linhas(await ex.execute(sql`
    select parte, ligada, vai, faltas, conteudo, linhas, notas::text[] as notas, lida_em as "lidaEm" from pacote_parte
     where mes_id = ${mesId}::uuid and tenant_id = ${tenantId}::uuid and parte = any(${listaDeTexto(quais)}::text[])`));
  return naOrdem(r.map((p): RetratoGuardado => ({
    id: p.parte, parte: p.parte, ligada: p.ligada, vai: p.vai, quantasFaltas: Number(p.faltas), conteudo: abrir<Conteudo>(p.conteudo), linhas: p.linhas ? abrir<Linhas>(p.linhas) : null,
    notas: p.notas, lidaEm: new Date(p.lidaEm),
  })));
}

export async function gravarRetratos(tx: Executor, tenantId: string, mesId: string, retratos: readonly Retrato[], lidaEm: Date): Promise<void> {
  if (!retratos.length) return;
  const valores = retratos.map((r) => sql`(
    ${tenantId}::uuid, ${mesId}::uuid, ${r.id}, ${r.ligada}, array[${r.vai[0]}, ${r.vai[1]}]::text[], ${r.quantasFaltas}, ${fechar(r.conteudo)}, ${r.linhas ? fechar(r.linhas) : null}::text,
    ${listaPg(r.notas)}::uuid[], ${lidaEm.toISOString()}::timestamptz)`);
  await tx.execute(sql`
    insert into pacote_parte (tenant_id, mes_id, parte, ligada, vai, faltas, conteudo, linhas, notas, lida_em) values ${sql.join(valores, sql`, `)}
    on conflict (mes_id, parte) do update
       set ligada = excluded.ligada, vai = excluded.vai, faltas = excluded.faltas, conteudo = excluded.conteudo, linhas = excluded.linhas, notas = excluded.notas, lida_em = excluded.lida_em`);
}
/** Num mês que ainda não foi: a parte que o presidente desligou sai do retrato. */
export async function soEstasPartes(tx: Executor, tenantId: string, mesId: string, ficam: readonly ParteId[]): Promise<void> {
  await tx.execute(sql`delete from pacote_parte where mes_id = ${mesId}::uuid and tenant_id = ${tenantId}::uuid and parte <> all(${listaDeTexto(ficam)}::text[])`);
}

// ─── A lista dos arquivos ────────────────────────────────────────────────────────────────────────────────────────────────

export type ArquivoGuardado = {
  id: string; parte: ParteId; tipo: TipoDeArquivo; alvo: string | null; lojaId: string | null; nome: string; detalhe: string; mime: string; bytes: number | null; refeito: boolean;
  /** O dia em que ele foi feito: depois do dia do envio, quando a folha se apagou e foi pedida de novo. */
  feitoEm: Date;
  apagado: boolean;
};
export async function lerArquivos(ex: Executor, tenantId: string, mesId: string, partes: readonly ParteId[] = PARTES): Promise<ArquivoGuardado[]> {
  const r = linhas(await ex.execute(sql`
    select id::text as id, parte, tipo, alvo, unidade_id::text as "lojaId", nome, detalhe, mime, bytes, refeito, feito_em as "feitoEm", apagado_em is not null as apagado
      from pacote_arquivo where mes_id = ${mesId}::uuid and tenant_id = ${tenantId}::uuid and parte = any(${listaDeTexto(partes)}::text[]) order by ordem, id`));
  return naOrdem(r.map((a): ArquivoGuardado => ({ ...a, bytes: a.bytes === null ? null : Number(a.bytes), feitoEm: new Date(a.feitoEm) })));
}

// ─── A história dos links ────────────────────────────────────────────────────────────────────────────────────────────────

/** Os links, os recibos, as correções e o que mudou, de um ou de vários meses. O nome de cada pessoa é o de agora. */
export async function historicoDe(ex: Executor, tenantId: string, mesIds: readonly string[]): Promise<Map<string, Historico>> {
  const m = new Map<string, Historico>(mesIds.map((id) => [id, { envios: [], recibos: [], correcoes: [], mudancas: [] }]));
  if (!mesIds.length) return m;
  const destes = sql`x.tenant_id = ${tenantId}::uuid and x.mes_id = any(${listaPg(mesIds)}::uuid[])`;
  const envios = linhas(await ex.execute(sql`
    select x.id::text as id, x.mes_id::text as mes, x.pessoa_id::text as "pessoaId", x.tipo, x.correcao_id::text as "correcaoId", x.partes, x.criado_em as em,
           to_char(x.vale_ate, 'YYYY-MM-DD') as "valeAte", x.vence_em <= now() as venceu, x.parado_porque as parado, x.parado_em as "paradoEm", x.aberturas,
           (select max(a.aberta_em) from pacote_abertura a where a.envio_id = x.id) as "abriuEm", x.pediu_outro_em as "pediuOutroEm", p.nome, p.cuida, p.removida_em is null as "naLista"
      from pacote_envio x join pacote_pessoa p on p.id = x.pessoa_id and p.tenant_id = x.tenant_id where ${destes} order by x.criado_em, x.id`));
  for (const { mes, ...e } of envios)
    m.get(mes)!.envios.push({
      ...e, em: new Date(e.em), paradoEm: data(e.paradoEm), abriuEm: data(e.abriuEm), pediuOutroEm: data(e.pediuOutroEm), aberturas: Number(e.aberturas), parado: e.parado as PorQueParou | null,
      cuida: e.cuida as Cuida,
    } as Envio);
  const recibos = linhas(await ex.execute(sql`
    select x.mes_id::text as mes, x.pessoa_id::text as "pessoaId", x.correcao_id::text as "correcaoId", x.recebido_em as em from pacote_recibo x where ${destes} order by x.recebido_em, x.id`));
  for (const { mes, ...r } of recibos) m.get(mes)!.recibos.push({ ...r, em: new Date(r.em) } as Recibo);
  const correcoes = linhas(await ex.execute(sql`
    select x.mes_id::text as mes, x.id::text as id, x.numero, x.mandada_em as em from pacote_correcao x where ${destes} order by x.mes_id, x.numero`));
  for (const { mes, ...c } of correcoes) m.get(mes)!.correcoes.push({ ...c, numero: Number(c.numero), em: new Date(c.em) } as Correcao);
  const mudancas = linhas(await ex.execute(sql`
    select x.mes_id::text as mes, x.id::text as id, x.parte, x.chave, x.unidade_id::text as "lojaId", x.colaborador_id::text as "pessoaId", c.nome as quem, x.o_que as "oQue", x.antes, x.depois,
           x.efeito, x.vista_em as "vistaEm", x.correcao_id::text as "correcaoId"
      from pacote_mudanca x left join colaborador c on c.id = x.colaborador_id and c.tenant_id = x.tenant_id where ${destes} order by x.ordem`));
  for (const { mes, ...x } of mudancas) m.get(mes)!.mudancas.push({ ...x, vistaEm: new Date(x.vistaEm) } as Mudou);
  return m;
}
