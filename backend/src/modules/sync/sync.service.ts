import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { timingSafeEqual } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { createGzip } from 'node:zlib';
import type { Response } from 'express';
import { sql, type SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import {
  TABELAS_PULL,
  TABELAS_RESTORE,
  TABELAS_JANELA_MIRROR,
  JANELA_EXCECAO,
  filtroLoja,
  TABELAS_DESDE_ZERO,
  TabelaSync,
  modoPush,
  colunaLWW,
  REDIGIR,
  TABELAS_EXCLUIVEIS,
  TABELAS_EXCLUIVEIS_PELA_LOJA,
  TABELAS_CADASTRO_DA_LOJA,
  PAR_UNICO_NO_ENVIO,
} from './sync-config';
import { contarLojas, ponderarCustoDaEntrada } from '../../common/custo-loja';
import { refazerCustoDasCorrecoesQueSubiram } from '../../common/custo-refeito';
import { travarInsumos } from '../../common/trava-do-insumo';
import { LoteSyncDto } from './dto/push.dto';
import { herdarPrecoDoCardapioDasVariacoes } from './preco-do-cardapio-da-loja-antiga';
import { assinarSync, ehSeqDoEnvioRapido } from './sync-sig';
import {
  CODIGO_PONTO_NA_SECULLUM,
  desvioDoEnvioMs,
  gravarMarcacoesRecusadas,
  separarMarcacoesDaSecullum,
} from '../../common/ponto-na-secullum';
import type { SyncCtxData } from './sync-token.guard';
import { registrarNaLoja } from '../delivery/pedido-na-loja';
import { ehTrava as ehProdutoForaDeVenda, sqlTrava } from '../../common/fora-de-venda';

/** As situações com desfecho da ordem de produção — as `ENCERRADAS` do `OrdemProducaoService` (o ordem-encerrada.spec
 *  confere que são as mesmas, e as mesmas do `ESTADOS_TERMINAIS` do sync-daemon). */
export const ORDEM_ENCERRADAS = ['concluida_total', 'concluida_parcial', 'nao_concluida', 'cancelada'];

// O CUSTO MÉDIO É DA NUVEM (EST-R2-01, auditoria do Estoque, 29/11/2026). As duas tabelas onde ele mora: o cadastro (empresa de
// uma loja) e a linha por loja (mig 257). A cópia que sobe da loja não troca o custo daqui (`valorDoPush`); a loja recebe o daqui
// no pull (`edge/custo-da-nuvem.mjs`).
export const COLUNA_CUSTO_DA_NUVEM = new Set(['item_estoque', 'item_estoque_unidade']);

// O "VISTO" DO CARTÃO E O "CIENTE" DO AVISO SE MESCLAM, COLUNA A COLUNA (auditoria do KDS, rodada 2 — KDS-R1-18 e R1-28). São
// marcas que alguém deu numa tela de UM lado; o sync é última-escrita-vence pela linha e os relógios são diferentes:
//  • o Visto do cancelamento dado na loja às 10h01 sumia quando a cópia da nuvem (o mesmo cancelamento, sem Visto, 10h02)
//    voltava pela data — o cartão cancelado reaparecia na janela da cozinha nos dois lados. O VISTO MAIS NOVO vence (um Visto
//    dado depois de uma alteração nova nunca volta ao antigo; o vazio nunca apaga um Visto);
//  • dois "Ciente" do mesmo aviso (Ana na loja, Bia na nuvem) convergiam para o da linha mais nova. O PRIMEIRO "Ciente" vence
//    nos dois lados (quem ficou ciente primeiro é quem conta), e o vazio nunca apaga um "Ciente".
// No upsert, cada coluna dessas escolhe o lado (as expressões leem a linha ANTES da gravação); quando a linha inteira não
// é gravada (a cópia é mais velha), `mesclarMarcasDoKds` grava só essas colunas. A mesma regra no pull do servidor da loja
// (`edge/mescla-do-kds.mjs`, com o MESMO texto de SQL):
//  • NA MESMA HORA (rodada 3 — KDS-R1-18 e R1-28): Ana e Bia no mesmo milissegundo, cada ponta ficava com o seu nome para
//    sempre. Desempate por uma CHAVE estável de quem confirmou, byte a byte (`collate "C"`): no Ciente vence a MENOR, no Visto
//    a MAIOR. A hora conta até o milissegundo (o JSON do sync não leva os microssegundos);
//  • A ALTERAÇÃO DO PEDIDO (rodada 3 — KDS-R3-02): a cópia com a passagem da Chapa à Montagem vencia a linha inteira e levava
//    embora o aviso da alteração feita do outro lado (`obs = 'ALTERADO'`, `alterado_em`). A alteração MAIS NOVA fica, com a
//    etiqueta, seja qual for a cópia que venceu a linha;
//  • A DATA DA LINHA (rodada 3, V66): a cópia que vence pela regra (passagem, cancelado) mesmo mais velha não leva a data daqui
//    para trás — fica a MAIOR, e o pull da loja traz a linha mesclada (a data dela passa do cursor da loja).
//  • RODADA 4 (30/11/2026): o recibo do Visto POR EVENTO (KDS-R1-02, mig 536 — `visto_evento` e `visto_revisao` andam com o
//    Visto; vence o recibo do evento mais novo: o do cancelamento sobre o de uma alteração, entre alterações a revisão mais nova);
//    o tempo de preparo anda com a alteração (KDS-R4-05); o começo do preparo é o MAIS CEDO (KDS-R4-02); e o cartão que a mescla
//    deixou sem nenhum item vivo é cancelado (KDS-R4-03, `sqlCancelarCartoesSemItens`). O MESMO texto no `mescla-do-kds.mjs`.
const GRUPOS_DO_KDS: Record<string, string[][]> = {
  alerta_kds: [['ciente_em', 'ciente_por_id', 'ciente_por_nome', 'ciente_kds_id']],
  producao_pedido: [
    ['visto_em', 'visto_por'],
    ['alterado_em', 'obs'],
    ['iniciado_em'],
  ],
};
// As colunas que entram no grupo quando a tabela as tem (rodada 4): sem elas, o grupo e a regra de antes.
const EXTRAS_DO_KDS: Record<string, string[]> = { visto_em: ['visto_evento', 'visto_revisao'], alterado_em: ['tempo_preparo_min'] };
const extrasDoGrupo = (g: string[], colunas?: Set<string>) => {
  const ex = EXTRAS_DO_KDS[g[0]] ?? [];
  return colunas && ex.length && ex.every((c) => colunas.has(c)) ? ex : [];
};
const msDe = (e: string) => `date_trunc('milliseconds', ${e})`;
const chaveDoCiente = (t: string) => `(concat_ws('|', ${t}.ciente_por_id::text, ${t}.ciente_por_nome, ${t}.ciente_kds_id::text) collate "C")`;
const chaveDoVisto = (t: string) => `(coalesce(${t}.visto_por, '') collate "C")`;
/** O recibo do Visto (rodada 4): o evento (cancelado > alteração), a revisão (a do Visto de antes da 536 é a hora dele), a hora, quem. */
const reciboDoVisto = (t: string) =>
  `(case ${t}.visto_evento when 'cancelado' then 2 else 1 end, ${msDe(`coalesce(${t}.visto_revisao, ${t}.visto_em)`)}, ${msDe(`${t}.visto_em`)}, ${chaveDoVisto(t)})`;
/** `a` (com a marca) fica no lugar de `b`? O primeiro Ciente; na mesma hora, a menor chave. */
const cienteDeAVence = (a: string, b: string) =>
  `(${a}.ciente_em is not null and (${b}.ciente_em is null or ${msDe(`${a}.ciente_em`)} < ${msDe(`${b}.ciente_em`)}` +
  ` or (${msDe(`${a}.ciente_em`)} = ${msDe(`${b}.ciente_em`)} and ${chaveDoCiente(a)} < ${chaveDoCiente(b)})))`;
/** O Visto mais novo; na mesma hora, a maior chave. Com o evento (mig 536), o recibo do evento mais novo. */
const vistoDeAVence = (a: string, b: string, comEvento = false) =>
  comEvento
    ? `(${a}.visto_em is not null and (${b}.visto_em is null or ${reciboDoVisto(a)} > ${reciboDoVisto(b)}))`
    : `(${a}.visto_em is not null and (${b}.visto_em is null or ${msDe(`${a}.visto_em`)} > ${msDe(`${b}.visto_em`)}` +
      ` or (${msDe(`${a}.visto_em`)} = ${msDe(`${b}.visto_em`)} and ${chaveDoVisto(a)} > ${chaveDoVisto(b)})))`;
/** A alteração mais nova (a mesma hora é a mesma alteração). */
const alteracaoDeAVence = (a: string, b: string) =>
  `(${a}.alterado_em is not null and (${b}.alterado_em is null or ${a}.alterado_em > ${b}.alterado_em))`;
/** O começo do preparo mais cedo (até o milissegundo). */
const inicioDeAVence = (a: string, b: string) =>
  `(${a}.iniciado_em is not null and (${b}.iniciado_em is null or ${msDe(`${a}.iniciado_em`)} < ${msDe(`${b}.iniciado_em`)}))`;
/** `colunas` = as colunas da tabela daqui: as extras da rodada 4 entram só se ela as tem. */
export function valorMescladoDoKds(tabela: string, c: string, colunas?: Set<string>): SQL | null {
  if (tabela === 'producao_pedido' && c === 'updated_at') return sql.raw(`greatest(producao_pedido.updated_at, excluded.updated_at)`);
  const grupo = (GRUPOS_DO_KDS[tabela] ?? []).find((g) => g.includes(c) || extrasDoGrupo(g, colunas).includes(c));
  if (!grupo) return null;
  const t = tabela; // `alerta_kds` ou `producao_pedido` — nomes fixos daqui
  const col = `"${c}"`;
  if (tabela === 'alerta_kds')
    return sql.raw(`case when not ${cienteDeAVence('excluded', t)} and ${t}.ciente_em is not null then ${t}.${col} else excluded.${col} end`);
  if (grupo[0] === 'visto_em') {
    const comEvento = extrasDoGrupo(grupo, colunas).length > 0;
    return sql.raw(`case when not ${vistoDeAVence('excluded', t, comEvento)} and ${t}.visto_em is not null then ${t}.${col} else excluded.${col} end`);
  }
  // O começo do preparo: o mais cedo das duas cópias.
  if (grupo[0] === 'iniciado_em') return sql.raw(`case when ${inicioDeAVence(t, 'excluded')} then ${t}.${col} else excluded.${col} end`);
  // A alteração: a hora mais nova (e o tempo de preparo que ela calculou); a etiqueta "ALTERADO" daqui não some pela cópia sem
  // etiqueta (o motivo do cancelamento, que também mora em `obs`, vem na cópia que venceu e fica).
  if (c !== 'obs') return sql.raw(`case when ${alteracaoDeAVence(t, 'excluded')} then ${t}.${col} else excluded.${col} end`);
  return sql.raw(`case when excluded.${col} is null and ${t}.${col} = 'ALTERADO' then ${t}.${col} else excluded.${col} end`);
}
/**
 * As colunas EXTRAS da mescla que a tabela daqui tem e o lote da loja NÃO trouxe (o servidor da loja ainda no pacote de antes da
 * 536): entram no SET do upsert pela mesma regra — a cópia da loja que vence leva o Visto SEM o evento (o de antes da 536, que
 * vale pela hora), em vez de deixar o evento de um Visto antigo daqui ao lado da hora nova.
 */
export function extrasDoKdsAusentes(tabela: string, colunas: Set<string>, cols: string[]): string[] {
  // Só as do Visto: o tempo de preparo que a loja não mandou fica o daqui (não vira vazio).
  return (GRUPOS_DO_KDS[tabela] ?? [])
    .filter((g) => g[0] === 'visto_em' && g.every((c) => cols.includes(c)))
    .flatMap((g) => extrasDoGrupo(g, colunas))
    .filter((c) => !cols.includes(c));
}
/** Grava só as marcas do KDS que vencem, nas linhas que o upsert não regravou (a cópia que perdeu). Sem o que fazer, nada. */
export async function mesclarMarcasDoKds(tx: any, tabela: string, tenantId: string, linhas: any[], colunas?: Set<string>): Promise<void> {
  const tem = (l: any, c: string) => Object.prototype.hasOwnProperty.call(l, c);
  const vivas = linhas.filter((l) => l?.id);
  const grupos = (GRUPOS_DO_KDS[tabela] ?? [])
    .filter((g) => (!colunas || g.every((c) => colunas.has(c))) && vivas.length && vivas.every((l) => g.every((c) => tem(l, c))))
    // As extras do Visto entram mesmo sem vir na linha (o Visto de antes da 536 = sem o evento); as outras, só se vieram.
    .map((g) => [...g, ...extrasDoGrupo(g, colunas).filter((c) => g[0] === 'visto_em' || vivas.every((l) => tem(l, c)))]);
  if (!grupos.length) return;
  const com = vivas.filter((l) => grupos.some((g) => l[g[0]] != null));
  if (!com.length) return;
  const cols = grupos.flat();
  const tipo: Record<string, string> = {
    ciente_em: 'timestamptz', ciente_por_id: 'uuid', ciente_kds_id: 'uuid', visto_em: 'timestamptz', alterado_em: 'timestamptz',
    visto_revisao: 'timestamptz', iniciado_em: 'timestamptz', tempo_preparo_min: 'integer',
  };
  const tuplas = com.map(
    (l) => sql`(${sql.join([sql`${String(l.id)}::uuid`, ...cols.map((c) => sql`${l[c] ?? null}::${sql.raw(tipo[c] ?? 'text')}`)], sql`, `)})`,
  );
  const t = sql.identifier(tabela);
  const vence = (g: string[]) =>
    g[0] === 'ciente_em'
      ? cienteDeAVence('v', 'x')
      : g[0] === 'visto_em'
        ? vistoDeAVence('v', 'x', g.includes('visto_evento'))
        : g[0] === 'iniciado_em'
          ? inicioDeAVence('v', 'x')
          : alteracaoDeAVence('v', 'x');
  const sets = grupos.flatMap((g) =>
    g.map((c) =>
      c === 'obs'
        ? `"obs" = case when ${vence(g)} and x.obs is null and v.obs = 'ALTERADO' then v.obs else x.obs end`
        : `"${c}" = case when ${vence(g)} then v."${c}" else x."${c}" end`,
    ),
  );
  await tx.execute(sql`
    update ${t} as x set ${sql.raw(sets.join(', '))}
      from (values ${sql.join(tuplas, sql`, `)}) as v(id, ${sql.join(cols.map((c) => sql.identifier(c)), sql`, `)})
     where x.id = v.id and x.tenant_id = ${tenantId} and (${sql.raw(grupos.map(vence).join(' or '))})`);
}
/**
 * O CARTÃO QUE A MESCLA DEIXOU SEM NENHUM ITEM VIVO É CANCELADO (auditoria do KDS, rodada 4 — KDS-R4-03): a loja sem internet
 * tirou o 1º item e a nuvem o 2º; cada alteração viu um item vivo e só marcou "Alterado" — depois do sync o cartão seguia em
 * preparo com os dois "removido". Na MESMA transação que gravou os itens (ou os cartões) que subiram, cada cartão afetado passa
 * pela regra da cozinha: em andamento, com itens aqui, nenhum vivo, e as linhas do cartão chegaram (a alteração mais nova do
 * cartão é a do item mudado mais tarde — a alteração marca os dois com a MESMA hora; com o cabeçalho e os itens em envios
 * diferentes, as horas só batem quando os dois chegaram). Grava UMA vez (a repetição não acha mais o cartão em andamento), com
 * a hora da última retirada (a mesma nas duas pontas) e a data de mudança de agora (o cancelamento desce também — V66). Devolve
 * os cartões cancelados (o aviso às telas sai DEPOIS do commit). O MESMO texto no pull (`mescla-do-kds.mjs`).
 */
export async function cancelarCartoesSemItens(tx: any, tenantId: string, ids: string[]): Promise<any[]> {
  const lista = [...new Set(ids.filter((x) => x != null).map(String))];
  if (!lista.length) return [];
  const r: any = await tx.execute(sql`
    update producao_pedido p
       set status = 'cancelado', cancelado_em = coalesce(p.alterado_em, clock_timestamp()),
           updated_at = greatest(p.updated_at, clock_timestamp())
     where p.id in ${lista} and p.tenant_id = ${tenantId}
       and p.status in ('recebido', 'preparo', 'pronto')
       and exists (select 1 from producao_pedido_item i where i.pedido_id = p.id)
       and not exists (select 1 from producao_pedido_item i where i.pedido_id = p.id and i.status <> 'removido')
       and date_trunc('milliseconds', p.alterado_em) is not distinct from
           (select date_trunc('milliseconds', max(i.mudou_em)) from producao_pedido_item i where i.pedido_id = p.id)
    returning p.id, p.tenant_id, p.unidade_id, p.setor_id, p.destino_equipamento_id, p.destino_tipo`);
  return (r.rows ?? r) as any[];
}
// As entradas que ponderam o custo onde nascem (compra, nota avulsa, produção — `ponderarCustoDaEntrada`). A devolução, o estorno
// e o ajuste não ponderam lá; aqui também não.
const ENTRADAS_QUE_PONDERAM = new Set(['compra_item', 'recebimento_item', 'producao']);

/**
 * As entradas NOVAS que subiram da loja ponderam o custo médio daqui (EST-R2-01): cada uma uma vez só (o reenvio do mesmo
 * movimento não entra de novo — só chega aqui o que o `insert` acabou de gravar), na ordem em que aconteceram, pela MESMA conta
 * do lugar onde nasceram (`ponderarCustoDaEntrada`, com o insumo travado).
 *
 * - VÁRIAS entradas do mesmo insumo no mesmo envio (duas linhas de uma compra, duas notas sem internet — conferência da R2,
 *   30/11/2026): o `insert` grava a página inteira antes de ponderar, então cada uma deixa FORA do saldo "antes" os movimentos do
 *   mesmo insumo que vêm DEPOIS dela no envio (`aindaNaoContam`) — a mesma regra do recebimento em lote (EST-R1-08). Sem isso o
 *   saldo "antes" já somava a 2ª entrada e 10 a R$ 10 + 10 a R$ 20 + 10 a R$ 40 dava R$ 22,22 aqui (R$ 23,33 na loja).
 * - Os insumos travados TODOS antes, em ordem de id (V114): a nota lançada aqui trava os mesmos em ordem de id.
 * - O cadastro que nasceu neste envio fica fora quando a empresa tem UMA loja: ele veio com o custo da loja (no cadastro), que já
 *   inclui essas entradas. Com duas lojas o custo é da linha por loja, que nasce aqui SEM custo — a base é o cadastro e as
 *   entradas ponderam normalmente.
 */
export async function ponderarEntradasQueSubiram(
  tx: any,
  tenantId: string,
  movimentos: { id: string; item_id: string; tipo: string; quantidade: unknown; custo_unitario: unknown; ref_tipo: string | null; created_at: unknown }[],
  itensNovos: Set<string> = new Set(),
): Promise<number> {
  const momento = (x: unknown) => (x instanceof Date ? x.getTime() : Date.parse(String(x)));
  const emOrdem = [...movimentos].sort(
    (a, b) => momento(a.created_at) - momento(b.created_at) || String(a.id).localeCompare(String(b.id)),
  );
  const pondera = (m: (typeof movimentos)[number]) =>
    m.tipo === 'entrada' &&
    m.custo_unitario != null &&
    ENTRADAS_QUE_PONDERAM.has(String(m.ref_tipo ?? '')) &&
    Number(m.quantidade) > 0;
  const candidatas = emOrdem.filter(pondera);
  if (!candidatas.length) return 0;
  const novosFora = itensNovos.size && (await contarLojas(tx, tenantId)) <= 1 ? itensNovos : new Set<string>();
  const aPonderar = new Set(candidatas.filter((m) => !novosFora.has(String(m.item_id))));
  if (!aPonderar.size) return 0;
  await travarInsumos(tx, tenantId, [...aPonderar].map((m) => String(m.item_id)));
  // Os ids de cada insumo na ordem do lote, montados UMA vez, e um cursor por insumo que anda em TODO movimento dele (saída e
  // entrada que não pondera também): o `aindaNaoContam` da entrada são os que vêm depois do cursor (DES-R1-36, auditoria de
  // Desempenho R2 — antes, cada entrada varria o resto do lote inteiro, de todos os insumos: 200 movimentos de 40 insumos =
  // 40.400 leituras do insumo dentro da transação).
  const insumoDe = emOrdem.map((x) => String(x.item_id));
  const idsDoInsumo = new Map<string, string[]>();
  emOrdem.forEach((x, i) => {
    const ids = idsDoInsumo.get(insumoDe[i]);
    if (ids) ids.push(String(x.id));
    else idsDoInsumo.set(insumoDe[i], [String(x.id)]);
  });
  const cursor = new Map<string, number>();
  for (let i = 0; i < emOrdem.length; i++) {
    const m = emOrdem[i];
    const k = insumoDe[i];
    const posicao = cursor.get(k) ?? 0;
    cursor.set(k, posicao + 1);
    if (!aPonderar.has(m)) continue;
    const depois = idsDoInsumo.get(k)!.slice(posicao + 1);
    await ponderarCustoDaEntrada(tx, tenantId, String(m.id), k, Number(m.quantidade), Number(m.custo_unitario), depois);
  }
  return aPonderar.size;
}

/**
 * O REENVIO DO CADASTRO NOVO COM AS ENTRADAS (EST-R2-01, reteste da rodada 4). O daemon manda o cadastro nascido na loja e as
 * entradas dele na MESMA requisição, em vários lotes — e a nuvem grava cada lote na sua transação. Se o cadastro gravou e um lote
 * de entradas falhou, o daemon manda a página de novo: o cadastro já existe aqui (não é "novo") e as entradas que faltavam
 * ponderariam DE NOVO sobre o custo da loja, que já as inclui.
 *
 * Exato quando a nuvem ainda NÃO tem movimento nenhum do insumo (nada aqui mexeu no custo dele) e o envio traz entradas dele: o
 * custo da loja, desta fotografia, vale — e o insumo conta como novo neste envio (as entradas dele não ponderam). Só na empresa
 * de UMA loja (com duas o custo é da linha por loja, que nasce aqui sem custo). Devolve os ids retomados.
 */
export async function retomarCustoDaLoja(
  tx: any,
  tenantId: string,
  linhas: any[],
  comEntradaNoEnvio: Set<string>,
  jaNovos: Set<string>,
): Promise<string[]> {
  const candidatos = (linhas ?? []).filter(
    (l) => l?.id && comEntradaNoEnvio.has(String(l.id)) && !jaNovos.has(String(l.id)) && l.custo_medio != null && Number.isFinite(Number(l.custo_medio)),
  );
  if (!candidatos.length || (await contarLojas(tx, tenantId)) > 1) return [];
  const r: any = await tx.execute(sql`
    update item_estoque i set custo_medio = v.c
      from (values ${sql.join(candidatos.map((l) => sql`(${String(l.id)}::uuid, ${String(l.custo_medio)}::numeric)`), sql`, `)}) as v(id, c)
     where i.id = v.id and i.tenant_id = ${tenantId}
       and not exists (select 1 from movimento_estoque m where m.tenant_id = ${tenantId} and m.item_id = i.id)
    returning i.id::text as id`);
  return (r.rows ?? r).map((x: any) => String(x.id));
}

@Injectable()
export class SyncService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    // O aviso às telas do KDS quando a mescla cancela um cartão (KDS-R4-03). Opcional: os testes montam sem ele.
    @Optional() private readonly events?: EventEmitter2,
  ) {}
  private readonly logger = new Logger('Sync');
  private colunasCache = new Map<string, Set<string>>();

  // Verifica a ASSINATURA do push (integridade/autenticidade) + a JANELA de tempo
  // (anti-replay) + a SEQUÊNCIA por dispositivo (anti-omissão). A chave HMAC é
  // derivada do token do dispositivo. Tolerante por padrão (só alerta se faltar) até
  // todos os edges enviarem — `SYNC_REQUIRE_SIG=true` passa a EXIGIR. A sig/ts REJEITAM;
  // o seq só ALERTA (gap/regressão) p/ não quebrar retry/restauração legítimos.
  private async verificarAssinatura(
    ctx: SyncCtxData,
    lotes: unknown,
    assin: { seq?: string; ts?: string; sig?: string },
  ) {
    const exigir = String(process.env.SYNC_REQUIRE_SIG ?? '').toLowerCase() === 'true';
    const dev = ctx.equipamentoId.slice(0, 8);
    const { seq, ts, sig } = assin;
    if (!sig || !seq || !ts) {
      if (exigir) throw new UnauthorizedException('Push sem assinatura.');
      this.logger.warn(`push sem assinatura (dev ${dev}) — tolerado`);
      return;
    }
    // Janela de tempo (anti-replay). Tolerância larga p/ absorver skew de relógio.
    const skew = Math.abs(Date.now() - new Date(ts).getTime());
    if (isNaN(skew) || skew > 15 * 60 * 1000) {
      throw new UnauthorizedException('Push fora da janela de tempo.');
    }
    // Assinatura HMAC (integridade + posse do token).
    const esperado = assinarSync(ctx.token, seq, ts, lotes);
    if (sig.length !== esperado.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(esperado))) {
      throw new UnauthorizedException('Assinatura de push inválida.');
    }
    // O envio rápido assinado (EDGE-R1-78) tem a sequência própria (`rapido-<ms>`): a assinatura e a janela valem para ele
    // como para o ciclo, mas ele não anda nem confere a sequência numérica do daemon (`last_push_seq`/`last_push_ts`) — o
    // texto viraria NaN na gravação, e cada envio rápido pareceria regressão ou reinstalação do ciclo.
    if (ehSeqDoEnvioRapido(seq)) return;
    // Sequência monotônica + anti-rollback de relógio por dispositivo — só ALERTAM.
    const r: any = await this.db.execute(
      sql`select last_push_seq as s, last_push_ts as t from equipamento where id = ${ctx.equipamentoId}`,
    );
    const row0 = (r.rows ?? r)[0] ?? {};
    const last = Number(row0.s) || 0;
    const n = Number(seq);
    // Reinstalação LIMPA zera o contador do edge (seq volta a 1). Sem tratar, o edge fica
    // ETERNAMENTE "regredindo" (1<14110, 2<14110…) e FLODA o log a cada push. Queda GRANDE
    // (>50) = reinstalação → ACEITA o novo baseline (rebaseia last=n) e loga UMA vez; queda
    // pequena = duplicata real → só avisa. A segurança anti-replay real é a janela de 15min
    // do ts (acima) + a assinatura HMAC — o seq é secundário.
    const reinstalou = n < last && last - n > 50;
    if (n > last + 1) this.logger.warn(`GAP de sync (dev ${dev}): seq ${last} → ${n} — lotes omitidos?`);
    else if (reinstalou) this.logger.log(`sequência de push REINICIADA (dev ${dev}): ${last} → ${n} (reinstalação) — rebaseando; para de avisar.`);
    else if (n < last) this.logger.warn(`REGRESSÃO de seq (dev ${dev}): ${n} < ${last} — duplicata?`);
    // Anti-rollback de relógio: o ts do push nunca deveria retroceder.
    const tsAtual = new Date(ts).getTime();
    const tsMax = row0.t ? new Date(row0.t).getTime() : 0;
    if (tsAtual < tsMax) {
      this.logger.warn(`RELÓGIO retrocedeu (dev ${dev}): ${new Date(ts).toISOString()} < ${new Date(tsMax).toISOString()} — possível backdating.`);
    }
    // Avança (n>last) OU REBASEIA no reset (reinstalou → last=n) OU só o ts. No reset, o
    // próximo push (n+1 > n) já é normal → o spam para na 1ª linha.
    if (n > last || reinstalou || tsAtual > tsMax) {
      await this.db.execute(sql`update equipamento set
        last_push_seq = ${reinstalou ? n : Math.max(n, last)},
        last_push_ts = ${new Date(Math.max(tsAtual, tsMax)).toISOString()}
        where id = ${ctx.equipamentoId}`);
    }
  }

  // Colunas reais da tabela (whitelist por introspecção — nada de coluna arbitrária).
  private async colunasDe(tabela: string): Promise<Set<string>> {
    const cache = this.colunasCache.get(tabela);
    if (cache) return cache;
    const r: any = await this.db.execute(sql`
      select column_name from information_schema.columns
      where table_schema = 'public' and table_name = ${tabela}
    `);
    const set = new Set<string>((r.rows ?? r).map((x: any) => x.column_name));
    this.colunasCache.set(tabela, set);
    return set;
  }

  // Marcador de mudança por tabela (mig 264) — uma leitura por pull. `balde` existe para a
  // gravação não serializar numa linha só; aqui pegamos o maior de cada tabela.
  // Devolve as tabelas SEM NOVIDADE: as que têm cursor e cujo marcador é ESTRITAMENTE anterior a ele.
  // EDGE-R1-120 (auditoria do Edge, 07/12/2026): a comparação era de TEXTO — `max(mudou_em)::text` × o texto do cursor. O
  // texto do timestamptz sai no fuso da SESSÃO: com o cursor lido numa conexão em UTC ("…13:00:00+00") e o marcador numa em
  // America/Sao_Paulo ("…10:00:05-03"), a edição confirmada DEPOIS do cursor parecia anterior e a tabela era pulada (zero
  // edições, a posição mantida). Agora o Postgres compara os INSTANTES (timestamptz × timestamptz, com o microssegundo),
  // qualquer que seja o fuso da conexão e o formato do cursor. A falha (banco sem a mig 264, cursor que não é data) devolve
  // vazio: nada é pulado e cada tabela é consultada — o silêncio nunca vira "não precisa sincronizar".
  private async marcadoresDe(tenantId: string, cursores: Record<string, string>): Promise<Set<string>> {
    const pares: Record<string, string> = {};
    for (const [tabela, cur] of Object.entries(cursores ?? {})) {
      const ts = String(cur ?? '').split('|')[0];
      if (ts) pares[tabela] = ts;
    }
    if (!Object.keys(pares).length) return new Set();
    try {
      const r: any = await this.db.execute(sql`
        select m.tabela from sync_marcador m
          join jsonb_each_text(${JSON.stringify(pares)}::jsonb) c on c.key = m.tabela
         where m.tenant_id = ${tenantId}
         group by m.tabela, c.value
        having max(m.mudou_em) < c.value::timestamptz`);
      return new Set((r.rows ?? r).map((x: any) => x.tabela as string));
    } catch {
      return new Set();
    }
  }

  // Deltas de controle (desce/ambos) desde o cursor, escopados ao tenant.
  // Identificadores (tabela/cursor) vêm da whitelist TABELAS_PULL — nunca do usuário.
  // `cursores` (opcional): mapa tabela→"<ts>|<id>" p/ o pull KEYSET por tabela (edge
  // novo). Ausente = caminho legado (cursor único), edge antigo inalterado.
  async pull(
    tenantId: string,
    desde?: string,
    cursores?: Record<string, string>,
    unidadeId?: string | null,
    equipamentoId?: string | null,
  ) {
    const saida: any = await this.deltas(
      tenantId, TABELAS_PULL, desde, cursores, await this.lojaDoEdge(tenantId, unidadeId),
    );
    // JANELA DE RETENÇÃO (mig 265): registro de exclusão vive 30 dias. Servidor local parado
    // mais que isso perdeu exclusões e não tem como saber — o sync seguiria com linha fantasma
    // para sempre. O mercado trata isso como reinicialização explícita: o Sync Gateway avisa
    // que o cliente offline além do expurgo perde a exclusão, o SQL Data Sync marca o grupo
    // como desatualizado e manda reprovisionar, e o AppSync cai na consulta base. Aqui pedimos
    // a restauração por arquivo, que é o nosso "recomeçar limpo" (e não perde o que é local:
    // o push sobe antes).
    if (await this.precisaReinicializar(desde, cursores, equipamentoId)) saida.reinicializar = true;
    // Por ÚLTIMO: a resposta sai daqui direto para a loja.
    saida.tabelas.pedido_externo = await this.pedidosParaALoja(tenantId, saida.tabelas.pedido_externo, unidadeId);
    return saida;
  }

  /**
   * OS PEDIDOS QUE VÃO À LOJA AGORA ficam marcados como "no servidor da loja" (ERR-1921, `delivery/pedido-na-loja.ts`): daqui em
   * diante quem aceita é ele, com o sinal de pé ou caído. O que mudou entre a leitura e a marca (a nuvem acabou de aceitar, o
   * cliente cancelou) é RELIDO: com a linha velha, "novo", a loja aceitaria o que a nuvem já aceitou. O que ainda mudar na 3ª
   * leitura não vai nesta resposta — a conferência rápida o pede pelo id em segundos. Devolve as linhas como vão para a loja;
   * `comVersao` = com o `__v` da conferência rápida.
   */
  private async pedidosParaALoja(tenantId: string, linhas: any[] | undefined, unidadeId?: string | null, comVersao = false): Promise<any[]> {
    let vao: any[] = linhas ?? [];
    for (let leitura = 1; ; leitura++) {
      const mudaram = new Set(await registrarNaLoja(this.db, tenantId, vao, { unidadeDoServidor: unidadeId }));
      if (!mudaram.size) return vao;
      if (leitura === 3) return vao.filter((p) => !mudaram.has(String(p.id)));
      const r: any = await this.db.execute(sql`
        select *${comVersao ? sql`, updated_at::text as __v` : sql``} from pedido_externo
         where tenant_id = ${tenantId} and id in (${sql.join([...mudaram].map((id) => sql`${id}::uuid`), sql`, `)})`);
      const agora = new Map<string, any>(semSegredos('pedido_externo', r.rows ?? r).map((p: any) => [String(p.id), p]));
      vao = vao.flatMap((p) => (!mudaram.has(String(p.id)) ? [p] : agora.has(String(p.id)) ? [agora.get(String(p.id))] : []));
    }
  }

  // Cursor velho não é servidor parado: tabela de cadastro que ninguém mexe há 30 dias fica com
  // o cursor na última mudança dela, e o servidor que sincroniza todo minuto recebia
  // "reinicializar" a cada pull — restauração em laço, batida atrasada e a nuvem assumindo os
  // pedidos da loja (ERR-233). O cursor só levanta a suspeita; quem decide é o status do
  // servidor (`edge_status`): parado ou falhando há mais que a janela. Sem status (servidor
  // que nunca bateu, ou banco sem a tabela), vale a regra antiga.
  // EDGE-R3-09 (auditoria do Edge R3, PDF 6062b7b7, 09/12/2026 — V37, V153): o `catch { return true; }` tratava QUALQUER falha
  // da leitura do status como "sem status". Com a batida e o fim de ciclo de agora e um cadastro parado há 60 dias, um
  // cancelamento da consulta (57014) devolvia `reinicializar` e a loja em dia rebobinava tudo: `pull_cursor` em 1970, o mapa de
  // cursores vazio e a restauração por arquivo pedida. Agora só a AUSÊNCIA comprovada vale a regra antiga — nenhuma linha, ou a
  // tabela que não existe (42P01). A falha de passagem repete a leitura uma vez e, se falhar de novo, o pull responde 503 com o
  // motivo: o servidor da loja não aplica nada, os cursores ficam como estão e ele tenta de novo no próximo ciclo. "Não li" nunca
  // vira "recomece".
  private async precisaReinicializar(
    desde?: string,
    cursores?: Record<string, string>,
    equipamentoId?: string | null,
  ): Promise<boolean> {
    if (!atrasadoDemais(desde, cursores)) return false;
    if (!equipamentoId) return true;
    let status: any;
    let lido = false;
    let falha: any = null;
    for (let tentativa = 1; tentativa <= 2 && !lido; tentativa++) {
      try {
        const r: any = await this.db.execute(sql`
          select recebido_em, saude->>'fimDeCicloEm' as fim_de_ciclo_em,
                 saude->>'syncFalhandoDesde' as sync_falhando_desde
            from edge_status where equipamento_id = ${equipamentoId}`);
        status = (r.rows ?? r)[0];
        lido = true;
      } catch (e: any) {
        if ((e?.code ?? e?.cause?.code) === '42P01') return true; // banco sem a tabela: a regra antiga
        falha = e;
        if (tentativa < 2) await new Promise((r) => setTimeout(r, 200));
      }
    }
    if (!lido) {
      this.logger.warn(
        `status do servidor da loja ${equipamentoId.slice(0, 8)} não lido (duas tentativas) — o recebimento responde 503 e nada ` +
          `recomeça: ${falha?.code ?? ''} ${falha?.message ?? falha}`,
      );
      throw new HttpException(
        'Não consegui ler o status do servidor da loja agora; o recebimento fica para o próximo ciclo, com os cursores como estão.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    if (!status) return true;
    return ausenteDemais(
      {
        recebidoEm: status.recebido_em,
        fimDeCicloEm: status.fim_de_ciclo_em,
        syncFalhandoDesde: status.sync_falhando_desde,
      },
      desde,
    );
  }

  // A loja pela qual filtrar o pull: a do servidor local, e SÓ quando a empresa tem mais de
  // uma (decisão do dono). Uma loja só, ou edge sem loja definida → null = desce tudo.
  private async lojaDoEdge(tenantId: string, unidadeId?: string | null): Promise<string | null> {
    if (!unidadeId) return null;
    const r: any = await this.db.execute(
      sql`select count(*)::int as n from unidade where tenant_id = ${tenantId} and deleted_at is null`,
    );
    return Number((r.rows ?? r)[0]?.n ?? 0) > 1 ? unidadeId : null;
  }

  // ===== CONFERÊNCIA RÁPIDA DOS PEDIDOS (ERR-280) =====
  // O servidor da loja pergunta a cada ~30 s quais pedidos desta loja ele precisa ter, e pede PELO ID o que falta lá ou
  // está mais velho. Não depende do cursor do pull: o cursor anda pela data, e um pedido gravado com data anterior a ele
  // (o eco do envio de um servidor com o relógio adiantado, uma gravação que termina tarde aqui) nunca desceria por ele.
  // Dois grupos: o que ainda espera a loja (novo, sem venda, das últimas 24 h) e tudo o que mudou nos últimos 5 min (o
  // cancelamento do canal, o pagamento aprovado). Mesmo escopo do pull: empresa do token, loja do servidor (empresa com
  // mais de uma), janela de espelho. A versão é a própria `updated_at` da linha, do mesmo jeito que o pull e o pedido pelo
  // id a entregam: é com ela que a cópia da loja foi gravada, e outra forma de escrever a mesma data (milissegundo, outro
  // fuso) daria "mais velho" para sempre — o servidor pediria o mesmo pedido a cada conferência.
  // EDGE-R1-81 (auditoria do Edge, 07/12/2026 — V84, V39): a lista parava nos 500 primeiros da ordem, e com 501 esperando a
  // loja o mais antigo nunca aparecia — a loja via zero faltando, nunca o pedia pelo id, e ele podia passar das 24 h antes dos
  // outros. Agora a lista é PAGINADA pela mesma ordem com o id no desempate (prioridade, data, id): a página que tem mais
  // traz `proximo` (a posição da última linha) e a loja pede a seguinte com `apos` — guardando a posição entre as conferências
  // para chegar aos antigos mesmo com pedidos novos entrando no começo. Lê-se uma linha além do teto: a página cheia é "talvez
  // mais", nunca "fim". A posição leva a data inteira (microssegundo, UTC), não a da lista (`v`, que é a da cópia da loja).
  async pedidosPendentes(tenantId: string, unidadeId?: string | null, apos?: string | null) {
    let depois: { prio: number; v: string; id: string } | null = null;
    if (apos != null && apos !== '') {
      const m = /^([01])\|(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})\.(\d{6})Z\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(
        String(apos),
      );
      // A data tem de existir no calendário (o "30 de fevereiro" não vira 2 de março em silêncio, nem 500 no banco).
      const dia = m ? new Date(`${m[2]}Z`) : null;
      if (!m || !dia || Number.isNaN(dia.getTime()) || dia.toISOString().slice(0, 19) !== m[2]) {
        throw new BadRequestException('Posição da lista de pedidos inválida.');
      }
      depois = { prio: Number(m[1]), v: `${m[2]}.${m[3]}Z`, id: m[4].toLowerCase() };
    }
    const colunas = await this.colunasDe('pedido_externo');
    const porLoja = filtroLoja('pedido_externo', colunas, await this.lojaDoEdge(tenantId, unidadeId));
    const dias = await this.mirrorDias(tenantId);
    // EDGE-R1-91 (V66): com cada pedido vão os ids dos PAGAMENTOS dele (`pg`) — o pagamento gravado aqui com data anterior ao
    // cursor que a loja já passou (a transação que fica visível depois de outra mais nova) não descia pelo pull, e com o pedido
    // na mesma versão a conferência não o via. O pagamento não muda depois de gravado (a divisão refeita apaga e cria outros):
    // o conjunto de ids basta. Agregados uma vez para a página (a página antes, `materialized`), nunca por linha.
    const r: any = await this.db.execute(sql`
      with pagina as materialized (
        select x.id, x.updated_at, x.prio
          from (select id, updated_at, case when status = 'novo' and comanda_id is null then 1 else 0 end as prio
                  from pedido_externo
                 where tenant_id = ${tenantId}${porLoja}
                   and updated_at >= now() - (${dias} * interval '1 day')
                   and ((status = 'novo' and comanda_id is null and deleted_at is null and criado_em > now() - interval '24 hours')
                        or updated_at > now() - interval '5 minutes')) as x
         ${depois ? sql`where (x.prio, x.updated_at, x.id) < (${depois.prio}::int, ${depois.v}::timestamptz, ${depois.id}::uuid)` : sql``}
         order by x.prio desc, x.updated_at desc, x.id desc
         limit ${LIMITE_PEDIDOS_PENDENTES + 1}
      ), pagamentos as (
        select pp.pedido_externo_id as pedido, array_agg(pp.id::text order by pp.id) as ids
          from pedido_externo_pagamento pp
         where pp.tenant_id = ${tenantId} and pp.pedido_externo_id in (select id from pagina)
         group by pp.pedido_externo_id
      )
      select pagina.id, pagina.updated_at, pagina.prio, pagamentos.ids as pg,
             to_char(pagina.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as pos_v
        from pagina left join pagamentos on pagamentos.pedido = pagina.id
       order by pagina.prio desc, pagina.updated_at desc, pagina.id desc`);
    const linhas: any[] = r.rows ?? r;
    const pagina = linhas.slice(0, LIMITE_PEDIDOS_PENDENTES);
    const ultima = linhas.length > LIMITE_PEDIDOS_PENDENTES ? pagina[pagina.length - 1] : null;
    return {
      pedidos: pagina.map((x: any) => ({
        id: String(x.id),
        v: x.updated_at,
        ...(Array.isArray(x.pg) && x.pg.length ? { pg: x.pg.map(String) } : {}),
      })),
      proximo: ultima ? `${Number(ultima.prio)}|${ultima.pos_v}|${String(ultima.id)}` : null,
    };
  }

  // As linhas que o servidor da loja pediu na conferência rápida: os pedidos (mesmo escopo da lista — id de outra empresa
  // ou de outra loja não volta), os pagamentos deles e os clientes a que eles apontam (a chave estrangeira do pedido).
  // `__v` = a versão completa, só para o servidor saber se o cursor do pull já tinha passado do pedido (telemetria).
  async pedidosPorId(tenantId: string, ids: string[], unidadeId?: string | null) {
    const validos = [...new Set((Array.isArray(ids) ? ids : []).map(String).filter((x) => UUID.test(x)))].slice(
      0,
      LIMITE_PEDIDOS_POR_ID,
    );
    const vazio = { tabelas: { cliente: [], pedido_externo: [], pedido_externo_pagamento: [] } };
    if (!validos.length) return vazio;
    const colunas = await this.colunasDe('pedido_externo');
    const porLoja = filtroLoja('pedido_externo', colunas, await this.lojaDoEdge(tenantId, unidadeId));
    const linhas = (r: any): any[] => r.rows ?? r;
    const lidos = linhas(
      await this.db.execute(sql`
        select *, updated_at::text as __v from pedido_externo
         where tenant_id = ${tenantId}${porLoja}
           and id in (${sql.join(validos.map((id) => sql`${id}::uuid`), sql`, `)})`),
    );
    // Antes de ler os pagamentos e os clientes: eles acompanham o pedido como ele vai (ERR-1921).
    const pedidos = await this.pedidosParaALoja(tenantId, lidos, unidadeId, true);
    if (!pedidos.length) return vazio;
    const idsPedidos = pedidos.map((p) => sql`${String(p.id)}::uuid`);
    const idsClientes = [...new Set(pedidos.map((p) => p.cliente_id).filter(Boolean).map(String))];
    const pagamentos = linhas(
      await this.db.execute(sql`
        select * from pedido_externo_pagamento
         where tenant_id = ${tenantId} and pedido_externo_id in (${sql.join(idsPedidos, sql`, `)})`),
    );
    const clientes = idsClientes.length
      ? linhas(
          await this.db.execute(sql`
            select * from cliente
             where tenant_id = ${tenantId} and id in (${sql.join(idsClientes.map((id) => sql`${id}::uuid`), sql`, `)})`),
        )
      : [];
    return {
      tabelas: {
        cliente: semSegredos('cliente', clientes),
        pedido_externo: semSegredos('pedido_externo', pedidos),
        pedido_externo_pagamento: semSegredos('pedido_externo_pagamento', pagamentos),
      },
    };
  }

  // CONFERÊNCIA FINAL DA DESCARGA (EDGE-R3-01, auditoria do edge, rodada 3): antes de o instalador apagar o banco da loja, o
  // servidor manda os ids de cada tabela que sobe, página por página, com a versão (a coluna do cursor do envio, como ele a
  // mandou no envio) — e a nuvem devolve os que ela NÃO tem ou tem MAIS VELHOS. O cursor do envio anda pela data: a linha
  // gravada com data anterior a ele (uma transação longa que confirmou depois de outra mais nova já ter subido, o relógio que
  // voltou, o id menor nas tabelas sem a coluna) nunca subia — e a descarga liberava apagar o banco com ela.
  // A linha que a nuvem APAGOU (exclusão registrada) não falta: o envio dela seria descartado ("a exclusão vence"). Só a
  // empresa do token; tabela fora do envio é recusada; a coluna da versão só entra se existe aqui e é uma das do cursor.
  async conferirEnvio(
    tenantId: string,
    dto: {
      tabela: string;
      coluna?: string | null;
      ids: string[];
      versoes?: (string | null)[] | null;
      alvoTabelas?: string[] | null;
      alvoIds?: string[] | null;
    },
  ): Promise<{ faltam: string[]; cortadasNoMilissegundo?: string[]; porAlvo?: true }> {
    const tabela = String(dto?.tabela ?? '');
    if (!/^[a-z_][a-z0-9_]*$/.test(tabela) || !modoPush(tabela)) {
      throw new BadRequestException(`Tabela não permitida na conferência: ${tabela}`);
    }
    const colunas = await this.colunasDe(tabela);
    if (!colunas.has('id') || !colunas.has('tenant_id')) {
      throw new BadRequestException(`Tabela sem id ou empresa: ${tabela}`);
    }
    const ids = (Array.isArray(dto.ids) ? dto.ids : []).map(String);
    if (ids.some((x) => !UUID.test(x))) throw new BadRequestException('Id inválido na conferência.');
    if (tabela === 'sync_exclusao' && Array.isArray(dto.alvoTabelas) && Array.isArray(dto.alvoIds)) {
      return this.conferirExclusoesPeloAlvo(tenantId, ids, dto.versoes ?? [], dto.alvoTabelas, dto.alvoIds);
    }
    if (!ids.length) return { faltam: [] };
    const coluna =
      dto.coluna && COLUNAS_DE_VERSAO.has(String(dto.coluna)) && colunas.has(String(dto.coluna)) ? String(dto.coluna) : null;
    // EDGE-R1-80: a versão chega como a loja a manda no envio — o texto com o microssegundo — e o `::timestamptz` abaixo a guarda
    // inteira. Na coluna que o envio usa no DESEMPATE (`colunaDoDesempate`), "mais velha" compara o valor inteiro: o mesmo que
    // decide o push (.123100 aqui < .123900 lá = falta). Na tabela que o envio não atualiza (só acrescenta) e na coluna que não é
    // a do desempate, como antes, no milissegundo: o reenvio não muda a cópia daqui, e as linhas que subiram com a versão
    // cortada no milissegundo (o servidor da loja de antes) faltariam para sempre.
    const integral = coluna !== null && coluna === colunaDoDesempate(tabela, colunas);
    const versoes = Array.isArray(dto.versoes) ? dto.versoes : [];
    // Versão ilegível (ou ausente) = confere só se a linha existe.
    const versaoDe = (i: number): string | null => {
      const v = versoes[i];
      return typeof v === 'string' && v && Number.isFinite(Date.parse(v)) ? v : null;
    };
    const t = sql.identifier(tabela);
    const valores = sql.join(
      ids.map((id, i) => sql`(${id}::uuid, ${coluna ? versaoDe(i) : null}::timestamptz)`),
      sql`, `,
    );
    const maisVelha = !coluna
      ? sql``
      : integral
        ? sql` or (x.v is not null and t.${sql.identifier(coluna)} < x.v)`
        : sql` or (x.v is not null and date_trunc('milliseconds', t.${sql.identifier(coluna)}) < date_trunc('milliseconds', x.v))`;
    // A CÓPIA DAQUI CORTADA NO MILISSEGUNDO (achado do vigia de 10/12/2026): o servidor da loja de antes da 1.30.19 mandava a
    // versão como o `Date` do JS (.746Z) e a nuvem guardou .746000; a loja tem .746474. Na troca para a 1.30.19, a descarga
    // (o daemon NOVO contra o banco antigo) conferiu pelo valor inteiro e TODA linha mudada desde a última reinstalação "faltou"
    // — 243 comandas, 244 lançamentos de caixa —, quando a nuvem tinha a linha e só o microssegundo as separava. Continuam em
    // `faltam` (o reenvio alinha a versão; o servidor antigo, que não lê este campo, segue igual); a lista à parte deixa a loja
    // separar esse efeito da troca de versão da linha que de fato não tinha chegado. A marca é exata: a cópia daqui sem nada
    // abaixo do milissegundo E igual à da loja cortada nele. A edição de verdade no mesmo milissegundo (.123100 aqui, .123900
    // lá) não entra: a cópia daqui não está cortada.
    const cortada =
      coluna && integral
        ? sql`(t.id is not null and t.${sql.identifier(coluna)} = date_trunc('milliseconds', t.${sql.identifier(coluna)})
               and t.${sql.identifier(coluna)} = date_trunc('milliseconds', x.v))`
        : sql`false`;
    // PS-4 (parte 2 do ponto oficial): a marcação de ponto RECUSADA no envio (a loja bate o ponto na Secullum) foi entregue e
    // decidida — está em `ponto_marcacao_recusada`, não em `ponto_marcacao`: não falta (o reenvio seria recusado de novo).
    const recusadaNoEnvio =
      tabela === 'ponto_marcacao' && (await this.colunasDe('ponto_marcacao_recusada')).has('id')
        ? sql` and not exists (select 1 from ponto_marcacao_recusada pr where pr.tenant_id = ${tenantId} and pr.id = x.id)`
        : sql``;
    const r: any = await this.db.execute(sql`
      select x.id::text as id, ${cortada} as cortada
        from (values ${valores}) as x(id, v)
        left join ${t} t on t.id = x.id and t.tenant_id = ${tenantId}
       where (t.id is null
              and not exists (select 1 from sync_exclusao e
                               where e.tenant_id = ${tenantId} and e.tabela = ${tabela} and e.registro_id = x.id)${recusadaNoEnvio})${maisVelha}`);
    const linhasDaConferencia: any[] = r.rows ?? r;
    const faltam = linhasDaConferencia.map((x: any) => String(x.id));
    const cortadas = linhasDaConferencia.filter((x: any) => x.cortada === true).map((x: any) => String(x.id));
    // Só com alguma: a resposta de sempre fica igual (`{ faltam }`) para quem não tem nenhuma.
    return cortadas.length ? { faltam, cortadasNoMilissegundo: cortadas } : { faltam };
  }

  // EDGE-R3-01 (auditoria do edge, rodada 4, 30/11/2026): as EXCLUSÕES da loja que o cursor do envio pulou. A rodada 3 conferia
  // só as de até 25 dias (a nuvem guarda as exclusões 30 dias — mig 265 — e a mais velha "faltaria" para sempre): duas exclusões
  // de 04/11 a 67 ms uma da outra, a mais nova subiu primeiro e a mais velha confirmou depois do cursor — na descarga de 30/11
  // (26 dias) ninguém perguntou por ela, a descarga saiu 0 e a linha continuou na nuvem. Agora todas são conferidas, e PELA LINHA
  // ALVO (a tabela e o id que cada uma apagou):
  //  • a exclusão que está aqui (pelo id) não falta — reenviar seria aplicá-la duas vezes;
  //  • a que não está aqui (nunca chegou, ou chegou e já saiu pela retenção): falta só se a linha alvo AINDA EXISTE aqui — a
  //    linha que já não existe dispensa o reenvio (o efeito está feito);
  //  • a linha alvo CRIADA DEPOIS da exclusão é uma recriação posterior (a ordem dos eventos): a exclusão velha não a apaga;
  //  • alvo em tabela que a loja não pode apagar (`TABELAS_EXCLUIVEIS_PELA_LOJA`): o envio seria recusado — não falta.
  // Só a empresa do token. `porAlvo` avisa o servidor da loja de que a conferência foi feita assim (a nuvem antiga não manda).
  private async conferirExclusoesPeloAlvo(
    tenantId: string,
    ids: string[],
    versoes: (string | null)[],
    alvoTabelas: string[],
    alvoIds: string[],
  ): Promise<{ faltam: string[]; porAlvo: true }> {
    if (alvoTabelas.length !== ids.length || alvoIds.length !== ids.length) {
      throw new BadRequestException('A conferência das exclusões precisa da linha alvo de cada uma.');
    }
    if (alvoIds.some((x) => !UUID.test(String(x)))) throw new BadRequestException('Id inválido na conferência.');
    if (!ids.length) return { faltam: [], porAlvo: true };
    const rows = (r: any): any[] => r.rows ?? r;
    // 1. As que não estão aqui.
    const aqui = new Set(
      rows(
        await this.db.execute(sql`
          select e.id::text as id from sync_exclusao e
           where e.tenant_id = ${tenantId} and e.id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`),
      ).map((x) => String(x.id)),
    );
    const quando = (i: number): string | null => {
      const v = versoes[i];
      return typeof v === 'string' && v && Number.isFinite(Date.parse(v)) ? v : null;
    };
    const porTabela = new Map<string, { ev: string; alvo: string; em: string | null }[]>();
    ids.forEach((ev, i) => {
      if (aqui.has(ev)) return;
      const alvo = String(alvoTabelas[i] ?? '');
      if (!/^[a-z_][a-z0-9_]*$/.test(alvo) || !TABELAS_EXCLUIVEIS_PELA_LOJA.has(alvo)) return;
      const lista = porTabela.get(alvo) ?? [];
      lista.push({ ev, alvo: String(alvoIds[i]), em: quando(i) });
      porTabela.set(alvo, lista);
    });
    // 2. Das que não estão aqui, as de linha alvo que ainda existe (e não foi criada depois da exclusão).
    const faltam: string[] = [];
    for (const [alvo, lista] of porTabela) {
      const cols = await this.colunasDe(alvo);
      if (!cols.has('id') || !cols.has('tenant_id')) continue;
      const t = sql.identifier(alvo);
      const valores = sql.join(lista.map((x) => sql`(${x.ev}::uuid, ${x.alvo}::uuid, ${x.em}::timestamptz)`), sql`, `);
      const recriada = cols.has('created_at') ? sql` and not (x.em is not null and t.created_at > x.em)` : sql``;
      faltam.push(
        ...rows(
          await this.db.execute(sql`
            select x.ev::text as id
              from (values ${valores}) as x(ev, alvo, em)
              join ${t} t on t.id = x.alvo and t.tenant_id = ${tenantId}
             where true${recriada}`),
        ).map((x) => String(x.id)),
      );
    }
    return { faltam, porAlvo: true };
  }

  // RESTAURAÇÃO (nuvem → edge, sob demanda): deltas das tabelas TRANSACIONAIS.
  // Mesma mecânica do pull, outra whitelist (TABELAS_RESTORE). O edge faz UPSERT
  // por id (aditivo). Autenticado pelo mesmo sync token (tenant forçado).
  async restore(tenantId: string, desde?: string, unidadeId?: string | null) {
    const saida = await this.deltas(tenantId, TABELAS_RESTORE, desde, undefined, await this.lojaDoEdge(tenantId, unidadeId));
    saida.tabelas.pedido_externo = await this.pedidosParaALoja(tenantId, saida.tabelas.pedido_externo, unidadeId); // ERR-1921
    return saida;
  }

  // ===== SNAPSHOT (Trilha A) — restore por ARQUIVO, robusto =====
  // Exporta as TRANSACIONAIS da loja como UM stream NDJSON gzip, escopado pelo tenant do
  // TOKEN (nunca cross-tenant). O edge baixa e carrega de uma vez, com FK desligada, no
  // lugar do restore linha-a-linha (que sofria 502-por-lote, ordem de FK e cursor
  // adiantado). Keyset por `id` NATIVO (uuid, usa o índice da PK; sem tie/skip); respeita
  // a janela mirror_dias do transacional pesado. Cada tabela vem precedida de {"__t":nome};
  // o fim é {"__fim":true,...} — o edge só aplica se recebeu o __fim (senão descarta).
  async snapshot(tenantId: string, res: Response, unidadeId?: string | null) {
    // gzip como CORPO OPACO (octet-stream), NÃO Content-Encoding: assim nem o cliente nem
    // a Cloudflare descomprimem/recomprimem sozinhos — o edge gunzipa explícito (determinístico).
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    const gz = createGzip();
    // A FOLGA ENTRE O BANCO E A REDE (EDGE-R1-84, V167): o arquivo agora é lido numa transação só (abaixo). Sem folga, a transação
    // esperaria a loja baixar cada pedaço — a rede da loja, até o prazo dela — com a conexão reservada e as tabelas presas para
    // mudança de estrutura. Com até `folgaDoArquivoBytes()` na memória, a transação termina quando a leitura do banco termina e o
    // resto segue para a loja depois do commit; só o arquivo maior que a folga espera a rede (e a loja que desiste a solta).
    // A folga é só a do lado de LEITURA: com o mesmo valor também na escrita, a memória chegava ao DOBRO da folga.
    const folga = new PassThrough({ readableHighWaterMark: folgaDoArquivoBytes(), writableHighWaterMark: 16 * 1024 });
    gz.pipe(folga).pipe(res);
    // A LOJA QUE DESISTE NO MEIO: a escrita que espera a folga esvaziar nunca terminaria (a conexão fechou) e a transação ficaria
    // aberta para sempre, com a conexão do banco. Ao fechar, a escrita pendente e as seguintes falham e a transação volta.
    let fechou = false;
    const pendentes = new Set<(e: Error) => void>();
    const fechada = () => new Error('o servidor da loja fechou a conexão antes do fim do arquivo');
    const aoFechar = () => {
      if (fechou) return;
      fechou = true;
      for (const rejeitar of pendentes) rejeitar(fechada());
      pendentes.clear();
      gz.destroy();
      folga.destroy();
    };
    res.once('close', aoFechar);
    // A loja que desistiu ANTES de o arquivo começar (enquanto a rota conferia o token): o 'close' já passou e não volta.
    if (res.destroyed) aoFechar();
    const escrever = (obj: unknown) =>
      new Promise<void>((resolve, reject) => {
        if (fechou) return reject(fechada());
        pendentes.add(reject);
        gz.write(JSON.stringify(obj) + '\n', (err) => {
          pendentes.delete(reject);
          if (err) reject(err);
          else resolve();
        });
      });
    const UUID_MIN = '00000000-0000-0000-0000-000000000000';
    try {
      const dias = await this.mirrorDias(tenantId);
      // Mesmo escopo por loja do pull: o arquivo do restore não leva o movimento da outra loja.
      const loja = await this.lojaDoEdge(tenantId, unidadeId);
      // As colunas ANTES da transação (V136: dentro dela só o `tx` — a leitura das colunas é pelo pool e tem cache).
      const tabelas: { t: TabelaSync; colunas: Set<string> }[] = [];
      for (const t of TABELAS_RESTORE) {
        const colunas = await this.colunasDe(t.tabela);
        // Segurança/robustez: precisa de `id` (keyset) e `tenant_id` (escopo). Sem um
        // deles, pula a tabela — jamais exporta sem filtro de loja.
        if (colunas.has('id') && colunas.has('tenant_id')) tabelas.push({ t, colunas });
      }
      // UM RETRATO SÓ (EDGE-R1-84, auditoria do Edge, 07/12/2026). Cada página de 1.000 era uma consulta solta: entre a 1ª e a 2ª
      // página de clientes, o cliente 1 mudou às 10:01 e o 1.001 às 10:02 — o arquivo saiu com o 1 ANTIGO e o 1.001 NOVO, o servidor
      // da loja pôs o cursor de recebimento na maior linha do arquivo (10:02) e a mudança das 10:01 nunca mais descia. Agora todas
      // as páginas e tabelas são lidas na MESMA transação REPEATABLE READ só de leitura (o mesmo instante, o mesmo `now()` da
      // janela): o cursor que sai do arquivo nunca passa de uma mudança que ficou fora dele.
      let total = 0;
      // Os pedidos "novos" que vão no arquivo também estão na loja (ERR-1921): quem os aceita é ela, quando terminar a carga. São
      // marcados ANTES do retrato — o arquivo leva minutos, e a nuvem aceitaria no meio o que ele já leva como "novo" — e de novo
      // depois dele, para o que chegou entre uma coisa e outra.
      const esperando: any = await this.db.execute(sql`
        select * from pedido_externo where tenant_id = ${tenantId} and status = 'novo' and comanda_id is null and deleted_at is null`);
      await registrarNaLoja(this.db, tenantId, esperando.rows ?? esperando, { unidadeDoServidor: unidadeId });
      const novosNoArquivo: any[] = [];
      await this.db.transaction(async (tx) => {
        for (const { t, colunas } of tabelas) {
          // A janela e a exceção do registro aberto (com os dependentes) — a mesma regra dos deltas (EDGE-R1-83).
          const janela = janelaDoEspelho(t.tabela, colunas, t.cursor, tenantId, dias);
          const porLoja = filtroLoja(t.tabela, colunas, loja);
          await escrever({ __t: t.tabela });
          let ultimoId = UUID_MIN;
          for (;;) {
            const r: any = await tx.execute(sql`
              select * from ${sql.identifier(t.tabela)}
              where tenant_id = ${tenantId}${janela}${porLoja} and id > ${ultimoId}::uuid
              order by id asc limit 1000`);
            const rows = (r.rows ?? r) as any[];
            if (!rows.length) break;
            for (const row of rows) {
              if (t.tabela === 'pedido_externo' && row.status === 'novo' && !row.comanda_id) novosNoArquivo.push(row);
              await escrever(row);
              total++;
            }
            ultimoId = String(rows[rows.length - 1].id);
            if (rows.length < 1000) break;
          }
        }
      }, RETRATO_DO_ARQUIVO);
      await registrarNaLoja(this.db, tenantId, novosNoArquivo, { unidadeDoServidor: unidadeId });
      await escrever({ __fim: true, linhas: total });
      this.logger.log(`snapshot: loja ${tenantId} → ${total} linha(s)`);
    } catch (e: any) {
      // Já pipamos o gzip → não dá pra trocar por 500. Encerramos SEM __fim; o edge
      // detecta a ausência do marcador final e DESCARTA (não aplica um snapshot parcial).
      this.logger.error(`snapshot loja ${tenantId} FALHOU: ${e?.message ?? e}`);
    } finally {
      if (!gz.destroyed) gz.end();
    }
  }

  // Janela de espelho (mirror_dias) da empresa — quantos dias de transacional pesado
  // o EDGE puxa. Defensivo: se a coluna ainda não foi migrada na nuvem, cai em 60.
  // EDGE-R2-21 (auditoria do Edge R2, 09/12/2026 — V37, V153): o `catch` engolia QUALQUER falha e devolvia 60. Com a janela de 90
  // e um erro de passagem na leitura, o arquivo da restauração saía sem a comanda de 75 dias e com o `__fim` (a loja aplicava como
  // completo); com a de 30, saía com o que está fora dela — e o mesmo nos deltas. Agora só a coluna que AINDA NÃO EXISTE (42703)
  // vale o padrão; a falha de passagem repete a leitura uma vez e, se falhar de novo, LANÇA: o arquivo termina sem o `__fim` (a
  // loja descarta) e os deltas e a conferência respondem 503 (a loja tenta de novo). "Não li" nunca vira "60".
  private async mirrorDias(tenantId: string): Promise<number> {
    let falha: any = null;
    for (let tentativa = 1; tentativa <= 2; tentativa++) {
      try {
        const r: any = await this.db.execute(
          sql`select mirror_dias from empresa where id = ${tenantId}`,
        );
        const v = Number((r.rows ?? r)[0]?.mirror_dias);
        return Number.isFinite(v) && v > 0 ? v : 60;
      } catch (e: any) {
        if ((e?.code ?? e?.cause?.code) === '42703') return 60;
        falha = e;
        if (tentativa < 2) await new Promise((r) => setTimeout(r, 200));
      }
    }
    this.logger.warn(`janela do espelho da empresa ${tenantId} não lida (duas tentativas): ${falha?.message ?? falha}`);
    throw new HttpException(
      'Não consegui ler a janela do espelho da empresa agora; tente de novo.',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  // Núcleo do delta por cursor, reutilizado por pull e restore.
  // `cursores` presente → pull KEYSET por tabela (edge novo): cada tabela avança pelo
  // par composto (coluna_cursor, id), eliminando o pulo do cursor compartilhado e os
  // empates no limite da página. Ausente → caminho LEGADO (cursor único + teto +
  // completar empates), preservado 100% para o edge antigo que não manda `cursores`.
  private async deltas(
    tenantId: string,
    lista: TabelaSync[],
    desde?: string,
    cursores?: Record<string, string>,
    // Loja do servidor local (já resolvida por lojaDoEdge): filtra o transacional.
    loja: string | null = null,
  ) {
    const EPOCA = '1970-01-01T00:00:00Z';
    const desdeTs = desde || EPOCA;
    const keyset = !!cursores && typeof cursores === 'object';
    // MARCADOR (mig 264): "esta tabela desta empresa mudou quando?". Antes o pull consultava
    // as 59 tabelas TODA vez, mesmo sem nada ter mudado — medido: 56 consultas, 16.546 linhas
    // lidas e 897 blocos para devolver ZERO (e em 5.000 lojas isso projeta ~1,4 milhão de
    // linhas por segundo). O SymmetricDS lê UMA tabela de mudanças, o AppSync lê UMA tabela
    // delta e o Firestore empurra. Aqui: uma leitura do marcador e só consultamos as tabelas
    // cujo marcador é MAIS NOVO que o cursor daquele servidor local (a comparação no Postgres, pelo instante — EDGE-R1-120).
    const semNovidade = keyset ? await this.marcadoresDe(tenantId, cursores!) : new Set<string>();
    const tabelas: Record<string, any[]> = {};
    const cursoresOut: Record<string, string> = {};
    const PAGINA = 1000; // linhas por tabela por request (evita 413)
    let maxCursor = desdeTs;
    const avancar = (v: any) => {
      if (v && new Date(v) > new Date(maxCursor)) maxCursor = v;
    };
    // Teto do cursor compartilhado (SÓ no caminho legado): com UMA página por tabela e
    // UM cursor único, se alguma tabela satura o proximoCursor NÃO pode avançar além do
    // último cursor dela — senão linhas seguintes seriam puladas. Menor teto entre as
    // saturadas. O keyset não precisa disto (cada tabela tem seu próprio cursor).
    let teto: string | null = null;
    const capar = (v: any) => {
      if (v && (teto === null || new Date(v) < new Date(teto))) teto = v;
    };
    // Só consulta a janela se alguma tabela da lista for transacional pesada.
    const usaJanela = lista.some((t) => TABELAS_JANELA_MIRROR.has(t.tabela));
    const mirrorDias = usaJanela ? await this.mirrorDias(tenantId) : 60;

    for (const t of lista) {
      // Defensivo: se o cursor configurado não existir na tabela real (drift de
      // schema), cai para created_at; sem nenhum → pula (não derruba o delta).
      const colunas = await this.colunasDe(t.tabela);
      const cursor = colunas.has(t.cursor)
        ? t.cursor
        : colunas.has('created_at')
          ? 'created_at'
          : colunas.has('criado_em')
            ? 'criado_em'
            : null;
      if (!cursor) continue;
      const temDel = colunas.has('deleted_at');
      // Janela de espelho: transacional pesado só desce dos últimos `mirror_dias`
      // (por created_at quando existe — "N dias de vendas"; senão pelo cursor). A
      // nuvem guarda tudo; isto só limita o que o edge puxa. Controle/catálogo = sem janela. A mesma regra do arquivo da
      // restauração, com a exceção do registro aberto e dos dependentes dele (EDGE-R1-83).
      const janela = janelaDoEspelho(t.tabela, colunas, cursor, tenantId, mirrorDias);
      // Filtro FIXO por tabela (constante do sync-config, nunca do usuário): ex.:
      // equipamento só sincroniza impressora/pdv/salao (nunca servidor_local).
      const filtro = t.filtroSql ? sql` and (${sql.raw(t.filtroSql)})` : sql``;
      // Escopo por LOJA do transacional (decisão do dono): a filial não baixa o movimento
      // da matriz. Cadastro e configuração seguem inteiros.
      const porLoja = filtroLoja(t.tabela, colunas, loja);
      const escopo = t.escopo ?? 'tenant_id';
      const segredos = REDIGIR[t.tabela];
      // Limpa: remove o cursor auxiliar __kc e eventuais segredos antes de devolver.
      const limpar = (rows: any[]) =>
        rows.map((row: any) => {
          const c = { ...row };
          delete c.__kc;
          if (segredos) for (const s of segredos) delete c[s];
          return c;
        });

      if (keyset) {
        const raw0 = cursores![t.tabela];
        // Pula a tabela SEM CONSULTAR quando o marcador é estritamente anterior ao cursor: toda
        // linha dela tem `cursor <= marcador`, então não há nada depois do que este servidor já
        // tem. Na igualdade NÃO pula (pode haver linha com o mesmo instante e id maior).
        // Sem marcador (tabela nunca escrita nesta empresa, ou gatilho ausente) consulta como
        // antes — o silêncio nunca vira "não precisa sincronizar".
        if (raw0 && semNovidade.has(t.tabela)) {
          tabelas[t.tabela] = [];
          cursoresOut[t.tabela] = raw0;
          continue;
        }
        // ── KEYSET por tabela. Cursor = "<timestamp texto full-precision>|<id>".
        // Sem `greatest(cursor, deleted_at)` aqui: o gatilho (mig 095) bumpa updated_at
        // no soft-delete, então a exclusão anda pelo próprio cursor (mesma premissa do
        // LWW). Comparação sargável (usa índice em (cursor) / (cursor,id)).
        const raw = cursores![t.tabela];
        // Sem cursor próprio da tabela: normalmente cai no piso GLOBAL. Para tabela
        // recém-adicionada ao sync isso é errado — num edge já instalado o piso está em
        // "agora" e o histórico nunca desceria (ver TABELAS_DESDE_ZERO).
        let kts = !raw && TABELAS_DESDE_ZERO.has(t.tabela) ? EPOCA : desdeTs;
        let kid = '';
        if (raw) {
          const p = raw.indexOf('|');
          kts = p >= 0 ? raw.slice(0, p) : raw;
          kid = p >= 0 ? raw.slice(p + 1) : '';
        }
        const cond = kid
          ? sql`(${sql.identifier(cursor)} > ${kts}::timestamptz
                 or (${sql.identifier(cursor)} = ${kts}::timestamptz and ${sql.identifier('id')} > ${kid}))`
          : sql`${sql.identifier(cursor)} > ${kts}::timestamptz`;
        // Z-L1 (auditoria do Edge 345cb252): o filtro da loja ia DUAS vezes nesta consulta — o mesmo resultado, a condição repetida.
        const r: any = await this.db.execute(sql`
          select *, ${sql.identifier(cursor)}::text as __kc
          from ${sql.identifier(t.tabela)}
          where ${sql.identifier(escopo)} = ${tenantId} and ${cond}${janela}${filtro}${porLoja}
          order by ${sql.identifier(cursor)} asc, ${sql.identifier('id')} asc
          limit ${PAGINA}
        `);
        const rows = r.rows ?? r;
        tabelas[t.tabela] = limpar(rows);
        if (rows.length) {
          const last = rows[rows.length - 1];
          cursoresOut[t.tabela] = `${last.__kc}|${last.id}`;
          avancar(last.__kc);
        } else if (raw) {
          cursoresOut[t.tabela] = raw; // sem novidade — preserva a posição da tabela
        } else {
          // EDGE-R1-118 (auditoria do Edge, 07/12/2026): a tabela lida VAZIA e ainda sem posição própria não ganhava cursor;
          // na consulta seguinte ela partia do piso global (`desde` = o maior instante visto, que as OUTRAS tabelas fazem
          // andar). O setor cadastrado logo depois da leitura vazia (e a função ligada a ele, 20 ms depois, já lida) ficava
          // atrás do piso: a função chegava e o setor nunca. Agora ela guarda o ponto SEGURO de onde foi lida (o piso desta
          // consulta, sem id — a comparação estrita, como o cursor rebobinado da reconciliação) e a próxima parte dele.
          cursoresOut[t.tabela] = `${kts}|`;
        }
        continue;
      }

      // ── LEGADO (edge antigo, sem `cursores`): cursor único + teto + completa empates.
      // Soft-delete também é "mudança": inclui deleted_at (onde existe) p/ exclusões
      // propagarem mesmo sem bump de updated_at.
      const cond = temDel
        ? sql`(${sql.identifier(cursor)} > ${desdeTs} or deleted_at > ${desdeTs})`
        : sql`${sql.identifier(cursor)} > ${desdeTs}`;
      const r: any = await this.db.execute(sql`
        select * from ${sql.identifier(t.tabela)}
        where ${sql.identifier(escopo)} = ${tenantId} and ${cond}${janela}${filtro}
        order by ${sql.identifier(cursor)} asc
        limit ${PAGINA}
      `);
      let rows = r.rows ?? r;
      // Saturou → completa os empatados do último cursor e para o teto nessa borda.
      if (rows.length === PAGINA) {
        const borda = rows[rows.length - 1]?.[cursor];
        // A borda chega em TEXTO, com os microssegundos da coluna: o Drizzle troca o tradutor de datas do `pg` (timestamptz,
        // timestamp, date e interval voltam como o Postgres os escreve). O `= borda` casa as empatadas exatas e o cursor sai com os
        // microssegundos — mais de 1.000 linhas no mesmo milissegundo passam da borda (conferido na auditoria do Edge 345cb252,
        // Z-L3: não é defeito; o `deltas-legado-r1.spec.ts` guarda). A borda como `Date` (milissegundos) repetiria a mesma página
        // para sempre.
        if (borda) {
          const rb: any = await this.db.execute(sql`
            select * from ${sql.identifier(t.tabela)}
            where ${sql.identifier(escopo)} = ${tenantId}
              and ${sql.identifier(cursor)} = ${borda}${janela}${filtro}
            limit 50000
          `);
          const empatadas = rb.rows ?? rb;
          const porId = new Map(rows.map((x: any) => [x.id, x]));
          for (const x of empatadas) porId.set(x.id, x);
          rows = [...porId.values()];
          capar(borda);
        }
      }
      tabelas[t.tabela] = limpar(rows);
      for (const row of rows) {
        avancar(row[cursor]);
        if (temDel) avancar(row['deleted_at']);
      }
    }

    // Legado: se saturou, respeita o teto; senão avança tudo. Keyset: proximoCursor é só
    // um backstop (maior cursor visto) — a posição real vai no mapa `cursores`.
    const proximoCursor =
      teto && new Date(teto) < new Date(maxCursor) ? teto : maxCursor;

    return {
      serverTime: new Date().toISOString(),
      desde: desdeTs,
      proximoCursor,
      ...(keyset ? { cursores: cursoresOut } : {}),
      tabelas,
    };
  }

  // Ingestão (local → nuvem). Seguro:
  // - tabela na whitelist (append 'sobe' | lww 'ambos'); senão rejeita;
  // - tenant_id FORÇADO ao do token (ignora o que vier na linha);
  // - só colunas reais (introspecção); jsonb serializado;
  // - append: on conflict (id) do nothing (idempotente);
  // - lww: on conflict (id) do update SÓ se a recebida for mais nova, e SÓ do mesmo tenant.
  private aplicarExclusoes(tx: any, tenantId: string, linhas: any[]) {
    return aplicarExclusoesTx(tx, tenantId, linhas);
  }

  // TRAVAS DO CADASTRO (fase 3B, decisão do dono de 23/10/2026: "sobe também, com travas"). O cadastro editado no
  // servidor da loja sobe, mas a nuvem NÃO aceita da loja:
  //  1. nível de presidente — colaborador que passaria a presidente (pelo perfil ou pela função principal), perfil de
  //     presidente, função que vira ou deixa de ser de presidente;
  //  2. o acesso pela nuvem — `pode_nuvem` fica o daqui; colaborador novo vindo da loja nasce sem ele;
  //  3. mudança no registro do presidente — nem senha, nem PIN, nem bloqueio, nem nada;
  //  4. colaborador bloqueado ou desligado aqui de volta a ativo por uma cópia velha da loja (a linha velha apagaria
  //     também os dados do desligamento) — reativar é daqui;
  //  5. loja nova ou loja apagada — o plano contratado limita as lojas (a loja que existe pode ser editada).
  // Vale também para a EXCLUSÃO que vem da loja. O PIOR caso que isto evita: alguém com acesso ao banco do PC da loja
  // forjar um presidente, ou trocar a senha dele, e entrar pela nuvem. Devolve as linhas que passam (algumas ajustadas)
  // e o motivo de cada recusada. O nível é o do `auth` (V5): `coalesce(perfil_acesso.nivel, funcao.categoria)`.
  private async travasDoCadastro(
    tenantId: string,
    tabela: string,
    linhas: any[],
  ): Promise<{ linhas: any[]; recusadas: string[] }> {
    const rows = (r: any): any[] => r.rows ?? r;
    const lista = (ids: string[]) => sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
    const recusadas: string[] = [];
    const passam: any[] = [];
    const recusar = (motivo: string) => recusadas.push(motivo);
    const uuid = (v: any) => (UUID.test(String(v ?? '')) ? String(v) : null);

    if (tabela === 'sync_exclusao') {
      const protegidas = ['perfil_acesso', 'colaborador', 'funcao'];
      const alvo = (t: string) => linhas.filter((l: any) => String(l.tabela) === t).map((l: any) => uuid(l.registro_id)).filter(Boolean) as string[];
      const presidentes = new Set<string>();
      const [perfis, colabs, funcoes] = protegidas.map(alvo);
      if (perfis.length)
        rows(await this.db.execute(sql`select id::text as id from perfil_acesso
          where tenant_id = ${tenantId} and nivel = 'presidente' and id in (${lista(perfis)})`)).forEach((x) => presidentes.add(x.id));
      if (colabs.length)
        rows(await this.db.execute(sql`select c.id::text as id from colaborador c
          left join perfil_acesso p on p.id = c.perfil_acesso_id left join funcao f on f.id = c.funcao_id
          where c.tenant_id = ${tenantId} and coalesce(p.nivel, f.categoria::text) = 'presidente' and c.id in (${lista(colabs)})`)).forEach((x) => presidentes.add(x.id));
      if (funcoes.length)
        rows(await this.db.execute(sql`select id::text as id from funcao
          where tenant_id = ${tenantId} and categoria::text = 'presidente' and id in (${lista(funcoes)})`)).forEach((x) => presidentes.add(x.id));
      for (const l of linhas) {
        const t = String(l.tabela);
        if (t === 'unidade') recusar('loja apagada só pela nuvem');
        else if (protegidas.includes(t) && presidentes.has(String(l.registro_id))) recusar(`exclusão de ${t} do presidente`);
        else passam.push(l);
      }
      return { linhas: passam, recusadas };
    }

    const ids = linhas.map((l: any) => uuid(l.id)).filter(Boolean) as string[];
    if (!ids.length) return { linhas, recusadas };

    if (tabela === 'unidade') {
      const existem = new Set(
        rows(await this.db.execute(sql`select id::text as id from unidade where tenant_id = ${tenantId} and id in (${lista(ids)})`)).map((x) => x.id),
      );
      for (const l of linhas) {
        if (!existem.has(String(l.id))) recusar('loja nova só pela nuvem');
        else if (l.deleted_at) recusar('loja apagada só pela nuvem');
        else passam.push(l);
      }
      return { linhas: passam, recusadas };
    }

    if (tabela === 'perfil_acesso') {
      const nuvem = new Map(
        rows(await this.db.execute(sql`select id::text as id, nivel from perfil_acesso where tenant_id = ${tenantId} and id in (${lista(ids)})`))
          .map((x) => [x.id, x.nivel as string]),
      );
      for (const l of linhas) {
        const daqui = nuvem.get(String(l.id));
        if (daqui === 'presidente') recusar('perfil do presidente');
        else if (l.nivel === 'presidente') recusar('perfil com nível de presidente');
        else passam.push(daqui ? { ...l, nivel: daqui } : l); // o nível de um perfil não muda pela loja
      }
      return { linhas: passam, recusadas };
    }

    if (tabela === 'funcao') {
      const nuvem = new Map(
        rows(await this.db.execute(sql`select id::text as id, categoria::text as categoria from funcao where tenant_id = ${tenantId} and id in (${lista(ids)})`))
          .map((x) => [x.id, x.categoria as string]),
      );
      for (const l of linhas) {
        const daqui = nuvem.get(String(l.id));
        const virou = String(l.categoria ?? '') === 'presidente';
        if (daqui === 'presidente' && !virou) recusar('função do presidente perdendo o nível');
        else if (virou && daqui !== 'presidente') recusar('função com nível de presidente');
        else passam.push(l);
      }
      return { linhas: passam, recusadas };
    }

    if (tabela === 'colaborador') {
      const nuvem = new Map(
        rows(await this.db.execute(sql`select c.id::text as id, c.pode_nuvem, c.status, coalesce(p.nivel, f.categoria::text) as nivel
          from colaborador c
          left join perfil_acesso p on p.id = c.perfil_acesso_id
          left join funcao f on f.id = c.funcao_id
          where c.tenant_id = ${tenantId} and c.id in (${lista(ids)})`)).map((x) => [x.id, x]),
      );
      // O nível que a linha da loja daria — com os perfis e as funções DAQUI (os da loja que vieram neste mesmo envio já
      // foram aplicados: perfil e função vêm antes do colaborador no push).
      const perfis = new Map(
        rows(await this.db.execute(sql`select id::text as id, nivel from perfil_acesso where tenant_id = ${tenantId}`)).map((x) => [x.id, x.nivel as string]),
      );
      const funcoes = new Map(
        rows(await this.db.execute(sql`select id::text as id, categoria::text as categoria from funcao where tenant_id = ${tenantId}`)).map((x) => [x.id, x.categoria as string]),
      );
      const nivelDa = (l: any) =>
        (l.perfil_acesso_id && perfis.get(String(l.perfil_acesso_id))) || (l.funcao_id && funcoes.get(String(l.funcao_id))) || null;
      for (const l of linhas) {
        const daqui: any = nuvem.get(String(l.id));
        if (daqui?.nivel === 'presidente') recusar('registro do presidente');
        // Perfil ou função de OUTRA empresa passava pela chave estrangeira e dava o nível dela no login (S3-04).
        else if (l.perfil_acesso_id && !perfis.has(String(l.perfil_acesso_id))) recusar('perfil de outra empresa');
        else if (l.funcao_id && !funcoes.has(String(l.funcao_id))) recusar('função de outra empresa');
        else if (nivelDa(l) === 'presidente') recusar('colaborador com nível de presidente');
        else if (daqui && daqui.status !== 'ativo' && String(l.status ?? 'ativo') === 'ativo') recusar('bloqueado ou desligado na nuvem');
        else passam.push({ ...l, pode_nuvem: daqui ? !!daqui.pode_nuvem : false }); // o acesso pela nuvem é daqui
      }
      return { linhas: passam, recusadas };
    }

    return { linhas, recusadas };
  }

  /**
   * O produto tirado de venda cuja cópia da loja chegou SEM a trava: a linha daqui (que não mudou) ganha uma data mais nova que a da loja,
   * para descer de novo no próximo recebimento dela. A cópia que já traz a trava não mexe em nada, senão a linha iria e voltaria sem parar.
   * A data da loja com o relógio adiantado conta até 10 min à frente: a posição de leitura dela não pode pular para o futuro.
   */
  private async reenviarForaDeVenda(tx: any, tenantId: string, linhas: any[]): Promise<void> {
    const semTrava = linhas.filter((l) => !(l.pausado === true && l.deleted_at == null && ehProdutoForaDeVenda(l.motivo)) && UUID.test(String(l.id)));
    if (!semTrava.length) return;
    await tx.execute(sql`
      update produto_pausa_estoque pe
         set updated_at = greatest(clock_timestamp(), least(v.em + interval '1 millisecond', clock_timestamp() + interval '10 minutes'))
        from (values ${sql.join(
          semTrava.map((l) => sql`(${String(l.id)}::uuid, ${l.updated_at ?? null}::timestamptz)`),
          sql`, `,
        )}) as v(id, em)
       where pe.id = v.id and pe.tenant_id = ${tenantId}::uuid and ${sqlTrava('pe')}`);
  }

  async push(
    ctx: SyncCtxData,
    lotes: LoteSyncDto[],
    assin: { seq?: string; ts?: string; sig?: string } = {},
  ) {
    // Circuit-breaker anti-tempestade: recusa push CONCORRENTE do mesmo dispositivo
    // (barato, 429) ANTES do trabalho pesado — a origem não afoga (evita o 502 em
    // cascata quando o daemon do edge sobrepõe ciclos). O edge reenvia no próximo ciclo.
    // Trava NO BANCO por LINHA (mig 266). Já foi um conjunto em memória (valia só dentro de
    // cada réplica) e depois uma trava consultiva — que é por SESSÃO e, com pool de conexões,
    // não serve: testado com 20 envios simultâneos do mesmo dispositivo, TODOS passaram (a
    // trava é reentrante na mesma sessão) e o destravar podia cair noutra conexão, deixando a
    // trava presa. A linha resolve a disputa no banco, independe da conexão e expira sozinha
    // se a API morrer no meio do envio.
    // O ENVIO RÁPIDO (flash) do servidor da loja fica FORA da trava — não a pega nem a solta (ERR-278).
    const rapido = ehEnvioRapido(lotes, assin);
    if (!rapido) {
      const travou: any = await this.db.execute(sql`
        insert into sync_push_lock (equipamento_id, em) values (${ctx.equipamentoId}, now())
        on conflict (equipamento_id) do update set em = now()
         where sync_push_lock.em < now() - make_interval(secs => ${PUSH_LOCK_SEG})
        returning 1 as ok`);
      if (!((travou.rows ?? travou)[0]?.ok)) {
        throw new HttpException('Já há um push deste dispositivo em curso.', HttpStatus.TOO_MANY_REQUESTS);
      }
    }
    try {
    await this.verificarAssinatura(ctx, lotes, assin);
    const tenantId = ctx.tenantId;
    // `pendentes` (CAR-F-03 da revisão de 25/11/2026): os ids recusados porque o PAI ainda não chegou (23503). O servidor da loja
    // os guarda e reenvia depois — antes o cursor da tabela andava e a linha (o pagamento de um pedido dividido) nunca mais subia.
    // `recusadas` + `codigo` (PS-4, parte 2 do ponto oficial): as marcações de ponto feitas no terminal do Regem depois de a loja
    // passar a bater o ponto na Secullum — não entram em `ponto_marcacao`; ficam em `ponto_marcacao_recusada` com o motivo.
    const resultado: Record<string, { aplicadas: number; ignoradas: number; pendentes?: string[]; recusadas?: number; codigo?: string }> = {};

    // Cada lote em sublotes com as MESMAS colunas (ERR-126): as colunas do INSERT saem da 1ª linha e, numa linha sem uma
    // delas, o valor sumia do SQL (`values ($1, , $2)`) — o lote inteiro caía com erro de sintaxe e voltava a cada ciclo.
    // Pôr NULL na falta apagaria, no `do update`, o valor que já existe aqui. O lote normal (`select *`) fica inteiro.
    const itensNovosDoEnvio = new Set<string>(); // EST-R2-01: o cadastro de estoque que nasceu aqui neste envio
    // Os insumos com ENTRADA neste mesmo envio (EST-R2-01, rodada 4): o daemon manda o cadastro novo e as entradas dele juntos.
    const itensComEntradaNoEnvio = new Set<string>(
      lotes
        .filter((l: any) => l?.tabela === 'movimento_estoque')
        .flatMap((l: any) => (Array.isArray(l.linhas) ? l.linhas : []))
        .filter((m: any) => m?.tipo === 'entrada' && m?.item_id)
        .map((m: any) => String(m.item_id)),
    );
    for (const lote of lotes.flatMap(dividirPorColunas)) {
      const modo = modoPush(lote.tabela);
      if (!modo) {
        throw new BadRequestException(`Tabela não permitida no push: ${lote.tabela}`);
      }
      const colunas = await this.colunasDe(lote.tabela);
      let aplicadas = 0;
      let ignoradas = 0;
      const pendentes: string[] = [];

      // Linhas válidas (com id). O tenant_id é FORÇADO ao do token (ignora o da linha).
      let linhas = (lote.linhas ?? []).filter(
        (l: any) => l && typeof l === 'object' && l.id,
      );
      ignoradas += (lote.linhas?.length ?? 0) - linhas.length;

      // Exclusão mandada pela LOJA só vale em tabela que ela também escreve ('ambos'): numa tabela que só
      // desce, a nuvem é a dona. Recusada aqui, ela nem é gravada — senão desceria para as outras lojas.
      if (lote.tabela === 'sync_exclusao' && linhas.length) {
        const recusadas = linhas.filter((l: any) => !TABELAS_EXCLUIVEIS_PELA_LOJA.has(String(l.tabela)));
        if (recusadas.length) {
          linhas = linhas.filter((l: any) => TABELAS_EXCLUIVEIS_PELA_LOJA.has(String(l.tabela)));
          ignoradas += recusadas.length;
          const quais = [...new Set(recusadas.map((l: any) => String(l.tabela)))].join(', ');
          this.logger.warn(`push: ${recusadas.length} exclusão(ões) da loja recusada(s) — tabela só desce (${quais})`);
        }
      }

      // TRAVAS DO CADASTRO (fase 3B): o cadastro que a loja manda — e a exclusão dele — passa pelas regras que
      // protegem o acesso (nível de presidente, acesso pela nuvem, registro do presidente, bloqueio/desligamento, lojas).
      if (linhas.length && (TABELAS_CADASTRO_DA_LOJA.has(lote.tabela) || lote.tabela === 'sync_exclusao')) {
        const travas = await this.travasDoCadastro(tenantId, lote.tabela, linhas);
        linhas = travas.linhas; // SEMPRE: as que passam podem ter vindo ajustadas (acesso pela nuvem, nível)
        if (travas.recusadas.length) {
          ignoradas += travas.recusadas.length;
          const motivos = [...new Set(travas.recusadas)].join('; ');
          this.logger.warn(`push ${lote.tabela}: ${travas.recusadas.length} linha(s) da loja recusada(s) pelas travas do cadastro — ${motivos}`);
        }
      }

      // EXCLUSÃO VENCE (reproduzido em teste): a nuvem apaga a linha, a loja edita a mesma
      // linha ANTES de receber a exclusão e o push a recria aqui — a linha apagada reaparece
      // e conta em relatório até a loja receber a exclusão e devolvê-la. É a regra "delete
      // always wins" do Atlas Device Sync e do GoldenGate. Linha com exclusão registrada é
      // descartada no push.
      if (linhas.length && TABELAS_EXCLUIVEIS.has(lote.tabela)) {
        const ids = linhas.map((l: any) => String(l.id));
        const rex: any = await this.db.execute(sql`
          select registro_id from sync_exclusao
           where tenant_id = ${tenantId} and tabela = ${lote.tabela}
             and registro_id in ${ids}`);
        const apagadas = new Set((rex.rows ?? rex).map((x: any) => String(x.registro_id)));
        if (apagadas.size) {
          const antes = linhas.length;
          linhas = linhas.filter((l: any) => !apagadas.has(String(l.id)));
          ignoradas += antes - linhas.length;
        }
      }

      // PS-4 (parte 2 do ponto oficial): a marcação feita no terminal do Regem SEM INTERNET depois de a loja passar a bater o
      // ponto na Secullum — a hora do aparelho corrigida pela hora daqui (o desvio pela hora da assinatura do envio) dentro de um
      // período da loja (`secullum_loja_periodo`) — não entra no ponto: fica em `ponto_marcacao_recusada` com o motivo (nunca
      // some calada) e a loja recebe `recusadas` e o código. A feita antes da ligação entra como sempre.
      let recusadasNaSecullum = 0;
      if (lote.tabela === 'ponto_marcacao' && linhas.length) {
        // A hora da assinatura só vale conferida (com a assinatura e a sequência); o envio sem assinatura (tolerado) = sem desvio.
        const desvio = assin.sig && assin.seq ? desvioDoEnvioMs(assin.ts) : 0;
        const sep = await separarMarcacoesDaSecullum(this.db, tenantId, linhas, desvio);
        if (sep.recusadas.length) {
          await gravarMarcacoesRecusadas(this.db, tenantId, sep.recusadas, desvio);
          recusadasNaSecullum = sep.recusadas.length;
          ignoradas += recusadasNaSecullum;
          linhas = sep.aceitas;
          this.logger.warn(
            `push ponto_marcacao: ${recusadasNaSecullum} marcação(ões) recusada(s) — a loja bate o ponto na Secullum (${CODIGO_PONTO_NA_SECULLUM}); guardada(s) em ponto_marcacao_recusada`,
          );
        }
      }

      if (linhas.length) {
        // Colunas do LOTE: do 1º registro (o edge manda `select *` → colunas consistentes). A OBSERVAÇÃO DO PEDIDO (mig 346)
        // nasce só aqui na nuvem (cardápio online e robô) e a loja não a edita: a cópia da loja não a sobrescreve — a loja
        // ainda sem a coluna (antes do .zip), ou com a linha ainda não reconciliada, mandaria nula e apagaria a daqui.
        // A IDENTIDADE DA OPÇÃO NO CANAL (mig 552, INT-R1-51) também: só o importador do catálogo (nuvem) grava.
        const soDaNuvem = (k: string) =>
          (lote.tabela === 'pedido_externo' && k === 'observacao') || (lote.tabela === 'complemento_opcao' && k === 'origem_externa');
        const cols = Object.keys(linhas[0] as any).filter(
          (k) => colunas.has(k) && k !== 'tenant_id' && !soDaNuvem(k),
        );
        const nomes = ['tenant_id', ...cols];
        const setCols = cols.filter((c) => c !== 'id');
        const lwwCol = modo === 'lww' ? colunaLWW(lote.tabela) : 'updated_at';
        // REVOGAÇÃO é absorvente (ERR-235): o equipamento revogado aqui não volta a ativo por uma
        // cópia da loja, mesmo "mais nova" — o terminal em uso renova o updated_at local a cada
        // requisição, e o LWW sozinho desfazia a revogação sem ninguém clicar. Só um pareamento
        // novo depois da revogação (Trocar máquina → código → o PC pareia) reativa. Coluna que a
        // loja não mandou chega NULL em `excluded`: conta como "ativa", o lado seguro.
        const naoDesfazRevogacao =
          lote.tabela === 'equipamento' && colunas.has('revogado_em')
            ? sql` and not (equipamento.revogado_em is not null and excluded.revogado_em is null
                      and excluded.pareamento_codigo is null
                      and (excluded.pareado_em is null or excluded.pareado_em <= equipamento.revogado_em))
                and not (equipamento.revogado_em is not null and not equipamento.ativo and excluded.ativo and excluded.revogado_em is not null)`
            : sql``;
        // CARTÃO DO KDS em estado final não reabre (auditoria do KDS, 20/10/2026): a cópia "mais nova" da loja com o
        // cartão ainda na fila (a cozinha tocou nele antes de o fechamento descer) não desfaz o entregue nem o
        // cancelado daqui; e cancelado vence entregue — o canal cancelou, a venda foi desfeita. Mesma regra no pull
        // do servidor da loja (sync-daemon, `ESTADOS_TERMINAIS`).
        const ehCartao = lote.tabela === 'producao_pedido' && colunas.has('status');
        const naoReabreCartao = ehCartao
          ? sql` and not (producao_pedido.status in ('entregue', 'cancelado') and excluded.status not in ('entregue', 'cancelado'))
                 and not (producao_pedido.status = 'cancelado' and excluded.status <> 'cancelado')`
          : sql``;
        // O CARTÃO NÃO VOLTA DE ESTAÇÃO PELO SYNC (auditoria do KDS, rodada 2, KDS-R2-04): sem internet a Chapa terminou a parte
        // dela e o cartão passou à Montagem (uma PASSAGEM a mais em `estacoes`); a cópia da nuvem, ainda na Chapa e com o relógio
        // um minuto à frente, voltava pela data e apagava a passagem nos dois lados. As passagens só crescem (o avanço só anda
        // para a frente — decisão do dono): a cópia com MAIS passagens vence, mesmo mais velha; a com menos não desfaz a daqui
        // (a não ser que traga o estado final, que tem regra própria acima). Com o mesmo número de passagens, a data.
        // Mesma regra no pull do servidor da loja (sync-daemon, `condicaoSobrescrever`).
        const nPassagens = (t: SQL) => sql`jsonb_array_length(case when jsonb_typeof(${t}) = 'array' then ${t} else '[]'::jsonb end)`;
        const comPassagens = ehCartao && colunas.has('estacoes') && cols.includes('estacoes');
        // A CÓPIA DE UM SERVIDOR DA LOJA ANTERIOR À MIG 334 (rodada 3, KDS-R2-04 — atualização gradual): ela não traz a coluna
        // `estacoes`, então a contagem não vale e a data decidia sozinha — a Chapa em preparo, um minuto mais nova, levava de
        // volta à Chapa o cartão que aqui já passou à Montagem (e a passagem ficava no histórico, contradizendo o destino). Sem
        // o histórico na cópia, ela não manda o cartão de volta a uma estação pela qual ELE JÁ PASSOU aqui (a não ser com o
        // estado final); um destino novo (a Montagem mandando ao Despacho) continua entrando pela data.
        const semHistorico =
          ehCartao && colunas.has('estacoes') && !cols.includes('estacoes') && colunas.has('destino_equipamento_id') && cols.includes('destino_equipamento_id');
        const naoVoltaEstacao = comPassagens
          ? sql` and not (${nPassagens(sql`producao_pedido.estacoes`)} > ${nPassagens(sql`excluded.estacoes`)}
                          and excluded.status not in ('entregue', 'cancelado'))`
          : semHistorico
            ? sql` and not (excluded.status not in ('entregue', 'cancelado')
                            and excluded.destino_equipamento_id is distinct from producao_pedido.destino_equipamento_id
                            and coalesce(producao_pedido.estacoes @> jsonb_build_array(jsonb_build_object('kds', excluded.destino_equipamento_id::text)), false))`
            : sql``;
        const estacaoAdianteVence = comPassagens
          ? sql` or (${nPassagens(sql`excluded.estacoes`)} > ${nPassagens(sql`producao_pedido.estacoes`)}
                     and producao_pedido.status not in ('entregue', 'cancelado'))`
          : sql``;
        // EMPATE TOTAL (KDS-R2-04): o MESMO número de passagens e a MESMA data, com o conteúdo diferente (recebido × preparo na
        // mesma estação, a passagem forçada do despacho × a normal) — pelo `<` estrito nenhuma cópia vencia e as duas pontas
        // ficavam diferentes para sempre. Desempate determinístico, o MESMO texto no pull (sync-daemon, `ordemDoCartao`): a
        // situação mais adiantada vence; na mesma situação, o maior resumo (situação, estação, passagens). Sem data no resumo:
        // o texto de uma data depende do fuso da sessão, e cada lado tem o seu.
        const ordemDoCartao = (t: string) =>
          sql.raw(
            `(case ${t}.status when 'recebido' then 1 when 'preparo' then 2 when 'pronto' then 3 when 'entregue' then 4 when 'cancelado' then 5 else 0 end, md5(concat_ws('|', ${t}.status, ${t}.destino_equipamento_id::text, ${t}.estacoes::text)))`,
          );
        const empateDoCartao =
          comPassagens && colunas.has('destino_equipamento_id') && cols.includes('destino_equipamento_id') && colunas.has('updated_at') && cols.includes('updated_at')
            ? sql` or (excluded.updated_at = producao_pedido.updated_at
                       and ${nPassagens(sql`excluded.estacoes`)} = ${nPassagens(sql`producao_pedido.estacoes`)}
                       and ${ordemDoCartao('excluded')} > ${ordemDoCartao('producao_pedido')})`
            : sql``;
        // NA MESMA ESTAÇÃO, A ETAPA SÓ ANDA (auditoria do KDS, rodada 4 — KDS-R4-02): a Chapa daqui deu o Visto e iniciou o preparo;
        // a cópia da loja, ainda "recebido", ganhou um Visto depois (a data dela ficou mais nova) e subia pela data — o cartão
        // voltava de "em preparo" para "recebido" nas duas pontas. Com as MESMAS passagens e a MESMA estação, a etapa mais
        // adiantada (recebido < em preparo < pronto) vence mesmo mais velha, e a menos adiantada não desfaz a daqui. O Visto, a
        // alteração e o começo do preparo se mesclam à parte (`valorMescladoDoKds`). O MESMO texto no pull (sync-daemon,
        // `etapaNaMesmaEstacao`).
        const etapaNaMesmaEstacao = (a: string, b: string) => {
          const etapa = (t: string) => `(case ${t}.status when 'recebido' then 1 when 'preparo' then 2 when 'pronto' then 3 else 0 end)`;
          const n = (e: string) => `jsonb_array_length(case when jsonb_typeof(${e}) = 'array' then ${e} else '[]'::jsonb end)`;
          return sql.raw(
            `${a}.status in ('recebido','preparo','pronto') and ${b}.status in ('recebido','preparo','pronto')` +
              ` and ${n(`${a}.estacoes`)} = ${n(`${b}.estacoes`)}` +
              ` and ${a}.destino_equipamento_id is not distinct from ${b}.destino_equipamento_id and ${etapa(a)} > ${etapa(b)}`,
          );
        };
        const comEtapa = comPassagens && colunas.has('destino_equipamento_id') && cols.includes('destino_equipamento_id');
        const etapaAdianteVence = comEtapa ? sql` or (${etapaNaMesmaEstacao('excluded', 'producao_pedido')})` : sql``;
        const naoVoltaEtapa = comEtapa ? sql` and not (${etapaNaMesmaEstacao('producao_pedido', 'excluded')})` : sql``;
        // O ITEM TIRADO DO PEDIDO NÃO VOLTA À PRODUÇÃO (KDS-R1-03): a loja marcou "removido" às 10h01 e a cópia da nuvem, "ok"
        // às 10h02, voltava pela data — o item reaparecia no cartão e na seleção da cozinha. Nenhum caminho tira um item de
        // "removido": a cópia removida vence mesmo mais velha, e a não removida não desfaz a daqui. Mesma regra no pull.
        const ehItemDoCartao = lote.tabela === 'producao_pedido_item' && colunas.has('status');
        const removidoVence = ehItemDoCartao ? sql` or (excluded.status = 'removido' and producao_pedido_item.status <> 'removido')` : sql``;
        const naoVoltaItem = ehItemDoCartao ? sql` and not (producao_pedido_item.status = 'removido' and excluded.status <> 'removido')` : sql``;
        // E o CANCELADO da loja vence mesmo MAIS VELHO (auditoria do KDS, 11/11/2026, O14): a loja cancelou o cartão (o
        // pedido foi cancelado lá) enquanto aqui ele andava ou era fechado com a data mais nova — só pelo LWW o
        // cancelamento não subia, e a nuvem ficava "entregue"/na fila para sempre. Mesma regra no pull (sync-daemon).
        const canceladoDoCartaoVence = ehCartao
          ? sql` or (excluded.status = 'cancelado' and producao_pedido.status <> 'cancelado')`
          : sql``;
        // PEDIDO DE CANAL SÓ AVANÇA (`refletirStatusExterno`): o que saiu de "novo" aqui (aceito, cancelado) não volta a
        // "novo" por uma cópia da loja, mesmo "mais nova" pela data — os relógios são diferentes. Mesma regra no pull do
        // servidor da loja (sync-daemon, `condicaoSobrescrever`), ERR-280.
        const ehPedidoDeCanal = lote.tabela === 'pedido_externo' && colunas.has('status');
        const naoVoltaANovo = ehPedidoDeCanal
          ? sql` and not (pedido_externo.status <> 'novo' and excluded.status = 'novo')`
          : sql``;
        // PRECEDÊNCIA DOS ESTADOS FINAIS DO PEDIDO DE CANAL: concluido > cancelado > os demais, ignorando a data (auditoria
        // do KDS, 11/11/2026, O3). O canal cancela AQUI (o pedido ainda sem venda, esperando o servidor da loja) e a loja,
        // que ainda não recebeu o cancelamento, aceita segundos depois: a cópia dela chega "confirmado", com a data mais
        // nova. Pelo LWW o cancelado virava "confirmado" — a cozinha fazia um pedido cancelado e a venda ficava de pé. Agora
        // a cópia da loja não tira o pedido de 'cancelado', a não ser para 'concluido' (o `refletirStatusExterno` já ignora
        // o cancelamento de pedido concluído); e o final da loja de precedência maior vence mesmo mais velho — o
        // 'cancelado' da loja sobre um estado não final daqui, o 'concluido' da loja sobre o 'cancelado' daqui —, senão os
        // dois lados ficavam diferentes para sempre. O 'concluido' daqui segue saindo pela data para "em rota"/"pronto"
        // (`voltarPedido`, reabrir por engano). Mesma regra no pull do servidor da loja (sync-daemon, `condicaoSobrescrever`).
        // CONCLUÍDO VENCE ENTREGUE, também sem olhar a data (ERR-2110): a loja finaliza (o dinheiro entra no caixa dela) no mesmo
        // instante em que o canal dá a entrega por terminada e a nuvem grava "entregue" — pela data, a finalização se perdia e a
        // equipe conferia o mesmo pagamento duas vezes. Nenhum caminho leva de "concluído" a "entregue".
        const finalDoPedidoNaoSai = ehPedidoDeCanal
          ? sql` and not (pedido_externo.status = 'cancelado' and excluded.status not in ('cancelado', 'concluido'))
                 and not (pedido_externo.status = 'concluido' and excluded.status in ('cancelado', 'entregue'))`
          : sql``;
        const finalDoPedidoVence = ehPedidoDeCanal
          ? sql` or (excluded.status = 'cancelado' and pedido_externo.status not in ('cancelado', 'concluido'))
                 or (excluded.status = 'concluido' and pedido_externo.status in ('cancelado', 'entregue'))`
          : sql``;
        // O ACEITE DA LOJA NÃO PERDE PELA DATA (ERR-582): com o relógio da loja alguns segundos atrás, o aceite saía "mais
        // velho" que a linha daqui, a nuvem o descartava e o pedido seguia "novo" até o resgate criar uma SEGUNDA venda.
        // Quem já tem a venda vence o "novo" sem venda; da cópia mais velha, o que veio vazio não apaga o que está aqui.
        const aceiteDaLoja =
          ehPedidoDeCanal && colunas.has('comanda_id')
            ? sql`pedido_externo.status = 'novo' and pedido_externo.comanda_id is null and excluded.status <> 'novo' and excluded.comanda_id is not null`
            : null;
        const aceiteDaLojaVence = aceiteDaLoja ? sql` or (${aceiteDaLoja})` : sql``;
        const valorDoPush = (c: string) => {
          const daLoja = sql`excluded.${sql.identifier(c)}`;
          // O CUSTO MÉDIO É DA NUVEM (EST-R2-01, auditoria do Estoque, 29/11/2026): ele é DERIVADO das entradas, e cada lado só
          // conhecia as suas — a loja recebia 10 a R$ 20 (R$ 15) e a nuvem 10 a R$ 40 (R$ 25) sem internet entre as duas, e o
          // sync escolhia UM dos valores pela data (R$ 15 nas duas cópias), quando os três movimentos dão R$ 23,33. Agora a cópia
          // da loja não sobrescreve o custo daqui; a nuvem pondera cada entrada que sobe (`ponderarEntradasQueSubiram`) e a
          // loja recebe o custo da nuvem no pull (`edge/custo-da-nuvem.mjs`).
          if (COLUNA_CUSTO_DA_NUVEM.has(lote.tabela) && c === 'custo_medio') return sql`${sql.identifier(lote.tabela)}.custo_medio`;
          // O "Visto" e o "Ciente" do KDS se MESCLAM, coluna a coluna (KDS-R1-18, KDS-R1-28): ver `valorMescladoDoKds`.
          const mesclado = valorMescladoDoKds(lote.tabela, c, colunas);
          if (mesclado) return mesclado;
          // O CLIENTE DO PEDIDO NÃO SE APAGA PELO NULO DA LOJA (EDGE-R1-54, achado lateral, 04/12/2026): enquanto o vínculo espera
          // na loja (o cliente ainda não chegou lá — `sync_fila` 'vinculo'), o pedido dela tem `cliente_id` nulo, e o aceite ou a
          // situação que ela envia apagava aqui o cliente que o pedido tinha. A loja não desvincula de propósito (o "esquecer" da
          // LGPD é só da nuvem e desce pelo recebimento): o nulo dela não apaga; o cliente que ela manda ainda troca.
          if (lote.tabela === 'pedido_externo' && c === 'cliente_id') return sql`coalesce(${daLoja}, pedido_externo.cliente_id)`;
          if (!aceiteDaLoja) return daLoja;
          const daqui = sql`pedido_externo.${sql.identifier(c)}`;
          const maisVelho = sql`${aceiteDaLoja} and pedido_externo.${sql.identifier(lwwCol)} >= excluded.${sql.identifier(lwwCol)}`;
          return c === lwwCol
            ? sql`case when ${maisVelho} then ${daqui} else ${daLoja} end`
            : sql`case when ${maisVelho} then coalesce(${daLoja}, ${daqui}) else ${daLoja} end`;
        };
        // CADASTRO EXCLUÍDO AQUI NÃO RESSUSCITA (fase 3B): a cópia da loja sem `deleted_at` — mexida antes de a exclusão
        // descer, ou com o relógio adiantado — não desfaz a exclusão lógica feita na nuvem. Restaurar é daqui.
        const naoRessuscita =
          TABELAS_CADASTRO_DA_LOJA.has(lote.tabela) && colunas.has('deleted_at')
            ? sql` and not (${sql.identifier(lote.tabela)}.deleted_at is not null and excluded.deleted_at is null)`
            : sql``;
        // CHAMADO RESOLVIDO NÃO REABRE (central de atendimento, mig 350): o caso é mexido dos dois lados — pegar, passar e
        // aguardar aqui ou na loja; o robô soma mensagem aqui. A cópia "mais nova" da loja com o caso ainda aberto não
        // desfaz o resolvido daqui; e o RESOLVIDO da loja vale aqui mesmo com a data mais velha (o robô somou uma mensagem
        // depois): sem isso a nuvem ficava "aberto" e a loja "resolvido" para sempre. Mesma regra no pull do servidor da
        // loja (sync-daemon, `ESTADOS_TERMINAIS` — lá o chamado não tem LWW e a cópia da nuvem entra, menos sobre o resolvido).
        const ehChamado = lote.tabela === 'atendimento_chamado' && colunas.has('status');
        const naoReabreChamado = ehChamado
          ? sql` and not (atendimento_chamado.status = 'resolvido' and excluded.status <> 'resolvido')`
          : sql``;
        const resolvidoVence = ehChamado
          ? sql` or (excluded.status = 'resolvido' and atendimento_chamado.status <> 'resolvido')`
          : sql``;
        // ALTERAÇÃO DO PEDIDO (mig 362): a nuvem só cria a "pedida"; quem DECIDE (aplicada | recusada) é o servidor da
        // loja. A decisão que sobe vale aqui mesmo com a data mais velha (relógios diferentes), e a cópia "pedida" não
        // desfaz a decisão. Mesma regra no pull do servidor da loja (sync-daemon, `condicaoSobrescrever`): sem ela, a
        // "pedida" voltaria à loja e seria aplicada de novo.
        const ehAlteracao = lote.tabela === 'pedido_alteracao' && colunas.has('situacao');
        const naoVoltaAPedida = ehAlteracao
          ? sql` and not (pedido_alteracao.situacao <> 'pedida' and excluded.situacao = 'pedida')`
          : sql``;
        const decisaoVence = ehAlteracao
          ? sql` or (excluded.situacao <> 'pedida' and pedido_alteracao.situacao = 'pedida')`
          : sql``;
        // A TRAVA DO PEDIDO EM ALTERAÇÃO (mig 517): a nuvem cria a "ativa"; o fim (o "Liberar o pedido" da loja) que sobe
        // vale aqui mesmo com a data mais velha (relógio atrasado), e a cópia "ativa" não reabre a trava encerrada. Mesma
        // regra no pull do servidor da loja (sync-daemon, `condicaoSobrescrever`).
        const ehTrava = lote.tabela === 'pedido_trava' && colunas.has('situacao');
        const travaNaoReabre = ehTrava ? sql` and not (pedido_trava.situacao <> 'ativa' and excluded.situacao = 'ativa')` : sql``;
        const fimDaTravaVence = ehTrava ? sql` or (excluded.situacao <> 'ativa' and pedido_trava.situacao = 'ativa')` : sql``;
        // O PRODUTO TIRADO DE VENDA (`common/fora-de-venda.ts`): a trava nasce e morre só AQUI, com o PIN. A cópia da loja não a
        // desfaz (o servidor dela que ainda não a conhece religa o produto quando o estoque entra) e não a traz de volta depois de
        // liberada. A que foi recusada desce de novo (`reenviarForaDeVenda`). Mesma regra no pull (sync-daemon, `condicaoSobrescrever`).
        const ehPausa = lote.tabela === 'produto_pausa_estoque' && colunas.has('motivo');
        const naoMexeNoForaDeVenda = ehPausa ? sql` and not ${sqlTrava('produto_pausa_estoque')} and not ${sqlTrava('excluded')}` : sql``;
        // O "CIENTE" DO AVISO DO KDS (mig 412) não se desfaz: o que subiu com "Ciente" vence mesmo mais velho, e a cópia
        // sem "Ciente" não apaga o daqui. Mesma regra no pull do servidor da loja (sync-daemon, `condicaoSobrescrever`).
        const ehAviso = lote.tabela === 'alerta_kds' && colunas.has('ciente_em');
        const cienteVence = ehAviso ? sql` or (excluded.ciente_em is not null and alerta_kds.ciente_em is null)` : sql``;
        const naoDesfazCiente = ehAviso ? sql` and not (alerta_kds.ciente_em is not null and excluded.ciente_em is null)` : sql``;
        // ORDEM DE PRODUÇÃO ENCERRADA NÃO REABRE (ERR-075, V60): a rotina das 06:20 roda nos dois lados e marca "pendência
        // crítica" na ordem que ainda espera o lançamento. A loja concluiu sem internet (com a entrada no estoque) e a
        // nuvem marcou a cópia dela depois: pela data a conclusão voltava a pendência, e lançar de novo dobrava o estoque.
        // A encerrada que sobe vence mesmo mais velha; a cópia aberta da loja não desfaz a encerrada daqui. Entre duas
        // encerradas, a data. Mesma regra no pull do servidor da loja (sync-daemon, `ESTADOS_TERMINAIS`).
        const ehOrdem = lote.tabela === 'ordem_producao' && colunas.has('status');
        const encerradas = sql.join(ORDEM_ENCERRADAS.map((s) => sql`${s}`), sql`, `);
        const naoReabreOrdem = ehOrdem
          ? sql` and not (ordem_producao.status in (${encerradas}) and excluded.status not in (${encerradas}))`
          : sql``;
        const encerradaVence = ehOrdem
          ? sql` or (excluded.status in (${encerradas}) and ordem_producao.status not in (${encerradas}))`
          : sql``;
        // O CAIXA FECHADO NÃO REABRE PELO SYNC (FIN-R2-28, auditoria do Financeiro, 29/11/2026): a loja fechou o caixa sem
        // internet e a cópia daqui (ainda aberta) ganhou um carimbo 10 s depois — pela data, o fechamento que subia era recusado
        // e a nuvem ficava com o caixa aberto para sempre. O fechado que sobe vence mesmo mais velho; a cópia aberta da loja não
        // desfaz o fechado daqui. Entre dois fechados, a data. Mesma regra no pull do servidor da loja (sync-daemon,
        // `ESTADOS_TERMINAIS` e `condicaoSobrescrever`).
        const ehCaixa = lote.tabela === 'caixa_sessao' && colunas.has('status');
        const naoReabreCaixa = ehCaixa ? sql` and not (caixa_sessao.status = 'fechada' and excluded.status <> 'fechada')` : sql``;
        const fechadoDoCaixaVence = ehCaixa ? sql` or (excluded.status = 'fechada' and caixa_sessao.status <> 'fechada')` : sql``;
        // A VENDA CANCELADA É FINAL (mig 626, 26/12/2026): desde o pedido de cancelamento, a venda "fechada" também se escreve —
        // pedir, recusar, desistir. Pela data, o pedido feito aqui segundos depois de a loja cancelar punha a venda de volta em
        // "fechada" com o caixa já estornado, e o segundo cancelamento estornava de novo. A cancelada que sobe vence mesmo mais
        // velha, e a cópia da loja não desfaz a cancelada daqui (nenhum caminho do app tira a venda de "cancelada"). Mesma regra
        // no pull do servidor da loja (sync-daemon, `condicaoSobrescrever`).
        const ehVenda = lote.tabela === 'comanda' && colunas.has('status');
        const naoDescancelaVenda = ehVenda ? sql` and not (comanda.status = 'cancelada' and excluded.status <> 'cancelada')` : sql``;
        const vendaCanceladaVence = ehVenda ? sql` or (excluded.status = 'cancelada' and comanda.status <> 'cancelada')` : sql``;
        // DOIS FECHADOS COM A MESMA DATA (FIN-R3-12, auditoria do Financeiro, rodada 3): pela data nenhum vencia — cada lado
        // ficava com a sua contagem para sempre. Desempate determinístico, o MESMO no pull do servidor da loja (sync-daemon,
        // `ordemDoFechamento`): o fechamento mais tarde vence; na mesma hora, o maior resumo da contagem. A contagem que perde
        // não some: o gatilho da `caixa_sessao` (migration do FIN-R3-12) a guarda na auditoria do lado que a perdeu.
        // FIN-R3-12, retestado na rodada 4: com a MESMA contagem e o esperado diferente (R$ 50 × R$ 60), o resumo empatava e cada
        // lado ficava com a sua diferença. O resumo agora leva também os campos efetivos do fechamento (esperado e diferença,
        // no total e por forma) — o MESMO texto no `sync-daemon.mjs`.
        const ordemDoFechamento = (t: string) =>
          sql.raw(
            `(coalesce(${t}.fechada_em, '-infinity'::timestamptz), md5(concat_ws('|', ${t}.valor_informado::text, ${t}.valores_informados::text, ${t}.valor_esperado::text, ${t}.diferenca::text, ${t}.esperado_por_forma::text, ${t}.diferenca_por_forma::text, ${t}.obs, ${t}.fechada_por_id::text)))`,
          );
        const empateDoCaixa =
          ehCaixa &&
          ['fechada_em', 'valor_informado', 'valores_informados', 'valor_esperado', 'diferenca', 'esperado_por_forma', 'diferenca_por_forma', 'obs', 'fechada_por_id', 'updated_at'].every((c) =>
            colunas.has(c),
          )
            ? sql` or (excluded.status = 'fechada' and caixa_sessao.status = 'fechada' and excluded.updated_at = caixa_sessao.updated_at and ${ordemDoFechamento('excluded')} > ${ordemDoFechamento('caixa_sessao')})`
            : sql``;
        // LWW (update-se-mais-nova) p/ tabela com updated_at; senão do-nothing (append imutável). A MESMA regra que a conferência
        // por id usa (`colunaDoDesempate`, EDGE-R1-80); a versão da loja chega com o microssegundo (o texto do envio). A coluna
        // vem dela (lateral C-L2): na que só sobe com o cursor de alteração, o cursor (`atualizado_em` do `pagamento_tef`).
        const desempate = colunaDoDesempate(lote.tabela, colunas);
        const conflito =
          desempate && setCols.length
            ? sql`on conflict (id) do update set ${sql.join(
                // + as colunas do recibo do Visto que a loja de antes da 536 não manda (`extrasDoKdsAusentes`).
                [...setCols, ...extrasDoKdsAusentes(lote.tabela, colunas, cols)].map((c) => sql`${sql.identifier(c)} = ${valorDoPush(c)}`),
                sql`, `,
              )}
              where ${sql.identifier(lote.tabela)}.tenant_id = excluded.tenant_id
                and (${sql.identifier(lote.tabela)}.${sql.identifier(desempate)} < excluded.${sql.identifier(desempate)}${resolvidoVence}${decisaoVence}${cienteVence}${canceladoDoCartaoVence}${finalDoPedidoVence}${aceiteDaLojaVence}${encerradaVence}${fimDaTravaVence}${fechadoDoCaixaVence}${vendaCanceladaVence}${empateDoCaixa}${estacaoAdianteVence}${empateDoCartao}${etapaAdianteVence}${removidoVence})${naoDesfazRevogacao}${naoDescancelaVenda}${naoReabreCartao}${naoVoltaANovo}${finalDoPedidoNaoSai}${naoRessuscita}${naoReabreChamado}${naoVoltaAPedida}${naoDesfazCiente}${naoReabreOrdem}${travaNaoReabre}${naoReabreCaixa}${naoVoltaEstacao}${naoVoltaEtapa}${naoVoltaItem}${naoMexeNoForaDeVenda}`
            : sql`on conflict (id) do nothing`;
        // A linha de custo POR LOJA que nasce aqui pelo push entra SEM o custo da loja (EST-R2-01): ele já inclui as entradas da
        // loja, que vão ser ponderadas aqui quando subirem — com o valor dela, cada uma contaria duas vezes. Sem a linha, o custo
        // da loja é o do cadastro (a mesma base de quando a loja ponderou a primeira entrada).
        const valorDaColuna = (linha: any, c: string) =>
          lote.tabela === 'item_estoque_unidade' && c === 'custo_medio' ? null : coagir(linha[c]);
        const linhaVals = (linha: any) =>
          sql`(${sql.join([tenantId, ...cols.map((c) => valorDaColuna(linha, c))].map((v) => sql`${v}`), sql`, `)})`;
        const colsSql = sql.join(nomes.map((n) => sql.identifier(n)), sql`, `);
        // O que ENTROU agora (não o que já estava): o cadastro novo vindo da loja e o movimento novo — para ponderar só a
        // entrada que a nuvem ainda não conhecia (o reenvio do mesmo movimento não pondera de novo).
        // A variação do servidor da loja ainda sem a mig 609 (sem a chave `preco_cardapio`): as que NASCERAM aqui herdam o preço do
        // cardápio digital da que substituíram (`preco-do-cardapio-da-loja-antiga.ts`, achado 2 da revisão de 22/12/2026).
        const variacaoDaLojaAntiga = lote.tabela === 'produto_variacao' && colunas.has('preco_cardapio') && !cols.includes('preco_cardapio');
        const devolve =
          lote.tabela === 'item_estoque' || variacaoDaLojaAntiga
            ? sql` returning id, (xmax = 0) as novo`
            : lote.tabela === 'movimento_estoque'
              ? // + a loja e a linha corrigida (mig 554): a correção que subiu refaz o custo daqui (`refazerCustoDasCorrecoesQueSubiram`).
                // Só com a coluna no banco — a nuvem sem a 554 segue gravando o razão como antes.
                colunas.has('corrige_id')
                ? sql` returning id, item_id, tipo, quantidade, custo_unitario, ref_tipo, created_at, unidade_id, corrige_id`
                : sql` returning id, item_id, tipo, quantidade, custo_unitario, ref_tipo, created_at`
              : sql``;
        const entrou: any[] = [];
        const cartoesCancelados: any[] = []; // KDS-R4-03: os cancelados pela mescla, para o aviso depois do commit
        const anotar = (r: any) => {
          for (const x of r?.rows ?? []) entrou.push(x);
        };

        // SET-BASED: 1 INSERT multi-linha por lote (1 ida ao banco no lugar de N). Com o
        // banco em Oregon (~200ms/ida), row-a-row × 200 linhas estourava o timeout de 100s
        // da Cloudflare → 502. Um bloco só resolve em ~1 ida. Regra "operação em massa =
        // query set-based, nunca loop N". Se o bloco falhar (FK fora de ordem, id repetido),
        // cai no FALLBACK linha-a-linha (ignora 23503/23505 por linha, sem derrubar o lote).
        //
        // Tudo numa transação marcada com `regem.sync = on` (mig 259): o gatilho de
        // updated_at mantém o carimbo que veio do edge. Sem a marca ele trocava pela hora da
        // nuvem, a linha voltava ao edge como "mais nova" e ficava indo e voltando a cada
        // ciclo — e o carimbo falso podia vencer uma edição real feita aqui no meio. O bloco
        // e cada linha do fallback rodam em SAVEPOINT, para uma falha não abortar a transação.
        await this.db.transaction(async (tx) => {
          await tx.execute(sql`select set_config('regem.sync', 'on', true)`);
          try {
            const r: any = await tx.transaction((sp) =>
              sp.execute(
                sql`insert into ${sql.identifier(lote.tabela)} (${colsSql}) values ${sql.join(linhas.map(linhaVals), sql`, `)} ${conflito}${devolve}`,
              ),
            );
            anotar(r);
            aplicadas += r?.rowCount ?? 0;
            ignoradas += linhas.length - (r?.rowCount ?? 0);
          } catch {
            // Recusadas pelo banco: 23505 (chave de negócio repetida — típico de linha única por loja criada com
            // id diferente em cada lado) e 23503 (o pai não chegou). Eram contadas em silêncio e o servidor da
            // loja anda o cursor sem reenviar — agora ficam no log, com a regra que recusou.
            const recusadas: Record<string, { n: number; regra: string }> = {};
            // ERR-1316: nas tabelas em que a identidade é o PAR, a linha recusada pelo par entra adotando-o — sai a cópia de
            // mesmo par e outro id (a exclusão dela vem depois e não acha mais nada), entra a da loja. Num ponto de salvamento
            // novo (o que falhou já foi desfeito); falhou de novo = segue como recusa, com o erro original.
            const par = PAR_UNICO_NO_ENVIO[lote.tabela];
            let adotadas = 0;
            const entrarPeloPar = async (linha: any): Promise<boolean> => {
              if (!par || !linha?.id || par.some((c) => linha[c] === undefined || linha[c] === null || !colunas.has(c))) return false;
              try {
                const r: any = await tx.transaction(async (sp) => {
                  await sp.execute(
                    sql`delete from ${sql.identifier(lote.tabela)} where tenant_id = ${tenantId} and ${sql.join(
                      par.map((c) => sql`${sql.identifier(c)} = ${coagir(linha[c])}`),
                      sql` and `,
                    )} and id <> ${coagir(linha.id)}`,
                  );
                  return sp.execute(sql`insert into ${sql.identifier(lote.tabela)} (${colsSql}) values ${linhaVals(linha)} ${conflito}${devolve}`);
                });
                anotar(r);
                return (r?.rowCount ?? 0) > 0;
              } catch {
                return false;
              }
            };
            for (const linha of linhas) {
              try {
                const r: any = await tx.transaction((sp) =>
                  sp.execute(
                    sql`insert into ${sql.identifier(lote.tabela)} (${colsSql}) values ${linhaVals(linha)} ${conflito}${devolve}`,
                  ),
                );
                anotar(r);
                if ((r?.rowCount ?? 0) > 0) aplicadas++;
                else ignoradas++;
              } catch (e: any) {
                if (e?.code === '23505' && (await entrarPeloPar(linha))) {
                  aplicadas++;
                  adotadas++;
                  continue;
                }
                if (e?.code === '23505' || e?.code === '23503') {
                  ignoradas++;
                  if (e.code === '23503' && linha?.id) pendentes.push(String(linha.id)); // o pai ainda não chegou: volta depois
                  const c = (recusadas[e.code] ??= { n: 0, regra: String(e?.constraint ?? e?.cause?.constraint ?? '') });
                  c.n++;
                  continue;
                }
                throw e;
              }
            }
            const resumo = Object.entries(recusadas).map(([cod, c]) => `${c.n}× ${cod}${c.regra ? ` (${c.regra})` : ''}`);
            if (resumo.length) this.logger.warn(`push ${lote.tabela}: linha(s) recusada(s) pelo banco — ${resumo.join(', ')}`);
            if (adotadas) this.logger.log(`push ${lote.tabela}: ${adotadas} linha(s) com o mesmo par entraram com o id da loja (ERR-1316)`);
          }
          if (ehPausa) await this.reenviarForaDeVenda(tx, tenantId, linhas);
          // Exclusões que vieram do edge (mig 262): apaga a mesma linha aqui, na MESMA
          // transação marcada — então não gera outro registro de exclusão (sem eco). Só em
          // tabela sincronizada com estado e só dentro da empresa do token.
          if (lote.tabela === 'sync_exclusao') await this.aplicarExclusoes(tx, tenantId, linhas);
          // KDS-R1-18/R1-28: o Visto e o "Ciente" da cópia mais velha (o upsert não regravou a linha) entram só nessas colunas.
          if ((lote.tabela === 'producao_pedido' && colunas.has('visto_em')) || (lote.tabela === 'alerta_kds' && colunas.has('ciente_em')))
            await mesclarMarcasDoKds(tx, lote.tabela, tenantId, linhas, colunas);
          // KDS-R4-03: o cartão que a mescla deixou sem nenhum item vivo é cancelado aqui, na mesma transação; o aviso às telas
          // sai depois do commit.
          if ((lote.tabela === 'producao_pedido_item' && colunas.has('pedido_id')) || lote.tabela === 'producao_pedido')
            cartoesCancelados.push(
              ...(await cancelarCartoesSemItens(
                tx,
                tenantId,
                linhas.map((l: any) => (lote.tabela === 'producao_pedido' ? l.id : l.pedido_id)).filter((x: any) => x != null),
              )),
            );
          // EST-R2-01: o cadastro que NASCEU aqui pelo push traz o custo da loja já com as entradas dela; as entradas do mesmo
          // envio não ponderam de novo. As outras entradas novas que subiram ponderam o custo daqui, na MESMA transação.
          if (variacaoDaLojaAntiga) {
            const herdaram = await herdarPrecoDoCardapioDasVariacoes(tx, tenantId, entrou.filter((x) => x.novo).map((x) => String(x.id)));
            if (herdaram.length)
              this.logger.log(`push produto_variacao: ${herdaram.length} variação(ões) da loja sem a mig 609 herdaram o preço do cardápio digital`);
          }
          if (lote.tabela === 'item_estoque') for (const x of entrou) if (x.novo) itensNovosDoEnvio.add(String(x.id));
          if (lote.tabela === 'item_estoque')
            for (const id of await retomarCustoDaLoja(tx, tenantId, linhas, itensComEntradaNoEnvio, itensNovosDoEnvio)) itensNovosDoEnvio.add(id);
          if (lote.tabela === 'movimento_estoque' && entrou.length) {
            await ponderarEntradasQueSubiram(tx, tenantId, entrou, itensNovosDoEnvio);
            // A correção feita no servidor da loja (frente MV, mig 554): o custo daqui — o dono — refeito pela mesma conta, depois
            // da ponderação das entradas novas do mesmo envio.
            await refazerCustoDasCorrecoesQueSubiram(tx, tenantId, entrou);
          }
        });
        // KDS-R4-03: depois do commit, as telas relêem o cartão cancelado pela mescla (uma vez: a repetição não cancela de novo).
        for (const c of cartoesCancelados.splice(0))
          this.events?.emit('producao.evento', {
            tenantId,
            unidadeId: c.unidade_id ?? null,
            setorId: c.setor_id ?? null,
            destinoEquipamentoId: c.destino_equipamento_id ?? null,
            destinoTipo: c.destino_tipo ?? null,
            pedidoId: c.id,
            tipo: 'cancelado',
          });
        // O pedido que subiu da loja ainda "novo" está lá, esperando o aceite dela: a nuvem não aceita (ERR-1921). Depois do commit.
        if (lote.tabela === 'pedido_externo') await registrarNaLoja(this.db, tenantId, linhas, { unidadeDoServidor: ctx.unidadeId, nasceuLa: true });
      }
      // Soma: a mesma tabela pode vir em mais de um sublote (ou em dois lotes).
      const ja = resultado[lote.tabela];
      const todasPendentes = [...(ja?.pendentes ?? []), ...pendentes];
      const todasRecusadas = (ja?.recusadas ?? 0) + recusadasNaSecullum;
      resultado[lote.tabela] = {
        aplicadas: (ja?.aplicadas ?? 0) + aplicadas,
        ignoradas: (ja?.ignoradas ?? 0) + ignoradas,
        ...(todasPendentes.length ? { pendentes: todasPendentes } : {}),
        ...(todasRecusadas ? { recusadas: todasRecusadas, codigo: CODIGO_PONTO_NA_SECULLUM } : {}),
      };
    }

    return { serverTime: new Date().toISOString(), resultado };
    } finally {
      // Libera SEMPRE (sucesso ou erro). A conexão é do pool: sem o unlock explícito a trava
      // ficaria presa na sessão reaproveitada e o dispositivo não empurraria mais nada.
      // O envio rápido não pegou a trava e NÃO a solta: ela pode ser do ciclo que roda ao mesmo tempo.
      if (!rapido) {
        await this.db
          .execute(sql`delete from sync_push_lock where equipamento_id = ${ctx.equipamentoId}`)
          .catch(() => undefined);
      }
    }
  }
}

// ENVIO RÁPIDO do servidor da loja (`EdgeFlashSyncService`): a cada mudança de situação de pedido, produto que esgota ou
// pausa por estoque, ele manda NA HORA um lote só daquela tabela (assinado desde o EDGE-R1-78, abaixo). Ele não usa a trava do dispositivo: é
// pequeno, idempotente (última escrita vence) e, no pico, dispara toda hora. Com a trava, ele e o ciclo do daemon se
// atropelavam — o ciclo levava 429, contava como falha, alongava o intervalo (até 5 min) e a nuvem deixava de ver o
// servidor como vivo: pedido de canal levando de 2 a 5 minutos para descer (ERR-278, medido em 21/10/2026). O ciclo do
// daemon (assinado, muitos lotes) continua com a trava — é dele a proteção contra ciclos sobrepostos.
const TABELAS_DO_ENVIO_RAPIDO = new Set(['produto', 'produto_pausa_estoque', 'pedido_externo', 'pausa_canal']);
const LINHAS_DO_ENVIO_RAPIDO = 200;
// EDGE-R1-78 (auditoria do Edge, 04/12/2026): sem assinatura, com `SYNC_REQUIRE_SIG=true` a nuvem recusava as três chamadas
// rápidas (401). Agora ele vai ASSINADO, com a sequência própria (`rapido-<ms>`, `sync-sig.ts`) — é ela que o separa do ciclo.
// Sem sequência e sem assinatura continua sendo o servidor da loja de antes do `.zip` (tolerado só se a nuvem não exige).
export function ehEnvioRapido(lotes: unknown, assin: { seq?: string; ts?: string; sig?: string } = {}): boolean {
  if (assin.seq ? !ehSeqDoEnvioRapido(assin.seq) : !!assin.sig) return false;
  if (!Array.isArray(lotes) || lotes.length !== 1) return false;
  const lote: any = lotes[0];
  return (
    !!lote &&
    TABELAS_DO_ENVIO_RAPIDO.has(String(lote.tabela)) &&
    Array.isArray(lote.linhas) &&
    lote.linhas.length <= LINHAS_DO_ENVIO_RAPIDO
  );
}

// O servidor local está mais atrasado que a janela de retenção das exclusões (mig 265)?
// Olha a posição MAIS VELHA que ele mandou: é a partir dela que ele ainda vai pedir dados.
// Janela da trava de envio (mig 266): se a API cair no meio de um push, o dispositivo volta a
// enviar depois disto. Curto o bastante para não segurar a loja, longo o bastante para cobrir
// um push grande (o time-box do daemon é de 20 s por ciclo).
const PUSH_LOCK_SEG = Number(process.env.SYNC_PUSH_LOCK_SEG ?? 120);

export const RETENCAO_EXCLUSAO_DIAS = Number(process.env.SYNC_RETENCAO_DIAS ?? 30);
export function atrasadoDemais(desde?: string, cursores?: Record<string, string>): boolean {
  const limite = Date.now() - RETENCAO_EXCLUSAO_DIAS * 86400000;
  const quando = (v?: string) => {
    const t = new Date(String(v ?? '').split('|')[0]).getTime();
    return Number.isFinite(t) ? t : null;
  };
  const marcas = [quando(desde), ...Object.values(cursores ?? {}).map(quando)].filter(
    (x): x is number => x != null,
  );
  if (!marcas.length) return false; // 1ª sincronização (sem cursor) já vem completa
  // A época (1970) é o edge NOVO pedindo tudo desde o começo — não é atraso.
  const maisVelha = Math.min(...marcas);
  return maisVelha > new Date('1971-01-01').getTime() && maisVelha < limite;
}

// O servidor ficou fora da janela de retenção? Pelo status dele, não pela data dos dados:
//  • o último ciclo completo (`fimDeCicloEm`, carimbado pela nuvem na batida do fim do ciclo;
//    sem ele, o `recebido_em`) é mais velho que a janela → esteve desligado ou sem internet;
//  • o sync falha há mais que a janela E o dado mais novo que ele tem (`desde`, o cursor que
//    só avança) é de antes da falha → o pull não trouxe nada nesse tempo. Se só o envio falha,
//    o pull segue trazendo dado e o `desde` passa da falha — recomeçar não resolveria nada.
export function ausenteDemais(
  status: { recebidoEm?: unknown; fimDeCicloEm?: unknown; syncFalhandoDesde?: unknown },
  desde?: string,
  agora = Date.now(),
): boolean {
  const limite = agora - RETENCAO_EXCLUSAO_DIAS * 86400000;
  const quando = (v: unknown) => {
    if (v == null || v === '') return null;
    const t = (v instanceof Date ? v : new Date(String(v))).getTime();
    return Number.isFinite(t) ? t : null;
  };
  const ultimoCiclo = quando(status.fimDeCicloEm) ?? quando(status.recebidoEm);
  if (ultimoCiclo == null || ultimoCiclo < limite) return true;
  const falhando = quando(status.syncFalhandoDesde);
  if (falhando == null || falhando >= limite) return false;
  const maisNovo = quando(String(desde ?? '').split('|')[0]);
  return maisNovo == null || maisNovo < falhando;
}

// Aplica exclusões recebidas (sync_exclusao). Em savepoint por linha: apagar o pai antes do
// filho que não tem cascata dá 23503; as que falham são retentadas em mais passadas (a ordem
// entre elas é arbitrária) e, se ainda falharem, ficam de fora sem derrubar o lote.
async function aplicarExclusoesTx(tx: any, tenantId: string, linhas: any[]): Promise<void> {
  // Só chamada pelo push (exclusões que vieram da LOJA): mesma trava do filtro do push, por garantia.
  let pendentes = linhas.filter(
    (l: any) => l && TABELAS_EXCLUIVEIS_PELA_LOJA.has(String(l.tabela)) && l.registro_id,
  );
  for (let passe = 0; passe < 3 && pendentes.length; passe++) {
    const resta: any[] = [];
    for (const l of pendentes) {
      try {
        await tx.transaction((sp: any) =>
          sp.execute(
            sql`delete from ${sql.identifier(String(l.tabela))} where id = ${l.registro_id} and tenant_id = ${tenantId}`,
          ),
        );
      } catch (e: any) {
        if (e?.code === '23503') resta.push(l);
        else throw e;
      }
    }
    if (resta.length === pendentes.length) break;
    pendentes = resta;
  }
}

// Conferência rápida dos pedidos (ERR-280): tetos da lista e do pedido pelo id. Uma loja não tem 500 pedidos esperando nem
// mudando em 5 minutos; o teto só impede uma resposta sem fim.
const LIMITE_PEDIDOS_PENDENTES = 500;
const LIMITE_PEDIDOS_POR_ID = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// As colunas de versão que a conferência final da descarga compara (EDGE-R3-01): as do cursor do envio do servidor da loja.
const COLUNAS_DE_VERSAO = new Set(['updated_at', 'created_at', 'atualizado_em', 'criado_em']);
// EDGE-R1-80 (auditoria do edge, PDF 345cb252, 07/12/2026): a coluna pela qual o push DESEMPATA a linha que já existe aqui
// (update-se-mais-nova) — ou `null`, quando o push só acrescenta (`on conflict do nothing`: a cópia daqui nunca muda pelo envio).
// A conferência por id compara essa MESMA coluna com o mesmo valor (o texto com o microssegundo que a loja manda).
// Lateral C-L2 (V91, família do ERR-453): a tabela que SÓ SOBE com o cursor numa coluna de ALTERAÇÃO (`atualizado_em` — o
// `pagamento_tef`, carimbado pelo gatilho da mig 272 a cada mudança) desempata por ele. Ela era "só acrescenta" (só olhava o
// `updated_at`, que ela não tem): o comprovante subia 'pendente' e a aprovação com o NSU, que o envio levava pelo cursor, era
// descartada aqui para sempre — e a conferência por id a reenviava a cada passada, sem efeito.
const CURSORES_DE_ALTERACAO = new Set(['updated_at', 'atualizado_em']);
function colunaDoDesempate(tabela: string, colunas: Set<string>): string | null {
  const modo = modoPush(tabela);
  if (modo === 'lww') return colunas.has(colunaLWW(tabela)) ? colunaLWW(tabela) : null;
  const cursor = colunaLWW(tabela); // o cursor do envio da tabela (`updated_at` quando ela não está na lista)
  if (CURSORES_DE_ALTERACAO.has(cursor) && colunas.has(cursor)) return cursor;
  return colunas.has('updated_at') ? 'updated_at' : null;
}

// Colunas que nunca descem (REDIGIR), fora do pull: a mesma regra para quem devolve linha inteira.
function semSegredos(tabela: string, rows: any[]): any[] {
  const segredos = REDIGIR[tabela];
  if (!segredos?.length) return rows;
  return rows.map((row) => {
    const c = { ...row };
    for (const s of segredos) delete c[s];
    return c;
  });
}

// Exceção da janela: o registro aberto (ou que saiu do aberto dentro dela) e os DEPENDENTES dele descem mesmo antigos
// (`JANELA_EXCECAO`, EDGE-R1-83). Sem uma coluna da regra na tabela, fica só a janela.
function abertoOu(tabela: string, colunas: Set<string>, tenantId: string, limite: SQL) {
  const regra = JANELA_EXCECAO[tabela];
  return regra && regra.colunas.every((c) => colunas.has(c)) ? sql` or (${regra.cond(tenantId, limite)})` : sql``;
}

/**
 * A janela do espelho de uma tabela — a MESMA no arquivo da restauração (`snapshot`) e nos deltas (`pull`/`restore`), EDGE-R1-83.
 * Transacional pesado desce dos últimos `dias` (pela criação quando existe — "N dias de vendas"; senão pelo cursor), mais a
 * exceção do registro aberto e dos dependentes dele. Controle e catálogo: sem janela.
 */
function janelaDoEspelho(tabela: string, colunas: Set<string>, cursor: string, tenantId: string, dias: number): SQL {
  const janelaCol = colunas.has('created_at') ? 'created_at' : cursor;
  if (!TABELAS_JANELA_MIRROR.has(tabela) || !colunas.has(janelaCol)) return sql``;
  const limite = sql`now() - (${dias} * interval '1 day')`;
  return sql` and (${sql.identifier(janelaCol)} >= ${limite}${abertoOu(tabela, colunas, tenantId, limite)})`;
}

/** O arquivo da restauração lê tudo num retrato só (EDGE-R1-84): todas as páginas e tabelas na mesma transação de leitura. */
const RETRATO_DO_ARQUIVO = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

/**
 * Quanto do arquivo da restauração (já comprimido) pode esperar na memória pela rede da loja, para a transação do retrato fechar
 * quando a leitura do banco termina (V167). `SYNC_SNAPSHOT_FOLGA_MB` (padrão 64 MB; o mínimo é o pedaço do gzip, 16 KB).
 */
function folgaDoArquivoBytes(): number {
  const mb = process.env.SYNC_SNAPSHOT_FOLGA_MB ? Number(process.env.SYNC_SNAPSHOT_FOLGA_MB) : NaN;
  return Math.max(16 * 1024, Math.round((Number.isFinite(mb) && mb >= 0 ? mb : 64) * 1024 * 1024));
}

// jsonb/arrays viram string; o resto passa como está (pg casta pelo tipo da coluna). `undefined` no template do Drizzle
// some do texto do SQL (ERR-126): vira NULL explícito.
function coagir(v: unknown): unknown {
  if (v === undefined) return null;
  if (v !== null && typeof v === 'object') return JSON.stringify(v);
  return v;
}

/**
 * Divide um lote do push em sublotes com as mesmas chaves em todas as linhas (ERR-126), na ordem em que cada conjunto
 * aparece. O lote em que todas as linhas têm as mesmas chaves (o normal: `select *` e a linha inteira do Drizzle) volta
 * como está. Linha que não é objeto fica num grupo próprio (o push a descarta como sempre).
 */
export function dividirPorColunas(lote: LoteSyncDto): LoteSyncDto[] {
  const linhas: unknown[] = lote.linhas ?? [];
  if (linhas.length < 2) return [lote];
  const grupos = new Map<string, unknown[]>();
  for (const l of linhas) {
    const chave = l && typeof l === 'object' ? Object.keys(l).sort().join(',') : '';
    const g = grupos.get(chave);
    if (g) g.push(l);
    else grupos.set(chave, [l]);
  }
  if (grupos.size === 1) return [lote];
  return [...grupos.values()].map((g) => ({ ...lote, linhas: g }) as LoteSyncDto);
}
