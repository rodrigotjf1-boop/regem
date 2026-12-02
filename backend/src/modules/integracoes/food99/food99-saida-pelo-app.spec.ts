import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../../db/schema';
import { FiscalService } from '../../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../../producao-pedido/producao-pedido.service';
import { VendasService } from '../../vendas/vendas.service';
import { DeliveryService } from '../../delivery/delivery.service';
import { Food99Service } from './food99.service';
import { Food99Poller } from './food99.poller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ENTREGA DA LOJA DESPACHADA PELO APP DA 99 (09/11/2026, pedido 436004): a 99 não tem webhook disso, o pedido
// ficava "em produção" no Regem e o aviso "saiu" do chat não nascia. Contra o Postgres de verdade (V6), com o
// DeliveryService de verdade e a API da 99 falsa (`order/detail`):
//  • o verificador pergunta só pelos pedidos de ENTREGA DA LOJA abertos (confirmado/pronto, até 4 h); 400/500 =
//    saiu → "em rota" pelo mesmo reflexo do canal, com a logística anotada (o Regem não manda o telefone da loja por
//    cima do entregador que a equipe pôs no app); 200 = fica; falha da API = fica;
//  • cada pedido no máximo 1×/min; o que a 99 ainda não despachou não toma a vez dos outros (V84);
//  • o reflexo grava condicional: se o painel concluiu entre a leitura e a gravação, nada regride (V43).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('food99-saida-pelo-app.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

