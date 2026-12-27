import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { DeliveryService } from '../delivery/delivery.service';
import { FichasService } from '../fichas/fichas.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { ProdutoService } from '../produto/produto.service';
import { VendasService } from '../vendas/vendas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A VENDA DO TOTEM COM ADICIONAL — contra Postgres (TEST_PG_URL), com os serviços de verdade.
//
// O totem (GoGeM) manda cada opção COM código PDV como uma LINHA própria da venda, logo depois do
// produto dela, com a quantidade do item (`apps/kiosk/lib/domain/order/order_models.dart`). O
// Regem procurava todo código entre os PRODUTOS: o código da opção não é de produto, e a venda
// inteira era recusada ("Código(s) PDV não encontrado(s)") — no cartão/PIX, depois de o cliente
// pagar. Medido em produção (09/10/2026): 159 opções com código, nenhuma com produto de mesmo código.
//
// Agora a linha cujo código é de uma opção do produto ANTERIOR entra como adicional dele: soma
// no preço do item, é gravada na venda e baixa o estoque — nos três caminhos do totem (venda paga,
// pedido retido liberado pelo pagamento, pedido em dinheiro cobrado no balcão).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('venda-totem-adicionais.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const FATIA = 1 / 72;

descrever('venda do totem com adicional (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const fichas = new FichasService(db);
  const fiscal = new FiscalService(db, auditoria);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, fiscal, {} as any);
  const produtos = new (ProdutoService as any)(db, auditoria, { flashProdutos: async () => undefined }, fichas) as ProdutoService;
  const beneficio = () => new Proxy({}, { get: () => async () => undefined }) as any;
  const delivery = new DeliveryService(db, vendas, producao, beneficio(), beneficio(), eventos, { flashPedidos: () => undefined } as any);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const edgeOriginal = process.env.EDGE_MODE;

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM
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
    if (edgeOriginal !== undefined) process.env.EDGE_MODE = edgeOriginal;
    if (empresas.length) {
      for (const t of ['pedido_envio', 'pedido_notificacao', 'impressao_job', 'producao_pedido', 'pedido_externo', 'lancamento_caixa', 'movimento_estoque', 'comanda',
        'caixa_sessao', 'complemento_opcao', 'complemento_grupo', 'produto_complemento', 'complemento_item', 'complemento', 'opcao', 'produto',
        'categoria_produto', 'ficha_ingrediente', 'ficha_tecnica', 'item_conversao', 'item_estoque', 'equipamento', 'colaborador', 'funcao', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);

  // ── a loja de teste ─────────────────────────────────────────────────────────────────────────
  // Lanche LT1 (R$ 20): ficha com 1 pão + 2 fatias de bacon (kg, 1 kg = 72).
  // Adicional AD1 "Bacon de teste" (R$ 3): ficha de 1 fatia. Adicional AD2 "Queijo de teste" (R$ 2), sem estoque.
  // Suco SU1 (R$ 8), com a opção GE1 "Gelo de teste" (R$ 0, com código).
  async function loja() {
    const t = (await q(`insert into empresa (nome) values ('teste totem adicional') returning id`))[0].id as string;
    empresas.push(t);
    const u = (await q(`insert into unidade (tenant_id, nome) values ($1,'Loja de teste') returning id`, [t]))[0].id as string;
    const funcao = (await q(`insert into funcao (tenant_id, nome, categoria) values ($1,'Gerente','gerente') returning id`, [t]))[0].id as string;
    const gestor = (await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1,'Pessoa de teste',$2) returning id`, [t, funcao]))[0].id as string;
    const totem = (await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo) values ($1,$2,'totem','Totem de teste',$3,true) returning id`, [t, u, randomUUID()]))[0].id as string;
    const categoria = (await q(`insert into categoria_produto (tenant_id, nome) values ($1,'Categoria de teste') returning id`, [t]))[0].id as string;
    const item = async (nome: string, unidade: string, custo: number, saldo: number) => {
      const id = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1,$2,$3,$4) returning id`, [t, nome, unidade, custo]))[0].id as string;
      await q(`insert into movimento_estoque (tenant_id, item_id, tipo, quantidade, custo_unitario) values ($1,$2,'entrada',$3,$4)`, [t, id, saldo, custo]);
      return id;
    };
    const bacon = await item('Bacon de teste', 'kg', 36, 10);
    await q(`insert into item_conversao (tenant_id, item_id, unidade_de, fator, unidade_para) values ($1,$2,'kg',72,'unidade')`, [t, bacon]);
    const pao = await item('Pão de teste', 'unidade', 2, 100);
    const fichaLanche: any = await fichas.create(t, { nome: 'Lanche de teste', rendimento: 1, ingredientes: [
      { insumoNome: 'Pão de teste', itemId: pao, quantidade: 1, unidade: 'unidade', custoUnitario: 2 },
      { insumoNome: 'Bacon de teste', itemId: bacon, quantidade: 2, unidade: 'unidade', custoUnitario: 0.5 },
    ] } as any);
    const fichaFatia: any = await fichas.create(t, { nome: 'Fatia de teste', rendimento: 1, ingredientes: [{ insumoNome: 'Bacon de teste', itemId: bacon, quantidade: 1, unidade: 'unidade', custoUnitario: 0.5 }] } as any);
    const produto = async (codigo: string, nome: string, preco: number, fichaId: string | null) =>
      (await q(
        `insert into produto (tenant_id, codigo, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque, ficha_id)
         values ($1,$2,$3,$4,$5,false,$6,$7) returning id`,
        [t, codigo, nome, categoria, preco, !!fichaId, fichaId],
      ))[0].id as string;
    const lanche = await produto('LT1', 'Lanche de teste', 20, fichaLanche.id);
    const suco = await produto('SU1', 'Suco de teste', 8, null);
    const opBacon: any = await produtos.criarOpcaoCatalogo(t, { nome: 'Bacon de teste', tipo: 'ficha', fichaId: fichaFatia.id, codigoPdv: 'AD1', controlaEstoque: true });
    const opQueijo: any = await produtos.criarOpcaoCatalogo(t, { nome: 'Queijo de teste', codigoPdv: 'AD2' });
    const opGelo: any = await produtos.criarOpcaoCatalogo(t, { nome: 'Gelo de teste', codigoPdv: 'GE1' });
    const extras: any = await produtos.criarComplemento(t, { nome: 'Adicionais de teste', regra: 'varias_com_repeticao', itens: [{ opcaoId: opBacon.id, preco: 3 }, { opcaoId: opQueijo.id, preco: 2 }] });
    await produtos.setProdutoComplementos(t, lanche, [extras.id]);
    const doSuco: any = await produtos.criarComplemento(t, { nome: 'Gelo de teste', regra: 'uma', itens: [{ opcaoId: opGelo.id, preco: 0 }] });
    await produtos.setProdutoComplementos(t, suco, [doSuco.id]);
    return { t, u, gestor, totem, bacon, pao, lanche, suco };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;

  const ctx = (l: Loja) => ({ unidadeId: l.u, equipamentoId: l.totem });
  const vender = (l: Loja, itens: any[], valor: number) =>
    vendas.venderTotem(l.t, ctx(l), { idempotencyKey: randomUUID(), itens, pagamentos: [{ forma: 'credito', valor }], plataforma: 'GoGeM Totem' } as any) as Promise<any>;
  const itensDaVenda = (comandaId: string) =>
    // por nome: os itens de uma venda nascem na mesma transação (mesmo `created_at`) e o id é aleatório
    q(`select id, descricao, preco_unitario::float8 as preco, quantidade::float8 as quantidade from comanda_item where comanda_id = $1 order by descricao`, [comandaId]);
  const escolhasDoItem = (itemId: string) => q(`select nome, preco_delta::float8 as "precoDelta" from comanda_item_complemento where comanda_item_id = $1 order by nome`, [itemId]);
  async function saidas(l: Loja, comandaId: string) {
    const linhas = await q(`select item_id, quantidade::float8 as quantidade from movimento_estoque where tenant_id = $1 and ref_id = $2 and tipo = 'saida'`, [l.t, comandaId]);
    return new Map<string, number>(linhas.map((r: any) => [r.item_id, r.quantidade]));
  }

  // ── venda paga no totem ─────────────────────────────────────────────────────────────────────
  it('como o totem manda (produto e, em seguida, a linha do adicional): a venda entra, com o adicional no item', async () => {
    const l = await loja();
    // 2 lanches, cada um com 1 bacon: o totem manda a opção com a quantidade do ITEM
    const r = await vender(l, [{ codigoPdv: 'LT1', quantidade: 2 }, { codigoPdv: 'AD1', quantidade: 2 }], 46);
    expect(r.total).toBe(46); // 2 × (20 + 3)
    const itens = await itensDaVenda(r.comandaId);
    expect(itens).toHaveLength(1); // o adicional NÃO vira um item à parte
    expect(itens[0]).toMatchObject({ descricao: 'Lanche de teste', preco: 23, quantidade: 2 });
    expect(await escolhasDoItem(itens[0].id)).toEqual([{ nome: 'Bacon de teste', precoDelta: 3 }]);
    const s = await saidas(l, r.comandaId);
    expect(s.get(l.pao)).toBeCloseTo(2, 9);
    expect(s.get(l.bacon)).toBeCloseTo(2 * (2 + 1) * FATIA, 9); // 2 lanches × (2 da ficha + 1 do adicional)
    expect(((await vendas.getComanda(l.t, r.comandaId)) as any).itens[0].complementosTexto).toBe('+ Bacon de teste');
  });

  it('o mesmo adicional duas vezes e outro adicional no mesmo lanche; e um segundo produto com a opção dele', async () => {
    const l = await loja();
    const r = await vender(l, [
      { codigoPdv: 'LT1', quantidade: 1 },
      { codigoPdv: 'AD1', quantidade: 1 },
      { codigoPdv: 'AD1', quantidade: 1 },
      { codigoPdv: 'AD2', quantidade: 1 },
      { codigoPdv: 'SU1', quantidade: 3 },
      { codigoPdv: 'GE1', quantidade: 3 },
    ], 20 + 3 + 3 + 2 + 3 * 8);
    const itens = await itensDaVenda(r.comandaId);
    expect(itens.map((i: any) => [i.descricao, i.preco, i.quantidade])).toEqual([['Lanche de teste', 28, 1], ['Suco de teste', 8, 3]]);
    expect((await escolhasDoItem(itens[0].id)).map((e: any) => e.nome)).toEqual(['Bacon de teste', 'Bacon de teste', 'Queijo de teste']);
    expect((await escolhasDoItem(itens[1].id)).map((e: any) => e.nome)).toEqual(['Gelo de teste']);
    expect((await saidas(l, r.comandaId)).get(l.bacon)).toBeCloseTo(4 * FATIA, 9); // 2 da ficha + 2 do adicional
    // Pelo nome, não por `itens[0]`: o `getComanda` não ordena os itens, e os dois nascem na mesma
    // transação — de vez em quando o suco vinha primeiro (ERR-246).
    const lanche = ((await vendas.getComanda(l.t, r.comandaId)) as any).itens.find((i: any) => i.descricao === 'Lanche de teste');
    expect(lanche?.complementosTexto).toBe('+ 2x Bacon de teste · + Queijo de teste');
  });

  it('venda sem adicional segue como sempre', async () => {
    const l = await loja();
    const r = await vender(l, [{ codigoPdv: 'LT1', quantidade: 1 }, { codigoPdv: 'SU1', quantidade: 1 }], 28);
    expect((await itensDaVenda(r.comandaId)).map((i: any) => [i.descricao, i.preco])).toEqual([['Lanche de teste', 20], ['Suco de teste', 8]]);
  });

  // Turno de 23/12/2026 (ERR-1912): o totem vende pela NUVEM e o PDV pelo servidor da loja, cada um com o seu contador. Os dois
  // na série B deram o mesmo "B-163" na mesma noite (33 s de diferença). O totem tem a série dele, que o PDV não usa.
  it('a senha do totem sai na série T — a mesma na venda e no pedido da cozinha — e não anda a série B do PDV', async () => {
    const l = await loja();
    await q(`update produto set vai_para_producao = true where id = $1`, [l.suco]);
    const r1 = await vender(l, [{ codigoPdv: 'SU1', quantidade: 1 }], 8);
    const r2 = await vender(l, [{ codigoPdv: 'SU1', quantidade: 1 }], 8);
    const ids = [r1.comandaId, r2.comandaId];
    const vendidas = await q(`select senha, senha_prefixo as prefixo from comanda where id = any($1::uuid[]) order by senha`, [ids]);
    expect(vendidas).toEqual([{ senha: 1, prefixo: 'T' }, { senha: 2, prefixo: 'T' }]);
    const cozinha = await q(
      `select c.senha as venda, p.senha as cozinha, p.senha_prefixo as prefixo
         from producao_pedido p join comanda c on c.id = p.comanda_id
        where p.comanda_id = any($1::uuid[]) order by p.senha`,
      [ids],
    );
    expect(cozinha).toEqual([{ venda: 1, cozinha: 1, prefixo: 'T' }, { venda: 2, cozinha: 2, prefixo: 'T' }]);
    const contadores = await q(`select prefixo, valor from senha_contador where tenant_id = $1 order by prefixo`, [l.t]);
    expect(contadores).toEqual([{ prefixo: 'T', valor: 2 }]); // o B do PDV nem nasceu
  });

  it('o pagamento tem de bater com o total COM os adicionais', async () => {
    const l = await loja();
    await expect(vender(l, [{ codigoPdv: 'LT1', quantidade: 1 }, { codigoPdv: 'AD1', quantidade: 1 }], 20)).rejects.toThrow('O valor cobrado (R$ 20,00) não é o total da venda (R$ 23,00).');
  });

  it('código que não é produto nem opção do produto anterior continua recusado, dizendo qual', async () => {
    const l = await loja();
    // código que não existe
    await expect(vender(l, [{ codigoPdv: 'LT1', quantidade: 1 }, { codigoPdv: 'ZZ9', quantidade: 1 }], 20)).rejects.toThrow('ZZ9');
    // opção de OUTRO produto (o gelo é do suco, não do lanche)
    await expect(vender(l, [{ codigoPdv: 'LT1', quantidade: 1 }, { codigoPdv: 'GE1', quantidade: 1 }], 20)).rejects.toThrow('GE1');
    // opção sem produto antes dela
    await expect(vender(l, [{ codigoPdv: 'AD1', quantidade: 1 }, { codigoPdv: 'LT1', quantidade: 1 }], 23)).rejects.toThrow('AD1');
  });

  // ── o combo cuja batata e bebida têm o código do produto avulso (ERR-1866) ─────────────────
  // A loja real (21/12/2026): o combo tem "Acompanhamento" (escolha única: a batata maior, + R$ 5, com o
  // código do produto avulso da batata, R$ 16; ou a normal) e "Bebida" (escolha única: cada uma com o
  // código do refrigerante avulso, R$ 7). A linha virava o produto avulso e a venda paga era recusada.
  async function lojaDoCombo() {
    const l = await loja();
    const t = l.t;
    const categoria = (await q(`select id from categoria_produto where tenant_id = $1 limit 1`, [t]))[0].id as string;
    const produto = async (codigo: string, nome: string, preco: number) =>
      (await q(
        `insert into produto (tenant_id, codigo, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque)
         values ($1,$2,$3,$4,$5,false,false) returning id`,
        [t, codigo, nome, categoria, preco],
      ))[0].id as string;
    const combo1 = await produto('CB1', 'Combo um de teste', 28);
    const combo2 = await produto('CB2', 'Combo dois de teste', 30);
    await produto('BT1', 'Batata avulsa de teste', 16);
    await produto('RF1', 'Refrigerante um de teste', 7);
    await produto('RF2', 'Refrigerante dois de teste', 7);
    const opBatata: any = await produtos.criarOpcaoCatalogo(t, { nome: 'Batata maior de teste', codigoPdv: 'BT1' });
    const opNormal: any = await produtos.criarOpcaoCatalogo(t, { nome: 'Batata normal de teste', codigoPdv: 'NM1' });
    const opRefri1: any = await produtos.criarOpcaoCatalogo(t, { nome: 'Refrigerante um de teste', codigoPdv: 'RF1' });
    const opRefri2: any = await produtos.criarOpcaoCatalogo(t, { nome: 'Refrigerante dois de teste', codigoPdv: 'RF2' });
    const acomp: any = await produtos.criarComplemento(t, { nome: 'Acompanhamento de teste', regra: 'uma', obrigatorio: true, itens: [{ opcaoId: opBatata.id, preco: 5 }, { opcaoId: opNormal.id, preco: 0 }] });
    const bebida: any = await produtos.criarComplemento(t, { nome: 'Bebida de teste', regra: 'uma', obrigatorio: true, itens: [{ opcaoId: opRefri1.id, preco: 0 }, { opcaoId: opRefri2.id, preco: 0 }] });
    for (const c of [combo1, combo2]) await produtos.setProdutoComplementos(t, c, [acomp.id, bebida.id]);
    // Um suco com o refrigerante como escolha OPCIONAL (cabe 1): é onde a quantidade decide.
    const suco2 = await produto('SU2', 'Suco dois de teste', 8);
    const extra: any = await produtos.criarComplemento(t, { nome: 'Extra de teste', regra: 'uma', itens: [{ opcaoId: opRefri1.id, preco: 0 }] });
    await produtos.setProdutoComplementos(t, suco2, [extra.id]);
    return l;
  }

  it('o pedido de 21/12: três combos com a batata e a bebida de código de produto entram como escolhas (R$ 103, não R$ 157)', async () => {
    const l = await lojaDoCombo();
    const linhas = ['CB1', 'BT1', 'RF1', 'CB2', 'BT1', 'RF1', 'CB2', 'BT1', 'RF2'].map((codigoPdv) => ({ codigoPdv, quantidade: 1 }));
    // Antes de cobrar (24/12/2026): a conferência dá o sim para o que a venda aceita, e o não que faltou em 21/12.
    const conferir = (totalCentavos: number) => vendas.conferirVendaTotem(l.t, ctx(l), { itens: linhas, totalCentavos } as any);
    expect(await conferir(10300)).toMatchObject({ confere: true });
    expect(await conferir(15700)).toMatchObject({ confere: false, code: 'TOTAL_DIFERENTE_DO_COBRADO' });
    const r = await vender(l, linhas, 103);
    expect(r.total).toBe(103); // (28 + 5) + (30 + 5) + (30 + 5)
    const itens = await itensDaVenda(r.comandaId);
    expect(itens.map((i: any) => [i.descricao, i.preco, i.quantidade])).toEqual([
      ['Combo dois de teste', 35, 1],
      ['Combo dois de teste', 35, 1],
      ['Combo um de teste', 33, 1],
    ]);
    for (const it of itens) expect(await escolhasDoItem(it.id)).toHaveLength(2);
    const combo1 = itens.find((i: any) => i.descricao === 'Combo um de teste');
    expect((await escolhasDoItem(combo1.id)).map((e: any) => [e.nome, e.precoDelta])).toEqual([
      ['Batata maior de teste', 5],
      ['Refrigerante um de teste', 0],
    ]);
  });

  // Pergunta do dono (26/12/2026): o combo de 4 sanduíches com 3 opções. O totem passa a deixar repetir e manda uma linha por
  // escolha, com a quantidade do item; o código de cada sanduíche é também o do produto avulso, e um deles tem preço na opção.
  it('o combo de 4 sanduíches com 3 opções: a mesma opção repetida, em linhas separadas, são duas escolhas do combo', async () => {
    const l = await loja();
    const categoria = (await q(`select id from categoria_produto where tenant_id = $1 limit 1`, [l.t]))[0].id as string;
    const produto = async (codigo: string, nome: string, preco: number) =>
      (await q(
        `insert into produto (tenant_id, codigo, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque)
         values ($1,$2,$3,$4,$5,false,false) returning id`,
        [l.t, codigo, nome, categoria, preco],
      ))[0].id as string;
    const combo = await produto('CQ1', 'Combo de quatro de teste', 60);
    const itensDaEtapa: any[] = [];
    for (const [n, preco] of [[1, 0], [2, 4], [3, 0]] as const) {
      await produto(`SD${n}`, `Sanduíche ${n} de teste`, 25);
      const op: any = await produtos.criarOpcaoCatalogo(l.t, { nome: `Sanduíche ${n} de teste`, codigoPdv: `SD${n}` });
      itensDaEtapa.push({ opcaoId: op.id, preco });
    }
    const etapa: any = await produtos.criarComplemento(l.t, { nome: 'Sanduíches de teste', regra: 'varias_com_repeticao', obrigatorio: true, min: 4, max: 4, itens: itensDaEtapa });
    await produtos.setProdutoComplementos(l.t, combo, [etapa.id]);
    // 2 combos, cada um com 1 do primeiro, 2 do segundo (+ R$ 4 cada) e 1 do terceiro.
    const linhas = ['CQ1', 'SD1', 'SD2', 'SD2', 'SD3'].map((codigoPdv) => ({ codigoPdv, quantidade: 2 }));
    expect(await vendas.conferirVendaTotem(l.t, ctx(l), { itens: linhas, totalCentavos: 13600 } as any)).toMatchObject({ confere: true });
    const r = await vender(l, linhas, 136); // 2 × (60 + 4 + 4)
    const itens = await itensDaVenda(r.comandaId);
    expect(itens.map((i: any) => [i.descricao, i.preco, i.quantidade])).toEqual([['Combo de quatro de teste', 68, 2]]);
    expect((await escolhasDoItem(itens[0].id)).map((e: any) => [e.nome, e.precoDelta])).toEqual([
      ['Sanduíche 1 de teste', 0],
      ['Sanduíche 2 de teste', 4],
      ['Sanduíche 2 de teste', 4],
      ['Sanduíche 3 de teste', 0],
    ]);
    // A cozinha lê "2x", numa linha só.
    expect(((await vendas.getComanda(l.t, r.comandaId)) as any).itens[0].complementosTexto).toContain('2x Sanduíche 2 de teste');
    // A quinta escolha não cabe no combo: é o sanduíche avulso (R$ 25).
    const r2 = await vender(l, ['CQ1', 'SD1', 'SD1', 'SD1', 'SD1', 'SD1'].map((codigoPdv) => ({ codigoPdv, quantidade: 1 })), 85);
    expect((await itensDaVenda(r2.comandaId)).map((i: any) => [i.descricao, i.preco])).toEqual([['Combo de quatro de teste', 60], ['Sanduíche 1 de teste', 25]]);
  });

  it('dois combos de quantidade 2 com as escolhas: cada escolha conta por unidade do item', async () => {
    const l = await lojaDoCombo();
    const r = await vender(l, [
      { codigoPdv: 'CB1', quantidade: 2 }, { codigoPdv: 'BT1', quantidade: 2 }, { codigoPdv: 'RF2', quantidade: 2 },
    ], 66);
    expect((await itensDaVenda(r.comandaId)).map((i: any) => [i.descricao, i.preco, i.quantidade])).toEqual([['Combo um de teste', 33, 2]]);
  });

  it('depois do combo com o grupo cheio, o mesmo código é o produto avulso', async () => {
    const l = await lojaDoCombo();
    // o combo já escolheu a batata maior: a batata que vem depois é a avulsa (R$ 16)
    const r = await vender(l, [
      { codigoPdv: 'CB1', quantidade: 1 }, { codigoPdv: 'BT1', quantidade: 1 }, { codigoPdv: 'RF1', quantidade: 1 },
      { codigoPdv: 'BT1', quantidade: 1 },
    ], 33 + 16);
    expect((await itensDaVenda(r.comandaId)).map((i: any) => [i.descricao, i.preco, i.quantidade])).toEqual([
      ['Batata avulsa de teste', 16, 1],
      ['Combo um de teste', 33, 1],
    ]);
    // com a batata normal no combo, o grupo também está cheio
    const r2 = await vender(l, [
      { codigoPdv: 'CB1', quantidade: 1 }, { codigoPdv: 'NM1', quantidade: 1 }, { codigoPdv: 'RF1', quantidade: 1 },
      { codigoPdv: 'BT1', quantidade: 1 },
    ], 28 + 16);
    expect((await itensDaVenda(r2.comandaId)).map((i: any) => [i.descricao, i.preco])).toEqual([
      ['Batata avulsa de teste', 16],
      ['Combo um de teste', 28],
    ]);
  });

  it('com outra quantidade, o código é o produto avulso mesmo com vaga no grupo', async () => {
    const l = await lojaDoCombo();
    // o suco aceita 1 refrigerante como escolha, mas o totem manda a escolha com a quantidade do item (1):
    // 2 refrigerantes são 2 avulsos
    const r = await vender(l, [{ codigoPdv: 'SU2', quantidade: 1 }, { codigoPdv: 'RF1', quantidade: 2 }], 8 + 14);
    expect((await itensDaVenda(r.comandaId)).map((i: any) => [i.descricao, i.preco, i.quantidade])).toEqual([
      ['Refrigerante um de teste', 7, 2],
      ['Suco dois de teste', 8, 1],
    ]);
  });

  it('o pedido retido no cartão com o combo nasce com o total das escolhas', async () => {
    const l = await lojaDoCombo();
    const ped: any = await delivery.criarPedidoTotemRetido(l.t, { unidadeId: l.u }, {
      idempotencyKey: randomUUID(), formaPagamento: 'cartao',
      itens: ['CB1', 'BT1', 'RF1', 'BT1'].map((codigoPdv) => ({ codigoPdv, quantidade: 1 })),
    });
    expect(Number(ped.total)).toBe(33 + 16);
    expect(ped.itens).toHaveLength(2);
  });

  // ── pedido retido (cartão/PIX aguardando, ou dinheiro a cobrar no balcão) ───────────────────
  it('pedido retido no cartão: nasce com o total dos adicionais e, aprovado o pagamento, vira a venda com eles', async () => {
    const l = await loja();
    const ped: any = await delivery.criarPedidoTotemRetido(l.t, { unidadeId: l.u }, {
      idempotencyKey: randomUUID(), formaPagamento: 'cartao',
      itens: [{ codigoPdv: 'LT1', quantidade: 2 }, { codigoPdv: 'AD1', quantidade: 2 }, { codigoPdv: 'AD1', quantidade: 2 }],
    });
    expect(Number(ped.total)).toBe(52); // 2 × (20 + 3 + 3)
    expect(ped.itens).toHaveLength(1);
    expect(ped.itens[0]).toMatchObject({ descricao: 'Lanche de teste', precoUnitario: 26, quantidade: 2 });

    const venda: any = await delivery.liberarPagamentoTotem(l.t, ctx(l), ped.id, [{ forma: 'credito', valor: 52, nsu: '1', autorizacao: 'A' }]);
    expect(venda.total).toBe(52);
    const itens = await itensDaVenda(venda.comandaId);
    expect(itens[0]).toMatchObject({ descricao: 'Lanche de teste', preco: 26, quantidade: 2 });
    expect(await escolhasDoItem(itens[0].id)).toHaveLength(2); // o bacon, duas vezes
    expect((await saidas(l, venda.comandaId)).get(l.bacon)).toBeCloseTo(2 * (2 + 2) * FATIA, 9);
  });

  it('pedido em dinheiro cobrado no balcão: o aceite grava os adicionais e a conclusão baixa o estoque', async () => {
    const l = await loja();
    const ped: any = await delivery.criarPedidoTotemRetido(l.t, { unidadeId: l.u }, {
      idempotencyKey: randomUUID(), formaPagamento: 'dinheiro',
      itens: [{ codigoPdv: 'LT1', quantidade: 1 }, { codigoPdv: 'AD1', quantidade: 1 }, { codigoPdv: 'AD1', quantidade: 1 }],
    });
    expect(Number(ped.total)).toBe(26);
    const [atual] = await q(`select status, comanda_id from pedido_externo where id = $1`, [ped.id]);
    const comandaId = atual.comanda_id ?? ((await delivery.aceitar(l.t, l.gestor, ped.id)) as any).comandaId;
    const itens = await itensDaVenda(comandaId);
    expect(itens[0]).toMatchObject({ descricao: 'Lanche de teste', preco: 26 });
    expect(await escolhasDoItem(itens[0].id)).toHaveLength(2);
    await vendas.baixarEstoqueExterno(l.t, comandaId);
    expect((await saidas(l, comandaId)).get(l.bacon)).toBeCloseTo(4 * FATIA, 9);
    expect(((await vendas.getComanda(l.t, comandaId)) as any).itens[0].complementosTexto).toBe('+ 2x Bacon de teste');
  });
});
