// AS NOTAS EMITIDAS E AS VENDAS QUE FICARAM SEM NOTA. A venda sem nota é a que conta em Relatórios e não tem uma nota autorizada de verdade;
// o motivo sai do que o Regem gravou dela e, sem nada gravado, do que impedia a emissão. Nada se emite nem se corrige daqui (PC-7).
import { sql, type SQL } from 'drizzle-orm';
import { dataNoFuso } from '../../../common/data';
import { noFuso, noPeriodoAte } from '../../../common/fuso-sql';
import { vendasQueContam } from '../../../common/vendas-que-contam';
import { lerContextos } from '../../fiscal-conferencia/fiscal-conferencia.leitura';
import { aNotaNaoSai, SEM_CONFIGURACAO, type ProdutoFiscal } from '../../fiscal-conferencia/fiscal-conferencia.regras';
import type { FatosEmitidas, Loja, NotasDaLoja } from '../pacote.fatos';
import { mesSeguinte, primeiroDiaDoMes, somarDias } from '../pacote.prazos';
import { somar, ZERO, type DoCanal, type SemNota, type Valor } from '../pacote.soma';
import { diasJuntos, mesEscrito } from '../pacote.textos';
import { agrupar, inteiro, linhas, listaDeTexto, lojaDe, lojasComLinha, noMes, texto, type Executor, type Recorte } from './comum';
import { chaveDoCanal, nomeDoCanal } from './vendas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ─── Quais notas são do mês ──────────────────────────────────────────────────────────────────────────────────────────────

/** A nota que foi à SEFAZ em produção (apelido `n`): a de teste e a simulada não são documento. */
const DE_VERDADE = sql`n.ambiente = '1' and not n.simulada`;

/**
 * A nota é do mês em que foi emitida, e quem diz isso é a chave de acesso (o ano e o mês, da 3ª à 6ª posição). A hora em que a linha foi
 * gravada só encolhe a busca, com dois dias de folga de cada lado.
 */
function notaDoMes(mes: string): SQL {
  const de = somarDias(primeiroDiaDoMes(mes), -2);
  const ate = somarDias(primeiroDiaDoMes(mesSeguinte(mes)), 2);
  return sql`${noPeriodoAte('n.created_at', `${de} 00:00:00`, `${ate} 00:00:00`)}
    and coalesce(nullif(substr(n.chave, 3, 4), ''), to_char(${noFuso('n.created_at')}, 'YYMM')) = ${mes.slice(2, 4) + mes.slice(5, 7)}`;
}
const notas = (r: Recorte): SQL => sql`nota_fiscal n where n.tenant_id = ${r.tenantId}::uuid and ${DE_VERDADE} and ${notaDoMes(r.mes)}`;
/** Os números que a loja avisou à SEFAZ que não usou, no mês em que ela aceitou o aviso. */
const inutilizadosDoMes = (r: Recorte): SQL =>
  sql`fiscal_inutilizacao i where i.tenant_id = ${r.tenantId}::uuid and i.status = 'homologada' and i.ambiente = '1' and ${noMes('i.homologada_em', r.mes)}`;
/** O cancelamento (e o que mais a SEFAZ registrar) das notas do mês, com o arquivo oficial. */
const eventosDoMes = (r: Recorte): SQL => sql`fiscal_evento e join nota_fiscal n on n.id = e.nota_id and n.tenant_id = e.tenant_id
     where e.tenant_id = ${r.tenantId}::uuid and e.status = 'registrado' and e.xml is not null and ${DE_VERDADE} and ${notaDoMes(r.mes)}`;
const CANAL_DA_NOTA = sql`coalesce((select lower(px.canal) from pedido_externo px
  where px.tenant_id = n.tenant_id and px.comanda_id = n.comanda_id order by px.criado_em, px.id limit 1), 'balcao')`;

// ─── Onde a emissão está ligada ──────────────────────────────────────────────────────────────────────────────────────────

