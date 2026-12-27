import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { hojeISO } from '../../common/data';
import { repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import * as schema from '../../db/schema';
import { DeliveryService } from './delivery.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O RECEBIMENTO DE UM PEDIDO ENTRA INTEIRO (ERR-579). Finalizar a entrega, "Receber pagamento" e "Cobrar e entregar" gravavam a divisão,
// o pedido pago e o lançamento no caixa em passos soltos. Uma falha no meio deixava o pedido pago com o dinheiro fora da gaveta, e a
// nova tentativa, vendo `pago`, não refazia o resto. Sem caixa aberto, a divisão ficava gravada. Dois toques juntos duplicavam a divisão.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('recebimento-atomico-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('o recebimento do pedido entra inteiro ou não entra (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await repetirNaCorridaDeCatalogo(() => pool.query(s, p))).rows;
  const empresas: string[] = [];

  afterAll(async () => {
    if (empresas.length) {
      for (const t of ['pedido_externo_pagamento', 'pedido_externo', 'lancamento_caixa', 'comanda', 'caixa_sessao', 'forma_pagamento'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  /** O serviço com o que vem DEPOIS do recebimento trocado por uma conclusão simples: aqui importa o que o recebimento grava. */
  function servico(banco: any = db) {
    const s = new (DeliveryService as any)(banco, { baixarEstoqueExterno: async () => undefined }) as any;
    s.dispararWebhook = async () => undefined;
    s.statusBackCw = async () => undefined;
    s.statusBackFood99 = async () => undefined;
    s.statusBackAnotaAi = async () => undefined;
    s.avancar = async (_t: string, id: string) => (await q(`update pedido_externo set status = 'concluido' where id = $1 and status <> 'concluido' returning id, status`, [id]))[0] ?? { id, status: 'concluido' };
    return s;
  }

  /** Um banco em que gravar o lançamento do caixa falha: a queda no meio do recebimento. */
  function bancoQueFalhaNoLancamento(real: any): any {
    return new Proxy(real, {
      get(alvo, k) {
        if (k === 'update')
          return (t: any) => {
            if (t === schema.lancamentoCaixa) throw new Error('a conexão caiu no meio');
            return alvo.update(t);
          };
        if (k === 'transaction') return (fn: any, ...r: any[]) => alvo.transaction((tx: any) => fn(bancoQueFalhaNoLancamento(tx)), ...r);
        const v = alvo[k];
        return typeof v === 'function' ? v.bind(alvo) : v;
      },
    });
  }

  async function montar(o: { origem?: 'delivery' | 'pdv' | null; status?: string; tipo?: string; total?: number; pagamentos?: any[] } = {}) {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste recebimento')`, [t]);
    empresas.push(t);
    const origem = o.origem === undefined ? 'delivery' : o.origem;
    const sessao = origem ? (await q(`insert into caixa_sessao (tenant_id, status, origem) values ($1, 'aberta', $2) returning id::text as id`, [t, origem]))[0].id : null;
    const comanda = (await q(`insert into comanda (tenant_id, status, total, forma) values ($1, 'fechada', 40, 'a_receber') returning id::text as id`, [t]))[0].id;
    await q(`insert into lancamento_caixa (tenant_id, tipo, valor, categoria, forma, comanda_id, data) values ($1, 'entrada', 40, 'venda', 'a_receber', $2, $3)`, [t, comanda, hojeISO()]);
    const pedido = (
      await q(`insert into pedido_externo (tenant_id, canal, tipo, status, total, comanda_id, pago, pagamentos) values ($1, 'cardapio', $2, $3, $5, $4, false, $6::jsonb) returning id::text as id`, [
        t,
        o.tipo ?? 'entrega',
        o.status ?? 'entregue',
        comanda,
        o.total ?? 40,
        o.pagamentos ? JSON.stringify(o.pagamentos) : null,
      ])
    )[0].id;
    return { t, sessao, comanda, pedido };
  }

  const estado = async (x: { t: string; pedido: string; comanda: string }) => ({
    pago: (await q(`select pago from pedido_externo where id = $1`, [x.pedido]))[0].pago,
    forma: (await q(`select forma_pagamento as f from pedido_externo where id = $1`, [x.pedido]))[0].f,
    divisao: (await q(`select count(*)::int as n from pedido_externo_pagamento where pedido_externo_id = $1`, [x.pedido]))[0].n,
    // Todas as entradas da venda (uma por forma desde o CAR-C-03), com o valor de cada uma.
    lancamentos: await q(
      `select sessao_id::text as s, forma, valor::float8 as v from lancamento_caixa where tenant_id = $1 and comanda_id = $2 order by forma`,
      [x.t, x.comanda],
    ),
  });
  const DIVIDIDO = [
    { forma: 'dinheiro', valor: 25 },
    { forma: 'pix', valor: 15 },
  ];

  it('finalizar: divisão, pedido pago e lançamento entram juntos', async () => {
    const x = await montar();
    await servico().finalizar(x.t, null, x.pedido, { pagamentos: DIVIDIDO });
    expect(await estado(x)).toEqual({ pago: true, forma: 'dinheiro + pix', divisao: 2, lancamentos: [{ s: x.sessao, forma: 'dinheiro', v: 25 }, { s: x.sessao, forma: 'pix', v: 15 }] });
  });

  // O PIX TRANSFERIDO (27/12/2026): vai direto para a conta do dono. A conferência (o comprovante visto) fica no lançamento, e sem ela nada
  // é gravado — nem o aceite do pedido do totem, que vinha antes do recebimento.
  const VISTA = { viuComprovante: true, donoConfirmou: true };
  const conferencias = async (x: { t: string; comanda: string }) =>
    q(`select forma, conferencia from lancamento_caixa where tenant_id = $1 and comanda_id = $2 order by lower(forma) collate "C"`, [x.t, x.comanda]);
  const ligarPixTransferido = (t: string) => q(`insert into forma_pagamento (tenant_id, nome, tipo) values ($1, 'Pix transferido', 'pix_transferido')`, [t]);
  const SEM_CONFERENCIA = { response: { code: 'PIX_TRANSFERIDO_SEM_CONFERENCIA' } };

  it('Pix transferido na entrega: a forma única e a divisão guardam a conferência na linha certa', async () => {
    const x = await montar();
    await ligarPixTransferido(x.t);
    await expect(servico().finalizar(x.t, null, x.pedido, { forma: 'Pix transferido' })).rejects.toMatchObject(SEM_CONFERENCIA);
    await expect(servico().finalizar(x.t, null, x.pedido, { forma: 'Pix transferido', conferencia: { ...VISTA, pagador: 'Rui' } })).rejects.toMatchObject({ status: 400 });
    expect(await estado(x)).toMatchObject({ pago: false, lancamentos: [{ s: null, forma: 'a_receber', v: 40 }] });
    await servico().finalizar(x.t, null, x.pedido, { forma: 'Pix transferido', conferencia: VISTA });
    expect(await estado(x)).toMatchObject({ pago: true, forma: 'pix transferido', lancamentos: [{ s: x.sessao, forma: 'pix transferido', v: 40 }] });
    expect(await conferencias(x)).toEqual([{ forma: 'pix transferido', conferencia: VISTA }]);

    const y = await montar();
    await ligarPixTransferido(y.t);
    await servico().finalizar(y.t, null, y.pedido, { pagamentos: [{ forma: 'dinheiro', valor: 25 }, { forma: 'Pix transferido', valor: 15, conferencia: VISTA }] });
    expect(await conferencias(y)).toEqual([{ forma: 'dinheiro', conferencia: null }, { forma: 'Pix transferido', conferencia: VISTA }]);
  });

  it('Pix transferido na retirada e no totem pago no caixa: sem a conferência, o pedido não anda', async () => {
    const x = await montar({ origem: 'pdv', status: 'pronto', tipo: 'retirada' });
    await ligarPixTransferido(x.t);
    await expect(servico().entregarBalcao(x.t, null, x.pedido, null, { forma: 'Pix transferido' })).rejects.toMatchObject(SEM_CONFERENCIA);
    expect((await q(`select status from pedido_externo where id = $1`, [x.pedido]))[0].status).toBe('pronto');
    await servico().entregarBalcao(x.t, null, x.pedido, null, { forma: 'Pix transferido', conferencia: VISTA });
    expect(await conferencias(x)).toEqual([{ forma: 'Pix transferido', conferencia: VISTA }]);

    const y = await montar({ origem: 'pdv', status: 'novo', tipo: 'retirada' });
    await ligarPixTransferido(y.t);
    await q(`update pedido_externo set canal = 'totem' where id = $1`, [y.pedido]);
    await expect(servico().receberPagamentoTotem(y.t, null, y.pedido, null, 'Pix transferido', undefined)).rejects.toMatchObject(SEM_CONFERENCIA);
    expect((await q(`select status from pedido_externo where id = $1`, [y.pedido]))[0].status).toBe('novo');
    await q(`update pedido_externo set status = 'confirmado' where id = $1`, [y.pedido]);
    await servico().receberPagamentoTotem(y.t, null, y.pedido, null, 'Pix transferido', undefined, VISTA);
    expect((await conferencias(y))[0].conferencia).toEqual(VISTA);
  });

  it('a falha no meio não deixa pedido pago com o dinheiro fora do caixa, e a nova tentativa completa', async () => {
    const x = await montar();
    await expect(servico(bancoQueFalhaNoLancamento(db)).finalizar(x.t, null, x.pedido, { pagamentos: DIVIDIDO })).rejects.toThrow('a conexão caiu no meio');
    expect(await estado(x)).toEqual({ pago: false, forma: null, divisao: 0, lancamentos: [{ s: null, forma: 'a_receber', v: 40 }] });
    await servico().finalizar(x.t, null, x.pedido, { pagamentos: DIVIDIDO });
    expect(await estado(x)).toEqual({ pago: true, forma: 'dinheiro + pix', divisao: 2, lancamentos: [{ s: x.sessao, forma: 'dinheiro', v: 25 }, { s: x.sessao, forma: 'pix', v: 15 }] });
  });

  it('sem caixa aberto, nada fica gravado: nem a divisão', async () => {
    const x = await montar({ origem: null });
    await expect(servico().finalizar(x.t, null, x.pedido, { pagamentos: DIVIDIDO })).rejects.toThrow('Abra o caixa de entregas');
    expect(await estado(x)).toMatchObject({ pago: false, divisao: 0 });
  });

  it('vários toques juntos em finalizar recebem uma vez: a divisão não duplica', async () => {
    const x = await montar();
    const s = servico();
    const r = await Promise.allSettled(Array.from({ length: 5 }, () => s.finalizar(x.t, null, x.pedido, { pagamentos: DIVIDIDO })));
    expect(r.filter((y) => y.status === 'rejected')).toEqual([]);
    expect(await estado(x)).toEqual({ pago: true, forma: 'dinheiro + pix', divisao: 2, lancamentos: [{ s: x.sessao, forma: 'dinheiro', v: 25 }, { s: x.sessao, forma: 'pix', v: 15 }] });
  });

  it('"Receber pagamento": dois toques juntos, um recebe e o outro é avisado', async () => {
    const x = await montar({ origem: 'pdv', status: 'confirmado', tipo: 'retirada' });
    await q(`update pedido_externo set canal = 'totem' where id = $1`, [x.pedido]);
    const s = servico();
    const r = await Promise.allSettled([s.receberPagamentoTotem(x.t, null, x.pedido, null, null, DIVIDIDO), s.receberPagamentoTotem(x.t, null, x.pedido, null, null, DIVIDIDO)]);
    expect(r.filter((y) => y.status === 'fulfilled')).toHaveLength(1);
    expect(await estado(x)).toEqual({ pago: true, forma: 'dinheiro + pix', divisao: 2, lancamentos: [{ s: x.sessao, forma: 'dinheiro', v: 25 }, { s: x.sessao, forma: 'pix', v: 15 }] });
  });

  it('"Cobrar e entregar": a falha no meio não conclui o pedido, e dois toques cobram uma vez', async () => {
    const x = await montar({ origem: 'pdv', status: 'pronto', tipo: 'retirada' });
    await expect(servico(bancoQueFalhaNoLancamento(db)).entregarBalcao(x.t, null, x.pedido, null, { pagamentos: DIVIDIDO })).rejects.toThrow('a conexão caiu no meio');
    expect((await q(`select status from pedido_externo where id = $1`, [x.pedido]))[0].status).toBe('pronto');
    expect(await estado(x)).toMatchObject({ pago: false, divisao: 0 });
    const s = servico();
    const r = await Promise.allSettled([s.entregarBalcao(x.t, null, x.pedido, null, { pagamentos: DIVIDIDO }), s.entregarBalcao(x.t, null, x.pedido, null, { pagamentos: DIVIDIDO })]);
    expect(r.filter((y) => y.status === 'fulfilled')).toHaveLength(1);
    expect((await q(`select status from pedido_externo where id = $1`, [x.pedido]))[0].status).toBe('concluido');
    expect(await estado(x)).toEqual({ pago: true, forma: 'dinheiro + pix', divisao: 2, lancamentos: [{ s: x.sessao, forma: 'dinheiro', v: 25 }, { s: x.sessao, forma: 'pix', v: 15 }] });
  });

  // ── Revisão do cardápio e delivery de 25/11/2026 (lote C1) ───────────────────────────────────────────────────────────────

  it('CAR-C-03: o pedido de R$ 40 + R$ 5 de entrega entra no turno com os R$ 45 que o cliente pagou (não os R$ 40 dos itens)', async () => {
    const x = await montar({ total: 45 });
    await servico().finalizar(x.t, null, x.pedido, { forma: 'dinheiro', valorRecebido: 50 });
    expect(await estado(x)).toMatchObject({ pago: true, lancamentos: [{ s: x.sessao, forma: 'dinheiro', v: 45 }] });
  });

  it('CAR-C-04: dinheiro a menos não quita o pedido; o valor exato e o com troco quitam', async () => {
    const x = await montar({ total: 40 });
    await expect(servico().finalizar(x.t, null, x.pedido, { forma: 'dinheiro', valorRecebido: 39.99 })).rejects.toMatchObject({ status: 400 });
    expect(await estado(x)).toMatchObject({ pago: false, lancamentos: [{ s: null, forma: 'a_receber', v: 40 }] });
    await servico().finalizar(x.t, null, x.pedido, { forma: 'dinheiro', valorRecebido: 40 });
    expect(await estado(x)).toMatchObject({ pago: true, lancamentos: [{ s: x.sessao, forma: 'dinheiro', v: 40 }] });
    const y = await montar({ total: 40 });
    await servico().finalizar(y.t, null, y.pedido, { forma: 'dinheiro', valorRecebido: 100 });
    expect(await estado(y)).toMatchObject({ pago: true, lancamentos: [{ s: y.sessao, forma: 'dinheiro', v: 40 }] });
  });

  it('CAR-C-04: a divisão que não fecha o valor a receber é recusada e nada fica gravado', async () => {
    const x = await montar({ total: 40 });
    await expect(servico().finalizar(x.t, null, x.pedido, { pagamentos: [{ forma: 'dinheiro', valor: 25 }, { forma: 'pix', valor: 14.99 }] })).rejects.toMatchObject({ status: 400 });
    expect(await estado(x)).toMatchObject({ pago: false, divisao: 0, lancamentos: [{ s: null, forma: 'a_receber', v: 40 }] });
  });

  it('CAR-D-04: com R$ 30 já pagos no canal, a porta recebe só os R$ 20; os R$ 30 ficam como receita fora da gaveta', async () => {
    const x = await montar({ total: 50, pagamentos: [{ rotulo: 'Pix', valor: 30, prepago: true }, { rotulo: 'Dinheiro', valor: 20, prepago: false }] });
    await expect(servico().finalizar(x.t, null, x.pedido, { forma: 'dinheiro', valorRecebido: 19 })).rejects.toMatchObject({ status: 400 });
    await servico().finalizar(x.t, null, x.pedido, { forma: 'dinheiro', valorRecebido: 20 });
    expect(await estado(x)).toMatchObject({
      pago: true,
      lancamentos: [
        { s: x.sessao, forma: 'dinheiro', v: 20 },
        { s: null, forma: 'online', v: 30 },
      ],
    });
  });

  // FIN-R1-01, retestado na rodada 4: o pedido do checkout ANTIGO — uma parcela pré-paga do total inteiro — com R$ 30 de sinal
  // pago fechava com R$ 100 online e nada na gaveta (a porta mostrava R$ 0). Agora a conta reconcilia pelo sinal do pedido e as
  // duas parcelas certas se gravam na MESMA transação do recebimento.
  it('FIN-R1-01: checkout antigo com sinal de R$ 30 pago — a porta recebe R$ 70 na gaveta e as parcelas viram as duas certas', async () => {
    const x = await montar({ total: 100, pagamentos: [{ rotulo: 'dinheiro', valor: 100, prepago: true, troco: 100 }] });
    await q(`update pedido_externo set sinal_valor = 30, sinal_status = 'pago' where id = $1`, [x.pedido]);
    await expect(servico().finalizar(x.t, null, x.pedido, { forma: 'dinheiro', valorRecebido: 69 })).rejects.toMatchObject({ status: 400 });
    await servico().finalizar(x.t, null, x.pedido, { forma: 'dinheiro', valorRecebido: 70 });
    expect(await estado(x)).toMatchObject({
      pago: true,
      lancamentos: [
        { s: x.sessao, forma: 'dinheiro', v: 70 },
        { s: null, forma: 'online', v: 30 },
      ],
    });
    const [{ pagamentos }] = await q(`select pagamentos from pedido_externo where id = $1`, [x.pedido]);
    expect(pagamentos).toEqual([
      { rotulo: 'pix', valor: 30, prepago: true, troco: null, sinal: true },
      { rotulo: 'dinheiro', valor: 70, prepago: false, troco: null },
    ]);
  });

  // FIN-R2-03 (auditoria do Financeiro, 29/11/2026): a encomenda com sinal de 100% no Pix, conferida na entrega com "R$ 0,00 em
  // dinheiro", punha a venda inteira na gaveta como dinheiro. Tudo pré-pago = venda online, fora da gaveta — na parcela antiga
  // (a forma do "resto", pré-paga) e na nova (o Pix do sinal).
  it.each([
    ['a parcela gravada antes (forma do resto, pré-paga)', [{ rotulo: 'dinheiro', valor: 40, prepago: true, troco: null }]],
    ['a parcela de agora (o Pix do sinal)', [{ rotulo: 'pix', valor: 40, prepago: true, troco: null, sinal: true }]],
  ])('FIN-R2-03: tudo já pago antes (%s) — a conferência com R$ 0 não põe nada na gaveta', async (_n, pagamentos) => {
    const x = await montar({ total: 40, pagamentos });
    await servico().finalizar(x.t, null, x.pedido, { forma: 'dinheiro', valorRecebido: 0 });
    expect(await estado(x)).toMatchObject({ pago: true, lancamentos: [{ s: null, forma: 'online', v: 40 }] });
  });

  // ── Frente do caixa (22/12/2026) ──────────────────────────────────────────────────────────────────────────────────────────

  // O pedido #93 da loja-piloto: a retirada com total R$ 0,00 (tudo de cortesia) foi "cobrada e entregue" e o caixa ganhou
  // R$ 28 — o valor da comanda, que ninguém pagou. O pedido de total zero não tem nada a receber: o lançamento da venda vai
  // para o turno com R$ 0,00 (fica ligado a ele, como as outras vendas do turno), nunca com o valor da comanda.
  it('#93: a retirada de total R$ 0,00 "cobrada e entregue" não lança valor nenhum no caixa', async () => {
    const x = await montar({ origem: 'pdv', status: 'pronto', tipo: 'retirada', total: 0 });
    await servico().entregarBalcao(x.t, null, x.pedido, null, { forma: 'dinheiro' });
    expect((await q(`select status from pedido_externo where id = $1`, [x.pedido]))[0].status).toBe('concluido');
    expect((await estado(x)).lancamentos).toEqual([{ s: x.sessao, forma: 'dinheiro', v: 0 }]);
    const [soma] = await q(`select coalesce(sum(valor), 0)::float8 as v from lancamento_caixa where sessao_id = $1`, [x.sessao]);
    expect(soma.v).toBe(0);
  });

  // A auditoria do "Cobrar e entregar" que lança no caixa: quem, o turno, a forma, o valor que entrou e se o pedido é de outro
  // dia (as 105 retiradas de 11/12 a 20/12 entraram no turno de 21/12 sem registro de quem as cobrou).
  it('"Cobrar e entregar" fica na auditoria com o turno, o valor e o dia do pedido (o de outro dia marcado)', async () => {
    const auditados: any[] = [];
    const comAuditoria = () => {
      const s = servico();
      s.auditoria = { registrar: async (e: any) => void auditados.push(e) };
      return s;
    };
    const velho = await montar({ origem: 'pdv', status: 'pronto', tipo: 'retirada', total: 40 });
    await q(`update pedido_externo set criado_em = now() - interval '3 days' where id = $1`, [velho.pedido]);
    await comAuditoria().entregarBalcao(velho.t, null, velho.pedido, null, { forma: 'dinheiro', quem: { colaboradorId: null, nivel: 'execucao' } });
    const doVelho = auditados.filter((a) => a.entidadeId === velho.pedido);
    expect(doVelho).toEqual([
      expect.objectContaining({
        tenantId: velho.t,
        atorPerfil: 'execucao',
        acao: 'recebeu_pedido_no_caixa',
        entidadeTipo: 'pedido_externo',
        detalhe: expect.objectContaining({ sessaoId: velho.sessao, forma: 'dinheiro', valorNoTurno: 40, deOutroDia: true }),
      }),
    ]);
    expect(doVelho[0].detalhe.diaDoPedido < doVelho[0].detalhe.diaDoTurno).toBe(true);
    const hoje = await montar({ origem: 'pdv', status: 'pronto', tipo: 'retirada', total: 40 });
    await comAuditoria().entregarBalcao(hoje.t, null, hoje.pedido, null, { forma: 'dinheiro' });
    expect(auditados.find((a) => a.entidadeId === hoje.pedido)?.detalhe).toMatchObject({ valorNoTurno: 40, deOutroDia: false });
    // O pedido já pago (nada a receber no balcão) não lança no caixa: não há o que auditar como recebimento.
    const pago = await montar({ origem: 'pdv', status: 'pronto', tipo: 'retirada', total: 40 });
    await q(`update pedido_externo set pago = true where id = $1`, [pago.pedido]);
    await comAuditoria().entregarBalcao(pago.t, null, pago.pedido, null, {});
    expect(auditados.find((a) => a.entidadeId === pago.pedido && a.acao === 'recebeu_pedido_no_caixa')).toBeUndefined();
  });
});
