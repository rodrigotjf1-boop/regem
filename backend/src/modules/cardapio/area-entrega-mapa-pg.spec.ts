import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { codigoDoDia } from '../../common/numero-do-dia.teste-spec';
import { CashbackService } from '../cashback/cashback.service';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { CardapioService } from './cardapio.service';
import { esquecerBuscasDoMapa, relogioDaBusca } from '../../common/geocode';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ÁREA DE ENTREGA DESENHADA NO MAPA (mig 425; protótipo aprovado em 15/11/2026) — contra Postgres (TEST_PG_URL), pelas portas
// de verdade: `setAreas`/`listarAreas` (a tela), `setConfig` (ligar o modo), `menu` (o checkout) e `receberPedido` (o pedido).
// Sem OSRM e sem geocodificar pela rede: o endereço vem com lat/lng.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('area-entrega-mapa-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const L = [-22.8436, -43.2784];
const em = (dLat: number, dLng: number) => ({ lat: L[0] + dLat, lng: L[1] + dLng });
// Já com 6 casas, como o serviço grava (`conferirAreas`).
const seis = (n: number) => Math.round(n * 1e6) / 1e6;
const canto = (dLat: number, dLng: number): [number, number] => [seis(L[0] + dLat), seis(L[1] + dLng)];
const PENHA = [canto(0.006, -0.008), canto(0.007, 0.006), canto(-0.002, 0.009), canto(-0.007, 0.003), canto(-0.005, -0.008)];
const OLARIA = [canto(0.013, -0.018), canto(0.016, 0.004), canto(0.004, 0.02), canto(-0.012, 0.016), canto(-0.014, -0.006), canto(-0.004, -0.02)];
// O contorno de um bairro (um quadrado de 2 × `meio` graus de lado) em volta de um ponto, como o mapa manda: GeoJSON, [lng, lat].
// Desde 22/12/2026 a área pelo bairro só vale com o bairro INTEIRO nas áreas — o mapa falso manda o contorno junto.
const bairroEm = (c: { lat: number; lng: number }, meio = 0.0005) => ({
  type: 'Polygon',
  coordinates: [
    [
      [c.lng - meio, c.lat - meio],
      [c.lng + meio, c.lat - meio],
      [c.lng + meio, c.lat + meio],
      [c.lng - meio, c.lat + meio],
      [c.lng - meio, c.lat - meio],
    ],
  ],
});

