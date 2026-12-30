// O QUE O PACOTE GUARDA, lido e gravado: o mês, o retrato de cada parte, a lista dos arquivos e a história dos links. Toda consulta leva a empresa, e quem
// chama decide a transação. Uma lista nunca lê o conteúdo de uma parte nem os bytes de um arquivo: só a gaveta, a comparação e quem baixa os abrem.
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { cifrar, decifrarBytes } from '../../common/cifra-segredo';
import { conflito, type QuemFaz } from '../governo/governo.comum';
import { idDaLoja, linhas, listaDeTexto, listaPg, type Executor } from './fontes/comum';
import { ehPessoal, ehRefeito, MIME } from './pacote.arquivos';
import type { Mudanca } from './pacote.correcao';
import type { ArquivoDoPacote, TipoDeArquivo } from './pacote.fatos';
import { PARTES, type Cuida, type ParteId } from './pacote.partes';
import type { Correcao, Envio, Historico, Mudou, PorQueParou, Recibo } from './pacote.recebimento';
import { abrir, fechar, resumidas, type Conteudo, type Linhas, type Retrato } from './pacote.retrato';
import type { ASoma } from './pacote.soma';

const data = (v: unknown): Date | null => (v ? new Date(v as string) : null);
const naOrdem = <T extends { parte: ParteId }>(L: T[]): T[] => L.sort((a, b) => PARTES.indexOf(a.parte) - PARTES.indexOf(b.parte));

// ─── O mês ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** `soma` é da última leitura guardada: num mês mandado, do dia do envio. `empresa` é o nome dela no dia do envio, para os arquivos; antes dele, nulo. */
export type MesGuardado = {
  id: string; mes: string; faltas: number; soma: ASoma | null; empresa: string | null; lidoEm: Date | null; lidoDia: string | null; mandadoEm: Date | null; mandadoPor: string | null;
  chave: string | null; versao: number;
  /** A primeira leitura. */
  montadoEm: Date | null;
  /** O presidente pediu ao Mister para saber quando nada mais faltasse. */
  avisarAoFechar: boolean;
};

