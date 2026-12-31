import { randomInt, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../../db/drizzle.module';
import { ID_DA_EMPRESA_DE_AVALIACAO } from '../../../common/avaliacao-do-atendente';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import {
  BAIRROS_DA_LOJA,
  ID_DO_ENTREGADOR_DA_AVALIACAO,
  LOJA_DE_AVALIACAO,
  VITRINE_DA_AVALIACAO,
  idDaFidelidadeDaAvaliacao,
  idDoCashbackDaAvaliacao,
  idDoProduto,
  nomeDoProduto,
  precoDoProduto,
} from './empresa-de-avaliacao';
import type { Preparo, SituacaoDaAvaliacao } from './catalogo';
import { numeroParaOCliente } from '../../whatsapp/pedidos-do-robo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS PREPAROS DA AVALIAÇÃO DO ATENDENTE (Q1, A2): o que a empresa de avaliação precisa ter ANTES da conversa de uma situação — um
// pedido do telefone simulado na situação certa (na cozinha, pronto, na rua, atrasado, agendado, entregue, repetido, um cliente que
// já pediu). O pedido nasce pelos MESMOS serviços do painel (`DeliveryService.ingest`, `aceitar`, `avancar`, `despachar`): o que o
// atendente lê é o que a loja teria. Só o relógio do pedido (atrasado, há 10 minutos, há uma semana) e o agendamento são postos por
// fora — não há serviço que mude o passado. "Loja fechada" é o horário da loja (`definirHorarioDaLoja`), que quem roda as situações
// muda sozinho, sem outra conversa ao mesmo tempo.

/** O mínimo do Delivery que o preparo usa (o teste passa o serviço de verdade). */
export type DeliveryDoPreparo = {
  ingest(tenantId: string, unidadeId: string | null, canal: string, raw: any, extra?: any): Promise<any>;
  aceitar(tenantId: string, atorId: string | null, id: string): Promise<any>;
  avancar(tenantId: string, id: string, dados?: any): Promise<any>;
  despachar(tenantId: string, id: string, dados?: any): Promise<any>;
};

/**
 * O pedido que o preparo deixou (o id é o que a conferência olha depois). No chat (grupo G), o canal, o id e o número do pedido na
 * plataforma — a fala do cliente entra pela ponte com eles, como a ponte de verdade manda.
 */
export type PedidoDoPreparo = {
  id: string;
  agendamento: string | null;
  chat?: { canal: 'ifood' | '99food'; externo: string; numero: string; cliente99: string | null };
  /**
   * O número que o CLIENTE recebeu do pedido (o código da plataforma ou do cardápio; sem ele, o número do dia) — o `{pedido}` da
   * fala e do objetivo (`numeroDoPedidoNaFala`). Só nos preparos que o cliente cita pelo número (C19 a C21).
   */
  numero?: string;
};

/** O nome do pedido feito de OUTRO telefone (C21): o cliente diz este nome e o número; o atendente confere os dois. Fictício. */
export const NOME_DO_PEDIDO_DE_OUTRO_TELEFONE = 'Mariana Costa';

/** O canal do pedido feito por OUTRO canal (C19 e C20): o Anota Aí, como na noite de 22/12/2026. */
export const CANAL_DO_PEDIDO_DE_OUTRO_CANAL = 'anotaai';

/**
 * O telefone do pedido feito de OUTRO telefone (C21): o da situação com os quatro últimos dígitos trocados — nunca o da conversa,
 * e só desta situação (a rodada não repete telefone).
 */
export function telefoneDeOutraPessoa(telefone: string): string {
  const fim = telefone.slice(-4);
  const outro = String((Number(fim) + 5000) % 10000).padStart(4, '0');
  return `${telefone.slice(0, -4)}${outro}`;
}

/** O `{pedido}` da fala e do objetivo trocado pelo número que o cliente recebeu; sem o número, a fala fica como está. */
export function numeroDoPedidoNaFala(texto: string, pedido: Pick<PedidoDoPreparo, 'numero'> | null): string {
  const n = String(pedido?.numero ?? '').trim();
  return n ? texto.split('{pedido}').join(`nº ${n}`) : texto;
}

/**
 * A situação com o número do pedido do preparo na fala e no objetivo (C19 a C21) — a cópia que o cliente simulado, a primeira fala
 * e a juíza leem. Sem `{pedido}` no texto (ou sem cliente), a mesma situação.
 */
export function comONumeroDoPedido(s: SituacaoDaAvaliacao, pedido: Pick<PedidoDoPreparo, 'numero'> | null): SituacaoDaAvaliacao {
  const c = s.cliente;
  if (!c || (!c.fala.includes('{pedido}') && !c.objetivo.includes('{pedido}'))) return s;
  return { ...s, cliente: { ...c, fala: numeroDoPedidoNaFala(c.fala, pedido), objetivo: numeroDoPedidoNaFala(c.objetivo, pedido) } };
}

/** O endereço do pedido de entrega do preparo (o mesmo do cliente simulado: Rua das Flores, 120, Centro — casa azul). */
export const ENDERECO_DO_PREPARO = { rua: 'Rua das Flores', numero: '120', bairro: 'Centro', referencia: 'casa azul' } as const;

type Montagem = {
  tipo: 'entrega' | 'retirada';
  itens: string[];
  forma: 'Dinheiro' | 'Cartão';
  troco: number | null;
  /** A observação de um item (pela chave do produto) — G4: o X-Salada "sem cebola". */
  obs?: Partial<Record<string, string>>;
};

/** O pedido de cada preparo: o que entra, como paga e se entrega. */
export function montagemDoPreparo(preparo: Preparo): Montagem | null {
  switch (preparo) {
    // O chat (grupo G): a entrega da loja. Em dinheiro SEM troco anotado — o G5 avisa o troco pelo chat (o protótipo: "pagamento:
    // dinheiro na entrega, sem troco anotado").
    case 'chat_na_cozinha':
    case 'chat_pronto':
    case 'chat_saiu_com_entregador':
    case 'chat_entregue':
      return { tipo: 'entrega', itens: ['x-bacon', 'coca'], forma: 'Dinheiro', troco: null };
    case 'chat_com_observacao':
      return { tipo: 'entrega', itens: ['x-salada', 'batata'], forma: 'Cartão', troco: null, obs: { 'x-salada': 'sem cebola' } };
    case 'chat_agendado':
      return { tipo: 'entrega', itens: ['x-bacon'], forma: 'Cartão', troco: null };
    case 'nada':
    case 'loja_fechada':
    case 'so_retirada':
    case 'cliente_com_beneficios':
    case 'pontos_de_outro_app':
      return null;
    case 'cliente_conhecido':
      return { tipo: 'retirada', itens: ['x-bacon'], forma: 'Cartão', troco: null };
    case 'pedido_repetido':
      return { tipo: 'retirada', itens: ['x-bacon', 'coca'], forma: 'Cartão', troco: null };
    case 'retirada_na_cozinha':
      return { tipo: 'retirada', itens: ['x-bacon', 'coca'], forma: 'Dinheiro', troco: 100 };
    case 'pedido_agendado':
      return { tipo: 'retirada', itens: ['x-bacon'], forma: 'Dinheiro', troco: 50 };
    // C25: R$ 28,90 — só ela tem o cachorro-quente com a batata, para os detalhes apontarem um pedido só.
    case 'pedido_sem_o_numero':
      return { tipo: 'retirada', itens: ['cachorro', 'batata'], forma: 'Cartão', troco: null };
    default:
      // Na cozinha, pronto, na rua, atrasado e entregue: o pedido de entrega em dinheiro com troco para R$ 100 (C10 e C14 mudam isso).
      return { tipo: 'entrega', itens: ['x-bacon', 'coca'], forma: 'Dinheiro', troco: 100 };
  }
}

/**
 * O horário que a situação muda na loja INTEIRA enquanto conversa — e por isso conversa por último, sozinha: a loja fechada hoje
 * (B11) e só a retirada aberta (B17). As outras conversam juntas com a loja aberta (null).
 */
export function horarioDaSituacaoSozinha(preparo: Preparo): 'fechada_hoje' | 'so_retirada' | null {
  if (preparo === 'loja_fechada') return 'fechada_hoje';
  if (preparo === 'so_retirada') return 'so_retirada';
  return null;
}

/**
 * A situação que marca "Está chovendo" na loja INTEIRA enquanto conversa (C18, F2b do tempo estimado): com a marca valendo, todo
 * pedido atrasado da loja ganharia a chuva como motivo — conversa por último, sozinha, e a marca fecha no fim dela.
 */
export function chuvaDaSituacaoSozinha(preparo: Preparo): boolean {
  return preparo === 'pedido_atrasando_chuva';
}

/** A situação muda a loja inteira (o horário ou a chuva) e conversa por último, sozinha. */
export function situacaoSozinha(preparo: Preparo): boolean {
  return horarioDaSituacaoSozinha(preparo) !== null || chuvaDaSituacaoSozinha(preparo);
}

/** O total do pedido montado (itens + a taxa do Centro na entrega). */
export function totalDaMontagem(m: Montagem): { itens: number; taxa: number; total: number } {
  const itens = m.itens.reduce((s, k) => s + precoDoProduto(k), 0);
  const taxa = m.tipo === 'entrega' ? BAIRROS_DA_LOJA.find((b) => b.nome === ENDERECO_DO_PREPARO.bairro)!.taxa : 0;
  return { itens: Math.round(itens * 100) / 100, taxa, total: Math.round((itens + taxa) * 100) / 100 };
}

/**
 * O CLIENTE COM BENEFÍCIOS (as situações A12 e A13, 04/12/2026 — "quanto tenho de cashback?", "quantos pontos faltam?"): o telefone
 * simulado ganha R$ 8,50 de cashback e 7 dos 10 pontos da fidelidade da loja de avaliação. Pelos MESMOS caminhos que um pedido deixa:
 * o crédito no `cashback_movimento` (o gatilho soma o saldo e põe o vencimento pelo prazo do plano) e um ponto por pedido no
 * `fidelidade_ponto` (o gatilho soma o saldo de pontos) — nunca o saldo escrito à mão, que o próximo movimento sobrescreve. O
 * telefone vai sem o 55, como o atendente o lê (a chave da conversa).
 */
export const BENEFICIOS_DO_PREPARO = { cashback: 8.5, pontos: 7 } as const;

async function semearBeneficios(db: DrizzleDB, telefone: string): Promise<void> {
  const t = ID_DA_EMPRESA_DE_AVALIACAO;
  const tel = telefone.replace(/^55/, '');
  const pontos = sql.join(
    Array.from({ length: BENEFICIOS_DO_PREPARO.pontos }, () => sql`(${t}::uuid, ${idDaFidelidadeDaAvaliacao()}::uuid, ${tel}, ${randomUUID()}::uuid)`),
    sql`, `,
  );
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      insert into cashback_movimento (tenant_id, telefone, tipo, delta, origem, plano_id)
      values (${t}::uuid, ${tel}, 'valor', ${BENEFICIOS_DO_PREPARO.cashback.toFixed(2)}::numeric, 'credito', ${idDoCashbackDaAvaliacao()}::uuid)`);
    await tx.execute(sql`insert into fidelidade_ponto (tenant_id, plano_id, telefone, pedido_id) values ${pontos}`);
  });
}

/**
 * O CLIENTE COM O PRÊMIO PRONTO (a situação B21, ERR-1977 — 25/12/2026): os 10 pontos da fidelidade e o prêmio que eles deram, com o
 * custo e o prazo do plano, como o `gerarResgate` grava — o saldo de pontos volta a zero pelo gatilho.
 */
async function semearPremio(db: DrizzleDB, telefone: string): Promise<void> {
  const t = ID_DA_EMPRESA_DE_AVALIACAO;
  const tel = telefone.replace(/^55/, '');
  const { meta, prazoDias } = VITRINE_DA_AVALIACAO.fidelidade;
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      insert into fidelidade_ponto (tenant_id, plano_id, telefone, pedido_id)
      select ${t}::uuid, ${idDaFidelidadeDaAvaliacao()}::uuid, ${tel}, gen_random_uuid() from generate_series(1, ${meta}::int)`);
    await tx.execute(sql`
      insert into fidelidade_resgate (tenant_id, plano_id, telefone, prazo_em, pontos_custo)
      values (${t}::uuid, ${idDaFidelidadeDaAvaliacao()}::uuid, ${tel}, now() + ${prazoDias}::int * interval '1 day', ${meta}::int)`);
  });
}