type Emissao = { ligadaEm: (loja: string | null) => boolean; ligada: boolean };
async function lerEmissao(ex: Executor, r: Recorte): Promise<Emissao> {
  const configs = linhas(await ex.execute(sql`
    select unidade_id::text as loja, ativo, ambiente from fiscal_config where tenant_id = ${r.tenantId}::uuid order by id`));
  // A linha da loja vence a da empresa inteira: a mesma escolha da emissão (V59).
  const ligadaEm = (loja: string | null): boolean => {
    const c = configs.find((x) => loja && x.loja === loja) ?? configs.find((x) => !x.loja);
    return !!c?.ativo && String(c.ambiente) === '1';
  };
  return { ligadaEm, ligada: r.lojas.some((l) => ligadaEm(l.id)) };
}

/** "loja|produto" de cada produto que, com o código de hoje, a nota da loja recusa: a mesma regra da emissão. */
async function produtosQueTravam(ex: Executor, r: Recorte, emissao: Emissao, agora: Date): Promise<string[]> {
  const { lojas } = await lerContextos(ex, r.tenantId, agora);
  const lidos = linhas(await ex.execute(sql`
    select id::text as id, nome, ncm, cfop, csosn, ibscbs_cclass_trib as cclasstrib, ficha_id::text as ficha_id, item_id::text as item_id
      from produto where tenant_id = ${r.tenantId}::uuid`)).map((p): ProdutoFiscal & { id: string } => ({
    id: String(p.id), nome: String(p.nome ?? ''), ncm: texto(p.ncm), cfop: texto(p.cfop), csosn: texto(p.csosn), cClassTrib: texto(p.cclasstrib),
    fichaId: texto(p.ficha_id), itemId: texto(p.item_id),
  }));
  return r.lojas.filter((l) => emissao.ligadaEm(l.id)).flatMap((l) => {
    const contexto = lojas.find((x) => x.id === l.id)?.contexto ?? SEM_CONFIGURACAO;
    return lidos.filter((p) => aNotaNaoSai(p, contexto)).map((p) => `${l.id}|${p.id}`);
  });
}

// ─── Por que a venda ficou sem nota ──────────────────────────────────────────────────────────────────────────────────────

const CASOS = ['semResposta', 'recusada', 'esperando', 'cancelada', 'produto', 'caixa', 'antes', 'desligada', 'semComanda', 'naoSaiu'] as const;
type Caso = (typeof CASOS)[number];

/** O motivo e o que fazer, como o presidente e o escritório leem. */
function fraseDoCaso(caso: Caso, dias: readonly string[], mes: string): Pick<SemNota, 'motivo' | 'fazer'> {
  switch (caso) {
    case 'semResposta': return { motivo: `A SEFAZ não respondeu em ${diasJuntos(dias)}`, fazer: 'A nota não saiu, e o prazo de emitir passou. A contabilidade diz como acertar.' };
    case 'recusada': return { motivo: 'A SEFAZ recusou a nota', fazer: 'O motivo está em Financeiro › Notas fiscais. A contabilidade diz como acertar.' };
    case 'esperando': return { motivo: 'Ainda sem a resposta da SEFAZ', fazer: 'O Regem pergunta de novo sozinho. Com a resposta, a nota entra na conta.' };
    case 'cancelada': return { motivo: 'A nota foi cancelada, e a venda ficou', fazer: 'Confira se a venda também devia ter sido cancelada.' };
    case 'produto': return { motivo: 'Produto sem o código fiscal', fazer: `Preencha o código do produto. Senão, falta nota em ${mesEscrito(mesSeguinte(mes))} também.` };
    case 'caixa': return { motivo: 'O caixa que vendeu não emite nota', fazer: 'A emissão de cada caixa se liga em Financeiro › Configuração.' };
    case 'antes': return { motivo: 'Antes da primeira nota da loja pelo Regem', fazer: 'Se a loja emitia por outro sistema nesses dias, as notas estão lá.' };
    case 'desligada': return { motivo: 'A emissão de notas está desligada na loja', fazer: 'A emissão se liga em Financeiro › Configuração.' };
    case 'semComanda': return { motivo: 'O pedido não virou venda no caixa', fazer: 'Abra o pedido em Delivery › Painel e confira.' };
    case 'naoSaiu': return { motivo: 'A nota não saiu', fazer: 'O Regem não guardou o motivo. A contabilidade diz como acertar.' };
  }
}

