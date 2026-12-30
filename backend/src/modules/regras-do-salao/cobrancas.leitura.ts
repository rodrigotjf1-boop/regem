import { sql } from 'drizzle-orm';
import { MOTIVO_NA_TRILHA } from '../../common/aviso-da-conta';
import { somarDias } from '../../common/data';
import { gorjetaComanda } from '../../common/faturamento';
import { PREFIXO_TOTEM } from '../../common/senha-origem';
import { comandaDaLojaConta } from '../../common/vendas-que-contam';
import type { LojaNoSalao } from './base-do-salao.service';
import {
  cobrancasDaLoja, DIAS_DA_CONTA, PLACAS, regraDaCobranca, TIPOS_DE_COBRANCA, type Cobranca, type ContaFechada, type Decidida, type LinhaDaConta, type ParaConferir,
} from './contas-do-salao';
import { noitesEntre } from './noite.leitura';
import { precosDasFotos, type PrecosDoPapel } from './papel-da-porta';
import { ehCerta } from './regra-daqui';
import { emMicros, linhas, listaPg, type Executor } from './salao.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CONTAS DOS ÚLTIMOS 30 DIAS, lidas do banco para `cobrancasDaLoja`. Só lê. Vêm só as que a conta pode usar: a do balcão com os 10%, a que
// tem um item marcado pela loja, a que cobrou mais do que a lista da porta, e a das mesas. A venda de aplicativo não entra: a conta é dele.

/** O dia do turno começa às 05:00. */
const COMECO_DO_TURNO = '05:00';
/** A venda paga na hora abre e fecha junto. */
const SEGUNDOS_DO_BALCAO = 60;
const A_LISTA_DA_PORTA = PLACAS.find((p) => p.folha === 'porta')!.id;

export interface CobrancasLidas {
  loja: LojaNoSalao;
  cobrancas: Cobranca[];
  /** As contas dos casos, para a gaveta dizer a hora e a mesa. */
  contas: ReadonlyMap<string, ContaFechada>;
}

/** O que a foto da porta dizia, no tempo: a lista vale até a foto seguinte. */
interface NaPorta {
  em: string;
  precos: PrecosDoPapel;
}

/** As fotos da lista da porta: a que valia no começo dos 30 dias e as que vieram depois. A que alguém tirou nunca valeu. */
async function listasDaPorta(ex: Executor, tenantId: string, lojas: readonly { id: string; desde: string }[]): Promise<Map<string, NaPorta[]>> {
  const fotos = linhas(
    await ex.execute(sql`
      with l as (select * from jsonb_to_recordset(${JSON.stringify(lojas)}::jsonb) as l(id uuid, desde timestamptz)),
           f as (select f.id, f.unidade_id, f.criado_em, l.desde from l join salao_placa_foto f on f.tenant_id = ${tenantId}::uuid and f.unidade_id = l.id and f.placa = ${A_LISTA_DA_PORTA} and f.tirada_em is null)
      select f.id::text as id, f.unidade_id::text as loja, ${emMicros(sql`f.criado_em`)} as em
        from f where f.criado_em >= coalesce((select max(g.criado_em) from f g where g.unidade_id = f.unidade_id and g.criado_em <= g.desde), '-infinity'::timestamptz)
       order by f.unidade_id, f.criado_em, f.id`),
  );
  const papeis = await precosDasFotos(ex, tenantId, fotos.map((f) => ({ id: String(f.id), folha: 'porta' as const, em: String(f.em) })));
  const saida = new Map<string, NaPorta[]>();
  for (const f of fotos) saida.set(f.loja, [...(saida.get(f.loja) ?? []), { em: String(f.em), precos: papeis.get(f.id) ?? new Map() }]);
  return saida;
}
/** O preço que a foto da porta mostrava naquele instante. Nulo: não havia foto, ou ela não mostra o item. */
const precoNaHora = (listas: readonly NaPorta[]) => (chave: string, fechadaEm: string): number | null => {
  let vale: NaPorta | null = null;
  for (const l of listas) if (l.em <= fechadaEm) vale = l;
  return vale?.precos.get(chave) ?? null;
};

