import { sql, type SQL } from 'drizzle-orm';
import { ehCanceladoPeloCliente } from '../../common/cancelamento-pelo-cliente';
import { MOTIVO_DO_DIA_FECHADO } from '../../common/dia-fechado';
import { juntarTipoDaSangria } from '../../common/tipo-de-sangria';
import { MOTIVO_BAIXA_NAO_ACEITO } from '../delivery/pendencias-turno';
import { diaDaSemana } from './contas-das-fotos';
import { MINUTOS_PARA_EXPLICAR, TURNOS_IGUAIS, type Caso, type Conversa, type DoSistema, type LinhaDoCaso, type TipoDoCaso } from './contas-do-caixa';
import { emMs, instante, linhas, listaPg, type Executor } from './foto.comum';
import type { LojaNaFoto } from './fotos.leitura';
import type { ItemLido, OQueHouve, VendaLida } from './o-que-o-caixa-explica';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A CONFERÊNCIA DO CAIXA LÊ DO BANCO (fase OL2). QUEM ESTAVA NO TURNO NÃO SAI DAQUI: nenhuma consulta traz a pessoa, só se havia uma, e o
// motivo digitado (que pode ter um nome) é lido para reconhecer o cancelamento que não foi do caixa, e fica para trás.

export interface TurnoLido {
  id: string;
  lojaId: string | null;
  terminalId: string | null;
  origem: 'pdv' | 'delivery';
  /** O nome do terminal, como a loja o cadastrou. */
  terminal: string | null;
  abertaEm: number;
  fechadaEm: number | null;
}
/** O turno sem loja, de uma empresa com uma loja só, é dela. Com mais de uma, não dá para saber de qual é, e ele fica de fora. */
const A_LOJA = (coluna: string): SQL =>
  sql`coalesce(${sql.raw(coluna)}, (select (array_agg(uu.id))[1] from unidade uu where uu.tenant_id = ${sql.raw(coluna.split('.')[0])}.tenant_id and uu.deleted_at is null having count(*) = 1))::text`;

const lerSessoes = async (ex: Executor, tenantId: string, onde: SQL, fim: SQL = sql`order by s.aberta_em, s.id`): Promise<TurnoLido[]> =>
  linhas(
    await ex.execute(sql`
      select s.id::text as id, ${A_LOJA('s.unidade_id')} as "lojaId", s.terminal_id::text as "terminalId", s.origem, eq.nome as terminal, ${emMs(sql`s.aberta_em`)} as "abertaEm",
             ${emMs(sql`s.fechada_em`)} as "fechadaEm"
        from caixa_sessao s left join equipamento eq on eq.id = s.terminal_id and eq.tenant_id = s.tenant_id
       where s.tenant_id = ${tenantId}::uuid and ${onde} ${fim}`),
  ).map((l) => ({ ...l, origem: l.origem === 'delivery' ? 'delivery' : 'pdv', abertaEm: Number(l.abertaEm), fechadaEm: l.fechadaEm === null ? null : Number(l.fechadaEm) }));

/** Os turnos que fecharam na janela, e os dos casos ainda abertos. */
export const lerTurnosFechados = (ex: Executor, tenantId: string, de: number, ate: number, eTambem: readonly string[]): Promise<TurnoLido[]> =>
  lerSessoes(ex, tenantId, sql`s.status = 'fechada' and s.fechada_em <= ${instante(ate)} and (s.fechada_em >= ${instante(de)} or s.id = any(${listaPg(eTambem)}::uuid[]))`);

export interface Janela {
  de: number;
  ate: number;
}
/** As janelas sem se cruzar: cada cancelamento é lido uma vez só. */
export function semCruzar(J: readonly Janela[]): Janela[] {
  const saida: Janela[] = [];
  for (const j of [...J].sort((a, b) => a.de - b.de || a.ate - b.ate)) {
    const ultima = saida[saida.length - 1];
    if (ultima && j.de <= ultima.ate) ultima.ate = Math.max(ultima.ate, j.ate);
    else saida.push({ ...j });
  }
  return saida;
}
export const daJanela = (t: TurnoLido): Janela => ({ de: t.abertaEm, ate: t.fechadaEm ?? t.abertaEm });
const JANELAS = (J: readonly Janela[]): SQL =>
  sql`unnest(${listaPg(J.map((j) => `"${new Date(j.de).toISOString()}"`))}::timestamptz[], ${listaPg(J.map((j) => `"${new Date(j.ate).toISOString()}"`))}::timestamptz[]) as j(de, ate)`;

