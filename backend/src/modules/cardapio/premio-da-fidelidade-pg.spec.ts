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

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PRÊMIO DA FIDELIDADE COMO O PLANO DÁ (25/12/2026), contra o Postgres e com os serviços de verdade.
//
// O plano da loja-piloto: a cada 10 pedidos com combo, "100% de desconto" num dos trios marcados. O que se via:
// · ERR-1977 — o cliente lia "100% OFF em produtos selecionados" (sem saber que ganhava um trio, nem quais), e o pedido com três
//   trios saía inteiro de graça, com os adicionais pagos junto. Agora: "1 trio à sua escolha, por nossa conta", a lista dos trios,
//   e no pedido UM trio, o mais caro, com o adicional cobrado;
// · ERR-1978 — o prêmio cobria o pedido inteiro e o cliente tinha escolhido o Pix: nascia esperando o pagamento de R$ 0,00 que
//   nenhum gateway gera, não ia à cozinha e a rotina do Pix não pago o cancelava;
// · ERR-1977 — a tela mostrava o prêmio descontado e o pedido entrava pelo preço cheio quando ele não valia mais: o cliente só lia o
//   motivo depois. Agora a conta que não se confirma é recusada antes de gravar;
// · ERR-1979 — o fechamento prometia pontos pelo valor ("35 pontos a caminho"), e cada pedido soma UM, com o intervalo da loja entre
//   um que conta e o outro. O servidor diz à tela quando o próximo pedido volta a somar.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('premio-da-fidelidade-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('o prêmio da fidelidade como o plano dá (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const fiscal = new FiscalService(db, auditoria);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, fiscal, {} as any);
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const um = async (s: string, p: any[] = []) => (await q(s, p))[0].id as string;
  const codigoNovo = codigoDoDia();
  const delivery = {
    ingest: async (tenantId: string, _u: any, canal: string, n: any, x: any) => {
      const [row] = await q(
        `insert into pedido_externo (tenant_id, canal, client_ref, display_id, cliente_nome, cliente_telefone, tipo, itens, total, forma_pagamento, status,
                                     status_pagamento, desconto, taxa_entrega, troco_para)
         values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,'novo',$11,$12,$13,$14) returning *`,
        [
          tenantId, canal, x.clientRef ?? randomUUID(), codigoNovo(tenantId, n.displayId), n.cliente, n.clienteTelefone, n.tipo, JSON.stringify(n.itens), n.total,
          n.formaPagamento, x.statusPagamento, x.desconto ?? 0, x.taxaEntrega ?? 0, x.trocoPara ?? null,
        ],
      );
      return { ...row, displayId: row.display_id };
    },
    aceitar: async () => undefined,
    aceitarSeAutomatico: async (_t: string, _u: any, ped: any) => ped,
  } as any;
  const fidelidade = new FidelidadeService(db);
  const cardapio = new CardapioService(db, vendas, delivery, {} as any, fidelidade, new CashbackService(db), eventos, {} as any, auditoria);
  const empresas: string[] = [];
  const antes = { edge: process.env.EDGE_MODE, segredo: process.env.CLIENTE_TOKEN_SECRET, pix: process.env.PIX_SIMULADO };

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    delete process.env.PIX_SIMULADO;
    if (!process.env.JWT_SECRET && !antes.segredo) process.env.CLIENTE_TOKEN_SECRET = `teste-${randomUUID()}`;
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    for (const [nome, valor] of [['EDGE_MODE', antes.edge], ['CLIENTE_TOKEN_SECRET', antes.segredo], ['PIX_SIMULADO', antes.pix]] as const) {
      if (valor === undefined) delete process.env[nome];
      else process.env[nome] = valor;
    }
    if (empresas.length) {
      for (const t of [
        'fidelidade_resgate', 'fidelidade_ponto', 'fidelidade_ajuste', 'fidelidade_cliente', 'fidelidade_plano', 'pedido_externo', 'cliente', 'integracao',
        'cardapio_senha_seq', 'cardapio_bairro', 'cupom_uso', 'cupom', 'cardapio_config', 'complemento_opcao', 'complemento_grupo', 'produto', 'categoria_produto',
        'unidade',
      ])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  /**
   * A loja com o plano "um trio por conta da loja": três trios à venda (o 02 com um adicional pago), a cópia inativa de um deles e um
   * trio fora do cardápio — os cinco marcados no plano —, e a Coca, que não é do prêmio.
   */
  async function loja(o: { valor?: number } = {}) {
    const t = await um(`insert into empresa (nome) values ('teste prêmio da fidelidade') returning id`);
    empresas.push(t);
    const u = await um(`insert into unidade (tenant_id, nome) values ($1,'Loja de teste') returning id`, [t]);
    const combos = await um(`insert into categoria_produto (tenant_id, nome) values ($1,'Combos') returning id`, [t]);
    const bebidas = await um(`insert into categoria_produto (tenant_id, nome) values ($1,'Bebidas') returning id`, [t]);
    const produto = (nome: string, preco: number, categoria = combos, x: { ativo?: boolean; noCardapio?: boolean } = {}) =>
      um(
        `insert into produto (tenant_id, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque, ativo, disponivel_cardapio)
         values ($1,$2,$3,$4,false,false,$5,$6) returning id`,
        [t, nome, categoria, preco, x.ativo ?? true, x.noCardapio ?? true],
      );
    const p = {
      trio10: await produto('TRIO 10', 28),
      trio01: await produto('TRIO 01', 30),
      trio02: await produto('TRIO 02', 35),
      copia: await produto('TRIO 02', 35, combos, { ativo: false }),
      fora: await produto('TRIO 77', 90, combos, { noCardapio: false }),
      coca: await produto('Coca lata', 7, bebidas),
    };
    const grupo = await um(`insert into complemento_grupo (tenant_id, produto_id, nome, tipo, min, max, obrigatorio) values ($1,$2,'Adicionais','adicionar',0,3,false) returning id`, [
      t,
      p.trio02,
    ]);
    // Com o código PDV: sem ele a opção não cobra (V49).
    const bacon = await um(`insert into complemento_opcao (tenant_id, grupo_id, nome, preco_delta, codigo_pdv) values ($1,$2,'Bacon extra',6,'A1') returning id`, [t, grupo]);
    const token = `tk-${randomUUID()}`;
    await q(
      `insert into cardapio_config (tenant_id, unidade_id, token, ativo, modo, pagamentos, fidelidade_ativa, fidelidade_intervalo_horas)
       values ($1,$2,$3,true,'retirada','["pix","cartao","entrega"]'::jsonb,true,3)`,
      [t, u, token],
    );
    const plano = (
      await fidelidade.salvarPlano(t, u, {
        nome: 'A cada 10 pedidos com combo',
        qualificadorTipo: 'categoria',
        qualificadorIds: [combos],
        pontosMeta: 10,
        recompensaTipo: 'percentual_produtos',
        recompensaValor: o.valor ?? 100,
        recompensaProdutos: [p.trio01, p.trio02, p.trio10, p.copia, p.fora],
        prazoResgateDias: 30,
        ativo: true,
      })
    ).id as string;
    return { t, u, token, plano, combos, bacon, ...p };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;
  const telefone = () => `219${Math.floor(10000000 + Math.random() * 89999999)}`;
  /** O prêmio ganho pelo cliente e já resgatado (o botão "Resgatar" do cardápio ou o "Usar o prêmio" do atendente). */
  async function premio(l: Loja, tel: string) {
    const id = await um(
      `insert into fidelidade_resgate (tenant_id, plano_id, telefone, status, prazo_em, pontos_custo) values ($1,$2,$3,'disponivel', now() + interval '20 days', 10) returning id`,
      [l.t, l.plano, tel],
    );
    await fidelidade.resgatar(l.t, id, tel);
    return id;
  }
  const situacao = async (id: string) => (await q(`select status, pedido_id from fidelidade_resgate where id = $1`, [id]))[0];
  const pedir = (l: Loja, tel: string, itens: any[], extra: any = {}) =>
    cardapio.receberPedido(
      l.token,
      { tipo: 'retirada', cliente: 'Cliente de teste', telefone: tel, formaPagamento: 'entrega', confirmarRepetido: true, itens, ...extra } as any,
      { telefoneVerificado: true },
    ) as Promise<any>;

  describe('o que se diz ao cliente (ERR-1977)', () => {
    it('o cardápio e a conta do cliente dizem "1 trio à sua escolha, por nossa conta" e listam os trios à venda, uma vez cada um', async () => {
      const l = await loja();
      const tel = telefone();
      const id = await premio(l, tel);
      const lista = ['TRIO 01', 'TRIO 02', 'TRIO 10']; // em ordem de nome; sem a cópia inativa e sem o que está fora do cardápio
      const [publico] = await fidelidade.planosPublicos(l.t);
      expect(publico).toMatchObject({ recompensa: '1 trio à sua escolha, por nossa conta', produtosDoPremio: lista, pontua: { tipo: 'categoria', ids: [l.combos] } });
      const [paraUsar]: any[] = await fidelidade.premiosParaUsar(l.t, tel);
      expect(paraUsar).toMatchObject({ id, recompensa: '1 trio à sua escolha, por nossa conta', produtosDoPremio: lista });
      const st: any = await fidelidade.statusCliente(l.t, tel);
      expect(st.resgates[0]).toMatchObject({ id, recompensa: '1 trio à sua escolha, por nossa conta', produtosDoPremio: lista });
      // Para a loja, no relatório de resgates, a mesma coisa na voz dela.
      const hoje = (await q(`select to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') as d`))[0].d;
      expect((await fidelidade.relatorioPeriodo(l.t, hoje, hoje)).map((r) => r.detalhe)).toEqual(['1 trio à escolha do cliente, por conta da loja']);
    });

    it('o pedido que completa os pontos já responde com o prêmio e a lista', async () => {
      const l = await loja();
      const tel = telefone();
      await q(`insert into fidelidade_ajuste (tenant_id, plano_id, telefone, delta) values ($1,$2,$3,9)`, [l.t, l.plano, tel]);
      const r = await pedir(l, tel, [{ produtoId: l.trio01, quantidade: 1 }]);
      expect(r.pontos).toBe(1); // um pedido, um ponto — nunca um por real
      expect(r.fidelidade.premios).toEqual([
        { plano: 'A cada 10 pedidos com combo', recompensa: '1 trio à sua escolha, por nossa conta', produtosDoPremio: ['TRIO 01', 'TRIO 02', 'TRIO 10'], resgateId: expect.any(String) },
      ]);
    });

    it('o produto marcado de OUTRA empresa nunca aparece pelo nome', async () => {
      const [a, b] = [await loja(), await loja()];
      await q(`update produto set nome = 'Segredo da outra loja' where id = $1`, [b.trio01]);
      await q(`update fidelidade_plano set recompensa_produtos = $2::jsonb where id = $1`, [a.plano, JSON.stringify([a.trio01, b.trio01])]);
      expect((await fidelidade.planosPublicos(a.t))[0]).toMatchObject({ recompensa: '1 TRIO 01, por nossa conta', produtosDoPremio: ['TRIO 01'] });
    });
  });

  describe('o que se desconta (ERR-1977)', () => {
    it('três trios, um com bacon extra, e a Coca: sai UM trio, o mais caro, sem o adicional (antes, os três e o bacon)', async () => {
      const l = await loja();
      const tel = telefone();
      const id = await premio(l, tel);
      const r = await pedir(
        l,
        tel,
        [
          { produtoId: l.trio01, quantidade: 2 },
          { produtoId: l.trio02, quantidade: 1, complementos: [l.bacon] },
          { produtoId: l.coca, quantidade: 1 },
        ],
        { resgateId: id },
      );
      // 60 + 41 + 7 = 108; sai o TRIO 02 (35) e o bacon (6) continua cobrado.
      expect(r).toMatchObject({ ok: true, desconto: 35, total: 73, premioAplicado: { desconto: 35, produto: 'TRIO 02' } });
      expect(await situacao(id)).toEqual({ status: 'usado', pedido_id: r.pedidoId });
    });

    it('nenhum trio no pedido: nada sai de graça, o prêmio continua com o cliente e o atendente sabe quais perguntar', async () => {
      const l = await loja();
      const tel = telefone();
      const id = await premio(l, tel);
      const cfg = await cardapio.resolver(l.token);
      const falta = await cardapio.produtoDoPremioQueFalta(cfg, id, tel, [{ produtoId: l.coca, quantidade: 1 }]);
      expect(falta).toEqual({
        recompensa: '1 trio à sua escolha, por nossa conta',
        produtos: [
          { id: l.trio01, nome: 'TRIO 01' },
          { id: l.trio02, nome: 'TRIO 02' },
          { id: l.trio10, nome: 'TRIO 10' },
        ],
      });
      // Com um trio no pedido (mesmo que ainda espere uma escolha), não há o que perguntar.
      expect(await cardapio.produtoDoPremioQueFalta(cfg, id, tel, [{ produtoId: l.trio10, quantidade: 1 }])).toBeNull();
      const r = await pedir(l, tel, [{ produtoId: l.coca, quantidade: 1 }], { resgateId: id });
      expect(r).toMatchObject({ ok: true, desconto: 0, total: 7, premioAplicado: null });
      expect(await situacao(id)).toEqual({ status: 'resgatado', pedido_id: null });
    });

    it('abaixo de 100% segue como era: a porcentagem em todos os marcados do pedido', async () => {
      const l = await loja({ valor: 50 });
      const tel = telefone();
      const id = await premio(l, tel);
      const r = await pedir(l, tel, [{ produtoId: l.trio01, quantidade: 2 }, { produtoId: l.trio02, quantidade: 1 }, { produtoId: l.coca, quantidade: 1 }], { resgateId: id });
      expect(r).toMatchObject({ desconto: 47.5, total: 54.5, premioAplicado: { desconto: 47.5, produto: null } });
      expect((await fidelidade.planosPublicos(l.t))[0].recompensa).toBe('50% de desconto em TRIO 01, TRIO 02 e TRIO 10');
    });
  });

  describe('o pedido que saiu de graça não espera pagamento (ERR-1978)', () => {
    it('só o trio, com o Pix escolhido na loja que cobra online: entra como na entrega, sem Pix de R$ 0,00 (antes, "aguardando")', async () => {
      const l = await loja();
      await q(`insert into integracao (tenant_id, canal, ativo, token) values ($1,'mercadopago',true,'token-de-teste')`, [l.t]);
      const tel = telefone();
      const id = await premio(l, tel);
      const r = await pedir(l, tel, [{ produtoId: l.trio02, quantidade: 1 }], { resgateId: id, formaPagamento: 'pix', trocoPara: 50 });
      expect(r).toMatchObject({ ok: true, desconto: 35, total: 0, pagamentoOnline: false });
      expect((await q(`select status_pagamento, forma_pagamento, troco_para from pedido_externo where id = $1`, [r.pedidoId]))[0]).toEqual({
        status_pagamento: 'na_entrega',
        forma_pagamento: 'a_combinar',
        troco_para: null,
      });
      expect(await situacao(id)).toMatchObject({ status: 'usado' });
      // A tela antiga, aberta antes desta versão, ainda chama o "pagar": nada a cobrar, e nenhum gateway é chamado.
      const rede = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('rede desligada no teste'));
      await expect(cardapio.pagarPedidoPublico(l.token, r.pedidoId)).resolves.toMatchObject({ ok: true, jaPago: true });
      expect(rede).not.toHaveBeenCalled();
    });

    it('com algo a pagar, o Pix segue como sempre: aguardando a cobrança do que sobrou', async () => {
      const l = await loja();
      await q(`insert into integracao (tenant_id, canal, ativo, token) values ($1,'mercadopago',true,'token-de-teste')`, [l.t]);
      const tel = telefone();
      const id = await premio(l, tel);
      const r = await pedir(l, tel, [{ produtoId: l.trio02, quantidade: 1, complementos: [l.bacon] }], { resgateId: id, formaPagamento: 'pix' });
      expect(r).toMatchObject({ total: 6, pagamentoOnline: true });
      expect((await q(`select status_pagamento from pedido_externo where id = $1`, [r.pedidoId]))[0].status_pagamento).toBe('aguardando');
    });
  });

  describe('o total que o cliente viu (ERR-1977)', () => {
    /** O mesmo pedido, pelo cardápio online: ninguém provou o telefone, e a tela diz o que mostrou. */
    const pelaTela = (l: Loja, tel: string, itens: any[], extra: any = {}) =>
      cardapio.receberPedido(l.token, {
        tipo: 'retirada', cliente: 'Cliente de teste', telefone: tel, formaPagamento: 'entrega', confirmarRepetido: true, itens, ...extra,
      } as any) as Promise<any>;
    const recusaDe = async (p: Promise<any>) => {
      const e = await p.then(() => null, (x: any) => x);
      return e ? { status: e.getStatus?.(), ...e.getResponse?.() } : null;
    };
    const pedidos = async (l: Loja) => (await q(`select total, forma_pagamento from pedido_externo where tenant_id = $1 order by criado_em`, [l.t])).map((p) => ({ ...p, total: Number(p.total) }));

    it('o prêmio que venceu (ou saiu em outro aparelho) depois de a tela mostrar o desconto: recusa com o total novo, e nada é gravado', async () => {
      const l = await loja();
      const tel = telefone();
      const id = await premio(l, tel);
      const itens = [{ produtoId: l.trio01, quantidade: 1 }, { produtoId: l.coca, quantidade: 1 }];
      await q(`update fidelidade_resgate set prazo_em = now() - interval '3 days' where id = $1`, [id]);
      expect(await recusaDe(pelaTela(l, tel, itens, { resgateId: id, premioMostrado: 30 }))).toMatchObject({
        status: 409,
        code: 'TOTAL_MUDOU',
        message: expect.stringMatching(/^O seu prêmio não vale mais neste pedido\. O total agora é R\$\s37,00: confira e envie de novo\.$/),
        details: { premioSaiu: true, total: 37 },
      });
      expect(await pedidos(l)).toEqual([]);
      // Ele conferiu e enviou de novo, sem o prêmio.
      await expect(pelaTela(l, tel, itens)).resolves.toMatchObject({ ok: true, total: 37, desconto: 0 });
      // A página aberta antes desta versão não diz o que mostrou: segue como era. E o prêmio que vale continua valendo.
      await expect(pelaTela(l, tel, itens, { resgateId: id })).resolves.toMatchObject({ ok: true, total: 37 });
      const outro = await premio(l, tel);
      await expect(pelaTela(l, tel, itens, { resgateId: outro, premioMostrado: 30 })).resolves.toMatchObject({ ok: true, total: 7, desconto: 30 });
    });

    it('a tela disse "nada a pagar" e não pediu a forma: com algo a pagar, recusa antes de gravar; de graça mesmo, entra', async () => {
      const l = await loja();
      const tel = telefone();
      const id = await premio(l, tel);
      const comBacon = [{ produtoId: l.trio02, quantidade: 1, complementos: [l.bacon] }];
      const r = await recusaDe(pelaTela(l, tel, comBacon, { resgateId: id, premioMostrado: 35, nadaAPagar: true, formaPagamento: undefined }));
      expect(r).toMatchObject({
        status: 409,
        code: 'TOTAL_MUDOU',
        message: expect.stringMatching(/^O total agora é R\$\s6,00/),
        details: { premioSaiu: false, total: 6 },
      });
      expect(await pedidos(l)).toEqual([]);
      expect(await situacao(id)).toEqual({ status: 'resgatado', pedido_id: null });
      const ok = await pelaTela(l, tel, [{ produtoId: l.trio02, quantidade: 1 }], { resgateId: id, premioMostrado: 35, nadaAPagar: true, formaPagamento: undefined });
      expect(ok).toMatchObject({ ok: true, total: 0, pagamentoOnline: false });
      expect(await pedidos(l)).toEqual([{ total: 0, forma_pagamento: 'a_combinar' }]);
    });

    it('na entrega abaixo do pedido mínimo o prêmio não entra: a recusa diz a regra em reais; o atendente segue pelo resumo dele', async () => {
      const l = await loja();
      await q(`update cardapio_config set pedido_minimo = 50 where tenant_id = $1`, [l.t]);
      const bairro = await um(`insert into cardapio_bairro (tenant_id, unidade_id, nome, taxa, ativo) values ($1,$2,'Centro',5,true) returning id`, [l.t, l.u]);
      const tel = telefone();
      const id = await premio(l, tel);
      const entrega = { tipo: 'entrega', bairroId: bairro, rua: 'Rua do Teste', numero: '10', referencia: 'portão azul', resgateId: id };
      const itens = [{ produtoId: l.trio01, quantidade: 1 }];
      const r = await recusaDe(pelaTela(l, tel, itens, { ...entrega, premioMostrado: 30 }));
      expect(r).toMatchObject({ status: 409, code: 'TOTAL_MUDOU' });
      expect(r!.message).toMatch(/^Na entrega, o prêmio da fidelidade pede R\$\s50,00 em itens \(a taxa de entrega não conta\)\. O prêmio continua guardado para outro pedido\. O total agora é R\$\s35,00/);
      expect(await pedidos(l)).toEqual([]);
      // O atendente já mostrou ao cliente o resumo com o motivo e o total: registra, e o prêmio continua com o cliente.
      const pelo = await pedir(l, tel, itens, { ...entrega, premioMostrado: 30 });
      expect(pelo).toMatchObject({ ok: true, total: 35, desconto: 0 });
      expect(pelo.avisos).toContainEqual(expect.stringContaining('O prêmio continua guardado'));
      expect(await situacao(id)).toEqual({ status: 'resgatado', pedido_id: null });
      // Na retirada não há mínimo.
      await expect(pelaTela(l, tel, itens, { resgateId: id, premioMostrado: 30 })).resolves.toMatchObject({ ok: true, total: 0 });
    });

    it('a loja em que o cupom não soma com o prêmio diz isso ao cardápio, e o pedido usa só o prêmio', async () => {
      const l = await loja();
      expect(((await cardapio.menu(l.token)) as any).loja.cupomNaoSomaComPremio).toBe(false);
      await q(`update cardapio_config set cupom_bloqueia_com_resgate = true where tenant_id = $1`, [l.t]);
      expect(((await cardapio.menu(l.token)) as any).loja.cupomNaoSomaComPremio).toBe(true);
      await q(`insert into cupom (tenant_id, codigo, tipo, valor, ativo) values ($1,'DEZ','valor',10,true)`, [l.t]);
      const tel = telefone();
      const id = await premio(l, tel);
      const r = await pelaTela(l, tel, [{ produtoId: l.trio01, quantidade: 1 }, { produtoId: l.trio02, quantidade: 1 }], { resgateId: id, premioMostrado: 35, cupom: 'DEZ' });
      expect(r).toMatchObject({ ok: true, desconto: 35, total: 30 });
      expect(r.avisos).toContain('O cupom não soma com o prêmio da fidelidade: este pedido usa o prêmio.');
    });
  });

  describe('o ponto que a tela promete (ERR-1979)', () => {
    it('um pedido, um ponto; dentro do intervalo da loja, "Sua conta" diz quando volta a somar — e a gravação barra igual', async () => {
      const l = await loja();
      const tel = telefone();
      const itens = [{ produtoId: l.trio01, quantidade: 1 }];
      expect(((await fidelidade.statusCliente(l.t, tel, 3)) as any).proximoPontoEm).toBeNull(); // nunca pediu: já pode somar
      const primeiro = await pedir(l, tel, itens);
      expect(primeiro.pontos).toBe(1);
      const conta = async () => (await cardapio.pontosPublico(l.token, primeiro.clienteToken)) as any;
      const depois = await conta();
      expect(depois.planos[0]).toMatchObject({ pontos: 1, pontosMeta: 10 });
      // O ponto de agora mais as 3 horas da loja (com folga para a demora do teste).
      expect(Math.abs(depois.proximoPontoEm.getTime() - (Date.now() + 3 * 3_600_000))).toBeLessThan(60_000);
      const segundo = await pedir(l, tel, itens);
      expect(segundo.pontos).toBe(0);
      expect(segundo.avisos).toContainEqual(expect.stringContaining('aguarde ao menos 3h'));
      // Passadas as 3 horas, os dois lados voltam a somar.
      await q(`update fidelidade_ponto set criado_em = criado_em - interval '4 hours' where tenant_id = $1`, [l.t]);
      expect((await conta()).proximoPontoEm).toBeNull();
      expect((await pedir(l, tel, itens)).pontos).toBe(1);
      expect((await conta()).planos[0].pontos).toBe(2);
    });

    it('com a categoria principal fechada e o combo aparecendo por outra, o ponto conta pela principal — e o cardápio diz qual é', async () => {
      const l = await loja();
      const almoco = await um(`insert into categoria_produto (tenant_id, nome) values ($1,'Almoço') returning id`, [l.t]);
      const noMenu = async () => ((await cardapio.menu(l.token)) as any).produtos.find((p: any) => p.id === l.trio01);
      expect(await noMenu()).toMatchObject({ categoriaId: l.combos });
      expect((await noMenu()).categoriaPrincipalId).toBeUndefined(); // é a mesma: nada a dizer
      await q(`insert into produto_categoria_extra (id, tenant_id, produto_id, categoria_id) values (gen_random_uuid(),$1,$2,$3)`, [l.t, l.trio01, almoco]);
      await q(`update categoria_produto set ativo = false where id = $1`, [l.combos]);
      expect(await noMenu()).toMatchObject({ categoriaId: almoco, categoriaPrincipalId: l.combos });
      expect((await pedir(l, telefone(), [{ produtoId: l.trio01, quantidade: 1 }])).pontos).toBe(1);
    });
  });

  describe('o cadastro do plano promete o que existe', () => {
    const plano = (x: any) => ({ nome: 'Cartão', pontosMeta: 10, recompensaTipo: 'percentual_produtos', recompensaValor: 100, recompensaProdutos: [randomUUID()], ...x });
    it('sem valor, acima de 100% e sem produto marcado: recusa com o motivo, e nada gravado', async () => {
      const l = await loja();
      const salvar = (x: any) => fidelidade.salvarPlano(l.t, l.u, plano(x));
      await expect(salvar({ recompensaValor: '' })).rejects.toThrow('Informe quanto o prêmio dá de desconto.');
      await expect(salvar({ recompensaValor: 120 })).rejects.toThrow('O desconto em porcentagem vai até 100%.');
      await expect(salvar({ recompensaTipo: 'percentual_proximo', recompensaValor: 101 })).rejects.toThrow('vai até 100%');
      await expect(salvar({ recompensaProdutos: [] })).rejects.toThrow('Marque ao menos um produto para o prêmio.');
      await expect(salvar({ recompensaProdutos: ['não é um produto'] })).rejects.toThrow('Marque ao menos um produto');
      expect(await q(`select id from fidelidade_plano where tenant_id = $1`, [l.t])).toEqual([{ id: l.plano }]);
      // O valor fixo pode passar de 100 (são reais) e não pede produto.
      await expect(salvar({ recompensaTipo: 'valor_fixo', recompensaValor: 150, recompensaProdutos: [] })).resolves.toMatchObject({ recompensaTipo: 'valor_fixo' });
    });
  });
});
