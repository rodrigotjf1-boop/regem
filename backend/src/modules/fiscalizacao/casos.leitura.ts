import { SQL, sql } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import { feriadosDeCada } from '../../common/dia-util';
import { naLoja } from '../dados-da-loja/dados.frases';
import type { Caso, DescontoDoPapel } from './caso';
import { cortar, linhas, listaPg, type Executor, type Loja } from './fiscalizacao.comum';
import {
  Agora, DiasDeFolga, NOME_DO_ORGAO, Orgao, OsPontos, Prazo, SEM_PONTOS, contarCaso, orgaoPeloNome, ultimoMomento, type CasoParaAConta, type EstadoDoPapel,
} from './fiscalizacao.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS PAPÉIS DO FISCAL, como o banco conta (mig 633). Um lugar só diz quais existem (`osVivos`) e de onde vem cada coisa: a lista, a gaveta, a escrita, o
// papel em Vencimentos e o aviso leem daqui.
//
// O auto que já estava em Vencimentos aparece SEM linha em `fiscalizacao_caso`: tudo é lido do papel e da ficha dele, e a versão é zero. A linha nasce
// quando alguém mexe. O que ninguém disse fica nulo no banco e sai do papel na hora, nunca copiado: não há duas verdades para discordarem.
//
// O GERENTE tem uma consulta só dele (`lerVisitasDaLoja`, `lerPontosDaLoja`), que nem busca o papel: o número, o valor, o prazo e quem responde não saem
// do banco (QF-11).

/** O instante em ISO, no próprio SQL: pelo `execute` a data chega como texto, no formato da sessão. */
export const iso = (col: string): SQL => sql.raw(`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`);

/**
 * Os casos vivos destas lojas: o papel guardado em Vencimentos, o que ainda espera na caixa do presidente e a visita que só orientou. O papel apagado e o
 * mandado que o presidente descartou levam o caso embora, e a visita que foi engano também; o suspeito (o que pede Pix para uma pessoa) não é de fiscal
 * nenhum. O endereço do caso é o da linha; sem ela, o do papel ou o da caixa. As fotos que viraram um PDF só seguem o PDF, e um papel é sempre um caso só.
 */
const osVivos = (tenantId: string, lojaIds: readonly string[]): SQL => sql`
  with c as (
    select distinct on (coalesce(y.papel_id, y.mandado_id, y.id)) y.id, y.unidade_id, y.sem_papel, y.mandado_id, y.papel_id
      from (select f.id, f.unidade_id, f.sem_papel, f.criado_em, f.papel_id is not null as ligado, coalesce(w.junto_de, f.mandado_id) as mandado_id,
                   coalesce(f.papel_id, w.papel_id, j.papel_id) as papel_id
              from fiscalizacao_caso f
              left join vencimento_mandado w on w.id = f.mandado_id and w.tenant_id = f.tenant_id
              left join vencimento_mandado j on j.id = w.junto_de and j.tenant_id = f.tenant_id
             where f.tenant_id = ${tenantId}::uuid and f.unidade_id = any(${listaPg(lojaIds)}::uuid[])
               and not (f.sem_papel and exists (select 1 from fiscalizacao_visita e where e.id = f.visita_id and e.terminou_como = 'engano'))) y
     order by coalesce(y.papel_id, y.mandado_id, y.id), y.ligado desc, y.criado_em, y.id
  ), p as (
    select v.id, v.unidade_id from vencimento_papel v
     where v.tenant_id = ${tenantId}::uuid and v.unidade_id = any(${listaPg(lojaIds)}::uuid[]) and v.tipo = 'auto_infracao' and v.situacao = 'guardado'
       and v.apagado_em is null and v.substituido_em is null
       and not exists (select 1 from vencimento_ficha x where x.papel_id = v.id and x.suspeito)
  ), m as (
    select w.id, w.unidade_id from vencimento_mandado w
     where w.tenant_id = ${tenantId}::uuid and w.unidade_id = any(${listaPg(lojaIds)}::uuid[]) and w.situacao = 'esperando'
       and (w.tipo = 'auto_infracao' or exists (select 1 from c where c.mandado_id = w.id))
  ), vivo as (
    select coalesce(c.id, p.id, m.id) as id, c.id as caso_id, p.id as papel_id, m.id as mandado_id, coalesce(p.unidade_id, m.unidade_id, c.unidade_id) as unidade_id
      from c full join p on p.id = c.papel_id full join m on m.id = c.mandado_id
     where p.id is not null or m.id is not null or c.sem_papel
  )`;

