import { SQL, sql } from 'drizzle-orm';
import { dataNoFusoDaLoja } from '../../common/data';
import { feriadosDeCada } from '../../common/dia-util';
import { uuids } from './a-pessoa';
import { TEXTOS, UUID, linhas, naoAchei, recorteDe, type Executor } from './dados.comum';
import { naLoja } from './dados.frases';
import {
  Alcance, Aparelho, CasoParaAConta, Decisao, GRUPOS, GrupoDeDado, OQueHouve, OQueOCasoTem, PERGUNTAS, PassoDoRegem, PassoId, PrazosDoCaso, Respostas, SituacaoDoCaso, compararCasos, prazosDoCaso,
  situacaoDoCaso, valeParaOCaso,
} from './vazamento.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// UM CASO DE VAZAMENTO, como o banco guarda, com as contas dele e com o que o banco PROVA dos três passos do Regem (a sessão cortada, o aparelho
// desligado, o PIN trocado). A tela, o registro, o aviso do Mister e a parte Pedidos leem por aqui.

export type { Aparelho } from './vazamento.regras';
export type Como = 'furtado' | 'perdido';
export type AvisouPor = 'whatsapp' | 'email' | 'telefone' | 'pessoalmente' | 'varios';

export interface CasoLido extends CasoParaAConta {
  id: string;
  tenantId: string;
  numero: number;
  versao: number;
  lojaId: string | null;
  /** O nome da loja no dia em que o caso nasceu. */
  loja: string | null;
  fuso: string | null;
  oQue: OQueHouve;
  aparelho: Aparelho | null;
  como: Como | null;
  descricao: string | null;
  foiEm: Date | null;
  usavaId: string | null;
  usavaNome: string | null;
  usavaPin: string | null;
  equipamentoId: string | null;
  equipamentoNome: string | null;
  equipamentoTipo: string | null;
  whatsappNele: boolean | null;
  fotosNele: boolean | null;
  alcance: Alcance;
  respostas: Respostas;
  decisao: Decisao | null;
  decididoPor: string | null;
  decididoPorNome: string | null;
  motivo: string | null;
  quemAjudou: string | null;
  receberam: number | null;
  avisouPor: AvisouPor | null;
  anpdNumero: string | null;
  criadoPor: string | null;
  criadoPorNome: string | null;
  criadoEm: Date;
}

/** Quando um passo ficou pronto. `ja`: não há o que fazer (o aparelho que alguém tinha desligado; a pessoa que já não entra no Regem). */
export interface Feito { em: Date; ja?: boolean; numero?: string; porId?: string | null; por?: string | null }
export type PassosFeitos = Partial<Record<PassoId, Feito>>;

/** Um caso com as contas do dia. */
export interface CasoComConta extends CasoLido {
  /** O dia de hoje na loja do caso. */
  hoje: string;
  prazos: PrazosDoCaso;
  situacao: SituacaoDoCaso;
}

/** As colunas de `dados_caso p` (o apelido é o do recorte da área). Dia vai como texto: o `date` do banco nunca passa pelo relógio do servidor (V46). */
const COLUNAS = sql`
  p.id::text as id, p.tenant_id::text as tenant_id, p.numero, p.versao, p.unidade_id::text as unidade_id, p.loja_nome, l.timezone as fuso, p.o_que, p.aparelho, p.como, p.descricao,
  p.foi_em, p.soube_em, p.soube_dia::text as soube_dia, p.usava_id::text as usava_id, p.usava_nome, p.usava_pin_sha256, p.equipamento_id::text as equipamento_id, p.equipamento_nome,
  p.equipamento_tipo, p.whatsapp_nele, p.fotos_nele, p.alcance_grupos, p.alcance_clientes, p.alcance_conversas, p.alcance_saude, p.alcance_equipe, p.alcance_candidatos, p.alcance_notas,
  p.alcance_idade, p.alcance_dito, p.respostas, p.decisao, p.decidido_dia::text as decidido_dia, p.decidido_por::text as decidido_por, p.decidido_por_nome, p.motivo, p.quem_ajudou,
  p.avisou_pessoas_dia::text as avisou_pessoas_dia, p.receberam, p.avisou_por, p.avisou_anpd_dia::text as avisou_anpd_dia, p.anpd_numero, p.declarou_dia::text as declarou_dia,
  p.completou_dia::text as completou_dia, p.criado_por::text as criado_por, p.criado_por_nome, p.criado_em`;

