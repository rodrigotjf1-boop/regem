import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { MOTIVO_EM_TODAS, MOTIVO_FORA_DE_VENDA } from '../../common/fora-de-venda';
import * as schema from '../../db/schema';
import { CashbackService } from '../cashback/cashback.service';
import { DeliveryService } from '../delivery/delivery.service';
import { EstoqueService } from '../estoque/estoque.service';
import { FichasService } from '../fichas/fichas.service';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { MisterAcoesService } from '../mister/mister-acoes.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { ProdutoService } from '../produto/produto.service';
import { VendasService } from '../vendas/vendas.service';
import { CardapioService } from './cardapio.service';
import { produtosQueNaoFecham } from './etapas-sem-como-fechar';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PRODUTO TIRADO DE VENDA (segurança dos alimentos) — contra Postgres (TEST_PG_URL), com os serviços de verdade.
//
// O prato que pode ter feito mal a alguém não volta sozinho por caminho nenhum: só com o PIN (`destravarForaDeVenda`, que o serviço da
// segurança dos alimentos chama depois de conferi-lo). Aqui, UM caso para cada caminho que religa um produto: a conta automática do estoque
// (com e sem loja), desligar a pausa automática, "Reativar" do estoque, a pausa por canal, a edição do cadastro, duplicar, reativar o
// inativo, juntar cópias, o combo novo ou editado e o Mister. E o que o cardápio digital mostra e aceita. O balcão, a comanda, o delivery, o totem e
// os canais estão em `vendas/fora-de-venda-nas-vendas-pg.spec.ts`; o servidor da loja, em `sync/fora-de-venda-no-sync-pg.spec.ts`.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fora-de-venda-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const ESGOTADO = 'Estoque do insumo esgotado';

