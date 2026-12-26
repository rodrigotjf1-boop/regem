import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { hojeISO } from '../../common/data';
import { repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { valoresDepois } from '../pedido-alterado/pedido-alterado';
import { PedidoTravaService } from '../pedido-trava/pedido-trava.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { AcertoEntregadorService } from './acerto-entregador.service';
import { DeliveryService } from './delivery.service';
import { pendenciasDoTurno } from './pendencias-turno';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO SEM CUSTO, pelo caminho inteiro (Postgres e o serviço de verdade) — pedido do dono, 25/12/2026: "se escolher retirada é só
// selecionar o resgate, a nota sai zerada, sem custo… e como não tem custo, não tem forma de pagamento nesses casos, só se ele adicionar
// algo à parte". O prêmio do plano cobriu tudo, e concluir pedia a forma e o caixa aberto para "receber" R$ 0,00; a entrega de graça
// ficava "entregue" para sempre; a retirada que a Anota AI dizia finalizada ficava "pronta"; e a venda seguia no saldo do Financeiro com
// a soma dos itens, dinheiro que ninguém pagou.
//
// O que vale em todo caminho que conclui (o balcão, o painel, o avançar, a rotina do AE-14 e o aviso do canal): nada de forma nem de
// caixa, o pedido quitado, a venda valendo R$ 0,00 fora de qualquer turno — e o item acrescentado depois é cobrado como sempre.
// Só os efeitos para fora são trocados (o aviso a cada canal e a baixa do estoque). Uma empresa por teste (o CI divide o banco).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('pedido-sem-custo-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

type Loja = { t: string; u: string };
type Opcoes = {
  canal?: string;
  tipo?: string;
  status?: string;
  /** O que o cliente paga. O padrão é R$ 0,00. */
  total?: number;
  /** O desconto do plano de fidelidade. O padrão é R$ 40,00 (0 = sem desconto). */
  premio?: number;
  pago?: boolean;
  forma?: string | null;
  pagamentos?: any[];
  statusPagamento?: string;
  sinal?: { valor: number; status: string };
  entregador?: { id: string; nome: string };
  /** Entregue há tantos minutos, pela hora do banco (V144). */
  entregueHa?: number;
};

descrever('o pedido sem custo: conclui sem forma, sem caixa e sem dinheiro no Financeiro (Postgres real)', () => {
  let pool: Pool;
  let db: any;
  let delivery: DeliveryService;
  let acerto: AcertoEntregadorService;
  const antes = process.env.EDGE_MODE;
  const empresas: string[] = [];
  /** As comandas que tiveram o estoque baixado. */
  const baixas: string[] = [];
  const q = async (s: string, p: any[] = []) => (await repetirNaCorridaDeCatalogo(() => pool.query(s, p))).rows as any[];

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // a NUVEM, como o CI roda o jest
    pool = new Pool({ connectionString: URL_PG, max: 6 });
    db = drizzle(pool, { schema });
    // Tabela só-nuvem ausente no banco do CI (montado como servidor local).
    await q(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
             ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
             disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
             recebido_em timestamptz not null default now())`).catch((e: any) => {
      if (!['23505', '42P07'].includes(e?.code)) throw e; // em paralelo, quem perde a corrida do `create` recebe "já existe" (ERR-128)
    });
    const auditoria = new AuditoriaService(db);
    const producao = new ProducaoPedidoService(db, auditoria, { emit: () => true } as any);
    const travas = new PedidoTravaService(db, undefined, { emit: () => true } as any);
    const vendas = { baixarEstoqueExterno: async (_t: string, comandaId: string) => void baixas.push(comandaId) };
    // Os opcionais do construtor, na ordem: cardapioWeb, ifood, food99, anotaai, gogemAviso, auditoria, whatsappOficial, whatsappQr,
    // chegada e a trava do pedido.
    delivery = new (DeliveryService as any)(
      db,
      vendas,
      producao,
      {},
      {},
      { emit: () => true },
      { flashPedidos: () => undefined },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      auditoria,
      undefined,
      undefined,
      undefined,
      travas,
    );
    for (const aviso of ['dispararWebhook', 'statusBackCwEmOrdem', 'statusBackIfood', 'statusBackFood99', 'statusBackAnotaAi'])
      (delivery as any)[aviso] = async () => undefined;
    acerto = new AcertoEntregadorService(db, delivery, producao, auditoria);
  });

  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    if (!pool) return;
    if (empresas.length) {
      for (const tabela of [
        'audit_log',
        'pedido_trava',
        'pedido_envio',
        'pedido_notificacao',
        'pedido_externo_pagamento',
        'pedido_externo',
        'lancamento_caixa',
        'comanda',
        'caixa_sessao',
        'colaborador',
        'funcao',
        'unidade',
      ])
        await pool.query(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    }
    await pool.end();
  });

  const loja = async (nome: string): Promise<Loja> => {
    const [{ id: t }] = await q(`insert into empresa (nome) values ($1) returning id::text as id`, [`teste sem custo · ${nome}`]);
    empresas.push(t);
    return { t, u: (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja 1') returning id::text as id`, [t]))[0].id };
  };
  const abrirCaixa = async (l: Loja, origem: 'pdv' | 'delivery') =>
    (await q(`insert into caixa_sessao (tenant_id, unidade_id, status, origem) values ($1,$2,'aberta',$3) returning id::text as id`, [l.t, l.u, origem]))[0].id as string;

  let numero = 100;
  /**
   * O pedido como o fechamento grava quando o prêmio cobre tudo: total R$ 0,00 e nenhuma forma. A venda nasce no caixa com a soma dos
   * itens (o total mais o desconto). A Anota AI só grava o detalhe do desconto (a coluna fica zerada) e manda "Dinheiro" de R$ 0,00.
   */
  const pedido = async (l: Loja, o: Opcoes = {}) => {
    const canal = o.canal ?? 'cardapio';
    const premio = o.premio ?? 40;
    const total = o.total ?? 0;
    const daAnota = canal === 'anotaai';
    const [{ id: comanda }] = await q(
      `insert into comanda (tenant_id, unidade_id, status, total, forma) values ($1,$2,'fechada',$3,'a_receber') returning id::text as id`,
      [l.t, l.u, total + premio],
    );
    await q(
      `insert into lancamento_caixa (tenant_id, unidade_id, tipo, valor, categoria, forma, comanda_id, data) values ($1,$2,'entrada',$3,'venda','a_receber',$4,$5)`,
      [l.t, l.u, total + premio, comanda, hojeISO()],
    );
    const externalId = randomUUID();
    const pagamentos = o.pagamentos ?? (daAnota ? [{ codigo: 'money', rotulo: 'Dinheiro', valor: total, prepago: false }] : [{ rotulo: 'a_combinar', valor: total, prepago: false }]);
    const descontos = premio ? [{ origem: 'fidelidade', quemBanca: 'loja', rotulo: 'Desconto plano fidelidade', valor: premio }] : null;
    const status = o.status ?? 'pronto';
    const pago = o.pago ?? false;
    const [{ id }] = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, status, pago, status_pagamento, confirmado_em, total, desconto, descontos,
                                   forma_pagamento, pagamentos, sinal_valor, sinal_status, entregador_id, entregador_nome, numero, cliente_nome,
                                   entregue_em, comanda_id, itens)
       values ($1,$2,$3,$4,$5,$6,$7,$8,now(),$9,$10,$11::jsonb,$12,$13::jsonb,$14,$15,$16,$17,$18,'Cliente de teste',
               case when $19::int is null then null else now() - make_interval(mins => $19::int) end, $20, '[]'::jsonb)
       returning id::text as id`,
      [
        l.t,
        l.u,
        canal,
        externalId,
        o.tipo ?? 'entrega',
        status,
        pago,
        o.statusPagamento ?? (pago ? 'aprovado' : 'na_entrega'),
        total,
        daAnota ? 0 : premio,
        descontos ? JSON.stringify(descontos) : null,
        o.forma === undefined ? (daAnota ? 'Dinheiro' : 'a_combinar') : o.forma,
        JSON.stringify(pagamentos),
        o.sinal?.valor ?? null,
        o.sinal?.status ?? null,
        o.entregador?.id ?? null,
        o.entregador?.nome ?? null,
        numero++,
        o.entregueHa ?? (status === 'entregue' ? 0 : null),
        comanda,
      ],
    );
    return { id: id as string, comanda: comanda as string, externalId };
  };

  const ler = async (id: string) =>
    (
      await q(
        `select status, pago, status_pagamento, coalesce(pago_online, false) as pago_online, forma_pagamento as forma, caixa_sessao_id::text as caixa
           from pedido_externo where id = $1`,
        [id],
      )
    )[0];
  /** As entradas da venda no caixa: o turno, a forma e o valor. */
  const entradas = (comanda: string) =>
    q(`select sessao_id::text as s, forma, valor::float8 as v from lancamento_caixa where comanda_id = $1 order by valor desc, forma`, [comanda]);
  const recebimentosNaTrilha = (t: string) => q(`select 1 from audit_log where tenant_id = $1 and acao = 'recebeu_pedido_no_caixa'`, [t]);

  /** Quitado sem forma escolhida, fora de qualquer turno — e a venda sem valor nenhum no Financeiro. */
  const QUITADO = { status: 'concluido', pago: true, status_pagamento: 'aprovado', pago_online: false, caixa: null };
  const VENDA_ZERADA = [{ s: null, forma: 'a_receber', v: 0 }];
  /** Como o pedido estava: nada foi gravado. */
  const INTACTA = [{ s: null, forma: 'a_receber', v: 40 }];

  /** O banco em que, entre a leitura do serviço e a gravação dele, outra pessoa mexe no pedido. */
  const mudandoNoMeio = async (mexer: () => Promise<unknown>, fazer: () => Promise<unknown>) => {
    const real = (delivery as any).db;
    let primeira = true;
    (delivery as any).db = new Proxy(real, {
      get(alvo: any, k: string | symbol) {
        if (k === 'transaction' && primeira)
          return async (...a: any[]) => {
            primeira = false;
            await mexer();
            return alvo.transaction(...a);
          };
        const v = alvo[k];
        return typeof v === 'function' ? v.bind(alvo) : v;
      },
    });
    try {
      return await fazer();
    } finally {
      (delivery as any).db = real;
    }
  };

  // ── O balcão ───────────────────────────────────────────────────────────────────────────────────────

  it('retirada: "Entregar" com o caixa fechado e sem forma — quitada, e a venda vale R$ 0,00 fora de qualquer turno', async () => {
    const l = await loja('retirada');
    const x = await pedido(l, { tipo: 'retirada' });
    await delivery.entregarBalcao(l.t, null, x.id, null, {});
    expect(await ler(x.id)).toEqual({ ...QUITADO, forma: 'a_combinar' });
    expect(await entradas(x.comanda)).toEqual(VENDA_ZERADA);
    expect(baixas).toContain(x.comanda); // o estoque baixa como em toda conclusão
    expect(await recebimentosNaTrilha(l.t)).toEqual([]); // ninguém recebeu nada
    await expect(delivery.entregarBalcao(l.t, null, x.id, null, {})).rejects.toThrow('Pedido já concluído.');
  });

  it('a tela de antes, com o caixa aberto e "R$ 0,00 em dinheiro": nada entra no turno', async () => {
    const l = await loja('tela de antes');
    const caixa = await abrirCaixa(l, 'pdv');
    const x = await pedido(l, { tipo: 'retirada', canal: 'anotaai' });
    await delivery.entregarBalcao(l.t, null, x.id, null, { forma: 'dinheiro', pagamentos: [{ forma: 'dinheiro', valor: 0 }] });
    expect(await ler(x.id)).toEqual({ ...QUITADO, forma: 'Dinheiro' });
    expect(await entradas(x.comanda)).toEqual(VENDA_ZERADA);
    expect(await q(`select 1 from lancamento_caixa where sessao_id = $1`, [caixa])).toEqual([]);
    expect(await q(`select 1 from pedido_externo_pagamento where pedido_externo_id = $1`, [x.id])).toEqual([]);
  });

  it('com um refrigerante acrescentado (R$ 8,00), o balcão cobra como sempre: pede o caixa e recebe só os R$ 8,00', async () => {
    const l = await loja('item por fora');
    const x = await pedido(l, { tipo: 'retirada', total: 8 });
    await expect(delivery.entregarBalcao(l.t, null, x.id, null, { forma: 'dinheiro' })).rejects.toThrow('Abra o caixa do PDV para cobrar a retirada.');
    expect(await ler(x.id)).toMatchObject({ status: 'pronto', pago: false });
    const caixa = await abrirCaixa(l, 'pdv');
    await delivery.entregarBalcao(l.t, null, x.id, null, { forma: 'dinheiro' });
    expect(await ler(x.id)).toMatchObject({ status: 'concluido', pago: true });
    expect(await entradas(x.comanda)).toEqual([{ s: caixa, forma: 'dinheiro', v: 8 }]);
  });

  it('o cliente acrescentou um item entre a leitura e a gravação: 409, e nada conclui sem cobrar', async () => {
    const l = await loja('mudou no balcão');
    const x = await pedido(l, { tipo: 'retirada' });
    const r = mudandoNoMeio(
      () => q(`update pedido_externo set total = 8 where id = $1`, [x.id]),
      () => delivery.entregarBalcao(l.t, null, x.id, null, {}),
    );
    await expect(r).rejects.toBeInstanceOf(ConflictException);
    expect(await ler(x.id)).toMatchObject({ status: 'pronto', pago: false });
    expect(await entradas(x.comanda)).toEqual(INTACTA);
  });

  it('dois toques juntos: um entrega, o outro é avisado, e a venda segue em R$ 0,00', async () => {
    const l = await loja('dois toques');
    const x = await pedido(l, { tipo: 'retirada' });
    const r = await Promise.allSettled([1, 2].map(() => delivery.entregarBalcao(l.t, null, x.id, null, {})));
    expect(r.filter((y) => y.status === 'fulfilled')).toHaveLength(1);
    expect(await ler(x.id)).toMatchObject(QUITADO);
    expect(await entradas(x.comanda)).toEqual(VENDA_ZERADA);
  });

  // ── O painel ───────────────────────────────────────────────────────────────────────────────────────

  it.each([
    ['sem dizer forma nenhuma', {}],
    ['com a conferência que a tela de antes manda', { forma: 'dinheiro', valorRecebido: 0 }],
  ])('entrega: "Finalizar" %s conclui direto, com o caixa de entregas fechado', async (_nome, corpo) => {
    const l = await loja('finalizar');
    for (const status of ['despachado', 'entregue']) {
      const x = await pedido(l, { status });
      const r: any = await delivery.finalizar(l.t, null as any, x.id, corpo);
      expect(r).toMatchObject({ id: x.id, status: 'concluido', pago: true });
      expect(r).not.toHaveProperty('precisaConferencia');
      expect(await ler(x.id)).toMatchObject(QUITADO);
      expect(await entradas(x.comanda)).toEqual(VENDA_ZERADA);
    }
  });

  it('entrega com um item acrescentado: "Finalizar" pede a conferência e recebe só o que ele custa', async () => {
    const l = await loja('finalizar com item');
    const x = await pedido(l, { status: 'entregue', total: 8 });
    expect(await delivery.finalizar(l.t, null as any, x.id, {})).toEqual({ precisaConferencia: true });
    const caixa = await abrirCaixa(l, 'delivery');
    await delivery.finalizar(l.t, null as any, x.id, { forma: 'dinheiro', valorRecebido: 10 });
    expect(await entradas(x.comanda)).toEqual([{ s: caixa, forma: 'dinheiro', v: 8 }]);
  });

  it('o total zero que ninguém explicou (o canal não mandou o valor) segue pedindo a conferência', async () => {
    const l = await loja('zero sem desconto');
    const x = await pedido(l, { status: 'entregue', premio: 0 });
    expect(await delivery.finalizar(l.t, null as any, x.id, {})).toEqual({ precisaConferencia: true });
    expect(await ler(x.id)).toMatchObject({ status: 'entregue', pago: false });
  });

  it('"Avançar" da retirada pronta também conclui quitado', async () => {
    const l = await loja('avançar');
    const x = await pedido(l, { tipo: 'retirada' });
    await delivery.avancar(l.t, x.id, { de: 'pronto' });
    expect(await ler(x.id)).toMatchObject(QUITADO);
    expect(await entradas(x.comanda)).toEqual(VENDA_ZERADA);
  });

  it('a encomenda com o sinal de 100% já pago conclui sem forma, e a venda entra como "online", fora do turno', async () => {
    const l = await loja('sinal de 100%');
    const x = await pedido(l, {
      status: 'entregue',
      total: 100,
      premio: 0,
      pagamentos: [{ rotulo: 'pix', valor: 100, prepago: true, sinal: true }],
      sinal: { valor: 100, status: 'pago' },
    });
    await delivery.finalizar(l.t, null as any, x.id, {});
    expect(await ler(x.id)).toMatchObject(QUITADO);
    expect(await entradas(x.comanda)).toEqual([{ s: null, forma: 'online', v: 100 }]);
  });

  // ── A rotina do entregue (AE-14) ───────────────────────────────────────────────────────────────────

  it('a entrega de graça finaliza sozinha 30 minutos depois; a que tem algo a receber espera a loja', async () => {
    const l = await loja('finaliza sozinho');
    const deGraca = await pedido(l, { status: 'entregue', entregueHa: 31 });
    const daAnota = await pedido(l, { status: 'entregue', entregueHa: 32, canal: 'anotaai' });
    const esperam = [
      await pedido(l, { status: 'entregue', entregueHa: 29 }), // ainda não deu 30 minutos
      await pedido(l, { status: 'entregue', entregueHa: 31, total: 8 }), // o item acrescentado
      await pedido(l, { status: 'entregue', entregueHa: 31, premio: 0 }), // o zero sem explicação
      await pedido(l, { status: 'entregue', entregueHa: 31, statusPagamento: 'aguardando' }), // esperando um Pix
    ];
    const r = await delivery.finalizarPagosEntregues({ soEmpresas: [l.t] });
    expect(r.falhas).toEqual([]);
    expect([...r.finalizados].sort()).toEqual([deGraca.id, daAnota.id].sort());
    for (const x of [deGraca, daAnota]) {
      expect(await ler(x.id)).toMatchObject(QUITADO);
      expect(await entradas(x.comanda)).toEqual(VENDA_ZERADA);
    }
    for (const x of esperam) expect(await ler(x.id)).toMatchObject({ status: 'entregue', pago: false });
    expect(await delivery.finalizarPagosEntregues({ soEmpresas: [l.t] })).toEqual({ finalizados: [], falhas: [] });
  });

  it('o item acrescentado no meio da volta: a rotina não conclui e não conta como falha', async () => {
    const l = await loja('mudou na volta');
    const x = await pedido(l, { status: 'entregue', entregueHa: 31 });
    const r = await mudandoNoMeio(
      () => q(`update pedido_externo set total = 8 where id = $1`, [x.id]),
      () => delivery.finalizarPagosEntregues({ soEmpresas: [l.t] }),
    );
    expect(r).toEqual({ finalizados: [], falhas: [] });
    expect(await ler(x.id)).toMatchObject({ status: 'entregue', pago: false });
    expect(await entradas(x.comanda)).toEqual(INTACTA);
  });

  // ── O aviso do canal ───────────────────────────────────────────────────────────────────────────────

  it('a retirada de graça que a Anota AI diz finalizada conclui — antes ficava "pronta", esperando cobrar R$ 0,00', async () => {
    const l = await loja('Anota AI');
    const x = await pedido(l, { canal: 'anotaai', tipo: 'retirada' });
    expect(await delivery.refletirStatusExterno(l.t, 'anotaai', x.externalId, 'concluido')).toBe('aplicado');
    expect(await ler(x.id)).toMatchObject(QUITADO);
    expect(await entradas(x.comanda)).toEqual(VENDA_ZERADA);
    expect(baixas).toContain(x.comanda);
    // A Anota AI repete o aviso a cada leitura: nada muda de novo.
    expect(await delivery.refletirStatusExterno(l.t, 'anotaai', x.externalId, 'concluido')).toBe('ignorado');
    // A retirada com valor a receber segue "pronta" para o balcão cobrar.
    const aPagar = await pedido(l, { canal: 'anotaai', tipo: 'retirada', total: 30, premio: 0 });
    await delivery.refletirStatusExterno(l.t, 'anotaai', aPagar.externalId, 'concluido');
    expect(await ler(aPagar.id)).toMatchObject({ status: 'pronto', pago: false });
    expect(await entradas(aPagar.comanda)).toEqual([{ s: null, forma: 'a_receber', v: 30 }]);
  });

  // ── O pedido que volta da lista de finalizados ─────────────────────────────────────────────────

  it('"Voltar pedido": o de graça deixa de estar pago, e o que for posto nele é cobrado', async () => {
    const l = await loja('voltar');
    const senha = jest.spyOn(delivery as any, 'autorizarPorSenha').mockResolvedValue({ id: null, nome: 'Gestor de teste' });
    try {
      const x = await pedido(l, { tipo: 'retirada' });
      await delivery.entregarBalcao(l.t, null, x.id, null, {});
      const voltou = await delivery.voltarPedido(l.t, null, x.id, 'senha de teste');
      expect(await ler(x.id)).toMatchObject({ status: 'pronto', pago: false, status_pagamento: 'na_entrega' });
      // O item posto agora entra no que o cliente paga (antes: "Pedido já pago fora da entrega").
      expect(valoresDepois(voltou, { deltaItens: 8, taxaNova: 0 })).toMatchObject({ ok: true, aReceber: 8 });
      // Entregue de novo sem mudar nada: quitado outra vez, sem forma e sem caixa.
      await delivery.entregarBalcao(l.t, null, x.id, null, {});
      expect(await ler(x.id)).toMatchObject(QUITADO);
      expect(await entradas(x.comanda)).toEqual(VENDA_ZERADA);
      // Voltou e ganhou um refrigerante (R$ 8,00): o balcão cobra os R$ 8,00.
      await delivery.voltarPedido(l.t, null, x.id, 'senha de teste');
      await q(`update pedido_externo set total = 8 where id = $1`, [x.id]);
      await expect(delivery.entregarBalcao(l.t, null, x.id, null, { forma: 'dinheiro' })).rejects.toThrow('Abra o caixa do PDV para cobrar a retirada.');
      const caixa = await abrirCaixa(l, 'pdv');
      await delivery.entregarBalcao(l.t, null, x.id, null, { forma: 'dinheiro' });
      expect(await entradas(x.comanda)).toEqual([{ s: caixa, forma: 'dinheiro', v: 8 }]);
    } finally {
      senha.mockRestore();
    }
  });

  it('"Voltar pedido": o que o cliente pagou, ou o canal cobrou, segue pago', async () => {
    const l = await loja('voltar o pago');
    const senha = jest.spyOn(delivery as any, 'autorizarPorSenha').mockResolvedValue({ id: null, nome: 'Gestor de teste' });
    try {
      const noPix = await pedido(l, { status: 'concluido', pago: true, total: 50, premio: 0, forma: 'pix' });
      const comCupom = await pedido(l, { status: 'concluido', pago: true, total: 10, premio: 40, forma: 'pix' });
      const doCanal = await pedido(l, { status: 'concluido', pago: true, canal: 'ifood' });
      await q(`update pedido_externo set pago_online = true where id = $1`, [doCanal.id]);
      for (const x of [noPix, comCupom, doCanal]) {
        await delivery.voltarPedido(l.t, null, x.id, 'senha de teste');
        expect(await ler(x.id)).toMatchObject({ status: 'despachado', pago: true, status_pagamento: 'aprovado' });
      }
    } finally {
      senha.mockRestore();
    }
  });

  // ── O que as telas mostram ─────────────────────────────────────────────────────────────────────────

  it('o painel, o "Quem leva?", o acerto e as pendências do turno dizem que não há nada a receber', async () => {
    const l = await loja('telas');
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1,'Entregador','execucao') returning id::text as id`, [l.t]);
    const [{ id: ent }] = await q(`insert into colaborador (tenant_id, nome, status, funcao_id) values ($1,'Entregador de teste','ativo',$2) returning id::text as id`, [l.t, funcao]);
    const entregador = { id: ent as string, nome: 'Entregador de teste' };
    const deGraca = await pedido(l, { status: 'despachado', entregador });
    const pagoNoPix = await pedido(l, { status: 'despachado', entregador, pago: true, total: 50, premio: 0, forma: 'pix' });
    const aReceber = await pedido(l, { status: 'despachado', entregador, total: 8, forma: 'dinheiro', pagamentos: [{ rotulo: 'Dinheiro', valor: 8, prepago: false }] });

    // O painel recebe o desconto com o nome do plano, e não um "Desconto" solto.
    const lista: any[] = await delivery.listar(l.t, l.u);
    const doPainel = (id: string) => lista.find((p) => p.id === id);
    expect(doPainel(deGraca.id).descontoLinhas).toEqual([{ rotulo: 'Desconto plano fidelidade', valor: 40 }]);
    expect(doPainel(pagoNoPix.id).descontoLinhas).toEqual([]);

    // "Quem leva?": o de graça vai marcado, sem parte nenhuma a receber; os outros respondem como antes (sem a marca).
    const despacho = await delivery.aReceberParaDespacho(l.t, l.u, [deGraca.id, pagoNoPix.id, aReceber.id]);
    expect(despacho.pedidos.map((p) => ({ aReceber: p.aReceber, pede: p.pedeQuemLeva, semCusto: p.semCusto, partes: p.partes.length }))).toEqual([
      { aReceber: 0, pede: false, semCusto: true, partes: 0 },
      { aReceber: 0, pede: false, semCusto: undefined, partes: 0 },
      { aReceber: 8, pede: true, semCusto: undefined, partes: 1 },
    ]);

    // O acerto: a comanda a receber é uma só; o pago e o de graça ficam na outra lista, cada um com o seu motivo.
    const gaveta = await acerto.doEntregador(l.t, l.u, ent);
    expect(gaveta.comandas.map((c) => c.pedidoId)).toEqual([aReceber.id]);
    expect(gaveta.soma.total).toMatchObject({ comandas: 1, vendas: 8 });
    const pagos = new Map(gaveta.pagosComEle.map((p: any) => [p.pedidoId ?? p.id, p]));
    expect([...pagos.keys()].sort()).toEqual([deGraca.id, pagoNoPix.id].sort());
    expect(pagos.get(deGraca.id)).toMatchObject({ semCusto: true });
    expect(pagos.get(pagoNoPix.id)).not.toHaveProperty('semCusto');

    // O fechamento do turno lista os três (nenhum foi baixado), e só um tem o que receber.
    const { itens: pendencias } = await pendenciasDoTurno(db, l.t, l.u, 'delivery');
    expect(new Map(pendencias.map((p) => [p.id, p.aReceber]))).toEqual(new Map([[deGraca.id, false], [pagoNoPix.id, false], [aReceber.id, true]]));
  });
});
