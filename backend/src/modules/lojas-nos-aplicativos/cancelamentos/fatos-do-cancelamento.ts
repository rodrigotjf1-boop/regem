import { sql, type SQL } from 'drizzle-orm';
import { CANAIS_QUE_CONTESTAM, DIAS_DA_LISTA, ENTREGUE_COM_CODIGO, type CanalQueContesta } from '../../../common/contestar-no-aplicativo';
import { paraCentavos } from '../../../util/dinheiro';
import { modoEntrega } from '../../entregador/modo-entrega';
import { linhas, sqlInstante, uuids, type Executor, type Loja } from '../comum';
import { motivoDe, oQueALojaDisse, type Fatos, type Marca } from './contestar';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS CANCELADOS DO iFOOD E DA 99, COMO O REGEM OS GRAVOU: o pedido, a resposta da loja na disputa, o chat do aplicativo e o que a pessoa disse.
// Só leitura. O nome, o telefone, o endereço do cliente e o que ele escreveu nem saem do banco: a prova não precisa deles.

const DIA_MS = 86_400_000;
const HORA_MS = 3_600_000;
const iso = (v: unknown): string | null => {
  const d = v ? new Date(v as string) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
};

/** O começo da lista: 90 dias antes de agora. */
export const desdeQuando = (agora: Date): Date => new Date(agora.getTime() - DIAS_DA_LISTA * DIA_MS);

/** "Cancelado pelo ifood" é o que o Regem grava quando o aviso veio do aplicativo. Qualquer outra coisa, a loja escreveu. */
const DO_APLICATIVO = /^cancelado pel[oa] (ifood|99food)\b/i;

const COLUNAS_DA_MARCA: SQL = sql`
  c.versao, c.motivo_dito, ${sqlInstante(sql`c.largado_em`)} as largado_em, to_char(c.contestado_em, 'YYYY-MM-DD') as contestado_em, c.protocolo, c.resposta, c.resposta_motivo,
  ${sqlInstante(sql`c.respondido_em`)} as respondido_em, to_char(c.voltou_em, 'YYYY-MM-DD') as voltou_em, c.valor_centavos`;
const marcaDe = (l: any): Marca | null =>
  l.versao === null || l.versao === undefined
    ? null
    : {
        versao: Number(l.versao), motivoDito: l.motivo_dito, largadoEm: iso(l.largado_em), contestadoEm: l.contestado_em, protocolo: l.protocolo, resposta: l.resposta, respostaMotivo: l.resposta_motivo,
        respondidoEm: iso(l.respondido_em), voltouEm: l.voltou_em, centavos: l.valor_centavos === null ? null : Number(l.valor_centavos),
      };

/** A resposta da loja ao pedido de cancelamento do cliente. A contraproposta que ele não quis não é aceite nem recusa. */
function disputaDe(l: any): Fatos['disputa'] {
  if (!l.disputa_id) return null;
  const d = l.disputa ?? {};
  const pediuEm = iso(d.criadaEm) ?? iso(l.disputa_em);
  const fim = String(d.fim ?? '').toUpperCase();
  const decisao = String(l.decisao ?? '');
  if (['aceito', 'aceito_automatico', 'proposta_aceita'].includes(decisao) || fim === 'ACCEPTED' || fim === 'ALTERNATIVE_REPLIED') return { pediuEm, fim: 'aceitou', recusouEm: null };
  if (['recusado', 'recusado_automatico'].includes(decisao) || fim === 'REJECTED') return { pediuEm, fim: 'recusou', recusouEm: iso(d.respondeuEm) ?? iso(d.fimEm) };
  return { pediuEm, fim: decisao === 'expirou' || fim === 'EXPIRED' ? 'sem_resposta' : 'outro', recusouEm: null };
}

/**
 * Os cancelados daquelas lojas desde aquele instante, com o que basta para o motivo, o prazo e a situação. O cancelado pela LOJA só interessa se ela
 * escreveu que o cliente não foi achado ou que o pedido veio repetido, ou se alguém já mexeu nele: os outros a loja quis cancelar.
 */