descrever('o produto tirado de venda não volta sozinho (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const auditoria = { registrar: async () => undefined, registrarNaTransacao: async () => undefined } as any;
  const flash = { flashProdutos: async () => undefined, flashPausas: async () => undefined, flashPedidos: () => undefined } as any;
  const eventos = new EventEmitter2(); // sem ouvinte: nenhum recálculo automático — o teste decide quando
  const fichas = new FichasService(db);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
  const beneficio = () => new Proxy({}, { get: () => async () => undefined }) as any;
  const delivery = new DeliveryService(db, vendas, producao, beneficio(), beneficio(), eventos, flash);
  const cardapio = new CardapioService(db, vendas, delivery, {} as any, new FidelidadeService(db), new CashbackService(db), eventos, flash, auditoria);
  (cardapio as any).logger = { warn: () => undefined, log: () => undefined, error: () => undefined, debug: () => undefined };
  const produtos = new (ProdutoService as any)(db, auditoria, flash, fichas) as ProdutoService;
  const estoque = new (EstoqueService as any)(db, auditoria, eventos) as EstoqueService;
  const ator = { id: null, perfil: 'gerente' } as any;
  const quemMove = { colaboradorId: undefined, categoria: 'gerente' } as any;
  const empresas: string[] = [];
  const antes = { edge: process.env.EDGE_MODE, segredo: process.env.CLIENTE_TOKEN_SECRET, pix: process.env.PIX_SIMULADO };

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM
    delete process.env.PIX_SIMULADO;
    if (!process.env.JWT_SECRET && !antes.segredo) process.env.CLIENTE_TOKEN_SECRET = `teste-${randomUUID()}`;
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
  });
  afterAll(async () => {
    for (const [nome, valor] of [['EDGE_MODE', antes.edge], ['CLIENTE_TOKEN_SECRET', antes.segredo], ['PIX_SIMULADO', antes.pix]] as const) {
      if (valor === undefined) delete process.env[nome];
      else process.env[nome] = valor;
    }
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  }, 120_000);

  const inserir = async (tabela: string, valores: Record<string, unknown>): Promise<string> => {
    const ks = Object.keys(valores);
    const r = await q(`insert into ${tabela} (${ks.join(',')}) values (${ks.map((_, i) => `$${i + 1}`).join(',')}) returning id::text as id`, ks.map((k) => valores[k]));
    return r[0].id;
  };

  /**
   * Empresa com as lojas pedidas. O X-bacon (R$ 20) controla o estoque pela revenda do blend; o combo o leva como parte fixa; o "Monte o
   * seu" tem uma etapa em que ele é uma opção; o suco não tem nada a ver.
   */
  async function rede(nomesDasLojas: string[]) {
    const t = await inserir('empresa', { nome: 'teste fora de venda' });
    empresas.push(t);
    const lojas: string[] = [];
    for (const nome of nomesDasLojas) lojas.push(await inserir('unidade', { tenant_id: t, nome }));
    const cat = await inserir('categoria_produto', { tenant_id: t, nome: 'Lanches de teste' });
    const promocoes = await inserir('categoria_produto', { tenant_id: t, nome: 'Promoções de teste' });
    const blend = ((await estoque.createItem(t, { nome: 'Blend de teste', unidadeMedida: 'unidade' } as any, null, quemMove)) as any).id as string;
    const produtoNovo = (nome: string, preco: number, extra: Record<string, unknown> = {}) =>
      inserir('produto', { tenant_id: t, nome, categoria_id: cat, preco_venda: String(preco), vai_para_producao: false, controla_estoque: false, ...extra });
    const xbacon = await produtoNovo('X-bacon de teste', 20, { codigo: 'XB1', item_id: blend, item_fator: '1', controla_estoque: true });
    const suco = await produtoNovo('Suco de teste', 8, { codigo: 'SU1' });
    const combo = await produtoNovo('Combo de teste', 30, { codigo: 'CB1', tipo: 'combo' });
    for (const parte of [xbacon, suco]) await inserir('produto_combo_item', { tenant_id: t, combo_produto_id: combo, componente_produto_id: parte, quantidade: '1' });
    const monte = await produtoNovo('Monte o seu de teste', 25, { codigo: 'MO1' });
    // As três ligações que existem: pelo produto, só pelo código PDV dele, e a informativa (sem código), que guarda a ligação na origem.
    const opcoesDaEtapa: any[] = [
      await produtos.criarOpcaoCatalogo(t, { nome: 'Lanche X-bacon', codigoPdv: 'OPX1', produtoRefId: xbacon }),
      await produtos.criarOpcaoCatalogo(t, { nome: 'O mesmo pelo código', codigoPdv: 'XB1' }),
      await produtos.criarOpcaoCatalogo(t, { nome: 'O mesmo sem código', produtoRefId: xbacon }),
      await produtos.criarOpcaoCatalogo(t, { nome: 'Lanche de queijo', codigoPdv: 'OPQ1' }),
    ];
    const etapa: any = await produtos.criarComplemento(t, {
      nome: 'Escolha o lanche de teste',
      regra: 'varias_com_repeticao',
      itens: opcoesDaEtapa.map((o) => ({ opcaoId: o.id, preco: 0 })),
    });
    await produtos.setProdutoComplementos(t, monte, [etapa.id]);
    const opcao = async (nome: string) =>
      (await q(
        `select co.id from complemento_opcao co join complemento_grupo g on g.id = co.grupo_id where g.produto_id = $1 and co.nome = $2 and co.deleted_at is null`,
        [monte, nome],
      ))[0].id as string;
    const mover = (loja: string | null, tipo: 'entrada' | 'saida', quantidade: number) =>
      estoque.createMovimento(t, { itemId: blend, tipo, quantidade } as any, loja, quemMove);
    return {
      t, lojas, cat, promocoes, xbacon, suco, combo, monte, produtoNovo, mover,
      opcoesDoXbacon: [await opcao('Lanche X-bacon'), await opcao('O mesmo pelo código'), await opcao('O mesmo sem código')],
      opcaoQueijo: await opcao('Lanche de queijo'),
    };
  }
  type Rede = Awaited<ReturnType<typeof rede>>;

  const travar = (r: Rede, lojas: string[] | null, ids: string[]) => db.transaction((tx: any) => cardapio.travarForaDeVenda(tx, r.t, lojas, ids));
  const destravar = (r: Rede, loja: string | null, ids: string[]) => db.transaction((tx: any) => cardapio.destravarForaDeVenda(tx, r.t, loja, ids));
  /** A linha da pausa por loja, como está gravada. */
  const pausa = async (produtoId: string, loja: string) =>
    (await q(`select pausado, motivo from produto_pausa_estoque where produto_id = $1 and unidade_id = $2 and deleted_at is null`, [produtoId, loja]))[0] ?? null;
  const doProduto = async (id: string) =>
    (await q(
      `select ativo, controla_estoque, permite_negativo, pausado_estoque, pausa_motivo, disponivel_balcao, disponivel_cardapio, canais_pausados, preco_venda::float8 as preco from produto where id = $1`,
      [id],
    ))[0];
  const TRAVADA = { pausado: true, motivo: MOTIVO_FORA_DE_VENDA };
  /** A recusa de quem religa à mão. */
  const recusa = (p: Promise<any>) =>
    p.then(
      () => {
        throw new Error('devia ter sido recusado');
      },
      (e: any) => ({ status: e?.getStatus?.(), code: e?.getResponse?.()?.code, mensagem: e?.getResponse?.()?.message ?? String(e?.message ?? e) }),
    );
  const FORA_AQUI = expect.objectContaining({ status: 409, code: 'FORA_DE_VENDA' });

  // ── pôr e tirar a trava ───────────────────────────────────────────────────

  it('tirar de venda numa loja não mexe na outra; nas duas, o produto fica pausado em todas; repetir não grava de novo', async () => {
    const r = await rede(['Loja A', 'Loja B']);
    const [a, b] = r.lojas;
    await r.mover(a, 'entrada', 5);
    await r.mover(b, 'entrada', 5);
    const primeira = await travar(r, [a], [r.xbacon]);
    expect(primeira.pausas).toHaveLength(1);
    expect(primeira.produtos).toEqual([]); // a outra loja vende: o produto não está fora em todas
    expect(await pausa(r.xbacon, a)).toEqual(TRAVADA);
    expect(await pausa(r.xbacon, b)).toBeNull();
    expect(await doProduto(r.xbacon)).toMatchObject({ pausado_estoque: false, pausa_motivo: null });
    expect(await travar(r, [a], [r.xbacon])).toEqual({ pausas: [], produtos: [] }); // dois toques

    expect((await travar(r, [b], [r.xbacon])).produtos).toEqual([r.xbacon]);
    // O campo do produto diz "em todas", com outro motivo: a trava mora na linha de cada loja, e sai de uma por vez.
    expect(await doProduto(r.xbacon)).toMatchObject({ pausado_estoque: true, pausa_motivo: MOTIVO_EM_TODAS });

    const volta = await destravar(r, b, [r.xbacon]);
    expect(volta.pausas).toHaveLength(1);
    expect(await pausa(r.xbacon, a)).toEqual(TRAVADA);
    expect(await doProduto(r.xbacon)).toMatchObject({ pausado_estoque: false, pausa_motivo: null });
    // O produto da outra empresa com a mesma chamada não é achado.
    const outra = await rede(['Loja X']);
    expect(await travar(outra, [outra.lojas[0]], [r.suco])).toEqual({ pausas: [], produtos: [] });
    expect(await travar(outra, [a], [outra.suco])).toEqual({ pausas: [], produtos: [] }); // nem a loja da outra
  });

  // ── cada caminho que religa ───────────────────────────────────────────────

  it('a conta automática do estoque não o repõe quando o insumo entra, nem troca o motivo quando acaba (com loja)', async () => {
    const r = await rede(['Loja A', 'Loja B']);
    const [a, b] = r.lojas;
    await r.mover(a, 'entrada', 5);
    await r.mover(b, 'entrada', 5);
    await travar(r, [a], [r.xbacon]);
    await cardapio.sincronizarEsgotados(r.t); // tem estoque: antes, o cálculo o devolvia à venda
    expect(await pausa(r.xbacon, a)).toEqual(TRAVADA);
    await r.mover(a, 'saida', 5);
    await r.mover(b, 'saida', 5);
    await cardapio.sincronizarEsgotados(r.t);
    expect(await pausa(r.xbacon, a)).toEqual(TRAVADA); // continua a trava, não vira "esgotado"
    expect(await pausa(r.xbacon, b)).toEqual({ pausado: true, motivo: ESGOTADO }); // a outra loja segue o estoque dela
    expect(await doProduto(r.xbacon)).toMatchObject({ pausado_estoque: true }); // fora nas duas
    await r.mover(a, 'entrada', 9);
    await r.mover(b, 'entrada', 9);
    await cardapio.sincronizarEsgotados(r.t);
    expect(await pausa(r.xbacon, a)).toEqual(TRAVADA);
    expect(await pausa(r.xbacon, b)).toMatchObject({ pausado: false }); // e a outra volta sozinha, como sempre
    expect(await doProduto(r.xbacon)).toMatchObject({ pausado_estoque: false });
  });

  it('a conta automática na empresa sem loja cadastrada também não o repõe; a loja cadastrada depois nasce com ele fora', async () => {
    const r = await rede([]);
    await r.mover(null, 'entrada', 5);
    expect(await travar(r, null, [r.xbacon])).toEqual({ pausas: [], produtos: [r.xbacon] });
    await cardapio.sincronizarEsgotados(r.t);
    expect(await doProduto(r.xbacon)).toMatchObject({ pausado_estoque: true, pausa_motivo: MOTIVO_FORA_DE_VENDA });
    // A empresa cadastra a primeira loja: a trava do produto continua valendo nela, e a conta por loja também a respeita.
    const nova = await inserir('unidade', { tenant_id: r.t, nome: 'Loja nova' });
    await r.mover(nova, 'entrada', 5);
    await cardapio.sincronizarEsgotados(r.t);
    expect(await doProduto(r.xbacon)).toMatchObject({ pausado_estoque: true, pausa_motivo: MOTIVO_FORA_DE_VENDA });
    expect(await recusa(produtos.pausaDoCanal(r.t, r.xbacon, 'regem', false, ator, nova))).toEqual(FORA_AQUI);
    // Voltar a vender ali tira a trava do produto.
    await destravar(r, nova, [r.xbacon]);
    expect(await doProduto(r.xbacon)).toMatchObject({ pausado_estoque: false, pausa_motivo: null });
  });

  it('desligar a pausa automática tira a pausa do estoque e deixa a trava', async () => {
    const r = await rede(['Loja A', 'Loja B']);
    const [a, b] = r.lojas;
    await r.mover(b, 'entrada', 1);
    await r.mover(b, 'saida', 1);
    await travar(r, [a], [r.xbacon]);
    await cardapio.sincronizarEsgotados(r.t);
    expect(await pausa(r.xbacon, b)).toEqual({ pausado: true, motivo: ESGOTADO });
    await cardapio.setAutoPausa(r.t, false);
    expect(await pausa(r.xbacon, b)).toMatchObject({ pausado: false });
    expect(await pausa(r.xbacon, a)).toEqual(TRAVADA);
    // Fora nas duas: desligar não abre nenhuma, nem o campo do produto.
    await travar(r, [b], [r.xbacon]);
    await cardapio.setAutoPausa(r.t, true);
    await cardapio.setAutoPausa(r.t, false);
    expect([await pausa(r.xbacon, a), await pausa(r.xbacon, b)]).toEqual([TRAVADA, TRAVADA]);
    expect(await doProduto(r.xbacon)).toMatchObject({ pausado_estoque: true });
  });

  it('"Reativar" do estoque: recusado na loja em uso; de outra loja, libera as outras e diz onde ele segue fora', async () => {
    const r = await rede(['Loja A', 'Loja B']);
    const [a, b] = r.lojas;
    await r.mover(b, 'saida', 1);
    await travar(r, [a], [r.xbacon]);
    await cardapio.sincronizarEsgotados(r.t);
    expect(await recusa(produtos.permiteNegativo(r.t, r.xbacon, true, a))).toEqual({
      status: 409,
      code: 'FORA_DE_VENDA',
      mensagem: 'X-bacon de teste: fora de venda na loja Loja A. Quem volta a vender é o gerente ou o presidente, com o PIN, em Cadastros › Cardápio.',
    });
    expect(await doProduto(r.xbacon)).toMatchObject({ permite_negativo: false }); // recusou antes de gravar
    expect(await produtos.permiteNegativo(r.t, r.xbacon, true, b)).toMatchObject({ lojasLiberadas: 1, lojasForaDeVenda: ['Loja A'] });
    expect(await pausa(r.xbacon, a)).toEqual(TRAVADA);
    expect(await pausa(r.xbacon, b)).toMatchObject({ pausado: false });
    // Fora em todas: nem de "todas as lojas". Desmarcar ("voltar ao controle normal") nunca é recusado.
    await travar(r, [b], [r.xbacon]);
    expect(await recusa(produtos.permiteNegativo(r.t, r.xbacon, true, null))).toMatchObject({ status: 409, mensagem: expect.stringContaining('fora de venda em todas as lojas') });
    await expect(produtos.permiteNegativo(r.t, r.xbacon, false, a)).resolves.toMatchObject({ permiteNegativo: false });
  });

  it('a pausa por canal: retomar é recusado na loja em uso; pausar segue; de outra loja, retoma e diz onde ele segue fora', async () => {
    const r = await rede(['Loja A', 'Loja B']);
    const [a, b] = r.lojas;
    await travar(r, [a], [r.xbacon]);
    await expect(produtos.pausaDoCanal(r.t, r.xbacon, 'regem', true, ator, a)).resolves.toMatchObject({ mudou: true });
    await expect(produtos.pausaDoCanal(r.t, r.xbacon, '99food', true, ator, a)).resolves.toMatchObject({ mudou: true });
    for (const canal of ['regem', '99food', 'ifood', 'gogem']) expect(await recusa(produtos.pausaDoCanal(r.t, r.xbacon, canal, false, ator, a))).toEqual(FORA_AQUI);
    expect(await doProduto(r.xbacon)).toMatchObject({ disponivel_balcao: false, disponivel_cardapio: false, canais_pausados: ['99food'] });
    expect(await produtos.pausaDoCanal(r.t, r.xbacon, 'regem', false, ator, b)).toMatchObject({ mudou: true, lojasForaDeVenda: ['Loja A'] });
    expect(await produtos.pausaDoCanal(r.t, r.xbacon, 'regem', false, ator, null)).toMatchObject({ mudou: false, lojasForaDeVenda: ['Loja A'] });
    expect(await pausa(r.xbacon, a)).toEqual(TRAVADA);
  });

  it('a edição do cadastro: religar é recusado; mudar o preço segue; desligar o controle de estoque não o devolve à venda', async () => {
    const r = await rede(['Loja A']);
    const [a] = r.lojas;
    await travar(r, [a], [r.xbacon]);
    await q(`update produto set disponivel_cardapio = false, canais_pausados = '["ifood","99food"]'::jsonb where id = $1`, [r.xbacon]);
    const editar = (dto: any, unidade: string | null = a) => produtos.atualizar(r.t, r.xbacon, dto, ator, true, unidade);
    expect(await recusa(editar({ disponivelCardapio: true }))).toEqual(FORA_AQUI); // "Retomar"
    expect(await recusa(editar({ canaisPausados: ['99food'] }))).toEqual(FORA_AQUI); // o iFood sai dos pausados
    expect(await recusa(editar({ disponivelCardapio: true }, null))).toEqual(FORA_AQUI); // a empresa de uma loja, em "todas as lojas"
    expect(await doProduto(r.xbacon)).toMatchObject({ disponivel_cardapio: false, canais_pausados: ['ifood', '99food'] });
    // O que não religa nada passa: a tela manda a edição inteira, com os canais como estão.
    await editar({ precoVenda: 22, disponivelBalcao: true, disponivelCardapio: false, canaisPausados: ['99food', 'ifood', 'gogem'] });
    expect(await doProduto(r.xbacon)).toMatchObject({ preco: 22, disponivel_cardapio: false });
    await editar({ controlaEstoque: false });
    expect(await pausa(r.xbacon, a)).toEqual(TRAVADA);
    expect(await doProduto(r.xbacon)).toMatchObject({ controla_estoque: false, pausado_estoque: true, pausa_motivo: MOTIVO_EM_TODAS });
  });

  it('desligar o controle de estoque com a trava só numa loja: a outra sai do esgotado, como sempre', async () => {
    const r = await rede(['Loja A', 'Loja B']);
    const [a, b] = r.lojas;
    await r.mover(b, 'saida', 1);
    await travar(r, [a], [r.xbacon]);
    await cardapio.sincronizarEsgotados(r.t);
    expect(await doProduto(r.xbacon)).toMatchObject({ pausado_estoque: true });
    await produtos.atualizar(r.t, r.xbacon, { controlaEstoque: false } as any, ator, true, a);
    expect(await pausa(r.xbacon, a)).toEqual(TRAVADA);
    expect(await pausa(r.xbacon, b)).toMatchObject({ pausado: false });
    expect(await doProduto(r.xbacon)).toMatchObject({ controla_estoque: false, pausado_estoque: false, pausa_motivo: null });
  });

  it('duplicar, reativar o inativo e juntar cópias: recusados com ele fora de venda em alguma loja', async () => {
    const r = await rede(['Loja A', 'Loja B']);
    const [a, b] = r.lojas;
    await travar(r, [a], [r.xbacon]);
    expect(await recusa(produtos.duplicar(r.t, r.xbacon))).toMatchObject({ status: 409, code: 'FORA_DE_VENDA', mensagem: expect.stringContaining('na loja Loja A') });
    expect(await q(`select count(*)::int as n from produto where tenant_id = $1 and nome like 'X-bacon%'`, [r.t])).toEqual([{ n: 1 }]);

    await q(`update produto set ativo = false where id = $1`, [r.xbacon]);
    expect(await recusa(produtos.reativarProduto(r.t, r.xbacon, ator, a))).toEqual(FORA_AQUI);
    expect(await doProduto(r.xbacon)).toMatchObject({ ativo: false });
    await expect(produtos.reativarProduto(r.t, r.xbacon, ator, b)).resolves.toMatchObject({ ativo: true }); // na loja B ele pode vender
    expect(await pausa(r.xbacon, a)).toEqual(TRAVADA);

    // A cópia sem código que ficou à venda: juntar ligaria o original pelo cadastro dela, e o contrário também.
    const copia = await r.produtoNovo('X-bacon de teste (cópia)', 20, { categoria_id: r.promocoes });
    const par = async () => ((await produtos.copiasParaJuntar(r.t)) as any).pares.find((x: any) => x.copia.id === copia);
    const p = await par();
    const corpo = {
      originalId: p.original.id,
      esperado: {
        categoriasAcrescentadas: p.efeito.categoriasAcrescentadas.map((c: any) => c.id),
        canaisLigadosNoOriginal: p.efeito.canaisLigadosNoOriginal,
        recorrenciasTrocadas: (p.efeito.recorrenciasTrocadas ?? []).map((x: any) => x.id),
      },
    };
    expect(await recusa(produtos.juntarCopia(r.t, copia, corpo, ator))).toEqual(FORA_AQUI);
    expect(await doProduto(copia)).toMatchObject({ ativo: true });
    await destravar(r, a, [r.xbacon]);
    await expect(produtos.juntarCopia(r.t, copia, corpo, ator)).resolves.toMatchObject({ copia: { id: copia, ativo: false } });
  });

  it('num combo: não entra num combo novo nem na edição de outro; o combo que já o tinha continua editável', async () => {
    const r = await rede(['Loja A', 'Loja B']);
    await travar(r, [r.lojas[0]], [r.xbacon]);
    const novo = { nome: 'Combo novo de teste', tipo: 'combo', categoriaId: r.cat, precoVenda: 40, combo: [{ componenteProdutoId: r.xbacon, quantidade: 1 }] };
    expect(await recusa(produtos.criar(r.t, randomUUID(), 'gerente', novo as any))).toEqual(FORA_AQUI);
    expect(await q(`select count(*)::int as n from produto where tenant_id = $1 and nome = 'Combo novo de teste'`, [r.t])).toEqual([{ n: 0 }]);
    const outroCombo = await r.produtoNovo('Combo de suco de teste', 12, { tipo: 'combo' });
    await inserir('produto_combo_item', { tenant_id: r.t, combo_produto_id: outroCombo, componente_produto_id: r.suco, quantidade: '1' });
    const comPartes = (id: string, partes: string[]) =>
      produtos.atualizar(r.t, id, { combo: partes.map((x) => ({ componenteProdutoId: x, quantidade: 1 })) } as any, ator, true, null);
    expect(await recusa(comPartes(outroCombo, [r.suco, r.xbacon]))).toEqual(FORA_AQUI);
    await expect(comPartes(r.combo, [r.xbacon, r.suco])).resolves.toBeTruthy(); // já estava lá: salvar o combo não é pôr de novo
  });

  // ── o cadastro e o cardápio digital ───────────────────────────────────────

  it('a lista e o produto dizem que ele está fora de venda; quem não está não ganha campo nenhum', async () => {
    const r = await rede(['Loja A', 'Loja B']);
    const [a, b] = r.lojas;
    await r.mover(a, 'entrada', 5);
    await r.mover(b, 'entrada', 5);
    const achar = async (loja: string | null, id = r.xbacon) => ((await produtos.listar(r.t, false, loja)) as any[]).find((p) => p.id === id);
    const semTrava = await achar(a);
    expect(Object.keys(semTrava)).not.toEqual(expect.arrayContaining(['foraDeVenda']));
    await travar(r, [a], [r.xbacon]);
    expect(await achar(a)).toMatchObject({ foraDeVenda: true, lojasForaDeVenda: [], pausadoEstoque: true });
    expect(await achar(null)).toMatchObject({ foraDeVenda: true, lojasForaDeVenda: ['Loja A'], lojasPausadas: ['Loja A'] });
    expect(await achar(b)).toEqual({ ...semTrava, updatedAt: (await achar(b)).updatedAt }); // na outra loja, como antes
    expect(Object.keys(await achar(a, r.suco))).not.toEqual(expect.arrayContaining(['foraDeVenda']));

    expect(await produtos.getOne(r.t, r.xbacon, { unidadeAtual: a })).toMatchObject({ foraDeVenda: true });
    expect(await produtos.getOne(r.t, r.xbacon, { unidadeAtual: b })).not.toHaveProperty('foraDeVenda');
    // A opção que É o prato some de quem vende na loja em que ele está fora.
    const opcoes = async (loja: string | null) => ((await produtos.getOne(r.t, r.monte, { unidadeAtual: loja })) as any).complementos[0].opcoes.map((o: any) => o.id);
    expect(await opcoes(a)).toEqual([r.opcaoQueijo]);
    expect(new Set(await opcoes(b))).toEqual(new Set([...r.opcoesDoXbacon, r.opcaoQueijo]));
    expect(await opcoes(null)).toEqual([r.opcaoQueijo]); // sem loja em uso, o de alguma
  });

  describe('o cardápio digital', () => {
    const abrir = async (r: Rede, unidade: string | null, modo = 'retirada') => {
      const token = `tk-${randomUUID()}`;
      await inserir('cardapio_config', { tenant_id: r.t, unidade_id: unidade, token, ativo: true, modo, pagamentos: '["pix","cartao","entrega"]' });
      return token;
    };
    const naVitrine = async (token: string) => new Map<string, any>(((await cardapio.menu(token)) as any).produtos.map((p: any) => [p.id, p]));
    const pedir = (token: string, itens: any[]) =>
      cardapio.receberPedido(token, {
        tipo: 'retirada',
        cliente: 'Cliente de teste',
        telefone: `219${Math.floor(10000000 + Math.random() * 89999999)}`,
        formaPagamento: 'entrega',
        confirmarRepetido: true,
        itens: itens.map((i) => ({ quantidade: 1, ...i })),
      } as any) as Promise<any>;
    const recusaAoCliente = (p: Promise<any>) => recusa(p);

    it('na loja em que ele saiu: esgotado na vitrine, fora das opções, e o pedido é recusado sem dizer por quê', async () => {
      const r = await rede(['Loja A', 'Loja B']);
      const [a, b] = r.lojas;
      const [daA, daB] = [await abrir(r, a), await abrir(r, b)];
      await r.mover(a, 'entrada', 5);
      await r.mover(b, 'entrada', 5);
      await travar(r, [a], [r.xbacon]);
      const vitrine = await naVitrine(daA);
      expect(vitrine.get(r.xbacon)).toMatchObject({ esgotado: true });
      expect(vitrine.get(r.suco)).toMatchObject({ esgotado: false });
      expect(vitrine.get(r.monte).grupos[0].opcoes.map((o: any) => o.id)).toEqual([r.opcaoQueijo]);
      const NEUTRA = { status: 400, mensagem: 'X-bacon de teste: não está disponível no momento. Tire do pedido para continuar.' };
      expect(await recusaAoCliente(pedir(daA, [{ produtoId: r.xbacon }]))).toMatchObject(NEUTRA);
      expect(await recusaAoCliente(pedir(daA, [{ produtoId: r.combo }]))).toMatchObject(NEUTRA); // a parte fixa do combo
      for (const opcao of r.opcoesDoXbacon) expect(await recusaAoCliente(pedir(daA, [{ produtoId: r.monte, complementos: [opcao] }]))).toMatchObject(NEUTRA); // a opção escolhida
      await expect(pedir(daA, [{ produtoId: r.monte, complementos: [r.opcaoQueijo] }])).resolves.toMatchObject({ ok: true });
      await expect(pedir(daA, [{ produtoId: r.suco }])).resolves.toMatchObject({ ok: true });
      // Na outra loja nada muda.
      const daOutra = await naVitrine(daB);
      expect(daOutra.get(r.xbacon)).toMatchObject({ esgotado: false });
      expect(daOutra.get(r.monte).grupos[0].opcoes).toHaveLength(4);
      await expect(pedir(daB, [{ produtoId: r.xbacon }, { produtoId: r.monte, complementos: [r.opcoesDoXbacon[0]] }])).resolves.toMatchObject({ ok: true });
    });

    it('no cardápio da rede (sem loja): fora em ALGUMA loja já é fora ali', async () => {
      const r = await rede(['Loja A', 'Loja B']);
      await r.mover(r.lojas[0], 'entrada', 5);
      await r.mover(r.lojas[1], 'entrada', 5);
      const daRede = await abrir(r, null);
      expect((await naVitrine(daRede)).get(r.xbacon)).toMatchObject({ esgotado: false });
      await travar(r, [r.lojas[0]], [r.xbacon]);
      expect((await naVitrine(daRede)).get(r.xbacon)).toMatchObject({ esgotado: true });
      expect(await recusaAoCliente(pedir(daRede, [{ produtoId: r.xbacon }]))).toMatchObject({ status: 400 });
    });

    it('o "Peça também" não o sugere', async () => {
      const r = await rede(['Loja A']);
      const [a] = r.lojas;
      await r.mover(a, 'entrada', 5);
      const token = await abrir(r, a);
      await inserir('produto_sugestao', { tenant_id: r.t, produto_id: r.suco, sugerido_id: r.xbacon });
      const sugeridos = async () => JSON.stringify(await cardapio.pecaTambem(token, r.suco));
      expect(await sugeridos()).toContain(r.xbacon);
      await travar(r, [a], [r.xbacon]);
      expect(await sugeridos()).not.toContain(r.xbacon);
    });
  });

  it('o Mister não o devolve pela conversa: nem propõe na loja em que ele saiu, nem o "Autorizar" de antes o religa', async () => {
    const r = await rede(['Loja A', 'Loja B']);
    const [a, b] = r.lojas;
    await produtos.pausaDoCanal(r.t, r.xbacon, 'regem', true, ator, a);
    const pessoa = randomUUID();
    const escopo = {
      tenantId: r.t, colaboradorId: pessoa, empresa: 'teste', nome: 'Pessoa de teste', nivel: 'presidente', presa: null, semLoja: false, permissoes: {}, verValores: true,
      lojas: r.lojas.map((id, i) => ({ id, nome: `Loja ${'AB'[i]}` })), lojaUnica: false,
    } as any;
    const gravadas: any[] = [];
    const propostas = { gravarDaConversa: async (...x: any[]) => (gravadas.push(x), { id: randomUUID(), venceEm: new Date(Date.now() + 600_000) }) };
    const mister = new (MisterAcoesService as any)(db, { escopoDaTela: async () => escopo }, propostas, undefined, undefined, undefined, undefined, undefined, produtos) as MisterAcoesService;
    const pedir = (loja: string | null) => mister.propor(escopo, { acao: 'reativar_produto', produto: 'X-bacon de teste', canais: ['cardapio'] }, { atual: loja, nome: 'Loja' });
    const fazer = (loja: string | null) =>
      mister.executar({ id: randomUUID(), tenantId: r.t, unidadeId: loja, procedimento: 'reativar_produto', autorizadaPor: pessoa, parametros: { acao: 'reativar_produto', colaboradorId: pessoa, produtoId: r.xbacon, nome: 'X-bacon de teste', produto: 'X-bacon de teste', canais: ['regem'] } });
    expect(await pedir(a)).toMatchObject({ ok: true }); // sem a trava, propõe como sempre
    expect(gravadas).toHaveLength(1);

    await travar(r, [a], [r.xbacon]); // tirado de venda entre a pergunta e o toque
    const FRASE = 'X-bacon de teste: fora de venda na loja Loja A. Quem volta a vender é o gerente ou o presidente, com o PIN, em Cadastros › Cardápio.';
    const recusada: any = await pedir(a);
    expect(recusada.ok).toBe(false);
    expect(JSON.stringify(recusada)).toContain(FRASE);
    expect(gravadas).toHaveLength(1); // nenhuma proposta nova
    const NAO_FEITO = { feita: false, texto: `o Regem recusou: ${FRASE} Nada foi feito.` };
    expect(await fazer(a)).toEqual(NAO_FEITO);
    expect(await doProduto(r.xbacon)).toMatchObject({ disponivel_balcao: false, disponivel_cardapio: false });
    // Os canais ligados no cadastro não bastam para dizer "feito" na loja em que ele está fora.
    await q(`update produto set disponivel_balcao = true, disponivel_cardapio = true where id = $1`, [r.xbacon]);
    expect(await fazer(a)).toEqual(NAO_FEITO);
    // Na outra loja ele pode vender: a pausa do canal sai, e a resposta diz onde ele segue fora.
    await produtos.pausaDoCanal(r.t, r.xbacon, 'regem', true, ator, b);
    expect(await pedir(b)).toMatchObject({ ok: true });
    const feito = await fazer(b);
    expect(feito).toMatchObject({ feita: true });
    expect(feito.texto).toMatch(/reativado .* Ele segue fora de venda na loja Loja A\.$/);
    expect(await pausa(r.xbacon, a)).toEqual(TRAVADA);
    // Pausar nunca é recusado por causa da trava.
    expect(await mister.propor(escopo, { acao: 'pausar_produto', produto: 'X-bacon de teste', canais: ['cardapio'] }, { atual: a, nome: 'Loja A' })).toMatchObject({ ok: true });
  });

  it('a etapa que exige escolha e fica sem opções que bastem conta como no totem: na loja em que ele saiu e, sem loja, em alguma', async () => {
    const r = await rede(['Loja A', 'Loja B']);
    const [a, b] = r.lojas;
    const etapa: any = await produtos.criarComplemento(r.t, {
      nome: 'Dois lanches diferentes de teste',
      regra: 'varias_sem_repeticao',
      obrigatorio: true,
      min: 2,
      max: 2,
      itens: (await q(`select id from opcao where tenant_id = $1 and codigo_pdv in ('OPX1', 'OPQ1')`, [r.t])).map((o: any) => ({ opcaoId: o.id, preco: 0 })),
    } as any);
    const dupla = await r.produtoNovo('Dupla de teste', 40, { codigo: 'DU1' });
    await produtos.setProdutoComplementos(r.t, dupla, [etapa.id]);
    expect(await produtosQueNaoFecham(db, r.t, a)).toEqual({});
    await travar(r, [a], [r.xbacon]);
    const travaEm = { [dupla]: { etapa: 'Dois lanches diferentes de teste', pede: 2, tem: 1 } };
    expect(await produtosQueNaoFecham(db, r.t, a)).toEqual(travaEm);
    expect(await produtosQueNaoFecham(db, r.t, b)).toEqual({});
    expect(await produtosQueNaoFecham(db, r.t)).toEqual(travaEm);
  });

  // ── voltar a vender ───────────────────────────────────────────────────────

  it('voltar a vender com o insumo zerado: volta como esgotado comum, e a conta automática o religa quando o insumo entra', async () => {
    const r = await rede(['Loja A']);
    const [a] = r.lojas;
    await r.mover(a, 'entrada', 3);
    await travar(r, [a], [r.xbacon, r.suco]);
    await r.mover(a, 'saida', 3);
    const volta = await destravar(r, a, [r.xbacon, r.suco]);
    expect(volta.esgotados).toEqual([r.xbacon]);
    expect(volta.pausas).toHaveLength(2);
    expect(await pausa(r.xbacon, a)).toEqual({ pausado: true, motivo: ESGOTADO });
    expect(await pausa(r.suco, a)).toEqual({ pausado: false, motivo: null });
    await r.mover(a, 'entrada', 2);
    await cardapio.sincronizarEsgotados(r.t);
    expect(await pausa(r.xbacon, a)).toMatchObject({ pausado: false });
    // Quem não está fora de venda não é mexido por esta porta: ela não serve para tirar o esgotado de ninguém.
    await r.mover(a, 'saida', 2);
    await cardapio.sincronizarEsgotados(r.t);
    expect(await destravar(r, a, [r.xbacon])).toMatchObject({ pausas: [], produtos: [] });
    expect(await pausa(r.xbacon, a)).toEqual({ pausado: true, motivo: ESGOTADO });
  });
});
