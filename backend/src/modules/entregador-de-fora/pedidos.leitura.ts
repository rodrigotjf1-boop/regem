import { sql, type SQL } from 'drizzle-orm';
import { grupoDoCanal } from '../../common/grupo-do-canal';
import { pedidoAgendadoSql } from '../../common/promessa-do-canal';
import { centavosDevidosNaPorta, nadaAReceberNaPorta } from '../delivery/valor-na-porta';
import { sqlSemLogisticaDoCanal } from '../entregador/modo-entrega';
import { pedidoSemTravaSql } from '../pedido-trava/pedido-trava.service';
import { numeroDoPedido } from './banco';
import { dataDe, linhas, type Executor } from './comum';
import type { Destino } from './corpo-do-ifood';

/** Há quanto tempo o pedido ficou pronto: mais que isto não é mais do turno, e ninguém o esqueceu para o de fora levar. */
export const HORAS_DO_PRONTO = 12;
/** A lista de uma loja numa noite cheia cabe com folga. */
const NO_MAXIMO = 60;

/** Um pedido como as contas precisam. O `destino` nunca vai para a tela: sai daqui só para o mapa e para o serviço de entrega. */
export type PedidoLido = {
  id: string;
  lojaId: string | null;
  numero: string | null;
  canal: string;
  bairro: string | null;
  status: string;
  prontoEm: Date | null;
  entregador: { id: string; nome: string | null } | null;
  /** Centavos que faltam na porta; nulo = nada a receber. */
  receber: number | null;
  forma: string | null;
  /** O que o cliente pagou de taxa de entrega. */
  taxaCentavos: number;
  /** Nasceu no Regem (cardápio, atendente, pedido à mão). Os outros a loja entrega, e nunca vão com o de fora. */
  daCasa: boolean;
  agendado: boolean;
  logisticaDoCanal: boolean;
  travado: boolean;
  destino: Omit<Destino, 'lat' | 'lng'>;
};

/** O pedido pronto, ou o que voltou com o entregador de fora e espera outro. `p` é o pedido. */
const PRECISA_DE_QUEM_LEVE = sql`(
  p.status = 'pronto'
  or (p.status = 'despachado' and p.entregador_id is null
      and (select c.voltou_em from entrega_fora_corrida_pedido cp join entrega_fora_corrida c on c.id = cp.corrida_id and c.tenant_id = cp.tenant_id
            where cp.tenant_id = p.tenant_id and cp.pedido_id = p.id order by c.pediu_em desc, c.id limit 1) is not null))`;

/** Os pedidos prontos de uma loja, do mais antigo ao mais novo: sem o agendado, sem o que a plataforma leva e sem a retirada. */
export const prontosDaLoja = (tenantId: string, loja: { id: string; sozinha: boolean }, agora: Date): SQL => sql`
  p.tenant_id = ${tenantId}::uuid and p.deleted_at is null and p.tipo = 'entrega' and ${PRECISA_DE_QUEM_LEVE}
  and (p.unidade_id = ${loja.id}::uuid or (p.unidade_id is null and ${loja.sozinha}))
  and p.pronto_em > ${agora.toISOString()}::timestamptz - make_interval(hours => ${HORAS_DO_PRONTO}::int)
  and ${sqlSemLogisticaDoCanal('p')} and not ${pedidoAgendadoSql('p')}`;

/** Os pedidos de um filtro (constante do código, sobre `p`). Dentro da transação, com o pedido já travado, `ex` é ela. */
export async function lerPedidos(ex: Executor, filtro: SQL): Promise<PedidoLido[]> {
  const lidos = linhas(
    await ex.execute(sql`
      select p.id::text as id, p.unidade_id::text as loja, p.numero, p.display_id, p.canal, p.status, p.pronto_em, p.entregador_id::text as entregador_id, p.entregador_nome,
             p.total, p.taxa_entrega, p.desconto, p.descontos, p.pago, p.pagamentos, p.status_pagamento, p.sinal_valor, p.sinal_status, p.forma_pagamento,
             ${pedidoAgendadoSql('p')} as agendado, not ${sqlSemLogisticaDoCanal('p')} as do_canal, not ${pedidoSemTravaSql('p', 'sair')} as travado,
             p.cliente_nome, p.cliente_telefone, p.endereco_rua, p.endereco_numero, p.endereco_referencia, p.endereco_bairro,
             coalesce(nullif(p.endereco_cep, ''), e.cep) as cep, e.complemento,
             coalesce(nullif(p.endereco_cidade, ''), e.cidade, l.end_cidade) as cidade, coalesce(nullif(p.endereco_uf, ''), l.end_estado) as uf
        from pedido_externo p
        -- O endereço guardado do cliente que é este do pedido: o pedido do cardápio não grava o CEP, a cidade nem o complemento.
        left join lateral (
          select nullif(ce.cep, '') as cep, nullif(ce.complemento, '') as complemento, nullif(ce.cidade, '') as cidade
            from cliente_endereco ce
           where ce.tenant_id = p.tenant_id and ce.cliente_id = p.cliente_id and coalesce(p.endereco_rua, '') <> ''
             and lower(trim(ce.logradouro)) = lower(trim(p.endereco_rua)) and trim(coalesce(ce.numero, '')) = trim(coalesce(p.endereco_numero, ''))
           order by (nullif(ce.cep, '') is null), ce.criado_em desc, ce.id limit 1
        ) e on true
        -- A cidade da loja, como no mapa do rastreio: a da loja; sem ela, a da empresa inteira.
        left join lateral (
          select nullif(trim(cc.end_cidade), '') as end_cidade, nullif(trim(cc.end_estado), '') as end_estado
            from cardapio_config cc
           where cc.tenant_id = p.tenant_id and (cc.unidade_id = p.unidade_id or cc.unidade_id is null)
           order by (cc.unidade_id is null), (nullif(trim(cc.end_cidade), '') is null) limit 1
        ) l on true
       where ${filtro}
       order by p.pronto_em, p.criado_em, p.id
       limit ${NO_MAXIMO}`),
  );
  return lidos.map((l): PedidoLido => ({
    id: l.id, lojaId: l.loja ?? null, numero: numeroDoPedido(l.numero, l.display_id), canal: String(l.canal ?? ''), bairro: l.endereco_bairro ?? null, status: String(l.status),
    prontoEm: dataDe(l.pronto_em), entregador: l.entregador_id ? { id: l.entregador_id, nome: l.entregador_nome ?? null } : null,
    receber: nadaAReceberNaPorta(l) ? null : centavosDevidosNaPorta(l.total, l.pagamentos, l), forma: l.forma_pagamento ?? null,
    taxaCentavos: Math.max(0, Math.round((Number(l.taxa_entrega) || 0) * 100)), daCasa: grupoDoCanal(l.canal) === 'regem',
    agendado: l.agendado === true, logisticaDoCanal: l.do_canal === true, travado: l.travado === true,
    destino: {
      nome: l.cliente_nome ?? null, telefone: l.cliente_telefone ?? null, cep: l.cep ?? null, rua: l.endereco_rua ?? null, numero: l.endereco_numero ?? null,
      complemento: l.complemento ?? null, referencia: l.endereco_referencia ?? null, bairro: l.endereco_bairro ?? null, cidade: l.cidade ?? null, uf: l.uf ?? null,
    },
  }));
}