export async function lerCancelados(ex: Executor, tenantId: string, lojas: readonly Loja[], desde: Date, soEste: string | null = null): Promise<Fatos[]> {
  const porId = new Map(lojas.map((l) => [l.id, l]));
  const sozinha = lojas.find((l) => l.sozinha) ?? null;
  const lidos = linhas(
    await ex.execute(sql`
      select pe.id::text as id, coalesce(nullif(btrim(pe.display_id), ''), pe.numero::text, '') as numero, pe.canal, pe.unidade_id::text as loja_id, pe.total, pe.tipo, pe.motivo_cancelamento,
             jsonb_build_object('delivery', jsonb_build_object('deliveredBy', pe.raw #> '{delivery,deliveredBy}'), 'delivery_type', pe.raw -> 'delivery_type', 'fulfillment_mode', pe.raw -> 'fulfillment_mode') as entrega,
             ${sqlInstante(sql`pe.criado_em`)} as entrou_em, ${sqlInstante(sql`pe.confirmado_em`)} as aceito_em, ${sqlInstante(sql`pe.pronto_em`)} as pronto_em, ${sqlInstante(sql`pe.despachado_em`)} as saiu_em,
             ${sqlInstante(sql`pe.entregue_em`)} as entregue_em, ${sqlInstante(sql`pe.cancelado_em`)} as cancelado_em,
             d.id::text as disputa_id, d.decisao, ${sqlInstante(sql`d.criado_em`)} as disputa_em,
             jsonb_build_object('criadaEm', d.detalhe #> '{disputa,criadaEm}', 'respondeuEm', d.detalhe #> '{resposta,em}', 'fim', d.detalhe #> '{encerramento,status}', 'fimEm', d.detalhe #> '{encerramento,em}') as disputa,
             ${COLUNAS_DA_MARCA}
        from pedido_externo pe
        left join aplicativo_contestacao c on c.pedido_id = pe.id and c.tenant_id = pe.tenant_id
        left join lateral (
          select a.id, a.decisao, a.criado_em, a.detalhe from atendimento_chamado a
           where a.pedido_id = pe.id and a.tenant_id = pe.tenant_id and a.tipo in ('disputa', 'cancelamento_99', 'reembolso_99') and a.criado_em <= pe.cancelado_em + interval '10 minutes'
           order by a.criado_em desc, a.id desc limit 1) d on true
       where pe.tenant_id = ${tenantId}::uuid and pe.status = 'cancelado' and pe.canal in ('ifood', '99food') and pe.deleted_at is null
         and pe.cancelado_em >= ${desde.toISOString()}::timestamptz
         and (pe.unidade_id in (${uuids(lojas.map((l) => l.id))})${sozinha ? sql` or pe.unidade_id is null` : sql``})
         ${soEste ? sql`and pe.id = ${soEste}::uuid` : sql``}`),
  );
  return lidos.flatMap((l): Fatos[] => {
    const loja = porId.get(l.loja_id) ?? sozinha;
    if (!loja || !(CANAIS_QUE_CONTESTAM as readonly string[]).includes(l.canal)) return [];
    const quemCancelou = DO_APLICATIVO.test(String(l.motivo_cancelamento ?? '').trim()) ? 'aplicativo' : 'loja';
    const aLojaDisse = quemCancelou === 'loja' ? oQueALojaDisse(l.motivo_cancelamento) : null;
    const marca = marcaDe(l);
    if (quemCancelou === 'loja' && !aLojaDisse && !marca) return [];
    const saiuEm = iso(l.saiu_em);
    const modo = modoEntrega({ tipo: l.tipo, canal: l.canal, raw: l.entrega });
    return [
      {
        pedidoId: l.id, numero: l.numero, canal: l.canal as CanalQueContesta, lojaId: loja.id, loja: loja.nome, fuso: loja.fuso, centavos: paraCentavos(l.total), entrouEm: iso(l.entrou_em) ?? iso(l.cancelado_em)!,
        aceitoEm: iso(l.aceito_em), prontoEm: iso(l.pronto_em), saiuEm, levou: !saiuEm || modo === 'retirada' ? null : modo === 'logistica_canal' ? 'aplicativo' : 'loja', entregueEm: iso(l.entregue_em), comCodigo: false,
        canceladoEm: iso(l.cancelado_em)!, quemCancelou, aLojaDisse, disputa: disputaDe(l), chegandoEm: null, chat: null, gemeo: null, atendeu: null, marca,
      },
    ];
  });
}

/** O que a loja contestou desde aquele dia, com o pedido ainda na lista ou não. */
export async function lerMarcas(ex: Executor, tenantId: string, lojas: readonly Loja[], desde: string): Promise<Marca[]> {
  const r = await ex.execute(sql`
    select ${COLUNAS_DA_MARCA} from aplicativo_contestacao c
     where c.tenant_id = ${tenantId}::uuid and c.unidade_id in (${uuids(lojas.map((l) => l.id))}) and c.contestado_em >= ${desde}::date`);
  return linhas(r).map((l) => marcaDe(l)!);
}

/** Um cancelado com tudo o que a prova usa: o chat, o código do cliente, o outro pedido igual e o que a loja atendeu naquela hora. */
export async function lerUm(ex: Executor, tenantId: string, lojas: readonly Loja[], id: string, desde: Date): Promise<Fatos | null> {
  const [f] = await lerCancelados(ex, tenantId, lojas, desde, id);
  if (!f) return null;
  const conversa = await lerOChat(ex, tenantId, f);
  const comCodigo = await clienteDeuOCodigo(ex, tenantId, f);
  const gemeo = await lerOGemeo(ex, tenantId, f);
  const inteiro: Fatos = { ...f, ...conversa, comCodigo, gemeo };
  // Só o cancelamento que diz "loja fechada" precisa mostrar que ela estava atendendo.
  return motivoDe(inteiro) === 'logistica' ? { ...inteiro, atendeu: await oQueAtendeu(ex, tenantId, f, lojas) } : inteiro;
}

