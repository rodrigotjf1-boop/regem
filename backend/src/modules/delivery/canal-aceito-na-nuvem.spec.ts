import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { DeliveryService } from './delivery.service';
import { EdgePedidosProcessor } from './edge-pedidos.processor';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ERR-251 — PEDIDO DE CANAL ACEITO PELA NUVEM COM O SERVIDOR DA LOJA LIGADO (Mister Burguer, 16 a
// 20/10/2026). O iFood era aceito pela nuvem 1 s depois de chegar e a Anota Aí ~30 s depois, na
// consulta seguinte. O pedido descia já aceito, o servidor da loja o ignorava e nada saía no papel;
// quando o servidor tinha aceitado antes, os dois aceitavam: venda, lançamento e cozinha em DOBRO
// (119 vendas a mais, R$ 5.653,47). Contra o Postgres real, com os serviços de verdade:
//  • NUVEM: com o servidor da loja ligado, `materializarSeNovoExterno` não aceita ('adiado') e o
//    reflexo do status do canal não tira de 'novo' quem ainda não virou venda; o cancelamento passa
//    sempre; sem servidor ligado (ou com a batida velha), aceita como sempre — é o resgate;
//  • SERVIDOR DA LOJA: o pedido que chega JÁ ACEITO sai no papel uma vez (via + produção); o que
//    este servidor aceitou não sai de novo, nem se o vínculo do pedido trocar de comanda.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('canal-aceito-na-nuvem.spec: sem TEST_PG_URL — PULADO');

descrever('pedido de canal aceito pela nuvem com o servidor da loja ligado (ERR-251)', () => {
  jest.setTimeout(120_000);
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const fiscal = new FiscalService(db, auditoria);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, fiscal, {} as any);
  const beneficio = new Proxy({}, { get: () => async () => undefined }) as any; // cashback e fidelidade
  const delivery = new DeliveryService(db, vendas, producao, beneficio, beneficio, eventos, { flashPedidos: () => undefined } as any);
  const env0 = {
    EDGE_MODE: process.env.EDGE_MODE,
    EDGE_UNIDADE_ID: process.env.EDGE_UNIDADE_ID,
    CLOUD_API: process.env.CLOUD_API,
    SYNC_TOKEN: process.env.SYNC_TOKEN,
  };
  const empresas: string[] = [];
  const pedidos: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // começa como NUVEM: é lá que os canais chegam
    // O aviso ao canal, no servidor da loja, pede à nuvem: sem ligação configurada, só registra.
    delete process.env.CLOUD_API;
    delete process.env.SYNC_TOKEN;
    // `edge_heartbeat` é só da nuvem; o banco do CI é de loja. Em paralelo, quem perde a corrida
    // do `create table if not exists` recebe 23505/42P07 — é "já existe" (ERR-128).
    await pool
      .query(
        `create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
           tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`,
      )
      .catch((e: any) => {
        if (!['23505', '42P07'].includes(e?.code)) throw e;
      });
  });
  afterAll(async () => {
    for (const [k, v] of Object.entries(env0)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (pedidos.length) await pool.query('delete from impressao_edge_feito where comanda_id = any($1::uuid[])', [pedidos]).catch(() => {});
    if (empresas.length) {
      await pool
        .query(
          `delete from impressao_edge_feito where comanda_id in (select id from comanda where tenant_id = any($1::uuid[]))`,
          [empresas],
        )
        .catch(() => {});
      for (const t of ['pedido_envio', 'pedido_notificacao', 'impressao_job', 'producao_pedido', 'pedido_externo', 'lancamento_caixa', 'comanda', 'edge_status', 'edge_heartbeat', 'delivery_config', 'equipamento', 'produto', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  // A loja: um lanche que vai para a cozinha, a impressora da via do delivery (regra da mig 327) e a
  // da cozinha (padrão de produção). Impressoras de REDE: o servidor da loja imprime as duas.
  async function loja() {
    const t = (await q(`insert into empresa (nome) values ('teste canal aceito na nuvem') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja') returning id`, [t]))[0].id as string;
    await q(
      `insert into produto (tenant_id, codigo, nome, preco_venda, vai_para_producao) values ($1,'XT1','Lanche de teste','20.00',true)`,
      [t],
    );
    const impressora = async (nome: string, cupom: boolean) =>
      (await q(
        `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo, conexao, host, porta, papel, faz_cupom, faz_producao, padrao)
         values ($1,$2,'impressora',$3,$4,true,'rede',$5,9100,$6,$7,$8,$9) returning id`,
        [t, u, nome, 'tok-' + randomUUID(), cupom ? '10.0.0.10' : '10.0.0.11', cupom ? 'cupom' : 'producao', cupom, !cupom, !cupom],
      ))[0].id as string;
    const cupom = await impressora('Caixa delivery', true);
    const cozinha = await impressora('Cozinha', false);
    await q(`insert into delivery_config (tenant_id, impressao_regras) values ($1, $2::jsonb)`, [
      t,
      JSON.stringify({ delivery: { impressoras: [{ id: cupom, vias: 1 }] } }),
    ]);
    return { t, u, cupom, cozinha };
  }
  const servidorLigado = (t: string, u: string, idade = '0 minutes') =>
    q(
      `insert into edge_status (equipamento_id, tenant_id, unidade_id, versao, recebido_em)
       values ($1,$2,$3,'1.30.6', now() - $4::interval)`,
      [randomUUID(), t, u, idade],
    );
  async function pedidoNovo(t: string, u: string, canal = 'ifood') {
    const ext = randomUUID();
    const [p] = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, cliente_nome, tipo, status, itens, total)
       values ($1,$2,$3,$4,'1234','Cliente de teste','entrega','novo',
               '[{"codigo":"XT1","descricao":"Lanche de teste","quantidade":1,"precoUnitario":20}]'::jsonb, 20)
       returning id`,
      [t, u, canal, ext],
    );
    pedidos.push(p.id);
    return { id: p.id as string, ext };
  }
  const pedido = async (id: string) => (await q('select status, comanda_id from pedido_externo where id = $1', [id]))[0];
  const contar = async (sqlTexto: string, p: any[]) => Number((await q(sqlTexto, p))[0].n);

  it.each(['ifood', 'anotaai'])(
    'nuvem, servidor da loja LIGADO (%s): não aceita, o status do canal não pula a venda; o cancelamento passa',
    async (canal) => {
      delete process.env.EDGE_MODE;
      const { t, u } = await loja();
      await servidorLigado(t, u);
      const { id, ext } = await pedidoNovo(t, u, canal);
      expect(await delivery.materializarSeNovoExterno(t, canal, ext)).toBe('adiado');
      expect(await pedido(id)).toEqual({ status: 'novo', comanda_id: null });
      // "Despachado" vindo do canal antes de o servidor aceitar: fica para depois (antes o pedido
      // saía de 'novo' sem venda, e o servidor nunca mais o aceitava).
      expect(await delivery.refletirStatusExterno(t, canal, ext, 'despachado')).toBe('adiado');
      expect(await delivery.refletirStatusExterno(t, canal, ext, 'concluido')).toBe('adiado');
      expect((await pedido(id)).status).toBe('novo');
      expect(await contar('select count(*) n from comanda where tenant_id = $1', [t])).toBe(0);
      expect(await contar('select count(*) n from lancamento_caixa where tenant_id = $1', [t])).toBe(0);
      // O canal cancelou: passa mesmo com o servidor ligado (não há venda a esperar).
      expect(await delivery.refletirStatusExterno(t, canal, ext, 'cancelado')).toBe('aplicado');
      expect((await pedido(id)).status).toBe('cancelado');
    },
  );

  it('nuvem SEM servidor ligado (ou com a batida de 10 min atrás): aceita como sempre — o resgate', async () => {
    delete process.env.EDGE_MODE;
    const semServidor = await loja();
    const a = await pedidoNovo(semServidor.t, semServidor.u);
    expect(await delivery.materializarSeNovoExterno(semServidor.t, 'ifood', a.ext)).toBe('aceito');
    expect((await pedido(a.id)).status).toBe('confirmado');

    const batidaVelha = await loja();
    await servidorLigado(batidaVelha.t, batidaVelha.u, '10 minutes');
    const b = await pedidoNovo(batidaVelha.t, batidaVelha.u);
    expect(await delivery.materializarSeNovoExterno(batidaVelha.t, 'ifood', b.ext)).toBe('aceito');
    expect((await pedido(b.id)).comanda_id).not.toBeNull();
    // Já aceito: o status do canal entra normalmente, com o servidor ligado ou não.
    await servidorLigado(batidaVelha.t, batidaVelha.u);
    expect(await delivery.refletirStatusExterno(batidaVelha.t, 'ifood', b.ext, 'pronto')).toBe('aplicado');
    expect((await pedido(b.id)).status).toBe('pronto');
  });

  it('servidor da loja: o pedido que chega JÁ ACEITO sai uma vez (via + produção); o aceito aqui não repete', async () => {
    // 1) A nuvem aceitou (a loja estava fora): a venda e o card existem; no banco da loja, nenhum
    //    trabalho de impressão (a fila de impressão não sincroniza).
    delete process.env.EDGE_MODE;
    const l = await loja();
    const fora = await pedidoNovo(l.t, l.u);
    expect(await delivery.materializarSeNovoExterno(l.t, 'ifood', fora.ext)).toBe('aceito');
    const comandaFora = (await pedido(fora.id)).comanda_id as string;
    await q('delete from impressao_job where comanda_id = $1', [comandaFora]);
    await q(`update pedido_externo set confirmado_em = now() - interval '1 minute' where id = $1`, [fora.id]);
    // Um pedido velho (3 h) e um que já ficou pronto, também aceitos fora: não saem.
    const velho = await pedidoNovo(l.t, l.u);
    await delivery.materializarSeNovoExterno(l.t, 'ifood', velho.ext);
    const pronto = await pedidoNovo(l.t, l.u);
    await delivery.materializarSeNovoExterno(l.t, 'ifood', pronto.ext);
    await q(`delete from impressao_job where tenant_id = $1`, [l.t]);
    await q(`update pedido_externo set criado_em = now() - interval '3 hours', confirmado_em = now() - interval '3 hours' where id = $1`, [velho.id]);
    await q(`update pedido_externo set status = 'pronto', confirmado_em = now() - interval '1 minute' where id = $1`, [pronto.id]);

    // 2) O servidor da loja (só esta loja: o banco do CI é compartilhado).
    process.env.EDGE_MODE = 'true';
    process.env.EDGE_UNIDADE_ID = l.u;
    const proc = new EdgePedidosProcessor(db, delivery);
    await proc.processar();
    const jobs = await q('select equipamento_id, via, comanda_id from impressao_job where tenant_id = $1 order by via', [l.t]);
    expect(jobs).toEqual([
      { equipamento_id: l.cupom, via: 'cliente', comanda_id: comandaFora },
      { equipamento_id: l.cozinha, via: 'producao', comanda_id: comandaFora },
    ]);
    expect(await contar('select count(*) n from impressao_edge_feito where comanda_id = $1', [fora.id])).toBe(1);
    // De novo: nada repete.
    await proc.processar();
    expect(await contar('select count(*) n from impressao_job where tenant_id = $1', [l.t])).toBe(2);

    // 3) Aceito AQUI: imprime no aceite e marca o pedido; se o vínculo trocar de comanda (aceite
    //    em dobro com a nuvem), o processador não imprime de novo.
    const aqui = await pedidoNovo(l.t, l.u);
    await delivery.aceitar(l.t, null, aqui.id);
    // O aceite grava a marca e os 2 cupons (via + produção) em segundo plano: espera os três antes de medir. Medir com
    // um cupom ainda a caminho fazia o teste falhar às vezes no CI (3 em vez de 4) sem reimpressão nenhuma (ERR-255).
    const cupons = () => contar('select count(*) n from impressao_job where tenant_id = $1', [l.t]);
    const marcado = () => contar('select count(*) n from impressao_edge_feito where comanda_id = $1', [aqui.id]);
    for (let i = 0; i < 100 && !((await marcado()) === 1 && (await cupons()) >= 4); i++) await espera(100);
    const antes = await cupons();
    expect(antes).toBe(4); // os 2 de antes + via e produção do aceite daqui
    const [outra] = await q(
      `insert into comanda (tenant_id, unidade_id, status, total, fechada_em) values ($1,$2,'fechada',20, now()) returning id`,
      [l.t, l.u],
    );
    await q(`update pedido_externo set comanda_id = $2, confirmado_em = now() - interval '1 minute' where id = $1`, [aqui.id, outra.id]);
    await proc.processar();
    expect(await contar('select count(*) n from impressao_job where tenant_id = $1', [l.t])).toBe(antes);
  });

  // IMP-R1-02 (auditoria de Impressão, 28/11/2026): a DANFE mandada pela nuvem entrava na fila ANTES — o "nenhuma via saiu"
  // contava a via fiscal e o pedido aceito fora ficava sem a via do caixa e sem a produção.
  it('IMP-R1-02: a via fiscal que entrou primeiro não impede a via e a produção do pedido que chegou já aceito', async () => {
    delete process.env.EDGE_MODE;
    const l = await loja();
    const p = await pedidoNovo(l.t, l.u);
    expect(await delivery.materializarSeNovoExterno(l.t, 'ifood', p.ext)).toBe('aceito');
    const comanda = (await pedido(p.id)).comanda_id as string;
    await q('delete from impressao_job where comanda_id = $1', [comanda]);
    await q(`update pedido_externo set confirmado_em = now() - interval '1 minute' where id = $1`, [p.id]);
    await q(
      `insert into impressao_job (tenant_id, unidade_id, equipamento_id, comanda_id, via, conteudo) values ($1, $2, $3, $4, 'fiscal', 'DANFE')`,
      [l.t, l.u, l.cupom, comanda],
    );
    process.env.EDGE_MODE = 'true';
    process.env.EDGE_UNIDADE_ID = l.u;
    await new EdgePedidosProcessor(db, delivery).processar();
    const vias = (await q('select via from impressao_job where comanda_id = $1 order by via', [comanda])).map((x: any) => x.via);
    expect(vias).toEqual(['cliente', 'fiscal', 'producao']);
  });

  // IMP-R1-21: o processador pegava os 20 mais antigos; com os 20 falhando sempre, o 21º, pronto para sair, nunca entrava.
  it('IMP-R1-21: os 20 que falham saem da frente por um tempo e o 21º é tentado no ciclo seguinte', async () => {
    delete process.env.EDGE_MODE;
    const l = await loja();
    const ids: string[] = [];
    for (let i = 0; i < 21; i++) {
      const [c] = await q(
        `insert into comanda (tenant_id, unidade_id, status, total, fechada_em) values ($1, $2, 'fechada', 20, now()) returning id`,
        [l.t, l.u],
      );
      const [pe] = await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, cliente_nome, tipo, status, itens, total,
                                     comanda_id, criado_em, confirmado_em)
         values ($1, $2, 'ifood', $3, $4, 'Cliente', 'entrega', 'confirmado', '[]'::jsonb, 20, $5,
                 now() - make_interval(mins => $6), now() - make_interval(mins => $6))
         returning id`,
        [l.t, l.u, randomUUID(), String(100 + i), c.id, 30 - i],
      );
      pedidos.push(pe.id);
      ids.push(pe.id);
    }
    const tentados: string[] = [];
    const falham = new Set(ids.slice(0, 20));
    const deliveryFalso = {
      imprimirPedidoAceitoFora: async (_t: string, p: any) => {
        tentados.push(p.id);
        if (falham.has(p.id)) throw new Error('impressora fora do ar');
        return { enfileirados: 2 };
      },
    } as any;
    process.env.EDGE_MODE = 'true';
    process.env.EDGE_UNIDADE_ID = l.u;
    const proc = new EdgePedidosProcessor(db, deliveryFalso);
    await (proc as any).imprimirAceitosFora();
    expect(tentados).toEqual(ids.slice(0, 20));
    tentados.length = 0;
    await (proc as any).imprimirAceitosFora(); // os 20 que falharam esperam; o 21º entra
    expect(tentados).toEqual([ids[20]]);

    // IMP-R1-21 (parcial na rodada 2): o ZERO vias sem erro (sem impressora ainda, dentro dos 20 min) também sai da frente —
    // antes ficava na frente a cada ciclo, e 20 assim seguravam o 21º.
    const zeros = new Set(ids.slice(0, 20));
    const deliveryZero = {
      imprimirPedidoAceitoFora: async (_t: string, p: any) => {
        tentados.push(p.id);
        return { enfileirados: zeros.has(p.id) ? 0 : 2 };
      },
    } as any;
    const proc2 = new EdgePedidosProcessor(db, deliveryZero);
    tentados.length = 0;
    await (proc2 as any).imprimirAceitosFora();
    expect(tentados).toEqual(ids.slice(0, 20));
    tentados.length = 0;
    await (proc2 as any).imprimirAceitosFora();
    expect(tentados).toEqual([ids[20]]);
  });

  // IMP-R2-02 (auditoria da Impressão, rodada 2, 29/11/2026): a via do caixa entrava, a da produção falhava (só ia ao log) e o
  // pedido era marcado como impresso — a cozinha nunca recebia. Agora a falha volta, o pedido não é marcado e a próxima volta
  // faz SÓ o que falta (a via do caixa não repete).
  it('IMP-R2-02: a produção que falhou é refeita na volta seguinte, sem repetir a via do caixa', async () => {
    delete process.env.EDGE_MODE;
    const l = await loja();
    const p = await pedidoNovo(l.t, l.u);
    expect(await delivery.materializarSeNovoExterno(l.t, 'ifood', p.ext)).toBe('aceito');
    const comanda = (await pedido(p.id)).comanda_id as string;
    await q('delete from impressao_job where comanda_id = $1', [comanda]);
    await q(`update pedido_externo set confirmado_em = now() - interval '1 minute' where id = $1`, [p.id]);
    process.env.EDGE_MODE = 'true';
    process.env.EDGE_UNIDADE_ID = l.u;
    const prod: any = (delivery as any).producao;
    const original = prod.materializarProducaoLocal;
    let falhas = 1;
    prod.materializarProducaoLocal = async (...a: any[]) => {
      if (falhas-- > 0) throw new Error('o banco caiu no meio');
      return original.apply(prod, a);
    };
    try {
      const proc = new EdgePedidosProcessor(db, delivery);
      await proc.processar();
      const vias = async () => (await q('select via from impressao_job where comanda_id = $1 order by via', [comanda])).map((x: any) => x.via);
      expect(await vias()).toEqual(['cliente']);
      expect(await contar('select count(*) n from impressao_edge_feito where comanda_id = $1', [p.id])).toBe(0);
      (proc as any).aceitoFalhouAte.clear(); // passou a espera da nova tentativa
      await proc.processar();
      expect(await vias()).toEqual(['cliente', 'producao']);
      expect(await contar('select count(*) n from impressao_edge_feito where comanda_id = $1', [p.id])).toBe(1);
      await proc.processar(); // de novo: nada repete
      expect(await vias()).toEqual(['cliente', 'producao']);
    } finally {
      prod.materializarProducaoLocal = original;
    }
  });

  // IMP-R2-02 (conferência da rodada 2, 30/11/2026): com DUAS impressoras de produção, as vias entravam uma a uma — a 1ª
  // gravada e a 2ª falhando deixava a produção pela metade, e a volta seguinte, vendo "produção já na fila", nunca mandava a
  // 2ª. Agora as vias de produção entram juntas: a falha não deixa nenhuma, e a volta grava as duas (a do caixa não repete).
  it('IMP-R2-02: a falha na 2ª impressora de produção não deixa a cozinha pela metade; a volta grava as duas', async () => {
    delete process.env.EDGE_MODE;
    const l = await loja();
    // A via de produção COMPLETA vai à impressora do caixa; a direcionada, à Cozinha — duas vias de produção. Desde 24/12/2026 a
    // via de produção só sai em impressora com "Faz produção" (pedido do dono): aqui a do caixa também faz — são as DUAS do caso.
    await q(`update equipamento set faz_producao = true where id = $1`, [l.cupom]);
    await q(`update delivery_config set cupom_perfis = $2::jsonb where tenant_id = $1`, [
      l.t,
      JSON.stringify({ producao_delivery: { impressoras: [l.cupom] } }),
    ]);
    const p = await pedidoNovo(l.t, l.u);
    expect(await delivery.materializarSeNovoExterno(l.t, 'ifood', p.ext)).toBe('aceito');
    const comanda = (await pedido(p.id)).comanda_id as string;
    await q('delete from impressao_job where comanda_id = $1', [comanda]);
    await q(`update pedido_externo set confirmado_em = now() - interval '1 minute' where id = $1`, [p.id]);
    process.env.EDGE_MODE = 'true';
    process.env.EDGE_UNIDADE_ID = l.u;
    // O banco recusa a via da Cozinha uma vez (a gravação que pede a linha dela falha inteira).
    const insertOriginal = db.insert;
    let falhas = 1;
    db.insert = (tabela: any) => {
      const b = insertOriginal.call(db, tabela);
      if (tabela !== schema.impressaoJob) return b;
      const valuesOriginal = b.values.bind(b);
      b.values = (v: any) => {
        const lista = Array.isArray(v) ? v : [v];
        if (falhas > 0 && lista.some((x: any) => x.via === 'producao' && x.equipamentoId === l.cozinha)) {
          falhas--;
          throw new Error('o banco caiu no meio');
        }
        return valuesOriginal(v);
      };
      return b;
    };
    try {
      const proc = new EdgePedidosProcessor(db, delivery);
      const vias = async () =>
        (await q(`select via, equipamento_id from impressao_job where comanda_id = $1 order by via, equipamento_id`, [comanda])).map(
          (x: any) => `${x.via}:${x.equipamento_id === l.cozinha ? 'cozinha' : 'caixa'}`,
        );
      await proc.processar();
      // Nenhuma via de produção ficou (antes: a completa do caixa ficava e a Cozinha nunca recebia).
      expect(await vias()).toEqual(['cliente:caixa']);
      expect(await contar('select count(*) n from impressao_edge_feito where comanda_id = $1', [p.id])).toBe(0);
      (proc as any).aceitoFalhouAte.clear(); // passou a espera da nova tentativa
      await proc.processar();
      expect((await vias()).sort()).toEqual(['cliente:caixa', 'producao:caixa', 'producao:cozinha']);
      expect(await contar('select count(*) n from impressao_edge_feito where comanda_id = $1', [p.id])).toBe(1);
      await proc.processar(); // de novo: nada repete
      expect(await contar('select count(*) n from impressao_job where comanda_id = $1', [comanda])).toBe(3);
    } finally {
      db.insert = insertOriginal;
    }
  });

  // 24/12/2026 (pedido do dono: "impressora que imprime via de caixa não recebe via de produção"): a via de produção COMPLETA
  // marcada na impressora do caixa (sem "Faz produção") não sai nela, nem no pedido que chega já aceito; a Cozinha recebe a dela,
  // o caixa só a via do cliente, e o pedido é marcado como impresso (não volta a cada ciclo atrás da via que não tem onde sair).
  it('a via de produção completa marcada na impressora do caixa (sem "Faz produção") não sai nela; a cozinha recebe a dela', async () => {
    delete process.env.EDGE_MODE;
    const l = await loja();
    await q(`update delivery_config set cupom_perfis = $2::jsonb where tenant_id = $1`, [
      l.t,
      JSON.stringify({ producao_delivery: { impressoras: [l.cupom] } }),
    ]);
    const p = await pedidoNovo(l.t, l.u);
    expect(await delivery.materializarSeNovoExterno(l.t, 'ifood', p.ext)).toBe('aceito');
    const comanda = (await pedido(p.id)).comanda_id as string;
    await q('delete from impressao_job where comanda_id = $1', [comanda]);
    await q(`update pedido_externo set confirmado_em = now() - interval '1 minute' where id = $1`, [p.id]);
    process.env.EDGE_MODE = 'true';
    process.env.EDGE_UNIDADE_ID = l.u;
    const proc = new EdgePedidosProcessor(db, delivery);
    await proc.processar();
    const vias = (await q(`select via, equipamento_id from impressao_job where comanda_id = $1 order by via`, [comanda])).map(
      (x: any) => `${x.via}:${x.equipamento_id === l.cozinha ? 'cozinha' : 'caixa'}`,
    );
    expect(vias).toEqual(['cliente:caixa', 'producao:cozinha']);
    expect(await contar('select count(*) n from impressao_edge_feito where comanda_id = $1', [p.id])).toBe(1);
  });

  // IMP-R2-02 (a), rodada 3 (30/11/2026): o CARTÃO da cozinha ainda não tinha descido — a produção devolvia zero, só a via do
  // caixa entrava, o pedido era marcado e o 3º ciclo continuava sem praça de produção. Agora o pedido espera o cartão: não é
  // marcado, e quando o cartão chega a volta faz só a produção.
  it('IMP-R2-02 (a): o cartão da cozinha que ainda não desceu é espera — a volta depois dele faz a produção, sem repetir o caixa', async () => {
    delete process.env.EDGE_MODE;
    const l = await loja();
    const p = await pedidoNovo(l.t, l.u);
    expect(await delivery.materializarSeNovoExterno(l.t, 'ifood', p.ext)).toBe('aceito');
    const comanda = (await pedido(p.id)).comanda_id as string;
    await q('delete from impressao_job where comanda_id = $1', [comanda]);
    await q(`update pedido_externo set confirmado_em = now() - interval '1 minute' where id = $1`, [p.id]);
    // O cartão ainda não desceu da nuvem: sai da venda (fica "guardado" numa venda à parte) e volta depois.
    const [guarda] = await q(
      `insert into comanda (tenant_id, unidade_id, status, total, fechada_em) values ($1,$2,'fechada',0, now()) returning id`,
      [l.t, l.u],
    );
    const cartoes = (await q(`select id from producao_pedido where comanda_id = $1`, [comanda])).map((c: any) => c.id);
    expect(cartoes.length).toBeGreaterThan(0);
    await q(`update producao_pedido set comanda_id = $2 where id = any($1::uuid[])`, [cartoes, guarda.id]);
    process.env.EDGE_MODE = 'true';
    process.env.EDGE_UNIDADE_ID = l.u;
    const proc = new EdgePedidosProcessor(db, delivery);
    const vias = async () => (await q('select via from impressao_job where comanda_id = $1 order by via', [comanda])).map((x: any) => x.via);
    await proc.processar();
    expect(await vias()).toEqual(['cliente']);
    expect(await contar('select count(*) n from impressao_edge_feito where comanda_id = $1', [p.id])).toBe(0); // antes: marcado
    (proc as any).aceitoFalhouAte.clear();
    await proc.processar(); // o cartão ainda não chegou: segue esperando, sem repetir o caixa
    expect(await vias()).toEqual(['cliente']);
    // O cartão desce.
    await q(`update producao_pedido set comanda_id = $2 where id = any($1::uuid[])`, [cartoes, comanda]);
    (proc as any).aceitoFalhouAte.clear();
    await proc.processar();
    expect(await vias()).toEqual(['cliente', 'producao']);
    expect(await contar('select count(*) n from impressao_edge_feito where comanda_id = $1', [p.id])).toBe(1);
  });

  // IMP-R2-02 (rodada 4, 30/11/2026): o TOTEM com o cartão da cozinha atrasado — o 1º ciclo marcava o pedido como impresso com
  // ZERO vias; o cartão chegava antes do 2º ciclo, mas depois de 3 ciclos a produção continuava vazia (no canal de entrega, acima,
  // já esperava). Agora o totem espera como ele; a via do caixa continua fora (o totem tem a dele).
  it('IMP-R2-02 (totem): o cartão atrasado é espera — o ciclo depois dele imprime a produção; o pedido só é marcado com ela', async () => {
    delete process.env.EDGE_MODE;
    const l = await loja();
    const p = await pedidoNovo(l.t, l.u, 'totem');
    await delivery.aceitar(l.t, null, p.id);
    const comanda = (await pedido(p.id)).comanda_id as string;
    expect(comanda).toBeTruthy();
    await q('delete from impressao_job where comanda_id = $1', [comanda]);
    await q('delete from impressao_edge_feito where comanda_id in ($1, $2)', [p.id, comanda]);
    await q(`update pedido_externo set confirmado_em = now() - interval '1 minute' where id = $1`, [p.id]);
    const [guarda] = await q(
      `insert into comanda (tenant_id, unidade_id, status, total, fechada_em) values ($1,$2,'fechada',0, now()) returning id`,
      [l.t, l.u],
    );
    const cartoes = (await q(`select id from producao_pedido where comanda_id = $1`, [comanda])).map((c: any) => c.id);
    expect(cartoes.length).toBeGreaterThan(0);
    await q(`update producao_pedido set comanda_id = $2 where id = any($1::uuid[])`, [cartoes, guarda.id]);
    process.env.EDGE_MODE = 'true';
    process.env.EDGE_UNIDADE_ID = l.u;
    const proc = new EdgePedidosProcessor(db, delivery);
    const vias = async () => (await q('select via from impressao_job where comanda_id = $1 order by via', [comanda])).map((x: any) => x.via);
    const marcado = () => contar('select count(*) n from impressao_edge_feito where comanda_id = $1', [p.id]);
    await proc.processar();
    expect(await vias()).toEqual([]);
    expect(await marcado()).toBe(0); // antes: marcado com zero vias, e a cozinha nunca recebia
    (proc as any).aceitoFalhouAte.clear();
    await proc.processar(); // ainda sem o cartão: segue esperando
    expect(await marcado()).toBe(0);
    await q(`update producao_pedido set comanda_id = $2 where id = any($1::uuid[])`, [cartoes, comanda]); // o cartão desce
    (proc as any).aceitoFalhouAte.clear();
    await proc.processar();
    expect(await vias()).toEqual(['producao']); // só a produção: a via do cliente é a do totem
    expect(await marcado()).toBe(1);
  });
});