// ── o que a loja arruma ────────────────────────────────────────────────────────────────────────────────────

export interface PontoLido {
  id: string;
  casoId: string;
  lojaId: string;
  texto: string;
  ate: string | null;
  feitoDia: string | null;
  feitoEm: Date | null;
  /** Quem deu como feito: aqui, ou na tarefa da loja. */
  feitoPorId: string | null;
  feitoPor: string | null;
  /** Dado como feito em Tarefas, e não aqui. */
  pelaTarefa: boolean;
  tarefaId: string | null;
  /** De quem é a tarefa. */
  com: string | null;
  fotos: Array<{ id: string; tipo: 'antes' | 'depois' }>;
  comFoto: boolean;
}
const primeiroNome = (t: unknown): string | null => String(t ?? '').trim().split(/\s+/)[0] || null;

/** Os pontos que `onde` escolhe (alias `x`), menos os que saíram da lista. O que a loja concluiu em Tarefas vale aqui também: é a mesma coisa. */
export async function lerPontos(ex: Executor, tenantId: string, onde: SQL): Promise<PontoLido[]> {
  const r = linhas(
    await ex.execute(sql`
      select x.id::text as id, x.caso_id::text as "casoId", x.unidade_id::text as "lojaId", x.texto, x.ate::text as ate, x.feito_dia::text as "feitoDia", x.feito_por::text as "feitoPorId",
             ${iso('x.feito_em')} as "feitoEm", x.feito_por_nome as "feitoPor", x.tarefa_def_id::text as "tarefaId", u.timezone as fuso, coalesce(t.estado = 'feita', false) as "tarefaFeita", ${iso('t.concluido_em')} as "concluidaEm",
             t.concluido_por_id::text as "concluiuId", q.nome as concluiu, coalesce(t.com_foto, false) as "tarefaComFoto", r.nome as com,
             (select jsonb_agg(jsonb_build_object('id', f.id, 'tipo', f.tipo) order by f.criado_em, f.id) from fiscalizacao_foto f where f.ponto_id = x.id) as fotos
        from fiscalizacao_ponto x
        join unidade u on u.id = x.unidade_id
        left join tarefa_def d on d.id = x.tarefa_def_id and d.tenant_id = x.tenant_id and d.deleted_at is null
        left join lateral (
          select i.estado, i.concluido_em, i.concluido_por_id, i.colaborador_resolvido_id,
                 i.foto_ref is not null or (jsonb_typeof(i.fotos) = 'array' and i.fotos <> '[]'::jsonb) as com_foto
            from tarefa_instancia i
           where i.tenant_id = x.tenant_id and i.unidade_id = x.unidade_id and i.tarefa_def_id = x.tarefa_def_id and i.deleted_at is null
           order by (i.estado = 'feita') desc, i.data desc, i.id limit 1) t on true
        left join colaborador q on q.id = t.concluido_por_id and q.tenant_id = x.tenant_id
        left join colaborador r on r.id = coalesce(t.colaborador_resolvido_id, d.colaborador_override_id) and r.tenant_id = x.tenant_id
       where x.tenant_id = ${tenantId}::uuid and x.tirado_em is null and ${onde}
       order by x.ordem`),
  );
  return r.map((l) => {
    const pelaTarefa = !l.feitoDia && l.tarefaFeita === true;
    const fotos = (l.fotos ?? []) as PontoLido['fotos'];
    const quando = pelaTarefa ? l.concluidaEm : l.feitoEm;
    return {
      id: l.id, casoId: l.casoId, lojaId: l.lojaId, texto: l.texto, ate: l.ate ?? null, tarefaId: l.tarefaId ?? null, com: primeiroNome(l.com), fotos, pelaTarefa,
      feitoDia: l.feitoDia ?? (pelaTarefa && l.concluidaEm ? naLoja(new Date(l.concluidaEm), l.fuso).dia : null), feitoEm: quando ? new Date(quando) : null,
      feitoPorId: pelaTarefa ? (l.concluiuId ?? null) : (l.feitoPorId ?? null), feitoPor: pelaTarefa ? (l.concluiu ?? null) : (l.feitoPor ?? null),
      comFoto: fotos.some((f) => f.tipo === 'depois') || (pelaTarefa && l.tarefaComFoto === true),
    };
  });
}

