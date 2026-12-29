import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { CardapioService } from '../cardapio/cardapio.service';
import { DeliveryService } from '../delivery/delivery.service';
import { FichasService } from '../fichas/fichas.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { CatalogoIntegracaoService } from '../integracao-api/catalogo-integracao.service';
import { Food99CatalogoEnvioService } from '../integracoes/food99/food99-catalogo-envio.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { ProdutoService } from '../produto/produto.service';
import { VendasService } from './vendas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PRODUTO TIRADO DE VENDA NAS VENDAS — contra Postgres (TEST_PG_URL), com os serviços de verdade.
//
// O prato que pode ter feito mal a alguém não sai por porta nenhuma da loja: o balcão, a comanda, o pedido lançado à mão, o item posto num
// pedido já aceito e o totem antes de cobrar recusam. O que o cliente JÁ PAGOU nunca é recusado (o dinheiro ficaria sem o pedido): a venda
// entra e a resposta diz o que não pode ser entregue. E o que vai à 99, à TV e à planilha. Os caminhos que RELIGAM o produto estão em
// `cardapio/fora-de-venda-pg.spec.ts`.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fora-de-venda-nas-vendas-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('o produto tirado de venda no balcão, na comanda, no delivery, no totem e nos canais (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const auditoria = { registrar: async () => undefined, registrarNaTransacao: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const flash = { flashProdutos: async () => undefined, flashPausas: async () => undefined, flashPedidos: () => undefined } as any;
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
  const produtos = new (ProdutoService as any)(db, auditoria, flash, new FichasService(db)) as ProdutoService;
  const beneficio = () => new Proxy({}, { get: () => async () => undefined }) as any;
  const delivery = new DeliveryService(db, vendas, producao, beneficio(), beneficio(), eventos, flash);
  const u = undefined as any;
  const cardapio = new CardapioService(db, u, u, u, u, u, eventos, flash);
  for (const s of [vendas, delivery, cardapio] as any[]) s.logger = { warn: () => undefined, log: () => undefined, error: () => undefined, debug: () => undefined };
  const empresas: string[] = [];
  const edgeAntes = process.env.EDGE_MODE;

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM
    for (const tabela of [
      `edge_status (equipamento_id uuid primary key, tenant_id uuid not null, unidade_id uuid, versao text, estado text,
         ultimo_sync timestamptz, disco_livre_mb integer, clientes integer, fingerprint text, saude jsonb, erro text,
         recebido_em timestamptz not null default now())`,
      `edge_heartbeat (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid,
         recebido_em timestamptz not null default now())`,
    ])
      await pool.query(`create table if not exists ${tabela}`).catch((e: any) => {
        if (!['23505', '42P07'].includes(e?.code)) throw e;
      });
  });
  afterAll(async () => {
    if (edgeAntes !== undefined) process.env.EDGE_MODE = edgeAntes;
    if (empresas.length) {
      for (const t of ['pedido_envio', 'pedido_notificacao', 'impressao_job', 'producao_pedido', 'pedido_externo', 'lancamento_caixa', 'comanda', 'caixa_sessao'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  }, 120_000);

  const inserir = async (tabela: string, valores: Record<string, unknown>): Promise<string> => {
    const ks = Object.keys(valores);
    const r = await q(`insert into ${tabela} (${ks.join(',')}) values (${ks.map((_, i) => `$${i + 1}`).join(',')}) returning id::text as id`, ks.map((k) => valores[k]));
    return r[0].id;
  };

  /** Lojas A e B; o lanche (R$ 20) sai de venda na A; o suco (R$ 8) segue; o combo leva o lanche; o "Monte" o tem como opção. */
  async function loja() {
    const t = await inserir('empresa', { nome: 'teste fora de venda nas vendas' });
    empresas.push(t);
    const a = await inserir('unidade', { tenant_id: t, nome: 'Loja A' });
    const b = await inserir('unidade', { tenant_id: t, nome: 'Loja B' });
    const funcao = await inserir('funcao', { tenant_id: t, nome: 'Presidente', categoria: 'presidente' });
    const ator = await inserir('colaborador', { tenant_id: t, nome: 'Pessoa de teste', funcao_id: funcao });
    for (const unidade of [a, b]) await inserir('caixa_sessao', { tenant_id: t, unidade_id: unidade, status: 'aberta', origem: 'pdv', aberta_por_id: ator });
    const totem = await inserir('equipamento', { tenant_id: t, unidade_id: a, tipo: 'totem', nome: 'Totem de teste', token: randomUUID(), ativo: true });
    const cat = await inserir('categoria_produto', { tenant_id: t, nome: 'Lanches de teste' });
    const produto = (codigo: string, nome: string, preco: number, extra: Record<string, unknown> = {}) =>
      inserir('produto', { tenant_id: t, codigo, nome, categoria_id: cat, preco_venda: String(preco), vai_para_producao: false, controla_estoque: false, ...extra });
    const lanche = await produto('LT1', 'Lanche de teste', 20);
    const suco = await produto('SU1', 'Suco de teste', 8);
    const combo = await produto('CB1', 'Combo de teste', 25, { tipo: 'combo' });
    for (const parte of [lanche, suco]) await inserir('produto_combo_item', { tenant_id: t, combo_produto_id: combo, componente_produto_id: parte, quantidade: '1' });
    const monte = await produto('MO1', 'Monte o seu de teste', 22);
    const opcaoLanche: any = await produtos.criarOpcaoCatalogo(t, { nome: 'O lanche', codigoPdv: 'OPL', produtoRefId: lanche });
    const opcaoQueijo: any = await produtos.criarOpcaoCatalogo(t, { nome: 'O de queijo', codigoPdv: 'OPQ' });
    const etapa: any = await produtos.criarComplemento(t, {
      nome: 'Escolha de teste',
      regra: 'varias_com_repeticao',
      itens: [{ opcaoId: opcaoLanche.id, preco: 0 }, { opcaoId: opcaoQueijo.id, preco: 0 }],
    });
    await produtos.setProdutoComplementos(t, monte, [etapa.id]);
    const daEtapa = async (nome: string) =>
      (await q(
        `select co.id from complemento_opcao co join complemento_grupo g on g.id = co.grupo_id where g.produto_id = $1 and co.nome = $2 and co.deleted_at is null`,
        [monte, nome],
      ))[0].id as string;
    return { t, a, b, ator, totem, lanche, suco, combo, monte, opLanche: await daEtapa('O lanche'), opQueijo: await daEtapa('O de queijo') };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;

  const travar = (l: Loja, lojas = [l.a], ids = [l.lanche]) => db.transaction((tx: any) => cardapio.travarForaDeVenda(tx, l.t, lojas, ids));
  const recusa = (p: Promise<any>) =>
    p.then(
      () => {
        throw new Error('devia ter sido recusado');
      },
      (e: any) => ({ status: e?.getStatus?.(), code: e?.getResponse?.()?.code, mensagem: e?.getResponse?.()?.message ?? String(e?.message ?? e) }),
    );
  const FORA = {
    status: 409,
    code: 'FORA_DE_VENDA',
    mensagem: 'Lanche de teste: fora de venda nesta loja. Quem volta a vender é o gerente ou o presidente, com o PIN, em Cadastros › Cardápio.',
  };
  const quantas = async (tabela: string, l: Loja) => Number((await q(`select count(*)::int as n from ${tabela} where tenant_id = $1`, [l.t]))[0].n);

  // ── balcão ────────────────────────────────────────────────────────────────

  const vender = (l: Loja, itens: any[], extra: any = {}) =>
    vendas.vendaBalcao(l.t, l.ator, 'presidente', { itens: itens.map((i) => ({ quantidade: 1, ...i })), forma: 'dinheiro', unidadeId: l.a, ...extra } as any, null) as Promise<any>;

  it('balcão: recusa o prato, o combo que o leva e a opção que é ele, sem gravar nada; o resto e a outra loja vendem', async () => {
    const l = await loja();
    await vender(l, [{ produtoId: l.lanche }]); // antes de sair de venda, vende
    const antes = await quantas('comanda', l);
    await travar(l);
    expect(await recusa(vender(l, [{ produtoId: l.suco }, { produtoId: l.lanche }]))).toEqual(FORA);
    expect(await recusa(vender(l, [{ produtoId: l.combo }]))).toEqual(FORA);
    expect(await recusa(vender(l, [{ produtoId: l.monte, complementos: [l.opLanche] }]))).toEqual(FORA);
    expect(await quantas('comanda', l)).toBe(antes);
    const ok = [await vender(l, [{ produtoId: l.suco }]), await vender(l, [{ produtoId: l.monte, complementos: [l.opQueijo] }]), await vender(l, [{ produtoId: l.lanche }], { unidadeId: l.b })];
    for (const r of ok) expect(r).not.toHaveProperty('foraDeVenda');
  });

  it('balcão, com o dinheiro já fora do bolso do cliente: a venda entra e diz o que não pode ser entregue', async () => {
    const l = await loja();
    await inserir('forma_pagamento', { tenant_id: l.t, nome: 'Pix transferido', tipo: 'pix_transferido', ativo: true });
    await travar(l);
    const pago = { forma: undefined, pagamentos: [{ forma: 'pix transferido', valor: 28, conferencia: { viuComprovante: true, donoConfirmou: false } }] };
    const r = await vender(l, [{ produtoId: l.lanche }, { produtoId: l.suco }], pago);
    expect(r).toMatchObject({ foraDeVenda: ['Lanche de teste'] });
    expect(await q(`select total::float8 as total from comanda where id = $1`, [r.comandaId])).toEqual([{ total: 28 }]);
  });

  it('balcão: a repetição da mesma venda (a resposta se perdeu) devolve a venda feita, mesmo com o prato já fora', async () => {
    const l = await loja();
    const idempotencyKey = randomUUID();
    const feita = await vender(l, [{ produtoId: l.lanche }], { idempotencyKey });
    await travar(l);
    expect(await vender(l, [{ produtoId: l.lanche }], { idempotencyKey })).toMatchObject({ comandaId: feita.comandaId, idempotente: true });
  });

  // ── comanda e mesa ────────────────────────────────────────────────────────

  it('comanda: não lança o prato, o combo nem a opção; o que já estava nela continua, e a conta fecha', async () => {
    const l = await loja();
    const c: any = await vendas.abrirComanda(l.t, l.ator, { cliente: 'Mesa de teste', unidadeId: l.a });
    await vendas.adicionarItem(l.t, l.ator, c.id, { produtoId: l.lanche, quantidade: 1 });
    await travar(l);
    expect(await recusa(vendas.adicionarItem(l.t, l.ator, c.id, { produtoId: l.lanche, quantidade: 1 }))).toEqual(FORA);
    expect(await recusa(vendas.adicionarItem(l.t, l.ator, c.id, { produtoId: l.combo, quantidade: 1 }))).toEqual(FORA);
    expect(await recusa(vendas.adicionarItem(l.t, l.ator, c.id, { produtoId: l.monte, quantidade: 1, complementos: [l.opLanche] }))).toEqual(FORA);
    await vendas.adicionarItem(l.t, l.ator, c.id, { produtoId: l.suco, quantidade: 1 });
    expect(await q(`select descricao from comanda_item where comanda_id = $1 order by descricao`, [c.id])).toEqual([
      { descricao: 'Lanche de teste' },
      { descricao: 'Suco de teste' },
    ]);
  });

  // ── delivery ──────────────────────────────────────────────────────────────

  const lancar = (l: Loja, itens: any[]) =>
    delivery.criarManual(l.t, l.a, { tipo: 'retirada', clienteNome: 'Cliente de teste', itens: itens.map((i) => ({ quantidade: 1, ...i })) } as any) as Promise<any>;

  it('pedido lançado à mão: recusa o prato, o combo e a opção, sem criar o pedido', async () => {
    const l = await loja();
    await travar(l);
    for (const item of [{ produtoId: l.lanche }, { produtoId: l.combo }, { produtoId: l.monte, complementos: [l.opLanche] }])
      expect(await recusa(lancar(l, [item]))).toEqual(FORA);
    expect(await quantas('pedido_externo', l)).toBe(0);
    await expect(lancar(l, [{ produtoId: l.suco }, { produtoId: l.monte, complementos: [l.opQueijo] }])).resolves.toMatchObject({ status: 'novo' });
  });

  it('pedido aceito: não se põe mais um; o que já levava o prato segue editável, também para menos', async () => {
    const l = await loja();
    const ped = await lancar(l, [{ produtoId: l.lanche, quantidade: 2 }]);
    const { comandaId } = (await delivery.aceitar(l.t, l.ator, ped.id)) as any;
    await travar(l);
    const alterar = (dto: any) => delivery.alterar({ tenantId: l.t, colaboradorId: l.ator } as any, ped.id, dto) as Promise<any>;
    expect(await recusa(alterar({ adicionar: [{ produtoId: l.lanche, quantidade: 1 }] }))).toEqual(FORA);
    const itens = () => q(`select id::text as id, descricao, quantidade::float8 as quantidade from comanda_item where comanda_id = $1 order by descricao, id`, [comandaId]);
    const [doPedido] = await itens();
    // Trocar 2 por 3 é vender mais um; trocar 2 por 1 (o cliente desistiu de um) não é.
    expect(await recusa(alterar({ remover: [doPedido.id], adicionar: [{ produtoId: l.lanche, quantidade: 3 }] }))).toEqual(FORA);
    await alterar({ remover: [doPedido.id], adicionar: [{ produtoId: l.lanche, quantidade: 1 }] });
    await alterar({ adicionar: [{ produtoId: l.suco, quantidade: 1 }] });
    expect((await itens()).map((i: any) => [i.descricao, i.quantidade])).toEqual([['Lanche de teste', 1], ['Suco de teste', 1]]);
  });

  // ── totem ─────────────────────────────────────────────────────────────────

  const ctxTotem = (l: Loja, unidadeId = l.a) => ({ unidadeId, equipamentoId: l.totem });
  const linha = (codigoPdv: string, quantidade = 1) => ({ codigoPdv, quantidade });

  it('totem: antes de cobrar, diz que o item saiu e que nada foi cobrado; no dinheiro também; o que chega pago entra', async () => {
    const l = await loja();
    const conferir = (itens: any[], totalCentavos: number, unidade = l.a) => vendas.conferirVendaTotem(l.t, ctxTotem(l, unidade), { itens, totalCentavos } as any);
    expect(await conferir([linha('LT1')], 2000)).toMatchObject({ confere: true, pausados: [] });
    await travar(l);
    const SAIU = { confere: false, code: 'CODIGO_NAO_ENCONTRADO', message: 'Fora de venda nesta loja: Lanche de teste. Nada foi cobrado.' };
    expect(await conferir([linha('LT1'), linha('SU1')], 2800)).toEqual(SAIU);
    expect(await conferir([linha('CB1')], 2500)).toEqual(SAIU);
    expect(await conferir([linha('MO1'), linha('OPL')], 2200)).toEqual(SAIU);
    expect(await conferir([linha('SU1')], 800)).toMatchObject({ confere: true, pausados: [] });
    expect(await conferir([linha('LT1')], 2000, l.b)).toMatchObject({ confere: true });

    const reter = (forma: string, itens: any[]) =>
      delivery.criarPedidoTotemRetido(l.t, ctxTotem(l), { idempotencyKey: randomUUID(), formaPagamento: forma, itens, totalCentavos: 2000 }) as Promise<any>;
    for (const forma of ['dinheiro', 'cartao']) expect(await recusa(reter(forma, [linha('LT1')]))).toMatchObject({ status: 400, code: 'CODIGO_NAO_ENCONTRADO' });
    expect(await quantas('pedido_externo', l)).toBe(0);
    await expect(reter('dinheiro', [linha('SU1')])).resolves.toMatchObject({ canal: 'totem' });

    // O pagamento passou no instante em que o prato saiu: a venda não se perde.
    const paga: any = await vendas.venderTotem(l.t, ctxTotem(l), {
      idempotencyKey: randomUUID(),
      itens: [linha('LT1')],
      pagamentos: [{ forma: 'credito', valor: 20 }],
      plataforma: 'GoGeM Totem',
    } as any);
    expect(paga.comandaId ?? paga.id).toBeTruthy();
  });

  it('o cardápio que o totem lê: o prato sai como esgotado e a opção que é ele, indisponível; sem loja, o de alguma', async () => {
    const l = await loja();
    await travar(l);
    const ler = async (unidadeId: string | null) => {
      const r: any = await produtos.catalogoParaSync(l.t, unidadeId);
      const itens: any[] = r.produtos ?? r.itens ?? r;
      const de = (codigo: string) => itens.find((p: any) => (p.codigoPdv ?? p.codigo) === codigo);
      return {
        lanche: de('LT1').pausadoEstoque,
        suco: de('SU1').pausadoEstoque,
        opcoes: de('MO1').grupos[0].opcoes.map((o: any) => [o.nome, o.disponivel]),
      };
    };
    const FORA_ALI = { lanche: true, suco: false, opcoes: [['O lanche', false], ['O de queijo', true]] };
    expect(await ler(l.a)).toEqual(FORA_ALI);
    expect(await ler(null)).toEqual(FORA_ALI);
    expect(await ler(l.b)).toEqual({ lanche: false, suco: false, opcoes: [['O lanche', true], ['O de queijo', true]] });
  });

  // ── a 99, a TV e a planilha ───────────────────────────────────────────────

  it('a 99, a TV e a exportação: fora na loja delas; ligadas sem loja, fora em alguma já é fora', async () => {
    const l = await loja();
    await q(`update produto set na_99 = true where tenant_id = $1`, [l.t]);
    const envio99 = new (Food99CatalogoEnvioService as any)(db, {} as any, auditoria);
    const na99 = async (unidadeId: string | null) =>
      ((await envio99.montarChamada({ tipo: 'status_item', alvo: 'produto', ref_id: l.lanche, tenant_id: l.t }, { unidadeId })) as any).status;
    const tv = new CatalogoIntegracaoService(db);
    const naTv = async (unidadeId: string | null) => {
      const r: any = await tv.catalogo({ tenantId: l.t, unidadeId, lojaUnica: false, escopos: ['catalogo.ler', 'catalogo.disponibilidade.ler'] } as any);
      return r.produtos.find((p: any) => p.id === l.lanche).disponivel;
    };
    const exportados = async (o: any = {}) => ((await delivery.lerCatalogoParaExport(l.t, 'cardapio_web', o)).produtos as any[]).map((p) => p.nome);
    expect([await na99(l.a), await na99(null), await naTv(l.a), await naTv(null)]).toEqual([1, 1, true, true]); // 1 = à venda na 99
    expect(await exportados()).toContain('Lanche de teste');
    await travar(l);
    expect([await na99(l.a), await na99(l.b), await na99(null)]).toEqual([2, 1, 2]); // 2 = pausado
    expect([await naTv(l.a), await naTv(l.b), await naTv(null)]).toEqual([false, true, false]);
    expect(await exportados()).not.toContain('Lanche de teste');
    // A exportação da 99 leva o pausado marcado: quem chama o pausa lá.
    const da99 = (await delivery.lerCatalogoParaExport(l.t, '99food', { comPausados: true, unidadeId: null })).produtos as any[];
    expect(da99.map((p) => [p.nome, p.esgotado_na_loja === true]).filter(([, fora]) => fora)).toEqual([['Lanche de teste', true]]);
  });

  it('o esgotado comum continua como sempre: o balcão vende, e a 99 ligada sem loja não pausa pelo esgotado de uma', async () => {
    const l = await loja();
    await q(
      `insert into produto_pausa_estoque (id, tenant_id, produto_id, unidade_id, pausado, motivo)
       values (md5($2::uuid::text || $3::uuid::text)::uuid, $1, $2::uuid, $3::uuid, true, 'Estoque do insumo esgotado')`,
      [l.t, l.lanche, l.a],
    );
    await q(`update produto set na_99 = true where tenant_id = $1`, [l.t]);
    expect(await vender(l, [{ produtoId: l.lanche }])).not.toHaveProperty('foraDeVenda');
    await expect(lancar(l, [{ produtoId: l.lanche }])).resolves.toMatchObject({ status: 'novo' });
    const envio99 = new (Food99CatalogoEnvioService as any)(db, {} as any, auditoria);
    const status = async (unidadeId: string | null) =>
      ((await envio99.montarChamada({ tipo: 'status_item', alvo: 'produto', ref_id: l.lanche, tenant_id: l.t }, { unidadeId })) as any).status;
    expect([await status(l.a), await status(null)]).toEqual([2, 1]);
  });
});
