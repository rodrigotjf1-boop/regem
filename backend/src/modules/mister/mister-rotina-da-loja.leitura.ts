import { sql, type SQL } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import { dataNoFuso, horaNoFuso } from '../../common/data';
import { comandaEhDeCanal, pedidoVale } from '../../common/faturamento';
import { FUSO_SQL } from '../../common/fuso-sql';
import type { Situacao } from './mister-avisos.regras';
import { VIRADA_DO_DIA } from './mister-analises';
import {
  aindaVale,
  AvisoAnterior,
  DIAS_DO_CAIXA,
  diaDaVenda,
  ehDiaDiferente,
  ehHoraDaVenda,
  ehHoraDoCaixa,
  ESPERA_DEPOIS_DO_SINAL_MIN,
  Fechamento,
  FECHAMENTOS_LIDOS,
  janelasDaVenda,
  oQueSeRepeteNoCaixa,
  SEM_SINAL_QUE_EXPLICA_MIN,
  SemSinal,
  situacaoDaVendaAbaixo,
  situacaoDoCaixaQueRepete,
  situacaoQueContinua,
  vendaSaiuDoNormal,
} from './mister-rotina-da-loja';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS LEITURAS DA ROTINA DA LOJA (as regras e os textos ficam em `mister-rotina-da-loja.ts`). Cada uma é UMA consulta para todas
// as lojas que ligaram o aviso — nunca uma por loja — e só roda nos primeiros minutos da meia hora. A venda que conta é a da conta
// oficial (`common/faturamento.ts`): o pedido que vale, pela hora em que chegou, e a comanda da loja, pela hora em que fechou.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any) => e?.code === '42P01' || e?.cause?.code === '42P01';
/** A lista em texto vira `uuid[]` (V85: a igualdade desce o índice por empresa). */
const uuids = (l: string[]) => sql`${sql.param(l)}::uuid[]`;

interface LojaLigada {
  tenantId: string;
  unidadeId: string;
  /** O nome só quando a empresa tem mais de uma loja. */
  loja: string | null;
  limite: number;
}

/** As empresas com cada um dos dois avisos ligado (nascem desligados: sem linha na regra, nada). */
async function empresasLigadas(db: DrizzleDB, so: (col: string) => SQL): Promise<Map<string, Set<string>>> {
  const fora = new Map<string, Set<string>>();
  try {
    const lidas = linhas(
      await db.execute(sql`
        select r.tenant_id::text as "tenantId", r.tipo
          from mister_aviso_regra r
          join empresa emp on emp.id = r.tenant_id and emp.deleted_at is null
         where r.tipo in ('venda_abaixo', 'caixa_repete') and r.ligado ${so('r.tenant_id')}`),
    );
    for (const l of lidas) fora.set(String(l.tipo), (fora.get(String(l.tipo)) ?? new Set()).add(String(l.tenantId)));
  } catch (e: any) {
    if (!semTabela(e)) throw e;
  }
  return fora;
}

/** Os avisos destes dois tipos que ainda importam: os abertos e os que já fecharam dentro do prazo de não repetir. */
async function anterioresDe(db: DrizzleDB, empresas: string[]): Promise<AvisoAnterior[]> {
  return linhas(
    await db.execute(sql`
      select a.tenant_id::text as "tenantId", a.unidade_id::text as "unidadeId", a.tipo, a.chave, a.situacao, a.titulo, a.detalhe,
             a.dados - 'marcoAnterior' - 'cientes' - 'envioEm' as dados
        from mister_aviso a
       where a.tenant_id = any(${uuids(empresas)}) and a.tipo in ('venda_abaixo', 'caixa_repete')
         and (a.situacao = 'aberto' or a.aberto_em > clock_timestamp() - make_interval(days => ${DIAS_DO_CAIXA + 2}))
       order by a.aberto_em desc`),
  ) as AvisoAnterior[];
}

async function lojasDe(db: DrizzleDB, empresas: string[]): Promise<LojaLigada[]> {
  return linhas(
    await db.execute(sql`
      select u.tenant_id::text as "tenantId", u.id::text as "unidadeId", u.limite_diferenca_caixa::float8 as limite,
             case when count(*) over (partition by u.tenant_id) > 1 then u.nome end as loja
        from unidade u
       where u.tenant_id = any(${uuids(empresas)}) and u.deleted_at is null`),
  ) as LojaLigada[];
}