/** Quanto falta arrumar, para a conta do caso. */
export function contarPontos(l: readonly PontoLido[]): OsPontos {
  if (!l.length) return SEM_PONTOS;
  const faltam = l.filter((p) => !p.feitoDia);
  const datas = faltam.map((p) => p.ate).filter((d): d is string => !!d).sort();
  const feitos = l.map((p) => p.feitoDia).filter((d): d is string => !!d).sort();
  return { total: l.length, feitos: l.length - faltam.length, ate: datas[0] ?? null, arrumadoDia: faltam.length ? null : (feitos[feitos.length - 1] ?? null) };
}

// ── o caso ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface CasoDoBanco extends Caso {
  /** Alguém já mexeu: a linha existe. */
  temLinha: boolean;
  /** Alguém disse o prazo aqui (e não só o papel). */
  prazoDito: boolean;
  /** O dia em que chegou, como está na ficha do papel. */
  recebidoNoPapel: string | null;
  /** Quantos passos dá para desfazer. */
  passos: number;
  /** O papel está encerrado em Vencimentos. */
  encerrado: boolean;
  encerradoEm: Date | null;
  /** Veio pela caixa do presidente: alguém da loja mandou. */
  veioDaCaixa: boolean;
  /** As duas datas como estão em Vencimentos. */
  venceEm: string | null;
  folgaDias: number | null;
  temArquivo: boolean;
  /** Quando e por quem o papel entrou no Regem. */
  entrouEm: Date;
  entrouPorId: string | null;
  entrouPor: string | null;
}

const numero = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
/** Como se chama o papel de que ninguém disse o órgão. */
const SEM_ORGAO = 'Papel de fiscal';
/**
 * O órgão sem repetir o que só está escrito no papel: o que alguém da empresa disse, ou o que a lista do Regem reconhece no nome dele. É como ele vai ao gerente e ao
 * WhatsApp.
 */
export function orgaoSemOPapel(l: { orgao: Orgao | null; orgaoNome: string | null; orgaoNoPapel: string | null }): string {
  const orgao = l.orgao ?? orgaoPeloNome(l.orgaoNoPapel);
  return !orgao ? SEM_ORGAO : orgao === 'outro' && l.orgaoNome ? l.orgaoNome : NOME_DO_ORGAO[orgao];
}

