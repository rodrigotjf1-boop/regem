import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FichasService } from '../fichas/fichas.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { ProdutoService } from '../produto/produto.service';
import { VendasService } from './vendas.service';
import { somarConsumos } from './partes-da-perda';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PERDA POR PARTE NO CANCELAMENTO (pedido do dono, 06/12/2026): "o trio [burguer + batata + refri]: tem momentos que a perda é
// somente a batata, o hambúrguer e a bebida podem se aproveitar, ou o hambúrguer foi perdido — selecionar o combo todo, como
// está, ou expandir e selecionar somente a batata". Contra o Postgres (TEST_PG_URL), com os serviços de verdade: a venda do
// balcão baixa o estoque (lanche pela ficha, batata pela ficha da opção, a lata pela opção ligada ao insumo), o cancelamento
// devolve a venda inteira e só a parte marcada sai como DESPERDÍCIO, pelo que a linha baixou (V143). Cada teste cria a sua empresa.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('perda-por-parte-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('perda por parte no cancelamento: o trio e o combo (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const fichas = new FichasService(db);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, new FiscalService(db, auditoria), {} as any);
  (vendas as any).imprimirViaCliente = async () => undefined;
  (vendas as any).imprimirComprovanteCancelamento = async () => ({ enfileirados: 0, aviso: null });
  const produtos = new (ProdutoService as any)(db, auditoria, { flashProdutos: async () => undefined }, fichas) as ProdutoService;
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const edgeAntes = process.env.EDGE_MODE;

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // a nuvem, loja sem servidor local
    // O banco do CI é o de uma loja: faltam as tabelas só-nuvem que o card da cozinha consulta ao nascer (ERR-128).
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(
          `create table if not exists ${t} (id uuid primary key default gen_random_uuid(),
             tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`,
        )
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
  });
  afterAll(async () => {
    if (edgeAntes !== undefined) process.env.EDGE_MODE = edgeAntes;
    if (empresas.length) {
      for (const t of ['impressao_job', 'producao_pedido', 'lancamento_caixa', 'movimento_estoque', 'desperdicio', 'comanda', 'caixa_sessao',
        'complemento_opcao', 'complemento_grupo', 'produto_complemento', 'complemento_item', 'complemento', 'opcao', 'produto_combo_item',
        'produto', 'ficha_ingrediente', 'ficha_tecnica', 'item_estoque', 'colaborador', 'funcao', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  }, 120_000);

  /**
   * A loja: pão, carne, batata e lata (100 de cada; a lata 50), ao custo médio de R$ 2, 5, 1 e 3. O TRIO de teste tem a ficha
   * "Lanche do trio" (1 pão + 1 carne) e o grupo "Acompanhamentos": "Batata Frita - Media" (opção de ficha → "Porção de batata",
   * 2 batatas) e "Coca" (opção ligada ao insumo lata). O "Kit de teste" é um combo de 3 latas e 1 suco (produtos de revenda).
   * `controla = false`: a loja como está hoje (produto e opções sem "Controlar estoque").
   */
  async function loja(controla = true) {
    const t = (await q(`insert into empresa (nome) values ('teste perda por parte') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja de teste') returning id`, [t]))[0].id as string;
    const funcao = (await q(`insert into funcao (tenant_id, nome, categoria) values ($1,'Presidente','presidente') returning id`, [t]))[0].id as string;
    const ator = (await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1,'Pessoa de teste',$2) returning id`, [t, funcao]))[0].id as string;
    await q(`insert into caixa_sessao (tenant_id, unidade_id, status, origem, aberta_por_id, valor_abertura) values ($1,$2,'aberta','pdv',$3,'0')`, [t, u, ator]);
    const item = async (nome: string, custo: number, saldo: number) => {
      const id = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1,$2,'unidade',$3) returning id`, [t, nome, custo]))[0].id as string;
      await q(`insert into movimento_estoque (tenant_id, item_id, tipo, quantidade, custo_unitario) values ($1,$2,'entrada',$3,$4)`, [t, id, saldo, custo]);
      return id as string;
    };
    const pao = await item('Pão de teste', 2, 100);
    const carne = await item('Carne de teste', 5, 100);
    const batata = await item('Batata de teste', 1, 100);
    const lata = await item('Lata de teste', 3, 50);
    const suco = await item('Suco de teste', 4, 50);
    const fichaLanche: any = await fichas.create(t, {
      nome: 'Lanche do trio',
      rendimento: 1,
      ingredientes: [
        { insumoNome: 'Pão de teste', itemId: pao, quantidade: 1, unidade: 'unidade', custoUnitario: 2 },
        { insumoNome: 'Carne de teste', itemId: carne, quantidade: 1, unidade: 'unidade', custoUnitario: 5 },
      ],
    } as any);
    const fichaBatata: any = await fichas.create(t, {
      nome: 'Porção de batata',
      rendimento: 1,
      ingredientes: [{ insumoNome: 'Batata de teste', itemId: batata, quantidade: 2, unidade: 'unidade', custoUnitario: 1 }],
    } as any);
    const trio = (await q(
      `insert into produto (tenant_id, codigo, nome, preco_venda, vai_para_producao, controla_estoque, ficha_id)
       values ($1,'TR1','TRIO de teste','30.00',false,$2,$3) returning id`,
      [t, controla, fichaLanche.id],
    ))[0].id as string;
    const opBatata: any = await produtos.criarOpcaoCatalogo(t, {
      nome: 'Batata Frita - Media', tipo: 'ficha', fichaId: fichaBatata.id, codigoPdv: 'BT1', controlaEstoque: controla,
    });
    const opCoca: any = await produtos.criarOpcaoCatalogo(t, {
      nome: 'Coca', tipo: 'insumo', itemId: lata, codigoPdv: 'CC1', controlaEstoque: controla,
    });
    const etapa: any = await produtos.criarComplemento(t, {
      nome: 'Acompanhamentos', regra: 'varias_com_repeticao', max: null,
      itens: [{ opcaoId: opBatata.id, preco: 0 }, { opcaoId: opCoca.id, preco: 0 }],
    });
    await produtos.setProdutoComplementos(t, trio, [etapa.id]);
    const opcaoDoTrio = async (origem: string) =>
      (await q(
        `select co.id from complemento_opcao co join complemento_grupo g on g.id = co.grupo_id
          where g.produto_id = $1 and co.origem_opcao_id = $2 and co.deleted_at is null`,
        [trio, origem],
      ))[0].id as string;
    const cat = (await q(`insert into categoria_produto (tenant_id, nome) values ($1,'Kits') returning id`, [t]))[0].id as string;
    const lataAvulsa = (await q(
      `insert into produto (tenant_id, nome, categoria_id, preco_venda, item_id, item_fator, controla_estoque) values ($1,'Lata avulsa',$2,'6',$3,'1',true) returning id`,
      [t, cat, lata],
    ))[0].id as string;
    const sucoAvulso = (await q(
      `insert into produto (tenant_id, nome, categoria_id, preco_venda, item_id, item_fator, controla_estoque) values ($1,'Suco avulso',$2,'6',$3,'1',true) returning id`,
      [t, cat, suco],
    ))[0].id as string;
    const kit = (await q(
      `insert into produto (tenant_id, nome, categoria_id, preco_venda, tipo, controla_estoque) values ($1,'Kit de teste',$2,'20','combo',true) returning id`,
      [t, cat],
    ))[0].id as string;
    const kitLatas = (await q(`insert into produto_combo_item (tenant_id, combo_produto_id, componente_produto_id, quantidade) values ($1,$2,$3,3) returning id`, [t, kit, lataAvulsa]))[0].id as string;
    const kitSuco = (await q(`insert into produto_combo_item (tenant_id, combo_produto_id, componente_produto_id, quantidade) values ($1,$2,$3,1) returning id`, [t, kit, sucoAvulso]))[0].id as string;
    return {
      t, u, ator, pao, carne, batata, lata, suco, trio, kit, kitLatas, kitSuco,
      fichaLanche: fichaLanche.id as string,
      fichaBatata: fichaBatata.id as string,
      opBatata: await opcaoDoTrio(opBatata.id),
      opCoca: await opcaoDoTrio(opCoca.id),
    };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;

  /** Vende no balcão: `trios` trios com batata e coca (e `kits` kits, se pedir). Devolve a venda e as chaves das partes. */
  async function vender(l: Loja, o: { trios?: number; kits?: number } = { trios: 2 }) {
    const itens: any[] = [];
    if (o.trios) itens.push({ produtoId: l.trio, quantidade: o.trios, complementos: [l.opBatata, l.opCoca] });
    if (o.kits) itens.push({ produtoId: l.kit, quantidade: o.kits });
    const r: any = await vendas.vendaBalcao(l.t, l.ator, 'presidente', { itens, forma: 'dinheiro', unidadeId: l.u } as any, null);
    const comanda = r.comandaId as string;
    const linhas = (await q(`select id::text, produto_id::text as p from comanda_item where comanda_id = $1`, [comanda])) as { id: string; p: string }[];
    const linhaTrio = linhas.find((x) => x.p === l.trio)?.id as string;
    const linhaKit = linhas.find((x) => x.p === l.kit)?.id as string;
    const escolha = async (nome: string) =>
      linhaTrio
        ? `comp:${(await q(`select id::text from comanda_item_complemento where comanda_item_id = $1 and nome = $2`, [linhaTrio, nome]))[0].id}`
        : '';
    return { comanda, linhaTrio, linhaKit, chaveBatata: await escolha('Batata Frita - Media'), chaveCoca: await escolha('Coca') };
  }
  type Venda = Awaited<ReturnType<typeof vender>>;

  const cancelar = (l: Loja, v: Venda, perdaItens: any[]) =>
    vendas.cancelar(l.t, l.ator, 'presidente', v.comanda, { motivo: 'derrubou', reaproveitado: false, perdaItens }) as Promise<any>;
  const saldo = async (l: Loja, item: string) =>
    Number(
      (await q(
        `select coalesce(sum(case when tipo = 'saida' then -quantidade else quantidade end), 0)::numeric as s from movimento_estoque where tenant_id = $1 and item_id = $2`,
        [l.t, item],
      ))[0].s,
    );
  const saldos = async (l: Loja) => ({
    pao: await saldo(l, l.pao), carne: await saldo(l, l.carne), batata: await saldo(l, l.batata), lata: await saldo(l, l.lata), suco: await saldo(l, l.suco),
  });
  const INICIO = { pao: 100, carne: 100, batata: 100, lata: 50, suco: 50 };
  /** O que a perda deixou em Estoque › Desperdício, com os movimentos de cada linha. */
  const desperdicios = (l: Loja) =>
    q(
      `select d.descricao, d.quantidade::float8 as quantidade, d.custo_unitario::float8 as custo,
              (select coalesce(json_agg(json_build_object('item', m.item_id, 'q', m.quantidade::float8, 'motivo', m.motivo) order by m.item_id), '[]'::json)
                 from movimento_estoque m where m.ref_tipo = 'desperdicio' and m.ref_id = d.id) as movs
         from desperdicio d where d.tenant_id = $1 order by d.descricao`,
      [l.t],
    );
  const situacao = async (v: Venda) => (await q(`select status from comanda where id = $1`, [v.comanda]))[0].status as string;

  it('a venda do trio baixa o lanche, a batata e a lata; a lista traz as 3 partes, e a soma delas é a conta da baixa', async () => {
    const l = await loja();
    const v = await vender(l, { trios: 2 });
    expect(await saldos(l)).toEqual({ ...INICIO, pao: 98, carne: 98, batata: 96, lata: 48 });
    const lista: any[] = await vendas.partesDaPerda(l.t, v.comanda);
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ id: v.linhaTrio, descricao: 'TRIO de teste', quantidade: 2, soInteiro: null });
    expect(lista[0].partes).toEqual([
      { chave: 'base', descricao: 'Lanche do trio', quantidade: 1, baixa: true },
      { chave: v.chaveBatata, descricao: 'Batata Frita - Media', quantidade: 1, baixa: true },
      { chave: v.chaveCoca, descricao: 'Coca', quantidade: 1, baixa: true },
    ]);
    // A mesma conta da baixa, também com o "sem carne" (a escolha de tirar mexe no lanche, não vira parte).
    const [it] = await q(`select * from comanda_item where id = $1`, [v.linhaTrio]);
    const linha = { ...it, produtoId: it.produto_id, variacaoId: it.variacao_id };
    const ingrCarne = (await q(`select id from ficha_ingrediente where ficha_id = $1 and item_id = $2`, [l.fichaLanche, l.carne]))[0].id;
    await q(
      `insert into comanda_item_complemento (tenant_id, comanda_item_id, tipo, nome, ficha_ingrediente_id) values ($1,$2,'remover','Sem carne',$3)`,
      [l.t, v.linhaTrio, ingrCarne],
    );
    const venda = await (vendas as any).vendaDeBalcao(db, l.t);
    const partes = await (vendas as any).partesDoItem(db, l.t, linha, venda);
    expect(partes.map((p: any) => p.chave)).toEqual(['base', v.chaveBatata, v.chaveCoca]);
    expect(Object.fromEntries(partes[0].consumo)).toEqual({ [l.pao]: 2 }); // o lanche sem a carne
    expect(somarConsumos(partes)).toEqual(await (vendas as any).consumoDoItem(db, l.t, linha, venda));
  });

  it('só a BATATA se perdeu (nos 2 trios): o lanche e a lata voltam ao estoque; só a batata sai, como desperdício, numa linha', async () => {
    const l = await loja();
    const v = await vender(l, { trios: 2 });
    const r = await cancelar(l, v, [{ comandaItemId: v.linhaTrio, partes: [{ chave: v.chaveBatata }] }]);
    expect(r.perda).toEqual({ itens: 1, custo: 4 });
    expect(await saldos(l)).toEqual({ ...INICIO, batata: 96 });
    expect(await desperdicios(l)).toEqual([
      {
        descricao: expect.stringMatching(/^Cancelamento · .+ · 2× Batata Frita - Media \(TRIO de teste\)$/),
        quantidade: 2,
        custo: 2,
        movs: [{ item: l.batata, q: 4, motivo: 'desperdicio' }],
      },
    ]);
    expect(await situacao(v)).toBe('cancelada');
  });

  it('o LANCHE de 1 dos 2 trios e as 2 cocas: metade do lanche e as 2 latas saem; a batata volta — e registrar de novo não repete', async () => {
    const l = await loja();
    const v = await vender(l, { trios: 2 });
    const escolha = [{ comandaItemId: v.linhaTrio, partes: [{ chave: 'base', quantidade: 1 }, { chave: v.chaveCoca }] }];
    const r = await cancelar(l, v, escolha);
    expect(r.perda).toEqual({ itens: 1, custo: 7 + 6 });
    expect(await saldos(l)).toEqual({ ...INICIO, pao: 99, carne: 99, lata: 48 });
    expect((await desperdicios(l)).map((d: any) => [d.descricao.replace(/^Cancelamento · .+ · /, ''), d.quantidade])).toEqual([
      ['1× Lanche do trio (TRIO de teste)', 1],
      ['2× Coca (TRIO de teste)', 2],
    ]);
    // O id de cada linha é do item e da parte: a mesma perda de novo (ou do outro lado do sync) não registra duas vezes.
    const deNovo = await vendas.registrarPerda(l.t, v.comanda, escolha, { venda: await (vendas as any).vendaDeBalcao(db, l.t), atorId: null, rotulo: 'x' });
    expect(deNovo).toEqual({ itens: 0, custo: 0 });
    expect(await saldos(l)).toEqual({ ...INICIO, pao: 99, carne: 99, lata: 48 });
    expect(await desperdicios(l)).toHaveLength(2);
  });

  it('a composição da batata MUDOU depois da venda: a parte é recusada (409) e nada muda; a lista avisa; o item inteiro segue pelo registrado', async () => {
    const l = await loja();
    const v = await vender(l, { trios: 2 });
    await q(`update ficha_ingrediente set quantidade = 3 where ficha_id = $1`, [l.fichaBatata]); // a porção passou a 3 batatas
    const lista: any[] = await vendas.partesDaPerda(l.t, v.comanda);
    expect(lista[0].soInteiro).toMatch(/mudou depois da venda/);
    await expect(cancelar(l, v, [{ comandaItemId: v.linhaTrio, partes: [{ chave: v.chaveBatata }] }])).rejects.toThrow(
      /A composição de "TRIO de teste" mudou depois da venda.*Marque o item inteiro/,
    );
    expect(await situacao(v)).not.toBe('cancelada');
    expect(await saldos(l)).toEqual({ ...INICIO, pao: 98, carne: 98, batata: 96, lata: 48 }); // nada voltou, nada saiu
    expect(await desperdicios(l)).toEqual([]);
    // O item inteiro: sai o que a linha BAIXOU (4 batatas, não 6).
    await cancelar(l, v, [{ comandaItemId: v.linhaTrio }]);
    expect(await saldos(l)).toEqual({ ...INICIO, pao: 98, carne: 98, batata: 96, lata: 48 });
    expect((await desperdicios(l)).map((d: any) => d.movs.find((m: any) => m.item === l.batata)?.q)).toEqual([4]);
  });

  it('o COMBO: a lista traz um componente por linha; perder só as latas do kit — o suco volta', async () => {
    const l = await loja();
    const v = await vender(l, { kits: 1 });
    expect(await saldos(l)).toEqual({ ...INICIO, lata: 47, suco: 49 });
    const lista: any[] = await vendas.partesDaPerda(l.t, v.comanda);
    expect(lista[0].partes).toEqual([
      { chave: `combo:${l.kitLatas}`, descricao: 'Lata avulsa', quantidade: 3, baixa: true },
      { chave: `combo:${l.kitSuco}`, descricao: 'Suco avulso', quantidade: 1, baixa: true },
    ]);
    const r = await cancelar(l, v, [{ comandaItemId: v.linhaKit, partes: [{ chave: `combo:${l.kitLatas}` }] }]);
    expect(r.perda).toEqual({ itens: 1, custo: 9 });
    expect(await saldos(l)).toEqual({ ...INICIO, lata: 47 });
    expect((await desperdicios(l)).map((d: any) => [d.descricao.replace(/^Cancelamento · .+ · /, ''), d.quantidade])).toEqual([
      ['3× Lata avulsa (Kit de teste)', 3],
    ]);
  });

  it('escolha errada = 400 e nada muda: parte de outro item, quantidade maior que o item, quantidade e partes juntas', async () => {
    const l = await loja();
    const v = await vender(l, { trios: 2 });
    const tentar = (partes: any[], extra: Record<string, unknown> = {}) => cancelar(l, v, [{ comandaItemId: v.linhaTrio, partes, ...extra }]);
    await expect(tentar([{ chave: `comp:${randomUUID()}` }])).rejects.toThrow(/Uma parte marcada não é de "TRIO de teste"/);
    await expect(tentar([{ chave: `combo:${l.kitLatas}` }])).rejects.toThrow(/não é de "TRIO de teste"/);
    await expect(tentar([{ chave: 'base', quantidade: 3 }])).rejects.toThrow(/"Lanche do trio" vai de 1 a 2/);
    await expect(tentar([{ chave: 'base' }], { quantidade: 1 })).rejects.toThrow(/a quantidade e as partes/);
    expect(await situacao(v)).not.toBe('cancelada');
    expect(await saldos(l)).toEqual({ ...INICIO, pao: 98, carne: 98, batata: 96, lata: 48 });
    expect(await desperdicios(l)).toEqual([]);
  });

  it('a loja como está hoje (trio e opções sem "Controlar estoque"): a venda não baixa; a parte entra em Desperdício só como registro', async () => {
    const l = await loja(false);
    const v = await vender(l, { trios: 1 });
    expect(await saldos(l)).toEqual(INICIO);
    const lista: any[] = await vendas.partesDaPerda(l.t, v.comanda);
    expect(lista[0].soInteiro).toBeNull();
    expect(lista[0].partes.map((p: any) => [p.descricao, p.baixa])).toEqual([
      ['Lanche do trio', false],
      ['Batata Frita - Media', false],
      ['Coca', false],
    ]);
    const r = await cancelar(l, v, [{ comandaItemId: v.linhaTrio, partes: [{ chave: v.chaveBatata }] }]);
    expect(r.perda).toEqual({ itens: 1, custo: 0 });
    expect(await saldos(l)).toEqual(INICIO);
    expect(await desperdicios(l)).toEqual([
      { descricao: expect.stringMatching(/ · 1× Batata Frita - Media \(TRIO de teste\)$/), quantidade: 1, custo: null, movs: [] },
    ]);
  });

  it('venda que não é desta empresa: "não encontrada"', async () => {
    const l = await loja();
    const outra = await loja();
    const v = await vender(l, { trios: 1 });
    await expect(vendas.partesDaPerda(outra.t, v.comanda)).rejects.toThrow(/Venda não encontrada/);
  });
});
