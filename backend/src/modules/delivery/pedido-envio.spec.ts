import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { DeliveryService } from './delivery.service';
import { fetchExterno } from '../../common/fetch-externo';
import * as ssrf from '../../common/ssrf-guard';
import { DesfechoNoCanal, enviosDoPedido, expurgarEnvios, falhasDeEnvio, gravarEnvio, NaoEnviado, resumirEnvio } from './pedido-envio';
import { AnotaAiService } from '../integracoes/anotaai/anotaai.service';
import { desfechoDoAnotaAi, mensagemDoAnotaAi } from '../integracoes/anotaai/anotaai-desfecho';
import type { ChamadaExterna, Observacao } from '../../common/chamadas-externas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// REGISTRO DOS ENVIOS DO PEDIDO (mig 305) — decisão do dono (02/10/2026): registrar e mostrar o que
// o Regem manda ao canal e ao cliente, SEM mudar o envio.
//
// Três blocos: (1) como o resultado observado vira registro — sem banco; (2) a tabela, contra o
// Postgres real; (3) os envios do `DeliveryService` com canais de mentira e a rede simulada — a
// chamada que sai é a mesma de sempre, e o que ficou gravado conta a verdade.

const chamada = (c: Partial<ChamadaExterna>): ChamadaExterna => ({ metodo: 'POST', destino: 'canal.exemplo/x', status: 200, ok: true, ms: 10, ...c });
const obs = (o: Partial<Observacao<unknown>>): Observacao<unknown> => ({ lancou: false, chamadas: [], ...o });