/** As linhas que interessam: o item marcado, em qualquer preço, e o da lista da porta, quando a conta cobrou mais do que ela. */
interface QueInteressa {
  loja: string;
  produto: string;
  variacao: string | null;
  menor: number | null;
}
function asQueInteressam(loja: LojaNoSalao, listas: readonly NaPorta[]): QueInteressa[] {
  const menor = new Map<string, number>();
  for (const { precos } of listas) for (const [chave, c] of precos) menor.set(chave, Math.min(c, menor.get(chave) ?? c));
  return [
    ...loja.config.itens.map((i) => ({ loja: loja.id, produto: i.id, variacao: null, menor: null })),
    ...[...menor].map(([chave, c]) => {
      const [, produto, variacao] = chave.split(':');
      return { loja: loja.id, produto, variacao: variacao ?? null, menor: c };
    }),
  ];
}

const certas = (loja: LojaNoSalao) => new Set(TIPOS_DE_COBRANCA.filter((t) => ehCerta(loja.regra(regraDaCobranca(t)))));

async function asContas(
  ex: Executor, tenantId: string, lojas: readonly LojaNoSalao[], desde: ReadonlyMap<string, string>, interessam: readonly QueInteressa[], comMesas: ReadonlySet<string>,
): Promise<Map<string, ContaFechada[]>> {
  const pedidas = lojas.map((l) => ({ id: l.id, desde: desde.get(l.id), mesas: comMesas.has(l.id) }));
  const menor = [...desde.values()].reduce((a, b) => (b < a ? b : a));
  const lidas = linhas(
    await ex.execute(sql`
      with l as (select * from jsonb_to_recordset(${JSON.stringify(pedidas)}::jsonb) as l(id uuid, desde timestamptz, mesas boolean)),
           q as (select * from jsonb_to_recordset(${JSON.stringify(interessam)}::jsonb) as q(loja uuid, produto uuid, variacao uuid, menor int)),
           -- A venda sem loja no cadastro, numa empresa de uma loja só, é dela.
           unica as (select case when count(*) = 1 then (array_agg(u.id))[1] end as id from unidade u where u.tenant_id = ${tenantId}::uuid and u.deleted_at is null),
           ct as materialized (
             select c.id, l.id as loja, l.mesas, c.fechada_em, nullif(btrim(coalesce(c.mesa, '')), '') as mesa,
                    -- "Comer aqui" pode ter serviço de mesa mesmo sem o número dela: não é balcão.
                    (c.mesa_id is null and btrim(coalesce(c.mesa, '')) = '' and coalesce(c.consumo, '') <> 'local' and coalesce(c.senha_prefixo, '') <> ${PREFIXO_TOTEM}
                      and c.fechada_em - c.aberta_em < make_interval(secs => ${SEGUNDOS_DO_BALCAO}::int)) as balcao,
                    round(${gorjetaComanda('c')} * 100)::int as servico
               from comanda c cross join unica join l on l.id = coalesce(c.unidade_id, unica.id)
              where ${comandaDaLojaConta({ tenantId, unidade: null, periodo: (col) => sql`${sql.raw(col)} >= ${menor}::timestamptz` })} and c.fechada_em >= l.desde)
      select ct.id::text as id, ct.loja::text as loja, ${emMicros(sql`ct.fechada_em`)} as em, ct.mesa, ct.balcao, ct.servico, i.linhas
        from ct cross join lateral (
          select jsonb_agg(jsonb_build_object('produtoId', i.produto_id, 'variacaoId', i.variacao_id, 'descricao', i.descricao, 'quantidade', i.quantidade, 'precoUnitario', i.preco_unitario,
                   -- Uma linha por vez escolhida: a quantidade dela é a do estoque, e não multiplica o preço.
                   'escolhas', (select sum(e.preco_delta) from comanda_item_complemento e where e.comanda_item_id = i.id and e.tenant_id = i.tenant_id)) order by i.created_at, i.id) as linhas
            from comanda_item i
           where i.comanda_id = ct.id and i.tenant_id = ${tenantId}::uuid
             and ((ct.mesas and ct.mesa is not null) or exists (
               select 1 from q where q.loja = ct.loja and q.produto = i.produto_id and (q.menor is null or (q.variacao is not distinct from i.variacao_id and round(i.preco_unitario * 100) > q.menor))))) i
       where i.linhas is not null or (ct.balcao and ct.servico > 0) or (ct.mesas and ct.mesa is not null)`),
  );
  const saida = new Map<string, ContaFechada[]>(lojas.map((l) => [l.id, []]));
  const relogio = new Map(lojas.map((l) => [l.id, l.relogio]));
  for (const c of lidas) {
    const r = relogio.get(c.loja)!;
    const ms = Date.parse(c.em);
    saida.get(c.loja)!.push({
      id: String(c.id), noite: r.turno(ms), dia: r.dia(ms), fechadaEm: String(c.em), hora: r.hora(ms), mesa: c.mesa ?? null, balcao: c.balcao === true, servico: Number(c.servico), motivos: [],
      linhas: (c.linhas ?? []) as LinhaDaConta[],
    });
  }
  return saida;
}

