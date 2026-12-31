import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { AVISO_DA_BEBIDA, AVISO_DA_BEBIDA_NA_RETIRADA, BEBIDA_SO_NA_LOJA } from '../../common/bebida-pela-internet';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';
import * as schema from '../../db/schema';
import { CashbackService } from '../cashback/cashback.service';
import { DeliveryService } from '../delivery/delivery.service';
import { documentoDaVia } from '../delivery/documento-da-via';
import { FichasService } from '../fichas/fichas.service';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { ProdutoService } from '../produto/produto.service';
import { VendasService } from '../vendas/vendas.service';
import { lerBebidas } from './bebida-do-cardapio';
import { CardapioService } from './cardapio.service';
import { menuParaOPublico } from './menu-publico';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A BEBIDA ALCOÓLICA NO CARDÁPIO DIGITAL (fase AP4 de "A loja certa em todos os aplicativos") — contra Postgres (TEST_PG_URL), com os serviços de
// verdade e o relógio parado na virada: 17/03/2027 às 23:59 e 18/03 às 00:00, no relógio de cada loja. O que se prova: a bebida só sai com a escolha
// do presidente; o resto do cardápio não muda; quem estava com ela na sacola recebe o motivo e nada é gravado; o QR da mesa, o servidor da loja e a
// bebida que ninguém marcou seguem como sempre. A tabela da escolha é só da nuvem: entra num esquema desta spec, sem tocar nas que as outras dividem.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('bebida-do-cardapio-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const A_661 = readFileSync(join(__dirname, '../../../../database/migrations/661_cancelamentos_para_contestar.sql'), 'utf8').replace(/\r\n/g, '\n');
/** Só a tabela da escolha, sem a ligação com a `empresa`, que as outras specs dividem. */
function aTabelaDaEscolha(): string {
  const inicio = A_661.indexOf('create table if not exists bebida_internet (');
  const ate = A_661.indexOf(');\n', A_661.indexOf('ck_bebida_internet_escolha', inicio));
  if (inicio < 0 || ate < 0) throw new Error('não achei a tabela bebida_internet na 661');
  return `${A_661.slice(inicio, ate)});`.replace(' references empresa(id) on delete cascade', '');
}