function montar(l: any, loja: string, agora: Agora, feriados: readonly string[], pontos: OsPontos, folga: DiasDeFolga): CasoDoBanco {
  const parte = (chave: string): Record<string, any> => (Array.isArray(l.campos) ? l.campos.find((x: any) => x?.chave === chave)?.partes : null) ?? {};
  const papel: EstadoDoPapel = l.papelId ? 'papel' : l.mandadoId ? 'na_caixa' : 'sem_papel';
  // Depois que o órgão pediu mais papéis, o dia, o prazo e o desconto do primeiro papel não contam mais.
  const primeira = Number(l.rodada) === 0;
  const encerrado = l.encerrado === true;
  const multaPaga = encerrado && l.encerradoComo === 'multa';
  const nomeNoPapel = l.orgaoNoPapel ?? parte('orgao').nome ?? null;
  const recebidoNoPapel: string | null = primeira ? (parte('ciencia').dia ?? null) : null;
  const orgao: Orgao = l.orgao ?? orgaoPeloNome(nomeNoPapel) ?? 'outro';
  const conta: CasoParaAConta = {
    id: l.id, tipo: l.tipo ?? (papel === 'sem_papel' ? 'orientacao' : 'auto'), temPapel: papel !== 'sem_papel', responde: l.responde ?? (papel === 'sem_papel' ? 'loja' : 'advogado'),
    recebidoDia: l.recebidoDia ?? recebidoNoPapel, recebidoHora: l.recebidoHora ?? null, caixaDia: l.caixaDia ?? null, prazo: null, pontos,
    entregueDia: encerrado ? l.encerradoDia : null, encerradoDia: !encerrado ? null : multaPaga ? l.encerradoDia : l.decisao ? l.decisaoDia : null,
  };
  conta.prazo = papel === 'sem_papel' ? 'sem' : oPrazo(l, conta, primeira ? parte('prazo') : {}, primeira, feriados);
  const naFicha = numero(parte('multa').valor);
  const assunto = l.assunto ?? parte('oque').resumo ?? null;
  return {
    ...contarCaso(conta, folga, agora, feriados),
    versao: Number(l.versao), papel, papelId: l.papelId ?? null, mandadoId: l.mandadoId ?? null, visitaId: l.visitaId ?? null, lojaId: l.lojaId, loja,
    orgao, orgaoNome: orgao !== 'outro' ? null : l.orgao ? (l.orgaoNome ?? null) : cortar(nomeNoPapel ?? SEM_ORGAO, 80), numero: l.numero ?? null, assunto: assunto ? cortar(assunto, 160) : null,
    caixaDia: l.caixaDia ?? null, multa: numero(l.multa) ?? (naFicha === null ? null : Math.round(naFicha * 100)), desconto: primeira ? oDesconto(parte('desc'), l.descontoAte ?? null) : null,
    protocolo: encerrado ? (l.protocolo ?? null) : null, entreguePor: encerrado ? (l.entreguePor ?? null) : null, decisao: encerrado ? (l.decisao ?? null) : null,
    decisaoValor: encerrado ? numero(l.decisaoValor) : null, multaPaga, rodada: Number(l.rodada), agora, feriados,
    temLinha: l.temLinha === true, prazoDito: !!l.prazoUnidade, recebidoNoPapel, passos: Number(l.passos), encerrado, encerradoEm: encerrado && l.encerradoEm ? new Date(l.encerradoEm) : null, veioDaCaixa: l.veioDaCaixa === true, venceEm: l.venceEm ?? null, folgaDias: numero(l.folgaDias),
    temArquivo: l.temArquivo === true, entrouEm: new Date(l.entrouEm), entrouPorId: l.entrouPorId ?? null, entrouPor: l.entrouPor ?? null,
  };
}

/** O prazo que vale: o que a pessoa disse aqui; senão, o que ela conferiu na ficha do papel; senão, a data que está em Vencimentos. */
function oPrazo(l: any, conta: CasoParaAConta, naFicha: Record<string, any>, primeira: boolean, feriados: readonly string[]): Prazo | null {
  if (l.prazoUnidade === 'sem') return 'sem';
  if (l.prazoUnidade === 'data') return { ate: l.prazoAte };
  if (l.prazoUnidade) return { quantos: Number(l.prazoQuantos), unidade: l.prazoUnidade };
  // O prazo do papel novo ninguém disse ainda, e o do primeiro não serve.
  if (!primeira) return null;
  const daFicha: Prazo | null = naFicha.ate ? { ate: naFicha.ate } : naFicha.quantos && naFicha.unidade ? { quantos: Number(naFicha.quantos), unidade: naFicha.unidade === 'dias_uteis' ? 'dias_uteis' : 'dias' } : null;
  if (!l.venceEm) return daFicha;
  // A data de Vencimentos pode ter sido mudada à mão depois da leitura: aí vale ela.
  return daFicha && ultimoMomento({ ...conta, prazo: daFicha }, feriados)?.dia === l.venceEm ? daFicha : { ate: l.venceEm };
}
function oDesconto(d: Record<string, any>, ate: string | null): DescontoDoPapel | null {
  const porcento = numero(d.porcento);
  return porcento ? { porcento, ate: ate ?? d.ate ?? null, desiste: d.desiste === true } : null;
}

export interface OQueLer {
  /** As lojas que a pessoa alcança. */
  lojas: readonly Loja[];
  folga: DiasDeFolga;
  agora: Date;
  /** Só este caso, pelo endereço dele, pelo papel em Vencimentos ou pelo que esperava na caixa. */
  id?: string;
}
export interface CasosLidos {
  casos: CasoDoBanco[];
  /** Os pontos de cada caso, na ordem em que foram anotados. */
  pontos: Map<string, PontoLido[]>;
}