/** Os motivos de quem viu o aviso e seguiu, só das contas pedidas. A loja os grava na trilha, que sobe com o sync. */
async function osMotivos(ex: Executor, tenantId: string, contas: readonly ContaFechada[], desde: string): Promise<void> {
  if (!contas.length) return;
  const porConta = new Map(contas.map((c) => [c.id, c]));
  const lidos = linhas(
    await ex.execute(sql`
      select entidade_id::text as conta, detalhe->>'cobranca' as cobranca, detalhe->>'motivo' as motivo from audit_log
       where tenant_id = ${tenantId}::uuid and created_at >= ${desde}::timestamptz - interval '2 days' and acao = ${MOTIVO_NA_TRILHA} and entidade_id = any(${listaPg([...porConta.keys()])}::uuid[])
       order by created_at, id`),
  );
  for (const m of lidos) if (m.cobranca && m.motivo) porConta.get(String(m.conta))?.motivos.push({ cobranca: String(m.cobranca), motivo: String(m.motivo) });
}

/** A decisão que vale para cada caso: a mais nova que ninguém desfez. */
async function asDecisoes(ex: Executor, tenantId: string, lojas: readonly string[]): Promise<Map<string, Decidida[]>> {
  const lidas = linhas(
    await ex.execute(sql`
      select distinct on (d.unidade_id, d.tipo, d.chave) d.id::text as id, d.unidade_id::text as loja, d.tipo, d.chave, d.situacao, d.motivo, d.nome, ${emMicros(sql`d.ate`)} as ate,
             ${emMicros(sql`d.criado_em`)} as em, d.por_nome as "porNome"
        from salao_cobranca d where d.tenant_id = ${tenantId}::uuid and d.unidade_id = any(${listaPg(lojas)}::uuid[]) and d.desfeita_em is null
       order by d.unidade_id, d.tipo, d.chave, d.ordem desc`),
  );
  const saida = new Map<string, Decidida[]>();
  for (const { loja, ...d } of lidas as any[]) saida.set(loja, [...(saida.get(loja) ?? []), d as Decidida]);
  return saida;
}