/** Todo turno que estava aberto em algum momento das janelas: é entre eles que se descobre de qual é cada cancelamento. */
export const lerTurnosDasJanelas = async (ex: Executor, tenantId: string, J: readonly Janela[]): Promise<TurnoLido[]> =>
  J.length ? lerSessoes(ex, tenantId, sql`exists (select 1 from ${JANELAS(J)} where s.aberta_em <= j.ate and coalesce(s.fechada_em, 'infinity'::timestamptz) >= j.de)`) : [];

const DIAS_DE_HISTORIA = 180;
/** Os últimos 8 turnos fechados do mesmo caixa, no mesmo dia da semana, antes deste. O dia é o da abertura, no relógio da loja. */
export async function lerIguais(ex: Executor, tenantId: string, t: TurnoLido, loja: LojaNaFoto): Promise<TurnoLido[]> {
  const dia = diaDaSemana(loja.relogio.dia(t.abertaEm));
  const antes = await lerSessoes(
    ex, tenantId,
    sql`s.status = 'fechada' and s.fechada_em is not null and s.origem = ${t.origem} and s.terminal_id is not distinct from ${t.terminalId}::uuid and s.id <> ${t.id}::uuid
        and s.aberta_em < ${instante(t.abertaEm)} and s.aberta_em >= ${instante(t.abertaEm - DIAS_DE_HISTORIA * 86_400_000)}`,
    sql`order by s.aberta_em desc, s.id`,
  );
  return antes.filter((x) => x.lojaId === loja.id && diaDaSemana(loja.relogio.dia(x.abertaEm)) === dia).slice(0, TURNOS_IGUAIS);
}

// ─── Os cancelamentos ───────────────────────────────────────────────────────

export interface Cancelado {
  /** O id da venda ou do item. */
  id: string;
  oque: 'venda' | 'item';
  em: number;
  lojaId: string | null;
  comandaId: string;
  numero: number | null;
  mesa: string | null;
  /** O item retirado: o que era. */
  nome: string | null;
  centavos: number | null;
  item: ItemLido | null;
  sistema: DoSistema | null;
  pedidoId: string | null;
  /** Por onde se descobre o turno. */
  origem: 'pdv' | 'delivery';
  terminalId: string | null;
  sessoesDoEstorno: readonly string[];
  sessoesDaVenda: readonly string[];
}