/** Os casos vivos, com as contas de agora no relógio de cada loja. Três consultas, seja qual for o número de papéis. */
export async function lerCasos(ex: Executor, tenantId: string, o: OQueLer): Promise<CasosLidos> {
  if (!o.lojas.length) return { casos: [], pontos: new Map() };
  const so = o.id
    ? sql`where v.id = ${o.id}::uuid or v.papel_id = ${o.id}::uuid
             or v.papel_id = (select b.papel_id from vencimento_mandado b where b.id = ${o.id}::uuid and b.tenant_id = ${tenantId}::uuid)`
    : sql``;
  const lidos = linhas(
    await ex.execute(sql`
      ${osVivos(tenantId, o.lojas.map((l) => l.id))}
      select v.id::text as id, v.caso_id is not null as "temLinha", v.papel_id::text as "papelId", v.mandado_id::text as "mandadoId", v.unidade_id::text as "lojaId",
             c.visita_id::text as "visitaId", c.orgao, c.orgao_nome as "orgaoNome", c.tipo, c.responde, c.assunto, c.recebido_dia::text as "recebidoDia",
             to_char(c.recebido_hora, 'HH24:MI') as "recebidoHora", c.caixa_dia::text as "caixaDia", c.prazo_quantos as "prazoQuantos", c.prazo_unidade as "prazoUnidade", c.prazo_ate::text as "prazoAte",
             c.multa_centavos as multa, c.entregue_por as "entreguePor", c.decisao, c.decisao_dia::text as "decisaoDia", c.decisao_centavos as "decisaoValor", coalesce(c.rodada, 0) as rodada,
             coalesce(jsonb_array_length(c.passos), 0) as passos, coalesce(c.versao, 0) as versao,
             p.numero, p.orgao as "orgaoNoPapel", p.vence_em::text as "venceEm", p.folga_dias as "folgaDias", p.encerrado_em is not null as encerrado, p.encerrado_como as "encerradoComo",
             p.encerrado_dia::text as "encerradoDia", ${iso('p.encerrado_em')} as "encerradoEm", w.id is not null as "veioDaCaixa", p.encerrado_protocolo as protocolo, case when p.id is null then w.arquivo_bytes else p.arquivo_bytes end is not null as "temArquivo", x.campos,
             (select d.dia::text from vencimento_data d where d.papel_id = v.papel_id and d.chave = 'desconto') as "descontoAte",
             ${iso('coalesce(w.criado_em, p.criado_em, c.criado_em)')} as "entrouEm",
             (case when w.id is not null then w.mandado_por when p.id is not null then p.criado_por else c.criado_por end)::text as "entrouPorId",
             case when w.id is not null then w.mandado_por_nome when p.id is not null then p.criado_por_nome else c.criado_por_nome end as "entrouPor"
        from vivo v
        left join fiscalizacao_caso c on c.id = v.caso_id
        left join vencimento_papel p on p.id = v.papel_id
        left join vencimento_ficha x on x.papel_id = v.papel_id
        left join vencimento_mandado w on w.id = coalesce(v.mandado_id, c.mandado_id)
       ${so}`),
  );
  if (!lidos.length) return { casos: [], pontos: new Map() };
  const pontos = new Map<string, PontoLido[]>();
  for (const p of await lerPontos(ex, tenantId, sql`x.caso_id = any(${listaPg(lidos.map((l) => l.id))}::uuid[])`)) pontos.set(p.casoId, [...(pontos.get(p.casoId) ?? []), p]);
  const lojas = new Map(o.lojas.map((l) => [l.id, { nome: l.nome, agora: naLoja(o.agora, l.fuso) }]));
  const feriados = await feriadosDasLojas(ex, tenantId, lidos, lojas);
  const casos = lidos.map((l) => {
    const loja = lojas.get(l.lojaId)!;
    return montar(l, loja.nome, loja.agora, feriados.get(l.lojaId) ?? [], contarPontos(pontos.get(l.id) ?? []), o.folga);
  });
  return { casos, pontos };
}

/** A linha do caso como está no banco: o que alguém disse, separado do que ainda se lê do papel. Vazia: ninguém mexeu nele por aqui. */
export async function oCru(ex: Executor, tenantId: string, casoId: string): Promise<Record<string, any>> {
  const [l] = linhas(await ex.execute(sql`select to_jsonb(f) - 'passos' as cru from fiscalizacao_caso f where f.id = ${casoId}::uuid and f.tenant_id = ${tenantId}::uuid`));
  return l?.cru ?? {};
}