/** As lojas com um dia especial marcado para hoje (fechada ou outro horário): não é um dia igual aos outros. */
async function comDiaEspecial(db: DrizzleDB, empresas: string[], dia: string): Promise<{ tenantId: string; unidadeId: string | null }[]> {
  try {
    return linhas(
      await db.execute(sql`
        select h.tenant_id::text as "tenantId", h.unidade_id::text as "unidadeId"
          from horario_especial h
         where h.tenant_id = any(${uuids(empresas)}) and h.deleted_at is null and h.funcionamento <> 'normal'
           and ${dia}::date between h.data and coalesce(h.data_fim, h.data)`),
    );
  } catch (e: any) {
    if (semTabela(e)) return [];
    throw e;
  }
}

interface Sinal {
  tenantId: string;
  unidadeId: string | null;
  esperar: boolean;
  de: string | null;
  ate: string | null;
}

/**
 * O servidor da loja hoje. `esperar`: sem sinal (ou com o envio falhando) agora, ou voltou há pouco — as vendas dele ainda não
 * subiram todas, e a comparação mentiria. Senão, a maior falta de sinal do dia, que explica a venda baixa.
 */
async function sinalDoServidor(db: DrizzleDB, empresas: string[], dia: string, agora: Date): Promise<Sinal[]> {
  const virada = `${dia} ${String(VIRADA_DO_DIA).padStart(2, '0')}:00`;
  try {
    const lidos = linhas(
      await db.execute(sql`
        select i.tenant_id::text as "tenantId", i.unidade_id::text as "unidadeId", i.regra, i.situacao,
               i.primeira_em as de, i.fechado_em as ate
          from vigia_incidente i
         where i.tenant_id = any(${uuids(empresas)}) and i.regra in ('servidor_sem_sinal', 'sync_falhando')
           and (i.situacao = 'aberto' or i.fechado_em >= (${virada}::timestamp at time zone ${FUSO_SQL}))
         order by coalesce(i.fechado_em, clock_timestamp()) - i.primeira_em desc`),
    );
    const min = (ms: number) => ms / 60_000;
    return lidos.map((i) => {
      const de = new Date(i.de);
      const ate = i.ate ? new Date(i.ate) : null;
      const esperar = i.situacao === 'aberto' || !ate || min(agora.getTime() - ate.getTime()) < ESPERA_DEPOIS_DO_SINAL_MIN;
      const explica = !esperar && i.regra === 'servidor_sem_sinal' && min(ate!.getTime() - de.getTime()) >= SEM_SINAL_QUE_EXPLICA_MIN;
      // O que começou antes do dia de trabalho de hoje aparece a partir da virada dele.
      const noDia = diaDaVenda(de) === dia;
      return {
        tenantId: i.tenantId,
        unidadeId: i.unidadeId ?? null,
        esperar,
        de: explica ? (noDia ? horaNoFuso(de) : virada.slice(11)) : null,
        ate: explica ? horaNoFuso(ate!) : null,
      };
    });
  } catch (e: any) {
    if (semTabela(e)) return [];
    throw e;
  }
}

/** As vendas que contam de cada loja em cada janela (hoje e as semanas de antes, todas até a mesma hora). */
async function vendasNasJanelas(db: DrizzleDB, lojas: LojaLigada[], agora: Date): Promise<Map<string, number[]>> {
  const janelas = janelasDaVenda(agora);
  const alvo = JSON.stringify(lojas.map((l) => ({ t: l.tenantId, u: l.unidadeId })));
  const lidas = linhas(
    await db.execute(sql`
      with alvo as (select * from jsonb_to_recordset(${alvo}::jsonb) as a(t uuid, u uuid)),
           janela as (
             select j.semana, (j.de::timestamp at time zone ${FUSO_SQL}) as de, (j.ate::timestamp at time zone ${FUSO_SQL}) as ate
               from jsonb_to_recordset(${JSON.stringify(janelas)}::jsonb) as j(semana int, de text, ate text))
      select a.u::text as "unidadeId", j.semana,
             (select count(*) from pedido_externo pe
               where pe.tenant_id = a.t and pe.unidade_id = a.u and pe.criado_em >= j.de and pe.criado_em < j.ate and ${pedidoVale('pe')})::int
           + (select count(*) from comanda c
               where c.tenant_id = a.t and c.unidade_id = a.u and c.status = 'fechada' and c.fechada_em >= j.de and c.fechada_em < j.ate
                 and not ${comandaEhDeCanal('c')})::int as n
        from alvo a cross join janela j`),
  );
  const fora = new Map<string, number[]>();
  for (const l of lidas) {
    const v = fora.get(String(l.unidadeId)) ?? janelas.map(() => 0);
    v[Number(l.semana)] = Number(l.n);
    fora.set(String(l.unidadeId), v);
  }
  return fora;
}

