import { randomUUID } from 'node:crypto';
import { Client, Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../../db/schema';
import { DeliveryService } from '../../delivery/delivery.service';
import { VendasService } from '../../vendas/vendas.service';
import { ProducaoPedidoService } from '../../producao-pedido/producao-pedido.service';
import { FiscalService } from '../../fiscal/fiscal.service';
import { CashbackService } from '../../cashback/cashback.service';
import { AnotaAiService } from './anotaai.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria de Integrações, rodada 4 (02/12/2026), Anota Aí — pelo `sincronizar` de verdade, com o serviço do Delivery de
// verdade (a venda e a cozinha) e o Postgres real; o canal é de mentira (a lista paginada de 25, o detalhe, o aceite).
//  · INT-R4-04: na retomada, o parceiro devolve os mesmos 101 pedidos do dia; os 100 primeiros já eram conhecidos e o último
//    é novo. Antes cada ciclo lia SEMPRE as páginas 1 a 4: em seis ciclos, 24 consultas, zero registros e zero aceites do 101º.
//  · INT-R4-15: a lista e o detalhe de um pedido novo já dizem cancelado (4) ou negado (5), com o aceite automático ligado.
//    Antes o Regem abria a comanda e mandava à cozinha antes de aplicar o cancelamento.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('anotaai-r4-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('Anota Aí — rodada 4 de Integrações (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: async () => undefined } as any;
  const log = { warn: () => undefined, log: () => undefined, error: () => undefined, debug: () => undefined };
  const empresas: string[] = [];
  const antes = process.env.EDGE_MODE;

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    // Tabela só-nuvem ausente no banco do CI (montado como servidor local) — o aceite pergunta se a loja tem servidor.
    await q(`create table if not exists edge_heartbeat (id uuid primary key default gen_random_uuid(),
             ativacao_id uuid, tenant_id uuid, unidade_id uuid, versao text, estado text, ultimo_sync timestamptz,
             disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
             recebido_em timestamptz not null default now())`).catch((e: any) => {
      if (!['23505', '42P07'].includes(e?.code)) throw e; // corrida do `create table if not exists` em paralelo (ERR-128)
    });
  });
  afterAll(async () => {
    if (antes !== undefined) process.env.EDGE_MODE = antes;
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  });

  /** Os eventos de produção (`producao.evento`) que a venda emitiu. */
  function espiao() {
    const vistos: any[] = [];
    return { vistos, emit: (nome: string, p: any) => (nome === 'producao.evento' && vistos.push(p), true) };
  }

  /** O serviço do Delivery real (a venda e a cozinha de verdade), sem os envios para fora. */
  function delivery(ev: any = { emit: () => true }): DeliveryService {
    const producao = new ProducaoPedidoService(db, auditoria, ev);
    const vendas = new VendasService(db, auditoria, ev, producao, new FiscalService(db, auditoria), {} as any);
    const cashback = new CashbackService(db);
    (cashback as any).estornarPedido = async () => undefined;
    const beneficio = new Proxy({}, { get: () => async () => undefined }) as any;
    const s = new (DeliveryService as any)(
      db, vendas, producao, cashback, beneficio, ev, { flashPedidos: () => undefined },
      undefined, undefined, undefined, undefined, undefined, auditoria,
    ) as any;
    s.logger = log;
    for (const k of ['dispararWebhook', 'avisarCodigoDeEntrega', 'statusBackCw', 'statusBackIfood', 'statusBackFood99', 'statusBackAnotaAi'])
      s[k] = async () => undefined;
    return s as DeliveryService;
  }

  /** Uma loja com a integração do Anota Aí; `autoAceitar` = a loja aceita os pedidos sozinha; `seen` = os já conhecidos. */
  async function loja(autoAceitar: boolean, seen: string[] = []) {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste anota ai r4')`, [t]);
    empresas.push(t);
    const [{ id: u }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Centro') returning id`, [t]);
    if (autoAceitar) await q(`insert into delivery_config (tenant_id, auto_aceitar) values ($1, true)`, [t]);
    const [{ id }] = await q(
      `insert into integracao (tenant_id, unidade_id, canal, ativo, merchant_id, token, config)
       values ($1,$2,'anotaai',true,'loja-1','tok',$3::jsonb) returning id`,
      [t, u, JSON.stringify({ seen })],
    );
    return { id, tenantId: t, unidadeId: u };
  }

  const pedidoAnota = (id: string, check: number) => ({
    _id: id,
    check,
    type: 'DELIVERY',
    customer: { name: 'Cliente de teste', phone: '11999990000' },
    items: [{ name: 'X-Burger', quantity: 1, price: 30, total: 30 }],
    payments: [{ name: 'PIX', online: true, value: 30 }],
    total: 30,
  });

  /**
   * O Anota Aí de mentira: `docs` = a lista (na ordem das páginas, 25 por página), `detalhe` = o check do detalhe (o mesmo
   * da lista quando não dito). O pedido aceito passa a "em produção" (1), como no parceiro. Conta as páginas lidas e os aceites.
   */
  function anota(s: DeliveryService, docs: { id: string; check: number; checkDetalhe?: number }[]) {
    const svc: any = new AnotaAiService(db, s, { emit: () => true } as any);
    svc.logger = log;
    const paginas: number[] = [];
    const aceites: string[] = [];
    const aceitos = new Set<string>();
    const checkDe = (d: { id: string; check: number }) => (aceitos.has(d.id) ? 1 : d.check);
    svc.req = async (_ig: any, path: string, init: any = {}) => {
      const resposta = (corpo: any) => ({ ok: true, status: 200, json: async () => corpo, text: async () => JSON.stringify(corpo) });
      const lista = path.match(/^\/ping\/list\?currentpage=(\d+)/);
      if (lista) {
        const p = Number(lista[1]);
        paginas.push(p);
        return resposta({ info: { docs: docs.slice((p - 1) * 25, p * 25).map((d) => ({ _id: d.id, check: checkDe(d) })) } });
      }
      const get = path.match(/^\/ping\/get\/(.+)$/);
      if (get) {
        const d = docs.find((x) => x.id === get[1]);
        return d ? resposta({ info: pedidoAnota(d.id, aceitos.has(d.id) ? 1 : (d.checkDetalhe ?? d.check)) }) : { ok: false, status: 404, json: async () => ({}), text: async () => '' };
      }
      const aceite = path.match(/^\/order\/accept\/(.+)$/);
      if (aceite && init.method === 'POST') {
        aceites.push(aceite[1]);
        aceitos.add(aceite[1]);
        return resposta({ success: true });
      }
      return resposta({ success: true });
    };
    return { svc, paginas, aceites };
  }

  const pedido = async (t: string, ext: string) =>
    (await q(`select status, comanda_id is not null as "temVenda" from pedido_externo where tenant_id = $1 and canal = 'anotaai' and external_id = $2`, [t, ext]))[0] ?? null;
  const comandas = async (t: string) => Number((await q(`select count(*) as n from comanda where tenant_id = $1`, [t]))[0].n);
  const continuacao = async (igId: string) => (await q(`select config -> 'paginaSeguinte' as p from integracao where id = $1`, [igId]))[0].p;

  describe('INT-R4-04 — o 101º pedido fica fora de todas as consultas', () => {
    it('o cenário do auditor: 100 conhecidos e o 101º novo — ele entra e é aceito UMA vez no 2º ciclo (antes: nunca, em seis)', async () => {
      const conhecidos = Array.from({ length: 100 }, (_, i) => `k${i + 1}-${randomUUID().slice(0, 8)}`);
      const novo = `novo-${randomUUID().slice(0, 8)}`;
      const ig = await loja(false, conhecidos);
      const c = anota(delivery(), [...conhecidos.map((id) => ({ id, check: 1 })), { id: novo, check: 0 }]);
      await c.svc.sincronizar(ig.tenantId);
      expect(c.paginas).toEqual([1, 2, 3, 4]);
      expect(await pedido(ig.tenantId, novo)).toBeNull();
      expect(await continuacao(ig.id)).toBe(5);
      await c.svc.sincronizar(ig.tenantId);
      expect(c.paginas.slice(4)).toEqual([1, 5]); // a página 1 sempre, e a continuação
      expect(await pedido(ig.tenantId, novo)).toEqual({ status: 'novo', temVenda: false });
      expect(c.aceites.filter((a) => a === novo)).toHaveLength(1);
      expect(await continuacao(ig.id)).toBe(2); // a lista acabou: a próxima varredura recomeça
      // Mais quatro ciclos (seis no total, como o auditor): nada se repete.
      for (let i = 0; i < 4; i++) await c.svc.sincronizar(ig.tenantId);
      expect(c.aceites.filter((a) => a === novo)).toHaveLength(1);
      expect(Number((await q(`select count(*) as n from pedido_externo where tenant_id = $1 and external_id = $2`, [ig.tenantId, novo]))[0].n)).toBe(1);
    });

    it('volume maior e reinício no meio: 260 pedidos (259 conhecidos), o último na página 11 entra no 4º ciclo — ⌈(11 − 1) / 3⌉', async () => {
      const conhecidos = Array.from({ length: 259 }, (_, i) => `v${i + 1}-${randomUUID().slice(0, 8)}`);
      const novo = `ultimo-${randomUUID().slice(0, 8)}`;
      const ig = await loja(false, conhecidos);
      const docs = [...conhecidos.map((id) => ({ id, check: 1 })), { id: novo, check: 0 }];
      let ciclos = 0;
      while (!(await pedido(ig.tenantId, novo)) && ciclos < 10) {
        // Cada ciclo numa instância NOVA do serviço (o reinício): a continuação está no banco, não na memória.
        await anota(delivery(), docs).svc.sincronizar(ig.tenantId);
        ciclos++;
      }
      expect(ciclos).toBe(4);
    });

    it('controle: o mesmo pedido novo na posição 100 entra no 1º ciclo', async () => {
      const conhecidos = Array.from({ length: 99 }, (_, i) => `c${i + 1}-${randomUUID().slice(0, 8)}`);
      const novo = `p100-${randomUUID().slice(0, 8)}`;
      const ig = await loja(false, conhecidos);
      const c = anota(delivery(), [...conhecidos.map((id) => ({ id, check: 1 })), { id: novo, check: 0 }, { id: `depois-${randomUUID().slice(0, 8)}`, check: 1 }]);
      await c.svc.sincronizar(ig.tenantId);
      expect(await pedido(ig.tenantId, novo)).toEqual({ status: 'novo', temVenda: false });
      expect(c.aceites.filter((a) => a === novo)).toHaveLength(1);
    });
  });

  describe('INT-R4-15 — pedido que já chega cancelado (4) ou negado (5)', () => {
    for (const check of [4, 5]) {
      it(`check ${check} com o aceite automático LIGADO: entra cancelado, SEM comanda, SEM produção e sem aceite na Anota Aí`, async () => {
        const ig = await loja(true);
        const ext = `t${check}-${randomUUID().slice(0, 8)}`;
        const esp = espiao();
        const c = anota(delivery(esp), [{ id: ext, check }]);
        await c.svc.sincronizar(ig.tenantId);
        expect(await pedido(ig.tenantId, ext)).toEqual({ status: 'cancelado', temVenda: false });
        expect(await comandas(ig.tenantId)).toBe(0); // antes: 1 (a venda aberta e depois desfeita)
        expect(esp.vistos.length).toBe(0); // antes: os eventos de produção do pedido cancelado
        expect(c.aceites).toEqual([]);
      });
    }

    it('a lista ainda diz 0, mas o detalhe (lido depois) diz 4: entra cancelado, sem comanda e sem aceite', async () => {
      const ig = await loja(true);
      const ext = `d4-${randomUUID().slice(0, 8)}`;
      const esp = espiao();
      const c = anota(delivery(esp), [{ id: ext, check: 0, checkDetalhe: 4 }]);
      await c.svc.sincronizar(ig.tenantId);
      expect(await pedido(ig.tenantId, ext)).toEqual({ status: 'cancelado', temVenda: false });
      expect(await comandas(ig.tenantId)).toBe(0);
      expect(esp.vistos.length).toBe(0);
      expect(c.aceites).toEqual([]);
    });

    it('controles: check 4 com o aceite DESLIGADO (cancelado, sem comanda) e check 0 com o aceite LIGADO (aceito uma vez, com a venda)', async () => {
      const desligado = await loja(false);
      const e4 = `off4-${randomUUID().slice(0, 8)}`;
      await anota(delivery(), [{ id: e4, check: 4 }]).svc.sincronizar(desligado.tenantId);
      expect(await pedido(desligado.tenantId, e4)).toEqual({ status: 'cancelado', temVenda: false });
      expect(await comandas(desligado.tenantId)).toBe(0);

      const ligado = await loja(true);
      const e0 = `on0-${randomUUID().slice(0, 8)}`;
      const esp = espiao();
      const c = anota(delivery(esp), [{ id: e0, check: 0 }]);
      await c.svc.sincronizar(ligado.tenantId);
      await c.svc.sincronizar(ligado.tenantId);
      expect(await pedido(ligado.tenantId, e0)).toEqual({ status: 'confirmado', temVenda: true });
      expect(await comandas(ligado.tenantId)).toBe(1);
      expect(esp.vistos.length).toBeGreaterThan(0);
      expect(c.aceites).toEqual([e0]);
    });
  });

  // ── Auditoria de Integrações R1 (d8e23ffe, 08/12/2026), frente C — Anota Aí ──
  describe('INT-R1-76 — a situação do DETALHE (lido depois da lista) decide o aceite, a venda e o caso', () => {
    const chamados = async (t: string) =>
      Number((await q(`select count(*) as n from atendimento_chamado where tenant_id = $1 and tipo = 'cancelamento' and status = 'aberto'`, [t]))[0].n);

    it('a lista diz em análise (0) e o detalhe já diz finalizado (3): NÃO aceita no Anota Aí e conclui como o controle 3/3', async () => {
      const ig = await loja(true);
      const ext = `d03-${randomUUID().slice(0, 8)}`;
      const c = anota(delivery(), [{ id: ext, check: 0, checkDetalhe: 3 }]);
      await c.svc.sincronizar(ig.tenantId);
      expect(c.aceites).toEqual([]); // antes: o aceite saía para o pedido já finalizado
      const controle = await loja(true);
      const e33 = `c33-${randomUUID().slice(0, 8)}`;
      const cc = anota(delivery(), [{ id: e33, check: 3 }]);
      await cc.svc.sincronizar(controle.tenantId);
      expect(cc.aceites).toEqual([]);
      expect((await pedido(ig.tenantId, ext))?.status).toBe('concluido');
      expect(await pedido(ig.tenantId, ext)).toEqual(await pedido(controle.tenantId, e33));
    });

    it('a lista diz 0 e o detalhe diz que o cliente pediu o cancelamento (6): NÃO aceita e abre UM caso, como o controle 6/6', async () => {
      const ig = await loja(false);
      const ext = `d06-${randomUUID().slice(0, 8)}`;
      const c = anota(delivery(), [{ id: ext, check: 0, checkDetalhe: 6 }]);
      await c.svc.sincronizar(ig.tenantId);
      expect(c.aceites).toEqual([]); // antes: aceite e nenhum caso
      expect(await chamados(ig.tenantId)).toBe(1);
      const controle = await loja(false);
      const e66 = `c66-${randomUUID().slice(0, 8)}`;
      const cc = anota(delivery(), [{ id: e66, check: 6 }]);
      await cc.svc.sincronizar(controle.tenantId);
      expect(cc.aceites).toEqual([]);
      expect(await chamados(controle.tenantId)).toBe(1);
    });

    it('a lista diz 0 e o detalhe diz agendado (-2): aceita uma vez, como o controle -2/-2', async () => {
      const ig = await loja(false);
      const ext = `d02-${randomUUID().slice(0, 8)}`;
      const c = anota(delivery(), [{ id: ext, check: 0, checkDetalhe: -2 }]);
      await c.svc.sincronizar(ig.tenantId);
      expect(c.aceites).toEqual([ext]);
      expect((await pedido(ig.tenantId, ext))?.status).toBe('novo');
    });
  });

  // ERR-1885 (22/12/2026, a loja-piloto): o "pronto" do KDS vai ao Anota Aí (`/order/ready`), ele passa o pedido a 2 ("pronto
  // para entrega") e a leitura seguinte levava o pedido a "Em rota" em 2 a 30 s — sem entregador e sem o "Quem leva?".
  describe('ERR-1885 — o 2 do Anota Aí ("pronto para entrega") é pronto, nunca "Em rota"', () => {
    const situacao = async (t: string, ext: string) =>
      (
        await q(
          `select status, despachado_em is not null as "temSaida", entregador_id is not null as "temEntregador"
             from pedido_externo where tenant_id = $1 and canal = 'anotaai' and external_id = $2`,
          [t, ext],
        )
      )[0] ?? null;
    /** Um pedido do Anota Aí em produção no Regem (a venda criada), com o Anota Aí de mentira para mudar o `check`. */
    async function emProducao(prefixo: string) {
      const ig = await loja(false);
      const ext = `${prefixo}-${randomUUID().slice(0, 8)}`;
      const docs = [{ id: ext, check: 1 }];
      const c = anota(delivery(), docs);
      await c.svc.sincronizar(ig.tenantId);
      expect(await pedido(ig.tenantId, ext)).toEqual({ status: 'confirmado', temVenda: true });
      return { ig, ext, docs, c };
    }

    it('o eco do "pronto" do KDS: o Regem já está pronto e o Anota Aí diz 2 — continua pronto, sem saída (antes: Em rota)', async () => {
      const { ig, ext, docs, c } = await emProducao('eco');
      // O KDS marcou "pronto" no Regem; o Regem avisou o Anota Aí e ele passou o pedido a 2.
      await q(`update pedido_externo set status = 'pronto', pronto_em = now() where tenant_id = $1 and external_id = $2`, [ig.tenantId, ext]);
      docs[0].check = 2;
      await c.svc.sincronizar(ig.tenantId);
      await c.svc.sincronizar(ig.tenantId);
      expect(await situacao(ig.tenantId, ext)).toEqual({ status: 'pronto', temSaida: false, temEntregador: false });
    });

    it('a loja marcou "pronto para entrega" no painel do Anota Aí com o pedido em produção no Regem: vira pronto, não Em rota', async () => {
      const { ig, ext, docs, c } = await emProducao('painel');
      docs[0].check = 2;
      await c.svc.sincronizar(ig.tenantId);
      expect(await situacao(ig.tenantId, ext)).toEqual({ status: 'pronto', temSaida: false, temEntregador: false });
    });

    it('controles: o pedido já despachado no Regem não volta com o 2; o finalizado (3) do Anota Aí continua concluindo', async () => {
      const { ig, ext, docs, c } = await emProducao('saiu');
      await q(`update pedido_externo set status = 'despachado', despachado_em = now() where tenant_id = $1 and external_id = $2`, [ig.tenantId, ext]);
      docs[0].check = 2;
      await c.svc.sincronizar(ig.tenantId);
      expect((await situacao(ig.tenantId, ext))?.status).toBe('despachado');
      docs[0].check = 3;
      await c.svc.sincronizar(ig.tenantId);
      expect((await situacao(ig.tenantId, ext))?.status).toBe('concluido');
    });
  });

  describe('INT-R1-76 — a regra da situação vigente (lista × detalhe)', () => {
    it('o detalhe mais novo vale; o encerramento definitivo não volta; campo ausente ou desconhecido não muda nada', async () => {
      // `any`: a mesma spec roda contra o serviço antigo (V137), em que a regra ainda não existe.
      const { situacaoVigenteAnotaAi: s } = (await import('./anotaai.service')) as any;
      expect(s(0, 3)).toBe(3);
      expect(s(0, 6)).toBe(6);
      expect(s(0, -2)).toBe(-2);
      expect(s(0, '3')).toBe(3);
      expect(s(0, 4)).toBe(4);
      expect(s(3, 4)).toBe(4); // o cancelado/negado do detalhe vence sempre
      expect(s(4, 3)).toBe(4); // o encerramento da lista não volta
      expect(s(3, 0)).toBe(3);
      expect(s(5, 1)).toBe(5);
      for (const ausente of [undefined, null, '', 'x', 7, 1.5, true]) expect(s(0, ausente)).toBe(0); // V20: ausente nunca vale zero
    });
  });

  describe('INT-R1-84 / INT-R1-85 — o caso da solicitação de cancelamento (6)', () => {
    // O cruzamento forçado: segura as gravações `insert into "atendimento_chamado"` (em qualquer conexão, inclusive dentro de
    // transação) até `n` chegarem — ou o prazo — e solta todas juntas (V24/V98: em paralelo puro passa por sorte).
    function juntarAsAberturas(n: number, prazoMs = 1500) {
      const original = Client.prototype.query;
      let chegaram = 0;
      let soltar!: () => void;
      const solta = new Promise<void>((r) => (soltar = r));
      const prazo = setTimeout(() => soltar(), prazoMs);
      (Client.prototype as any).query = function (this: any, ...args: any[]) {
        const texto = typeof args[0] === 'string' ? args[0] : String(args[0]?.text ?? '');
        if (/^\s*insert\s+into\s+"atendimento_chamado"/i.test(texto)) {
          if (++chegaram >= n) soltar();
          return solta.then(() => (original as any).apply(this, args));
        }
        return (original as any).apply(this, args);
      };
      return () => {
        clearTimeout(prazo);
        soltar();
        (Client.prototype as any).query = original;
      };
    }
    /** Faz a próxima gravação do caso falhar (o banco fora naquele instante). */
    function falharUmaAbertura() {
      const original = Client.prototype.query;
      let falhou = false;
      (Client.prototype as any).query = function (this: any, ...args: any[]) {
        const texto = typeof args[0] === 'string' ? args[0] : String(args[0]?.text ?? '');
        if (!falhou && /^\s*insert\s+into\s+"atendimento_chamado"/i.test(texto)) {
          falhou = true;
          const erro = Object.assign(new Error('Connection terminated unexpectedly'), { code: '57P01' });
          // O `pool.query` do pg chama o `client.query` com callback; a transação, por promessa.
          const cb = typeof args[args.length - 1] === 'function' ? args[args.length - 1] : null;
          if (cb) {
            process.nextTick(() => cb(erro));
            return undefined;
          }
          return Promise.reject(erro);
        }
        return (original as any).apply(this, args);
      };
      return () => ((Client.prototype as any).query = original);
    }
    const chamadosDoPedido = async (t: string) =>
      Number((await q(`select count(*) as n from atendimento_chamado where tenant_id = $1 and tipo = 'cancelamento' and status = 'aberto'`, [t]))[0].n);

    it('INT-R1-84: duas aberturas que leram "não há caso" juntas (Puxar agora × rotina) gravam UM caso e UM aviso', async () => {
      const ig = await loja(false);
      const ext = `c6-${randomUUID().slice(0, 8)}`;
      // O pedido confirmado já está no Regem (visto); a solicitação chega depois.
      const c = anota(delivery(), [{ id: ext, check: 1 }]);
      await c.svc.sincronizar(ig.tenantId);
      await q(`update pedido_externo set status = 'confirmado' where tenant_id = $1 and external_id = $2`, [ig.tenantId, ext]);
      const avisos: any[] = [];
      c.svc.events = { emit: (nome: string, p: any) => (nome === 'atendimento.novo' && avisos.push(p), true) };
      const desfazer = juntarAsAberturas(2);
      let r: any[];
      try {
        r = await Promise.all([
          c.svc.abrirChamadoCancelamento(ig.tenantId, ig.unidadeId, ext),
          c.svc.abrirChamadoCancelamento(ig.tenantId, ig.unidadeId, ext),
        ]);
      } finally {
        desfazer();
      }
      expect(await chamadosDoPedido(ig.tenantId)).toBe(1); // antes: 2
      expect(avisos).toHaveLength(1);
      expect([...r].sort()).toEqual(['aberto', 'ja_aberto']);
      // Repetição em sequência (o próximo ciclo): continua um.
      expect(await c.svc.abrirChamadoCancelamento(ig.tenantId, ig.unidadeId, ext)).toBe('ja_aberto');
      expect(await chamadosDoPedido(ig.tenantId)).toBe(1);
    });

    it('INT-R1-85: a gravação do caso que falha não vira volta saudável — a "última consulta" não anda e o ciclo seguinte abre o caso', async () => {
      const ig = await loja(false);
      const ext = `f6-${randomUUID().slice(0, 8)}`;
      const docs = [{ id: ext, check: 1 }];
      const c = anota(delivery(), docs);
      await c.svc.sincronizar(ig.tenantId);
      const ultimaAntes = (await q(`select config ->> 'lastPollAt' as l from integracao where id = $1`, [ig.id]))[0].l;
      expect(ultimaAntes).toBeTruthy();
      docs[0].check = 6; // o cliente pediu o cancelamento
      await new Promise((r) => setTimeout(r, 5));
      const desfazer = falharUmaAbertura();
      let erro: any = null;
      try {
        await c.svc.sincronizar(ig.tenantId);
      } catch (e) {
        erro = e;
      } finally {
        desfazer();
      }
      expect(erro?.name).toBe('SolicitacaoSemCasoDoAnotaAi'); // antes: a volta terminava normalmente
      expect(await chamadosDoPedido(ig.tenantId)).toBe(0);
      expect((await q(`select config ->> 'lastPollAt' as l from integracao where id = $1`, [ig.id]))[0].l).toBe(ultimaAntes);
      // O "Puxar agora" diz que a solicitação não chegou ao Atendimento (503), não "nenhum pedido".
      const desfazer2 = falharUmaAbertura();
      try {
        await expect(c.svc.puxarAgora(ig.tenantId)).rejects.toThrow(/O pedido de cancelamento de 1 pedido\(s\) do Anota Aí não chegou ao Atendimento agora/);
      } finally {
        desfazer2();
      }
      // O ciclo seguinte, sem a falha: o caso abre (uma vez) e a "última consulta" volta a andar.
      await c.svc.sincronizar(ig.tenantId);
      expect(await chamadosDoPedido(ig.tenantId)).toBe(1);
      expect((await q(`select config ->> 'lastPollAt' as l from integracao where id = $1`, [ig.id]))[0].l).not.toBe(ultimaAntes);
    });
  });

  describe('lateral da p.16 — HTTP 200 com success=false do Anota Aí', () => {
    function comResposta(corpo: any, ok = true) {
      const svc: any = new AnotaAiService(db, delivery(), { emit: () => true } as any);
      const avisos: string[] = [];
      svc.logger = { ...log, warn: (m: string) => avisos.push(m) };
      const enviados: Array<{ path: string; method: string; body: string }> = [];
      svc.req = async (_ig: any, path: string, init: any = {}) => {
        enviados.push({ path, method: init.method, body: init.body });
        return { ok, status: ok ? 200 : 500, json: async () => (corpo === undefined ? Promise.reject(new Error('sem corpo')) : corpo), text: async () => '' };
      };
      return { svc, avisos, enviados };
    }
    const ig = { id: 'x', tenantId: 'x', unidadeId: null, token: 'tok', lojaId: 'l', config: {} };

    it('success=false explícito é recusa nas quatro ações, com o motivo no log', async () => {
      for (const [acao, rota] of [['aceitar', '/order/accept/p1'], ['pronto', '/order/ready/p1'], ['finalizar', '/order/finalize/p1'], ['cancelar', '/order/cancel/p1']] as const) {
        const c = comResposta({ success: false, message: 'Pedido em estado inválido' });
        expect(await (c.svc as any)[acao](ig, 'p1')).toBe(false); // antes: true
        expect(c.enviados).toEqual([expect.objectContaining({ path: rota, method: 'POST' })]);
        expect(c.avisos.join(' ')).toMatch(/success=false\): Pedido em estado inválido/);
      }
    });

    it('sem o campo, sem corpo ou success=true: o 2xx continua valendo (o caminho de antes); o erro HTTP continua falha', async () => {
      for (const corpo of [{ success: true }, {}, undefined, { info: {} }]) expect(await comResposta(corpo).svc.aceitar(ig, 'p1')).toBe(true);
      expect(await comResposta({ success: true }, false).svc.aceitar(ig, 'p1')).toBe(false);
    });
  });
});
