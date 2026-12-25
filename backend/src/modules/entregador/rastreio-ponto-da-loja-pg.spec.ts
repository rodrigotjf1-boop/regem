import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { pontoDaLoja } from '../../common/ponto-da-loja';
import { DeliveryService } from '../delivery/delivery.service';
import { EntregadorService } from './entregador.service';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LOJA NO MAPA DO RASTREIO DO CLIENTE (pedido do dono, 07/12/2026: "a visão de rastreamento do cliente não tem a marcação da
// loja no mapa, só da casa do cliente"). O ponto é o "Ponto da loja no mapa" (Configurações › Loja): o da loja do pedido; sem
// ele, o da empresa inteira; nunca o de outra filial nem o de outra empresa (V59). Contra o Postgres real.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('rastreio-ponto-da-loja-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('o ponto da loja no rastreio do cliente (Postgres real)', () => {
  // A posição do endereço do cliente (`entregador_chegada`) é só da nuvem e o banco do CI é de loja: cópia mínima num schema só
  // deste teste (como a `separacao-entre-empresas-pg.spec`) — com ela, o rastreio não procura o endereço na internet.
  const SCHEMA = `teste_rastreio_loja_${Date.now()}`;
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA},public` });
  const db = drizzle(pool, { schema }) as any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const u = {} as any;
  const entregador = new EntregadorService(db, new DeliveryService(db, u, u, u, u, u, { flashPedidos: () => undefined } as any), u);
  const empresas: string[] = [];

  beforeAll(async () => {
    await pool.query(`create schema ${SCHEMA}`);
    await pool.query(`create table ${SCHEMA}.entregador_chegada (tenant_id uuid, pedido_id uuid primary key, lat numeric, lng numeric,
      criado_em timestamptz not null default now())`);
    // O "compartilhar meu contato" do entregador (mig 208, só da nuvem): o rastreio lê quando o pedido tem entregador.
    await pool.query(`create table ${SCHEMA}.entregador_preferencia (colaborador_id uuid primary key, tenant_id uuid not null,
      compartilha_contato boolean not null default false, atualizado_em timestamptz not null default now())`);
  });
  afterAll(async () => {
    if (empresas.length) {
      for (const tabela of ['pedido_externo', 'entregador_posicao', 'cardapio_config', 'unidade'])
        await q(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await q(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    }
    await pool.query(apagarEsquemaDeTeste(SCHEMA)).catch(() => undefined);
    await pool.end();
  });

  const empresa = async () => {
    const [{ id }] = await q(`insert into empresa (nome) values ('teste ponto da loja') returning id::text as id`);
    empresas.push(id);
    return id as string;
  };
  const loja = async (t: string) => (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja teste') returning id::text as id`, [t]))[0].id as string;
  /** A linha de Configurações › Loja (`unidade` nula = a da empresa inteira), com ou sem o ponto. */
  const config = (t: string, unidade: string | null, ponto: { lat: number; lng: number } | null) =>
    q(`insert into cardapio_config (tenant_id, unidade_id, token, end_lat, end_lng) values ($1,$2,$3,$4,$5)`, [
      t,
      unidade,
      `tk-${randomUUID()}`,
      ponto?.lat ?? null,
      ponto?.lng ?? null,
    ]);

  it('o da loja; sem ele, o da empresa; nunca o de outra filial nem o de outra empresa; nada configurado = nulo', async () => {
    const a = await empresa();
    const centro = await loja(a);
    const bairro = await loja(a);
    const semPonto = await loja(a);
    const semLinha = await loja(a);
    await config(a, null, { lat: -22.8, lng: -47.0 });
    await config(a, centro, { lat: -22.9071, lng: -47.0632 });
    await config(a, bairro, { lat: -22.95, lng: -47.1 });
    await config(a, semPonto, null);
    const b = await empresa();
    await config(b, null, { lat: -10.5, lng: -20.5 });
    const c = await empresa();

    expect(await pontoDaLoja(db, a, centro)).toEqual({ lat: -22.9071, lng: -47.0632 });
    expect(await pontoDaLoja(db, a, bairro)).toEqual({ lat: -22.95, lng: -47.1 });
    expect(await pontoDaLoja(db, a, semPonto)).toEqual({ lat: -22.8, lng: -47.0 });
    expect(await pontoDaLoja(db, a, semLinha)).toEqual({ lat: -22.8, lng: -47.0 });
    expect(await pontoDaLoja(db, a, null)).toEqual({ lat: -22.8, lng: -47.0 });
    expect(await pontoDaLoja(db, c, null)).toBeNull();
    expect(await pontoDaLoja(db, c, centro)).toBeNull();
  });

  it('o ponto 0,0 ou fora do mapa conta como não configurado: a loja cai no da empresa, e a empresa, em nulo (ERR-1782)', async () => {
    const a = await empresa();
    const zerada = await loja(a);
    const foraDoMapa = await loja(a);
    await config(a, null, { lat: -22.8, lng: -47.0 });
    await config(a, zerada, { lat: 0, lng: 0 });
    await config(a, foraDoMapa, { lat: -122.8, lng: -47.0 });
    expect(await pontoDaLoja(db, a, zerada)).toEqual({ lat: -22.8, lng: -47.0 });
    expect(await pontoDaLoja(db, a, foraDoMapa)).toEqual({ lat: -22.8, lng: -47.0 });
    const b = await empresa();
    await config(b, null, { lat: 0, lng: 0 });
    expect(await pontoDaLoja(db, b, null)).toBeNull();
  });

  it('o rastreio do cliente leva a loja do pedido (e nulo na empresa sem o ponto) — sem a posição do entregador antes de sair', async () => {
    const a = await empresa();
    const centro = await loja(a);
    await config(a, null, { lat: -22.8, lng: -47.0 });
    await config(a, centro, { lat: -22.9071, lng: -47.0632 });
    const semPonto = await empresa();
    const pedido = async (t: string, unidade: string | null, token: string) => {
      const [{ id }] = await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, status, itens, total, rastreio_token, codigo_entrega)
         values ($1,$2,'cardapio',$3,'entrega','confirmado','[]'::jsonb,30,$4,'7391') returning id::text as id`,
        [t, unidade, randomUUID(), token],
      );
      await q(`insert into entregador_chegada (tenant_id, pedido_id, lat, lng) values ($1,$2,-22.91,-47.05)`, [t, id]);
      return id as string;
    };
    const tokens = { daLoja: `r${randomUUID().replace(/-/g, '')}`, daEmpresa: `r${randomUUID().replace(/-/g, '')}`, semPonto: `r${randomUUID().replace(/-/g, '')}` };
    await pedido(a, centro, tokens.daLoja);
    await pedido(a, null, tokens.daEmpresa);
    await pedido(semPonto, null, tokens.semPonto);

    const daLoja: any = await entregador.rastreioPublico(tokens.daLoja);
    expect(daLoja).toMatchObject({ status: 'confirmado', loja: { lat: -22.9071, lng: -47.0632 }, destino: { lat: -22.91, lng: -47.05 }, entregador: null, rota: null });
    expect(((await entregador.rastreioPublico(tokens.daEmpresa)) as any).loja).toEqual({ lat: -22.8, lng: -47.0 });
    expect(((await entregador.rastreioPublico(tokens.semPonto)) as any).loja).toBeNull();
  });

  // ERR-1921: o "novo" saía cru na página. Quem acabou de ler "pedido aceito" no WhatsApp (a loja aceitou e a situação ainda sobe, ou
  // ela está sem sinal e a nuvem avisou por ela) vê "em preparo"; sem o aviso, "recebido"; com o Pix por pagar, é isso que falta.
  it('o pedido ainda "novo" diz o que o cliente já ouviu: recebido, aguardando o pagamento ou em preparo', async () => {
    const a = await empresa();
    const rotulo = async (statusPagamento: string, avisado: boolean) => {
      const token = `r${randomUUID().replace(/-/g, '')}`;
      const [{ id }] = await q(
        `insert into pedido_externo (tenant_id, canal, external_id, tipo, status, itens, total, rastreio_token, status_pagamento)
         values ($1,'cardapio',$2,'entrega','novo','[]'::jsonb,30,$3,$4) returning id::text as id`,
        [a, randomUUID(), token, statusPagamento],
      );
      await q(`insert into entregador_chegada (tenant_id, pedido_id, lat, lng) values ($1,$2,-22.91,-47.05)`, [a, id]);
      if (avisado) await q(`insert into pedido_envio (tenant_id, pedido_id, destino, acao, resultado) values ($1,$2,'cliente_whatsapp','confirmado','enviado')`, [a, id]);
      const r: any = await entregador.rastreioPublico(token);
      expect(r.status).toBe('novo');
      return r.statusLabel as string;
    };
    expect(await rotulo('na_entrega', false)).toBe('recebido');
    expect(await rotulo('na_entrega', true)).toBe('em preparo');
    expect(await rotulo('aguardando', false)).toBe('aguardando o pagamento');
  });

  // A VEZ DO CLIENTE (pedido do dono, 07/12/2026 — `delivery/vez-do-cliente.ts`: "o link só fica ativo e mostrando o entregador
  // quando ele for na direção do cliente"): com outra entrega do entregador antes desta, a página não mostra onde ele está, a rota
  // nem a previsão — e nunca a parada; entregue a de antes, ele aparece. A loja, o endereço e o código continuam.
  it('a vez do cliente: com outra entrega antes, nem posição, nem rota, nem previsão — nem parada; na vez, o entregador aparece', async () => {
    const a = await empresa();
    await config(a, null, { lat: -22.8, lng: -47.0 });
    const entregadorId = randomUUID();
    const saida = randomUUID();
    // O GPS do entregador de agora (o rastreio só usa o dos últimos 10 min).
    await q(`insert into entregador_posicao (colaborador_id, tenant_id, lat, lng) values ($1,$2,-22.905,-47.06)`, [entregadorId, a]);
    const naRua = async (ordem: number, token: string) => {
      const [{ id }] = await q(
        `insert into pedido_externo (tenant_id, canal, external_id, tipo, status, itens, total, rastreio_token, codigo_entrega,
           entregador_id, entregador_nome, saida_id, ordem_parada, despachado_em)
         values ($1,'cardapio',$2,'entrega','despachado','[]'::jsonb,30,$3,'7391',$4,'Rogério',$5,$6, now() - interval '5 minutes')
         returning id::text as id`,
        [a, randomUUID(), token, entregadorId, saida, ordem],
      );
      // O endereço do cliente já localizado (sem procurar na internet): -22.92 na 1ª parada, -22.93 na 2ª.
      await q(`insert into entregador_chegada (tenant_id, pedido_id, lat, lng) values ($1,$2,$3,-47.05)`, [a, id, (-22.91 - ordem / 100).toFixed(2)]);
      return id as string;
    };
    const tk1 = `r${randomUUID().replace(/-/g, '')}`;
    const tk2 = `r${randomUUID().replace(/-/g, '')}`;
    const primeira = await naRua(1, tk1);
    await naRua(2, tk2);
    // Sem rede no teste: a rota e o tempo pelas ruas (OSRM) não respondem — a previsão vem da distância em linha reta.
    const sem = entregador as any;
    sem.rotaComCache = async () => null;
    sem.duracaoRotaOsrm = async () => null;
    try {
      const esperando: any = await entregador.rastreioPublico(tk2);
      expect(esperando).toMatchObject({
        status: 'despachado',
        naVez: false,
        statusLabel: 'na rua com o entregador',
        entregador: { pos: null, aoVivo: true },
        loja: { lat: -22.8, lng: -47.0 },
        destino: { lat: -22.93, lng: -47.05 },
        etaMin: null,
        rota: null,
        codigoEntrega: '7391',
      });
      expect(JSON.stringify(esperando)).not.toMatch(/parada|ordem|saida/i);
      // A 1ª parada é a vez dela: o entregador no mapa e a previsão.
      const daVez: any = await entregador.rastreioPublico(tk1);
      expect(daVez).toMatchObject({ naVez: true, statusLabel: 'a caminho', entregador: { pos: { lat: -22.905, lng: -47.06 } } });
      expect(daVez.etaMin).toEqual(expect.any(Number));
      // Entregue a 1ª: a 2ª passa a ver o entregador.
      await q(`update pedido_externo set status = 'entregue' where id = $1`, [primeira]);
      const agora: any = await entregador.rastreioPublico(tk2);
      expect(agora).toMatchObject({ naVez: true, statusLabel: 'a caminho', entregador: { pos: { lat: -22.905, lng: -47.06 }, aoVivo: true } });
      expect(agora.etaMin).toEqual(expect.any(Number));
      // O celular dele parou de mandar a posição (ou ele nem usa o app): a página fica sabendo, para não prometer (ERR-1950).
      await q(`update entregador_posicao set atualizado_em = now() - interval '11 minutes' where colaborador_id = $1`, [entregadorId]);
      expect(((await entregador.rastreioPublico(tk2)) as any).entregador).toEqual({ pos: null, nome: null, aoVivo: false });
      await q(`delete from entregador_posicao where colaborador_id = $1`, [entregadorId]);
      expect(((await entregador.rastreioPublico(tk2)) as any).entregador).toEqual({ pos: null, nome: null, aoVivo: false });
    } finally {
      delete sem.rotaComCache;
      delete sem.duracaoRotaOsrm;
    }
  });
});