async function vendasAbaixo(db: DrizzleDB, lojas: LojaLigada[], jaAvisou: (tenantId: string, tipo: string, chave: string) => boolean, agora: Date): Promise<Situacao[]> {
  const dia = diaDaVenda(agora);
  if (ehDiaDiferente(dia)) return [];
  const empresas = [...new Set(lojas.map((l) => l.tenantId))];
  const especiais = await comDiaEspecial(db, empresas, dia);
  const sinais = await sinalDoServidor(db, empresas, dia, agora);
  // Sem loja marcada (o dia especial da empresa, o servidor sem loja) vale para todas as lojas dela.
  const daLoja = <T extends { tenantId: string; unidadeId: string | null }>(l: LojaLigada, todos: T[]) =>
    todos.filter((x) => x.tenantId === l.tenantId && (x.unidadeId === null || x.unidadeId === l.unidadeId));
  const aOlhar = lojas.filter(
    (l) =>
      !jaAvisou(l.tenantId, 'venda_abaixo', `venda:${l.unidadeId}:${dia}`) &&
      !daLoja(l, especiais).length &&
      !daLoja(l, sinais).some((s) => s.esperar),
  );
  if (!aOlhar.length) return [];
  const contas = await vendasNasJanelas(db, aOlhar, agora);
  const fora: Situacao[] = [];
  for (const l of aOlhar) {
    const [hoje, ...antes] = contas.get(l.unidadeId) ?? [];
    const saiu = hoje === undefined ? null : vendaSaiuDoNormal(hoje, antes);
    if (!saiu) continue;
    const s = daLoja(l, sinais).find((x) => x.de && x.ate);
    const semSinal: SemSinal | null = s ? { de: s.de!, ate: s.ate! } : null;
    fora.push(
      situacaoDaVendaAbaixo({ tenantId: l.tenantId, unidadeId: l.unidadeId, loja: l.loja, dia, hora: horaNoFuso(agora), hoje, normal: saiu.normal, semSinal }),
    );
  }
  return fora;
}

/** Os caixas em que o fechamento se repete sem contagem ou com diferença: os últimos fechamentos de cada um, em 30 dias. */
async function caixasQueRepetem(db: DrizzleDB, lojas: LojaLigada[], agora: Date): Promise<Situacao[]> {
  const empresas = [...new Set(lojas.map((l) => l.tenantId))];
  const lidos = linhas(
    await db.execute(sql`
      with unica as (
        -- O turno aberto sem loja marcada é da única loja da empresa; com mais de uma, fica sem loja (ninguém sabe de qual).
        select u.tenant_id, min(u.id::text)::uuid as id from unidade u
         where u.tenant_id = any(${uuids(empresas)}) and u.deleted_at is null
         group by u.tenant_id having count(*) = 1
      )
      select x.tenant_id::text as "tenantId", x.unidade_id::text as "unidadeId", x.origem, x.terminal_id::text as "terminalId",
             eq.nome as terminal, x.valores_informados as informado, x.esperado_por_forma as esperado
        from (
          select cs.tenant_id, coalesce(cs.unidade_id, un.id) as unidade_id, cs.origem, cs.terminal_id, cs.valores_informados, cs.esperado_por_forma,
                 row_number() over (partition by cs.tenant_id, coalesce(cs.unidade_id, un.id), cs.origem, cs.terminal_id
                                    order by cs.fechada_em desc, cs.id desc) as n
            from caixa_sessao cs
            left join unica un on un.tenant_id = cs.tenant_id
           where cs.tenant_id = any(${uuids(empresas)}) and cs.status = 'fechada'
             and cs.fechada_em > ${agora.toISOString()}::timestamptz - make_interval(days => ${DIAS_DO_CAIXA})
             and cs.fechada_em <= ${agora.toISOString()}::timestamptz
        ) x
        left join equipamento eq on eq.id = x.terminal_id and eq.tenant_id = x.tenant_id
       where x.n <= ${FECHAMENTOS_LIDOS}
       order by x.tenant_id, x.unidade_id, x.origem, x.terminal_id, x.n`),
  );
  const caixas = new Map<string, { c: any; fechamentos: Fechamento[] }>();
  for (const f of lidos) {
    const k = `${f.tenantId}|${f.unidadeId ?? ''}|${f.origem}|${f.terminalId ?? ''}`;
    if (!caixas.has(k)) caixas.set(k, { c: f, fechamentos: [] });
    caixas.get(k)!.fechamentos.push({ informado: f.informado ?? null, esperado: f.esperado ?? null });
  }
  const porLoja = new Map(lojas.map((l) => [l.unidadeId, l]));
  const terminais = new Map<string, number>();
  for (const { c } of caixas.values()) {
    const k = `${c.tenantId}|${c.unidadeId ?? ''}|${c.origem}`;
    terminais.set(k, (terminais.get(k) ?? 0) + 1);
  }
  const fora: Situacao[] = [];
  for (const { c, fechamentos } of caixas.values()) {
    const loja = c.unidadeId ? porLoja.get(String(c.unidadeId)) : undefined;
    // A loja que saiu do cadastro não avisa; o caixa sem loja (empresa antiga) é da empresa.
    if (c.unidadeId && !loja) continue;
    const achado = oQueSeRepeteNoCaixa(fechamentos, loja?.limite ?? 5);
    if (!achado) continue;
    fora.push(
      situacaoDoCaixaQueRepete({
        tenantId: String(c.tenantId),
        unidadeId: c.unidadeId ?? null,
        loja: loja?.loja ?? null,
        origem: String(c.origem),
        terminalId: c.terminalId ?? null,
        terminal: (terminais.get(`${c.tenantId}|${c.unidadeId ?? ''}|${c.origem}`) ?? 0) > 1 ? (c.terminal ?? null) : null,
        achado,
        desde: dataNoFuso(agora),
      }),
    );
  }
  return fora;
}