descrever('área de entrega desenhada no mapa (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const auditados: any[] = [];
  const auditoria = { registrar: async (e: any) => void auditados.push(e) } as any;
  const eventos = { emit: () => true } as any;
  const fiscal = new FiscalService(db, auditoria);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, fiscal, {} as any);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const codigoNovo = codigoDoDia();
  const delivery = {
    ingest: async (tenantId: string, unidadeId: string | null, canal: string, n: any, x: any) =>
      (
        await q(
          `insert into pedido_externo (tenant_id, unidade_id, canal, client_ref, display_id, cliente_nome, cliente_telefone, tipo, endereco,
             endereco_rua, endereco_numero, endereco_bairro, itens, total, forma_pagamento, taxa_entrega, status)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,'novo') returning *`,
          [tenantId, unidadeId, canal, x.clientRef, codigoNovo(tenantId, n.displayId), n.cliente, n.clienteTelefone, n.tipo, n.endereco ?? null, x.enderecoRua ?? null,
            x.enderecoNumero ?? null, x.enderecoBairro ?? null, JSON.stringify(n.itens), n.total, n.formaPagamento, x.taxaEntrega ?? 0],
        )
      ).map((r: any) => ({ ...r, id: r.id, displayId: r.display_id, status: r.status, unidadeId: r.unidade_id }))[0],
    aceitar: async (_t: string, _u: any, id: string) => q(`update pedido_externo set status = 'confirmado' where id = $1`, [id]),
  } as any;
  const cardapio = new CardapioService(db, vendas, delivery, {} as any, new FidelidadeService(db), new CashbackService(db), eventos, {} as any, auditoria);
  const antes = { edge: process.env.EDGE_MODE, osrm: process.env.OSRM_URL, segredo: process.env.CLIENTE_TOKEN_SECRET };

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    delete process.env.OSRM_URL;
    if (!process.env.JWT_SECRET && !antes.segredo) process.env.CLIENTE_TOKEN_SECRET = `teste-${randomUUID()}`;
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
  });
  afterAll(async () => {
    if (antes.edge !== undefined) process.env.EDGE_MODE = antes.edge;
    if (antes.osrm !== undefined) process.env.OSRM_URL = antes.osrm;
    if (antes.segredo === undefined) delete process.env.CLIENTE_TOKEN_SECRET;
    else process.env.CLIENTE_TOKEN_SECRET = antes.segredo;
    if (empresas.length) {
      for (const t of ['impressao_job', 'producao_pedido', 'pedido_externo', 'lancamento_caixa', 'movimento_estoque', 'comanda',
        'cardapio_area_entrega', 'cardapio_bairro', 'cardapio_config', 'produto', 'categoria_produto', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  async function loja() {
    const t = (await q(`insert into empresa (nome) values ('teste area desenhada') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja de teste') returning id`, [t]))[0].id as string;
    const categoria = (await q(`insert into categoria_produto (tenant_id, nome) values ($1,'Categoria de teste') returning id`, [t]))[0].id as string;
    const lanche = (await q(
      `insert into produto (tenant_id, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque) values ($1,'Lanche de teste',$2,20,false,false) returning id`,
      [t, categoria],
    ))[0].id as string;
    const token = `tk-${randomUUID()}`;
    await q(
      `insert into cardapio_config (tenant_id, unidade_id, token, ativo, modo, area_modo, end_lat, end_lng, frete_gratis_acima)
       values ($1,$2,$3,true,'retirada','bairro',$4,$5,100)`,
      [t, u, token, L[0], L[1]],
    );
    return { t, u, token, lanche };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;
  const AREAS = [
    { nome: 'Penha', poligono: PENHA, taxa: 5, tempoMin: 25, tempoMax: 35, cor: '#0E7C66', ativo: true },
    { nome: 'Olaria', poligono: OLARIA, taxa: 7, tempoMin: 35, tempoMax: 45, pedidoMinimo: 30, freteGratisAcima: 50, ativo: true },
    { nome: 'Pausada', poligono: [canto(-0.03, 0.03), canto(-0.03, 0.04), canto(-0.04, 0.04)], taxa: 9, ativo: false },
  ];
  const ligarMapa = async (l: Loja) => {
    await cardapio.setAreas(l.t, l.u, AREAS, { id: null, perfil: 'presidente' });
    await cardapio.setConfig(l.t, l.u, { areaModo: 'mapa' });
  };
  const entrega = (l: Loja, ponto: { lat: number; lng: number }, qtd = 1) =>
    cardapio.receberPedido(l.token, {
      tipo: 'entrega', cliente: 'Cliente de teste', telefone: `55219${Math.floor(10000000 + Math.random() * 89999999)}`, rua: 'Rua de teste', numero: '10',
      formaPagamento: 'Pix', itens: [{ produtoId: l.lanche, quantidade: qtd } as any], ...ponto,
    } as any);
  const pedidos = (l: Loja) => q(`select taxa_entrega::float8 as taxa, endereco_bairro, total::float8 as total from pedido_externo where tenant_id = $1 order by criado_em`, [l.t]);

  it('salvar a lista: grava na ordem, normaliza, audita; uma área errada recusa sem gravar nada', async () => {
    const l = await loja();
    const salvas = await cardapio.setAreas(l.t, l.u, AREAS, { id: null, perfil: 'presidente' });
    expect(salvas.map((a) => [a.nome, a.ordem, a.taxa, a.ativo])).toEqual([
      ['Penha', 0, 5, true],
      ['Olaria', 1, 7, true],
      ['Pausada', 2, 9, false],
    ]);
    expect(salvas[0]).toMatchObject({ tempoMin: 25, tempoMax: 35, cor: '#0E7C66', pedidoMinimo: null });
    expect(salvas[1]).toMatchObject({ pedidoMinimo: 30, freteGratisAcima: 50 });
    expect(auditados.some((e) => e.acao === 'salvou_areas_entrega' && e.tenantId === l.t && e.detalhe.areas.length === 3)).toBe(true);
    // A troca da lista não deixa sobra; um erro na 2ª área recusa e a lista de antes fica.
    await cardapio.setAreas(l.t, l.u, [AREAS[1]]);
    expect((await cardapio.listarAreas(l.t)).map((a) => a.nome)).toEqual(['Olaria']);
    await expect(cardapio.setAreas(l.t, l.u, [AREAS[0], { nome: 'Ruim', poligono: [canto(0, 0)] }])).rejects.toThrow('A área "Ruim" precisa de pelo menos 3 cantos no mapa.');
    expect((await cardapio.listarAreas(l.t)).map((a) => a.nome)).toEqual(['Olaria']);
  });

  it('ligar o modo mapa exige uma área no ar; com o modo ligado, a lista não pode ficar sem área no ar', async () => {
    const l = await loja();
    await expect(cardapio.setConfig(l.t, l.u, { areaModo: 'mapa' })).rejects.toThrow('Desenhe e deixe no ar pelo menos uma área');
    await cardapio.setAreas(l.t, l.u, [{ ...AREAS[0], ativo: false }]);
    await expect(cardapio.setConfig(l.t, l.u, { areaModo: 'mapa' })).rejects.toThrow('Desenhe e deixe no ar pelo menos uma área');
    await ligarMapa(l);
    expect((await q(`select area_modo from cardapio_config where tenant_id = $1`, [l.t]))[0].area_modo).toBe('mapa');
    await expect(cardapio.setAreas(l.t, l.u, [{ ...AREAS[0], ativo: false }])).rejects.toThrow('deixe pelo menos uma área no ar');
    await expect(cardapio.setAreas(l.t, l.u, [])).rejects.toThrow('deixe pelo menos uma área no ar');
    expect((await cardapio.listarAreas(l.t)).length).toBe(3); // nada mudou
    // Os outros modos continuam: volta para bairro e distância.
    await cardapio.setConfig(l.t, l.u, { areaModo: 'raio' });
    await cardapio.setConfig(l.t, l.u, { areaModo: 'bairro' });
    expect((await q(`select area_modo from cardapio_config where tenant_id = $1`, [l.t]))[0].area_modo).toBe('bairro');
  });

  it('o pedido: dentro da área, a taxa e o nome dela; onde se cruzam, a de cima; fora, ou na pausada, recusado sem pedido', async () => {
    const l = await loja();
    await ligarMapa(l);
    await entrega(l, em(0.001, 0.001)); // dentro das duas: vale a Penha (ordem 0)
    await entrega(l, em(0.009, 0.012), 2); // só Olaria (2 lanches = R$ 40, acima do mínimo de 30)
    expect((await pedidos(l)).map((p) => [p.taxa, p.endereco_bairro])).toEqual([
      [5, 'Penha'],
      [7, 'Olaria'],
    ]);
    for (const ponto of [{ lat: -21.77, lng: -43.27 }, em(-0.035, 0.037)]) {
      await expect(entrega(l, ponto)).rejects.toMatchObject({ response: expect.objectContaining({ code: 'FORA_DA_AREA' }) });
    }
    expect((await pedidos(l)).length).toBe(2);
  });

  it('o pedido mínimo e o frete grátis da área', async () => {
    const l = await loja();
    await ligarMapa(l);
    await expect(entrega(l, em(0.009, 0.012), 1)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PEDIDO_MINIMO_DA_AREA', message: expect.stringMatching(/R\$\s30,00/) }),
    });
    await entrega(l, em(0.009, 0.012), 3); // R$ 60 em Olaria: acima dos R$ 50 do frete grátis DA ÁREA (a loja é 100)
    await entrega(l, em(0.001, 0.001), 3); // R$ 60 na Penha: sem frete grátis dela, vale o da loja (100) → paga
    expect((await pedidos(l)).map((p) => p.taxa)).toEqual([0, 5]);
  });

  // ERR-1873 (22/12, a primeira noite de uma loja com o atendente no Regem): a rua que o mapa não conhece e o bairro dentro da
  // zona — o pedido se registra pela área do bairro, com a referência obrigatória e marcado para a equipe conferir. O mapa é
  // falso aqui: nenhuma busca sai do teste.
  it('rua fora do mapa e o bairro dito: a área do bairro inteiro, senão a lista; a referência é obrigatória; sem os dois, não achou', async () => {
    const l = await loja();
    await ligarMapa(l);
    await q(`insert into cardapio_bairro (tenant_id, unidade_id, nome, taxa, ativo) values ($1,$2,'Jardim Dois',8.5,true)`, [l.t, l.u]);
    const fetchAntes = global.fetch;
    const esperarAntes = relogioDaBusca.esperar;
    const buscas: string[] = [];
    esquecerBuscasDoMapa();
    relogioDaBusca.esperar = async () => undefined;
    const centro = em(0.009, 0.012); // só a área de cima com pedido mínimo (taxa 7, mínimo 30, frete grátis acima de 50)
    (global as any).fetch = async (url: string) => {
      const busca = new URL(url).searchParams.get('q') ?? '';
      buscas.push(busca);
      // o bairro inteiro (~110 m de lado) dentro da área de cima
      return { ok: true, json: async () => (busca.startsWith('Jardim Um') ? [{ lat: String(centro.lat), lon: String(centro.lng), geojson: bairroEm(centro) }] : []) } as any;
    };
    try {
      const pedir = (bairro: string, referencia?: string) =>
        cardapio.receberPedido(l.token, {
          tipo: 'entrega', cliente: 'Cliente de teste', telefone: `55219${Math.floor(10000000 + Math.random() * 89999999)}`, rua: 'Rua Sem Mapa', numero: '10',
          bairro, ...(referencia ? { referencia } : {}), formaPagamento: 'Pix', itens: [{ produtoId: l.lanche, quantidade: 2 } as any],
        } as any);
      // sem a referência: recusa (sem o ponto do cliente, o entregador acha a casa por ela)
      await expect(pedir('Jardim Um')).rejects.toMatchObject({ response: expect.objectContaining({ code: 'REFERENCIA_OBRIGATORIA' }) });
      await pedir('Jardim Um', 'portão azul'); // o bairro inteiro cai numa área: a taxa dela
      await pedir('jardim dois', 'casa dos fundos'); // o mapa não acha o bairro; a lista da loja tem
      await expect(pedir('Bairro Longe', 'perto da praça')).rejects.toMatchObject({ response: expect.objectContaining({ code: 'ENDERECO_NAO_ENCONTRADO' }) });
      expect((await pedidos(l)).map((p) => [p.taxa, p.endereco_bairro])).toEqual([
        [7, 'Jardim Um (conferir o endereço)'],
        [8.5, 'Jardim Dois (conferir o endereço)'],
      ]);
      // a rua foi buscada com o bairro do CLIENTE (nunca o da loja), e depois sem ele
      expect(buscas.slice(0, 3)).toEqual(['Rua Sem Mapa, 10, Jardim Um', 'Rua Sem Mapa, 10', 'Jardim Um']);
      // C8 (22/12): o checkout do cardápio confere ANTES pela mesma conta — a mesma resposta do pedido, sem o ponto achado.
      const conferir = (bairro: string) => cardapio.conferirEntregaPublica(l.token, { rua: 'Rua Sem Mapa', numero: '10', bairro });
      const peloBairroDaArea = await conferir('Jardim Um');
      expect(peloBairroDaArea).toMatchObject({ situacao: 'ok', taxa: 7, nome: 'Jardim Um', peloBairro: true, pedidoMinimo: 30, freteGratisAcima: 50 });
      expect(peloBairroDaArea.mensagem).toMatch(/ponto de referência/);
      for (const k of ['ponto', 'lat', 'lng', 'area']) expect(peloBairroDaArea).not.toHaveProperty(k);
      expect(await conferir('jardim dois')).toMatchObject({ situacao: 'ok', taxa: 8.5, nome: 'Jardim Dois', peloBairro: true, pedidoMinimo: null });
      expect(await conferir('Bairro Longe')).toMatchObject({ situacao: 'sem_localizacao', taxa: 0, peloBairro: false });
      await expect(conferir(' ')).rejects.toMatchObject({ response: expect.objectContaining({ code: 'BAIRRO_OBRIGATORIO' }) });
      // A loja com a entrega pela lista de bairros: o checkout mostra a lista, não pede a conferência.
      const porBairro = await loja();
      await expect(cardapio.conferirEntregaPublica(porBairro.token, { rua: 'Rua A', numero: '1', bairro: 'Centro' })).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'ENTREGA_POR_BAIRRO' }),
      });
    } finally {
      (global as any).fetch = fetchAntes;
      relogioDaBusca.esperar = esperarAntes;
      esquecerBuscasDoMapa();
    }
  });

  // A revisão de 22/12 (ERR-1873): a lista antiga de bairros só vale quando o mapa responde que não conhece o bairro; a rua
  // achada só SEM o bairro do cliente (a de mesmo nome noutro bairro) nunca decide "fora da área" sozinha.
  it('o bairro fora das áreas e o mapa sem resposta não usam a lista; a rua achada só sem o bairro segue o bairro', async () => {
    const l = await loja();
    await ligarMapa(l);
    for (const nome of ['Jardim Tres', 'Jardim Quatro'])
      await q(`insert into cardapio_bairro (tenant_id, unidade_id, nome, taxa, ativo) values ($1,$2,$3,9,true)`, [l.t, l.u, nome]);
    const fetchAntes = global.fetch;
    const esperarAntes = relogioDaBusca.esperar;
    esquecerBuscasDoMapa();
    relogioDaBusca.esperar = async () => undefined;
    const LONGE = { lat: -21.77, lng: -43.27 }; // fora de todas as áreas
    const resposta: Record<string, 'erro' | { lat: number; lng: number }> = {
      'Jardim Tres': LONGE, // o mapa acha o bairro, fora das áreas
      'Jardim Quatro': 'erro', // o mapa não responde
      'Jardim Um': em(0.009, 0.012), // o centro do bairro na área de cima com pedido mínimo (taxa 7)
      'Rua Homonima, 5': LONGE, // só sem o bairro: a rua de mesmo nome longe
      'Rua Gemea, 6': em(0.001, 0.001), // só sem o bairro: noutra área (taxa 5)
      'Rua Irma, 7': em(0.009, 0.012), // só sem o bairro: na mesma área do bairro
    };
    // Os contornos dos bairros (22/12/2026): o "Jardim Um" inteiro na área de cima; o "Jardim Tres" longe de todas.
    const contornos: Record<string, unknown> = { 'Jardim Um': bairroEm(em(0.009, 0.012)), 'Jardim Tres': bairroEm(LONGE) };
    (global as any).fetch = async (url: string) => {
      const busca = new URL(url).searchParams.get('q') ?? '';
      const r = resposta[busca];
      if (r === 'erro') throw new Error('rede caiu');
      return {
        ok: true,
        json: async () => (r ? [{ lat: String(r.lat), lon: String(r.lng), ...(contornos[busca] ? { geojson: contornos[busca] } : {}) }] : []),
      } as any;
    };
    try {
      const pedir = (rua: string, numero: string, bairro: string) =>
        cardapio.receberPedido(l.token, {
          tipo: 'entrega', cliente: 'Cliente de teste', telefone: `55219${Math.floor(10000000 + Math.random() * 89999999)}`, rua, numero,
          bairro, referencia: 'portão verde', formaPagamento: 'Pix', itens: [{ produtoId: l.lanche, quantidade: 2 } as any],
        } as any);
      for (const bairro of ['Jardim Tres', 'Jardim Quatro'])
        await expect(pedir('Rua Sem Mapa', '10', bairro)).rejects.toMatchObject({ response: expect.objectContaining({ code: 'ENDERECO_NAO_ENCONTRADO' }) });
      await pedir('Rua Homonima', '5', 'Jardim Um'); // antes: "fora da área" pela rua de mesmo nome
      await pedir('Rua Gemea', '6', 'Jardim Um'); // o ponto noutra área: vale o bairro
      await pedir('Rua Irma', '7', 'Jardim Um'); // o ponto e o bairro na mesma área: vale o ponto
      expect((await pedidos(l)).map((p) => [p.taxa, p.endereco_bairro])).toEqual([
        [7, 'Jardim Um (conferir o endereço)'],
        [7, 'Jardim Um (conferir o endereço)'],
        [7, 'Olaria'],
      ]);
    } finally {
      (global as any).fetch = fetchAntes;
      relogioDaBusca.esperar = esperarAntes;
      esquecerBuscasDoMapa();
    }
  });

  // O BAIRRO CORTADO PELAS ÁREAS (22/12/2026, o dono: "tem bairro que entrega porém está cortado ao meio, o que define isso são
  // os desenhos das áreas"): o centro do bairro numa área não basta mais — o cliente pode morar na metade de fora. A rua achada
  // DENTRO do bairro decide pelo ponto; a de mesmo nome noutro bairro, não.
  it('o bairro cortado: sem a rua, pede a localização; a rua achada dentro do bairro decide pelo ponto; fora dele, não', async () => {
    const l = await loja();
    await ligarMapa(l);
    const fetchAntes = global.fetch;
    const esperarAntes = relogioDaBusca.esperar;
    esquecerBuscasDoMapa();
    relogioDaBusca.esperar = async () => undefined;
    const centro = em(0.009, 0.012); // o centro DENTRO da área de cima (a regra antiga aceitava por ele)
    const resposta: Record<string, { lat: number; lng: number; geojson?: unknown }> = {
      // ~900 m de lado: a parte de cima à direita passa da borda da área de cima
      'Jardim Cinco': { ...centro, geojson: bairroEm(centro, 0.004) },
      'Jardim Um': { ...centro, geojson: bairroEm(centro) }, // pequeno, inteiro na área de cima
      'Rua Dentro, 8': em(0.008, 0.01), // só sem o bairro: dentro do bairro cortado e da área de cima
      'Rua Longe, 9': em(0.001, 0.001), // só sem o bairro: a de mesmo nome noutro bairro, na área de baixo
    };
    (global as any).fetch = async (url: string) => {
      const r = resposta[new URL(url).searchParams.get('q') ?? ''];
      return { ok: true, json: async () => (r ? [{ lat: String(r.lat), lon: String(r.lng), ...(r.geojson ? { geojson: r.geojson } : {}) }] : []) } as any;
    };
    try {
      const cfg = { tenantId: l.t, unidadeId: l.u };
      expect(await cardapio.areaPeloBairro(cfg, 'Jardim Cinco')).toMatchObject({ area: null, peloBairro: null, cobertura: 'parte' });
      expect(await cardapio.areaPeloBairro(cfg, 'Jardim Um')).toMatchObject({ area: { nome: 'Olaria' }, peloBairro: { origem: 'area' }, cobertura: 'inteiro' });
      const pedir = (rua: string, numero: string, bairro: string) =>
        cardapio.receberPedido(l.token, {
          tipo: 'entrega', cliente: 'Cliente de teste', telefone: `55219${Math.floor(10000000 + Math.random() * 89999999)}`, rua, numero,
          bairro, referencia: 'portão verde', formaPagamento: 'Pix', itens: [{ produtoId: l.lanche, quantidade: 2 } as any],
        } as any);
      // a rua que o mapa não conhece no bairro cortado: antes, a taxa da área do centro; agora, a localização
      await expect(pedir('Rua Sem Mapa', '10', 'Jardim Cinco')).rejects.toMatchObject({ response: expect.objectContaining({ code: 'ENDERECO_NAO_ENCONTRADO' }) });
      // a rua de mesmo nome noutro bairro (numa área): antes, a taxa de lá; agora, a localização
      await expect(pedir('Rua Longe', '9', 'Jardim Cinco')).rejects.toMatchObject({ response: expect.objectContaining({ code: 'ENDERECO_NAO_ENCONTRADO' }) });
      await pedir('Rua Dentro', '8', 'Jardim Cinco'); // dentro do bairro e da área: vale o ponto
      expect((await pedidos(l)).map((p) => [p.taxa, p.endereco_bairro])).toEqual([[7, 'Olaria']]);
      // C8: a conferência do checkout diz o mesmo — o bairro cortado pede a localização, com a frase do atendente.
      const cortado = await cardapio.conferirEntregaPublica(l.token, { rua: 'Rua Sem Mapa', numero: '10', bairro: 'Jardim Cinco' });
      expect(cortado).toMatchObject({ situacao: 'sem_localizacao', peloBairro: false });
      expect(cortado.mensagem).toMatch(/só uma parte do bairro "Jardim Cinco"/);
      expect(cortado.mensagem).toMatch(/Usar minha localização/);
      expect(await cardapio.conferirEntregaPublica(l.token, { rua: 'Rua Dentro', numero: '8', bairro: 'Jardim Cinco' })).toMatchObject({
        situacao: 'ok',
        taxa: 7,
        nome: 'Olaria',
        peloBairro: false,
      });
    } finally {
      (global as any).fetch = fetchAntes;
      relogioDaBusca.esperar = esperarAntes;
      esquecerBuscasDoMapa();
    }
  });

  it('o cardápio público manda só as áreas no ar, sem o nome, e só no modo mapa', async () => {
    const l = await loja();
    await cardapio.setAreas(l.t, l.u, AREAS);
    expect(((await cardapio.menu(l.token)) as any).areas).toEqual([]); // ainda no modo bairro
    await cardapio.setConfig(l.t, l.u, { areaModo: 'mapa' });
    const m: any = await cardapio.menu(l.token);
    expect(m.loja.areaModo).toBe('mapa');
    expect(m.areas.map((a: any) => a.taxa)).toEqual([5, 7]);
    expect(m.areas[0]).toEqual({ poligono: PENHA, taxa: 5, tempoMin: 25, tempoMax: 35, pedidoMinimo: null, freteGratisAcima: null, ordem: 0 });
    expect(JSON.stringify(m.areas)).not.toContain('Olaria');
  });
});
