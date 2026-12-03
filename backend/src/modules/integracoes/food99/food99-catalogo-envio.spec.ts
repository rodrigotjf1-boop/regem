import { readFileSync } from 'fs';
import { join } from 'path';
import { randomBytes, randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../../db/schema';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../../common/corrida-de-catalogo';
import { MODULO_PRECOS_NA_99 } from '../../../common/precos-na-99';
import { PrecosNa99Service } from '../../distribuicao/precos-na-99.service';
import { DeliveryService } from '../../delivery/delivery.service';
import { Food99Service } from './food99.service';
import { Food99CatalogoEnvioService } from './food99-catalogo-envio.service';
import { Food99LojaController } from './food99-loja.controller';
import { pegarPosseDaExportacao } from './food99-posse';
import {
  desfechoDoErrno,
  grupoParaAtualizar,
  gruposComOItem,
  itemParaAtualizar,
  motivoDaFotoQueA99NaoAceita,
  recuoMinutos99,
} from './food99-catalogo.regras';
import { envioDa99ParaTela, enviosDa99 } from './food99-envios';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A 99 ITEM A ITEM (R3 da Gestão do catálogo, fase F2; migs 401 e 402): a fila gravada pelos GATILHOS do banco e o
// despacho pela API da 99 (docs 1961, 1967 e 1969), contra Postgres (TEST_PG_URL), com uma 99 falsa. As regras puras e
// as chamadas HTTP (o corpo que SAI, conferido contra a doc — V20) sem banco.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('food99-catalogo-envio.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const MIGRATION_402 = join(__dirname, '..', '..', '..', '..', '..', 'database', 'migrations', '402_food99_envio.sql');
const MIGRATION_404 = join(__dirname, '..', '..', '..', '..', '..', 'database', 'migrations', '404_food99_envio_opcao.sql');

// O item como a doc 1961 ("Get Store Menu Details") devolve, com os campos que a doc 1967 aceita de volta.
const ITEM_DA_99 = {
  app_item_id: '2051',
  app_external_id: '{"pdv":"x"}',
  item_name: 'X-Bacon da 99',
  short_desc: 'Descrição de lá',
  head_img: 'https://imgurl.host/static/xbacon.jpg',
  sold_info_intl: [{ time: [{ begin: '10:00', end: '23:00' }], day: [1, 2, 3, 4, 5, 6, 7] }],
  price: 4490,
  activity_price: 3990,
  priority: 3,
  status: 1,
  is_sold_separately: true,
  app_modifier_group_ids: ['mg1'],
};
// Os campos do corpo do "Update One Item" (doc 1967, "Request Body Parameters"), fora o auth_token.
const CAMPOS_DA_DOC_1967 = [
  'app_item_id', 'app_external_id', 'item_name', 'short_desc', 'sold_info_intl', 'head_img', 'price', 'activity_price',
  'priority', 'status', 'is_sold_separately',
];

describe('regras do envio à 99 (sem banco)', () => {
  it('updateItem: o item INTEIRO como a 99 tem, com o preço do Regem por cima — sem promoção nem grupo de complementos', () => {
    const corpo = itemParaAtualizar(ITEM_DA_99, { preco: 4990 });
    expect(corpo).toEqual({
      app_item_id: '2051',
      app_external_id: '{"pdv":"x"}',
      item_name: 'X-Bacon da 99',
      short_desc: 'Descrição de lá',
      head_img: 'https://imgurl.host/static/xbacon.jpg',
      sold_info_intl: ITEM_DA_99.sold_info_intl,
      price: 4990,
      priority: 3,
      status: 1,
      is_sold_separately: true,
    });
    // Só campos da doc; os quatro obrigatórios sempre; preço inteiro em centavos.
    expect(Object.keys(corpo).every((k) => CAMPOS_DA_DOC_1967.includes(k))).toBe(true);
    for (const k of ['app_item_id', 'item_name', 'price', 'status', 'is_sold_separately']) expect(corpo).toHaveProperty(k);
    expect(Number.isInteger(corpo.price)).toBe(true);
    expect(corpo).not.toHaveProperty('activity_price');
  });
  it('updateItem: nome e descrição do Regem; descrição vazia vai vazia; item pausado lá segue pausado', () => {
    expect(itemParaAtualizar({ ...ITEM_DA_99, status: 2 }, { nome: 'X-Bacon Duplo', descricao: '' })).toMatchObject({
      item_name: 'X-Bacon Duplo',
      short_desc: '',
      price: 4490,
      status: 2,
    });
    // Sem descrição lá e nada a mudar nela: não vai o campo.
    const semDesc = itemParaAtualizar({ app_item_id: 7, item_name: 'A', price: 100, status: 1 }, { preco: 200 });
    expect(semDesc).toEqual({ app_item_id: '7', item_name: 'A', price: 200, status: 1, is_sold_separately: true });
  });
  it('a foto que a 99 aceita (doc 1963/1967: JPEG, JPG ou PNG): o resto não vai, com o motivo; sem extensão passa', () => {
    const base = 'https://projeto.supabase.co/storage/v1/object/public/midia/t/';
    for (const ok of ['a.jpg', 'a.JPEG', 'a.png', 'a.png?v=2', 'sem-extensao']) expect(motivoDaFotoQueA99NaoAceita(base + ok)).toBeNull();
    expect(motivoDaFotoQueA99NaoAceita(base + 'a.webp')).toMatch(/só aceita foto JPG ou PNG, e esta é WEBP/);
    expect(motivoDaFotoQueA99NaoAceita(base + 'a.GIF?x=1')).toMatch(/esta é GIF/);
  });

  it('o errno da 99: 0 aplica; sem resposta, sem token, erro de sistema e autorização expirada tentam de novo; o resto é recusa', () => {
    expect(desfechoDoErrno(0, 'ok')).toMatchObject({ resultado: 'aplicado', repetir: false });
    for (const e of [-1, -2, -3, 10000, 10001, 10102]) expect(desfechoDoErrno(e, null).repetir).toBe(true);
    expect(desfechoDoErrno(10002, 'Parameter error.')).toMatchObject({
      resultado: 'recusado',
      repetir: false,
      resposta: { errno: 10002, frase: 'A 99 respondeu: Parameter error.' },
    });
    expect([1, 2, 3, 4, 5, 6, 9].map(recuoMinutos99)).toEqual([1, 2, 5, 10, 30, 60, 60]);
  });
  it('a tela: o motivo do "não enviado", a frase da recusa e o "tentando de novo"', () => {
    const base = { integracao_id: 'i1', loja: 'Loja 1', tipo: 'preco_item', tentativas: 0, quando: '2026-11-11T12:00:00Z' };
    expect(envioDa99ParaTela({ ...base, situacao: 'pendente', tentativas: 2 })).toMatchObject({ situacao: 'na_fila', frase: /tenta de novo/ });
    expect(envioDa99ParaTela({ ...base, situacao: 'feito', resultado: 'dispensado', resposta: { motivo: 'produto sem código PDV' } })).toMatchObject({
      situacao: 'nao_enviado',
      frase: 'produto sem código PDV',
    });
    expect(envioDa99ParaTela({ ...base, situacao: 'feito', resultado: 'aplicado', resposta: { antes: 44.9, depois: 49.9 } })).toMatchObject({
      unidadeId: 'i1',
      oQue: 'preco',
      situacao: 'aplicado',
      antes: 44.9,
      depois: 49.9,
    });
    expect(envioDa99ParaTela({ ...base, tipo: 'cadastro_item', situacao: 'desistiu' })).toMatchObject({ oQue: 'cadastro', situacao: 'desistiu' });
  });
  it('updateModifierGroup (doc 1971): o grupo INTEIRO como a 99 tem, só o preço da opção do código trocado', () => {
    // O grupo como a doc 1961 devolve (modifier_groups), com o campo livre do PDV.
    const g = {
      app_modifier_group_id: 'mg4',
      modifier_group_name: 'mg4',
      app_external_id: '{"k":"v"}',
      is_required: 1,
      quantity_min_permitted: 1,
      quantity_max_permitted: 1,
      buy_mode: 0,
      app_mg_items: [{ app_item_id: 'item_in_mg4', price: 0 }, { app_item_id: 'A01', price: 300 }, { app_item_id: 'sem_preco' }],
    };
    const corpo = grupoParaAtualizar(g, 'A01', 450);
    expect(corpo).toEqual({
      modifier_group_name: 'mg4',
      app_modifier_group_id: 'mg4',
      app_external_id: '{"k":"v"}',
      is_required: 1,
      quantity_min_permitted: 1,
      quantity_max_permitted: 1,
      buy_mode: 0,
      app_mg_items: [{ app_item_id: 'item_in_mg4', price: 0 }, { app_item_id: 'A01', price: 450 }, { app_item_id: 'sem_preco' }],
    });
    // Só campos da doc 1971 (fora o auth_token); os dois obrigatórios além do id sempre.
    const DOC_1971 = ['modifier_group_name', 'app_modifier_group_id', 'app_external_id', 'is_required', 'quantity_min_permitted', 'quantity_max_permitted', 'buy_mode', 'app_mg_items'];
    expect(Object.keys(corpo).every((k) => DOC_1971.includes(k))).toBe(true);
    expect(grupoParaAtualizar({ app_modifier_group_id: 7, app_mg_items: [] }, 'x', 1)).toEqual({ modifier_group_name: '', app_modifier_group_id: '7', buy_mode: 0, app_mg_items: [] });
    // Os grupos que têm a opção.
    expect(gruposComOItem([g, { app_mg_items: [{ app_item_id: 'B' }] }, null, { app_mg_items: 'x' }], 'A01')).toEqual([g]);
  });
});

describe('as chamadas à 99 (o corpo que sai, contra a doc — V20)', () => {
  const svc = new Food99Service(null as any, null as any);
  const ig = { id: 'ig', tenantId: 't', unidadeId: null, appId: 'a', appSecret: 's', appShopId: 'shop', token: 'tk-1', config: { tokenExp: Date.now() + 3_600_000 } } as any;
  const original = global.fetch;
  let pedidos: { url: string; metodo: string; corpo: any }[] = [];
  let respostas: any[] = [];
  beforeEach(() => {
    pedidos = [];
    respostas = [];
    global.fetch = (async (url: any, init: any) => {
      pedidos.push({ url: String(url), metodo: init?.method ?? 'GET', corpo: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response(JSON.stringify(respostas.shift() ?? { errno: 0, errmsg: 'ok', data: {} }), { status: 200 });
    }) as typeof fetch;
  });
  afterAll(() => {
    global.fetch = original;
  });

  it('Get Store Menu Details: GET /v3/item/item/list com o auth_token na URL; devolve os itens por app_item_id', async () => {
    respostas.push({ errno: 0, errmsg: 'ok', data: { menus: [], categories: [], items: [ITEM_DA_99, { app_item_id: 9, item_name: 'B' }], modifier_groups: [] } });
    const r = await svc.itensDoCardapio(ig);
    expect(pedidos[0]).toMatchObject({ metodo: 'GET', corpo: null });
    expect(pedidos[0].url).toMatch(/\/v3\/item\/item\/list\?auth_token=tk-1$/);
    expect(r.errno).toBe(0);
    expect([...r.itens.keys()]).toEqual(['2051', '9']);
    // Sem a lista que a doc promete: não diz "não existe" — é falha (tenta de novo).
    respostas.push({ errno: 0, errmsg: 'ok', data: {} });
    expect((await svc.itensDoCardapio(ig)).errno).toBe(-3);
  });
  it('a leitura traz também os grupos de complementos (modifier_groups); Update Modifier Group: POST com o grupo no corpo', async () => {
    const mg = { app_modifier_group_id: 'mg1', modifier_group_name: 'mg1', buy_mode: 0, app_mg_items: [{ app_item_id: 'A01', price: 100 }] };
    respostas.push({ errno: 0, errmsg: 'ok', data: { items: [], modifier_groups: [mg] } });
    expect((await svc.itensDoCardapio(ig)).grupos).toEqual([mg]);
    const corpo = grupoParaAtualizar(mg, 'A01', 250);
    expect(await svc.atualizarGrupo(ig, corpo)).toEqual({ errno: 0, errmsg: 'ok' });
    expect(pedidos[1].url).toMatch(/\/v3\/item\/item\/updateModifierGroup$/);
    expect(pedidos[1].metodo).toBe('POST');
    expect(pedidos[1].corpo).toEqual({ auth_token: 'tk-1', ...corpo });
  });
  it('Update One Item: POST /v3/item/item/updateItem com o auth_token e o item no corpo, como o exemplo da doc', async () => {
    const corpo = itemParaAtualizar(ITEM_DA_99, { preco: 4990 });
    expect(await svc.atualizarItem(ig, corpo)).toEqual({ errno: 0, errmsg: 'ok' });
    expect(pedidos[0].url).toMatch(/\/v3\/item\/item\/updateItem$/);
    expect(pedidos[0].metodo).toBe('POST');
    expect(pedidos[0].corpo).toEqual({ auth_token: 'tk-1', ...corpo });
  });
  it('Update Item Status: POST /v3/item/item/updateItemStatus {auth_token, app_item_ids, status}; o que deu certo e o que não', async () => {
    respostas.push({ errno: 0, errmsg: 'ok', data: { success: ['2051'], failed: ['77'] } });
    const r = await svc.situacaoDosItens(ig, ['2051', '77'], 2);
    expect(pedidos[0].url).toMatch(/\/v3\/item\/item\/updateItemStatus$/);
    expect(pedidos[0].corpo).toEqual({ auth_token: 'tk-1', app_item_ids: ['2051', '77'], status: 2 });
    expect(r).toEqual({ errno: 0, errmsg: 'ok', sucesso: ['2051'], falha: ['77'] });
  });
  it('autorização expirada (10102): pega um token novo e tenta UMA vez mais; sem resposta da 99 = -1', async () => {
    const espia = jest.spyOn(svc as any, 'authToken').mockResolvedValueOnce('tk-velho').mockResolvedValueOnce('tk-novo');
    respostas.push({ errno: 10102, errmsg: 'The shop authorization info has expired.' }, { errno: 0, errmsg: 'ok' });
    expect(await svc.atualizarItem(ig, { app_item_id: '1' })).toEqual({ errno: 0, errmsg: 'ok' });
    expect(pedidos.map((p) => p.corpo.auth_token)).toEqual(['tk-velho', 'tk-novo']);
    espia.mockRestore();
    global.fetch = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    expect(await svc.atualizarItem(ig, { app_item_id: '1' })).toEqual({ errno: -1, errmsg: null });
  });
});

descrever('a 99 item a item — fila e envio (Postgres real, 99 falsa)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const auditados: any[] = [];
  const auditoria = { registrar: async (e: any) => void auditados.push(e) } as any;
  const food99 = new Food99Service(db, null as any);
  const envio = new Food99CatalogoEnvioService(db, auditoria, food99);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);

  // ── a 99 falsa: o cardápio por loja (integração) e o que chegou ─────────────────────────────────────────────────
  let cardapio: Record<string, any[]> = {};
  let gruposDa99: Record<string, any[]> = {}; // os grupos de complementos de cada loja na 99 (mig 404)
  let chamadas: { tipo: string; ig: string; corpo: any }[] = [];
  let respostaDoItem: () => { errno: number; errmsg: string | null } = () => ({ errno: 0, errmsg: 'ok' });
  let respostaDoGrupo: (corpo: any) => { errno: number; errmsg: string | null } = () => ({ errno: 0, errmsg: 'ok' });
  let leituras = 0;
  food99.itensDoCardapio = (async (ig: any) => {
    leituras++;
    return {
      errno: 0,
      errmsg: 'ok',
      itens: new Map((cardapio[ig.id] ?? []).map((it) => [String(it.app_item_id), { ...it }])),
      grupos: (gruposDa99[ig.id] ?? []).map((g) => JSON.parse(JSON.stringify(g))),
    };
  }) as any;
  food99.atualizarItem = (async (ig: any, corpo: any) => {
    chamadas.push({ tipo: 'item', ig: ig.id, corpo });
    return respostaDoItem();
  }) as any;
  food99.atualizarGrupo = (async (ig: any, corpo: any) => {
    chamadas.push({ tipo: 'grupo', ig: ig.id, corpo });
    return respostaDoGrupo(corpo);
  }) as any;
  food99.situacaoDosItens = (async (ig: any, ids: string[], status: 1 | 2) => {
    chamadas.push({ tipo: 'situacao', ig: ig.id, corpo: { ids, status } });
    const existe = (cardapio[ig.id] ?? []).some((it) => ids.includes(String(it.app_item_id)));
    return { errno: 0, errmsg: 'ok', sucesso: existe ? ids : [], falha: existe ? [] : ids };
  }) as any;

  beforeAll(async () => {
    // Só nuvem: o banco do CI é de loja. Trava `empresa` primeiro (ERR-377) e repete na corrida de catálogo. A 401 (os
    // campos) já veio pelo `apply-all-local` (vale nos dois lados).
    const r = (await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIGRATION_402, 'utf8'))))) as unknown as any[];
    const conferencia = (Array.isArray(r) ? r[r.length - 1] : r).rows;
    if (conferencia.length !== 4 || conferencia.some((l: any) => l.ok !== true)) throw new Error(`conferência da 402: ${JSON.stringify(conferencia)}`);
    // 404 (R3 F3b): a opção na mesma fila (`alvo`) e o gatilho da opção — a conferência tem de vir toda `ok`.
    const r404 = (await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIGRATION_404, 'utf8'))))) as unknown as any[];
    const conferencia404 = (Array.isArray(r404) ? r404[r404.length - 1] : r404).rows;
    if (conferencia404.length !== 3 || conferencia404.some((l: any) => l.ok !== true)) throw new Error(`conferência da 404: ${JSON.stringify(conferencia404)}`);
    // 406 (R3 F4b): a guarda do "ligar" no gatilho do produto. Aplicada aqui também porque o banco do CI é dividido entre
    // as specs: sem ela, a 402 desta spec trocaria a função no meio do teste da conferência (ERR-273).
    await repetirNaCorridaDeCatalogo(() =>
      pool.query(comTravaDaEmpresa(readFileSync(join(__dirname, '..', '..', '..', '..', '..', 'database', 'migrations', '406_ligar_produto_ao_app.sql'), 'utf8'))),
    );
    // `edge_status` é só da nuvem; outras specs a criam com o mínimo — aqui ela ganha as colunas que a liberação lê.
    await pool
      .query(`create table if not exists edge_status (id uuid primary key default gen_random_uuid(), tenant_id uuid,
                unidade_id uuid, recebido_em timestamptz not null default now())`)
      .catch((e: any) => {
        if (!['23505', '42P07'].includes(e?.code)) throw e;
      });
    await pool.query(`alter table edge_status add column if not exists equipamento_id uuid, add column if not exists versao text`);
  });

  afterAll(async () => {
    if (empresas.length) {
      await pool.query(`delete from edge_status where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      for (const t of ['food99_envio', 'produto_pausa_estoque', 'produto', 'opcao', 'categoria_produto', 'integracao', 'entitlement', 'equipamento', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  beforeEach(() => {
    chamadas = [];
    auditados.length = 0;
    leituras = 0;
    respostaDoItem = () => ({ errno: 0, errmsg: 'ok' });
    respostaDoGrupo = () => ({ errno: 0, errmsg: 'ok' });
  });

  // ── a loja de teste ─────────────────────────────────────────────────────────────────────────────────────────────
  // A 99 é UMA por empresa (índice `uq_integracao_tenant_canal`): a integração fica na primeira loja (a que recebe os
  // pedidos); `na99: false` = a empresa não conectou a 99.
  async function loja(o: { lojas?: number; direito?: boolean; na99?: boolean } = {}) {
    const t = (await q(`insert into empresa (nome) values ('teste 99 item a item') returning id`))[0].id as string;
    empresas.push(t);
    const lojas: string[] = [];
    for (let i = 0; i < (o.lojas ?? 2); i++)
      lojas.push((await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [t, `Loja ${i + 1}`]))[0].id);
    if (o.direito !== false)
      await q(`insert into entitlement (id, tenant_id, modulo, ativo) values (md5('entitlement' || $1 || $3)::uuid, $2, $3, true)`, [t, t, MODULO_PRECOS_NA_99]);
    const igs: string[] = [];
    for (const u of o.na99 === false ? [] : lojas.slice(0, 1))
      igs.push(
        (
          await q(
            `insert into integracao (tenant_id, unidade_id, canal, ativo, merchant_id, client_id, client_secret, token, config)
             values ($1, $2, '99food', true, $3, 'app', 'segredo', 'tk', $4::jsonb) returning id`,
            [t, u, `shop-${u.slice(0, 8)}`, JSON.stringify({ tokenExp: Date.now() + 3_600_000 })],
          )
        )[0].id,
      );
    const cat = (await q(`insert into categoria_produto (tenant_id, nome) values ($1, 'Lanches') returning id`, [t]))[0].id as string;
    for (const ig of igs) cardapio[ig] = [{ ...ITEM_DA_99 }];
    return { t, lojas, igs, cat };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;
  const produto = async (l: Loja, extra: Record<string, any> = {}) => {
    const cols = { tenant_id: l.t, nome: 'X-Bacon', codigo: '2051', categoria_id: l.cat, preco_venda: 39.9, na_99: true, ...extra };
    const k = Object.keys(cols);
    return (await q(`insert into produto (${k.join(',')}) values (${k.map((_, i) => `$${i + 1}`).join(',')}) returning id`, Object.values(cols)))[0]
      .id as string;
  };
  const fila = (t: string) =>
    q(`select integracao_id, tipo, versao, situacao, resultado, resposta, dados, tentativas, proxima_em > now() as adiado
         from food99_envio where tenant_id = $1 order by tipo, integracao_id`, [t]);
  const despachar = (l: Loja) => envio.processar({ tenantIds: [l.t] });

  it('sem o direito, sem a 99 conectada ou fora da 99: mudar o preço não enfileira nada', async () => {
    const semDireito = await loja({ direito: false });
    await q(`update produto set preco_99 = 49.9 where id = $1`, [await produto(semDireito)]);
    expect(await fila(semDireito.t)).toHaveLength(0);
    const semIntegracao = await loja({ na99: false });
    await q(`update produto set preco_99 = 49.9 where id = $1`, [await produto(semIntegracao)]);
    expect(await fila(semIntegracao.t)).toHaveLength(0);
    const l = await loja();
    await q(`update produto set preco_99 = 49.9 where id = $1`, [await produto(l, { na_99: false })]);
    await q(`update produto set preco_99 = 49.9 where id = $1`, [await produto(l, { codigo: null })]);
    expect(await fila(l.t)).toHaveLength(0);
  });

  it('preço: uma linha para a 99 da empresa (mesmo com duas lojas); edições seguidas viram UM envio; o item vai INTEIRO, em centavos', async () => {
    const l = await loja();
    const p = await produto(l);
    await q(`update produto set preco_99 = 47.9 where id = $1`, [p]);
    await q(`update produto set preco_99 = 49.9 where id = $1`, [p]);
    expect((await fila(l.t)).map((x: any) => [x.tipo, x.versao, x.situacao, x.integracao_id])).toEqual([
      ['preco_item', 2, 'pendente', l.igs[0]],
    ]);
    expect(await despachar(l)).toEqual({ enviados: 1, dispensados: 0, adiados: 0, desistidos: 0 });
    expect(chamadas).toEqual([{ tipo: 'item', ig: l.igs[0], corpo: itemParaAtualizar(ITEM_DA_99, { preco: 4990 }) }]);
    expect((await fila(l.t)).map((x: any) => [x.situacao, x.resultado, x.resposta?.antes, x.resposta?.depois])).toEqual([
      ['feito', 'aplicado', 44.9, 49.9],
    ]);
    expect(auditados.filter((a) => a.acao === 'enviou_a_99').map((a) => a.detalhe)).toEqual([
      expect.objectContaining({ chamada: 'updateItem', codigoPdv: '2051', preco: 4990, resultado: 'aplicado' }),
    ]);
    expect(await despachar(l)).toEqual({ enviados: 0, dispensados: 0, adiados: 0, desistidos: 0 });
  });

  it('pausa e preço do mesmo item na MESMA volta: a pausa não se desfaz (o updateItem leva o item pausado)', async () => {
    const l = await loja({ lojas: 1 });
    const p = await produto(l);
    await q(`update produto set canais_pausados = '["99food"]'::jsonb, preco_99 = 41 where id = $1`, [p]);
    expect(await despachar(l)).toMatchObject({ enviados: 2 });
    expect(chamadas.find((c) => c.tipo === 'situacao')?.corpo).toEqual({ ids: ['2051'], status: 2 });
    expect(chamadas.find((c) => c.tipo === 'item')?.corpo).toMatchObject({ price: 4100, status: 2 });
    expect(leituras).toBe(1); // o cardápio lido UMA vez na volta
    // Reativar: status 1. Mudar o preço de um item pausado SÓ no app da 99 não o reativa.
    await q(`update produto set canais_pausados = '[]'::jsonb where id = $1`, [p]);
    await despachar(l);
    expect(chamadas[chamadas.length - 1]).toMatchObject({ tipo: 'situacao', corpo: { status: 1 } });
    cardapio[l.igs[0]] = [{ ...ITEM_DA_99, status: 2 }];
    await q(`update produto set preco_99 = 42 where id = $1`, [p]);
    await despachar(l);
    expect(chamadas[chamadas.length - 1].corpo).toMatchObject({ price: 4200, status: 2 });
  });

  it('esgotado pelo estoque pausa; sair da 99 ("Está na 99" desmarcado) pausa o item lá — o Regem não apaga item da 99', async () => {
    const l = await loja();
    const p = await produto(l);
    // Esgotado na LOJA 2 (a 99 é da loja 1): não vai à 99.
    const esgota = (loja_: string) =>
      q(`insert into produto_pausa_estoque (id, tenant_id, produto_id, unidade_id, pausado) values ($4, $1, $2, $3, true)`, [l.t, p, loja_, randomUUID()]);
    await esgota(l.lojas[1]);
    expect(await fila(l.t)).toHaveLength(0);
    // Esgotado na LOJA 1: vai à 99 dela, pausando.
    await esgota(l.lojas[0]);
    expect((await fila(l.t)).map((x: any) => [x.tipo, x.integracao_id])).toEqual([['status_item', l.igs[0]]]);
    await despachar(l);
    expect(chamadas).toEqual([{ tipo: 'situacao', ig: l.igs[0], corpo: { ids: ['2051'], status: 2 } }]);
    // O esgotado de TODAS as lojas (no produto) também pausa.
    await q(`delete from produto_pausa_estoque where produto_id = $1`, [p]);
    await q(`update produto set pausado_estoque = true where id = $1`, [p]);
    chamadas = [];
    await despachar(l);
    expect(chamadas.map((c) => c.corpo.status)).toEqual([2]);
    // Sair da 99: o item lá fica pausado, mesmo sem esgotado.
    await q(`update produto set pausado_estoque = false where id = $1`, [p]);
    await despachar(l);
    chamadas = [];
    await q(`update produto set na_99 = false where id = $1`, [p]);
    await despachar(l);
    expect(chamadas).toEqual([{ tipo: 'situacao', ig: l.igs[0], corpo: { ids: ['2051'], status: 2 } }]);
  });

  it('nome e descrição: só os campos que mudaram, de um item que JÁ estava na 99; acima de 180 caracteres não vai', async () => {
    const l = await loja({ lojas: 1 });
    const p = await produto(l, { descricao: 'Pão, bacon' });
    await q(`update produto set nome = 'X-Bacon Duplo' where id = $1`, [p]);
    expect((await fila(l.t))[0]).toMatchObject({ tipo: 'cadastro_item', dados: { nome: true } });
    await q(`update produto set descricao = 'Pão, bacon duplo' where id = $1`, [p]);
    // Somados enquanto não saiu.
    expect((await fila(l.t))[0]).toMatchObject({ dados: { nome: true, descricao: true }, versao: 2 });
    await despachar(l);
    expect(chamadas[0].corpo).toEqual(
      itemParaAtualizar(ITEM_DA_99, { nome: 'X-Bacon Duplo', descricao: 'Pão, bacon duplo' }),
    );
    // Só o nome: a descrição de lá fica.
    chamadas = [];
    await q(`update produto set nome = 'X-Bacon Triplo' where id = $1`, [p]);
    await despachar(l);
    expect(chamadas[0].corpo).toMatchObject({ item_name: 'X-Bacon Triplo', short_desc: 'Descrição de lá' });
    chamadas = [];
    await q(`update produto set nome = $2 where id = $1`, [p, 'X'.repeat(181)]);
    expect(await despachar(l)).toMatchObject({ dispensados: 1 });
    expect(chamadas).toHaveLength(0);
    expect((await fila(l.t))[0].resposta.motivo).toMatch(/181 caracteres e a 99 aceita até 180/);
    // Entrar na 99 não sobrescreve o nome de lá.
    const novo = await produto(l, { codigo: '3001', na_99: false });
    await q(`update produto set na_99 = true, nome = 'Outro nome' where id = $1`, [novo]);
    expect((await fila(l.t)).filter((x: any) => x.tipo === 'cadastro_item')).toHaveLength(1);
  });

  it('a foto (R3 F6): o endereço público da foto do Regem vai como head_img (o nome de lá fica); a foto só local e a sem foto não vão', async () => {
    const l = await loja({ lojas: 1 });
    const url = 'https://projeto.supabase.co/storage/v1/object/public/midia/t/x-bacon.jpg';
    const p = await produto(l, { imagem_ref: url });
    await q(`delete from food99_envio where tenant_id = $1`, [l.t]);
    await q(`select food99_marcar($1::uuid, null::uuid, 'cadastro_item', $2::uuid, '{"foto": true}'::jsonb)`, [l.t, p]);
    expect((await fila(l.t))[0]).toMatchObject({ tipo: 'cadastro_item', dados: { foto: true } });
    await despachar(l);
    expect(chamadas[0].corpo).toEqual(itemParaAtualizar(ITEM_DA_99, { foto: url }));
    expect(chamadas[0].corpo).toMatchObject({ head_img: url, item_name: 'X-Bacon da 99' });
    const [f] = await fila(l.t);
    expect(f).toMatchObject({ resultado: 'aplicado', resposta: { foto: true } });
    expect(envioDa99ParaTela({ ...f, integracao_id: 'i', loja: 'L', quando: new Date().toISOString() })).toMatchObject({ oQue: 'foto', situacao: 'aplicado' });
    // A foto ainda no servidor da loja (endereço local) e o produto sem foto: não vão, com o motivo.
    chamadas = [];
    await q(`update produto set imagem_ref = '/api/v1/publico/midia/t/x.jpg' where id = $1`, [p]);
    await q(`select food99_marcar($1::uuid, null::uuid, 'cadastro_item', $2::uuid, '{"foto": true}'::jsonb)`, [l.t, p]);
    expect(await despachar(l)).toMatchObject({ dispensados: 1 });
    expect((await fila(l.t)).find((x: any) => x.tipo === 'cadastro_item').resposta.motivo).toMatch(/ainda está só no servidor da loja/);
    // WebP: a 99 aceita só JPG ou PNG e ignora a foto sem avisar (doc 1967; ERR-1228) — não vai, com o motivo.
    await q(`update produto set imagem_ref = 'https://projeto.supabase.co/storage/v1/object/public/midia/t/x.webp' where id = $1`, [p]);
    await q(`select food99_marcar($1::uuid, null::uuid, 'cadastro_item', $2::uuid, '{"foto": true}'::jsonb)`, [l.t, p]);
    expect(await despachar(l)).toMatchObject({ dispensados: 1 });
    expect((await fila(l.t)).find((x: any) => x.tipo === 'cadastro_item').resposta.motivo).toMatch(/só aceita foto JPG ou PNG, e esta é WEBP/);
    await q(`update produto set imagem_ref = null where id = $1`, [p]);
    await q(`select food99_marcar($1::uuid, null::uuid, 'cadastro_item', $2::uuid, '{"foto": true}'::jsonb)`, [l.t, p]);
    expect(await despachar(l)).toMatchObject({ dispensados: 1 });
    expect((await fila(l.t)).find((x: any) => x.tipo === 'cadastro_item').resposta.motivo).toBe('o produto não tem foto no Regem');
    expect(chamadas).toHaveLength(0);
  });

  it('item que a 99 não tem: "não encontrado" com a frase, sem chamar o updateItem; o status que a 99 recusa também', async () => {
    const l = await loja({ lojas: 1 });
    const p = await produto(l, { codigo: '9999' });
    await q(`update produto set preco_99 = 10, canais_pausados = '["99food"]'::jsonb where id = $1`, [p]);
    await despachar(l);
    expect(chamadas.map((c) => c.tipo)).toEqual(['situacao']);
    const linhas = await fila(l.t);
    expect(linhas.map((x: any) => [x.tipo, x.resultado])).toEqual([
      ['preco_item', 'nao_encontrado'],
      ['status_item', 'nao_encontrado'],
    ]);
    expect(linhas[0].resposta.frase).toMatch(/não tem item com o código 9999/);
    expect((await enviosDa99(db, l.t, p)).map((e) => [e.oQue, e.situacao, e.loja])).toEqual([
      ['preco', 'nao_encontrado', 'Loja 1'],
      ['pausa', 'nao_encontrado', 'Loja 1'],
    ]);
  });

  it('a 99 fora (sem resposta): adia e tenta de novo; recusa de parâmetro fica registrada; direito desligado = não enviado', async () => {
    const l = await loja({ lojas: 1 });
    const p = await produto(l);
    respostaDoItem = () => ({ errno: -1, errmsg: null });
    await q(`update produto set preco_99 = 50 where id = $1`, [p]);
    expect(await despachar(l)).toMatchObject({ adiados: 1 });
    expect((await fila(l.t))[0]).toMatchObject({ situacao: 'pendente', adiado: true, tentativas: 1 });
    expect((await enviosDa99(db, l.t, p))[0]).toMatchObject({ situacao: 'na_fila', frase: /tenta de novo/ });
    // Sem resposta DEPOIS de mandar = resultado incerto: a loja fica segura (o pedido pode chegar à 99 depois) — nada sai.
    await q(`update food99_envio set proxima_em = now() where tenant_id = $1`, [l.t]);
    expect(await despachar(l)).toEqual({ enviados: 0, dispensados: 0, adiados: 0, desistidos: 0 });
    await q(`update integracao set config = config - 'exportacao99' where tenant_id = $1`, [l.t]); // a espera venceu
    respostaDoItem = () => ({ errno: 10002, errmsg: 'Parameter error.' });
    expect(await despachar(l)).toMatchObject({ enviados: 1 });
    expect((await fila(l.t))[0]).toMatchObject({ situacao: 'feito', resultado: 'recusado' });
    await q(`update entitlement set ativo = false where tenant_id = $1`, [l.t]);
    await q(`update food99_envio set situacao = 'pendente', proxima_em = now() where tenant_id = $1`, [l.t]);
    expect(await despachar(l)).toMatchObject({ dispensados: 1 });
    expect((await fila(l.t))[0].resposta.motivo).toMatch(/desligados nesta empresa/);
  });

  it('"Exportar catálogo" da 99: com o direito, o preço na 99 do produto (vazio = o de venda); sem o direito, o de venda', async () => {
    const l = await loja({ lojas: 1 });
    await produto(l, { preco_99: 44.9 });
    await produto(l, { nome: 'Coca-Cola lata', codigo: '5001', preco_venda: 7, preco_99: null });
    // A leitura do catálogo de verdade (o SELECT escrito à mão traz o `preco_99` — V6).
    const entrega = Object.create(DeliveryService.prototype);
    entrega.db = db;
    const svc = new Food99Service(db, entrega);
    const original = global.fetch;
    const corpos: any[] = [];
    global.fetch = (async (_url: any, init: any) => {
      corpos.push(JSON.parse(String(init?.body ?? '{}')));
      return new Response(JSON.stringify({ errno: 0, errmsg: 'ok' }), { status: 200 });
    }) as typeof fetch;
    try {
      await svc.exportarCatalogo(l.t);
      const precos = (i: number) => Object.fromEntries(corpos[i].items.map((it: any) => [it.app_item_id, it.price]));
      expect(precos(0)).toEqual({ '2051': 4490, '5001': 700 });
      await q(`update entitlement set ativo = false where tenant_id = $1`, [l.t]);
      await svc.exportarCatalogo(l.t);
      expect(precos(1)).toEqual({ '2051': 3990, '5001': 700 });
    } finally {
      global.fetch = original;
    }
  });

  it('"Exportar catálogo" da 99: o nome vai até 180 e a descrição até 1500, como no envio item a item (doc 1963; ERR-1226)', async () => {
    const l = await loja({ lojas: 1 });
    const nomeLongo = 'X-Bacon artesanal com cheddar inglês e cebola caramelizada no pão brioche da casa'; // 81: o Regem cortava em 50
    const descricao = 'Pão brioche, hambúrguer de 180 g, '.repeat(12).trim(); // ~400: o Regem cortava em 300
    await produto(l, { nome: nomeLongo, descricao });
    await produto(l, { nome: 'Y'.repeat(200), codigo: '5002' });
    const entrega = Object.create(DeliveryService.prototype);
    entrega.db = db;
    const svc = new Food99Service(db, entrega);
    const original = global.fetch;
    const corpos: any[] = [];
    global.fetch = (async (_url: any, init: any) => {
      corpos.push(JSON.parse(String(init?.body ?? '{}')));
      return new Response(JSON.stringify({ errno: 0, errmsg: 'ok' }), { status: 200 });
    }) as typeof fetch;
    try {
      await svc.exportarCatalogo(l.t);
      const itens = Object.fromEntries(corpos[0].items.map((it: any) => [it.app_item_id, it]));
      expect(itens['2051']).toMatchObject({ item_name: nomeLongo, short_desc: descricao });
      expect(itens['5002'].item_name).toBe('Y'.repeat(180));
    } finally {
      global.fetch = original;
    }
  });

  it('INT-R1-16/17: o "Exportar catálogo" usa a régua do envio item a item — só o disponível e com código; o resto fica indisponível lá', async () => {
    const l = await loja({ lojas: 1 });
    await produto(l); // 2051: na 99, disponível
    await produto(l, { nome: 'Desmarcado', codigo: '3001', na_99: false });
    await produto(l, { nome: 'Esgotado em todas', codigo: '3002', pausado_estoque: true });
    const naLoja = await produto(l, { nome: 'Esgotado na loja', codigo: '3003' });
    await q(`insert into produto_pausa_estoque (id, tenant_id, produto_id, unidade_id, pausado) values ($4, $1, $2, $3, true)`, [l.t, naLoja, l.lojas[0], randomUUID()]);
    await produto(l, { nome: 'Pausado na 99', codigo: '3004', canais_pausados: JSON.stringify(['99food']) });
    await produto(l, { nome: 'Sem código', codigo: null });
    const entrega = Object.create(DeliveryService.prototype);
    entrega.db = db;
    const svc = new Food99Service(db, entrega);
    const original = global.fetch;
    const corpos: { url: string; corpo: any }[] = [];
    global.fetch = (async (url: any, init: any) => {
      corpos.push({ url: String(url), corpo: JSON.parse(String(init?.body ?? '{}')) });
      const corpo = String(url).includes('updateItemStatus') ? { errno: 0, errmsg: 'ok', data: { success: ['3002'], failed: [] } } : { errno: 0, errmsg: 'ok' };
      return new Response(JSON.stringify(corpo), { status: 200 });
    }) as typeof fetch;
    try {
      const r = await svc.exportarCatalogo(l.t);
      const upload = corpos.find((c) => c.url.includes('/item/item/upload'))!.corpo;
      // Antes: o desmarcado, os esgotados e o sem código (pelo id do produto) iam no upload, como disponíveis.
      expect(upload.items.map((it: any) => it.app_item_id)).toEqual(['2051']);
      expect(upload.categories.flatMap((c: any) => c.app_item_ids)).toEqual(['2051']);
      const situacao = corpos.find((c) => c.url.includes('updateItemStatus'))!.corpo;
      expect([[...situacao.app_item_ids].sort(), situacao.status]).toEqual([['3001', '3002', '3003', '3004'], 2]);
      expect(r).toMatchObject({ produtos: 1, deFora: { semCodigo: 1, foraDa99: 1, indisponiveis: 3 }, pausadosNa99: 1 });
      // Sem o direito (o de sempre): o "Está na 99" não conta; os indisponíveis e o sem código continuam de fora.
      await q(`update entitlement set ativo = false where tenant_id = $1`, [l.t]);
      corpos.length = 0;
      const sem = await svc.exportarCatalogo(l.t);
      expect(corpos.find((c) => c.url.includes('/item/item/upload'))!.corpo.items.map((it: any) => it.app_item_id).sort()).toEqual(['2051', '3001']);
      expect(sem.deFora).toEqual({ semCodigo: 1, foraDa99: 0, indisponiveis: 3 });
    } finally {
      global.fetch = original;
    }
  });

  it('INT-R2-06: catálogo já publicado, o ÚLTIMO produto esgota — a pausa vai à 99 (sem upload vazio) e volta a confirmação do código', async () => {
    const l = await loja({ lojas: 1 });
    const p = await produto(l); // 2051: na 99, disponível
    const entrega = Object.create(DeliveryService.prototype);
    entrega.db = db;
    const svc = new Food99Service(db, entrega);
    const original = global.fetch;
    const corpos: { url: string; corpo: any }[] = [];
    global.fetch = (async (url: any, init: any) => {
      const corpo = JSON.parse(String(init?.body ?? '{}'));
      corpos.push({ url: String(url), corpo });
      const resposta = String(url).includes('updateItemStatus')
        ? { errno: 0, errmsg: 'ok', data: { success: corpo.app_item_ids, failed: [] } }
        : { errno: 0, errmsg: 'ok' };
      return new Response(JSON.stringify(resposta), { status: 200 });
    }) as typeof fetch;
    try {
      // Publicado: o item 2051 foi no upload.
      await svc.exportarCatalogo(l.t);
      expect(corpos.filter((c) => c.url.includes('/item/item/upload')).map((c) => c.corpo.items.map((it: any) => it.app_item_id))).toEqual([['2051']]);
      // Esgotou (todas as lojas): zero disponíveis e um código a pausar.
      await q(`update produto set pausado_estoque = true where id = $1`, [p]);
      corpos.length = 0;
      // Antes: 400 "Nenhum produto (com categoria) disponível…" e ZERO chamadas — a 99 seguia vendendo o 2051.
      const r = await svc.exportarCatalogo(l.t);
      const situacao = corpos.filter((c) => c.url.includes('updateItemStatus')).map((c) => [c.corpo.app_item_ids, c.corpo.status]);
      expect(situacao).toEqual([[['2051'], 2]]);
      // Nenhum upload (um cardápio vazio não vai — o Regem nunca apaga item da 99).
      expect(corpos.filter((c) => c.url.includes('/item/item/upload'))).toHaveLength(0);
      expect(r).toEqual({
        categorias: 0,
        produtos: 0,
        deFora: { semCodigo: 0, foraDa99: 0, indisponiveis: 1 },
        pausadosNa99: 1,
        pausa: { pedidos: 1, confirmados: ['2051'], recusados: [], pendentes: [] },
      });
      // Nada a enviar e nada a pausar (só o sem código): o aviso de sempre, sem chamar a 99.
      const vazia = await loja({ lojas: 1 });
      await produto(vazia, { codigo: null });
      corpos.length = 0;
      await expect(svc.exportarCatalogo(vazia.t)).rejects.toThrow(/Nenhum produto disponível para exportar: 1 sem código PDV/);
      expect(corpos).toHaveLength(0);
    } finally {
      global.fetch = original;
    }
  });

  it('INT-R2-10: a 99 confirma 1 dos 4 a pausar — cada código conciliado (1 confirmado, 3 pendentes); o controle confirma os 4', async () => {
    const l = await loja({ lojas: 1 });
    await produto(l); // 2051: disponível, vai no upload
    await produto(l, { nome: 'Desmarcado', codigo: '3001', na_99: false });
    await produto(l, { nome: 'Esgotado em todas', codigo: '3002', pausado_estoque: true });
    await produto(l, { nome: 'Pausado na 99', codigo: '3003', canais_pausados: JSON.stringify(['99food']) });
    await produto(l, { nome: 'Esgotado também', codigo: '3004', pausado_estoque: true });
    const entrega = Object.create(DeliveryService.prototype);
    entrega.db = db;
    const svc = new Food99Service(db, entrega);
    const original = global.fetch;
    // A ordem dos códigos segue a leitura do catálogo; a conferência é por conjunto.
    const ordenada = (p: any) =>
      p && { ...p, confirmados: [...p.confirmados].sort(), recusados: [...p.recusados].sort(), pendentes: [...p.pendentes].sort() };
    let sucesso: (ids: string[]) => string[] = (ids) => ids;
    global.fetch = (async (url: any, init: any) => {
      const corpo = JSON.parse(String(init?.body ?? '{}'));
      const resposta = String(url).includes('updateItemStatus')
        ? { errno: 0, errmsg: 'ok', data: { success: sucesso(corpo.app_item_ids), failed: [] } }
        : { errno: 0, errmsg: 'ok' };
      return new Response(JSON.stringify(resposta), { status: 200 });
    }) as typeof fetch;
    try {
      // Com o direito: 3001 fica fora da 99 e 3002–3004 indisponíveis — 4 a pausar. A 99 confirma só o 3001.
      sucesso = () => ['3001'];
      const parcial: any = await svc.exportarCatalogo(l.t);
      // Antes: só `pausadosNa99: 1` — a tela dava a mesma frase de 4 de 4 e os 3 ficavam sem orientação.
      expect(ordenada(parcial.pausa)).toEqual({ pedidos: 4, confirmados: ['3001'], recusados: [], pendentes: ['3002', '3003', '3004'] });
      expect(parcial.pausadosNa99).toBe(1);
      // A 99 diz que não pausou um (não tem o item) e não diz nada dos outros.
      global.fetch = (async (url: any) => {
        const resposta = String(url).includes('updateItemStatus')
          ? { errno: 0, errmsg: 'ok', data: { success: ['3001'], failed: ['3002'] } }
          : { errno: 0, errmsg: 'ok' };
        return new Response(JSON.stringify(resposta), { status: 200 });
      }) as typeof fetch;
      expect(ordenada(((await svc.exportarCatalogo(l.t)) as any).pausa)).toEqual({ pedidos: 4, confirmados: ['3001'], recusados: ['3002'], pendentes: ['3003', '3004'] });
      // A chamada que falha inteira (errno de sistema): todos pendentes, `pausadosNa99` nulo como antes.
      global.fetch = (async (url: any) =>
        new Response(JSON.stringify(String(url).includes('updateItemStatus') ? { errno: 10001, errmsg: 'System error' } : { errno: 0, errmsg: 'ok' }), {
          status: 200,
        })) as typeof fetch;
      const falhou: any = await svc.exportarCatalogo(l.t);
      expect([falhou.pausadosNa99, falhou.pausa.pendentes.length, falhou.pausa.confirmados.length]).toEqual([null, 4, 0]);
      // Controle: a 99 confirma os 4.
      global.fetch = (async (url: any, init: any) => {
        const corpo = JSON.parse(String(init?.body ?? '{}'));
        const resposta = String(url).includes('updateItemStatus')
          ? { errno: 0, errmsg: 'ok', data: { success: corpo.app_item_ids, failed: [] } }
          : { errno: 0, errmsg: 'ok' };
        return new Response(JSON.stringify(resposta), { status: 200 });
      }) as typeof fetch;
      const integral: any = await svc.exportarCatalogo(l.t);
      expect(ordenada(integral.pausa)).toEqual({ pedidos: 4, confirmados: ['3001', '3002', '3003', '3004'], recusados: [], pendentes: [] });
      expect(integral.pausadosNa99).toBe(4);
    } finally {
      global.fetch = original;
    }
  });

  it('INT-R1-19: a 99 responde errno 0 SEM o item na lista do que deu certo — a pausa não vira "aplicado"; tenta de novo com a mesma linha', async () => {
    const l = await loja({ lojas: 1 });
    const p = await produto(l);
    const original = food99.situacaoDosItens;
    try {
      for (const resposta of [
        { errno: 0, errmsg: 'ok', sucesso: [] as string[], falha: [] as string[] }, // sem o resultado do item
        { errno: 0, errmsg: 'ok', sucesso: ['OUTRO'], falha: [] as string[] }, // só outro item
      ]) {
        food99.situacaoDosItens = (async (ig: any, ids: string[], status: 1 | 2) => {
          chamadas.push({ tipo: 'situacao', ig: ig.id, corpo: { ids, status } });
          return resposta;
        }) as any;
        await q(`update food99_envio set situacao = 'feito' where tenant_id = $1`, [l.t]);
        await q(`update produto set canais_pausados = case when jsonb_exists(canais_pausados, '99food') then '[]'::jsonb else '["99food"]'::jsonb end where id = $1`, [p]);
        await despachar(l);
        const [f] = (await fila(l.t)).filter((x: any) => x.tipo === 'status_item');
        // Antes: 'feito' + 'aplicado' — o Regem contava a pausa como feita sem a 99 dizer.
        expect([f.situacao, f.adiado]).toEqual(['pendente', true]);
        expect(f.resultado).not.toBe('aplicado');
      }
      // Com o código na lista do que deu certo: aplicado.
      food99.situacaoDosItens = original;
      await q(`update food99_envio set proxima_em = now() where tenant_id = $1`, [l.t]);
      await despachar(l);
      const [f] = (await fila(l.t)).filter((x: any) => x.tipo === 'status_item');
      expect([f.situacao, f.resultado]).toEqual(['feito', 'aplicado']);
    } finally {
      food99.situacaoDosItens = original;
    }
  });

  it('INT-R2-07: duas instâncias — o nome e o preço (R$ 25 → R$ 34) ao mesmo tempo: o corpo final na 99 tem os dois, nas duas ordens', async () => {
    const esperar = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    // Uma 99 falsa COM ESTADO, de cada empresa: o item como está lá; o `updateItem` troca o item inteiro (doc 1967).
    const montar = (estado: { item: any }, corpos: { quem: string; corpo: any }[], o: { atrasar: string | null; portao?: Promise<void>; leu?: () => void }) => {
      const instancia = (quem: string) => {
        const f = new Food99Service(db, null as any);
        f.itensDoCardapio = (async () => {
          const foto = new Map([[String(estado.item.app_item_id), { ...estado.item }]]); // o que a 99 tem AGORA
          if (quem === 'A') o.leu?.();
          // Na corrida: a leitura do A espera a do B (no código novo, o B nem reserva — o teste abre o portão).
          if (o.portao) await Promise.race([o.portao, esperar(3_000)]);
          return { errno: 0, errmsg: 'ok', itens: foto, grupos: [] };
        }) as any;
        f.atualizarItem = (async (_ig: any, corpo: any) => {
          if (o.atrasar === quem) await esperar(250); // quem chega por último à 99
          corpos.push({ quem, corpo });
          estado.item = { ...corpo };
          return { errno: 0, errmsg: 'ok' };
        }) as any;
        return new Food99CatalogoEnvioService(db, auditoria, f);
      };
      return { A: instancia('A'), B: instancia('B') };
    };
    const item = { app_item_id: '2051', item_name: 'X-Bacon', price: 2500, status: 1, is_sold_separately: true };
    const drenar = async (s: Food99CatalogoEnvioService, t: string) => {
      for (let i = 0; i < 5; i++) {
        const r = await s.processar({ tenantIds: [t] });
        if (!r.enviados && !r.adiados && !r.dispensados) return;
      }
    };

    // Controle em SÉRIE: as duas mudanças e um despacho só — o corpo final leva os dois.
    {
      const l = await loja({ lojas: 1 });
      const p = await produto(l, { nome: 'X-Bacon', preco_99: 25 });
      await q(`delete from food99_envio where tenant_id = $1`, [l.t]); // já publicado: R$ 25 lá
      const estado = { item: { ...item } };
      const corpos: { quem: string; corpo: any }[] = [];
      const { A } = montar(estado, corpos, { atrasar: null });
      await q(`update produto set preco_99 = 34 where id = $1`, [p]);
      await q(`update produto set nome = 'X-Bacon Grande' where id = $1`, [p]);
      await drenar(A, l.t);
      expect(estado.item).toMatchObject({ item_name: 'X-Bacon Grande', price: 3400 });
    }

    // A CORRIDA, nas duas ordens: o A reserva o preço e lê o cardápio; o nome muda; o B reserva o nome e lê. Antes: os dois
    // liam R$ 25 / "X-Bacon" e o último a chegar desfazia o outro — o nome devolvia o R$ 25 (preço primeiro) ou o preço
    // devolvia o "X-Bacon" (nome primeiro), com as duas linhas "aplicado". As duas ordens rodam e são conferidas juntas.
    const finais: unknown[] = [];
    for (const ordem of ['preco-primeiro', 'nome-primeiro'] as const) {
      const l = await loja({ lojas: 1 });
      const p = await produto(l, { nome: 'X-Bacon', preco_99: 25 });
      await q(`delete from food99_envio where tenant_id = $1`, [l.t]);
      const estado = { item: { ...item } };
      const corpos: { quem: string; corpo: any }[] = [];
      let abrir!: () => void;
      const portao = new Promise<void>((r) => (abrir = r));
      let leu!: () => void;
      const aLeu = new Promise<void>((r) => (leu = r));
      // Quem chega por último: o B (o nome) quando o preço vai primeiro; o A (o preço) quando o nome vai primeiro.
      const { A, B } = montar(estado, corpos, { atrasar: ordem === 'preco-primeiro' ? 'B' : 'A', portao, leu });
      await q(`update produto set preco_99 = 34 where id = $1`, [p]);
      const emA = A.processar({ tenantIds: [l.t] });
      await aLeu; // o A reservou o preço e está lendo o cardápio da 99
      await q(`update produto set nome = 'X-Bacon Grande' where id = $1`, [p]);
      const emB = B.processar({ tenantIds: [l.t] });
      // No código antigo o B reserva o nome e lê (parado no portão, com o A); no novo volta sem reservar — a loja está com o A.
      await Promise.race([emB, esperar(500)]);
      abrir();
      await Promise.all([emA, emB]);
      await drenar(A, l.t); // o que ficou na fila sai depois, com o cardápio relido
      // O CORPO FINAL que a 99 recebeu (V20/ERR-344) e as duas linhas aplicadas.
      const ultimo = corpos[corpos.length - 1]?.corpo ?? {};
      finais.push({
        ordem,
        naNoventaENove: [estado.item.item_name, estado.item.price],
        ultimoCorpo: [ultimo.item_name, ultimo.price],
        fila: (await fila(l.t)).map((x: any) => [x.tipo, x.situacao, x.resultado]),
      });
    }
    const certo = (ordem: string) => ({
      ordem,
      naNoventaENove: ['X-Bacon Grande', 3400],
      ultimoCorpo: ['X-Bacon Grande', 3400],
      fila: [
        ['cadastro_item', 'feito', 'aplicado'],
        ['preco_item', 'feito', 'aplicado'],
      ],
    });
    expect(finais).toEqual([certo('preco-primeiro'), certo('nome-primeiro')]);
  });

  // ── INT-R4-05 (auditoria de Integrações R4): a reserva vence no meio do lote; a exportação da tela concorre ────────────
  // Uma 99 falsa COM ESTADO (por código), duas instâncias da fila (A e B) e a exportação. O "tempo passando" no lote longo
  // é simulado no banco: cada chamada do A recua o `reservado_ate` das linhas dele pelo tempo que a chamada "levou".
  const SEGUNDOS_POR_CHAMADA = 7.32; // 17 × 7,32 = 124,44 s (o auditor: 124,456 s, cada chamada abaixo de 10 s)
  async function cenarioDaPosse() {
    const l = await loja({ lojas: 1 });
    const ig = l.igs[0];
    const x = await produto(l, { nome: 'X-Bacon', preco_99: 25 });
    const intermediarios: string[] = [];
    for (let n = 1; n <= 17; n++) intermediarios.push(await produto(l, { nome: `Item ${n}`, codigo: String(3000 + n), preco_99: 10 }));
    await q(`delete from food99_envio where tenant_id = $1`, [l.t]); // já publicado: R$ 25 lá
    const estado = new Map<string, any>([['2051', { app_item_id: '2051', item_name: 'X-Bacon', price: 2500, status: 1, is_sold_separately: true }]]);
    for (let n = 1; n <= 17; n++) {
      const c = String(3000 + n);
      estado.set(c, { app_item_id: c, item_name: `Item ${n}`, price: 1000, status: 1, is_sold_separately: true });
    }
    const corpos: { quem: string; corpo: any }[] = [];
    const instancia = (quem: string, durante?: (n: number) => Promise<void>) => {
      const f = new Food99Service(db, null as any);
      let n = 0;
      f.itensDoCardapio = (async () => ({
        errno: 0,
        errmsg: 'ok',
        itens: new Map([...estado].map(([k, v]) => [k, { ...v }])), // o que a 99 tem AGORA
        grupos: [],
      })) as any;
      f.atualizarItem = (async (_ig: any, corpo: any) => {
        n++;
        if (durante) await durante(n);
        corpos.push({ quem, corpo }); // a chamada CHEGA à 99 ao fim
        estado.set(String(corpo.app_item_id), { ...corpo });
        return { errno: 0, errmsg: 'ok' };
      }) as any;
      return new Food99CatalogoEnvioService(db, auditoria, f);
    };
    // A ordem do lote (por id): os 17 intermediários, depois o nome do X; o preço do X (marcado no meio) por último.
    const prefixo = randomBytes(4).toString('hex');
    const ordenar = async (ref: string, tipo: string, sufixo: string) =>
      q(`update food99_envio set id = $1 where tenant_id = $2 and ref_id = $3 and tipo = $4`, [`${prefixo}-${sufixo}`, l.t, ref, tipo]);
    for (let n = 1; n <= 17; n++) await q(`update produto set preco_99 = 12 where id = $1`, [intermediarios[n - 1]]);
    await q(`update produto set nome = 'X-Bacon Grande' where id = $1`, [x]);
    for (let n = 1; n <= 17; n++) await ordenar(intermediarios[n - 1], 'preco_item', `0000-4000-8000-${String(n).padStart(12, '0')}`);
    await ordenar(x, 'cadastro_item', '0000-4000-8000-000000000018');
    const mudarPrecoDoX = async () => {
      await q(`update produto set preco_99 = 34 where id = $1`, [x]);
      await ordenar(x, 'preco_item', 'ffff-4fff-8fff-ffffffffffff');
    };
    const passarTempo = (segundos: number) =>
      q(`update food99_envio set reservado_ate = reservado_ate - make_interval(secs => $2) where integracao_id = $1 and situacao = 'enviando'`, [ig, segundos]);
    const drenar = async (s: Food99CatalogoEnvioService) => {
      for (let i = 0; i < 6; i++) {
        await q(`update food99_envio set proxima_em = now() where tenant_id = $1 and situacao = 'pendente'`, [l.t]);
        const r = await s.processar({ tenantIds: [l.t] });
        if (!r.enviados && !r.adiados && !r.dispensados) return;
      }
    };
    const situacoes = async () => [...new Set((await fila(l.t)).map((f: any) => `${f.situacao}/${f.resultado}`))];
    return { l, ig, x, estado, corpos, instancia, mudarPrecoDoX, passarTempo, drenar, situacoes };
  }

  it('INT-R4-05: lote longo (124,44 s, 17 intermediários, cada chamada < 10 s) — a posse renovada; a outra instância não pega a loja; a 99 fica com R$ 34', async () => {
    const c = await cenarioDaPosse();
    let deB: any = null;
    const B = c.instancia('B');
    const A = c.instancia('A', async (n) => {
      if (n === 1) await c.mudarPrecoDoX(); // o preço muda depois de o A ler o cardápio (R$ 25)
      await c.passarTempo(SEGUNDOS_POR_CHAMADA);
      // Na 17ª chamada o lote passou de 2 min: antes a reserva do A tinha vencido e o B pegava o que faltava da loja.
      if (n === 17) deB = await B.processar({ tenantIds: [c.l.t] });
    });
    const r = await A.processar({ tenantIds: [c.l.t] });
    // Antes: o B mandava o nome e o R$ 34; o A mandava depois o nome com o R$ 25 do cardápio lido no começo.
    expect(deB).toEqual({ enviados: 0, dispensados: 0, adiados: 0, desistidos: 0 });
    expect(r).toEqual({ enviados: 18, dispensados: 0, adiados: 0, desistidos: 0 });
    await c.drenar(A); // o preço do X (marcado no meio) sai na volta seguinte, com o cardápio relido
    expect([c.estado.get('2051').item_name, c.estado.get('2051').price]).toEqual(['X-Bacon Grande', 3400]);
    expect(c.corpos.filter((k) => k.quem === 'B')).toEqual([]);
    expect(await c.situacoes()).toEqual(['feito/aplicado']);
    // Controle em série (sem tempo passando): o mesmo final.
    const s = await cenarioDaPosse();
    const So = s.instancia('A', async (n) => {
      if (n === 1) await s.mudarPrecoDoX();
    });
    await So.processar({ tenantIds: [s.l.t] });
    await s.drenar(So);
    expect([s.estado.get('2051').item_name, s.estado.get('2051').price]).toEqual(['X-Bacon Grande', 3400]);
  });

  it('INT-R4-05: o processo PARA mais que o prazo (a posse vence de verdade) — o B manda o resto; o A não manda mais à loja e o item incerto volta à fila', async () => {
    const c = await cenarioDaPosse();
    let deB: any = null;
    const B = c.instancia('B');
    const A = c.instancia('A', async (n) => {
      if (n === 1) await c.mudarPrecoDoX();
      if (n === 5) {
        await c.passarTempo(125); // a 5ª chamada "parou" 125 s: a reserva vence e o B pega a loja
        deB = await B.processar({ tenantIds: [c.l.t] });
      }
    });
    await A.processar({ tenantIds: [c.l.t] });
    // O B pegou as linhas que faltavam (a 5ª, em voo, até o nome e o preço do X).
    expect(deB.enviados).toBe(15);
    // O A não manda mais nada à loja depois de perder a posse (antes: mandava o nome do X com o R$ 25).
    expect(c.corpos.filter((k) => k.quem === 'A').map((k) => k.corpo.app_item_id)).toEqual(['3001', '3002', '3003', '3004', '3005']);
    // A 5ª (resultado incerto: chegou à 99 sem o A ser mais o dono) volta à fila e sai de novo.
    expect((await fila(c.l.t)).filter((f: any) => f.situacao === 'pendente').length).toBe(1);
    await c.drenar(B);
    expect([c.estado.get('2051').item_name, c.estado.get('2051').price]).toEqual(['X-Bacon Grande', 3400]);
    expect(c.estado.get('3005').price).toBe(1200);
    expect(await c.situacoes()).toEqual(['feito/aplicado']);
  });

  it('INT-R4-05: a exportação da tela termina DEPOIS da fila — a mesma posse por loja: a fila espera, o R$ 34 sai depois do upload', async () => {
    const l = await loja({ lojas: 1 });
    const x = await produto(l, { nome: 'X-Bacon', preco_99: 25 });
    await q(`delete from food99_envio where tenant_id = $1`, [l.t]);
    const estado = new Map<string, any>([['2051', { app_item_id: '2051', item_name: 'X-Bacon', price: 2500, status: 1, is_sold_separately: true }]]);
    const eventos: string[] = [];
    const filaF = new Food99Service(db, null as any);
    filaF.itensDoCardapio = (async () => ({ errno: 0, errmsg: 'ok', itens: new Map([...estado].map(([k, v]) => [k, { ...v }])), grupos: [] })) as any;
    filaF.atualizarItem = (async (_ig: any, corpo: any) => {
      eventos.push(`fila:${corpo.app_item_id}:${corpo.price}`);
      estado.set(String(corpo.app_item_id), { ...corpo });
      return { errno: 0, errmsg: 'ok' };
    }) as any;
    const Q = new Food99CatalogoEnvioService(db, auditoria, filaF);
    const entrega = Object.create(DeliveryService.prototype);
    entrega.db = db;
    const svc = new Food99Service(db, entrega);
    let daFila: any = null;
    const original = global.fetch;
    global.fetch = (async (url: any, init: any) => {
      const corpo = JSON.parse(String(init?.body ?? '{}'));
      if (String(url).includes('/item/item/upload')) {
        // Enquanto o upload (lido a R$ 25) está a caminho: o preço muda para R$ 34 e a fila roda.
        await q(`update produto set preco_99 = 34 where id = $1`, [x]);
        daFila = await Q.processar({ tenantIds: [l.t] });
        for (const it of corpo.items) estado.set(String(it.app_item_id), { ...estado.get(String(it.app_item_id)), ...it }); // o upload CHEGA
        eventos.push(`upload:${corpo.items.map((it: any) => `${it.app_item_id}:${it.price}`).join(',')}`);
      }
      return new Response(JSON.stringify({ errno: 0, errmsg: 'ok', data: { success: corpo.app_item_ids ?? [], failed: [] } }), { status: 200 });
    }) as typeof fetch;
    try {
      const r = await svc.exportarCatalogo(l.t);
      expect(r).toMatchObject({ produtos: 1 });
    } finally {
      global.fetch = original;
    }
    // Antes: a fila mandava o R$ 34 ("aplicado") e o upload chegava depois com o R$ 25 — a 99 ficava com R$ 25.
    expect(daFila).toEqual({ enviados: 0, dispensados: 0, adiados: 0, desistidos: 0 });
    expect((await fila(l.t)).map((f: any) => [f.tipo, f.situacao])).toEqual([['preco_item', 'pendente']]);
    // Solta a posse: a fila manda o R$ 34 depois do upload.
    await Q.processar({ tenantIds: [l.t] });
    expect(eventos).toEqual(['upload:2051:2500', 'fila:2051:3400']);
    expect(estado.get('2051').price).toBe(3400);
    expect((await fila(l.t)).map((f: any) => [f.tipo, f.situacao, f.resultado])).toEqual([['preco_item', 'feito', 'aplicado']]);
    expect((await q(`select config ? 'exportacao99' as tem from integracao where id = $1`, [l.igs[0]]))[0].tem).toBe(false);
  });

  it('INT-R4-05: a exportação espera o lote da fila que está saindo (e responde 409 se a loja não libera)', async () => {
    const l = await loja({ lojas: 1 });
    const ps: string[] = [];
    for (const [i, c] of ['2051', '2052', '2053'].entries()) ps.push(await produto(l, { nome: `Lanche ${i}`, codigo: c, preco_99: 20 }));
    await q(`delete from food99_envio where tenant_id = $1`, [l.t]);
    const estado = new Map<string, any>(['2051', '2052', '2053'].map((c) => [c, { app_item_id: c, item_name: c, price: 2000, status: 1, is_sold_separately: true }]));
    const eventos: string[] = [];
    let comecou!: () => void;
    const filaComecou = new Promise<void>((r) => (comecou = r));
    const filaF = new Food99Service(db, null as any);
    filaF.itensDoCardapio = (async () => ({ errno: 0, errmsg: 'ok', itens: new Map([...estado].map(([k, v]) => [k, { ...v }])), grupos: [] })) as any;
    filaF.atualizarItem = (async (_ig: any, corpo: any) => {
      comecou();
      await new Promise((r) => setTimeout(r, 300));
      eventos.push(`fila:${corpo.app_item_id}`);
      estado.set(String(corpo.app_item_id), { ...corpo });
      return { errno: 0, errmsg: 'ok' };
    }) as any;
    const Q = new Food99CatalogoEnvioService(db, auditoria, filaF);
    for (const p of ps) await q(`update produto set preco_99 = 22 where id = $1`, [p]);
    const entrega = Object.create(DeliveryService.prototype);
    entrega.db = db;
    const svc = new Food99Service(db, entrega);
    const original = global.fetch;
    global.fetch = (async (url: any, init: any) => {
      const corpo = JSON.parse(String(init?.body ?? '{}'));
      if (String(url).includes('/item/item/upload')) eventos.push('upload');
      return new Response(JSON.stringify({ errno: 0, errmsg: 'ok', data: { success: corpo.app_item_ids ?? [], failed: [] } }), { status: 200 });
    }) as typeof fetch;
    try {
      const lote = Q.processar({ tenantIds: [l.t] });
      await filaComecou; // a fila reservou a loja e está mandando
      await svc.exportarCatalogo(l.t);
      await lote;
      // Antes: o upload saía no meio do lote da fila (que ainda mandaria itens montados do cardápio lido antes). A ordem
      // entre os três da fila segue o id da linha; o upload vem depois de TODOS.
      expect([[...eventos.slice(0, 3)].sort(), eventos[3], eventos.length]).toEqual([['fila:2051', 'fila:2052', 'fila:2053'], 'upload', 4]);

      // A loja que não libera no prazo: 409 com a frase, sem chamar a 99.
      await q(`update food99_envio set situacao = 'enviando', reservado_ate = now() + interval '1 minute' where tenant_id = $1`, [l.t]);
      eventos.length = 0;
      await expect(pegarPosseDaExportacao(db, l.igs[0], { esperarMs: 400, intervaloMs: 100 })).rejects.toThrow(/recebendo as mudanças do cardápio agora/);
      expect(eventos).toEqual([]);
    } finally {
      global.fetch = original;
      await q(`update food99_envio set situacao = 'feito', reservado_ate = null where tenant_id = $1`, [l.t]);
    }
  });

  it('INT-R4-05 (2ª parte): o envio do preço fica SEM RESPOSTA e a 99 o aplica depois; outro envio da mesma loja — nada se desfaz', async () => {
    const l = await loja({ lojas: 1 });
    const x = await produto(l, { nome: 'X-Bacon', preco_99: 25 });
    await q(`delete from food99_envio where tenant_id = $1`, [l.t]); // já publicado: R$ 25 lá
    const estado = new Map<string, any>([['2051', { app_item_id: '2051', item_name: 'X-Bacon', price: 2500, status: 1, is_sold_separately: true }]]);
    let atrasado: any = null; // o pedido que ficou sem resposta (a 99 o aplica depois)
    const instancia = (quem: string) => {
      const f = new Food99Service(db, null as any);
      f.itensDoCardapio = (async () => ({ errno: 0, errmsg: 'ok', itens: new Map([...estado].map(([k, v]) => [k, { ...v }])), grupos: [] })) as any;
      f.atualizarItem = (async (_ig: any, corpo: any) => {
        if (quem === 'A' && corpo.price === 3400 && !atrasado) {
          atrasado = { ...corpo };
          return { errno: -1, errmsg: null }; // tempo esgotado: o pedido saiu, a resposta não veio
        }
        estado.set(String(corpo.app_item_id), { ...corpo });
        return { errno: 0, errmsg: 'ok' };
      }) as any;
      return new Food99CatalogoEnvioService(db, auditoria, f);
    };
    const A = instancia('A');
    const B = instancia('B');
    // O preço (R$ 34) e o nome do mesmo item, nessa ordem no lote.
    const prefixo = randomBytes(4).toString('hex');
    await q(`update produto set preco_99 = 34 where id = $1`, [x]);
    await q(`update produto set nome = 'X-Bacon Grande' where id = $1`, [x]);
    await q(`update food99_envio set id = $1 where tenant_id = $2 and tipo = 'preco_item'`, [`${prefixo}-0000-4000-8000-000000000001`, l.t]);
    await q(`update food99_envio set id = $1 where tenant_id = $2 and tipo = 'cadastro_item'`, [`${prefixo}-0000-4000-8000-000000000002`, l.t]);

    await A.processar({ tenantIds: [l.t] });
    // Outro processo, logo depois (o que estava "tenta de novo" já poderia sair).
    await q(`update food99_envio set proxima_em = now() where tenant_id = $1 and situacao = 'pendente'`, [l.t]);
    const deB = await B.processar({ tenantIds: [l.t] });
    // A 99 aplica AGORA o pedido que ficou sem resposta (o item inteiro, montado do cardápio lido pelo A).
    estado.set('2051', { ...atrasado });
    // Passada a espera, a fila anda.
    await q(`update integracao set config = config - 'exportacao99' where tenant_id = $1`, [l.t]);
    for (let i = 0; i < 4; i++) {
      await q(`update food99_envio set proxima_em = now() where tenant_id = $1 and situacao = 'pendente'`, [l.t]);
      const r = await B.processar({ tenantIds: [l.t] });
      if (!r.enviados && !r.adiados && !r.dispensados) break;
    }
    // Antes: o A (ou o B) mandava o nome com o R$ 25 e o pedido sem resposta, chegando depois, devolvia o nome antigo — a
    // linha do nome "aplicado" e a 99 com "X-Bacon".
    expect(deB).toEqual({ enviados: 0, dispensados: 0, adiados: 0, desistidos: 0 });
    expect([estado.get('2051').item_name, estado.get('2051').price]).toEqual(['X-Bacon Grande', 3400]);
    expect([...new Set((await fila(l.t)).map((f: any) => `${f.tipo}:${f.situacao}/${f.resultado}`))].sort()).toEqual([
      'cadastro_item:feito/aplicado',
      'preco_item:feito/aplicado',
    ]);
  });

  it('o servidor da loja lê o último envio pela nuvem: a rota responde pela empresa do token', async () => {
    const l = await loja({ lojas: 1 });
    const p = await produto(l);
    await q(`update produto set preco_99 = 45 where id = $1`, [p]);
    await despachar(l);
    const ctrl = new Food99LojaController(db);
    const r = await ctrl.envios({ tenantId: l.t } as any, p);
    expect(r.tenantId).toBe(l.t);
    expect(r.envios).toEqual([expect.objectContaining({ oQue: 'preco', situacao: 'aplicado', depois: 45 })]);
    // Outra empresa não vê.
    expect((await ctrl.envios({ tenantId: (await loja({ lojas: 1 })).t } as any, p)).envios).toEqual([]);
    await expect(ctrl.envios({ tenantId: l.t } as any, 'x')).rejects.toThrow(/Informe o produto/);
  });

  // ── o COMPLEMENTO (R3 F3b, mig 404): a mesma fila, `alvo = 'opcao'` ─────────────────────────────────────────────
  const GRUPOS_DA_99 = [
    { app_modifier_group_id: 'mg1', modifier_group_name: 'Adicionais', is_required: 2, quantity_min_permitted: 0, quantity_max_permitted: 3, buy_mode: 1,
      app_mg_items: [{ app_item_id: 'A01', price: 500 }, { app_item_id: 'A02', price: 400 }] },
    { app_modifier_group_id: 'mg2', modifier_group_name: 'Adicionais da batata', is_required: 2, quantity_min_permitted: 0, quantity_max_permitted: 2, buy_mode: 0,
      app_mg_items: [{ app_item_id: 'A02', price: 350 }, { app_item_id: 'A01', price: 450 }] },
    { app_modifier_group_id: 'mg3', modifier_group_name: 'Molhos', is_required: 1, quantity_min_permitted: 1, quantity_max_permitted: 1, buy_mode: 0,
      app_mg_items: [{ app_item_id: 'M01', price: 0 }] },
  ];
  const opcao = async (l: Loja, codigo = 'A01') =>
    (await q(`insert into opcao (tenant_id, nome, codigo_pdv) values ($1, 'Bacon extra', $2) returning id`, [l.t, codigo]))[0].id as string;

  it('R3 G3 — a foto do complemento: o "cadastro" da opção é a foto (head_img no updateItem do item da 99); local e sem foto não vão', async () => {
    const l = await loja({ lojas: 1 });
    const o = await opcao(l);
    const ITEM_A01 = { app_item_id: 'A01', item_name: 'Bacon extra da 99', price: 500, status: 1, is_sold_separately: false };
    cardapio[l.igs[0]] = [ITEM_A01];
    const url = 'https://projeto.supabase.co/storage/v1/object/public/midia/t/bacon.jpg';
    await q(`update opcao set imagem_ref = $2 where id = $1`, [o, url]);
    await q(`delete from food99_envio where tenant_id = $1`, [l.t]);
    await q(`select food99_marcar_opcao($1::uuid, 'cadastro_item', $2::uuid)`, [l.t, o]);
    expect((await q(`select tipo, alvo, situacao from food99_envio where ref_id = $1`, [o]))).toEqual([{ tipo: 'cadastro_item', alvo: 'opcao', situacao: 'pendente' }]);
    await despachar(l);
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0].corpo).toEqual(itemParaAtualizar(ITEM_A01, { foto: url }));
    // O complemento continua só complemento na 99 (is_sold_separately como lá) e o nome de lá fica.
    expect(chamadas[0].corpo).toMatchObject({ head_img: url, item_name: 'Bacon extra da 99', is_sold_separately: false });
    const [f] = await q(`select resultado, resposta from food99_envio where ref_id = $1`, [o]);
    expect(f).toMatchObject({ resultado: 'aplicado', resposta: { foto: true } });
    // A foto só local e o complemento sem foto: não vão, com o motivo.
    chamadas = [];
    await q(`update opcao set imagem_ref = '/api/v1/publico/midia/t/b.jpg' where id = $1`, [o]);
    await q(`select food99_marcar_opcao($1::uuid, 'cadastro_item', $2::uuid)`, [l.t, o]);
    expect(await despachar(l)).toMatchObject({ dispensados: 1 });
    expect((await q(`select resposta from food99_envio where ref_id = $1`, [o]))[0].resposta.motivo).toMatch(/ainda está só no servidor da loja/);
    await q(`update opcao set imagem_ref = 'https://projeto.supabase.co/storage/v1/object/public/midia/t/b.gif' where id = $1`, [o]);
    await q(`select food99_marcar_opcao($1::uuid, 'cadastro_item', $2::uuid)`, [l.t, o]);
    expect(await despachar(l)).toMatchObject({ dispensados: 1 });
    expect((await q(`select resposta from food99_envio where ref_id = $1`, [o]))[0].resposta.motivo).toMatch(/JPG ou PNG, e esta é GIF/);
    await q(`update opcao set imagem_ref = null where id = $1`, [o]);
    await q(`select food99_marcar_opcao($1::uuid, 'cadastro_item', $2::uuid)`, [l.t, o]);
    expect(await despachar(l)).toMatchObject({ dispensados: 1 });
    expect((await q(`select resposta from food99_envio where ref_id = $1`, [o]))[0].resposta.motivo).toBe('o complemento não tem foto no Regem');
    expect(chamadas).toHaveLength(0);
  });

  it('complemento: o preço na 99 vai a CADA grupo da 99 que o tem, com o grupo inteiro e só o preço dele trocado', async () => {
    const l = await loja({ lojas: 1 });
    gruposDa99[l.igs[0]] = GRUPOS_DA_99;
    const o = await opcao(l);
    await q(`update opcao set preco_99 = 5.5 where id = $1`, [o]);
    expect((await q(`select tipo, alvo, situacao from food99_envio where ref_id = $1`, [o]))).toEqual([{ tipo: 'preco_item', alvo: 'opcao', situacao: 'pendente' }]);
    expect(await despachar(l)).toMatchObject({ enviados: 1 });
    expect(chamadas.map((c) => c.tipo)).toEqual(['grupo', 'grupo']);
    expect(chamadas.map((c) => c.corpo)).toEqual([grupoParaAtualizar(GRUPOS_DA_99[0], 'A01', 550), grupoParaAtualizar(GRUPOS_DA_99[1], 'A01', 550)]);
    expect(chamadas[0].corpo.app_mg_items).toEqual([{ app_item_id: 'A01', price: 550 }, { app_item_id: 'A02', price: 400 }]); // a outra opção fica
    const linha = (await q(`select resultado, resposta from food99_envio where ref_id = $1`, [o]))[0];
    expect(linha).toMatchObject({ resultado: 'aplicado', resposta: { grupos: 2, antes: 5, depois: 5.5 } });
    expect(auditados.find((a) => a.acao === 'enviou_a_99')).toMatchObject({ entidadeTipo: 'opcao', entidadeId: o, detalhe: { chamada: 'updateModifierGroup', grupos: 2, preco: 550 } });
    // Zero vale (o complemento grátis lá).
    chamadas = [];
    await q(`update opcao set preco_99 = 0 where id = $1`, [o]);
    await despachar(l);
    expect(chamadas.map((c) => c.corpo.app_mg_items.find((it: any) => it.app_item_id === 'A01').price)).toEqual([0, 0]);
  });

  it('complemento: pausa na 99 e "Em falta" pelo updateItemStatus; o que a 99 não tem em grupo nenhum = "não encontrado"', async () => {
    const l = await loja({ lojas: 1 });
    gruposDa99[l.igs[0]] = GRUPOS_DA_99;
    cardapio[l.igs[0]] = [{ ...ITEM_DA_99 }, { app_item_id: 'A01', item_name: 'Bacon extra', price: 500, status: 1, is_sold_separately: false }];
    const o = await opcao(l);
    // Só no Regem e só no iFood: nada vai à 99.
    await q(`update opcao set canais_pausados = '["regem","ifood"]'::jsonb where id = $1`, [o]);
    expect(await q(`select 1 from food99_envio where ref_id = $1`, [o])).toHaveLength(0);
    await q(`update opcao set canais_pausados = '["regem","ifood","99food"]'::jsonb where id = $1`, [o]);
    await despachar(l);
    expect(chamadas).toEqual([{ tipo: 'situacao', ig: l.igs[0], corpo: { ids: ['A01'], status: 2 } }]);
    chamadas = [];
    await q(`update opcao set canais_pausados = '[]'::jsonb where id = $1`, [o]);
    await despachar(l);
    await q(`update opcao set esgotado = true where id = $1`, [o]);
    await despachar(l);
    expect(chamadas.map((c) => c.corpo.status)).toEqual([1, 2]);
    // Fora de qualquer grupo da 99: não encontrado, sem chamar.
    const outra = await opcao(l, 'Z99');
    chamadas = [];
    await q(`update opcao set preco_99 = 3 where id = $1`, [outra]);
    await despachar(l);
    expect(chamadas).toHaveLength(0);
    expect((await q(`select resultado, resposta from food99_envio where ref_id = $1`, [outra]))[0]).toMatchObject({
      resultado: 'nao_encontrado',
      resposta: { frase: expect.stringMatching(/não tem o complemento com o código Z99 em nenhum grupo/) },
    });
    // Sem o direito: nada entra na fila.
    const sem = await loja({ lojas: 1, direito: false });
    const o2 = await opcao(sem);
    await q(`update opcao set preco_99 = 4, canais_pausados = '["99food"]'::jsonb where id = $1`, [o2]);
    expect(await q(`select 1 from food99_envio where ref_id = $1`, [o2])).toHaveLength(0);
  });

  it('complemento: um grupo recusa e o outro aceita = "aplicado em parte"; a 99 fora adia o envio inteiro', async () => {
    const l = await loja({ lojas: 1 });
    gruposDa99[l.igs[0]] = GRUPOS_DA_99;
    const o = await opcao(l);
    respostaDoGrupo = (corpo) => (corpo.app_modifier_group_id === 'mg2' ? { errno: 10002, errmsg: 'Parameter error.' } : { errno: 0, errmsg: 'ok' });
    await q(`update opcao set preco_99 = 6 where id = $1`, [o]);
    await despachar(l);
    expect((await q(`select resultado, resposta from food99_envio where ref_id = $1`, [o]))[0]).toMatchObject({
      resultado: 'parcial',
      resposta: { frase: expect.stringMatching(/aplicou o preço em 1 de 2 grupos/) },
    });
    respostaDoGrupo = () => ({ errno: -1, errmsg: null });
    await q(`update opcao set preco_99 = 7 where id = $1`, [o]);
    expect(await despachar(l)).toMatchObject({ adiados: 1 });
    expect((await q(`select situacao, tentativas from food99_envio where ref_id = $1`, [o]))[0]).toMatchObject({ situacao: 'pendente', tentativas: 1 });
    // A tela lê o "último envio à 99" do complemento pela mesma leitura.
    expect((await enviosDa99(db, l.t, o))[0]).toMatchObject({ oQue: 'preco', situacao: 'na_fila' });
  });

  it('console da distribuição: ligar exige os servidores de loja na versão da mig 401; o painel mostra os envios', async () => {
    const l = await loja({ lojas: 1, direito: false });
    const console_ = new PrecosNa99Service(db, auditoria);
    const eq = (
      await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token) values ($1, $2, 'servidor_local', 'Servidor da loja', $3) returning id`, [
        l.t,
        l.lojas[0],
        `teste-${randomBytes(12).toString('hex')}`,
      ])
    )[0].id;
    await q(`insert into edge_status (equipamento_id, tenant_id, unidade_id, versao) values ($1, $2, $3, '1.30.12')`, [eq, l.t, l.lojas[0]]);
    // A credencial do totem (GoGeM) nunca informa versão e não é servidor de loja: não trava nem aparece (V33, ERR-1234).
    await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, integrador) values ($1, $2, 'servidor_local', 'Credencial do totem', $3, 'gogem')`, [
      l.t,
      l.lojas[0],
      `teste-${randomBytes(12).toString('hex')}`,
    ]);
    await expect(console_.liberacao({ tenantId: l.t, ligar: true }, { nome: 'Teste' })).rejects.toThrow(/precisa estar na 1\.30\.13/);
    await q(`update edge_status set versao = '1.30.13' where equipamento_id = $1`, [eq]);
    expect(await console_.liberacao({ tenantId: l.t, ligar: true }, { nome: 'Teste' })).toEqual({ tenantId: l.t, liberado: true });
    expect(auditados.some((a) => a.acao === 'ligou_precos_na_99')).toBe(true);
    await q(`update produto set preco_99 = 46 where id = $1`, [await produto(l)]);
    const painel = await console_.painel(l.t);
    expect(painel).toMatchObject({ liberado: true, versaoMinima: '1.30.13', com99: true });
    expect(painel.servidores.map((s: any) => [s.nome, s.pronto])).toEqual([['Servidor da loja', true]]);
    expect(painel.envios).toEqual([expect.objectContaining({ tipo: 'preco_item', situacao: 'pendente', codigo: '2051', loja: 'Loja 1' })]);
    await expect(console_.liberacao({ tenantId: l.t, ligar: 'sim' }, {})).rejects.toThrow(/Informe "ligar"/);
  });
});