/**
 * As situações dos dois avisos agora. O que está aberto continua com o texto de quando abriu até o prazo dele; nos minutos de
 * leitura, entra o que passou a valer e sai o caixa que melhorou. Uma leitura que falha não fecha o que está aberto nem derruba
 * os outros avisos (`aoFalhar` anota).
 */
export async function lerRotinaDaLoja(
  db: DrizzleDB,
  so: (col: string) => SQL,
  agora: Date,
  aoFalhar: (oQue: string, e: any) => void,
): Promise<Situacao[]> {
  const ligadas = await empresasLigadas(db, so);
  const todas = [...new Set([...ligadas.values()].flatMap((s) => [...s]))];
  if (!todas.length) return [];
  const anteriores = (await anterioresDe(db, todas)).filter((a) => ligadas.get(a.tipo)?.has(a.tenantId) && aindaVale(a, agora));
  const abertos = anteriores.filter((a) => a.situacao === 'aberto');
  const avisados = new Set(anteriores.map((a) => `${a.tenantId}|${a.tipo}|${a.chave}`));
  const jaAvisou = (tenantId: string, tipo: string, chave: string) => avisados.has(`${tenantId}|${tipo}|${chave}`);

  const olharVenda = ehHoraDaVenda(agora) && (ligadas.get('venda_abaixo')?.size ?? 0) > 0;
  const olharCaixa = ehHoraDoCaixa(agora) && (ligadas.get('caixa_repete')?.size ?? 0) > 0;
  const lojas = olharVenda || olharCaixa ? await lojasDe(db, todas) : [];

  // A venda: o que abriu hoje fica até o dia virar; só as lojas que ainda não avisaram hoje são contadas.
  const fora: Situacao[] = abertos.filter((a) => a.tipo === 'venda_abaixo').map(situacaoQueContinua);
  if (olharVenda)
    try {
      fora.push(...(await vendasAbaixo(db, lojas.filter((l) => ligadas.get('venda_abaixo')!.has(l.tenantId)), jaAvisou, agora)));
    } catch (e: any) {
      aoFalhar('a venda de hoje contra o normal', e);
    }

  // O caixa: aberto, continua enquanto a leitura ainda o acha; fechado há menos de 30 dias, não volta.
  const caixasAbertos = abertos.filter((a) => a.tipo === 'caixa_repete');
  let achados: Situacao[] | null = null;
  if (olharCaixa)
    try {
      achados = await caixasQueRepetem(db, lojas.filter((l) => ligadas.get('caixa_repete')!.has(l.tenantId)), agora);
    } catch (e: any) {
      aoFalhar('os fechamentos de caixa', e);
    }
  const aindaRepete = achados && new Set(achados.map((s) => `${s.tenantId}|${s.chave}`));
  fora.push(...caixasAbertos.filter((a) => !aindaRepete || aindaRepete.has(`${a.tenantId}|${a.chave}`)).map(situacaoQueContinua));
  fora.push(...(achados ?? []).filter((s) => !jaAvisou(s.tenantId, 'caixa_repete', s.chave)));
  return fora;
}