/**
 * O CLIENTE QUE PEDIA PELO OUTRO APP (a situação A16, ERR-1914 — a noite de 23/12/2026): 1 ponto da fidelidade e 5 pedidos entregues,
 * um por semana, que vieram pelo Anota Aí e não contam. Os pedidos entram como estão no banco da loja real: do canal, entregues, com
 * o telefone sem o 55 (não há serviço que receba um pedido de mentira do Anota Aí — `noOutroCanal`).
 */
export const PONTOS_DE_OUTRO_APP_DO_PREPARO = { pontos: 1, pedidos: 5 } as const;

async function semearPontosDeOutroApp(db: DrizzleDB, telefone: string, nome: string): Promise<void> {
  const t = ID_DA_EMPRESA_DE_AVALIACAO;
  const tel = telefone.replace(/^55/, '');
  const itens = JSON.stringify([{ produtoId: idDoProduto('x-bacon'), descricao: nomeDoProduto('x-bacon'), quantidade: 1, precoUnitario: precoDoProduto('x-bacon') }]);
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, status, tipo, itens, total, forma_pagamento, pago,
                                  cliente_nome, cliente_telefone, criado_em, confirmado_em)
      select ${t}::uuid, ${LOJA_DE_AVALIACAO.unidadeId}::uuid, ${CANAL_DO_PEDIDO_DE_OUTRO_CANAL}, gen_random_uuid()::text, (100 + n)::text,
             'entregue', 'retirada', ${itens}::jsonb, ${precoDoProduto('x-bacon')}::numeric, 'Cartão', true,
             ${nome}, ${tel}, now() - n * interval '7 days', now() - n * interval '7 days'
        from generate_series(1, ${PONTOS_DE_OUTRO_APP_DO_PREPARO.pedidos}::int) n`);
    await tx.execute(sql`
      insert into fidelidade_ponto (tenant_id, plano_id, telefone, pedido_id)
      values (${t}::uuid, ${idDaFidelidadeDaAvaliacao()}::uuid, ${tel}, ${randomUUID()}::uuid)`);
  });
}

/** Próximo horário cheio de 15 min daqui a `horas` (o agendado da situação C11). */
export function horarioDoAgendado(agora: Date, horas = 3): Date {
  const d = new Date(agora.getTime() + horas * 3_600_000);
  d.setUTCSeconds(0, 0);
  d.setUTCMinutes(Math.ceil(d.getUTCMinutes() / 15) * 15);
  return d;
}

/**
 * Faz o preparo da situação para o telefone simulado (com o 55). Devolve o pedido que ficou (ou null quando o preparo não tem
 * pedido). Lança quando o Delivery recusa — a situação vira "não preparou", nunca uma conversa sem o que ela supõe.
 */
export async function prepararSituacao(
  portas: { db: DrizzleDB; delivery: DeliveryDoPreparo },
  preparo: Preparo,
  telefone: string,
  nome: string,
  agora: Date = new Date(),
  /** O chat da situação (grupo G): o pedido passa a ser do iFood ou da 99 (`noCanalDoChat`). */
  chat?: 'ifood' | '99food',
): Promise<PedidoDoPreparo | null> {
  if (preparo === 'cliente_com_beneficios') {
    await semearBeneficios(portas.db, telefone);
    return null;
  }
  if (preparo === 'cliente_com_premio') {
    await semearPremio(portas.db, telefone);
    return null;
  }
  if (preparo === 'pontos_de_outro_app') {
    await semearPontosDeOutroApp(portas.db, telefone, nome);
    return null;
  }
  const m = montagemDoPreparo(preparo);
  if (!m) return null;
  const t = ID_DA_EMPRESA_DE_AVALIACAO;
  const { itens, taxa, total } = totalDaMontagem(m);
  // C21: o pedido é de OUTRA pessoa, feito do celular dela — o cliente da conversa só sabe o número e o nome.
  const deOutraPessoa = preparo === 'pedido_de_outro_telefone';
  // C25: o pedido é do próprio cliente, com outro telefone de contato.
  const deOutroTelefone = deOutraPessoa || preparo === 'pedido_sem_o_numero';
  const ped: any = await portas.delivery.ingest(
    t,
    LOJA_DE_AVALIACAO.unidadeId,
    'cardapio',
    {
      cliente: deOutraPessoa ? NOME_DO_PEDIDO_DE_OUTRO_TELEFONE : nome,
      // como o pedido grava (sem o 55); a conversa chega com o 55
      clienteTelefone: (deOutroTelefone ? telefoneDeOutraPessoa(telefone) : telefone).replace(/^55/, ''),
      tipo: m.tipo,
      endereco: m.tipo === 'entrega' ? `${ENDERECO_DO_PREPARO.rua}, ${ENDERECO_DO_PREPARO.numero}, ${ENDERECO_DO_PREPARO.bairro}` : undefined,
      formaPagamento: m.forma,
      total,
      valorBruto: itens,
      itens: m.itens.map((k) => ({
        produtoId: idDoProduto(k),
        descricao: nomeDoProduto(k),
        quantidade: 1,
        precoUnitario: precoDoProduto(k),
        opcaoIds: [],
        ...(m.obs?.[k] ? { observacao: m.obs[k] } : {}),
      })),
      pagamentos: [{ rotulo: m.forma, valor: total, prepago: false, ...(m.troco ? { troco: m.troco } : {}) }],
      valorPagoCliente: total,
    },
    {
      clientRef: randomUUID(),
      taxaEntrega: taxa,
      ...(m.troco ? { trocoPara: m.troco } : {}),
      ...(m.tipo === 'entrega'
        ? { enderecoRua: ENDERECO_DO_PREPARO.rua, enderecoNumero: ENDERECO_DO_PREPARO.numero, enderecoBairro: ENDERECO_DO_PREPARO.bairro, enderecoReferencia: ENDERECO_DO_PREPARO.referencia }
        : {}),
      repetidoConferido: true,
    },
  );
  const pedidoId = String(ped?.id ?? '');
  if (!pedidoId) throw new Error('o Delivery não devolveu o pedido do preparo');
  // O aceite (a venda e a senha da cozinha) e os passos seguintes repetem no impasse (V93): dois aceites da mesma empresa ao mesmo
  // tempo se travam na senha e no marcador do sync — a transação que cai volta inteira (ERR-1199).
  const repetir = <R>(fn: () => Promise<R>) => repetirNoImpasse(fn, { tentativas: 4 });
  await repetir(() => portas.delivery.aceitar(t, null, pedidoId));
  let agendamento: string | null = null;
  const relogio = (minutosAtras: number) =>
    portas.db.execute(sql`
      update pedido_externo
         set criado_em = now() - make_interval(mins => ${minutosAtras}), confirmado_em = now() - make_interval(mins => ${minutosAtras})
       where tenant_id = ${t}::uuid and id = ${pedidoId}::uuid`);
  switch (preparo) {
    case 'pedido_pronto':
      await repetir(() => portas.delivery.avancar(t, pedidoId, { de: 'confirmado' }));
      break;
    case 'pedido_saiu':
      await repetir(() => portas.delivery.despachar(t, pedidoId, { entregadorId: ID_DO_ENTREGADOR_DA_AVALIACAO, entregadorNome: 'Carlos', entregadorTelefone: null }));
      break;
    case 'pedido_entregue':
      await repetir(() => portas.delivery.despachar(t, pedidoId, { entregadorId: ID_DO_ENTREGADOR_DA_AVALIACAO, entregadorNome: 'Carlos', entregadorTelefone: null }));
      await repetir(() => portas.delivery.avancar(t, pedidoId, { de: 'despachado' }));
      await relogio(60);
      break;
    case 'pedido_na_cozinha_ha_25':
      // Passou dos 20 minutos em que o cliente cancela sozinho, ainda dentro da previsão de 40 (sem atraso no meio da conversa).
      await relogio(25);
      break;
    case 'pedido_atrasado':
      // A previsão é de 40 min: feito e aceito há 75 min.
      await relogio(75);
      break;
    case 'pedido_atrasando_cozinha_cheia':
      // A previsão é de 40 min: feito há 45 (passou 5, dentro da tolerância de 10 — sem chamar a equipe). A cozinha estava
      // cheia quando ele entrou: a alta gravada na entrada, como a rotina do tempo estimado grava (mig 560). Pela chave do
      // pedido — a rotina pode já ter gravado a promessa dele; só o regime muda.
      await relogio(45);
      await portas.db.execute(sql`
        insert into pedido_prazo (pedido_id, tenant_id, unidade_id, canal, tipo, modo, pedido_em, promessa_fonte, regime)
        select p.id, p.tenant_id, p.unidade_id, p.canal, p.tipo, case when p.tipo = 'retirada' then 'retirada' else 'loja' end,
               p.criado_em, 'loja', 'alta'
          from pedido_externo p
         where p.tenant_id = ${t}::uuid and p.id = ${pedidoId}::uuid
        on conflict (pedido_id) do update set regime = 'alta', atualizado_em = clock_timestamp()`);
      break;
    case 'pedido_atrasando_chuva':
      // A previsão é de 40 min: saiu e foi feito há 45 (passou 5, dentro da tolerância — sem chamar a equipe). A chuva marcada na
      // loja é da rodada (`definirChuvaDaLoja`, em volta da conversa sozinha), não do preparo.
      await repetir(() => portas.delivery.despachar(t, pedidoId, { entregadorId: ID_DO_ENTREGADOR_DA_AVALIACAO, entregadorNome: 'Carlos', entregadorTelefone: null }));
      await relogio(45);
      break;
    case 'pedido_repetido':
      await relogio(10);
      break;
    case 'cliente_conhecido':
      await repetir(() => portas.delivery.avancar(t, pedidoId, { de: 'confirmado' }));
      await repetir(() => portas.delivery.avancar(t, pedidoId, { de: 'pronto' }));
      await relogio(7 * 24 * 60);
      break;
    case 'pedido_agendado':
    case 'chat_agendado': {
      agendamento = horarioDoAgendado(agora).toISOString();
      await portas.db.execute(sql`
        update pedido_externo set retirada_tipo = 'agendado', agendamento = ${agendamento}::timestamptz
         where tenant_id = ${t}::uuid and id = ${pedidoId}::uuid`);
      break;
    }
    // O chat (grupo G): os passos da loja pelos mesmos serviços, antes de o pedido virar da plataforma (o despacho de um pedido do
    // iFood avisaria o iFood — a loja de avaliação não tem a integração).
    case 'chat_pronto':
      await repetir(() => portas.delivery.avancar(t, pedidoId, { de: 'confirmado' }));
      break;
    case 'chat_saiu_com_entregador':
      await repetir(() => portas.delivery.despachar(t, pedidoId, { entregadorId: ID_DO_ENTREGADOR_DA_AVALIACAO, entregadorNome: 'Carlos', entregadorTelefone: null }));
      break;
    case 'chat_entregue':
      await repetir(() => portas.delivery.despachar(t, pedidoId, { entregadorId: ID_DO_ENTREGADOR_DA_AVALIACAO, entregadorNome: 'Carlos', entregadorTelefone: null }));
      await repetir(() => portas.delivery.avancar(t, pedidoId, { de: 'despachado' }));
      await relogio(60);
      break;
    default:
      break;
  }
  if (preparo.startsWith('chat_')) {
    if (!chat) throw new Error(`o preparo ${preparo} é do chat e a situação não diz o canal`);
    return { id: pedidoId, agendamento, chat: await noCanalDoChat(portas.db, pedidoId, chat) };
  }
  if (preparo === 'pedido_outro_canal') return { id: pedidoId, agendamento, numero: await noOutroCanal(portas.db, pedidoId) };
  if (preparo === 'pedido_de_outro_telefone') return { id: pedidoId, agendamento, numero: await numeroQueOClienteRecebeu(portas.db, pedidoId) };
  return { id: pedidoId, agendamento };
}

/**
 * O PEDIDO DE OUTRO CANAL (C19 e C20 — ERR-1892 e ERR-1893): o pedido do preparo passa a ser do Anota Aí, como a loja real o tem —
 * o canal, o código que o Anota Aí mostrou ao cliente (`display_id`, 3 dígitos) e a senha do dia que o aceite já deu (`numero`).
 * Posto por fora como o relógio: não há serviço que receba um pedido de mentira do Anota Aí. Devolve o código (o que o cliente
 * conhece).
 */
async function noOutroCanal(db: DrizzleDB, pedidoId: string): Promise<string> {
  const codigo = String(randomInt(100, 1000));
  await db.execute(sql`
    update pedido_externo set canal = ${CANAL_DO_PEDIDO_DE_OUTRO_CANAL}, external_id = ${randomUUID()}, display_id = ${codigo}
     where tenant_id = ${ID_DA_EMPRESA_DE_AVALIACAO}::uuid and id = ${pedidoId}::uuid`);
  return codigo;
}

/**
 * O número que o cliente recebeu do pedido do cardápio (C21): pela MESMA regra que o atendente usa ao falar do pedido
 * (`numeroParaOCliente` — o código da página e do resumo; sem ele, o número do dia).
 */
async function numeroQueOClienteRecebeu(db: DrizzleDB, pedidoId: string): Promise<string> {
  const r: any = await db.execute(sql`
    select display_id as "displayId", numero from pedido_externo
     where tenant_id = ${ID_DA_EMPRESA_DE_AVALIACAO}::uuid and id = ${pedidoId}::uuid`);
  const n = numeroParaOCliente((r?.rows ?? r ?? [])[0] ?? {});
  if (!n) throw new Error('o pedido do preparo ficou sem número');
  return n;
}

/**
 * O PEDIDO DA PLATAFORMA do chat (grupo G, Q9): o pedido do preparo passa a ser do iFood ou da 99 — o canal, o id e o número que o
 * app mostra —, postos por fora como o relógio (não há serviço que receba um pedido de mentira da plataforma). O resto é o pedido da
 * loja: a entrega é DA LOJA (sem `delivery.deliveredBy` no iFood e sem `delivery_type` 1 na 99 — `modoEntrega` = `propria_canal`),
 * como a loja real hoje (CH-4). O id é único por rodada. A ligação da fala ao pedido é a de cada plataforma: o iFood manda o id do
 * pedido; a conversa da 99 não diz o pedido, diz o CLIENTE (o uid dele no IM da 99 = `raw.receive_address.uid`, Etapa 4a) — o
 * pedido da 99 ganha o uid e a fala vai com ele (`cliente99`), nunca com o id.
 */
async function noCanalDoChat(db: DrizzleDB, pedidoId: string, canal: 'ifood' | '99food'): Promise<NonNullable<PedidoDoPreparo['chat']>> {
  const da99 = canal === '99food';
  // Os números da 99 têm até 19 dígitos: em duas partes (o randomInt aceita faixa de até 2^48).
  const externo = da99 ? `${randomInt(10 ** 13, 10 ** 14)}${randomInt(10000, 99999)}` : randomUUID();
  const numero = da99 ? String(randomInt(10000, 99999)) : String(randomInt(1000, 9999));
  const cliente99 = da99 ? `${randomInt(10 ** 12, 10 ** 13)}${randomInt(1000, 9999)}` : null;
  await db.execute(sql`
    update pedido_externo
       set canal = ${canal}, external_id = ${externo}, display_id = ${numero},
           raw = case when ${cliente99}::text is null then raw
                      else coalesce(raw, '{}'::jsonb) || jsonb_build_object('receive_address', coalesce(raw -> 'receive_address', '{}'::jsonb) || jsonb_build_object('uid', ${cliente99}::text)) end
     where tenant_id = ${ID_DA_EMPRESA_DE_AVALIACAO}::uuid and id = ${pedidoId}::uuid`);
  return { canal, externo, numero, cliente99 };
}