/**
 * As mensagens da loja que saíram de verdade, depois que o pedido saiu e depois da última fala do cliente: se ele respondeu, não vale dizer que
 * ficou sem resposta. A `entrada` com autor `loja` é o que alguém escreveu no próprio aplicativo.
 */
async function lerOChat(ex: Executor, tenantId: string, f: Fatos): Promise<Pick<Fatos, 'chat' | 'chegandoEm'>> {
  if (!f.saiuEm) return { chat: null, chegandoEm: null };
  const [l] = linhas(
    await ex.execute(sql`
      with m as (
        select direcao, autor, motivo, estado, coalesce(enviado_em, criado_em) as em from chat_plataforma_msg
         where tenant_id = ${tenantId}::uuid and pedido_id = ${f.pedidoId}::uuid and canal = ${f.canal} and coalesce(enviado_em, criado_em) between ${f.saiuEm}::timestamptz and ${f.canceladoEm}::timestamptz
      ), dele as (select max(em) as em from m where autor = 'cliente'),
      nossas as (
        select em from m where ((direcao = 'saida' and estado = 'enviada' and autor in ('robo', 'equipe')) or (direcao = 'entrada' and autor = 'loja')) and em > coalesce((select em from dele), '-infinity'::timestamptz)
      )
      select (select count(*)::int from nossas) as quantas, (select ${sqlInstante(sql`min(em)`)} from nossas) as de, (select ${sqlInstante(sql`max(em)`)} from nossas) as ate,
             (select ${sqlInstante(sql`min(em)`)} from m where motivo = 'chegando' and direcao = 'saida' and estado = 'enviada') as chegando_em`),
  );
  const de = iso(l?.de);
  const ate = iso(l?.ate);
  return { chat: l?.quantas && de && ate ? { quantas: Number(l.quantas), de, ate } : null, chegandoEm: iso(l?.chegando_em) };
}

/** O aplicativo aceitou o código que o cliente deu ao entregador: a entrega confirmada com ele (`delivery.service.ts`) deixa isso na trilha, sem o código. */
async function clienteDeuOCodigo(ex: Executor, tenantId: string, f: Fatos): Promise<boolean> {
  if (!f.entregueEm) return false;
  const em = new Date(f.entregueEm).getTime();
  const r = await ex.execute(sql`
    select 1 from audit_log
     where tenant_id = ${tenantId}::uuid and created_at between ${new Date(em - HORA_MS).toISOString()}::timestamptz and ${new Date(em + HORA_MS).toISOString()}::timestamptz
       and acao = ${ENTREGUE_COM_CODIGO} and entidade_id = ${f.pedidoId}::uuid limit 1`);
  return linhas(r).length > 0;
}

/** O outro dos dois pedidos iguais, o que a loja fez: o Regem marca o repetido quando ele entra (`pedido-repetido`). */
async function lerOGemeo(ex: Executor, tenantId: string, f: Fatos): Promise<Fatos['gemeo']> {
  const [g] = linhas(
    await ex.execute(sql`
      select coalesce(nullif(btrim(g.display_id), ''), g.numero::text, '') as numero, ${sqlInstante(sql`g.criado_em`)} as entrou_em, ${sqlInstante(sql`g.pronto_em`)} as pronto_em, ${sqlInstante(sql`g.entregue_em`)} as entregue_em
        from pedido_externo g
       where g.tenant_id = ${tenantId}::uuid and g.status <> 'cancelado' and g.deleted_at is null
         and (g.id = (select repetido_de from pedido_externo where id = ${f.pedidoId}::uuid and tenant_id = ${tenantId}::uuid) or g.repetido_de = ${f.pedidoId}::uuid)
       order by g.criado_em, g.id limit 1`),
  );
  return g?.numero ? { numero: g.numero, entrouEm: iso(g.entrou_em)!, prontoEm: iso(g.pronto_em), entregueEm: iso(g.entregue_em) } : null;
}

/** Quantos pedidos a loja abriu na hora do cancelamento, sem este. O fuso das lojas é de hora cheia: a hora do relógio é a do UTC. */
async function oQueAtendeu(ex: Executor, tenantId: string, f: Fatos, lojas: readonly Loja[]): Promise<Fatos['atendeu']> {
  const de = new Date(Math.floor(new Date(f.canceladoEm).getTime() / HORA_MS) * HORA_MS).toISOString();
  const ate = new Date(new Date(de).getTime() + HORA_MS).toISOString();
  const sozinha = lojas.some((l) => l.sozinha);
  const [l] = linhas(
    await ex.execute(sql`
      select count(*)::int as n from comanda c
       where c.tenant_id = ${tenantId}::uuid and c.status <> 'cancelada' and c.aberta_em >= ${de}::timestamptz and c.aberta_em < ${ate}::timestamptz
         and (c.unidade_id = ${f.lojaId}::uuid${sozinha ? sql` or c.unidade_id is null` : sql``})
         and not exists (select 1 from pedido_externo pe where pe.id = ${f.pedidoId}::uuid and pe.comanda_id = c.id)`),
  );
  return Number(l?.n) ? { quantos: Number(l.n), de, ate } : null;
}