const numero = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const data = (v: unknown): Date | null => (v ? new Date(v as string) : null);

function daLinha(l: any): CasoLido {
  return {
    id: l.id, tenantId: l.tenant_id, numero: Number(l.numero), versao: Number(l.versao), lojaId: l.unidade_id, loja: l.loja_nome, fuso: l.fuso,
    oQue: l.o_que, aparelho: l.aparelho, como: l.como, descricao: l.descricao, foiEm: data(l.foi_em), soubeEm: new Date(l.soube_em), soubeDia: l.soube_dia,
    usavaId: l.usava_id, usavaNome: l.usava_nome, usavaPin: l.usava_pin_sha256, equipamentoId: l.equipamento_id, equipamentoNome: l.equipamento_nome, equipamentoTipo: l.equipamento_tipo,
    whatsappNele: l.whatsapp_nele, fotosNele: l.fotos_nele,
    alcance: {
      grupos: GRUPOS.filter((g) => ((l.alcance_grupos ?? []) as GrupoDeDado[]).includes(g)), clientes: numero(l.alcance_clientes), conversas: numero(l.alcance_conversas),
      saude: numero(l.alcance_saude), equipe: numero(l.alcance_equipe), candidatos: numero(l.alcance_candidatos), notas: numero(l.alcance_notas), idade: numero(l.alcance_idade),
      dito: numero(l.alcance_dito),
    },
    respostas: Object.fromEntries(PERGUNTAS.flatMap((p) => (['sim', 'nao'].includes(l.respostas?.[p]) ? [[p, l.respostas[p]]] : []))),
    decisao: l.decisao, decididoDia: l.decidido_dia, decididoPor: l.decidido_por, decididoPorNome: l.decidido_por_nome, motivo: l.motivo, quemAjudou: l.quem_ajudou,
    avisouPessoasDia: l.avisou_pessoas_dia, receberam: numero(l.receberam), avisouPor: l.avisou_por, avisouAnpdDia: l.avisou_anpd_dia, anpdNumero: l.anpd_numero,
    declarouDia: l.declarou_dia, completouDia: l.completou_dia, criadoPor: l.criado_por, criadoPorNome: l.criado_por_nome, criadoEm: new Date(l.criado_em),
  };
}

/** Os casos da empresa que cabem na condição (sobre `dados_caso p`). */
export async function lerCasos(ex: Executor, tenantId: string, onde: SQL, o: { travar?: boolean } = {}): Promise<CasoLido[]> {
  const r = await ex.execute(sql`
    select ${COLUNAS}
      from dados_caso p
      left join unidade l on l.id = p.unidade_id and l.tenant_id = p.tenant_id
     where p.tenant_id = ${tenantId}::uuid and ${onde}
     order by p.numero desc ${o.travar ? sql`for update of p` : sql``}`);
  return linhas(r).map(daLinha);
}

/** Um caso que a pessoa alcança. O de outra empresa e o de outra loja respondem como o que não existe. */
export async function umCaso(ex: Executor, u: { tenantId: string; categoria: string }, unidade: string | null, id: string, o: { travar?: boolean } = {}): Promise<CasoLido> {
  const { onde } = await recorteDe(ex, u, unidade);
  if (!UUID.test(id)) throw naoAchei(TEXTOS.semCaso, 'CASO_NAO_ENCONTRADO');
  const [c] = await lerCasos(ex, u.tenantId, sql`${onde} and p.id = ${id}::uuid`, o);
  if (!c) throw naoAchei(TEXTOS.semCaso, 'CASO_NAO_ENCONTRADO');
  return c;
}

/** Os casos com o dia de hoje, os prazos e a situação. Os feriados de cada loja saem numa consulta só. */
export async function casosComConta(ex: Executor, tenantId: string, casos: readonly CasoLido[], agora: Date): Promise<CasoComConta[]> {
  const feriados = await feriadosDeCada(ex, casos.map((c) => ({ chave: c.id, tenantId, unidadeId: c.lojaId, de: c.soubeDia, ate: dataNoFusoDaLoja(new Date(c.soubeEm.getTime() + 30 * 86_400_000), c.fuso) })));
  return casos.map((c) => {
    const hoje = dataNoFusoDaLoja(agora, c.fuso);
    const prazos = prazosDoCaso(c, feriados.get(c.id) ?? []);
    return { ...c, hoje, prazos, situacao: situacaoDoCaso(c, prazos, hoje) };
  });
}