/** Cada venda do mês que não tem nota autorizada, com o caso dela. `v` e `n` são a venda e a última nota gravada. */
async function vendasSemNota(ex: Executor, r: Recorte, emissao: Emissao, agora: Date): Promise<SQL> {
  const t = sql`${r.tenantId}::uuid`;
  // A venda sem loja, numa empresa de uma loja só, é dela; nas outras, vale a configuração da empresa inteira.
  const umaSo = r.lojas.length === 1 ? r.lojas[0].id : null;
  const loja = sql`coalesce(v.unidade_id::text, ${umaSo ?? ''})`;
  const ligadas = [...r.lojas.filter((l) => emissao.ligadaEm(l.id)).map((l) => l.id), ...(!umaSo && emissao.ligadaEm(null) ? [''] : [])];
  const travam = ligadas.length ? await produtosQueTravam(ex, r, emissao, agora) : [];
  return sql`
    with v as (
      select (case when b.origem = 'loja' then c.unidade_id else pe.unidade_id end) as unidade_id, b.comanda_id, b.quando, b.fat,
             case when b.origem = 'loja' then 'balcao' else lower(coalesce(b.plataforma, '')) end as canal, c.origem_equipamento_id as caixa_id
        from (${vendasQueContam({ tenantId: r.tenantId, unidade: null, periodo: (coluna) => noMes(coluna, r.mes) })}) b
        left join comanda c on c.id = b.comanda_id and c.tenant_id = ${t}
        left join pedido_externo pe on pe.id = b.pedido_id and pe.tenant_id = ${t}
    ), primeira as (
      select n.unidade_id, min(n.created_at) as em from nota_fiscal n where n.tenant_id = ${t} and ${DE_VERDADE} and n.status = 'autorizada' group by 1
    )
    select ${loja} as loja, v.canal, v.quando, v.fat, n.serie, n.numero, n.cstat,
           case
             when v.comanda_id is null then 'semComanda'
             when n.status in ('pendente', 'contingencia') then 'esperando'
             when n.status = 'cancelada' then 'cancelada'
             when n.status is not null then case when n.cstat = '217' then 'semResposta' else 'recusada' end
             when not (${loja} = any(${listaDeTexto(ligadas)}::text[])) then 'desligada'
             when v.quando < p.em then 'antes'
             when exists (select 1 from equipamento q where q.id = v.caixa_id and q.tenant_id = ${t} and q.emite_nfce = false) then 'caixa'
             when exists (select 1 from comanda_item i where i.comanda_id = v.comanda_id and (${loja} || '|' || i.produto_id::text) = any(${listaDeTexto(travam)}::text[])) then 'produto'
             else 'naoSaiu'
           end as caso
      from v
      left join lateral (
        select n.status, n.cstat, n.serie, n.numero from nota_fiscal n
         where n.tenant_id = ${t} and n.comanda_id = v.comanda_id and ${DE_VERDADE}
         order by (n.status = 'autorizada') desc, (n.status in ('pendente', 'contingencia')) desc, n.created_at desc, n.id limit 1) n on true
      left join primeira p on p.unidade_id is not distinct from v.unidade_id
     where n.status is distinct from 'autorizada'`;
}