/** Os feriados que cada loja marcou, do papel mais antigo dela até o prazo mais longo que cabe. Os nacionais já estão na conta. */
async function feriadosDasLojas(ex: Executor, tenantId: string, lidos: readonly any[], lojas: ReadonlyMap<string, { agora: Agora }>): Promise<Map<string, string[]>> {
  const maisVelho = new Map<string, string>();
  for (const l of lidos) {
    const dias = [l.caixaDia, l.recebidoDia, l.venceEm, lojas.get(l.lojaId)!.agora.dia, maisVelho.get(l.lojaId)].filter((d): d is string => !!d).sort();
    maisVelho.set(l.lojaId, dias[0]);
  }
  return feriadosDeCada(ex, [...maisVelho].map(([id, dia]) => ({ chave: id, tenantId, unidadeId: id, de: somarDias(dia, -60), ate: somarDias(lojas.get(id)!.agora.dia, 400) })));
}

// ── a parte do gerente ─────────────────────────────────────────────────────────────────────────────────────

export interface VisitaDaLoja {
  /** Só o nome do órgão: nem o tipo do papel, nem o número. */
  orgao: string;
  dia: string;
  pelaCaixa: boolean;
  soOrientou: boolean;
}
/**
 * O que o gerente vê das lojas dele (QF-11): as visitas, sem o papel. A consulta não busca o número, o valor, o prazo, o assunto nem quem responde: o que não
 * sai do banco não tem como escapar na resposta. A mais nova vem primeiro; no mesmo dia, a que entrou por último.
 */
export async function lerVisitasDaLoja(ex: Executor, tenantId: string, lojas: readonly Loja[]): Promise<VisitaDaLoja[]> {
  if (!lojas.length) return [];
  const r = linhas(
    await ex.execute(sql`
      ${osVivos(tenantId, lojas.map((l) => l.id))}
      select c.orgao, c.orgao_nome as "orgaoNome", p.orgao as "orgaoNoPapel", c.caixa_dia is not null as "pelaCaixa", coalesce(c.sem_papel, false) as "soOrientou", u.timezone as fuso,
             coalesce(c.recebido_dia, c.caixa_dia)::text as dia, ${iso('coalesce(w.criado_em, p.criado_em, c.criado_em)')} as "entrouEm"
        from vivo v
        join unidade u on u.id = v.unidade_id
        left join fiscalizacao_caso c on c.id = v.caso_id
        left join vencimento_papel p on p.id = v.papel_id
        left join vencimento_mandado w on w.id = coalesce(v.mandado_id, c.mandado_id)
       order by coalesce(w.criado_em, p.criado_em, c.criado_em) desc, v.id`),
  );
  return r
    .map((l) => ({
      orgao: orgaoSemOPapel({ orgao: l.orgao, orgaoNome: l.orgaoNome, orgaoNoPapel: l.orgaoNoPapel }),
      dia: l.dia ?? naLoja(new Date(l.entrouEm), l.fuso).dia, pelaCaixa: l.pelaCaixa === true, soOrientou: l.soOrientou === true,
    }))
    .sort((a, b) => (a.dia === b.dia ? 0 : a.dia < b.dia ? 1 : -1));
}

/** Este caso ainda está na lista de alguém? O papel apagado leva tudo embora: os pontos, as fotos e a tarefa da loja. */
export async function estaVivo(ex: Executor, tenantId: string, lojas: readonly Loja[], casoId: string): Promise<boolean> {
  if (!lojas.length) return false;
  return linhas(await ex.execute(sql`${osVivos(tenantId, lojas.map((l) => l.id))} select 1 from vivo where caso_id = ${casoId}::uuid`)).length > 0;
}

/** O que a loja arruma, dos casos vivos: o que falta, e o que foi feito de `desde` para cá. */
export async function lerPontosDaLoja(ex: Executor, tenantId: string, lojas: readonly Loja[], desde: string): Promise<PontoLido[]> {
  if (!lojas.length) return [];
  const vivos = linhas(await ex.execute(sql`${osVivos(tenantId, lojas.map((l) => l.id))} select caso_id::text as id from vivo where caso_id is not null`)).map((l) => l.id as string);
  if (!vivos.length) return [];
  const l = await lerPontos(ex, tenantId, sql`x.caso_id = any(${listaPg(vivos)}::uuid[])`);
  return l.filter((p) => !p.feitoDia || p.feitoDia >= desde);
}