descrever('99 — a saída da entrega da loja pelo app da 99 (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const fiscal = new FiscalService(db, auditoria);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, fiscal, {} as any);
  const beneficio = new Proxy({}, { get: () => async () => undefined }) as any;
  const delivery = new DeliveryService(db, vendas, producao, beneficio, beneficio, eventos, { flashPedidos: () => undefined } as any);
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const empresas: string[] = [];

  // a API da 99 falsa: o estado de cada pedido no `order/detail` e quem foi perguntado
  let estadoNa99: Record<string, number | null> = {};
  let perguntas: string[] = [];
  let enviados: string[] = [];

  /**
   * O Food99Service com a 99 de mentira. A integração é uma linha DE VERDADE (a vez da conferência mora no `config` dela —
   * INT-R4-14); `igId` reaproveita a mesma integração e `banco` dá a cada "instância da nuvem" a sua conexão.
   */
  async function svc99(tenant: string, o: { igId?: string; banco?: any } = {}): Promise<{ s: any; ig: any }> {
    const ig = { id: o.igId ?? (await integracao99(tenant)), tenantId: tenant, unidadeId: null, appId: 'a', appSecret: 's', appShopId: 'shop', token: null, config: {} };
    const s: any = Object.create(Food99Service.prototype);
    s.db = o.banco ?? db;
    s.logger = { log() {}, warn() {}, error() {} };
    s.delivery = delivery;
    s.ultimaPosicao = new Map();
    s.authToken = async () => 'tk';
    s.integracaoDoTenant = async () => ig;
    s.pedido = async (_ig: any, ext: string) => {
      perguntas.push(ext);
      const st = estadoNa99[ext];
      return st === undefined || st === null ? null : { status: st, expected_arrived_eta: 0 };
    };
    s.postJson = async (caminho: string, _tk: string, campos: string[]) => {
      enviados.push(`${caminho} ${campos.join(',')}`);
      return { errno: 0, errmsg: 'ok' };
    };
    return { s, ig };
  }

  async function loja(): Promise<string> {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`Teste saída 99 ${randomUUID().slice(0, 6)}`]))[0].id;
    empresas.push(t);
    await q(`insert into cardapio_config (tenant_id, token, contato_loja) values ($1,$2,'(21) 3333-4444')`, [t, randomUUID()]);
    return t;
  }

  let seq = 5764608647577600000n;
  async function pedido(t: string, o: { status: string; tipo?: string; raw?: any; horasAtras?: number }): Promise<{ id: string; ext: string }> {
    const ext = String(++seq);
    const id = (
      await q(
        `insert into pedido_externo (tenant_id, canal, external_id, status, tipo, cliente_nome, itens, total, raw, criado_em)
         values ($1,'99food',$2,$3,$4,'Cliente','[]'::jsonb,10,$5::jsonb, now() - ($6 || ' hours')::interval) returning id`,
        [t, ext, o.status, o.tipo ?? 'entrega', JSON.stringify(o.raw ?? { delivery_type: 2, fulfillment_mode: 0 }), String(o.horasAtras ?? 0.1)],
      )
    )[0].id;
    return { id, ext };
  }
  /** A integração da 99 desta empresa no banco (a reserva por pedido da conferência mora no `config` dela — INT-R4-14). */
  const integracao99 = async (t: string): Promise<string> =>
    (await q(`insert into integracao (tenant_id, canal, ativo, config) values ($1, '99food', true, '{}'::jsonb) returning id`, [t]))[0].id;
  const situacao = async (id: string) => (await q(`select status, despachado_em from pedido_externo where id = $1`, [id]))[0];
  const logistica = async (id: string) => (await q(`select * from pedido_logistica where pedido_id = $1`, [id]))[0];

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // o verificador roda só na nuvem
    // `reconciliarDespachos` lê a preferência do entregador (mig 208, @cloud-only); o banco do CI é de loja. Em
    // paralelo, quem perde a corrida do `create table if not exists` recebe 23505/42P07 — é "já existe" (ERR-128).
    await pool
      .query(
        `create table if not exists entregador_preferencia (
           colaborador_id uuid primary key, tenant_id uuid not null,
           compartilha_contato boolean not null default false, atualizado_em timestamptz not null default now())`,
      )
      .catch((e: any) => {
        if (!['23505', '42P07'].includes(e?.code)) throw e;
      });
  });

  afterAll(async () => {
    if (empresas.length) {
      for (const t of ['pedido_logistica', 'producao_pedido', 'pedido_externo', 'comanda', 'cardapio_config', 'integracao'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  it('só a entrega da loja aberta é perguntada; 400/500 vira "em rota" com a logística anotada; 200 e a falha ficam', async () => {
    const t = await loja();
    const saiu = await pedido(t, { status: 'confirmado' });
    const chegou = await pedido(t, { status: 'pronto' });
    const naLoja = await pedido(t, { status: 'pronto' });
    const falhou = await pedido(t, { status: 'confirmado' });
    const da99 = await pedido(t, { status: 'pronto', raw: { delivery_type: 1, fulfillment_mode: 0 } });
    const retirada = await pedido(t, { status: 'pronto', tipo: 'retirada', raw: { delivery_type: 0, fulfillment_mode: 1 } });
    const antigo = await pedido(t, { status: 'confirmado', horasAtras: 5 });
    const jaEmRota = await pedido(t, { status: 'despachado' });
    const semTipo = await pedido(t, { status: 'confirmado', raw: {} });
    // retirada no Regem com a 99 dizendo "entrega da loja": vale o tipo do Regem (não há "em rota" na retirada)
    const retiradaAqui = await pedido(t, { status: 'pronto', tipo: 'retirada' });
    // e o contrário: entrega no Regem, mas a 99 diz retirada (fulfillment_mode 1) — não há saída para entrega a ver
    const retiradaNa99 = await pedido(t, { status: 'pronto', raw: { delivery_type: 2, fulfillment_mode: 1 } });
    estadoNa99 = { [saiu.ext]: 400, [chegou.ext]: 500, [naLoja.ext]: 200, [falhou.ext]: null };
    for (const p of [da99, retirada, antigo, jaEmRota, semTipo, retiradaAqui, retiradaNa99]) estadoNa99[p.ext] = 400;
    perguntas = [];
    const { s, ig } = await svc99(t);
    const agora = Date.now();

    expect((await s.verificarSaidaPeloAppDa99(ig, agora)).saidas).toBe(2);
    expect(perguntas.sort()).toEqual([saiu.ext, chegou.ext, naLoja.ext, falhou.ext].sort());
    for (const p of [saiu, chegou]) {
      const st = await situacao(p.id);
      expect(st.status).toBe('despachado');
      expect(st.despachado_em).not.toBeNull();
      const l = await logistica(p.id);
      expect(l.modo).toBe('propria_canal');
      expect(l.despacho_enviado_em).not.toBeNull();
      expect(l.limite_coleta).not.toBeNull();
      expect(l.limite_entrega).not.toBeNull();
    }
    expect((await situacao(naLoja.id)).status).toBe('pronto');
    expect((await situacao(falhou.id)).status).toBe('confirmado');
    expect(await logistica(naLoja.id)).toBeUndefined();
    expect(await logistica(falhou.id)).toBeUndefined();
    for (const p of [da99, retirada, antigo, semTipo, retiradaAqui, retiradaNa99]) expect((await situacao(p.id)).status).not.toBe('despachado');

    // o Regem NÃO avisa a 99 de novo ("saiu para entrega" com o telefone da loja por cima do entregador do app)
    enviados = [];
    await s.reconciliarDespachos(ig);
    expect(enviados.filter((e) => e.includes(saiu.ext) || e.includes(chegou.ext))).toEqual([]);

    // no mesmo minuto ninguém é perguntado de novo; depois de 1 min, só os que seguem abertos
    perguntas = [];
    expect((await s.verificarSaidaPeloAppDa99(ig, agora + 30_000)).saidas).toBe(0);
    expect(perguntas).toEqual([]);
    estadoNa99[naLoja.ext] = 400;
    expect((await s.verificarSaidaPeloAppDa99(ig, agora + 61_000)).saidas).toBe(1);
    expect(perguntas.sort()).toEqual([naLoja.ext, falhou.ext].sort());
    expect((await situacao(naLoja.id)).status).toBe('despachado');
  });

  it('o que a 99 ainda não despachou não toma a vez: 20 na loja antes de um que saiu — ele anda na 2ª volta (V84)', async () => {
    const t = await loja();
    const naLoja: { id: string; ext: string }[] = [];
    for (let i = 0; i < 20; i++) naLoja.push(await pedido(t, { status: 'confirmado', horasAtras: 2 }));
    const saiu = await pedido(t, { status: 'confirmado', horasAtras: 1 });
    estadoNa99 = Object.fromEntries(naLoja.map((p) => [p.ext, 200]));
    estadoNa99[saiu.ext] = 400;
    const { s, ig } = await svc99(t);
    const agora = Date.now();
    perguntas = [];
    expect((await s.verificarSaidaPeloAppDa99(ig, agora)).saidas).toBe(0);
    expect(perguntas).toHaveLength(15);
    expect(perguntas).not.toContain(saiu.ext);
    perguntas = [];
    expect((await s.verificarSaidaPeloAppDa99(ig, agora + 61_000)).saidas).toBe(1);
    expect(perguntas[0]).not.toBe(naLoja[0].ext); // os nunca perguntados vão primeiro
    expect(perguntas).toContain(saiu.ext);
    expect((await situacao(saiu.id)).status).toBe('despachado');
  });

  it('INT-R2-09: 501 na loja e os 500 mais antigos seguem abertos — o 501º é perguntado (36 voltas de 30 s, até 15 por volta, 1×/min)', async () => {
    // O cenário do auditor (rodada 2 de Integrações): 501 pedidos de entrega da loja abertos, os 500 mais antigos a 99 nunca
    // despacha. Antes, a leitura pegava os 500 mais antigos (`limit 500`) e só eles entravam na fila da volta: em 36 voltas,
    // 540 perguntas e 500 pedidos distintos — o 501º nunca era perguntado e ficava "confirmado" com a saída feita na 99.
    // Controles de isolamento: um pedido de OUTRA filial e um de OUTRA empresa, também abertos, nunca são perguntados.
    const t = await loja();
    const outra = await loja();
    const [filialA, filialB] = (
      await q(`insert into unidade (tenant_id, nome) values ($1, 'Filial A'), ($1, 'Filial B') returning id`, [t])
    ).map((u: any) => u.id);
    const base = 5764608647577700000n;
    const linhas = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, status, tipo, cliente_nome, itens, total, raw, criado_em)
       select $1, case when g % 7 = 0 then null else $2::uuid end, '99food', ($3::numeric + g)::text, 'confirmado', 'entrega',
              'Cliente', '[]'::jsonb, 10, '{"delivery_type":2,"fulfillment_mode":0}'::jsonb,
              now() - interval '3 hours' + make_interval(secs => g)
         from generate_series(1, 501) g
       returning id, external_id`,
      [t, filialA, String(base)],
    );
    const pedidos = linhas.sort((a: any, b: any) => (BigInt(a.external_id) < BigInt(b.external_id) ? -1 : 1));
    expect(pedidos).toHaveLength(501);
    const ultimo = pedidos[500];
    const deOutraFilial = (
      await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, status, tipo, cliente_nome, itens, total, raw, criado_em)
         values ($1, $2, '99food', $3, 'confirmado', 'entrega', 'Cliente', '[]'::jsonb, 10, '{"delivery_type":2,"fulfillment_mode":0}'::jsonb,
                 now() - interval '4 minutes') returning id, external_id`,
        [t, filialB, String(base + 9001n)],
      )
    )[0];
    const deOutraEmpresa = await pedido(outra, { status: 'confirmado', horasAtras: 0.05 });
    estadoNa99 = Object.fromEntries(pedidos.slice(0, 500).map((p: any) => [p.external_id, 200]));
    estadoNa99[ultimo.external_id] = 400;
    estadoNa99[deOutraFilial.external_id] = 400;
    estadoNa99[deOutraEmpresa.ext] = 400;
    const { s, ig } = await svc99(t);
    const igDaFilial = { ...ig, unidadeId: filialA };
    const quando = new Map<string, number[]>();
    const inicio = Date.now();
    let total = 0;
    let andaram = 0;
    for (let volta = 0; volta < 36; volta++) {
      const agora = inicio + volta * 30_000;
      perguntas = [];
      andaram += (await s.verificarSaidaPeloAppDa99(igDaFilial, agora)).saidas;
      expect(perguntas.length).toBeLessThanOrEqual(15); // o teto por volta segue
      total += perguntas.length;
      for (const ext of perguntas) quando.set(ext, [...(quando.get(ext) ?? []), agora]);
    }
    // ninguém é perguntado duas vezes no mesmo minuto
    for (const vezes of quando.values()) for (let i = 1; i < vezes.length; i++) expect(vezes[i] - vezes[i - 1]).toBeGreaterThanOrEqual(60_000);
    expect(quando.has(ultimo.external_id)).toBe(true); // antes: false — 540 perguntas, 500 pedidos distintos
    expect(quando.size).toBe(501);
    expect(total).toBeLessThanOrEqual(36 * 15);
    expect(andaram).toBe(1);
    expect((await situacao(ultimo.id)).status).toBe('despachado');
    // isolamento: a outra filial e a outra empresa nunca entram
    expect(quando.has(deOutraFilial.external_id)).toBe(false);
    expect(quando.has(deOutraEmpresa.ext)).toBe(false);
    expect((await situacao(deOutraFilial.id)).status).toBe('confirmado');
    expect((await situacao(deOutraEmpresa.id)).status).toBe('confirmado');
  });

  // INT-R4-14 (rodada 4, V151): duas rotinas da mesma integração começam a conferência no MESMO instante. A memória de quem
  // foi perguntado era do processo: as duas escolhiam os mesmos 15 — a bancada do auditor contou 30 consultas para 15
  // pedidos. Agora a vez é reservada no banco (a linha da integração travada durante a seleção, a marca no `config`).
  /** Duas "instâncias da nuvem" da mesma integração, cada uma com a sua conexão e a sua lista de perguntas. */
  async function duasInstancias(t: string, poolB: Pool) {
    const a = await svc99(t);
    const b = await svc99(t, { igId: a.ig.id, banco: drizzle(poolB, { schema }) });
    const perguntasDe = (s: any) => {
      const lista: string[] = [];
      const pedidoDe = s.pedido;
      s.pedido = async (ig: any, ext: string) => {
        lista.push(ext);
        return pedidoDe(ig, ext);
      };
      return lista;
    };
    return { a, b, pa: perguntasDe(a.s), pb: perguntasDe(b.s) };
  }

  it('INT-R4-14: 15 pedidos e duas instâncias no mesmo instante — 15 consultas, cada pedido uma vez (antes: 30)', async () => {
    const t = await loja();
    const quinze: { id: string; ext: string }[] = [];
    for (let i = 0; i < 15; i++) quinze.push(await pedido(t, { status: 'confirmado', horasAtras: 1 }));
    estadoNa99 = Object.fromEntries(quinze.map((p) => [p.ext, 200]));
    const poolB = new Pool({ connectionString: URL_PG, max: 2 });
    try {
      const { a, b, pa, pb } = await duasInstancias(t, poolB);
      const agora = Date.now();
      const [ra, rb] = await Promise.all([a.s.verificarSaidaPeloAppDa99(a.ig, agora), b.s.verificarSaidaPeloAppDa99(b.ig, agora + 200)]);
      expect(pa.length + pb.length).toBe(15); // antes: 30
      expect(new Set([...pa, ...pb]).size).toBe(15);
      expect(ra.perguntados + rb.perguntados).toBe(15);
      // A vez vale 1 min: 30 s depois nenhuma das duas pergunta; 61 s depois, de novo os 15 (uma vez cada).
      pa.length = 0;
      pb.length = 0;
      await Promise.all([a.s.verificarSaidaPeloAppDa99(a.ig, agora + 30_000), b.s.verificarSaidaPeloAppDa99(b.ig, agora + 30_000)]);
      expect(pa.length + pb.length).toBe(0);
      await Promise.all([a.s.verificarSaidaPeloAppDa99(a.ig, agora + 61_000), b.s.verificarSaidaPeloAppDa99(b.ig, agora + 61_000)]);
      expect(pa.length + pb.length).toBe(15);
      expect(new Set([...pa, ...pb]).size).toBe(15);
      // A marca fica na integração, só na chave dela (V82).
      const [cfg] = await q(`select config from integracao where id = $1`, [a.ig.id]);
      expect(Object.keys(cfg.config)).toEqual(['saidaPerguntadoEm']);
      expect(Object.keys(cfg.config.saidaPerguntadoEm).sort()).toEqual(quinze.map((p) => p.id).sort());
    } finally {
      await poolB.end();
    }
  });

  it('INT-R4-14: 501 abertos e duas instâncias a cada volta — juntas respeitam 1×/min, nunca repetem um pedido na mesma volta e chegam ao 501º', async () => {
    const t = await loja();
    const base = 5764608647577900000n;
    const linhas = await q(
      `insert into pedido_externo (tenant_id, canal, external_id, status, tipo, cliente_nome, itens, total, raw, criado_em)
       select $1, '99food', ($2::numeric + g)::text, 'confirmado', 'entrega', 'Cliente', '[]'::jsonb, 10,
              '{"delivery_type":2,"fulfillment_mode":0}'::jsonb, now() - interval '3 hours' + make_interval(secs => g)
         from generate_series(1, 501) g
       returning id, external_id`,
      [t, String(base)],
    );
    const pedidos = linhas.sort((x: any, y: any) => (BigInt(x.external_id) < BigInt(y.external_id) ? -1 : 1));
    const ultimo = pedidos[500];
    estadoNa99 = Object.fromEntries(pedidos.slice(0, 500).map((p: any) => [p.external_id, 200]));
    estadoNa99[ultimo.external_id] = 400;
    const poolB = new Pool({ connectionString: URL_PG, max: 2 });
    try {
      const { a, b, pa, pb } = await duasInstancias(t, poolB);
      const quando = new Map<string, number[]>();
      const inicio = Date.now();
      let andaram = 0;
      for (let volta = 0; volta < 36; volta++) {
        const agora = inicio + volta * 30_000;
        pa.length = 0;
        pb.length = 0;
        const [ra, rb] = await Promise.all([a.s.verificarSaidaPeloAppDa99(a.ig, agora), b.s.verificarSaidaPeloAppDa99(b.ig, agora)]);
        andaram += ra.saidas + rb.saidas;
        expect(pa.length).toBeLessThanOrEqual(15);
        expect(pb.length).toBeLessThanOrEqual(15);
        expect(new Set([...pa, ...pb]).size).toBe(pa.length + pb.length); // nenhuma repetida entre as duas na mesma volta
        for (const ext of [...pa, ...pb]) quando.set(ext, [...(quando.get(ext) ?? []), agora]);
      }
      for (const vezes of quando.values()) for (let i = 1; i < vezes.length; i++) expect(vezes[i] - vezes[i - 1]).toBeGreaterThanOrEqual(60_000);
      expect(quando.has(ultimo.external_id)).toBe(true);
      expect(quando.size).toBe(501);
      expect(andaram).toBe(1);
      expect((await situacao(ultimo.id)).status).toBe('despachado');
    } finally {
      await poolB.end();
    }
  });

  it('INT-R4-10: 30 pedidos com o detalhe em tempo esgotado por 13 voltas — o erro sai aos 5 min (11ª volta) e a volta é registrada quando os 15 respondem; a outra loja segue saudável', async () => {
    // O cenário do auditor (rodada 4): na conferência da saída, 30 pedidos de uma loja sujeitos a tempo esgotado por 13
    // voltas — 195 chamadas sem resposta e ZERO alertas; voltaram 15 respostas válidas e a recuperação não foi registrada.
    // Antes, o detalhe que não vinha era "não saiu" e a volta contava como sucesso da loja.
    const tA = await loja();
    const tB = await loja();
    for (let i = 0; i < 30; i++) await pedido(tA, { status: 'confirmado', horasAtras: 1 });
    for (let i = 0; i < 3; i++) await pedido(tB, { status: 'confirmado', horasAtras: 1 });
    const { s, ig } = await svc99(tA);
    const igA = { ...ig, appShopId: 'shop-a' };
    const igB = { ...ig, id: await integracao99(tB), tenantId: tB, appShopId: 'shop-b' };
    let volta = 0;
    const chamadas = { a: 0, b: 0 };
    s.pedido = async (daLoja: any) => {
      if (daLoja.tenantId === tB) {
        chamadas.b++;
        return { status: 200, expected_arrived_eta: 0 };
      }
      chamadas.a++;
      return volta <= 13 ? null : { status: 200, expected_arrived_eta: 0 }; // o tempo esgotado do `pedido` é `null`
    };
    s.integracoesAtivas = async () => [igA, igB];
    s.reconciliarCancels = async () => 0;
    s.reconciliarDespachos = async () => 0;
    s.atualizarSituacaoSeVelha = async () => null;
    const linhas: Array<{ volta: number; nivel: string; texto: string }> = [];
    for (const nivel of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, nivel).mockImplementation((m: any) => void linhas.push({ volta, nivel, texto: String(m) }));
    const T0 = Date.now();
    const relogio = jest.spyOn(Date, 'now');
    try {
      const poller = new Food99Poller(s);
      for (volta = 1; volta <= 14; volta++) {
        relogio.mockReturnValue(T0 + (volta - 1) * 30_000);
        await poller.tick();
      }
    } finally {
      jest.restoreAllMocks();
    }
    expect(chamadas.a).toBe(13 * 15 + 15); // 195 sem resposta e as 15 da 14ª volta
    const daSaidaA = linhas.filter((l) => l.texto.startsWith('poller 99food loja shop-a (saída pelo app da 99)'));
    // Antes: nenhuma linha (nem erro, nem recuperação).
    expect(daSaidaA.filter((l) => l.nivel === 'error').map((l) => l.volta)).toEqual([11]);
    expect(daSaidaA.find((l) => l.nivel === 'error')?.texto).toMatch(/sem resposta há 5 min \(11 tentativas seguidas\).*nenhum dos 15 pedido/);
    expect(daSaidaA.filter((l) => /voltou a responder depois de 13 falha/.test(l.texto)).map((l) => l.volta)).toEqual([14]);
    // A outra loja (3 pedidos, a 99 respondendo) nunca entra em falha.
    expect(chamadas.b).toBeGreaterThan(0);
    expect(linhas.filter((l) => l.texto.includes('shop-b'))).toEqual([]);
  });

  it('o reflexo só anda para a frente: o painel concluiu entre a leitura e a gravação → nada regride (V43)', async () => {
    const t = await loja();
    const p = await pedido(t, { status: 'pronto' });
    // a gravação do reflexo encontra o pedido já concluído (alguém finalizou no painel no meio do caminho)
    const dbComCorrida = new Proxy(db, {
      get(alvo, k) {
        if (k !== 'update') return Reflect.get(alvo, k);
        return (...a: any[]) => {
          const construtor = alvo.update(...a);
          return new Proxy(construtor, {
            get(c, k2) {
              if (k2 !== 'set') return Reflect.get(c, k2);
              return (patch: any) => {
                const passo = c.set(patch);
                return new Proxy(passo, {
                  get(w, k3) {
                    if (k3 !== 'where') return Reflect.get(w, k3);
                    return (cond: any) => {
                      const r = w.where(cond);
                      return {
                        returning: async () => {
                          await pool.query(`update pedido_externo set status = 'concluido', concluido_em = now() where id = $1`, [p.id]);
                          return r.returning();
                        },
                      };
                    };
                  },
                });
              };
            },
          });
        };
      },
    });
    const comCorrida = new DeliveryService(dbComCorrida, vendas, producao, beneficio, beneficio, eventos, { flashPedidos: () => undefined } as any);
    expect(await comCorrida.refletirStatusExterno(t, '99food', p.ext, 'despachado')).toBe('ignorado');
    expect((await situacao(p.id)).status).toBe('concluido');
    // sem corrida, o mesmo reflexo anda (e não regride um concluído)
    const outro = await pedido(t, { status: 'pronto' });
    expect(await delivery.refletirStatusExterno(t, '99food', outro.ext, 'despachado')).toBe('aplicado');
    expect(await delivery.refletirStatusExterno(t, '99food', p.ext, 'despachado')).toBe('ignorado');
  });
});