/** Só o que nenhuma pessoa cancelou, e com o motivo que o próprio Regem escreve. O resto falta olhar, mesmo sem autor. */
export function cancelouSozinho(l: { semPessoa: boolean; naoBuscou: boolean; totem: boolean; motivo: string | null }): DoSistema | null {
  if (l.naoBuscou) return 'nao_buscou';
  if (!l.semPessoa) return null;
  const m = String(l.motivo ?? '').trim();
  if (/^pagamento pix não recebido no prazo/i.test(m)) return 'pix';
  if (m === MOTIVO_DO_DIA_FECHADO) return 'dia_fechado';
  if (m === MOTIVO_BAIXA_NAO_ACEITO) return 'nao_aceito';
  if (ehCanceladoPeloCliente(m)) return 'cliente';
  if (/^cancelado pelo /i.test(m)) return 'canal';
  return l.totem ? 'totem' : null;
}
/** A mesa pelo número dela. A que a loja chama por um nome não é dita: pode ser o de alguém. */
export const aMesa = (v: unknown): string | null => /^(?:mesa|m)?\s*(\d{1,4}\p{L}?)$/iu.exec(String(v ?? '').trim())?.[1] ?? null;
const oNome = (v: unknown): string => String(v ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
const produtoDe = (produtoId: unknown, variacaoId: unknown): string | null => (produtoId ? `${String(produtoId)}:${variacaoId ? String(variacaoId) : ''}` : null);
const inteiro = (v: unknown): number | null => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

const SESSOES = (comandaId: SQL): SQL => sql`
  lateral (select coalesce(array_agg(distinct lc.sessao_id::text) filter (where lc.estorno_de is not null and lc.sessao_id is not null), '{}') as estorno,
                  coalesce(array_agg(distinct lc.sessao_id::text) filter (where lc.estorno_de is null and lc.sessao_id is not null), '{}') as venda
             from lancamento_caixa lc where lc.comanda_id = ${comandaId} and lc.tenant_id = c.tenant_id) ls`;

/** As vendas canceladas e os itens retirados nas janelas. A comanda que nunca teve item não é venda. */
export async function lerCancelados(ex: Executor, tenantId: string, J: readonly Janela[]): Promise<Cancelado[]> {
  if (!J.length) return [];
  const vendas = linhas(
    await ex.execute(sql`
      select c.id::text as id, ${A_LOJA('c.unidade_id')} as "lojaId", ${emMs(sql`c.cancelada_em`)} as em, coalesce(c.senha, p.numero) as numero, c.mesa, round(c.total * 100)::float8 as centavos,
             c.cancelada_por_id is null as "semPessoa", c.motivo_cancelamento as motivo, (nullif(btrim(c.idempotency_key), '') is not null and c.aberta_por_id is null) as totem,
             p.id::text as "pedidoId", p.canal, p.tipo, exists (select 1 from retirada_nao_buscada r where r.id = p.id and r.tenant_id = c.tenant_id) as "naoBuscou",
             c.origem_equipamento_id::text as "terminalId", ls.estorno, ls.venda
        from comanda c
        left join lateral (select pe.id, pe.numero, pe.canal, pe.tipo from pedido_externo pe where pe.tenant_id = c.tenant_id and pe.comanda_id = c.id order by pe.criado_em desc, pe.id limit 1) p on true
        cross join ${SESSOES(sql`c.id`)}
       where c.tenant_id = ${tenantId}::uuid and c.status = 'cancelada' and exists (select 1 from ${JANELAS(J)} where c.cancelada_em >= j.de and c.cancelada_em <= j.ate)
         and exists (select 1 from comanda_item ci where ci.comanda_id = c.id)
       order by c.cancelada_em, c.id`),
  ).map((l): Cancelado => {
    const totem = l.canal ? ['totem', 'gogem'].includes(l.canal) : l.totem === true;
    return {
      id: l.id, oque: 'venda', em: Number(l.em), lojaId: l.lojaId, comandaId: l.id, numero: inteiro(l.numero), mesa: aMesa(l.mesa), nome: null, centavos: inteiro(l.centavos), item: null,
      sistema: cancelouSozinho({ semPessoa: l.semPessoa, naoBuscou: l.naoBuscou, totem, motivo: l.motivo }), pedidoId: l.pedidoId, origem: l.pedidoId && !totem && l.tipo === 'entrega' ? 'delivery' : 'pdv',
      terminalId: l.terminalId, sessoesDoEstorno: l.estorno, sessoesDaVenda: l.venda,
    };
  });
  const itens = linhas(
    await ex.execute(sql`
      select a.entidade_id::text as id, ${A_LOJA('c.unidade_id')} as "lojaId", ${emMs(sql`a.created_at`)} as em, c.id::text as "comandaId", c.senha as numero, c.mesa, a.detalhe->>'descricao' as nome,
             a.detalhe->>'produtoId' as "produtoId", a.detalhe->>'variacaoId' as "variacaoId", a.detalhe->>'quantidade' as quantidade, a.detalhe->>'precoUnitario' as preco,
             c.origem_equipamento_id::text as "terminalId", ls.venda
        from ${JANELAS(J)}
        join audit_log a on a.tenant_id = ${tenantId}::uuid and a.created_at >= j.de and a.created_at <= j.ate and a.acao = 'removeu_item_comanda' and a.entidade_id is not null
        join comanda c on c.tenant_id = a.tenant_id and c.id = case when a.detalhe->>'comandaId' ~ '^[0-9a-fA-F-]{36}$' then (a.detalhe->>'comandaId')::uuid end
        cross join ${SESSOES(sql`c.id`)}
       order by a.created_at, a.id`),
  ).map((l): Cancelado => {
    const [quantidade, preco] = [inteiro(l.quantidade), inteiro(l.preco)];
    return {
      id: l.id, oque: 'item', em: Number(l.em), lojaId: l.lojaId, comandaId: l.comandaId, numero: inteiro(l.numero), mesa: aMesa(l.mesa), nome: String(l.nome ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || null,
      centavos: quantidade === null || preco === null ? null : Math.round(quantidade * preco * 100), item: { produto: produtoDe(l.produtoId, l.variacaoId), nome: oNome(l.nome), quantidade }, sistema: null,
      pedidoId: null, origem: 'pdv', terminalId: l.terminalId, sessoesDoEstorno: [], sessoesDaVenda: l.venda,
    };
  });
  return [...vendas, ...itens];
}

/**
 * De qual turno é o cancelamento. O estorno diz com certeza. Sem ele (a venda paga fora do caixa, o item retirado), é o turno que estava aberto naquela
 * hora: o que recebeu a venda, o do terminal, o único do lugar. Na dúvida entre dois, nenhum: um caso nunca nasce de um palpite.
 */
export function deQualTurno(c: Cancelado, turnos: readonly TurnoLido[]): string | null {
  const daLoja = c.lojaId ? turnos.filter((t) => t.lojaId === c.lojaId) : [];
  const um = (L: readonly TurnoLido[]): string | null => (L.length === 1 ? L[0].id : null);
  if (c.sessoesDoEstorno.length) return c.sessoesDoEstorno.length === 1 ? um(daLoja.filter((t) => t.id === c.sessoesDoEstorno[0])) : null;
  const abertos = daLoja.filter((t) => t.abertaEm <= c.em && (t.fechadaEm === null || t.fechadaEm >= c.em));
  const daVenda = abertos.filter((t) => c.sessoesDaVenda.includes(t.id));
  if (daVenda.length) return um(daVenda);
  const doLugar = abertos.filter((t) => t.origem === c.origem);
  return um(doLugar.filter((t) => t.terminalId !== null && t.terminalId === c.terminalId)) ?? um(doLugar.length ? doLugar : abertos);
}

/** A sangria sem o tipo dito, só quando a loja já tinha tipos para escolher (SG-1). A que foi desfeita, e a que ganhou o tipo depois, não contam. */
export async function lerSangriasSemTipo(ex: Executor, tenantId: string, turnos: readonly string[]): Promise<{ id: string; turnoId: string; em: number; centavos: number }[]> {
  if (!turnos.length) return [];
  return linhas(
    await ex.execute(sql`
      select l.id::text as id, l.sessao_id::text as "turnoId", ${emMs(sql`l.created_at`)} as em, round(l.valor * 100)::float8 as centavos
        from lancamento_caixa l ${juntarTipoDaSangria('l')}
       where l.tenant_id = ${tenantId}::uuid and l.sessao_id = any(${listaPg(turnos)}::uuid[]) and l.tipo = 'saida' and l.categoria = 'sangria' and l.estorno_de is null and ts.id is null
         and exists (select 1 from tipo_sangria x where x.tenant_id = l.tenant_id and x.ativo and x.created_at <= l.created_at)
         and not exists (select 1 from lancamento_caixa e where e.tenant_id = l.tenant_id and e.data >= l.data and e.estorno_de = l.id)
       order by l.created_at, l.id`),
  ).map((l) => ({ id: l.id, turnoId: l.turnoId, em: Number(l.em), centavos: Number(l.centavos) }));
}

// ─── O que o caixa explica ──────────────────────────────────────────────────

const RECLAMOU = ['erro', 'disputa', 'reembolso_99'];
const PEDIU = ['cancelamento', 'cancelamento_99'];
const DIA = 86_400_000;

async function lerItens(ex: Executor, onde: SQL): Promise<(VendaLida & { itens: (ItemLido & { em: number })[] })[]> {
  const L = linhas(
    await ex.execute(sql`
      select c.id::text as id, ${emMs(sql`c.aberta_em`)} as em, coalesce(c.senha, p.numero) as numero, c.mesa,
             (select jsonb_agg(jsonb_build_object('p', ci.produto_id, 'v', ci.variacao_id, 'n', ci.descricao, 'q', ci.quantidade::float8, 'em', ${emMs(sql`ci.created_at`)}) order by ci.created_at, ci.id)
                from comanda_item ci where ci.comanda_id = c.id) as itens
        from comanda c
        left join lateral (select pe.numero from pedido_externo pe where pe.tenant_id = c.tenant_id and pe.comanda_id = c.id order by pe.criado_em desc, pe.id limit 1) p on true
       where ${onde}
       order by c.aberta_em, c.id`),
  );
  return L.map((l) => ({
    id: l.id, em: Number(l.em), numero: inteiro(l.numero), mesa: aMesa(l.mesa),
    itens: ((l.itens ?? []) as any[]).map((i) => ({ produto: produtoDe(i.p, i.v), nome: oNome(i.n), quantidade: Number(i.q), em: Number(i.em) })),
  }));
}

/** O que houve na loja em volta destes cancelamentos: as outras vendas, a impressora que parou, a conversa com o cliente. */
export async function lerOQueHouve(ex: Executor, tenantId: string, loja: LojaNaFoto, C: readonly Cancelado[]): Promise<{ houve: OQueHouve; itens: ReadonlyMap<string, readonly ItemLido[]> }> {
  const [de, ultimo] = [Math.min(...C.map((c) => c.em)), Math.max(...C.map((c) => c.em))];
  const paradas = linhas(
    await ex.execute(sql`
      select ${emMs(sql`i.primeira_em`)} as de, ${emMs(sql`case when i.situacao <> 'aberto' then coalesce(i.fechado_em, i.ultima_em) end`)} as ate from vigia_incidente i
       where i.tenant_id = ${tenantId}::uuid and i.regra = 'impressora_parada' and i.unidade_id = ${loja.id}::uuid and i.primeira_em <= ${instante(ultimo)}
         and (i.situacao = 'aberto' or coalesce(i.fechado_em, i.ultima_em) >= ${instante(de)})
       order by i.primeira_em, i.id`),
  ).map((l) => ({ de: Number(l.de), ate: l.ate === null ? null : Number(l.ate) }));
  const ate = Math.max(ultimo, ...paradas.map((p) => p.ate ?? 0)) + MINUTOS_PARA_EXPLICAR * 60_000;
  const vendas = await lerItens(ex, sql`
    c.tenant_id = ${tenantId}::uuid and c.status <> 'cancelada' and c.updated_at >= ${instante(de - DIA)} and ${A_LOJA('c.unidade_id')} = ${loja.id}
    and exists (select 1 from comanda_item x where x.comanda_id = c.id and x.created_at >= ${instante(de)} and x.created_at <= ${instante(ate)})`);
  const canceladas = await lerItens(ex, sql`c.tenant_id = ${tenantId}::uuid and c.id = any(${listaPg(C.filter((c) => c.oque === 'venda').map((c) => c.id))}::uuid[])`);
  const pedidos = C.flatMap((c) => c.pedidoId ?? []);
  const queixas = new Map<string, { em: number; pediu: boolean }>();
  if (pedidos.length) {
    const L = linhas(
      await ex.execute(sql`
        select a.pedido_id::text as pedido, a.tipo, ${emMs(sql`a.criado_em`)} as em from atendimento_chamado a
         where a.tenant_id = ${tenantId}::uuid and a.atualizado_em >= ${instante(de - DIA)} and a.pedido_id = any(${listaPg(pedidos)}::uuid[]) and a.tipo = any(${listaPg([...RECLAMOU, ...PEDIU])}::text[])
         order by a.criado_em, a.id`),
    );
    for (const l of L) if (!queixas.has(l.pedido)) queixas.set(l.pedido, { em: Number(l.em), pediu: PEDIU.includes(l.tipo) });
  }
  return { houve: { vendas, queixas, paradas, hora: (ms) => loja.relogio.hora(ms) }, itens: new Map(canceladas.map((v) => [v.id, v.itens])) };
}

/** O nome de quem trabalha na empresa, só para o nome do caixa nunca dizer um deles. */
export const lerNomes = async (ex: Executor, tenantId: string): Promise<string[]> =>
  linhas(await ex.execute(sql`select nome from colaborador where tenant_id = ${tenantId}::uuid and nome is not null`)).map((l) => String(l.nome));

// ─── Os casos ───────────────────────────────────────────────────────────────

export interface CasoGravado extends Caso {
  id: string;
  tipo: TipoDoCaso;
  lojaId: string;
  /** O turno. Nunca sai para a tela. */
  sessaoId: string;
  caixa: string;
  linhas: LinhaDoCaso[];
  conversa: Conversa | null;
  toques: Record<string, string>;
  versao: number;
  turnoFechadoEm: number;
  fechadoEm: number | null;
}
/** Os casos inteiros. O que passou de 90 dias é só a contagem do mês, e não está aqui. */
export const lerCasos = async (ex: Executor, tenantId: string, onde: SQL, fim: SQL = sql``): Promise<CasoGravado[]> =>
  linhas(
    await ex.execute(sql`
      select k.id::text as id, k.tipo, k.unidade_id::text as "lojaId", k.sessao_id::text as "sessaoId", k.caixa, k.dia::text as dia, k.iguais, k.linhas, k.conversa, k.toques, k.versao,
             ${emMs(sql`k.turno_fechado_em`)} as "turnoFechadoEm", ${emMs(sql`k.fechado_em`)} as "fechadoEm"
        from caixa_caso k
       where k.tenant_id = ${tenantId}::uuid and k.sessao_id is not null and ${onde}
       order by k.dia desc, k.turno_fechado_em desc, k.id ${fim}`),
  ).map((l) => ({ ...l, versao: Number(l.versao), turnoFechadoEm: Number(l.turnoFechadoEm), fechadoEm: l.fechadoEm === null ? null : Number(l.fechadoEm) }));