descrever('a bebida alcoólica no cardápio digital (Postgres real)', () => {
  const esquema = `bebida_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${esquema},public`, application_name: esquema, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []): Promise<any[]> => (await pool.query(s, p)).rows;
  const auditoria = { registrar: async () => undefined, registrarNaTransacao: async () => undefined } as any;
  const flash = { flashProdutos: async () => undefined, flashPausas: async () => undefined, flashPedidos: () => undefined } as any;
  const eventos = new EventEmitter2();
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
  const beneficio = () => new Proxy({}, { get: () => async () => undefined }) as any;
  const delivery = new DeliveryService(db, vendas, producao, beneficio(), beneficio(), eventos, flash);
  const cardapio = new CardapioService(db, vendas, delivery, {} as any, new FidelidadeService(db), new CashbackService(db), eventos, flash, auditoria);
  (cardapio as any).logger = { warn: () => undefined, log: () => undefined, error: () => undefined, debug: () => undefined };
  const produtos = new (ProdutoService as any)(db, auditoria, flash, new FichasService(db)) as ProdutoService;
  const empresas: string[] = [];
  const antes = { edge: process.env.EDGE_MODE, segredo: process.env.CLIENTE_TOKEN_SECRET, pix: process.env.PIX_SIMULADO };

  const relogio = jest.spyOn(Date, 'now');
  /** Que horas são, no relógio de Brasília. */
  const agora = (quando: string) => void relogio.mockReturnValue(Date.parse(`${quando.replace(' ', 'T')}:00-03:00`));
  const VESPERA = '2027-03-17 23:59';
  const VIROU = '2027-03-18 00:00';

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM
    delete process.env.PIX_SIMULADO;
    if (!process.env.JWT_SECRET && !antes.segredo) process.env.CLIENTE_TOKEN_SECRET = `teste-${randomUUID()}`;
    await pool.query(`create schema ${esquema}`);
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool.query(`create table ${esquema}.${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`);
    await pool.query(aTabelaDaEscolha());
  });
  beforeEach(() => agora(VESPERA));
  afterAll(async () => {
    relogio.mockRestore();
    for (const [nome, valor] of [['EDGE_MODE', antes.edge], ['CLIENTE_TOKEN_SECRET', antes.segredo], ['PIX_SIMULADO', antes.pix]] as const) {
      if (valor === undefined) delete process.env[nome];
      else process.env[nome] = valor;
    }
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.query(apagarEsquemaDeTeste(esquema)).catch(() => undefined);
    await pool.end();
  }, 120_000);

  const inserir = async (tabela: string, valores: Record<string, unknown>): Promise<string> => {
    const ks = Object.keys(valores);
    return (await q(`insert into ${tabela} (${ks.join(',')}) values (${ks.map((_, i) => `$${i + 1}`).join(',')}) returning id::text as id`, ks.map((k) => valores[k])))[0].id;
  };

  /** A lanchonete com a cerveja, o combo que a leva, a etapa em que ela é uma opção, a comida com álcool e o vinho que ninguém marcou. */
  async function casa(fuso = 'America/Sao_Paulo') {
    const t = await inserir('empresa', { nome: 'teste da bebida pela internet' });
    empresas.push(t);
    const loja = await inserir('unidade', { tenant_id: t, nome: 'Loja de teste', timezone: fuso });
    const lanches = await inserir('categoria_produto', { tenant_id: t, nome: 'Lanches de teste' });
    const bebidas = await inserir('categoria_produto', { tenant_id: t, nome: 'Bebidas de teste' });
    const novo = (nome: string, preco: number, extra: Record<string, unknown> = {}) =>
      inserir('produto', { tenant_id: t, nome, categoria_id: lanches, preco_venda: String(preco), vai_para_producao: false, controla_estoque: false, ...extra });
    const cerveja = await novo('Cerveja artesanal', 18, { categoria_id: bebidas, codigo: 'CE1', alcool: 'sim' });
    const suco = await novo('Suco de laranja', 9, { categoria_id: bebidas, codigo: 'SU1' });
    const xburger = await novo('X-burger', 25, { codigo: 'XB1' });
    const frango = await novo('Frango na cerveja', 32, { codigo: 'FR1', alcool: 'sim' });
    const vinho = await novo('Vinho da casa', 40, { categoria_id: bebidas, codigo: 'VI1' });
    const combo = await novo('Combo do happy hour', 38, { codigo: 'CO1', tipo: 'combo' });
    for (const parte of [xburger, cerveja]) await inserir('produto_combo_item', { tenant_id: t, combo_produto_id: combo, componente_produto_id: parte, quantidade: '1' });
    const monte = await novo('Monte o seu combo', 35, { codigo: 'MO1' });
    const opcoes: any[] = [
      await produtos.criarOpcaoCatalogo(t, { nome: 'Uma cerveja', codigoPdv: 'OPC1', produtoRefId: cerveja } as any),
      await produtos.criarOpcaoCatalogo(t, { nome: 'Um suco', codigoPdv: 'OPS1', produtoRefId: suco } as any),
    ];
    const etapa: any = await produtos.criarComplemento(t, { nome: 'Escolha a bebida', regra: 'uma', itens: opcoes.map((o) => ({ opcaoId: o.id, preco: 0 })) } as any);
    await produtos.setProdutoComplementos(t, monte, [etapa.id]);
    const opcao = async (nome: string) =>
      (await q(`select co.id::text as id from complemento_opcao co join complemento_grupo g on g.id = co.grupo_id where g.produto_id = $1 and co.nome = $2 and co.deleted_at is null`, [monte, nome]))[0].id as string;
    const token = `tk-${randomUUID()}`;
    await inserir('cardapio_config', { tenant_id: t, unidade_id: loja, token, ativo: true, modo: 'retirada', tipo_delivery: true, tipo_retirada: true, pagamentos: '["pix","cartao","entrega"]' });
    const cfg = { tenantId: t, unidadeId: loja };
    return {
      t, loja, cfg, token, cerveja, suco, xburger, frango, vinho, combo, monte,
      opCerveja: await opcao('Uma cerveja'),
      opSuco: await opcao('Um suco'),
      escolher: (escolha: string | null) =>
        escolha
          ? q(`insert into bebida_internet (tenant_id, escolha) values ($1, $2) on conflict (tenant_id) do update set escolha = excluded.escolha`, [t, escolha])
          : q(`delete from bebida_internet where tenant_id = $1`, [t]),
    };
  }
  type Casa = Awaited<ReturnType<typeof casa>>;

  const menu = async (token: string, mesa?: string) => (await cardapio.menu(token, undefined, mesa)) as any;
  const nomes = (m: any): string[] => m.produtos.map((p: any) => p.nome).sort();
  const oProduto = (m: any, id: string) => m.produtos.find((p: any) => p.id === id);
  const asOpcoes = (m: any, id: string): string[] => (oProduto(m, id)?.grupos ?? []).flatMap((g: any) => g.opcoes.map((o: any) => o.nome));
  const recusa = (p: Promise<any>) =>
    p.then(
      () => {
        throw new Error('devia ter sido recusado');
      },
      (e: any) => ({ status: e?.getStatus?.(), mensagem: e?.getResponse?.()?.message ?? String(e?.message ?? e) }),
    );
  const pedir = (c: Casa, itens: any[], o: Record<string, unknown> = {}) =>
    cardapio.receberPedido(c.token, {
      tipo: 'retirada',
      cliente: 'Cliente de teste',
      telefone: `219${Math.floor(10000000 + Math.random() * 89999999)}`,
      formaPagamento: 'entrega',
      confirmarRepetido: true,
      itens: itens.map((i) => ({ quantidade: 1, ...i })),
      ...o,
    } as any) as Promise<any>;
  const TODOS = ['Cerveja artesanal', 'Combo do happy hour', 'Frango na cerveja', 'Monte o seu combo', 'Suco de laranja', 'Vinho da casa', 'X-burger'];

  it('até 17/03 às 23:59, escolhida ou não, a bebida fica à venda com o aviso de maior de 18 anos, e só ela tem o aviso', async () => {
    const c = await casa();
    for (const escolha of [null, 'tirar', 'retirada', 'seguir']) {
      await c.escolher(escolha);
      const m = await menu(c.token);
      expect([escolha, nomes(m)]).toEqual([escolha, TODOS]);
      const comAviso = m.produtos.filter((p: any) => p.bebidaAlcoolica).map((p: any) => p.nome).sort();
      // O frango na cerveja é comida; o vinho, ninguém respondeu: nem aviso, nem "não tem".
      expect(comAviso).toEqual(['Cerveja artesanal', 'Combo do happy hour']);
      expect(oProduto(m, c.cerveja).bebidaAlcoolica).toEqual({ aviso: AVISO_DA_BEBIDA, soRetirada: false });
      expect(m.loja.bebidaSoNaLoja).toBeUndefined();
      expect(asOpcoes(m, c.monte)).toEqual(['Uma cerveja', 'Um suco']);
    }
    await c.escolher('tirar');
    await expect(pedir(c, [{ produtoId: c.cerveja }, { produtoId: c.monte, complementos: [c.opCerveja] }])).resolves.toMatchObject({ ok: true });
  });

  it('em 18/03 às 00:00, quem escolheu tirar: a bebida, o combo que a leva e a opção saem, e o resto do cardápio fica igual, linha por linha', async () => {
    const c = await casa();
    await c.escolher('tirar');
    const vespera = await menu(c.token);
    agora(VIROU);
    const m = await menu(c.token);
    expect(nomes(m)).toEqual(TODOS.filter((n) => !['Cerveja artesanal', 'Combo do happy hour'].includes(n)));
    expect(m.loja.bebidaSoNaLoja).toBe(BEBIDA_SO_NA_LOJA);
    expect(asOpcoes(m, c.monte)).toEqual(['Um suco']);
    for (const id of [c.suco, c.xburger, c.frango, c.vinho]) expect(oProduto(m, id)).toEqual(oProduto(vespera, id));
    expect(m.robo.bebida).toEqual({ como: 'fora', fora: expect.arrayContaining([{ id: c.cerveja, nome: 'Cerveja artesanal' }, { id: c.combo, nome: 'Combo do happy hour' }]) });
    // O que é do atendente não vai ao público.
    const publico: any = menuParaOPublico(m);
    expect(JSON.stringify(publico)).not.toContain('Cerveja artesanal');
    expect(publico.loja.bebidaSoNaLoja).toBe(BEBIDA_SO_NA_LOJA);
    // "Peça também" não a oferece.
    const sugeridos = ((await cardapio.pecaTambem(c.token)) as any).produtos ?? (await cardapio.pecaTambem(c.token));
    expect(JSON.stringify(sugeridos)).not.toContain(c.cerveja);
  });

  it('o pedido montado antes da virada e enviado depois: recusado com o nome da bebida e o que fazer, e nada é gravado', async () => {
    const c = await casa();
    await c.escolher('tirar');
    const dela = [
      { itens: [{ produtoId: c.xburger }, { produtoId: c.cerveja }], nome: 'Cerveja artesanal' },
      { itens: [{ produtoId: c.combo }], nome: 'Combo do happy hour' },
      { itens: [{ produtoId: c.monte, complementos: [c.opCerveja] }], nome: 'Uma cerveja' },
    ];
    agora(VIROU);
    for (const { itens, nome } of dela)
      for (const tipo of ['retirada', 'entrega'])
        expect(await recusa(pedir(c, itens, { tipo, rua: 'Rua das Flores', numero: '10' }))).toEqual({
          status: 400,
          mensagem: `${nome}: bebida alcoólica é só na loja, para maiores de 18 anos. Tire do pedido para continuar.`,
        });
    expect(await q(`select count(*)::int as n from pedido_externo where tenant_id = $1`, [c.t])).toEqual([{ n: 0 }]);
    // Sem ela, o mesmo pedido passa; a comida com álcool e a bebida que ninguém marcou também.
    await expect(pedir(c, [{ produtoId: c.xburger }, { produtoId: c.frango }, { produtoId: c.vinho }, { produtoId: c.monte, complementos: [c.opSuco] }])).resolves.toMatchObject({ ok: true });
  });

  it('o dia vira no relógio da loja: à meia-noite de Brasília, a loja de Manaus ainda vende', async () => {
    const [sul, manaus] = [await casa(), await casa('America/Manaus')];
    for (const c of [sul, manaus]) await c.escolher('tirar');
    agora(VIROU);
    expect(nomes(await menu(sul.token))).not.toContain('Cerveja artesanal');
    expect(nomes(await menu(manaus.token))).toEqual(TODOS);
    await expect(cardapio.conferirProdutosDoPedido(manaus.cfg, [{ produtoId: manaus.cerveja }], { tipo: 'entrega' })).resolves.toBeTruthy();
    agora('2027-03-18 01:00');
    expect(nomes(await menu(manaus.token))).not.toContain('Cerveja artesanal');
  });

  it('sem escolha, ou com "continuar vendendo", nada sai sozinho nem depois da data', async () => {
    const c = await casa();
    agora('2027-04-20 20:00');
    for (const escolha of [null, 'seguir']) {
      await c.escolher(escolha);
      const m = await menu(c.token);
      expect(nomes(m)).toEqual(TODOS);
      expect(oProduto(m, c.cerveja).bebidaAlcoolica).toEqual({ aviso: AVISO_DA_BEBIDA, soRetirada: false });
      await expect(cardapio.conferirProdutosDoPedido(c.cfg, [{ produtoId: c.cerveja }], { tipo: 'entrega' })).resolves.toBeTruthy();
    }
  });

  it('"só para retirar": fica no cardápio com o aviso, entra no pedido de retirada e é recusada na entrega', async () => {
    const c = await casa();
    await c.escolher('retirada');
    agora(VIROU);
    const m = await menu(c.token);
    expect(nomes(m)).toEqual(TODOS);
    expect(oProduto(m, c.cerveja).bebidaAlcoolica).toEqual({ aviso: AVISO_DA_BEBIDA_NA_RETIRADA, soRetirada: true });
    expect(oProduto(m, c.suco).bebidaAlcoolica).toBeUndefined();
    expect(m.robo.bebida).toEqual({ como: 'so_retirada', fora: [] });
    const recusada = { status: 400, mensagem: 'Cerveja artesanal: bebida alcoólica é só para retirar na loja, com documento com foto. Tire do pedido ou escolha retirar.' };
    expect(await recusa(pedir(c, [{ produtoId: c.cerveja }], { tipo: 'entrega', rua: 'Rua das Flores', numero: '10' }))).toEqual(recusada);
    const feito = await pedir(c, [{ produtoId: c.cerveja }]);
    expect(feito).toMatchObject({ ok: true });
    // E a via dessa retirada pede o documento.
    const [ped] = await db.select().from(schema.pedidoExterno).where(eq(schema.pedidoExterno.tenantId, c.t));
    expect(await documentoDaVia(db, { tenantId: c.t, pedido: ped, comandaId: ped.comandaId ?? null, cupomLayout: {} })).toHaveLength(2);
  });

  it('o QR da mesa e o servidor da loja não mudam', async () => {
    const c = await casa();
    await c.escolher('tirar');
    agora(VIROU);
    await q(`update cardapio_config set modo = 'mesa' where token = $1`, [c.token]);
    const m = await menu(c.token, '7');
    expect(nomes(m)).toEqual(TODOS);
    expect(m.produtos.some((p: any) => p.bebidaAlcoolica)).toBe(false);
    await expect(cardapio.conferirProdutosDoPedido(c.cfg, [{ produtoId: c.cerveja }], { mesa: true })).resolves.toBeTruthy();
    process.env.EDGE_MODE = 'true';
    try {
      await expect(cardapio.conferirProdutosDoPedido(c.cfg, [{ produtoId: c.cerveja }], { tipo: 'entrega' })).resolves.toBeTruthy();
    } finally {
      delete process.env.EDGE_MODE;
    }
  });

  it('o que a pessoa respondeu vence: o vinho marcado sai, a cerveja sem álcool e a comida com álcool ficam', async () => {
    const c = await casa();
    await c.escolher('tirar');
    await q(`update produto set bebida_alcoolica = true where id = $1`, [c.vinho]);
    await q(`update produto set bebida_alcoolica = false where id = $1`, [c.cerveja]);
    agora(VIROU);
    const m = await menu(c.token);
    expect(nomes(m)).toEqual(TODOS.filter((n) => n !== 'Vinho da casa')); // o combo leva a cerveja, que a pessoa disse que não é
    expect(m.robo.bebida.fora).toEqual([{ id: c.vinho, nome: 'Vinho da casa' }]);
  });

  it('no banco sem a tabela da escolha (o da loja, e o dos outros testes), vende como sempre, também depois da data', async () => {
    const c = await casa();
    agora(VIROU);
    const execute = db.execute.bind(db);
    const espia = jest.spyOn(db, 'execute').mockImplementation((s: any) =>
      JSON.stringify(s?.queryChunks?.map((x: any) => x?.value ?? null) ?? '').includes('from bebida_internet')
        ? Promise.reject(Object.assign(new Error('relation "bebida_internet" does not exist'), { code: '42P01' }))
        : execute(s),
    );
    try {
      expect(nomes(await menu(c.token))).toEqual(TODOS);
      await expect(pedir(c, [{ produtoId: c.cerveja }])).resolves.toMatchObject({ ok: true });
    } finally {
      espia.mockRestore();
    }
  });

  it('sem conseguir ler a escolha, o cardápio abre como está; sem conseguir ler o cadastro na loja que tirou, sai também o que tem nome de bebida', async () => {
    const c = await casa();
    await c.escolher('tirar');
    agora(VIROU);
    const execute = db.execute.bind(db);
    const quebrar = (trecho: string) =>
      jest.spyOn(db, 'execute').mockImplementation((s: any) => {
        const texto = JSON.stringify(s?.queryChunks?.map((x: any) => x?.value ?? null) ?? '');
        return texto.includes(trecho) ? Promise.reject(new Error('o banco caiu nesta leitura')) : execute(s);
      });
    let espia = quebrar('from bebida_internet');
    try {
      expect(nomes(await menu(c.token))).toEqual(TODOS);
      await expect(pedir(c, [{ produtoId: c.cerveja }])).rejects.toThrow('o banco caiu nesta leitura'); // o fechamento não chuta
    } finally {
      espia.mockRestore();
    }
    espia = quebrar('with recursive partes');
    try {
      const m = await menu(c.token);
      expect(nomes(m)).not.toContain('Cerveja artesanal');
      expect(nomes(m)).not.toContain('Vinho da casa');
      expect(nomes(m)).toEqual(expect.arrayContaining(['Frango na cerveja', 'Suco de laranja', 'X-burger']));
    } finally {
      espia.mockRestore();
    }
  });

  it('o que sai do combo deixa de contar: sem a cerveja, ele volta ao cardápio', async () => {
    const c = await casa();
    await c.escolher('tirar');
    agora(VIROU);
    expect((await lerBebidas(db, c.t)).get(c.combo)).toMatchObject({ eh: 'sim', leva: ['Cerveja artesanal'] });
    await q(`update produto_combo_item set deleted_at = now() where combo_produto_id = $1 and componente_produto_id = $2`, [c.combo, c.cerveja]);
    expect((await lerBebidas(db, c.t)).get(c.combo)).toMatchObject({ eh: 'nao', leva: [] });
    expect(nomes(await menu(c.token))).toContain('Combo do happy hour');
  });
});
