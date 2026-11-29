import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { EstornoPixService, TENTATIVAS_DO_ESTORNO } from './estorno-pix.service';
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
  const gateway = {
    reembolsarPagamentoTotal: async (tenantId: string, provedor: string, pagamento: string) => {
      chamadas.push({ tenantId, provedor, pagamento });
      if (duranteAChamada) await duranteAChamada(pagamento);
      await new Promise((r) => setTimeout(r, 30)); // a chamada leva tempo: duas réplicas juntas se cruzam aqui
      if (falhar(pagamento)) throw new Error('Mercado Pago refund 400: saldo insuficiente');
      return { id: `est-${pagamento}`, status: 'approved', devolvido: devolvidoPor.get(pagamento) ?? null };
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
    for (const arq of ['342_robo_pausa_e_config.sql', '372_pedido_estorno.sql', '373_pedido_adicional_pix.sql'])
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
    // os pedidos de outros testes (de outras empresas) também podem entrar: a conferência é sempre pelo pedido
  });
  afterAll(async () => {
    for (const t of ['pedido_estorno', 'atendimento_chamado', 'pedido_externo', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from empresa where id = $1`, [T]).catch(() => {});
    await pool.end();
  });

  it('o gateway devolveu MENOS que o pago (ficou com a tarifa — ERR-472): o estorno fica feito e a loja recebe um caso normal com a diferença', async () => {
    const p = await pedido({ total: 65 });
    devolvidoPor.set(p.pagamento!, 64.54);
    await svc.volta();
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
    await svc.volta();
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
    await svc.volta();
    const meus = chamadas.filter((c) => c.tenantId === T).map((c) => [c.provedor, c.pagamento]).sort();
    expect(meus).toEqual([['mercadopago', mp.pagamento], ['pagseguro', pb.pagamento], ['rede', rede.pagamento]].sort());
    for (const p of [mp, pb, rede]) expect(await estorno(p.id)).toMatchObject({ situacao: 'feito', estorno_id: `est-${p.pagamento}`, tentativas: 1, valor: '34.00' });
    for (const p of [naoCancelado, naoPago, naEntrega, encomenda, outroMeio]) expect(await estorno(p.id)).toBeUndefined();
  });

  it('FIN-R2-19: o cancelamento que chega à nuvem DEPOIS de 30 dias (a loja ficou sem internet) entra na fila — dentro do prazo do Pix, estorna; fora, vira caso', async () => {
    // Cancelado há 31 dias, pago há 32: o Pix ainda devolve (90 dias). Antes ficava fora da fila para sempre (janela de 30 dias).
    const tardio = await pedido({ diasAtras: 31, pagoHaDias: 32 });
    // Cancelado e pago há 120 dias: o Pix não devolve mais — nunca some calado, vira caso para uma pessoa.
    const muitoTardio = await pedido({ diasAtras: 119, pagoHaDias: 120 });
    // O controle: cancelado há 29 dias.
    const controle = await pedido({ diasAtras: 29, pagoHaDias: 30 });
    for (let i = 0; i < 3; i++) await svc.volta();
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
    await svc.enfileirar();
    const outra = new EstornoPixService(db, gateway as any);
    // Enquanto o gateway responde à 1ª réplica: a vez dela vence (5 min) e a 2ª pega, estorna e grava "feito". Aí a 1ª volta
    // com erro de transporte.
    falhar = () => false;
    // (o gancho vale uma vez só, para este pedido: a chamada da 2ª réplica, lá dentro, já não o vê)
    duranteAChamada = async (pg) => {
      if (pg !== p.pagamento) return;
      duranteAChamada = null;
      await q(`update pedido_estorno set atualizado_em = now() - interval '6 minutes' where pedido_id = $1`, [p.id]);
      await outra.volta();
      falhar = (x) => x === p.pagamento; // a resposta da 1ª chega como falha
    };
    await svc.volta();
    expect(await estorno(p.id)).toMatchObject({ situacao: 'feito', tentativas: 1, erro: null });
    falhar = () => false;
    await svc.volta();
    await svc.volta();
    // 2 chamadas: a da 1ª réplica (atrasada) e a da 2ª. Antes, a 1ª devolvia a "pendente" e a volta seguinte pedia de novo (3ª).
    expect(chamadas.filter((c) => c.pagamento === p.pagamento)).toHaveLength(2);
    expect(await estorno(p.id)).toMatchObject({ situacao: 'feito' });
  });

  it('UM estorno por pedido: outra volta não chama de novo; duas réplicas ao mesmo tempo, uma chamada só', async () => {
    const p = await pedido();
    await svc.volta();
    await svc.volta();
    expect(chamadas.filter((c) => c.pagamento === p.pagamento)).toHaveLength(1);
    const outro = new EstornoPixService(db, gateway as any);
    const juntos = await pedido();
    await Promise.all([svc.volta(), outro.volta(), svc.volta()]);
    expect(chamadas.filter((c) => c.pagamento === juntos.pagamento)).toHaveLength(1);
    expect(await estorno(juntos.id)).toMatchObject({ situacao: 'feito', tentativas: 1 });
  });

  it(`a falha tenta de novo; na ${TENTATIVAS_DO_ESTORNO}ª vira caso URGENTE no Atendimento (devolver à mão) — e não tenta mais`, async () => {
    const p = await pedido({ total: 57.5 });
    falhar = (pg) => pg === p.pagamento;
    await svc.volta();
    expect(await estorno(p.id)).toMatchObject({ situacao: 'pendente', tentativas: 1, erro: 'Mercado Pago refund 400: saldo insuficiente' });
    await svc.volta();
    expect(await estorno(p.id)).toMatchObject({ situacao: 'pendente', tentativas: 2 });
    expect(await q(`select 1 from atendimento_chamado where pedido_id = $1`, [p.id])).toHaveLength(0);
    await svc.volta();
    expect(await estorno(p.id)).toMatchObject({ situacao: 'falhou', tentativas: 3 });
    const [caso] = await q(`select tipo, prioridade, mensagem, pedido_numero, cliente, telefone, unidade_id from atendimento_chamado where pedido_id = $1`, [p.id]);
    expect(caso).toMatchObject({ tipo: 'atendimento', prioridade: 'urgente', cliente: 'Cliente Teste', telefone: '21900000000', unidade_id: loja });
    expect(caso.mensagem).toMatch(/^O estorno do Pix do pedido #\d+ \(R\$\s?57,50\) não saiu: devolva o valor ao cliente pelo app do Mercado Pago\. Motivo do Mercado Pago: Mercado Pago refund 400: saldo insuficiente$/);
    expect(eventos.map((e) => e.n)).toContain('atendimento.novo');
    // falhou: não tenta mais, nem abre outro caso
    await svc.volta();
    expect(chamadas.filter((c) => c.pagamento === p.pagamento)).toHaveLength(3);
    expect(await q(`select 1 from atendimento_chamado where pedido_id = $1`, [p.id])).toHaveLength(1);
  });

  it('pago há mais de 90 dias (o Pix não devolve mais): nem chama o gateway — caso URGENTE com o motivo do prazo', async () => {
    const p = await pedido({ pagoHaDias: 91 });
    const dentro = await pedido({ pagoHaDias: 89 });
    await svc.volta();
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
    await svc.enfileirar();
    const enfileirados = (await q(`select pedido_id from pedido_estorno where pedido_id in (select id from pedido_externo where unidade_id = $1)`, [loja2])).map((x) => x.pedido_id).sort();
    expect(enfileirados).toEqual([mp.id, pb.id, recente.id].sort());
    // Feito: some da conciliação. O que falhou volta, com a situação.
    falhar = (pg) => pg === pb.pagamento;
    for (let i = 0; i < TENTATIVAS_DO_ESTORNO; i++) await svc.volta();
    const depois = await pixSemEstorno(db, escopo);
    expect(depois).toMatchObject({ quantos: 1, valor: 20 });
    expect(depois.exemplos.map((x: any) => x.situacao)).toEqual(['estorno_falhou']);
  });

  it('a réplica que caiu no meio ("processando" há mais de 5 min) devolve a vez; a que está trabalhando agora, não', async () => {
    const preso = await pedido();
    const agora = await pedido();
    await svc.enfileirar();
    await q(`update pedido_estorno set situacao = 'processando', atualizado_em = now() - interval '6 minutes' where pedido_id = $1`, [preso.id]);
    await q(`update pedido_estorno set situacao = 'processando', atualizado_em = now() where pedido_id = $1`, [agora.id]);
    await svc.volta();
    expect(await estorno(preso.id)).toMatchObject({ situacao: 'feito' });
    expect(await estorno(agora.id)).toMatchObject({ situacao: 'processando' });
    expect(chamadas.filter((c) => c.pagamento === agora.pagamento)).toHaveLength(0);
  });
});