// ── o que aconteceu ───────────────────────────────────────────────────────────────────────
const paraComparar = (c: CasoComConta): Parameters<typeof compararCasos>[0] => ({ id: c.id, situacao: c.situacao, soubeDia: c.soubeDia, seguro: c.prazos.seguro });
/** A mesma ordem na parte Pedidos, na lista dos casos e na conversa com o Mister. */
export const naOrdemDoPrazo = (a: CasoComConta, b: CasoComConta): number => compararCasos(paraComparar(a), paraComparar(b));

export type TipoDoEventoDoCaso =
  | 'abriu' | 'passo' | 'desmarcou' | 'sessoes' | 'aparelho' | 'pins' | 'fotos' | 'respostas' | 'corrigiu' | 'dms' | 'advogado' | 'decidiu' | 'avisou' | 'declarou' | 'completou';
/** O que se anota sem mudar o caso: a versão continua a mesma, e a última mudança é a que veio antes. */
export const NAO_MUDA_O_CASO: ReadonlySet<TipoDoEventoDoCaso> = new Set<TipoDoEventoDoCaso>(['dms', 'advogado']);
export interface EventoDoCasoLido {
  id: string;
  tipo: TipoDoEventoDoCaso;
  porId: string | null;
  porNome: string | null;
  detalhe: Record<string, any>;
  em: Date;
}
/** O que veio por último, de um tipo: quem respondeu das fotos, a que advogado o caso foi. */
export const oUltimo = (eventos: readonly EventoDoCasoLido[], tipo: TipoDoEventoDoCaso): EventoDoCasoLido | null => [...eventos].reverse().find((e) => e.tipo === tipo) ?? null;
/** "O que aconteceu" de cada caso, na ordem em que foi gravado. */
export async function lerEventosDosCasos(ex: Executor, tenantId: string, ids: readonly string[]): Promise<Map<string, EventoDoCasoLido[]>> {
  const m = new Map<string, EventoDoCasoLido[]>(ids.map((id) => [id, []]));
  if (!ids.length) return m;
  const r = linhas(
    await ex.execute(sql`
      select id::text as id, caso_id::text as caso_id, tipo, por_id::text as por_id, por_nome, detalhe, criado_em from dados_caso_evento
       where tenant_id = ${tenantId}::uuid and caso_id = any(${uuids(ids)}) order by ordem`),
  );
  for (const l of r) m.get(l.caso_id)?.push({ id: l.id, tipo: l.tipo, porId: l.por_id, porNome: l.por_nome, detalhe: l.detalhe ?? {}, em: new Date(l.criado_em) });
  return m;
}

/** O que o banco mostra de quem usava e do aparelho, agora. `saiu`: a pessoa não entra mais no Regem (excluída, desligada ou bloqueada). */
interface NoBanco { sessoes: Date[]; saiu: boolean; desligou: Date[]; ativo: boolean | null; desligadoEm: Date | null }

/**
 * Os passos feitos de cada caso. Os do Regem saem do BANCO, nunca do que alguém disse (V142): o corte da sessão e o desligar do aparelho, da
 * trilha e do estado deles; o PIN, do evento que só nasce depois de o Regem ver que ele mudou. Os da loja, do que ela marcou por último.
 */