async function lerOsMeses(ex: Executor, tenantId: string, mes: string | null, travar: boolean): Promise<MesGuardado[]> {
  const r = linhas(await ex.execute(sql`
    select id::text as id, mes, faltas, numeros, lido_em as "lidoEm", to_char(lido_dia, 'YYYY-MM-DD') as "lidoDia", mandado_em as "mandadoEm", mandado_por_nome as "mandadoPor",
           chave::text as chave, versao, montado_em as "montadoEm", avisar_ao_fechar as "avisarAoFechar"
      from pacote_mes where tenant_id = ${tenantId}::uuid ${mes ? sql`and mes = ${mes}` : sql``} order by mes desc ${travar ? sql`for update` : sql``}`));
  return r.map(({ numeros, ...m }) => ({
    ...m, faltas: Number(m.faltas), versao: Number(m.versao), lidoEm: data(m.lidoEm), mandadoEm: data(m.mandadoEm), montadoEm: data(m.montadoEm), avisarAoFechar: m.avisarAoFechar === true, soma: numeros?.soma ?? null, empresa: numeros?.empresa ?? null,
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
export async function gravarLeitura(tx: Executor, tenantId: string, mesId: string, l: { em: Date; dia: string | null; faltas: number; soma: ASoma | null; empresa: string | null }): Promise<void> {
  await tx.execute(sql`
    update pacote_mes
       set montado_em = coalesce(montado_em, clock_timestamp()), lido_em = ${l.em.toISOString()}::timestamptz, lido_dia = coalesce(${l.dia}::date, lido_dia), faltas = ${l.faltas},
           numeros = ${JSON.stringify({ soma: l.soma, empresa: l.empresa })}::jsonb, erros = 0, proxima_em = null, atualizado_em = clock_timestamp()
     where id = ${mesId}::uuid and tenant_id = ${tenantId}::uuid`);
}

/** A rotina olhou neste dia um mês que já foi. O que ele guarda do dia do envio fica como está. */
export async function marcarODia(tx: Executor, tenantId: string, mesId: string, dia: string): Promise<void> {
  await tx.execute(sql`
    update pacote_mes set lido_dia = ${dia}::date, erros = 0, proxima_em = null, atualizado_em = clock_timestamp() where id = ${mesId}::uuid and tenant_id = ${tenantId}::uuid`);
}
/** "O que foi" mudou: quem comparava o mês neste instante compara de novo. */
export async function andarAVersao(tx: Executor, tenantId: string, mesId: string): Promise<void> {
  await tx.execute(sql`update pacote_mes set versao = versao + 1, atualizado_em = clock_timestamp() where id = ${mesId}::uuid and tenant_id = ${tenantId}::uuid`);
}

/** A soma acompanha as vendas: quando elas só vão ao escritório depois do envio do mês, a soma passa a ser a da leitura que foi. */
export async function gravarSoma(tx: Executor, tenantId: string, mesId: string, soma: ASoma): Promise<void> {
  await tx.execute(sql`
    update pacote_mes set numeros = numeros || ${JSON.stringify({ soma })}::jsonb, atualizado_em = clock_timestamp()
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
/** Com as linhas, para comparar. Quem só mostra ou baixa usa `lerConteudos`: as do ponto são quase o espelho inteiro. */
export const lerRetratos = (ex: Executor, tenantId: string, mesId: string, quais: readonly ParteId[] = PARTES): Promise<RetratoGuardado[]> => lerAsPartes(ex, tenantId, mesId, quais, true);
export const lerConteudos = (ex: Executor, tenantId: string, mesId: string, quais: readonly ParteId[] = PARTES): Promise<Omit<RetratoGuardado, 'linhas'>[]> =>
  lerAsPartes(ex, tenantId, mesId, quais, false);

async function lerAsPartes(ex: Executor, tenantId: string, mesId: string, quais: readonly ParteId[], comLinhas: boolean): Promise<RetratoGuardado[]> {
  const r = linhas(await ex.execute(sql`
    select parte, ligada, vai, faltas, conteudo, ${comLinhas ? sql`linhas` : sql`null as linhas`}, notas::text[] as notas, lida_em as "lidaEm" from pacote_parte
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

// ─── Os arquivos ─────────────────────────────────────────────────────────────────────────────────────────────────────────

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

/** `guardado` nulo: ele se refaz na hora de baixar, e aqui fica só o nome dele. */
export type NovoArquivo = Pick<ArquivoGuardado, 'parte' | 'tipo' | 'alvo' | 'lojaId' | 'nome' | 'detalhe'> & { guardado: { conteudo: Buffer; bytes: number; sha256: string } | null };
/** O maior que cabe, já cifrado: o original de uns 30 MB. */
const CABE = 40 * 1024 * 1024;

/** Cifrar é conta de processador, e pode demorar: quem chama faz isto ANTES da transação. */
export function paraGuardar(parte: ParteId, { tipo, alvo, lojaId, nome, detalhe }: ArquivoDoPacote, original: Buffer | null): NovoArquivo {
  const conteudo = original && Buffer.from(cifrar(original), 'utf8');
  if (conteudo && conteudo.length > CABE) throw conflito(`O arquivo ${nome} ficou grande demais para o pacote. Fale com o suporte do Regem.`, 'ARQUIVO_GRANDE');
  return { parte, tipo, alvo, lojaId: idDaLoja(lojaId), nome, detalhe, guardado: original && conteudo ? { conteudo, bytes: original.length, sha256: createHash('sha256').update(original).digest('hex') } : null };
}

/** Os bytes de um dos que se guardam. Nulo: já se apagou. */
export async function abrirArquivo(ex: Executor, tenantId: string, id: string): Promise<Buffer | null> {
  const [r] = linhas(await ex.execute(sql`select conteudo from pacote_arquivo where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and conteudo is not null`));
  return r ? decifrarBytes((r.conteudo as Buffer).toString('utf8')) : null;
}

/** Os arquivos destas partes passam a ser estes. */
export async function gravarArquivos(tx: Executor, tenantId: string, mesId: string, partes: readonly ParteId[], arquivos: readonly NovoArquivo[]): Promise<void> {
  await tx.execute(sql`delete from pacote_arquivo where mes_id = ${mesId}::uuid and tenant_id = ${tenantId}::uuid and parte = any(${listaDeTexto(partes)}::text[])`);
  for (const [ordem, a] of arquivos.entries())
    await tx.execute(sql`
      insert into pacote_arquivo (tenant_id, mes_id, parte, tipo, alvo, unidade_id, ordem, nome, detalhe, mime, pessoal, refeito, conteudo, bytes, sha256)
      values (${tenantId}::uuid, ${mesId}::uuid, ${a.parte}, ${a.tipo}, ${a.alvo}, ${a.lojaId}::uuid, ${ordem}, ${a.nome}, ${a.detalhe}, ${MIME[a.tipo]}, ${ehPessoal(a.parte)}, ${ehRefeito(a.tipo)},
              ${a.guardado?.conteudo ?? null}::bytea, ${a.guardado?.bytes ?? null}, ${a.guardado?.sha256 ?? null})`);
}

// ─── O que mudou depois do envio ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * As mudanças ainda não mandadas destas partes passam a ser exatamente estas: a que voltou a ser como foi sai da lista, e a que mudou de novo ganha a hora de agora.
 * Devolve a parte de cada linha que apareceu ou mudou. Quem é a pessoa vai só pelo id: o nome se lê na hora de mostrar.
 */
export async function gravarMudancas(tx: Executor, tenantId: string, mesId: string, partes: readonly ParteId[], L: readonly Mudanca[]): Promise<ParteId[]> {
  const deAgora = JSON.stringify(L.map((m, n) => ({
    n, parte: m.parte, chave: m.chave, unidade_id: idDaLoja(m.lojaId), colaborador_id: m.pessoaId, o_que: m.oQue, antes: m.antes, depois: m.depois, efeito: m.efeito,
  })));
  await tx.execute(sql`
    delete from pacote_mudanca m
     where m.mes_id = ${mesId}::uuid and m.tenant_id = ${tenantId}::uuid and m.correcao_id is null and m.parte = any(${listaDeTexto(partes)}::text[])
       and not exists (select 1 from jsonb_to_recordset(${deAgora}::jsonb) as x(parte text, chave text) where x.parte = m.parte and x.chave = m.chave)`);
  const r = linhas(await tx.execute(sql`
    insert into pacote_mudanca (tenant_id, mes_id, parte, chave, unidade_id, colaborador_id, o_que, antes, depois, efeito)
    select ${tenantId}::uuid, ${mesId}::uuid, x.parte, x.chave, x.unidade_id, x.colaborador_id, x.o_que, x.antes, x.depois, x.efeito
      from jsonb_to_recordset(${deAgora}::jsonb)
        as x(n integer, parte text, chave text, unidade_id uuid, colaborador_id uuid, o_que text, antes text, depois text, efeito text) order by x.n
    on conflict (mes_id, parte, chave) where correcao_id is null do update
       set unidade_id = excluded.unidade_id, colaborador_id = excluded.colaborador_id, o_que = excluded.o_que, antes = excluded.antes, depois = excluded.depois, efeito = excluded.efeito,
           vista_em = clock_timestamp()
     where (pacote_mudanca.antes, pacote_mudanca.depois, pacote_mudanca.efeito, pacote_mudanca.o_que, pacote_mudanca.unidade_id)
           is distinct from (excluded.antes, excluded.depois, excluded.efeito, excluded.o_que, excluded.unidade_id)
    returning parte`));
  return r.map((x) => x.parte as ParteId);
}

/** A correção que leva o que está por mandar destas partes. Quem chama tem o mês travado: o número é o seguinte ao da última. */
export async function gravarCorrecao(tx: Executor, tenantId: string, mesId: string, d: { partes: readonly ParteId[]; chave: string; quem: QuemFaz }): Promise<{ id: string; numero: number; linhas: number }> {
  const deste = sql`mes_id = ${mesId}::uuid and tenant_id = ${tenantId}::uuid`;
  const [c] = linhas(await tx.execute(sql`
    insert into pacote_correcao (tenant_id, mes_id, numero, chave, mandada_por, mandada_por_nome)
    select ${tenantId}::uuid, ${mesId}::uuid, coalesce(max(numero), 0) + 1, ${d.chave}::uuid, ${d.quem.id}::uuid, ${d.quem.nome} from pacote_correcao where ${deste}
    returning id::text as id, numero`));
  const foram = linhas(await tx.execute(sql`
    update pacote_mudanca set correcao_id = ${c.id}::uuid where ${deste} and correcao_id is null and parte = any(${listaDeTexto(d.partes)}::text[]) returning id`));
  return { id: c.id, numero: Number(c.numero), linhas: foram.length };
}
/** O que passa a valer como "o que foi" numa parte. */
export async function gravarLinhas(tx: Executor, tenantId: string, mesId: string, parte: ParteId, l: Linhas): Promise<void> {
  await tx.execute(sql`update pacote_parte set linhas = ${fechar(l)} where mes_id = ${mesId}::uuid and tenant_id = ${tenantId}::uuid and parte = ${parte}`);
}

// ─── O que não se guarda para sempre ─────────────────────────────────────────────────────────────────────────────────────

/**
 * De `pacote_arquivo a`: o que tem dado da equipe e nenhum link no prazo leva mais. O link que parou (cinco códigos errados, o contato trocado) conta até vencer:
 * quem o recebeu ainda espera outro.
 */
export const A_APAGAR = sql`a.pessoal and a.conteudo is not null and not exists (
  select 1 from pacote_envio v where v.mes_id = a.mes_id and v.tenant_id = a.tenant_id and a.parte = any(v.partes) and v.vence_em > clock_timestamp())`;
/** Ficam o nome, o tamanho e o resumo de cada um. Devolve as partes que perderam o arquivo. */
export async function apagarOsVencidos(tx: Executor, tenantId: string, mesId: string): Promise<ParteId[]> {
  const r = linhas(await tx.execute(sql`
    update pacote_arquivo a set conteudo = null, apagado_em = clock_timestamp() where a.mes_id = ${mesId}::uuid and a.tenant_id = ${tenantId}::uuid and ${A_APAGAR} returning a.parte`));
  return PARTES.filter((p) => r.some((x) => x.parte === p));
}

/** Do ponto que foi, fica só o total de cada pessoa. A versão anda: quem comparava com as linhas de antes compara de novo. Falso: já estava resumido. */
export async function resumirOPonto(tx: Executor, tenantId: string, mesId: string): Promise<boolean> {
  const [ponto] = await lerRetratos(tx, tenantId, mesId, ['ponto']);
  if (!ponto?.linhas || ponto.linhas.resumidas) return false;
  await gravarLinhas(tx, tenantId, mesId, 'ponto', resumidas('ponto', ponto.linhas));
  await andarAVersao(tx, tenantId, mesId);
  return true;
}

// ─── A história dos links ────────────────────────────────────────────────────────────────────────────────────────────────

/** De `pacote_envio v`: a pessoa já confirmou o mês e cada correção das partes deste link, e não há o que cobrar dela. */
export const EM_DIA = sql`(exists (select 1 from pacote_recibo b where b.mes_id = v.mes_id and b.pessoa_id = v.pessoa_id and b.correcao_id is null)
  and not exists (
    select 1 from pacote_mudanca x where x.mes_id = v.mes_id and x.correcao_id is not null and x.parte = any(v.partes)
       and not exists (select 1 from pacote_recibo b where b.mes_id = v.mes_id and b.pessoa_id = v.pessoa_id and b.correcao_id = x.correcao_id)))`;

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