// ─── A leitura ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export type NotasPorCanal = { loja: Loja; canal: string; notas: Valor; semNota: Valor };
export type LidaDasEmitidas = {
  /** A emissão está ligada em alguma loja, ou saiu nota de verdade no mês. */
  ligada: boolean;
  fatos: FatosEmitidas;
  porCanal: NotasPorCanal[];
};

/** `vendas`: quantas vendas o mês teve, da leitura das vendas. */
export async function lerEmitidas(ex: Executor, r: Recorte, vendas: number, agora: Date): Promise<LidaDasEmitidas> {
  const emissao = await lerEmissao(ex, r);
  const lidas = linhas(await ex.execute(sql`
    select x.loja, x.canal, x.status, count(*)::int as quantos, round(sum(x.valor_total) * 100)::bigint as centavos, count(*) filter (where x.tem)::int as com_arquivo
      from (select n.unidade_id::text as loja, ${CANAL_DA_NOTA} as canal, n.status, n.valor_total, n.xml is not null as tem from ${notas(r)}) x
     group by 1, 2, 3`)).map((l) => ({
    loja: lojaDe(r, l.loja), canal: chaveDoCanal(l.canal), status: String(l.status), valor: { centavos: inteiro(l.centavos), quantos: inteiro(l.quantos) },
    comArquivo: inteiro(l.com_arquivo),
  }));
  const eventos = linhas(await ex.execute(sql`
    select n.unidade_id::text as loja, count(*)::int as n from ${eventosDoMes(r)} group by 1`)).map((l) => ({ loja: lojaDe(r, l.loja), n: inteiro(l.n) }));
  const inutilizacoes = linhas(await ex.execute(sql`
    select i.unidade_id::text as loja, sum(i.numero_final - i.numero_inicial + 1)::int as numeros, count(*) filter (where i.xml is not null)::int as com_arquivo
      from ${inutilizadosDoMes(r)} group by 1`)).map((l) => ({ loja: lojaDe(r, l.loja), numeros: inteiro(l.numeros), comArquivo: inteiro(l.com_arquivo) }));

  if (!emissao.ligada && !lidas.length) return { ligada: false, fatos: { vendas, porLoja: [], semNota: [] }, porCanal: [] };

  const sem = linhas(await ex.execute(sql`
    select x.loja, x.canal, x.caso, ${noFuso('x.quando')}::date::text as dia, count(*)::int as quantos, round(sum(x.fat) * 100)::bigint as centavos
      from (${await vendasSemNota(ex, r, emissao, agora)}) x group by 1, 2, 3, 4`)).map((l) => ({
    loja: lojaDe(r, texto(l.loja)), canal: chaveDoCanal(l.canal), caso: l.caso as Caso, dia: String(l.dia), valor: { centavos: inteiro(l.centavos), quantos: inteiro(l.quantos) },
  }));

  const lojas = lojasComLinha(r, [lidas, eventos, inutilizacoes, sem]);
  const doLado = <T extends { loja: Loja }>(L: readonly T[], loja: Loja): T[] => L.filter((x) => x.loja.id === loja.id);
  const oficiais = (L: typeof lidas): typeof lidas => L.filter((x) => x.status === 'autorizada' || x.status === 'cancelada');
  const conta = (L: readonly { valor: Valor }[]): number => L.reduce((s, x) => s + x.valor.quantos, 0);

  return {
    ligada: true,
    fatos: {
      vendas,
      porLoja: lojas.map((loja): NotasDaLoja => {
        const daLoja = doLado(lidas, loja);
        const inut = doLado(inutilizacoes, loja);
        const guardados = oficiais(daLoja).reduce((s, x) => s + x.comArquivo, 0);
        return {
          loja,
          autorizadas: somar(daLoja.filter((x) => x.status === 'autorizada').map((x) => x.valor)),
          canceladas: conta(daLoja.filter((x) => x.status === 'cancelada')),
          inutilizadas: inut.reduce((s, x) => s + x.numeros, 0),
          esperando: conta(daLoja.filter((x) => x.status === 'pendente' || x.status === 'contingencia')),
          arquivos: guardados + doLado(eventos, loja).reduce((s, x) => s + x.n, 0) + inut.reduce((s, x) => s + x.comArquivo, 0),
          semArquivo: conta(oficiais(daLoja)) - guardados,
        };
      }),
      semNota: lojas.flatMap((loja) => CASOS.flatMap((caso): SemNota[] => {
        const L = doLado(sem, loja).filter((x) => x.caso === caso);
        if (!L.length) return [];
        const total = somar(L.map((x) => x.valor));
        return [{ chave: `${caso}|${loja.id}`, ...fraseDoCaso(caso, L.map((x) => x.dia), r.mes), lojaId: loja.id, loja: loja.nome, vendas: total.quantos, centavos: total.centavos }];
      })),
    },
    porCanal: lojas.flatMap((loja) =>
      agrupar(
        [...doLado(lidas, loja).filter((x) => x.status === 'autorizada').map((x) => ({ ...x, lado: 'notas' as const })), ...doLado(sem, loja).map((x) => ({ ...x, lado: 'semNota' as const }))],
        (x) => x.canal,
        (x): NotasPorCanal => ({ loja, canal: x.canal, notas: { ...ZERO }, semNota: { ...ZERO } }),
        (g, x) => { g[x.lado] = somar([g[x.lado], x.valor]); },
      ),
    ),
  };
}

