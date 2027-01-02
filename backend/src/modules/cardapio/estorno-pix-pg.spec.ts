import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { EstornoPixService, TENTATIVAS_DO_ESTORNO } from './estorno-pix.service';
import { CardapioService } from './cardapio.service';
import { DeliveryService } from '../delivery/delivery.service';
import { pixSemEstorno } from '../mister/mister-conciliacao';
import { hojeISO, somarDias } from '../../common/data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ESTORNO DO PIX NO CANCELAMENTO (mig 372), contra o Postgres real, com o gateway de mentira (o `reembolsarPagamentoTotal`
// do CardapioService trocado por uma função que anota as chamadas). O que se prova: só o cancelado PAGO ONLINE (Pix aprovado
// por Mercado Pago, PagBank ou Rede) ganha o estorno — o não pago, o de encomenda com sinal, o antigo e o de outro meio
// ficam fora; o estorno é UM só por pedido (duas voltas, duas réplicas ao mesmo tempo); a falha tenta de novo e, na 3ª,
// vira caso URGENTE no Atendimento; a réplica que caiu no meio devolve a vez.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('estorno-pix-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);

descrever('estorno do Pix no cancelamento (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  let loja: string;
  const chamadas: any[] = [];
  let falhar: (pagamento: string) => boolean = () => false;
  // Quanto o gateway diz que voltou ao cliente (ERR-472); sem entrada, não diz (como o PagBank e a Rede hoje).
  const devolvidoPor = new Map<string, number>();
  // O que acontece ENQUANTO o gateway responde (FIN-R2-20: outra réplica pega a vez e termina antes desta voltar).
  let duranteAChamada: ((pagamento: string) => Promise<void>) | null = null;
  // FIN-R3-04: como o provedor respondeu ao PEDIDO de estorno (sem entrada: saiu de vez) e o que ele diz ao CONFERIR, pelo protocolo.
  const situacaoDoPedido = new Map<string, 'feito' | 'processando'>();
  const desfecho = new Map<string, 'feito' | 'processando' | 'negado'>();
  // FIN-R4-04: quanto o provedor diz que voltou ao confirmar o desfecho (sem entrada: não diz).
  const devolvidoNoDesfecho = new Map<string, number>();
  const conferidos: string[] = [];
  const jaFeitoPor = new Map<string, { feito: boolean; devolvido: number | null } | Error>();
  const valorLidoPor = new Map<string, ({ informa: boolean; devolvido: number | null } | Error)[]>();
  const leiturasDoValor: string[] = [];
  const gateway = {
    reembolsarPagamentoTotal: async (tenantId: string, provedor: string, pagamento: string) => {
      chamadas.push({ tenantId, provedor, pagamento });
      if (duranteAChamada) await duranteAChamada(pagamento);
      await new Promise((r) => setTimeout(r, 30)); // a chamada leva tempo: duas réplicas juntas se cruzam aqui
      if (falhar(pagamento)) throw new Error('Mercado Pago refund 400: saldo insuficiente');
      const situacao = situacaoDoPedido.get(pagamento) ?? 'feito';
      return { id: `est-${pagamento}`, status: situacao === 'feito' ? 'approved' : 'processing', situacao, devolvido: devolvidoPor.get(pagamento) ?? null };
    },
    conferirEstorno: async (_tenantId: string, _provedor: string, _pagamento: string, protocolo: string) => {
      conferidos.push(protocolo);
      return { situacao: desfecho.get(protocolo) ?? 'processando', devolvido: devolvidoNoDesfecho.get(protocolo) ?? null };
    },
    // Rodada 5: a consulta "já foi devolvido?" antes do caso (FIN-R5-04) e a leitura só do valor (FIN-R4-04). Sem entrada: não.
    estornoJaFeito: async (_tenantId: string, _provedor: string, pagamento: string) => {
      const r = jaFeitoPor.get(pagamento);
      if (r instanceof Error) throw r;
      return r ?? { feito: false, devolvido: null };
    },
    valorDevolvido: async (_tenantId: string, _provedor: string, pagamento: string) => {
      leiturasDoValor.push(pagamento);
      const fila = valorLidoPor.get(pagamento) ?? [];
      const r = fila.length > 1 ? fila.shift() : fila[0];
      if (r instanceof Error) throw r;
      return r ?? { informa: false, devolvido: null };
    },
  };
  const eventos: any[] = [];
  const svc = new EstornoPixService(db, gateway as any, { emit: (n: string, p: any) => eventos.push({ n, p }) } as any);

  async function pedido(o: { status?: string; pago?: boolean; statusPagamento?: string; provedor?: string | null; pagamento?: string | null; sinal?: string | null; diasAtras?: number; total?: number; pagoHaDias?: number } = {}) {
    const pagamento = o.pagamento === undefined ? `pay-${randomUUID().slice(0, 8)}` : o.pagamento;
    const [r] = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, itens, total, status, pago, status_pagamento, gateway_provider,
                                   gateway_payment_id, sinal_status, display_id, cliente_nome, cliente_telefone, cancelado_em, criado_em)
       values ($1, $2, 'cardapio', 'entrega', '[]', $3, $4, $5, $6, $7, $8, $9, $10, 'Cliente Teste', '21900000000',
               case when $4 = 'cancelado' then now() - make_interval(days => $11::int) end, now() - make_interval(days => $12::int))
       returning id`,
      [T, loja, o.total ?? 34, o.status ?? 'cancelado', o.pago ?? true, o.statusPagamento ?? 'aprovado', o.provedor === undefined ? 'mercadopago' : o.provedor,
       pagamento, o.sinal ?? null, String(1000 + Math.floor(Math.random() * 8999)), o.diasAtras ?? 0, o.pagoHaDias ?? o.diasAtras ?? 0],
    );
    return { id: r.id as string, pagamento };
  }
  const estorno = async (pedidoId: string) => (await q(`select * from pedido_estorno where pedido_id = $1`, [pedidoId]))[0];

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM
    // A 372 e a 373 (o valor do estorno desconta o Pix do item novo — `pedido_adicional_pix`; a 373 mexe no ajuste do robô,
    // que nasce na 342): só da nuvem, o banco do CI é o de uma loja (ERR-273).
    // A 557 (a devolução parcial — o estorno total espera a parcial aberta do mesmo pedido e pede só o resto, EP-7): ERR-273.
    for (const arq of ['342_robo_pausa_e_config.sql', '372_pedido_estorno.sql', '373_pedido_adicional_pix.sql', '524_estorno_protocolo_e_diferenca.sql', '557_pedido_devolucao_pix.sql'])
      await repetirNaCorridaDeCatalogo(async () => {
        const c = await pool.connect();
        try {
          await c.query('begin');
          await c.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8')));
          await c.query('commit');
        } catch (e) {
          await c.query('rollback').catch(() => {});
          throw e;
        } finally {
          c.release();
        }
      });
    await q(`insert into empresa (id, nome) values ($1, 'teste estorno pix')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [T]);
  });
  beforeEach(async () => {
    chamadas.length = 0;
    eventos.length = 0;
    falhar = () => false;
    duranteAChamada = null;
    situacaoDoPedido.clear();
    desfecho.clear();
    devolvidoNoDesfecho.clear();
    jaFeitoPor.clear();
    valorLidoPor.clear();
    leiturasDoValor.length = 0;
    conferidos.length = 0;
    // os pedidos de outros testes (de outras empresas) também podem entrar: a conferência é sempre pelo pedido
  });
  afterAll(async () => {
    for (const t of ['pedido_estorno', 'atendimento_chamado', 'pedido_externo', 'comanda', 'integracao', 'cardapio_config', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from empresa where id = $1`, [T]).catch(() => {});
    await pool.end();
  });

  it('o gateway devolveu MENOS que o pago (ficou com a tarifa — ERR-472): o estorno fica feito e a loja recebe um caso normal com a diferença', async () => {
    const p = await pedido({ total: 65 });
    devolvidoPor.set(p.pagamento!, 64.54);
    await svc.volta(T);
    expect(await estorno(p.id)).toMatchObject({ situacao: 'feito', erro: null });
    const casos = await q(`select prioridade, mensagem from atendimento_chamado where pedido_id = $1`, [p.id]);
    expect(casos).toHaveLength(1);
    expect(casos[0].prioridade).toBe('normal');
    expect(casos[0].mensagem).toMatch(
      /^O estorno do Pix do pedido #\d+ saiu, mas o Mercado Pago devolveu R\$\s?64,54 dos R\$\s?65,00 pagos: a diferença de R\$\s?0,46 \(a tarifa do Mercado Pago\) não voltou ao cliente\. Se quiser, devolva a diferença pelo app do Mercado Pago\.$/,
    );
    // Voltou tudo, ou o gateway não diz quanto: nenhum caso.
    const cheio = await pedido({ total: 40 });
    devolvidoPor.set(cheio.pagamento!, 40);
    const semDizer = await pedido({ total: 30 });
    await svc.volta(T);
    expect(await q(`select 1 from atendimento_chamado where pedido_id = any($1::uuid[])`, [[cheio.id, semDizer.id]])).toHaveLength(0);
    expect(await estorno(cheio.id)).toMatchObject({ situacao: 'feito' });
  });

  it('só o cancelado PAGO ONLINE ganha o estorno total (Mercado Pago, PagBank e Rede); os outros ficam fora', async () => {
    const mp = await pedido();
    const pb = await pedido({ provedor: 'pagseguro' });
    const rede = await pedido({ provedor: 'rede' });
    const naoCancelado = await pedido({ status: 'confirmado' });
    const naoPago = await pedido({ pago: false, statusPagamento: 'aguardando' });
    const naEntrega = await pedido({ pago: true, statusPagamento: 'na_entrega', provedor: null, pagamento: null });
    const encomenda = await pedido({ sinal: 'pago' });
    const outroMeio = await pedido({ provedor: 'gogem' });
    await svc.volta(T);
    const meus = chamadas.filter((c) => c.tenantId === T).map((c) => [c.provedor, c.pagamento]).sort();
    expect(meus).toEqual([['mercadopago', mp.pagamento], ['pagseguro', pb.pagamento], ['rede', rede.pagamento]].sort());
    for (const p of [mp, pb, rede]) expect(await estorno(p.id)).toMatchObject({ situacao: 'feito', estorno_id: `est-${p.pagamento}`, tentativas: 1, valor: '34.00' });
    for (const p of [naoCancelado, naoPago, naEntrega, encomenda, outroMeio]) expect(await estorno(p.id)).toBeUndefined();
  });

  it('a VENDA cancelada de um pedido já concluído devolve o Pix (02/01/2027); a que vale e a de mais de 90 dias, não', async () => {
    const comVenda = async (situacao: string, o: Parameters<typeof pedido>[0] = {}) => {
      const p = await pedido({ status: 'concluido', ...o });
      const [c] = await q(
        `insert into comanda (tenant_id, unidade_id, status, total, cancelada_em) values ($1, $2, $3, 34, case when $3 = 'cancelada' then now() end) returning id`,
        [T, loja, situacao],
      );
      await q(`update pedido_externo set comanda_id = $2 where id = $1`, [p.id, c.id]);
      return p;
    };
    const devolvida = await comVenda('cancelada');
    const vale = await comVenda('fechada');
    const semVenda = await pedido({ status: 'concluido' });
    const naPorta = await comVenda('cancelada', { statusPagamento: 'na_entrega', provedor: null, pagamento: null });
    const antiga = await comVenda('cancelada', { diasAtras: 95 });
    await svc.volta(T);
    await svc.volta(T);
    expect(await estorno(devolvida.id)).toMatchObject({ situacao: 'feito', valor: '34.00', tentativas: 1 });
    expect(chamadas.filter((c) => c.pagamento === devolvida.pagamento)).toHaveLength(1);
    for (const p of [vale, semVenda, naPorta, antiga]) expect(await estorno(p.id)).toBeUndefined();
  });

  it('FIN-R2-19: o cancelamento que chega à nuvem DEPOIS de 30 dias (a loja ficou sem internet) entra na fila — dentro do prazo do Pix, estorna; fora, vira caso', async () => {
    // Cancelado há 31 dias, pago há 32: o Pix ainda devolve (90 dias). Antes ficava fora da fila para sempre (janela de 30 dias).
    const tardio = await pedido({ diasAtras: 31, pagoHaDias: 32 });
    // Cancelado e pago há 120 dias: o Pix não devolve mais — nunca some calado, vira caso para uma pessoa.
    const muitoTardio = await pedido({ diasAtras: 119, pagoHaDias: 120 });
    // O controle: cancelado há 29 dias.
    const controle = await pedido({ diasAtras: 29, pagoHaDias: 30 });
    for (let i = 0; i < 3; i++) await svc.volta(T);
    expect(chamadas.filter((c) => c.pagamento === tardio.pagamento)).toHaveLength(1);
    expect(await estorno(tardio.id)).toMatchObject({ situacao: 'feito', tentativas: 1 });
    expect(chamadas.filter((c) => c.pagamento === controle.pagamento)).toHaveLength(1);
    expect(chamadas.filter((c) => c.pagamento === muitoTardio.pagamento)).toHaveLength(0);
    expect(await estorno(muitoTardio.id)).toMatchObject({ situacao: 'falhou' });
    const casos = await q(`select prioridade from atendimento_chamado where pedido_id = $1`, [muitoTardio.id]);
    expect(casos).toEqual([{ prioridade: 'urgente' }]);
  });

  it('FIN-R2-20: a resposta ATRASADA da réplica que perdeu a vez não reabre o estorno que a outra já fez (nem pede de novo)', async () => {
    const p = await pedido();
    await svc.enfileirar(T);
    const outra = new EstornoPixService(db, gateway as any);
    // Enquanto o gateway responde à 1ª réplica: a vez dela vence (5 min) e a 2ª pega, estorna e grava "feito". Aí a 1ª volta
    // com erro de transporte.
    falhar = () => false;
    // (o gancho vale uma vez só, para este pedido: a chamada da 2ª réplica, lá dentro, já não o vê)
    duranteAChamada = async (pg) => {
      if (pg !== p.pagamento) return;
      duranteAChamada = null;
      await q(`update pedido_estorno set atualizado_em = now() - interval '6 minutes' where pedido_id = $1`, [p.id]);
      await outra.volta(T);
      falhar = (x) => x === p.pagamento; // a resposta da 1ª chega como falha
    };
    await svc.volta(T);
    expect(await estorno(p.id)).toMatchObject({ situacao: 'feito', tentativas: 1, erro: null });
    falhar = () => false;
    await svc.volta(T);
    await svc.volta(T);
    // 2 chamadas: a da 1ª réplica (atrasada) e a da 2ª. Antes, a 1ª devolvia a "pendente" e a volta seguinte pedia de novo (3ª).
    expect(chamadas.filter((c) => c.pagamento === p.pagamento)).toHaveLength(2);
    expect(await estorno(p.id)).toMatchObject({ situacao: 'feito' });
  });

  it('UM estorno por pedido: outra volta não chama de novo; duas réplicas ao mesmo tempo, uma chamada só', async () => {
    const p = await pedido();
    await svc.volta(T);
    await svc.volta(T);
    expect(chamadas.filter((c) => c.pagamento === p.pagamento)).toHaveLength(1);
    const outro = new EstornoPixService(db, gateway as any);
    const juntos = await pedido();
    await Promise.all([svc.volta(T), outro.volta(T), svc.volta(T)]);
    expect(chamadas.filter((c) => c.pagamento === juntos.pagamento)).toHaveLength(1);
    expect(await estorno(juntos.id)).toMatchObject({ situacao: 'feito', tentativas: 1 });
  });

  it(`a falha tenta de novo; na ${TENTATIVAS_DO_ESTORNO}ª vira caso URGENTE no Atendimento (devolver à mão) — e não tenta mais`, async () => {
    const p = await pedido({ total: 57.5 });
    falhar = (pg) => pg === p.pagamento;
    await svc.volta(T);
    expect(await estorno(p.id)).toMatchObject({ situacao: 'pendente', tentativas: 1, erro: 'Mercado Pago refund 400: saldo insuficiente' });
    await svc.volta(T);
    expect(await estorno(p.id)).toMatchObject({ situacao: 'pendente', tentativas: 2 });
    expect(await q(`select 1 from atendimento_chamado where pedido_id = $1`, [p.id])).toHaveLength(0);
    await svc.volta(T);
    expect(await estorno(p.id)).toMatchObject({ situacao: 'falhou', tentativas: 3 });
    const [caso] = await q(`select tipo, prioridade, mensagem, pedido_numero, cliente, telefone, unidade_id from atendimento_chamado where pedido_id = $1`, [p.id]);
    expect(caso).toMatchObject({ tipo: 'atendimento', prioridade: 'urgente', cliente: 'Cliente Teste', telefone: '21900000000', unidade_id: loja });
    expect(caso.mensagem).toMatch(/^O estorno do Pix do pedido #\d+ \(R\$\s?57,50\) não saiu: devolva o valor ao cliente pelo app do Mercado Pago\. Motivo do Mercado Pago: Mercado Pago refund 400: saldo insuficiente$/);
    expect(eventos.map((e) => e.n)).toContain('atendimento.novo');
    // falhou: não tenta mais, nem abre outro caso
    await svc.volta(T);
    expect(chamadas.filter((c) => c.pagamento === p.pagamento)).toHaveLength(3);
    expect(await q(`select 1 from atendimento_chamado where pedido_id = $1`, [p.id])).toHaveLength(1);
  });

  it('pago há mais de 90 dias (o Pix não devolve mais): nem chama o gateway — caso URGENTE com o motivo do prazo', async () => {
    const p = await pedido({ pagoHaDias: 91 });
    const dentro = await pedido({ pagoHaDias: 89 });
    await svc.volta(T);
    expect(chamadas.filter((c) => c.pagamento === p.pagamento)).toHaveLength(0);
    expect(await estorno(p.id)).toMatchObject({ situacao: 'falhou', erro: 'o Pix só aceita devolução até 90 dias depois do pagamento (regra do Banco Central)' });
    const [caso] = await q(`select prioridade, mensagem from atendimento_chamado where pedido_id = $1`, [p.id]);
    expect(caso.prioridade).toBe('urgente');
    expect(caso.mensagem).toMatch(/devolva o valor ao cliente pelo app do Mercado Pago\. Motivo: o Pix só aceita devolução até 90 dias/);
    expect(chamadas.filter((c) => c.pagamento === dentro.pagamento)).toHaveLength(1);
    expect(await estorno(dentro.id)).toMatchObject({ situacao: 'feito' });
  });

  it('a conciliação do Mister vê os MESMOS pedidos que esta rotina (V74): o cancelado pago sem estorno, depois feito some, o que falhou volta', async () => {
    // Os pedidos daqui de antes ficam fora: a conciliação é pela empresa e pelo período, e este teste usa uma loja nova.
    const [{ id: loja2 }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja da conciliação') returning id`, [T]);
    const naLoja2 = async (o: Parameters<typeof pedido>[0] = {}) => {
      const p = await pedido(o);
      await q(`update pedido_externo set unidade_id = $2, cancelado_em = case when status = 'cancelado' then now() - interval '20 minutes' end where id = $1`, [p.id, loja2]);
      return p;
    };
    const mp = await naLoja2();
    const pb = await naLoja2({ provedor: 'pagseguro', total: 20 });
    // Os que a rotina não estorna também não aparecem.
    for (const o of [{ status: 'confirmado' }, { pago: false, statusPagamento: 'aguardando' }, { statusPagamento: 'na_entrega', provedor: null, pagamento: null }, { sinal: 'pago' }, { provedor: 'gogem' }])
      await naLoja2(o);
    // O cancelado agora há pouco: a rotina ainda não passou (folga de 10 min).
    const recente = await pedido();
    await q(`update pedido_externo set unidade_id = $2 where id = $1`, [recente.id, loja2]);
    // De ontem a hoje, no horário da operação: o cancelado de 20 min atrás fica dentro mesmo perto da meia-noite.
    const hoje = hojeISO();
    const escopo = { tenantId: T, unidade: loja2, ini: `${somarDias(hoje, -1)} 00:00:00`, fim: `${hoje} 23:59:59` };
    const antes = await pixSemEstorno(db, escopo);
    expect(antes).toMatchObject({ quantos: 2, valor: 54, adicionaisQueFalharam: 0 });
    expect(antes.exemplos.map((x: any) => x.situacao)).toEqual(['sem_pedido_de_estorno', 'sem_pedido_de_estorno']);
    // A rotina enfileira exatamente os mesmos (os dois da conciliação e o recente, que ela pega na hora).
    await svc.enfileirar(T);
    const enfileirados = (await q(`select pedido_id from pedido_estorno where pedido_id in (select id from pedido_externo where unidade_id = $1)`, [loja2])).map((x) => x.pedido_id).sort();
    expect(enfileirados).toEqual([mp.id, pb.id, recente.id].sort());
    // Feito: some da conciliação. O que falhou volta, com a situação.
    falhar = (pg) => pg === pb.pagamento;
    for (let i = 0; i < TENTATIVAS_DO_ESTORNO; i++) await svc.volta(T);
    const depois = await pixSemEstorno(db, escopo);
    expect(depois).toMatchObject({ quantos: 1, valor: 20 });
    expect(depois.exemplos.map((x: any) => x.situacao)).toEqual(['estorno_falhou']);
  });

  it('a réplica que caiu no meio ("processando" há mais de 5 min) devolve a vez; a que está trabalhando agora, não', async () => {
    const preso = await pedido();
    const agora = await pedido();
    await svc.enfileirar(T);
    await q(`update pedido_estorno set situacao = 'processando', atualizado_em = now() - interval '6 minutes' where pedido_id = $1`, [preso.id]);
    await q(`update pedido_estorno set situacao = 'processando', atualizado_em = now() where pedido_id = $1`, [agora.id]);
    await svc.volta(T);
    expect(await estorno(preso.id)).toMatchObject({ situacao: 'feito' });
    expect(await estorno(agora.id)).toMatchObject({ situacao: 'processando' });
    expect(chamadas.filter((c) => c.pagamento === agora.pagamento)).toHaveLength(0);
  });

  // ── rodada 3 da auditoria do Financeiro (29/11/2026) ──────────────────────────────────────────────────────────────────

  it('FIN-R2-20 (lote): a vez de B vence enquanto o gateway responde por A e outra réplica estorna B — esta volta NÃO pede o 2º estorno de B', async () => {
    const a = await pedido();
    const b = await pedido();
    await svc.enfileirar(T);
    const outra = new EstornoPixService(db, gateway as any);
    duranteAChamada = async (pg) => {
      if (pg !== a.pagamento && pg !== b.pagamento) return;
      duranteAChamada = null;
      const o = pg === a.pagamento ? b : a; // o OUTRO do lote: a vez dele vence e a outra réplica o estorna
      await q(`update pedido_estorno set atualizado_em = now() - interval '6 minutes' where pedido_id = $1`, [o.id]);
      await outra.volta(T);
    };
    await svc.volta(T);
    for (const p of [a, b]) {
      expect(chamadas.filter((c) => c.pagamento === p.pagamento)).toHaveLength(1);
      expect(await estorno(p.id)).toMatchObject({ situacao: 'feito', tentativas: 1 });
    }
  });

  it('FIN-R3-05: a 3ª falha com o caso que NÃO grava não fecha o estorno calado — ele volta e, na vez seguinte, fecha COM o caso', async () => {
    const p = await pedido({ total: 19.9 });
    falhar = (pg) => pg === p.pagamento;
    await svc.volta(T);
    await svc.volta(T);
    // O caso do Atendimento é recusado pelo banco na 3ª falha (gatilho só desta empresa).
    await q(`create or replace function teste_recusa_caso_fin3c() returns trigger language plpgsql as $f$ begin raise exception 'caso recusado (teste)'; end $f$`);
    await q(`create trigger teste_recusa_caso_fin3c before insert on atendimento_chamado for each row when (new.tenant_id = '${T}'::uuid) execute function teste_recusa_caso_fin3c()`);
    try {
      await svc.volta(T).catch(() => undefined);
    } finally {
      await q(`drop trigger if exists teste_recusa_caso_fin3c on atendimento_chamado`);
      await q(`drop function if exists teste_recusa_caso_fin3c()`);
    }
    expect(await q(`select 1 from atendimento_chamado where pedido_id = $1`, [p.id])).toHaveLength(0);
    expect((await estorno(p.id)).situacao).not.toBe('falhou');
    // A vez vence (5 min) e a volta seguinte tenta de novo: a falha agora fecha JUNTO com o caso.
    await q(`update pedido_estorno set atualizado_em = now() - interval '6 minutes' where pedido_id = $1`, [p.id]);
    await svc.volta(T);
    expect(await estorno(p.id)).toMatchObject({ situacao: 'falhou' });
    expect(await q(`select prioridade from atendimento_chamado where pedido_id = $1`, [p.id])).toEqual([{ prioridade: 'urgente' }]);
  });

  // ── rodada 4 da auditoria do Financeiro (29/11/2026) ──────────────────────────────────────────────────────────────────

  // ── rodada 5 da auditoria do Financeiro (30/11/2026) ──────────────────────────────────────────────────────────────────

  it('FIN-R5-04: na última falha, a consulta mostra o Pix JÁ devolvido (a resposta se perdeu) — feito com o valor, sem caso; sem resposta, não fecha', async () => {
    const p = await pedido({ total: 10 });
    falhar = (pg) => pg === p.pagamento;
    jaFeitoPor.set(p.pagamento!, { feito: true, devolvido: 10 });
    for (let i = 0; i < 3; i++) await svc.volta(T);
    expect(await estorno(p.id)).toMatchObject({ situacao: 'feito', devolvido: '10.00' });
    expect(await q(`select 1 from atendimento_chamado where pedido_id = $1`, [p.id])).toHaveLength(0);
    // A consulta que não responde (informação ambígua): não manda devolver à mão — a vez volta.
    const q2 = await pedido({ total: 10 });
    falhar = (pg) => pg === q2.pagamento;
    jaFeitoPor.set(q2.pagamento!, new Error('PagBank order 503'));
    for (let i = 0; i < 3; i++) await svc.volta(T);
    expect((await estorno(q2.id)).situacao).toBe('pendente');
    expect(await q(`select 1 from atendimento_chamado where pedido_id = $1`, [q2.id])).toHaveLength(0);
  });

  it('FIN-R4-04 (rodada 5): o valor que ficou sem leitura (o provedor fora do ar) é lido de novo — SÓ a leitura — e a diferença vira caso; quem não informa fecha', async () => {
    const p = await pedido({ total: 10 }); // o estorno sai, mas sem o valor (a leitura complementar falhou)
    const semValor = await pedido({ total: 10 });
    valorLidoPor.set(p.pagamento!, [new Error('Mercado Pago status 503'), { informa: true, devolvido: 9.5 }]);
    valorLidoPor.set(semValor.pagamento!, [{ informa: false, devolvido: null }]);
    await svc.volta(T);
    expect(await estorno(p.id)).toMatchObject({ situacao: 'feito', devolvido: null });
    const atrasar = () => q(`update pedido_estorno set atualizado_em = now() - interval '6 minutes' where pedido_id = any($1::uuid[])`, [[p.id, semValor.id]]);
    await atrasar();
    await svc.volta(T); // a leitura falha: nada muda
    expect(await estorno(p.id)).toMatchObject({ devolvido: null, diferenca_avisada_em: null });
    await atrasar();
    await svc.volta(T); // a leitura volta: 9,50 de 10 → o caso da diferença
    expect(await estorno(p.id)).toMatchObject({ devolvido: '9.50' });
    expect(await q(`select prioridade from atendimento_chamado where pedido_id = $1`, [p.id])).toEqual([{ prioridade: 'normal' }]);
    expect(chamadas.filter((c) => c.pagamento === p.pagamento)).toHaveLength(1); // o estorno não se repetiu
    // o provedor que não informa: a conferência fecha, sem caso e sem novas leituras
    expect((await estorno(semValor.id)).diferenca_avisada_em).not.toBeNull();
    const lidas = leiturasDoValor.filter((x) => x === semValor.pagamento).length;
    await atrasar();
    await svc.volta(T);
    expect(leiturasDoValor.filter((x) => x === semValor.pagamento)).toHaveLength(lidas);
    expect(await q(`select 1 from atendimento_chamado where pedido_id = $1`, [semValor.id])).toHaveLength(0);
  });

  it('FIN-R4-06 (rodada 5): o protocolo de ANTES da 524 (sem protocolo_em) não vence na 1ª conferência — a janela começa nela e fica gravada', async () => {
    const p = await pedido({ provedor: 'rede', total: 15 });
    situacaoDoPedido.set(p.pagamento!, 'processando');
    await svc.volta(T);
    await q(`update pedido_estorno set protocolo_em = null, criado_em = now() - interval '5 days', atualizado_em = now() - interval '31 minutes' where pedido_id = $1`, [p.id]);
    await svc.volta(T);
    const e = await estorno(p.id);
    expect(e).toMatchObject({ situacao: 'pendente' });
    expect(e.protocolo_em).not.toBeNull(); // o marco gravado
    expect(await q(`select 1 from atendimento_chamado where pedido_id = $1`, [p.id])).toHaveLength(0);
  });

  it('FIN-R4-04: a devolução MENOR que o pago confirmada pelo PROTOCOLO avisa a diferença; a integral não', async () => {
    const parcial = await pedido({ provedor: 'rede', total: 10 });
    const integral = await pedido({ provedor: 'rede', total: 10 });
    for (const p of [parcial, integral]) situacaoDoPedido.set(p.pagamento!, 'processando');
    await svc.volta(T);
    desfecho.set(`est-${parcial.pagamento}`, 'feito');
    devolvidoNoDesfecho.set(`est-${parcial.pagamento}`, 9.5);
    desfecho.set(`est-${integral.pagamento}`, 'feito');
    devolvidoNoDesfecho.set(`est-${integral.pagamento}`, 10);
    await q(`update pedido_estorno set atualizado_em = now() - interval '31 minutes' where pedido_id = any($1::uuid[])`, [[parcial.id, integral.id]]);
    await svc.volta(T);
    expect(await estorno(parcial.id)).toMatchObject({ situacao: 'feito', devolvido: '9.50' });
    const casos = await q(`select prioridade, mensagem from atendimento_chamado where pedido_id = $1`, [parcial.id]);
    expect(casos).toHaveLength(1);
    expect(casos[0].prioridade).toBe('normal');
    expect(casos[0].mensagem).toMatch(/^O estorno do Pix do pedido #\d+ saiu, mas a Rede devolveu R\$\s?9,50 dos R\$\s?10,00 pagos: a diferença de R\$\s?0,50 \(a tarifa da Rede\)/);
    expect(await q(`select 1 from atendimento_chamado where pedido_id = $1`, [integral.id])).toHaveLength(0);
    await svc.volta(T);
    expect(await q(`select 1 from atendimento_chamado where pedido_id = $1`, [parcial.id])).toHaveLength(1); // um só
  });

  it('FIN-R3-05 (rodada 4): a diferença fica gravada com o "feito"; o caso que não grava é refeito sozinho na volta seguinte — UM só', async () => {
    const p = await pedido({ total: 10 });
    devolvidoPor.set(p.pagamento!, 9.5);
    await q(`create or replace function teste_recusa_caso_fin4c() returns trigger language plpgsql as $f$ begin raise exception 'caso recusado (teste)'; end $f$`);
    await q(`create trigger teste_recusa_caso_fin4c before insert on atendimento_chamado for each row when (new.tenant_id = '${T}'::uuid) execute function teste_recusa_caso_fin4c()`);
    try {
      await svc.volta(T).catch(() => undefined);
    } finally {
      await q(`drop trigger if exists teste_recusa_caso_fin4c on atendimento_chamado`);
      await q(`drop function if exists teste_recusa_caso_fin4c()`);
    }
    expect(await estorno(p.id)).toMatchObject({ situacao: 'feito', devolvido: '9.50', diferenca_avisada_em: null });
    expect(await q(`select 1 from atendimento_chamado where pedido_id = $1`, [p.id])).toHaveLength(0);
    await svc.volta(T);
    await svc.volta(T);
    expect(await q(`select prioridade from atendimento_chamado where pedido_id = $1`, [p.id])).toEqual([{ prioridade: 'normal' }]);
    expect((await estorno(p.id)).diferenca_avisada_em).not.toBeNull();
    expect(chamadas.filter((c) => c.pagamento === p.pagamento)).toHaveLength(1); // e o estorno não foi pedido de novo
  });

  it('FIN-R4-06: os 3 dias contam do RECEBIMENTO do protocolo — a fila antiga com o protocolo de agora espera; o protocolo de 4 dias vira caso', async () => {
    const p = await pedido({ provedor: 'rede', total: 15 });
    situacaoDoPedido.set(p.pagamento!, 'processando');
    await svc.volta(T);
    // A linha da fila nasceu há 5 dias (ficou falhando), mas o protocolo chegou AGORA: a 1ª conferência não vence.
    await q(`update pedido_estorno set criado_em = now() - interval '5 days', atualizado_em = now() - interval '31 minutes' where pedido_id = $1`, [p.id]);
    await svc.volta(T);
    expect(await estorno(p.id)).toMatchObject({ situacao: 'pendente', estorno_id: `est-${p.pagamento}` });
    expect(await q(`select 1 from atendimento_chamado where pedido_id = $1`, [p.id])).toHaveLength(0);
    // O protocolo de verdade antigo (4 dias): caso urgente.
    await q(`update pedido_estorno set protocolo_em = now() - interval '4 days', atualizado_em = now() - interval '31 minutes' where pedido_id = $1`, [p.id]);
    await svc.volta(T);
    expect(await estorno(p.id)).toMatchObject({ situacao: 'falhou' });
    expect(await q(`select prioridade from atendimento_chamado where pedido_id = $1`, [p.id])).toEqual([{ prioridade: 'urgente' }]);
  });

  describe('FIN-R3-04: o estorno que o provedor deixa EM PROCESSAMENTO (a Rede responde 360)', () => {
    const daqui30min = (id: string) => q(`update pedido_estorno set atualizado_em = now() - interval '31 minutes' where pedido_id = $1`, [id]);

    it('não vira "feito": guarda o protocolo, confere depois (a cada 30 min, sem pedir de novo) e só fecha com o desfecho', async () => {
      const p = await pedido({ provedor: 'rede', total: 42 });
      situacaoDoPedido.set(p.pagamento!, 'processando');
      await svc.volta(T);
      expect(await estorno(p.id)).toMatchObject({ situacao: 'pendente', estorno_id: `est-${p.pagamento}`, feito_em: null });
      // logo depois: nem pede de novo nem confere
      await svc.volta(T);
      expect(chamadas.filter((c) => c.pagamento === p.pagamento)).toHaveLength(1);
      expect(conferidos).toEqual([]);
      // 30 min depois: confere pelo protocolo — ainda em processamento, segue esperando
      await daqui30min(p.id);
      await svc.volta(T);
      expect(conferidos).toEqual([`est-${p.pagamento}`]);
      expect(await estorno(p.id)).toMatchObject({ situacao: 'pendente', estorno_id: `est-${p.pagamento}` });
      // o desfecho chega: feito, sem um 2º pedido de estorno e sem caso
      desfecho.set(`est-${p.pagamento}`, 'feito');
      await daqui30min(p.id);
      await svc.volta(T);
      expect(await estorno(p.id)).toMatchObject({ situacao: 'feito', estorno_id: `est-${p.pagamento}` });
      expect(chamadas.filter((c) => c.pagamento === p.pagamento)).toHaveLength(1);
      expect(await q(`select 1 from atendimento_chamado where pedido_id = $1`, [p.id])).toHaveLength(0);
    });

    it('a devolução NEGADA volta à fila sem o protocolo e pede de novo; a que fica sem desfecho por 3 dias vira caso URGENTE com o protocolo', async () => {
      const negada = await pedido({ provedor: 'rede' });
      situacaoDoPedido.set(negada.pagamento!, 'processando');
      await svc.volta(T);
      desfecho.set(`est-${negada.pagamento}`, 'negado');
      situacaoDoPedido.delete(negada.pagamento!); // o 2º pedido sai de vez
      await daqui30min(negada.id);
      await svc.volta(T);
      expect(await estorno(negada.id)).toMatchObject({ situacao: 'pendente', estorno_id: null });
      await svc.volta(T);
      expect(await estorno(negada.id)).toMatchObject({ situacao: 'feito', tentativas: 2 });
      expect(chamadas.filter((c) => c.pagamento === negada.pagamento)).toHaveLength(2);

      const semDesfecho = await pedido({ provedor: 'rede', total: 25 });
      situacaoDoPedido.set(semDesfecho.pagamento!, 'processando');
      await svc.volta(T);
      await q(`update pedido_estorno set protocolo_em = now() - interval '4 days', atualizado_em = now() - interval '31 minutes' where pedido_id = $1`, [semDesfecho.id]);
      await svc.volta(T);
      expect(await estorno(semDesfecho.id)).toMatchObject({ situacao: 'falhou' });
      const casos = await q(`select prioridade, mensagem from atendimento_chamado where pedido_id = $1`, [semDesfecho.id]);
      expect(casos).toHaveLength(1);
      expect(casos[0].prioridade).toBe('urgente');
      expect(casos[0].mensagem).toMatch(
        new RegExp(`^O estorno do Pix do pedido #\\d+ \\(R\\$\\s?25,00\\) foi pedido à Rede, mas ela não confirmou a devolução em 3 dias: confira no portal da Rede se o dinheiro voltou ao cliente e, se não voltou, devolva pelo app da Rede\\. Protocolo da devolução: est-${semDesfecho.pagamento}$`),
      );
    });
  });

  describe('FIN-R3-03: o Pix do sinal que chega DEPOIS do cancelamento da encomenda', () => {
    const fetchAntes = global.fetch;
    const mpEnvAntes = process.env.MP_ACCESS_TOKEN;
    const pedidosAoMp: string[] = [];
    const u = {} as any;
    const deliveryFalso = { aceitar: async () => undefined, notificarN8n: async () => undefined, cancelarSistema: async () => undefined } as any;
    const cardapio = new CardapioService(db, u, deliveryFalso, u, u, u, u, u);
    beforeAll(async () => {
      delete process.env.MP_ACCESS_TOKEN;
      await q(`insert into cardapio_config (tenant_id, token, ativo, auto_kds) values ($1, $2, true, false) on conflict do nothing`, [T, `tk-${randomUUID()}`]);
      await q(`insert into integracao (tenant_id, canal, ativo, token) values ($1, 'mercadopago', true, 'token-de-teste') on conflict do nothing`, [T]);
      // O Mercado Pago de mentira: o Pix do sinal está aprovado; o pedido de devolução direto "cai" (o processo morre antes).
      global.fetch = (async (url: any, init: any) => {
        const caminho = new URL(String(url)).pathname;
        if (/\/refunds$/.test(caminho)) {
          pedidosAoMp.push(`${init?.method ?? 'GET'} ${caminho}`);
          throw new TypeError('fetch failed');
        }
        const m = caminho.match(/^\/v1\/payments\/([^/]+)$/);
        if (!m) throw new Error(`fetch inesperado: ${url}`);
        return new Response(JSON.stringify({ id: m[1], status: 'approved', external_reference: null }), { status: 200, headers: { 'content-type': 'application/json' } });
      }) as any;
    });
    afterAll(() => {
      global.fetch = fetchAntes;
      if (mpEnvAntes === undefined) delete process.env.MP_ACCESS_TOKEN;
      else process.env.MP_ACCESS_TOKEN = mpEnvAntes;
    });

    it('a devolução fica gravada NA MESMA transação da confirmação: o processo que cai logo depois não perde o estorno; o aviso repetido não vira "pago"', async () => {
      const pagamento = `pay-${randomUUID().slice(0, 8)}`;
      const [r] = await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, itens, total, status, pago, status_pagamento, gateway_provider, gateway_payment_id,
                                     sinal_status, sinal_pct, sinal_valor, display_id, cliente_nome, cliente_telefone, cancelado_em, agendamento)
         values ($1, $2, 'cardapio', 'retirada', '[]', 100, 'cancelado', false, 'aguardando', 'mercadopago', $3, 'pendente', '30', 30, '4321',
                 'Cliente Teste', '21900000000', now(), now() + interval '2 days')
         returning id`,
        [T, loja, pagamento],
      );
      // O provedor avisa — e repete o aviso (FIN-R2-17: o repetido não pode virar "pedido pago"; CAR-B-04: nem sai o aviso
      // "Encomenda confirmada" ao cliente).
      let avisos = 0;
      const avisoAntes = (cardapio as any).avisarSinalPago;
      (cardapio as any).avisarSinalPago = async () => {
        avisos++;
      };
      try {
        for (let i = 0; i < 3; i++) await cardapio.webhookMercadoPago(pagamento);
      } finally {
        (cardapio as any).avisarSinalPago = avisoAntes;
      }
      expect(avisos).toBe(0);
      const gravado = async () => (await q(`select pago, status_pagamento, sinal_status from pedido_externo where id = $1`, [r.id]))[0];
      expect(await gravado()).toEqual({ pago: false, status_pagamento: 'sinal_pago', sinal_status: 'reembolso_pendente' });
      expect(await q(`select situacao, valor, provedor from pedido_estorno where pedido_id = $1`, [r.id])).toEqual([{ situacao: 'pendente', valor: '30.00', provedor: 'mercadopago' }]);
      // A fila devolve — o pedido direto ao Mercado Pago nem existe mais (era o que se perdia se o processo caísse ali).
      expect(pedidosAoMp).toEqual([]);
      await svc.volta(T);
      expect(chamadas.filter((c) => c.pagamento === pagamento)).toHaveLength(1);
      expect(await estorno(r.id)).toMatchObject({ situacao: 'feito' });
      expect(await gravado()).toEqual({ pago: false, status_pagamento: 'sinal_pago', sinal_status: 'reembolsado' });
    });

    // A família do FIN-R3-03 (rodada 3, achado da correção): o CLIENTE cancela a encomenda com o sinal pago — o cardápio pedia a
    // devolução ao provedor antes de cancelar, sem nada gravado. Agora a transação do cancelamento (o `cancelarSistema` de
    // verdade) põe o sinal na fila.
    it('o cliente cancela a encomenda com o sinal pago: a devolução entra na fila NA transação do cancelamento — nenhum pedido direto ao provedor', async () => {
      const delivery = new DeliveryService(db, u, u, u, u, u, { flashPedidos: () => undefined } as any);
      const comDelivery = new CardapioService(db, u, delivery, u, u, u, u, u);
      const [{ token }] = await q(`select token from cardapio_config where tenant_id = $1`, [T]);
      const pagamento = `pay-${randomUUID().slice(0, 8)}`;
      const ref = `ref-${randomUUID().slice(0, 8)}`;
      const [r] = await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, itens, total, status, pago, status_pagamento, gateway_provider, gateway_payment_id,
                                     sinal_status, sinal_pct, sinal_valor, display_id, cliente_nome, cliente_telefone, client_ref, agendamento, cancelavel_ate)
         values ($1, $2, 'cardapio', 'retirada', '[]', 100, 'novo', false, 'sinal_pago', 'mercadopago', $3, 'pago', '40', 40, '4322',
                 'Cliente Teste', '21900000000', $4, now() + interval '3 days', now() + interval '2 days')
         returning id`,
        [T, loja, pagamento, ref],
      );
      pedidosAoMp.length = 0;
      const resp: any = await comDelivery.cancelarEncomendaPublico(token, r.id, undefined, ref);
      expect(resp).toEqual({ ok: true, reembolso: 'estorno_pendente' });
      expect(pedidosAoMp).toEqual([]); // o pedido direto ao Mercado Pago (o que se perdia se o processo caísse) não sai
      expect((await q(`select status, sinal_status from pedido_externo where id = $1`, [r.id]))[0]).toEqual({ status: 'cancelado', sinal_status: 'reembolso_pendente' });
      expect(await q(`select situacao, valor, provedor from pedido_estorno where pedido_id = $1`, [r.id])).toEqual([{ situacao: 'pendente', valor: '40.00', provedor: 'mercadopago' }]);
      // O evento da loja que cancelou (ou um 2º pedido) não pede de novo: a fila já tem a linha.
      expect(await comDelivery.reembolsarSinal(T, r.id)).toEqual({ ok: false });
      await svc.volta(T);
      expect(chamadas.filter((c) => c.pagamento === pagamento)).toHaveLength(1);
      expect((await q(`select sinal_status from pedido_externo where id = $1`, [r.id]))[0]).toEqual({ sinal_status: 'reembolsado' });
    });
  });

  // A família do FIN-R3-04 (rodada 3): a conciliação do Mister mostrava o estorno que espera o desfecho do provedor como
  // "estorno parado". Agora é "aguardando o banco", com o protocolo, até o prazo do desfecho (3 dias); depois, parado.
  it('conciliação do Mister: o estorno em processamento aparece "aguardando o banco" com o protocolo; passado o prazo, "parado"', async () => {
    const [{ id: loja3 }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja do protocolo') returning id`, [T]);
    const naLoja3 = async () => {
      const p = await pedido({ total: 31 });
      await q(`update pedido_externo set unidade_id = $2, cancelado_em = now() - interval '20 minutes' where id = $1`, [p.id, loja3]);
      return p;
    };
    const aguardando = await naLoja3();
    const vencido = await naLoja3();
    // Os dois com o estorno pedido e EM PROCESSAMENTO na Rede (a linha `pendente` com o protocolo, conferida agora há pouco).
    for (const [p, dias] of [[aguardando, 0], [vencido, 4]] as const)
      await q(
        `insert into pedido_estorno (tenant_id, pedido_id, provedor, valor, situacao, tentativas, estorno_id, criado_em, atualizado_em)
         values ($1, $2, 'rede', 31, 'pendente', 1, $3, now() - make_interval(days => $4::int), now())`,
        [T, p.id, `prot-${p.pagamento}`, dias],
      );
    const hoje = hojeISO();
    const r = await pixSemEstorno(db, { tenantId: T, unidade: loja3, ini: `${somarDias(hoje, -1)} 00:00:00`, fim: `${hoje} 23:59:59` });
    const porProtocolo = Object.fromEntries(r.exemplos.map((x: any) => [x.protocolo, x.situacao]));
    expect(porProtocolo).toEqual({ [`prot-${aguardando.pagamento}`]: 'aguardando_banco', [`prot-${vencido.pagamento}`]: 'estorno_parado' });
    expect(r.quantos).toBe(2);
  });

  // ── rodada 6 da auditoria do Financeiro (30/11/2026) ──
  it('FIN-R6-01 (a fila do estorno): a falha do enfileirar (o pedido apagado no meio — a chave estrangeira) não para a volta: a fila anda', async () => {
    const p = await pedido({ total: 15 });
    await svc.enfileirar(T);
    (svc as any).enfileirar = async () => {
      throw new Error('inserção em "pedido_estorno" viola a chave estrangeira "pedido_estorno_pedido_id_fkey" (teste)');
    };
    try {
      expect(await svc.volta(T)).toMatchObject({ enfileirados: 0 });
    } finally {
      delete (svc as any).enfileirar; // volta o do serviço
    }
    expect(await estorno(p.id)).toMatchObject({ situacao: 'feito' });
  });

  it('FIN-R5-04 (rodada 6): sem resposta nenhuma do provedor, o estorno fica A CONFIRMAR (não "falhou") — o caso manda conferir antes; a leitura que volta confirma, sem pedir de novo', async () => {
    const [{ id: lojaR6 }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja do a confirmar') returning id`, [T]);
    const p = await pedido({ total: 10, provedor: 'pagseguro' });
    await q(`update pedido_externo set unidade_id = $2, cancelado_em = now() - interval '20 minutes' where id = $1`, [p.id, lojaR6]);
    // O PagBank aceitou o cancelamento mas a resposta se perdeu; daí em diante, nem o pedido nem a consulta respondem.
    falhar = (pg) => pg === p.pagamento;
    jaFeitoPor.set(p.pagamento!, new Error('PagBank order 503'));
    for (let i = 0; i < 5; i++) await svc.volta(T);
    expect(await estorno(p.id)).toMatchObject({ situacao: 'pendente', tentativas: 5 });
    const casos = await q(`select prioridade, mensagem from atendimento_chamado where pedido_id = $1`, [p.id]);
    expect(casos).toHaveLength(1);
    expect(casos[0].prioridade).toBe('urgente');
    expect(casos[0].mensagem).toMatch(
      /^Não deu para confirmar se o estorno do Pix do pedido #\d+ \(R\$ 10,00\) saiu: o PagBank não respondeu às consultas\. ANTES de devolver à mão, confira no app do PagBank se a devolução já aparece — se aparece, não devolva de novo\./,
    );
    expect(casos[0].mensagem).not.toMatch(/não saiu: devolva o valor/);
    // A conciliação do Mister vê o mesmo (V74): "a confirmar", não "falhou" nem "parado".
    const hoje = hojeISO();
    const escopo = { tenantId: T, unidade: lojaR6, ini: `${somarDias(hoje, -1)} 00:00:00`, fim: `${hoje} 23:59:59` };
    expect((await pixSemEstorno(db, escopo)).exemplos.map((x: any) => x.situacao)).toEqual(['estorno_a_confirmar']);
    const pedidos = chamadas.filter((c) => c.pagamento === p.pagamento).length;
    expect(pedidos).toBe(5);
    // Antes dos 5 min, nada; depois, SÓ a leitura — e o PagBank respondeu: já devolvido.
    await svc.volta(T);
    jaFeitoPor.set(p.pagamento!, { feito: true, devolvido: 10 });
    await q(`update pedido_estorno set atualizado_em = now() - interval '6 minutes' where pedido_id = $1`, [p.id]);
    await svc.volta(T);
    expect(await estorno(p.id)).toMatchObject({ situacao: 'feito', devolvido: '10.00' });
    expect(chamadas.filter((c) => c.pagamento === p.pagamento)).toHaveLength(pedidos); // nunca pediu de novo
    const normais = await q(`select mensagem from atendimento_chamado where pedido_id = $1 and prioridade = 'normal'`, [p.id]);
    expect(normais.map((c: any) => c.mensagem)).toEqual([
      expect.stringMatching(/^Confirmado: o estorno do Pix do pedido #\d+ \(R\$ 10,00\) saiu — o PagBank devolveu R\$ 10,00 ao cliente\. Não devolva à mão\.$/),
    ]);
    expect((await pixSemEstorno(db, escopo)).quantos).toBe(0);

    // A Rede responde que NÃO devolveu: `falhou` e o caso "NÃO saiu" (o de conferir já estava na fila).
    const r = await pedido({ total: 10, provedor: 'rede' });
    falhar = (pg) => pg === r.pagamento;
    jaFeitoPor.set(r.pagamento!, new Error('Rede status 503'));
    for (let i = 0; i < 5; i++) await svc.volta(T);
    expect(await estorno(r.id)).toMatchObject({ situacao: 'pendente', tentativas: 5 });
    jaFeitoPor.set(r.pagamento!, { feito: false, devolvido: null });
    await q(`update pedido_estorno set atualizado_em = now() - interval '6 minutes' where pedido_id = $1`, [r.id]);
    await svc.volta(T);
    expect(await estorno(r.id)).toMatchObject({ situacao: 'falhou' });
    const daRede = await q(`select prioridade, mensagem from atendimento_chamado where pedido_id = $1 order by criado_em`, [r.id]);
    expect(daRede.map((c: any) => c.prioridade)).toEqual(['urgente', 'urgente']);
    expect(daRede[1].mensagem).toMatch(/^Confirmado: o estorno do Pix do pedido #\d+ \(R\$ 10,00\) NÃO saiu — a Rede respondeu que a devolução não aparece\./);
    expect(chamadas.filter((c) => c.pagamento === r.pagamento)).toHaveLength(5);
  });

  it('FIN-R4-04 (rodada 6): o Mercado Pago confirma o reembolso de R$ 10 pelo protocolo e o pagamento ainda mostra ZERO — nada de "voltou R$ 0" nem caso; quando o pagamento atualiza, fecha sem caso', async () => {
    // O Mercado Pago de mentira, pela API (o `fetch`): o reembolso aprovado de R$ 10; o pagamento atualiza depois.
    let devolvidoNoPagamento = 0;
    const fetchAntes = global.fetch;
    global.fetch = (async (url: any) => {
      const u = new URL(String(url));
      if (u.hostname !== 'api.mercadopago.com') throw new Error(`fora do teste: ${u.hostname}`);
      if (/\/refunds\//.test(u.pathname)) return { ok: true, status: 200, json: async () => ({ id: 555, status: 'approved', amount: 10 }) } as any;
      return { ok: true, status: 200, json: async () => ({ transaction_amount: 10, transaction_amount_refunded: devolvidoNoPagamento }) } as any;
    }) as any;
    // O CardapioService de verdade nessas duas leituras (o token da loja de mentira).
    const real = Object.create(CardapioService.prototype);
    real.resolveMpToken = async () => 'tk-teste';
    const conferirAntes = gateway.conferirEstorno;
    const lerAntes = gateway.valorDevolvido;
    // Só para o pedido deste teste (a fila é de todas as empresas do banco: os outros seguem com o gateway de mentira).
    const p = await pedido({ total: 10 });
    (gateway as any).conferirEstorno = (...a: any[]) => (a[2] === p.pagamento ? real.conferirEstorno(...a) : (conferirAntes as any)(...a));
    (gateway as any).valorDevolvido = (...a: any[]) => (a[2] === p.pagamento ? real.valorDevolvido(...a) : (lerAntes as any)(...a));
    try {
      situacaoDoPedido.set(p.pagamento!, 'processando'); // o reembolso fica em processamento: o protocolo
      await svc.volta(T);
      expect(await estorno(p.id)).toMatchObject({ situacao: 'pendente', estorno_id: `est-${p.pagamento}` });
      // A conferência do protocolo (30 min depois): aprovado de R$ 10, mas o pagamento ainda diz 0.
      await q(`update pedido_estorno set atualizado_em = now() - interval '31 minutes' where pedido_id = $1`, [p.id]);
      await svc.volta(T);
      expect(await estorno(p.id)).toMatchObject({ situacao: 'feito', devolvido: null });
      expect(await q(`select 1 from atendimento_chamado where pedido_id = $1`, [p.id])).toHaveLength(0);
      // A leitura de 5 em 5 min: o pagamento ainda em zero — continua sem valor e sem caso.
      const atrasar = () => q(`update pedido_estorno set atualizado_em = now() - interval '6 minutes' where pedido_id = $1`, [p.id]);
      await atrasar();
      await svc.volta(T);
      expect(await estorno(p.id)).toMatchObject({ devolvido: null, diferenca_avisada_em: null });
      expect(await q(`select 1 from atendimento_chamado where pedido_id = $1`, [p.id])).toHaveLength(0);
      // O Mercado Pago atualizou o pagamento: R$ 10 — gravado, e nenhum caso de diferença.
      devolvidoNoPagamento = 10;
      await atrasar();
      await svc.volta(T);
      expect(await estorno(p.id)).toMatchObject({ devolvido: '10.00' });
      await svc.volta(T);
      expect(await q(`select 1 from atendimento_chamado where pedido_id = $1`, [p.id])).toHaveLength(0);
      expect(chamadas.filter((c) => c.pagamento === p.pagamento)).toHaveLength(1); // o estorno não se repetiu
    } finally {
      global.fetch = fetchAntes;
      (gateway as any).conferirEstorno = conferirAntes;
      (gateway as any).valorDevolvido = lerAntes;
    }
  });

  // O BANCO DIVIDIDO DO CI (V72/V84): os arquivos de teste rodam juntos no MESMO banco, e a rotina varre todas as empresas em lotes
  // de 20 (o cancelamento mais antigo, a atualização mais antiga). Três falhas no CI de 01/12, cada vez num teste: a volta pegava as
  // linhas de outra spec, os 20 do lote eram todos dela, e o pedido que ela apagava no meio derrubava o `enfileirar` (a chave
  // estrangeira). Aqui a outra spec é simulada: as linhas dela NA FRENTE da fila e o pedido dela apagado na hora da gravação.
  it('banco dividido (V72/V84): as linhas de OUTRA empresa na frente da fila e o pedido dela apagado no meio não tiram a vez desta', async () => {
    const O = randomUUID();
    const fn = `teste_apaga_no_meio_${O.replace(/-/g, '').slice(0, 12)}`;
    await q(`insert into empresa (id, nome) values ($1, 'outra spec do estorno')`, [O]);
    const [{ id: lojaO }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja da outra spec') returning id`, [O]);
    try {
      // 50 cancelados pagos da outra empresa, de ontem (mais antigos que o deste teste): 25 já na fila, pendentes e mais velhos que
      // qualquer um daqui (a vez é dos 20 com a atualização mais antiga); 25 ainda fora dela (o lote do enfileirar é dos 20 com o
      // cancelamento mais antigo).
      await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, itens, total, status, pago, status_pagamento, gateway_provider,
                                     gateway_payment_id, display_id, cliente_nome, cliente_telefone, cancelado_em, criado_em)
         select $1, $2, 'cardapio', 'entrega', '[]', 10, 'cancelado', true, 'aprovado', 'mercadopago',
                'outra-' || $3 || '-' || g, (2000 + g)::text, 'Outra spec', '21900000000', now() - interval '1 day', now() - interval '1 day'
           from generate_series(1, 50) g`,
        [O, lojaO, O.slice(0, 8)],
      );
      await q(
        `insert into pedido_estorno (tenant_id, pedido_id, provedor, valor, atualizado_em)
         select tenant_id, id, gateway_provider, total, now() - interval '2 hours' from pedido_externo where tenant_id = $1 order by id limit 25`,
        [O],
      );
      // A outra spec apaga o pedido dela ENQUANTO esta grava a fila: um gatilho só deste teste (só nas linhas da outra empresa).
      await q(`create function ${fn}() returns trigger language plpgsql as $f$ begin delete from pedido_externo where id = new.pedido_id; return new; end $f$`);
      await q(`create trigger ${fn} before insert on pedido_estorno for each row when (new.tenant_id = '${O}'::uuid) execute function ${fn}()`);

      const p = await pedido({ total: 21 });
      // O `enfileirar` desta empresa não toca no pedido da outra (antes: a chave estrangeira derrubava a gravação inteira).
      await svc.enfileirar(T);
      expect(await estorno(p.id)).toMatchObject({ situacao: 'pendente', valor: '21.00' });
      // A volta desta empresa estorna o seu, sem chamar o gateway pela outra (antes: os 20 da vez eram todos dela).
      await svc.volta(T);
      expect(await estorno(p.id)).toMatchObject({ situacao: 'feito', estorno_id: `est-${p.pagamento}` });
      expect(chamadas.filter((c) => c.tenantId === O)).toEqual([]);
      expect(await q(`select count(*)::int as n from pedido_estorno where tenant_id = $1 and situacao = 'pendente'`, [O])).toEqual([{ n: 25 }]);
    } finally {
      await q(`drop trigger if exists ${fn} on pedido_estorno`).catch(() => {});
      await q(`drop function if exists ${fn}()`).catch(() => {});
      for (const t of ['pedido_estorno', 'pedido_externo', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [O]).catch(() => {});
      await q(`delete from empresa where id = $1`, [O]).catch(() => {});
    }
  });
});