export async function passosFeitos(ex: Executor, tenantId: string, casos: readonly CasoLido[], eventos: ReadonlyMap<string, readonly EventoDoCasoLido[]>): Promise<Map<string, PassosFeitos>> {
  const t = sql`${tenantId}::uuid`;
  const quem = [...new Set(casos.flatMap((c) => c.usavaId ?? []))];
  const aparelhos = [...new Set(casos.flatMap((c) => c.equipamentoId ?? []))];
  const banco = new Map<string, NoBanco>();
  const de = (id: string): NoBanco => {
    const x = banco.get(id) ?? { sessoes: [], saiu: false, desligou: [], ativo: null, desligadoEm: null };
    banco.set(id, x);
    return x;
  };
  if (quem.length || aparelhos.length) {
    const desde = new Date(Math.min(...casos.map((c) => (c.foiEm ?? c.soubeEm).getTime())) - 24 * 3_600_000).toISOString();
    const trilha = linhas(
      await ex.execute(sql`
        select entidade_id::text as id, acao, created_at from audit_log
         where tenant_id = ${t} and created_at >= ${desde}::timestamptz and entidade_id = any(${uuids([...quem, ...aparelhos])})
           and ((tipo = 'auth' and acao = 'sessoes_encerradas' and entidade_tipo = 'colaborador') or (tipo = 'modulos' and acao = 'revogou_equipamento' and entidade_tipo = 'equipamento'))
         order by created_at`),
    );
    for (const l of trilha) de(l.id)[l.acao === 'sessoes_encerradas' ? 'sessoes' : 'desligou'].push(new Date(l.created_at));
    // A trilha pode ter ficado sem a linha (ela se grava depois do efeito): o corte e o desligamento também se veem no estado de cada um.
    if (quem.length) {
      const pessoas = await ex.execute(sql`
        select c.id::text as id, s.desde, (c.deleted_at is not null or c.status <> 'ativo') as saiu
          from colaborador c left join sessao_corte s on s.id = c.id and s.tenant_id = c.tenant_id where c.tenant_id = ${t} and c.id = any(${uuids(quem)})`);
      for (const l of linhas(pessoas)) {
        if (l.desde) de(l.id).sessoes.push(new Date(l.desde));
        de(l.id).saiu = l.saiu === true;
      }
    }
    if (aparelhos.length) {
      for (const l of linhas(await ex.execute(sql`select id::text as id, ativo, revogado_em from equipamento where tenant_id = ${t} and id = any(${uuids(aparelhos)})`))) {
        Object.assign(de(l.id), { ativo: l.ativo === true, desligadoEm: data(l.revogado_em) });
      }
    }
  }
  return new Map(casos.map((c) => [c.id, osFeitos(c, eventos.get(c.id) ?? [], c.usavaId ? de(c.usavaId) : null, c.equipamentoId ? de(c.equipamentoId) : null)]));
}

const primeiro = (l: readonly Date[], c: CasoLido): Date | undefined =>
  l.filter((d) => valeParaOCaso(d, c)).sort((a, b) => a.getTime() - b.getTime())[0];

function osFeitos(c: CasoLido, eventos: readonly EventoDoCasoLido[], quem: NoBanco | null, aparelho: NoBanco | null): PassosFeitos {
  const r: PassosFeitos = {};
  const doRegem = (id: PassoDoRegem, em: Date | undefined, ja = false): void => {
    if (em) r[id] = { em, ...(ja ? { ja } : {}) };
  };
  if (quem) {
    const cortou = primeiro(quem.sessoes, c);
    doRegem('sessoes', cortou ?? (quem.saiu ? c.criadoEm : undefined), !cortou);
  }
  if (aparelho) {
    const desligou = primeiro(aparelho.desligou, c) ?? (aparelho.ativo === false && valeParaOCaso(aparelho.desligadoEm, c) ? aparelho.desligadoEm! : undefined);
    // Desligado desde antes do caso: não há o que fazer, e a tela diz desde quando.
    doRegem('aparelho', desligou ?? (aparelho.ativo === false ? (aparelho.desligadoEm ?? c.criadoEm) : undefined), !desligou);
  }
  for (const e of eventos) {
    if (e.tipo === 'pins') r.pins = { em: e.em, porId: e.porId, por: e.porNome };
    // Trocaram quem usava: o PIN conferido era de outra pessoa.
    if (e.tipo === 'corrigiu' && e.detalhe.trocouQuemUsava) delete r.pins;
    if (e.tipo === 'desmarcou') delete r[e.detalhe.passo as PassoId];
    if (e.tipo === 'passo') r[e.detalhe.passo as PassoId] = { em: new Date(e.detalhe.em), porId: e.porId, por: e.porNome, ...(e.detalhe.numero ? { numero: String(e.detalhe.numero) } : {}) };
  }
  if (quem?.saiu && !r.pins) doRegem('pins', c.criadoEm, true);
  return r;
}

/** O que o caso tem, para saber que passos cabem. */
export const oQueTem = (c: CasoLido): OQueOCasoTem => ({
  oQue: c.oQue, aparelho: c.aparelho, temQuemUsava: !!c.usavaId, temPin: !!c.usavaPin, temAparelho: !!c.equipamentoId, whatsappNele: c.whatsappNele,
});

/** Quando o Regem saiu do aparelho: o que veio primeiro, o corte das sessões ou o desligar do aparelho. */
export function regemSaiuEm(f: PassosFeitos): Date | null {
  const l = [f.sessoes, f.aparelho].filter((x): x is Feito => !!x && !x.ja).map((x) => x.em.getTime());
  return l.length ? new Date(Math.min(...l)) : null;
}