/** Põe as notas de cada canal ao lado da venda dele. A nota de um canal que não vendeu no mês (a venda foi na virada) ganha a linha dela. */
export function comAsNotas(canais: readonly DoCanal[], porCanal: readonly NotasPorCanal[]): DoCanal[] {
  const doMesmo = (c: DoCanal, x: NotasPorCanal): boolean => c.lojaId === x.loja.id && c.canal === x.canal;
  return [
    ...canais.map((c) => {
      const x = porCanal.find((y) => doMesmo(c, y));
      return x ? { ...c, notas: x.notas, semNota: x.semNota } : c;
    }),
    ...porCanal.filter((x) => !canais.some((c) => doMesmo(c, x))).map((x): DoCanal => ({
      lojaId: x.loja.id, canal: x.canal, nome: nomeDoCanal(x.canal), venda: { ...ZERO }, notas: x.notas, semNota: x.semNota, recebido: 0,
    })),
  ];
}

// ─── A relação, para a planilha ──────────────────────────────────────────────────────────────────────────────────────────

export type NotaNaRelacao = {
  loja: Loja; serie: number; numero: number; em: Date; canal: string; centavos: number; situacao: string; chave: string | null;
};
const SITUACAO_DA_NOTA: Readonly<Record<string, string>> = {
  autorizada: 'Autorizada', cancelada: 'Cancelada', pendente: 'Sem a resposta da SEFAZ', contingencia: 'Emitida sem internet, ainda sem a resposta', rejeitada: 'Recusada pela SEFAZ', denegada: 'Denegada pela SEFAZ',
};

/**
 * O que tem arquivo oficial no Regem, na ordem do número: as notas autorizadas e canceladas, os eventos delas e as inutilizações. É a lista que o
 * pacote guarda: o zip refeito depois leva o mesmo que foi mandado, também quando a loja sincroniza mais tarde.
 */
export type OficiaisEmitidas = { notas: string[]; eventos: string[]; inutilizacoes: string[] };
export async function listarOficiais(ex: Executor, r: Recorte): Promise<OficiaisEmitidas> {
  const ids = async (consulta: SQL): Promise<string[]> => linhas(await ex.execute(consulta)).map((l) => String(l.id));
  return {
    notas: await ids(sql`select n.id::text as id from ${notas(r)} and n.status in ('autorizada', 'cancelada') and n.xml is not null order by n.serie, n.numero, n.created_at, n.id`),
    eventos: await ids(sql`select e.id::text as id from ${eventosDoMes(r)} order by n.serie, n.numero, e.created_at, e.id`),
    inutilizacoes: await ids(sql`select i.id::text as id from ${inutilizadosDoMes(r)} and i.xml is not null order by i.serie, i.numero_inicial, i.id`),
  };
}