describe('resultado observado → registro', () => {
  const edge = process.env.EDGE_MODE;
  afterEach(() => {
    if (edge === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edge;
  });

  it('quem devolve verdadeiro/falso manda no resultado — mesmo com HTTP 200 (a 99 responde o erro no corpo)', () => {
    expect(resumirEnvio(obs({ valor: true, chamadas: [chamada({})] }))).toMatchObject({ resultado: 'enviado', motivo: null, httpStatus: 200 });
    expect(resumirEnvio(obs({ valor: false, chamadas: [chamada({ trecho: '{"errno":10012,"errmsg":"order finished"}' })] }))).toEqual({
      resultado: 'falhou',
      motivo: 'o canal recusou — {"errno":10012,"errmsg":"order finished"}',
      httpStatus: 200,
      duracaoMs: 10,
    });
  });

  it('quem não devolve nada é julgado pela ÚLTIMA chamada', () => {
    expect(resumirEnvio(obs({ chamadas: [chamada({ status: 401, ok: false }), chamada({ ms: 5 })] }))).toMatchObject({ resultado: 'enviado', duracaoMs: 15 });
    expect(resumirEnvio(obs({ chamadas: [chamada({}), chamada({ status: 400, ok: false, trecho: 'Field cancellationCode is required' })] }))).toMatchObject({
      resultado: 'falhou',
      motivo: 'HTTP 400 — Field cancellationCode is required',
      httpStatus: 400,
    });
  });

  it('sem resposta: diz se foi tempo esgotado ou rede', () => {
    expect(resumirEnvio(obs({ lancou: true, erro: new Error('x'), chamadas: [chamada({ status: null, ok: false, erro: 'timeout' })] }))).toMatchObject({ resultado: 'falhou', motivo: 'o canal não respondeu a tempo', httpStatus: null });
    expect(resumirEnvio(obs({ lancou: true, erro: new Error('x'), chamadas: [chamada({ status: null, ok: false, erro: 'rede' })] }))).toMatchObject({ motivo: 'falha de rede ao falar com o canal' });
    expect(resumirEnvio(obs({ lancou: true, erro: new Error('sem token do Cardápio Web') }))).toMatchObject({ resultado: 'falhou', motivo: 'sem token do Cardápio Web' });
  });

  it('nada saiu desta máquina: "não enviado", e o motivo diz se é a loja ou a nuvem', () => {
    delete process.env.EDGE_MODE;
    expect(resumirEnvio(obs({ valor: false }))).toMatchObject({ resultado: 'nao_enviado', motivo: 'integração do canal inativa ou sem credencial' });
    process.env.EDGE_MODE = 'true';
    expect(resumirEnvio(obs({}))).toMatchObject({ resultado: 'nao_enviado', motivo: expect.stringContaining('este servidor (loja) não tem a credencial do canal') });
  });

  it('quem decide não enviar explica — e pode dizer que nem vale registro', () => {
    expect(resumirEnvio(obs({ valor: new NaoEnviado('adiado: pedido agendado') }))).toMatchObject({ resultado: 'nao_enviado', motivo: 'adiado: pedido agendado' });
    expect(resumirEnvio(obs({ valor: new NaoEnviado('entrega feita pela 99', false) }))).toBeNull();
  });

  it('o canal respondeu e quem enviou leu a resposta (22/12/2026): o desfecho e o motivo são os dele, o HTTP é o da resposta', () => {
    const fin = chamada({ status: 400, ok: false, trecho: '{"success":false,"message":"O pedido 1 já está finalizado."}' });
    expect(resumirEnvio(obs({ valor: new DesfechoNoCanal('enviado', 'o pedido já estava finalizado no Anota Aí'), chamadas: [fin] }))).toEqual({
      resultado: 'enviado',
      motivo: 'o pedido já estava finalizado no Anota Aí',
      httpStatus: 400,
      duracaoMs: 10,
    });
    expect(resumirEnvio(obs({ valor: new DesfechoNoCanal('nao_enviado', 'x'), chamadas: [chamada({ status: 410, ok: false })] }))).toMatchObject({
      resultado: 'nao_enviado',
      httpStatus: 410,
    });
  });
});

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('pedido-envio.spec: sem TEST_PG_URL — blocos de banco PULADOS');

jest.setTimeout(60_000);

descrever('registro dos envios do pedido (Postgres real)', () => {
  let pool: Pool;
  let db: any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const empresas: string[] = [];
  const edge = process.env.EDGE_MODE;
  const fetchOriginal = global.fetch;

  beforeAll(() => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
    delete process.env.EDGE_MODE;
  });
  afterAll(async () => {
    if (edge !== undefined) process.env.EDGE_MODE = edge;
    global.fetch = fetchOriginal;
    for (const t of empresas) {
      await q('delete from pedido_externo where tenant_id = $1', [t]).catch(() => {}); // leva os registros junto
      await q('delete from unidade where tenant_id = $1', [t]).catch(() => {});
      await q('delete from empresa where id = $1', [t]).catch(() => {});
    }
    await pool.end();
  });
  // O aviso ao robô de WhatsApp sai pelo envio preso ao IP conferido (`fetchNoIpConferido`, A-05), que não passa pelo
  // `fetch` global. Aqui ele repassa ao `fetch` SIMULADO de cada teste: o que se prova é o que o Regem REGISTRA diante
  // da resposta do robô (a conexão no IP conferido tem o teste dela, `common/ssrf-ip-conferido.spec.ts`).
  beforeEach(() => {
    jest.spyOn(ssrf, 'fetchNoIpConferido').mockImplementation((url: any, init: any) => (global.fetch as any)(url, init));
  });
  afterEach(() => {
    jest.restoreAllMocks();
    global.fetch = fetchOriginal;
    delete process.env.EDGE_MODE;
  });

  const empresa = async () => {
    const t = (await q(`insert into empresa (nome) values ('teste envios do pedido') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja') returning id`, [t]))[0].id as string;
    return { t, u };
  };
  const pedido = async (t: string, u: string | null, canal: string, extra: Record<string, any> = {}) => {
    const r = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, status, tipo, total, itens, agendamento, raw)
       values ($1,$2,$3,$4,$5,$6,10,'[]'::jsonb,$7,$8::jsonb) returning *`,
      [t, u, canal, extra.externalId ?? String(Math.floor(Math.random() * 1e12)), extra.status ?? 'confirmado', extra.tipo ?? 'entrega', extra.agendamento ?? null, JSON.stringify(extra.raw ?? {})],
    );
    const p = r[0];
    return { ...p, tenantId: p.tenant_id, unidadeId: p.unidade_id, externalId: p.external_id, motivoCancelamento: null };
  };
  const registros = (t: string, id: string) => enviosDoPedido(db, t, id);
  /** Espera os registros gravados em segundo plano (os avisos ao cliente usam `void`). */
  const ate = async (t: string, id: string, n: number) => {
    for (let i = 0; i < 40; i++) {
      const r = await registros(t, id);
      if (r.length >= n) return r;
      await new Promise((ok) => setTimeout(ok, 50));
    }
    return registros(t, id);
  };

  describe('a tabela', () => {
    it('grava com a loja do pedido e diz qual servidor tentou', async () => {
      const { t, u } = await empresa();
      const p = await pedido(t, u, 'ifood');
      await gravarEnvio(db, { tenantId: t, pedidoId: p.id, destino: 'ifood', acao: 'confirm', resultado: 'enviado', httpStatus: 202, duracaoMs: 120 });
      process.env.EDGE_MODE = 'true';
      await gravarEnvio(db, { tenantId: t, pedidoId: p.id, destino: 'ifood', acao: 'ready', resultado: 'nao_enviado', motivo: 'x'.repeat(900) });
      const r = await q(`select * from pedido_envio where pedido_id = $1 order by criado_em, acao`, [p.id]);
      expect(r).toHaveLength(2);
      expect(r[0]).toMatchObject({ tenant_id: t, unidade_id: u, destino: 'ifood', acao: 'confirm', resultado: 'enviado', http_status: 202, duracao_ms: 120, servidor: 'nuvem', motivo: null });
      expect(r[1]).toMatchObject({ acao: 'ready', resultado: 'nao_enviado', servidor: 'loja' });
      expect(r[1].motivo).toHaveLength(400); // aparado
    });

    it('nunca lança: pedido de outra empresa (ou inexistente) simplesmente não grava', async () => {
      const a = await empresa();
      const b = await empresa();
      const p = await pedido(a.t, a.u, 'ifood');
      await expect(gravarEnvio(db, { tenantId: b.t, pedidoId: p.id, destino: 'ifood', acao: 'confirm', resultado: 'enviado' })).resolves.toBeUndefined();
      await expect(gravarEnvio(db, { tenantId: a.t, pedidoId: randomUUID(), destino: 'ifood', acao: 'confirm', resultado: 'enviado' })).resolves.toBeUndefined();
      await expect(gravarEnvio(db, { tenantId: a.t, pedidoId: 'isto-nao-e-uuid', destino: 'ifood', acao: 'confirm', resultado: 'enviado' })).resolves.toBeUndefined();
      await expect(gravarEnvio(db, { tenantId: a.t, pedidoId: p.id, destino: 'ifood', acao: 'confirm', resultado: 'resultado-invalido' as any })).resolves.toBeUndefined();
      expect(await q(`select 1 from pedido_envio where pedido_id = $1`, [p.id])).toHaveLength(0);
    });

    it('linha do tempo em ordem; falhas das últimas 24 h, só da loja (ou sem loja) e só da empresa', async () => {
      const { t, u } = await empresa();
      const outraLoja = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja 2') returning id`, [t]))[0].id as string;
      const p = await pedido(t, u, 'anotaai');
      const daOutra = await pedido(t, outraLoja, 'anotaai');
      const semLoja = await pedido(t, null, 'ifood');
      await gravarEnvio(db, { tenantId: t, pedidoId: p.id, destino: 'anotaai', acao: 'ready', resultado: 'enviado' });
      await gravarEnvio(db, { tenantId: t, pedidoId: p.id, destino: 'anotaai', acao: 'finalizar', resultado: 'falhou', motivo: 'HTTP 500', httpStatus: 500 });
      await gravarEnvio(db, { tenantId: t, pedidoId: p.id, destino: 'cliente_whatsapp', acao: 'entregue', resultado: 'nao_enviado', motivo: 'sem robô' });
      await gravarEnvio(db, { tenantId: t, pedidoId: daOutra.id, destino: 'anotaai', acao: 'ready', resultado: 'falhou', motivo: 'HTTP 400' });
      await gravarEnvio(db, { tenantId: t, pedidoId: semLoja.id, destino: 'ifood', acao: 'confirm', resultado: 'falhou', motivo: 'HTTP 401' });
      await q(`update pedido_envio set criado_em = now() - interval '30 hours' where pedido_id = $1 and acao = 'confirm'`, [semLoja.id]);
      await gravarEnvio(db, { tenantId: t, pedidoId: semLoja.id, destino: 'ifood', acao: 'dispatch', resultado: 'falhou', motivo: 'HTTP 403' });

      expect((await registros(t, p.id)).map((r) => `${r.destino}/${r.acao}/${r.resultado}`)).toEqual(['anotaai/ready/enviado', 'anotaai/finalizar/falhou', 'cliente_whatsapp/entregue/nao_enviado']);

      const f = await falhasDeEnvio(db, t, u);
      expect(f).toMatchObject({ horas: 24, total: 2, pedidos: 2 });
      expect(f.itens.map((i: any) => `${i.canal}/${i.acao}`).sort()).toEqual(['anotaai/finalizar', 'ifood/dispatch']); // a de 30 h e a da outra loja ficam de fora
      expect(f.itens[0]).toHaveProperty('pedidoId');
      expect((await falhasDeEnvio(db, t, null)).total).toBe(3); // sem loja no contexto: todas as da empresa
      const outra = await empresa();
      expect(await falhasDeEnvio(db, outra.t, outra.u)).toMatchObject({ total: 0, itens: [] });
    });

    it('expurgo apaga em lote o que passou do prazo; apagar o pedido leva os registros junto', async () => {
      const { t, u } = await empresa();
      const p = await pedido(t, u, 'ifood');
      await gravarEnvio(db, { tenantId: t, pedidoId: p.id, destino: 'ifood', acao: 'confirm', resultado: 'enviado' });
      await gravarEnvio(db, { tenantId: t, pedidoId: p.id, destino: 'ifood', acao: 'ready', resultado: 'enviado' });
      await q(`update pedido_envio set criado_em = now() - interval '100 days' where pedido_id = $1 and acao = 'confirm'`, [p.id]);
      expect(await expurgarEnvios(db, 90)).toBeGreaterThanOrEqual(1);
      expect((await registros(t, p.id)).map((r) => r.acao)).toEqual(['ready']);
      await q(`delete from pedido_externo where id = $1`, [p.id]);
      expect(await q(`select 1 from pedido_envio where pedido_id = $1`, [p.id])).toHaveLength(0);
    });
  });

  describe('os envios ao canal: a chamada é a mesma, e o registro conta o que aconteceu', () => {
    // A rede é simulada: cada canal de mentira chama o `fetchExterno` de verdade.
    const rede = (resposta: (url: string) => Response | Promise<Response>) => {
      const chamadas: string[] = [];
      global.fetch = jest.fn(async (url: any) => {
        chamadas.push(String(url));
        return resposta(String(url));
      }) as any;
      return chamadas;
    };
    const ok = (corpo = '{}') => new Response(corpo, { status: 200 });
    const post = async (url: string) => (await fetchExterno(url, { method: 'POST', body: '{}' })).ok;
    const servico = (canais: { cw?: any; ifood?: any; food99?: any; anotaai?: any }) =>
      new (DeliveryService as any)(db, {}, {}, {}, {}, { emit: () => undefined }, { flashPedidos: () => undefined }, canais.cw, canais.ifood, canais.food99, canais.anotaai, undefined) as any;

    it('iFood: confirm aceito → "enviado"; pronto recusado → "falhou" com o código e o que o canal disse', async () => {
      const { t, u } = await empresa();
      const p = await pedido(t, u, 'ifood');
      const feitas: string[] = [];
      const ifood = {
        integracaoDoTenant: async () => ({ id: 'ig' }),
        confirmar: async (_ig: any, id: string) => {
          feitas.push(`confirm:${id}`);
          await post(`https://ifood.exemplo/orders/${id}/confirm`);
        },
        prontoRetirada: async (_ig: any, id: string) => void (await post(`https://ifood.exemplo/orders/${id}/readyToPickup`)),
      };
      const urls = rede((url) => (url.endsWith('/confirm') ? new Response('', { status: 202 }) : new Response('{"message":"Order is not in a valid state"}', { status: 409 })));
      const svc = servico({ ifood });
      await svc.statusBackIfood(t, p, 'confirm');
      await svc.statusBackIfood(t, p, 'ready');
      expect(feitas).toEqual([`confirm:${p.externalId}`]); // o canal foi chamado como sempre
      expect(urls).toEqual([`https://ifood.exemplo/orders/${p.externalId}/confirm`, `https://ifood.exemplo/orders/${p.externalId}/readyToPickup`]);
      const r = await registros(t, p.id);
      expect(r.map((x) => `${x.destino}/${x.acao}/${x.resultado}`)).toEqual(['ifood/confirm/enviado', 'ifood/ready/falhou']);
      expect(r[0]).toMatchObject({ httpStatus: 202, motivo: null, servidor: 'nuvem' });
      expect(r[1]).toMatchObject({ httpStatus: 409, motivo: 'HTTP 409 — {"message":"Order is not in a valid state"}' });
    });

    it('iFood agendado: a saída é ADIADA (como sempre) e o registro diz por quê — sem chamar o canal', async () => {
      const { t, u } = await empresa();
      const p = await pedido(t, u, 'ifood', { agendamento: new Date(Date.now() + 3 * 3_600_000) });
      const ifood = { integracaoDoTenant: async () => ({ id: 'ig' }), despachar: jest.fn() };
      const urls = rede(() => ok());
      await servico({ ifood }).statusBackIfood(t, { ...p, agendamento: p.agendamento }, 'dispatch');
      expect(ifood.despachar).not.toHaveBeenCalled();
      expect(urls).toEqual([]);
      expect(await registros(t, p.id)).toMatchObject([{ acao: 'dispatch', resultado: 'nao_enviado', motivo: expect.stringContaining('agendado') }]);
    });

    it('99Food: HTTP 200 com erro no corpo é "falhou"; entrega feita pela 99 não gera registro', async () => {
      const { t, u } = await empresa();
      const p = await pedido(t, u, '99food', { raw: { delivery_type: 2 } });
      const da99 = await pedido(t, u, '99food', { raw: { delivery_type: 1 } });
      const food99 = {
        integracaoDoTenant: async () => ({ id: 'ig' }),
        pronto: async (_ig: any, id: string) => (await (await fetchExterno(`https://99.exemplo/v1/order/order/ready?auth_token=TOKEN_SECRETO_DA_LOJA&order_id=${id}`)).json()).errno === 0,
        entregue: jest.fn(async () => true),
      };
      rede(() => ok('{"errno":10012,"errmsg":"order status not allowed"}'));
      const svc = servico({ food99 });
      await svc.statusBackFood99(t, p, 'ready');
      await svc.statusBackFood99(t, da99, 'delivered');
      const r = await registros(t, p.id);
      expect(r).toMatchObject([{ destino: '99food', acao: 'ready', resultado: 'falhou', httpStatus: 200, motivo: 'o canal recusou — {"errno":10012,"errmsg":"order status not allowed"}' }]);
      expect(JSON.stringify(r)).not.toContain('TOKEN_SECRETO_DA_LOJA');
      expect(food99.entregue).not.toHaveBeenCalled(); // entrega da 99: quem conclui é ela
      expect(await registros(t, da99.id)).toEqual([]);
    });

    it('Anota AI e Cardápio Web: verdadeiro/falso do canal vira enviado/falhou', async () => {
      const { t, u } = await empresa();
      const a = await pedido(t, u, 'anotaai');
      const c = await pedido(t, u, 'cardapio_web', { tipo: 'retirada' });
      const anotaai = {
        integracaoDoTenant: async () => ({ id: 'ig' }),
        pronto: (_ig: any, id: string) => post(`https://anota.exemplo/order/ready/${id}`),
        finalizar: (_ig: any, id: string) => post(`https://anota.exemplo/order/finalize/${id}`),
        cancelar: (_ig: any, id: string) => post(`https://anota.exemplo/order/cancel/${id}`),
      };
      const cw = { statusBack: (_t: string, id: string, acao: string) => post(`https://cw.exemplo/orders/${id}/${acao}`) };
      rede((url) => (url.includes('/finalize') ? new Response('nope', { status: 500 }) : ok()));
      const svc = servico({ anotaai, cw });
      await svc.statusBackAnotaAi(t, a, 'ready');
      await svc.statusBackAnotaAi(t, a, 'finalizar');
      await svc.statusBackCw(t, c, 'ready');
      await svc.statusBackCw(t, c, 'finalize');
      expect((await registros(t, a.id)).map((x) => `${x.acao}/${x.resultado}`)).toEqual(['ready/enviado', 'finalizar/falhou']);
      const rc = await registros(t, c.id);
      expect(rc.map((x) => `${x.destino}/${x.acao}/${x.resultado}`)).toEqual(['cardapio_web/ready/enviado', 'cardapio_web/finalize/falhou']);
      expect(rc[1].motivo).toBe('HTTP 500 — nope');
    });

    // Pedido do dono (22/12/2026): o aviso vermelho do topo do Delivery acendia com respostas do Anota Aí que não são falha
    // do envio. O serviço DE VERDADE, com a rede simulada respondendo o que o Anota Aí respondeu na nuvem (30 dias).
    it('Anota Aí de verdade: "já está finalizado" é enviado; o 410 e o "já foi cancelado" não enviados; a recusa de verdade continua falha — e só ela acende o aviso', async () => {
      const { t, u } = await empresa();
      const fin = await pedido(t, u, 'anotaai');
      const gone = await pedido(t, u, 'anotaai');
      const canc = await pedido(t, u, 'anotaai');
      const inval = await pedido(t, u, 'anotaai');
      const anotaai: any = new AnotaAiService({} as any, {} as any, { emit: () => true } as any);
      anotaai.logger = { log: () => undefined, warn: () => undefined, error: () => undefined };
      anotaai.integracaoDoTenant = async () => ({ id: 'ig', tenantId: t, unidadeId: u, token: 'tok', lojaId: 'l', config: {} });
      const json = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
      const urls = rede((url) => {
        if (url.endsWith(`/${fin.externalId}`)) return json(400, { success: false, message: `O pedido ${fin.externalId} já está finalizado.` });
        if (url.endsWith(`/${gone.externalId}`)) return new Response(null, { status: 410 });
        if (url.endsWith(`/${canc.externalId}`)) return json(400, { sucess: false, message: 'Esse pedido já foi cancelado' });
        return json(400, { success: false, message: 'Pedido em estado inválido' });
      });
      const svc = servico({ anotaai });
      for (const p of [fin, gone, canc, inval]) await svc.statusBackAnotaAi(t, p, 'finalizar');
      expect(urls.map((x) => x.replace(/^.*\/order\//, '/order/'))).toEqual([fin, gone, canc, inval].map((p) => `/order/finalize/${p.externalId}`)); // o canal foi chamado como sempre

      expect(await registros(t, fin.id)).toMatchObject([{ destino: 'anotaai', acao: 'finalizar', resultado: 'enviado', httpStatus: 400, motivo: 'o pedido já estava finalizado no Anota Aí' }]);
      expect(await registros(t, gone.id)).toMatchObject([{ resultado: 'nao_enviado', httpStatus: 410, motivo: 'o Anota Aí não aceita mais mudança neste pedido (HTTP 410)' }]);
      expect(await registros(t, canc.id)).toMatchObject([{ resultado: 'nao_enviado', httpStatus: 400, motivo: expect.stringContaining('confira a venda no Regem') }]);
      expect(await registros(t, inval.id)).toMatchObject([{ resultado: 'falhou', httpStatus: 400, motivo: expect.stringContaining('Pedido em estado inválido') }]);

      const f = await falhasDeEnvio(db, t, u);
      expect(f).toMatchObject({ total: 1, pedidos: 1 });
      expect(f.itens.map((i: any) => i.pedidoId)).toEqual([inval.id]);
    });

    // As linhas gravadas como "falhou" ANTES da correção (na loja, até 24 h) saem do aviso pela MESMA regra (V74): cada resposta
    // medida, gravada como era gravada, aparece no aviso só se `desfechoDoAnotaAi` disser que continua falha.
    it('as falhas antigas do Anota Aí: a leitura do aviso usa a mesma regra do envio', async () => {
      const { t, u } = await empresa();
      const FINALIZADO = { success: false, message: 'O pedido 6761a0b2c3d4e5f6a7b8c9d0 já está finalizado.' };
      const CANCELADO = { sucess: false, message: 'Esse pedido já foi cancelado' };
      const DUPLICADA = { success: false, message: 'Requisição duplicada: o status deste pedido (ready) já está sendo atualizado ou foi atualizado há pouco. Aguarde alguns segundos.' };
      const casos: { destino?: string; acao: string; http: number | null; corpo?: unknown; motivo?: string }[] = [
        { acao: 'finalizar', http: 400, corpo: FINALIZADO },
        { acao: 'ready', http: 400, corpo: FINALIZADO },
        { acao: 'cancel', http: 400, corpo: FINALIZADO }, // continua
        { acao: 'finalizar', http: 410 },
        { acao: 'ready', http: 410 },
        { acao: 'cancel', http: 410 }, // continua
        { acao: 'finalizar', http: 400, corpo: CANCELADO },
        { acao: 'ready', http: 400, corpo: CANCELADO },
        { acao: 'cancel', http: 400, corpo: CANCELADO },
        { acao: 'ready', http: 400, corpo: DUPLICADA }, // continua
        { acao: 'finalizar', http: 500, motivo: 'HTTP 500 — nope' }, // continua
        { acao: 'finalizar', http: null, motivo: 'o canal não respondeu a tempo' }, // continua: sem HTTP, a conta não pode dar nulo
        { destino: 'ifood', acao: 'ready', http: 409, motivo: 'HTTP 409 — o pedido já foi cancelado' }, // outro canal: continua
      ];
      const esperados: string[] = [];
      for (const c of casos) {
        const destino = c.destino ?? 'anotaai';
        const p = await pedido(t, u, destino);
        const motivo = c.motivo ?? `HTTP ${c.http}${c.corpo ? ` — ${JSON.stringify(c.corpo)}` : ''}`;
        await gravarEnvio(db, { tenantId: t, pedidoId: p.id, destino, acao: c.acao, resultado: 'falhou', motivo, httpStatus: c.http });
        const continua = destino !== 'anotaai' || desfechoDoAnotaAi(c.acao, c.http, mensagemDoAnotaAi(c.corpo)) === null;
        if (continua) esperados.push(p.id);
      }
      expect(esperados).toHaveLength(6); // a conta à mão: os seis marcados "continua"
      const f = await falhasDeEnvio(db, t, u);
      expect(f).toMatchObject({ total: 6, pedidos: 6 });
      expect(f.itens.map((i: any) => i.pedidoId).sort()).toEqual([...esperados].sort());
    });

    it('sem credencial do canal: nada sai e fica registrado "não enviado" — na loja, o motivo é a loja', async () => {
      const { t, u } = await empresa();
      const p = await pedido(t, u, 'anotaai');
      const q99 = await pedido(t, u, '99food');
      const urls = rede(() => ok());
      const svc = servico({ anotaai: { integracaoDoTenant: async () => null } }); // 99 nem existe neste servidor
      await svc.statusBackAnotaAi(t, p, 'ready');
      // Na loja, sem credencial E sem ligação com a nuvem (o repasse à nuvem tem spec própria:
      // status-canal-pela-nuvem.spec.ts). O registro sai em segundo plano.
      const [nuvem, token] = [process.env.CLOUD_API, process.env.SYNC_TOKEN];
      delete process.env.CLOUD_API;
      delete process.env.SYNC_TOKEN;
      process.env.EDGE_MODE = 'true';
      try {
        await svc.statusBackFood99(t, q99, 'confirm');
        expect(await ate(t, q99.id, 1)).toMatchObject([{ resultado: 'nao_enviado', servidor: 'loja', motivo: expect.stringContaining('este servidor (loja) não tem a credencial') }]);
      } finally {
        if (nuvem !== undefined) process.env.CLOUD_API = nuvem;
        if (token !== undefined) process.env.SYNC_TOKEN = token;
      }
      expect(urls).toEqual([]);
      expect(await registros(t, p.id)).toMatchObject([{ resultado: 'nao_enviado', servidor: 'nuvem', motivo: 'integração do canal inativa ou sem credencial' }]);
    });

    it('o envio que LANÇA não derruba nada (é chamado em segundo plano) e fica como "falhou"', async () => {
      const { t, u } = await empresa();
      // Antes pelo Open Delivery do Delivery Direto (removido em 04/12/2026); a garantia é do `enviarAoCanal`, a mesma no iFood.
      const p = await pedido(t, u, 'ifood');
      const ifood = {
        integracaoDoTenant: async () => ({ id: 'ig' }),
        despachar: async () => {
          throw new Error('sem token');
        },
      };
      rede(() => ok());
      await expect(servico({ ifood }).statusBackIfood(t, p, 'dispatch')).resolves.toMatchObject({ resultado: 'falhou' }); // resolve, nunca rejeita
      expect(await registros(t, p.id)).toMatchObject([{ destino: 'ifood', acao: 'dispatch', resultado: 'falhou', motivo: 'sem token' }]);
    });

    it('pedido de outro canal não chama nem registra (cada envio só cuida do seu canal)', async () => {
      const { t, u } = await empresa();
      const p = await pedido(t, u, 'cardapio');
      const urls = rede(() => ok());
      const svc = servico({ ifood: { integracaoDoTenant: jest.fn() }, anotaai: { integracaoDoTenant: jest.fn() } });
      await svc.statusBackIfood(t, p, 'confirm');
      await svc.statusBackAnotaAi(t, p, 'ready');
      await svc.statusBackCw(t, p, 'ready');
      await svc.statusBackFood99(t, p, 'ready');
      expect(urls).toEqual([]);
      expect(await registros(t, p.id)).toEqual([]);
    });
  });

  describe('os avisos ao cliente', () => {
    const servico = () => new (DeliveryService as any)(db, {}, {}, {}, {}, { emit: () => undefined }, { flashPedidos: () => undefined }) as any;

    it('robô de WhatsApp (n8n): respondeu 200 → "enviado"; respondeu 500 → "falhou"; status sem aviso não registra', async () => {
      const { t, u } = await empresa();
      const p = await pedido(t, u, 'cardapio');
      const antes = process.env.OTP_WEBHOOK_URL;
      process.env.OTP_WEBHOOK_URL = 'https://8.8.8.8/webhook/regem';
      try {
        const svc = servico();
        global.fetch = jest.fn(async () => new Response('ok', { status: 200 })) as any;
        await svc.notificarN8n(t, { evento: 'status', eventoStatus: 'saiu_entrega', pedidoId: p.id, telefone: '21999990000' });
        let r = await ate(t, p.id, 1);
        expect(r).toMatchObject([{ destino: 'cliente_whatsapp', acao: 'saiu_entrega', resultado: 'enviado', httpStatus: 200 }]);
        expect(JSON.stringify(r)).not.toContain('21999990000');

        global.fetch = jest.fn(async () => new Response('erro', { status: 500 })) as any;
        await svc.notificarN8n(t, { evento: 'status', eventoStatus: 'entregue', pedidoId: p.id });
        r = await ate(t, p.id, 2);
        expect(r[1]).toMatchObject({ acao: 'entregue', resultado: 'falhou', httpStatus: 500, motivo: 'o robô de WhatsApp respondeu HTTP 500' });

        // 'pronto' de ENTREGA não avisa o cliente (eventoStatus null): o robô recebe, o registro não mente
        await svc.notificarN8n(t, { evento: 'status', eventoStatus: null, pedidoId: p.id });
        await new Promise((ok) => setTimeout(ok, 150));
        expect(await registros(t, p.id)).toHaveLength(2);
      } finally {
        if (antes === undefined) delete process.env.OTP_WEBHOOK_URL;
        else process.env.OTP_WEBHOOK_URL = antes;
      }
    });

    it('sem robô configurado: "não enviado", com o motivo', async () => {
      const { t, u } = await empresa();
      const p = await pedido(t, u, 'cardapio');
      const antes = process.env.OTP_WEBHOOK_URL;
      delete process.env.OTP_WEBHOOK_URL;
      try {
        await servico().notificarN8n(t, { evento: 'status', eventoStatus: 'confirmado', pedidoId: p.id });
        expect(await ate(t, p.id, 1)).toMatchObject([{ destino: 'cliente_whatsapp', acao: 'confirmado', resultado: 'nao_enviado', motivo: 'o robô de WhatsApp não está configurado para esta loja' }]);
      } finally {
        if (antes !== undefined) process.env.OTP_WEBHOOK_URL = antes;
      }
    });
  });

  // O CÓDIGO DE ENTREGA (Cardápio Regem, entrega própria): o cliente recebe no aceite e informa ao entregador. No
  // servidor da loja ele saía direto daqui — onde não há o endereço do robô (a `integracao` não desce) — e ficava
  // "não enviado" (V37). Agora a loja pede à nuvem, como os avisos de status.
  describe('o código de entrega', () => {
    const servico = () => new (DeliveryService as any)(db, {}, {}, {}, {}, { emit: () => undefined }, { flashPedidos: () => undefined }) as any;
    const ambiente = { CLOUD_API: process.env.CLOUD_API, SYNC_TOKEN: process.env.SYNC_TOKEN, OTP_WEBHOOK_URL: process.env.OTP_WEBHOOK_URL };
    afterEach(() => {
      for (const [k, v] of Object.entries(ambiente)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });
    /** O pedido como o aceite o tem (Drizzle, camelCase), com o telefone do cliente. */
    const doCardapio = async (t: string, u: string, extra: Record<string, any> = {}) => {
      const p = await pedido(t, u, extra.canal ?? 'cardapio', extra);
      await q(`update pedido_externo set cliente_telefone = $2, cliente_nome = 'Bia' where id = $1`, [p.id, extra.telefone === undefined ? '(21) 99999-0000' : extra.telefone]);
      const [row] = await db.select().from(schema.pedidoExterno).where(eq(schema.pedidoExterno.id, p.id));
      return row;
    };

    it('servidor da loja: pede à NUVEM (não ao robô daqui) e registra o que a nuvem fez — inclusive "a loja não tem robô"', async () => {
      const { t, u } = await empresa();
      const row = await doCardapio(t, u);
      expect(row.codigoEntrega).toMatch(/^\d{4}$/); // nasce com o pedido (mig 209/212)
      process.env.EDGE_MODE = 'true';
      process.env.CLOUD_API = 'https://nuvem.teste/api/v1';
      process.env.SYNC_TOKEN = 'token-da-loja';
      const chamadas: { url: string; corpo: any; token: string }[] = [];
      let resposta: any = { ok: true };
      global.fetch = jest.fn(async (url: any, init: any) => {
        chamadas.push({ url: String(url), corpo: JSON.parse(init.body), token: init.headers['x-sync-token'] });
        return new Response(JSON.stringify(resposta), { status: 200, headers: { 'content-type': 'application/json' } });
      }) as any;
      const svc = servico();
      svc.notificarN8n = jest.fn(async () => ({ saiu: true }));

      await svc.avisarCodigoDeEntrega(t, row);
      expect(svc.notificarN8n).not.toHaveBeenCalled();
      expect(chamadas).toEqual([
        { url: 'https://nuvem.teste/api/v1/delivery/aviso-da-loja', token: 'token-da-loja', corpo: expect.objectContaining({ pedidoId: row.id, evento: 'codigo_entrega' }) },
      ]);
      // O código NÃO viaja no pedido à nuvem: a nuvem usa o do pedido dela (é o que o app do entregador confere).
      // Os ids (UUID aleatório) ficam de fora da conferência: "d80733dc-…" contém "8073" por acaso e o teste ficava
      // vermelho sem motivo (CI do #905, 11/11/2026).
      const semIds = JSON.stringify(chamadas[0].corpo, (_k, v) => (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? '<id>' : v));
      expect(semIds).not.toContain(String(row.codigoEntrega));
      // Registrado com o nome do aviso — antes saía como "confirmado" (o status do pedido).
      expect(await ate(t, row.id, 1)).toMatchObject([{ destino: 'nuvem', acao: 'codigo_entrega', resultado: 'enviado', servidor: 'loja' }]);

      // A nuvem diz que a loja não tem robô de WhatsApp: fica "não enviado", com o motivo (o operador vê no pedido).
      resposta = { ok: true, resultado: 'nao_enviado', motivo: 'o robô de WhatsApp não está configurado para esta loja' };
      await svc.avisarCodigoDeEntrega(t, row);
      const r = await ate(t, row.id, 2);
      expect(r.find((x: any) => x.resultado === 'nao_enviado')).toMatchObject({
        destino: 'nuvem',
        acao: 'codigo_entrega',
        motivo: 'o robô de WhatsApp não está configurado para esta loja',
      });

      // A nuvem da API oficial põe o código DENTRO do aviso de pedido aceito (um aviso só no aceite, 05/12/2026): a loja não
      // registra nada dele — o registro é o do aviso de status.
      resposta = { ok: true, junto: 'aviso_de_status' };
      await svc.avisarCodigoDeEntrega(t, row);
      await new Promise((ok) => setTimeout(ok, 200)); // o registro é `void` — daria tempo de aparecer
      expect(await q(`select count(*)::int as n from pedido_envio where pedido_id = $1`, [row.id])).toEqual([{ n: 2 }]);
    });

    it('nuvem: atende o pedido da loja com o código DELA; sem robô diz por quê; o mesmo código não vai duas vezes', async () => {
      const { t, u } = await empresa();
      delete process.env.OTP_WEBHOOK_URL;
      const sem = await doCardapio(t, u);
      expect(await servico().avisoVindoDaLoja(t, { pedidoId: sem.id, evento: 'codigo_entrega', status: 'confirmado' })).toEqual({
        ok: true,
        resultado: 'nao_enviado',
        motivo: 'o robô de WhatsApp não está configurado para esta loja',
      });

      process.env.OTP_WEBHOOK_URL = 'https://8.8.8.8/webhook/regem';
      const corpos: any[] = [];
      global.fetch = jest.fn(async (_url: any, init: any) => {
        corpos.push(JSON.parse(init.body));
        return new Response('ok', { status: 200 });
      }) as any;
      const row = await doCardapio(t, u);
      const svc = servico();
      expect(await svc.avisoVindoDaLoja(t, { pedidoId: row.id, evento: 'codigo_entrega', status: 'confirmado' })).toEqual({ ok: true });
      // A loja reenvia (resposta perdida) já com outro status: o cliente não recebe o código de novo.
      expect(await svc.avisoVindoDaLoja(t, { pedidoId: row.id, evento: 'codigo_entrega', status: 'pronto' })).toEqual({ ok: true, repetido: true });
      expect(corpos).toEqual([
        expect.objectContaining({ evento: 'codigo_entrega', pedidoId: row.id, telefone: '21999990000', codigoEntrega: String(row.codigoEntrega) }),
      ]);
      expect((await ate(t, row.id, 1))[0]).toMatchObject({ destino: 'cliente_whatsapp', acao: 'codigo_entrega', resultado: 'enviado' });
    });

    it('só o Cardápio Regem, na entrega, com código e telefone — nos dois lados', async () => {
      const { t, u } = await empresa();
      const casos = [
        await doCardapio(t, u, { canal: 'ifood' }), // marketplace tem o próprio código
        await doCardapio(t, u, { tipo: 'retirada' }), // o cliente busca: não há entregador
        await doCardapio(t, u, { telefone: null }), // sem telefone, não há para quem mandar
      ];
      process.env.CLOUD_API = 'https://nuvem.teste/api/v1';
      process.env.SYNC_TOKEN = 'token-da-loja';
      process.env.OTP_WEBHOOK_URL = 'https://8.8.8.8/webhook/regem';
      global.fetch = jest.fn(async () => new Response('{}', { status: 200 })) as any;
      for (const modo of ['true', 'false']) {
        process.env.EDGE_MODE = modo;
        for (const row of casos) await servico().avisarCodigoDeEntrega(t, row);
      }
      expect(global.fetch).not.toHaveBeenCalled();
      // E a nuvem também recusa o de canal que não é dela.
      expect(await servico().avisoVindoDaLoja(t, { pedidoId: casos[0].id, evento: 'codigo_entrega' })).toEqual({ ok: true, ignorado: 'canal' });
    });
  });
});