// ── para fora ─────────────────────────────────────────────────────────────────────────────
export type ParaOnde = 'dms' | 'advogado';
export type SituacaoDoEnvio = 'mandando' | 'mandado' | 'nao_sei' | 'nao_saiu' | 'aberto';
export interface EnvioDoCaso { id: string; para: ParaOnde; porOnde: 'email' | 'whatsapp'; situacao: SituacaoDoEnvio; texto: string; por: string | null; porId: string | null; em: Date }
/** O envio que ficou "mandando" por mais tempo que isto não vai mais responder: ninguém sabe se saiu. */
export const ENVIO_PARADO_MS = 2 * 60_000;
/** Os envios de cada caso, do mais novo ao mais antigo. O "mandando" que passou da hora se lê como "não sei". */
export async function lerEnvios(ex: Executor, tenantId: string, ids: readonly string[], agora: Date): Promise<Map<string, EnvioDoCaso[]>> {
  const m = new Map<string, EnvioDoCaso[]>(ids.map((id) => [id, []]));
  if (!ids.length) return m;
  const r = linhas(
    await ex.execute(sql`
      select id::text as id, caso_id::text as caso_id, para, por_onde, situacao, texto, por_id::text as por_id, por_nome, criado_em from dados_caso_envio
       where tenant_id = ${tenantId}::uuid and caso_id = any(${uuids(ids)}) order by criado_em desc, id desc`),
  );
  for (const l of r) {
    const em = new Date(l.criado_em);
    const situacao: SituacaoDoEnvio = l.situacao === 'mandando' && agora.getTime() - em.getTime() > ENVIO_PARADO_MS ? 'nao_sei' : l.situacao;
    m.get(l.caso_id)?.push({ id: l.id, para: l.para, porOnde: l.por_onde, situacao, texto: l.texto, por: l.por_nome, porId: l.por_id, em });
  }
  return m;
}
/** O aviso à DMS saiu? O mais antigo que saiu é o que conta para o prazo. */
export const avisouADms = (envios: readonly EnvioDoCaso[]): EnvioDoCaso | null => [...envios].reverse().find((e) => e.para === 'dms' && e.situacao === 'mandado') ?? null;

/** Os arquivos do caso (o boletim, a prova do aviso, o comprovante da ANPD): nunca o conteúdo aqui. */
export interface AnexoDoCaso { id: string; tipo: 'boletim' | 'aviso' | 'declaracao'; mime: string; em: Date }
export async function lerAnexos(ex: Executor, tenantId: string, casoId: string): Promise<AnexoDoCaso[]> {
  const r = linhas(
    await ex.execute(sql`select id::text as id, tipo, mime, criado_em from dados_anexo where tenant_id = ${tenantId}::uuid and caso_id = ${casoId}::uuid order by criado_em, id`),
  );
  return r.map((l) => ({ id: l.id, tipo: l.tipo, mime: l.mime, em: new Date(l.criado_em) }));
}

/** O dia e a hora de um instante, no relógio da loja do caso. */
export const naHoraDaLoja = (c: Pick<CasoLido, 'fuso'>, em: Date): { dia: string; hora: string } => naLoja(em, c.fuso);

// ── o caso inteiro ────────────────────────────────────────────────────────────────────────
/** Um caso como a tela e a gravação o veem: as contas do dia, o que aconteceu, o que está feito e o que saiu da loja. */
export interface CasoInteiro { c: CasoComConta; eventos: readonly EventoDoCasoLido[]; feitos: PassosFeitos; envios: readonly EnvioDoCaso[] }
export async function casosInteiros(ex: Executor, tenantId: string, lidos: readonly CasoLido[], agora: Date): Promise<CasoInteiro[]> {
  if (!lidos.length) return [];
  const casos = await casosComConta(ex, tenantId, lidos, agora);
  const ids = casos.map((c) => c.id);
  const eventos = await lerEventosDosCasos(ex, tenantId, ids);
  const feitos = await passosFeitos(ex, tenantId, casos, eventos);
  const envios = await lerEnvios(ex, tenantId, ids, agora);
  return casos.map((c) => ({ c, eventos: eventos.get(c.id) ?? [], feitos: feitos.get(c.id) ?? {}, envios: envios.get(c.id) ?? [] }));
}
export async function casoInteiro(
  ex: Executor, u: { tenantId: string; categoria: string }, unidade: string | null, id: string, agora: Date, o: { travar?: boolean } = {},
): Promise<CasoInteiro> {
  const [x] = await casosInteiros(ex, u.tenantId, [await umCaso(ex, u, unidade, id, o)], agora);
  return x;
}