/** O nome de agora de cada item marcado, e se a loja ainda o vende. */
async function osMarcados(ex: Executor, tenantId: string, lojas: readonly LojaNoSalao[]): Promise<Map<string, { nome: string; aVenda: boolean; lojaId: string | null }>> {
  const ids = [...new Set(lojas.flatMap((l) => l.config.itens.map((i) => i.id)))];
  if (!ids.length) return new Map();
  const lidos = linhas(
    await ex.execute(sql`
      select p.id::text as id, p.nome, p.unidade_id::text as loja, (p.deleted_at is null and coalesce(p.ativo, true)) as "aVenda"
        from produto p where p.tenant_id = ${tenantId}::uuid and p.id = any(${listaPg(ids)}::uuid[])`),
  );
  return new Map(lidos.map((p) => [String(p.id), { nome: String(p.nome), aVenda: p.aVenda === true, lojaId: (p.loja as string | null) ?? null }]));
}
const itensDaLoja = (loja: LojaNoSalao, marcados: Awaited<ReturnType<typeof osMarcados>>): ParaConferir['itens'] =>
  loja.config.itens.flatMap((i) => {
    const p = marcados.get(i.id);
    return p ? [{ id: i.id, marca: i.tipo, nome: p.nome, aVenda: p.aVenda && (!p.lojaId || p.lojaId === loja.id) }] : [];
  });

/** As cobranças de cada loja que já contou o que faz, com as contas delas. */
export async function lerCobrancas(ex: Executor, tenantId: string, todas: readonly LojaNoSalao[]): Promise<CobrancasLidas[]> {
  const lojas = todas.filter((l) => l.config.respostas);
  if (!lojas.length) return [];
  const ids = lojas.map((l) => l.id);
  const desde = new Map(lojas.map((l) => [l.id, new Date(l.relogio.instante(somarDias(l.noite, -DIAS_DA_CONTA), COMECO_DO_TURNO)).toISOString()]));
  const regras = new Map(lojas.map((l) => [l.id, certas(l)]));
  const portas = await listasDaPorta(ex, tenantId, lojas.filter((l) => regras.get(l.id)!.has('precos')).map((l) => ({ id: l.id, desde: desde.get(l.id)! })));
  const interessam = lojas.flatMap((l) => asQueInteressam(l, portas.get(l.id) ?? []));
  const contas = await asContas(ex, tenantId, lojas, desde, interessam, new Set(ids.filter((id) => regras.get(id)!.has('sem_pedir'))));
  const noites = await noitesEntre(
    ex, tenantId, ids, somarDias(lojas.reduce((d, l) => (l.noite < d ? l.noite : d), lojas[0].noite), -DIAS_DA_CONTA), lojas.reduce((d, l) => (l.noite > d ? l.noite : d), lojas[0].noite), true,
  );
  const decisoes = await asDecisoes(ex, tenantId, ids);
  const marcados = await osMarcados(ex, tenantId, lojas);
  const paraConferir = lojas.map((loja): { loja: LojaNoSalao; p: ParaConferir } => {
    const dela = noites.filter((n) => n.lojaId === loja.id);
    const comShow = new Set(dela.filter((n) => !n.desmarcada).map((n) => n.dia));
    return {
      loja,
      p: {
        contas: contas.get(loja.id)!, itens: itensDaLoja(loja, marcados), noitesComShow: comShow, noitesSemShow: new Set(dela.filter((n) => n.naoTeve && !comShow.has(n.dia)).map((n) => n.dia)),
        precoNaPorta: precoNaHora(portas.get(loja.id) ?? []), comRegra: regras.get(loja.id)!, decididas: decisoes.get(loja.id) ?? [], hoje: loja.noite,
      },
    };
  });
  // O motivo só muda o caso do couvert sem show: nas outras contas ninguém o lê.
  const semShow = paraConferir.flatMap(({ p }) => {
    const couvert = new Set(p.itens.filter((i) => i.marca === 'couvert').map((i) => i.id));
    return couvert.size ? p.contas.filter((c) => !p.noitesComShow.has(c.noite) && c.linhas.some((l) => l.produtoId && couvert.has(l.produtoId))) : [];
  });
  await osMotivos(ex, tenantId, semShow, [...desde.values()].reduce((a, b) => (b < a ? b : a)));
  return paraConferir.map(({ loja, p }) => ({ loja, cobrancas: cobrancasDaLoja(p), contas: new Map(p.contas.map((c) => [c.id, c])) }));
}