/** Todas as notas do mês, pela loja, série e número: também a cancelada e a recusada, porque o número existiu. */
export async function listarNotas(ex: Executor, r: Recorte): Promise<NotaNaRelacao[]> {
  return linhas(await ex.execute(sql`
    select n.unidade_id::text as loja, n.serie, n.numero, coalesce(n.emitida_em, n.created_at) as em, ${CANAL_DA_NOTA} as canal,
           round(n.valor_total * 100)::bigint as centavos, n.status, n.chave
      from ${notas(r)} order by n.serie, n.numero, n.created_at, n.id`)).map((l): NotaNaRelacao => ({
    loja: lojaDe(r, l.loja), serie: inteiro(l.serie), numero: inteiro(l.numero), em: new Date(l.em), canal: nomeDoCanal(chaveDoCanal(l.canal)), centavos: inteiro(l.centavos),
    situacao: SITUACAO_DA_NOTA[String(l.status)] ?? String(l.status), chave: texto(l.chave),
  }));
}

export type Inutilizados = { loja: Loja; serie: number; de: number; ate: number; em: Date; protocolo: string | null };
export async function listarInutilizados(ex: Executor, r: Recorte): Promise<Inutilizados[]> {
  return linhas(await ex.execute(sql`
    select i.unidade_id::text as loja, i.serie, i.numero_inicial as de, i.numero_final as ate, i.homologada_em as em, i.protocolo
      from ${inutilizadosDoMes(r)} order by i.serie, i.numero_inicial, i.id`)).map((l): Inutilizados => ({
    loja: lojaDe(r, l.loja), serie: inteiro(l.serie), de: inteiro(l.de), ate: inteiro(l.ate), em: new Date(l.em), protocolo: texto(l.protocolo),
  }));
}

export type VendaSemNota = {
  loja: Loja; em: Date; canal: string; centavos: number; motivo: string; fazer: string;
  /** O número que a SEFAZ recusou ou não respondeu, e o código da resposta dela. */
  nota: { serie: number; numero: number; codigo: string | null } | null;
};

/** Uma linha por venda que ficou sem nota, na ordem em que aconteceram. */
export async function listarSemNota(ex: Executor, r: Recorte, agora: Date): Promise<VendaSemNota[]> {
  const emissao = await lerEmissao(ex, r);
  const lidas = linhas(await ex.execute(sql`select * from (${await vendasSemNota(ex, r, emissao, agora)}) x order by x.quando, x.loja, x.fat`));
  const dias = (caso: Caso, loja: unknown): string[] => lidas.filter((l) => l.caso === caso && l.loja === loja).map((l) => dataNoFuso(new Date(l.quando)));
  const frases = new Map<string, Pick<SemNota, 'motivo' | 'fazer'>>();
  for (const l of lidas) {
    const chave = `${l.caso}|${l.loja}`;
    if (!frases.has(chave)) frases.set(chave, fraseDoCaso(l.caso as Caso, l.caso === 'semResposta' ? dias(l.caso, l.loja) : [], r.mes));
  }
  return lidas.map((l): VendaSemNota => ({
    loja: lojaDe(r, texto(l.loja)), em: new Date(l.quando), canal: nomeDoCanal(chaveDoCanal(l.canal)), centavos: Math.round(Number(l.fat) * 100), ...frases.get(`${l.caso}|${l.loja}`)!,
    nota: l.numero === null || l.numero === undefined ? null : { serie: inteiro(l.serie), numero: inteiro(l.numero), codigo: texto(l.cstat) },
  }));
}
