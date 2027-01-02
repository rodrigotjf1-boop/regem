import { BadRequestException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { sqlUnidadeOuRede } from '../../common/filtro-unidade';
import { INICIO_DO_EXPEDIENTE_SQL } from '../../common/expediente';
import { codigoDoCanal, rotuloDoCanal } from '../../common/via-do-pedido';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS CUPONS DO BALCÃO (pedido do dono, 02/01/2027: "cupons do balcão está aparecendo de delivery junto e quando as senhas são as mesmas
// no filtro abre a primeira que encontra. No balcão só os pedidos balcão e retirada"). PDV · Balcão › Cupons e o "Buscar / cancelar
// cupom" mostram a venda do balcão, da mesa, do totem e a RETIRADA (que o balcão entrega e cobra); a venda de pedido de ENTREGA está em
// Delivery › Cupons. Quem separa é o TIPO do pedido ligado à venda, nunca a letra da senha: a retirada também sai com a letra D.

/** De onde a venda é, como a tela a chama. */
export type OrigemDoCupom = 'mesa' | 'balcao' | 'retirada' | 'totem';

export interface CupomDoBalcao {
  id: string;
  senha: number | null;
  senhaPrefixo: string | null;
  mesa: string | null;
  status: string;
  total: string;
  forma: string | null;
  fechadaEm: string | null;
  canceladaEm: string | null;
  abertaEm: string;
  motivoCancelamento: string | null;
  cancelamentoPedidoEm: string | null;
  equipamentoNome: string | null;
  origem: OrigemDoCupom;
  /** Na retirada: o canal ("iFood") e o número que o cliente recebeu do aplicativo. */
  canal: string | null;
  pedidoNumero: string | null;
  /** Deste expediente ou do anterior (das 6h às 6h). */
  recente: boolean;
}

/** De onde a venda é, pela mesa, pela série da senha e pelo tipo do pedido de canal dela (sem pedido = do balcão). */
export function origemDaVenda(c: { mesa?: unknown; senhaPrefixo?: unknown }, tipoDoPedido?: unknown): OrigemDoCupom | 'delivery' {
  if (c.mesa) return 'mesa';
  if (c.senhaPrefixo === 'T') return 'totem';
  if (tipoDoPedido == null) return 'balcao';
  return String(tipoDoPedido).toLowerCase() === 'retirada' ? 'retirada' : 'delivery';
}

/** A senha digitada: só o número ("42") ou com a letra da série ("B42", "B-42", "b 42"). */
export type SenhaDigitada = { serie: string | null; numero: number; digitos: string };

export function lerSenhaDigitada(texto: unknown): SenhaDigitada {
  const m = typeof texto === 'string' || typeof texto === 'number' ? /^#?([a-z])?-?(\d{1,9})$/i.exec(String(texto).replace(/\s+/g, '')) : null;
  if (!m) throw new BadRequestException('Digite a senha do cupom: só o número (42) ou com a letra (B-42).');
  return { serie: m[1] ? m[1].toUpperCase() : null, numero: Number(m[2]), digitos: m[2] };
}

/** Quantos cupons a busca devolve; sem nenhum recente, só os mais novos dos dias anteriores. */
const DA_BUSCA = 20;

const pedidoDaVenda = (cond: SQL): SQL => sql`exists (select 1 from pedido_externo x where x.tenant_id = c.tenant_id and x.comanda_id = c.id ${cond})`;

/**
 * A venda é do balcão? Fora a de pedido de entrega. O pedido do totem fica (a venda dele é do balcão, com qualquer tipo gravado). A
 * senha D sem pedido nenhum é sobra de um pedido de canal refeito: também fora.
 */
const DO_BALCAO: SQL = sql`not ${pedidoDaVenda(
  sql`and coalesce(nullif(lower(x.tipo), ''), 'entrega') = 'entrega' and lower(coalesce(x.canal, '')) not in ('totem', 'gogem')`,
)} and (c.senha_prefixo is distinct from 'D' or ${pedidoDaVenda(sql``)})`;

async function ler(db: any, tenantId: string, unidadeId: string | null, cond: SQL, limite: number): Promise<CupomDoBalcao[]> {
  const r: any = await db.execute(sql`
    with ultimas as (
      select c.id, coalesce(c.fechada_em, c.aberta_em) as quando
        from comanda c
       where c.tenant_id = ${tenantId} and c.status in ('fechada', 'cancelada', 'falha')
         ${sqlUnidadeOuRede('c.unidade_id', unidadeId)} and ${DO_BALCAO} ${cond}
       order by quando desc, c.id desc
       limit ${limite}
    )
    select c.id, c.senha, c.senha_prefixo as "senhaPrefixo", c.mesa, c.status, c.total, c.forma,
           c.fechada_em as "fechadaEm", c.cancelada_em as "canceladaEm", c.aberta_em as "abertaEm",
           c.motivo_cancelamento as "motivoCancelamento", c.cancelamento_pedido_em as "cancelamentoPedidoEm",
           e.nome as "equipamentoNome", pe.canal as pedido_canal, pe.tipo as pedido_tipo, pe.display_id as pedido_codigo, pe.numero as pedido_numero,
           u.quando >= ${INICIO_DO_EXPEDIENTE_SQL} - interval '1 day' as recente
      from ultimas u
      join comanda c on c.id = u.id
      left join equipamento e on e.id = c.origem_equipamento_id and e.tenant_id = c.tenant_id
      left join lateral (
        select x.canal, x.tipo, x.display_id, x.numero from pedido_externo x
         where x.tenant_id = c.tenant_id and x.comanda_id = c.id
         order by x.criado_em desc limit 1
      ) pe on true
     order by u.quando desc, c.id desc`);
  return ((r.rows ?? r) as any[]).map(({ pedido_canal, pedido_tipo, pedido_codigo, pedido_numero, ...c }) => {
    const doTotem = c.senhaPrefixo === 'T' || ['totem', 'gogem'].includes(String(pedido_canal ?? '').toLowerCase());
    const origem: OrigemDoCupom = c.mesa ? 'mesa' : doTotem ? 'totem' : String(pedido_tipo ?? '').toLowerCase() === 'retirada' ? 'retirada' : 'balcao';
    const daRetirada = origem === 'retirada';
    return {
      ...c,
      senha: c.senha == null ? null : Number(c.senha),
      origem,
      canal: daRetirada ? rotuloDoCanal(String(pedido_canal ?? '')) || null : null,
      // O pedido do Regem tem um número só, que já é a senha: não se repete.
      pedidoNumero: daRetirada ? codigoDoCanal(pedido_canal, pedido_codigo, pedido_numero) : null,
      recente: c.recente === true,
    };
  });
}

/** As últimas vendas do balcão da loja em uso (sem loja = a empresa toda), da mais nova para a mais antiga. */
export const ultimosCuponsDoBalcao = (db: any, tenantId: string, unidadeId: string | null, limite = 50): Promise<CupomDoBalcao[]> =>
  ler(db, tenantId, unidadeId, sql``, limite);

/**
 * TODAS as vendas do balcão com a senha digitada, a mais nova primeiro. A senha recomeça a cada expediente, e sem a letra a 42 do balcão,
 * a do totem e a da retirada respondem juntas: quem escolhe é a pessoa, pela hora, pela origem e pelo valor. Só o número também acha a
 * retirada pelo número que o cliente recebeu do aplicativo.
 */
export function buscarCuponsDoBalcao(db: any, tenantId: string, unidadeId: string | null, digitada: unknown): Promise<CupomDoBalcao[]> {
  const { serie, numero, digitos } = lerSenhaDigitada(digitada);
  const pelaSenha = sql`c.senha = ${numero} ${serie ? sql`and c.senha_prefixo = ${serie}` : sql``}`;
  const cond = serie
    ? sql`and ${pelaSenha}`
    : sql`and ((${pelaSenha}) or ${pedidoDaVenda(sql`and ltrim(x.display_id, '#') = ${digitos}`)})`;
  return ler(db, tenantId, unidadeId, cond, DA_BUSCA);
}
