import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { and, desc, eq } from 'drizzle-orm';
import * as schema from '../../db/schema';
import {
  adicionaisDoCanalPorItem,
  escolhasDoCanalQueFaltam,
  escolhasDoTexto,
  SEPARADOR_ESCOLHAS,
  textoDasEscolhas,
} from '../../common/adicionais';
import { ehDoTotem, tipoDoPedido } from '../../common/via-do-pedido';
import { ProducaoPedidoService, numeroDoPedidoDaVenda, produtoDoCanalSemCadastro } from './producao-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// REMONTAR A VENDA EM LOTE — DES-R1-28 (auditoria de DESEMPENHO, rodada 2, 05/12/2026), contra o Postgres (TEST_PG_URL).
//
// Remontar a venda (`contextoDaComanda`: a via refeita no servidor da loja e a via do pedido alterado) lia o produto e as
// escolhas gravadas de cada item: 24 itens com 32 adicionais = 53 idas ao banco; agora são 7 (os produtos e as escolhas de todos
// os itens em uma consulta cada, percorridos na ordem gravada dos itens).
// · contagem: as consultas pelo `logger` do drizzle — o código antigo dá 53 e 51 e reprova;
// · equivalência: a MESMA saída da forma antiga (a função antiga copiada aqui, literal), com os casos de borda do auditor (produto
//   repetido, fora da cozinha, sem cadastro, de outra empresa, excluído, escolhas intercaladas, o adicional do canal sem vínculo) —
//   passa no código antigo e no novo.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('contexto-da-comanda-em-lote-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

// ── A FORMA ANTIGA, copiada literalmente do serviço (origin/main 96b14899) — só `this.db` virou parâmetro ─────────────────────
async function contextoDaComandaAntigo(dbx: any, tenantId: string, comandaId: string) {
  const { producaoPedido, comandaItem, pedidoExterno, produto, comandaItemComplemento, comanda } = schema;
  const [ped] = await dbx
    .select()
    .from(producaoPedido)
    .where(and(eq(producaoPedido.comandaId, comandaId), eq(producaoPedido.tenantId, tenantId)))
    .orderBy(producaoPedido.criadoEm, producaoPedido.id)
    .limit(1);
  if (!ped) return null;
  const cis = await dbx
    .select()
    .from(comandaItem)
    .where(and(eq(comandaItem.comandaId, comandaId), eq(comandaItem.tenantId, tenantId)))
    .orderBy(comandaItem.createdAt, comandaItem.id);
  const [pedCanal] = await dbx
    .select({ canal: pedidoExterno.canal, tipo: pedidoExterno.tipo, retiradaTipo: pedidoExterno.retiradaTipo, itens: pedidoExterno.itens })
    .from(pedidoExterno)
    .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.comandaId, comandaId)))
    .orderBy(desc(pedidoExterno.criadoEm), desc(pedidoExterno.id))
    .limit(1);
  const doCanalPorItem = pedCanal && !ehDoTotem(pedCanal.canal) ? adicionaisDoCanalPorItem(cis, pedCanal.itens) : [];
  const daProducao: any[] = [];
  const resto: any[] = [];
  for (const [i, ci] of cis.entries()) {
    const [p] = ci.produtoId
      ? await dbx
          .select()
          .from(produto)
          .where(and(eq(produto.id, ci.produtoId), eq(produto.tenantId, tenantId)))
      : [];
    if (p && !p.vaiParaProducao) {
      resto.push({ quantidade: Number(ci.quantidade), descricao: ci.descricao });
      continue;
    }
    const comps = await dbx
      .select({
        opcaoId: comandaItemComplemento.opcaoId,
        tipo: comandaItemComplemento.tipo,
        nome: comandaItemComplemento.nome,
      })
      .from(comandaItemComplemento)
      .where(eq(comandaItemComplemento.comandaItemId, ci.id));
    let compTexto = textoDasEscolhas(comps, ci.descricao);
    let escolhas: { tipo: string | null; nome: string }[] = comps.map((s: any) => ({ tipo: s.tipo, nome: s.nome }));
    const faltam = escolhasDoCanalQueFaltam(doCanalPorItem[i] ?? null, comps);
    if (faltam) {
      compTexto = [compTexto, faltam].filter(Boolean).join(SEPARADOR_ESCOLHAS);
      if (comps.length) escolhas = [...escolhas, ...escolhasDoTexto(faltam)];
    }
    daProducao.push({
      produto: p ?? produtoDoCanalSemCadastro(ci.descricao),
      descricao: ci.descricao,
      quantidade: Number(ci.quantidade),
      complementosTexto: compTexto,
      observacao: ci.observacao,
      comandaItemId: ci.id,
      opcaoIds: comps.map((s: any) => s.opcaoId).filter(Boolean) as string[],
      escolhas,
    });
  }
  const [venda] = await dbx
    .select({ cliente: comanda.cliente })
    .from(comanda)
    .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId)));
  const ctx: any = {
    tenantId,
    unidadeId: ped.unidadeId ?? null,
    comandaId,
    origem: ped.origem,
    mesa: ped.mesa ?? null,
    senha: ped.senha ?? null,
    senhaPrefixo: ped.senhaPrefixo ?? null,
    plataforma: ped.plataforma ?? null,
    senhaPlataforma: ped.senhaPlataforma ?? null,
    setorId: ped.setorId ?? null,
    consumo: ped.consumo ?? null,
    cliente: venda?.cliente ?? null,
    pedidoNumero: await numeroDoPedidoDaVenda(dbx, tenantId, comandaId),
    tipoPedido: pedCanal && !ehDoTotem(pedCanal.canal) ? tipoDoPedido(pedCanal) : null,
  };
  return { ped, daProducao, resto, ctx, numero: (ped.numero ?? null) as number | null };
}
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

descrever('remontar a venda lê produtos e escolhas em lote (DES-R1-28, Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 4 });
  let contando = false;
  let consultas: string[] = [];
  const db = drizzle(pool, {
    schema,
    logger: { logQuery: (texto: string) => { if (contando) consultas.push(texto); } },
  }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const svc: any = new ProducaoPedidoService(db, auditoria, eventos);
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const um = async (s: string, p: any[] = []) => (await q(s, p))[0].id as string;
  const empresas: string[] = [];

  afterAll(async () => {
    if (empresas.length) {
      for (const t of [
        'producao_pedido_item', 'producao_pedido', 'pedido_externo', 'comanda_item_complemento', 'comanda_item', 'comanda',
        'produto', 'unidade',
      ])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  });

  async function contar(fn: () => Promise<any>): Promise<{ r: any; n: number }> {
    consultas = [];
    contando = true;
    try {
      return { r: await fn(), n: consultas.length };
    } finally {
      contando = false;
    }
  }

  const empresa = async (nome: string) => {
    const t = await um(`insert into empresa (nome) values ($1) returning id`, [nome]);
    empresas.push(t);
    return t;
  };
  const loja = (t: string, nome = 'Loja') => um(`insert into unidade (tenant_id, nome) values ($1,$2) returning id`, [t, nome]);
  const produtoDe = (t: string, nome: string, o: { vai?: boolean; excluido?: boolean } = {}) =>
    um(
      `insert into produto (tenant_id, nome, vai_para_producao, deleted_at)
       values ($1,$2,$3, case when $4::boolean then now() end) returning id`,
      [t, nome, o.vai ?? true, !!o.excluido],
    );

  // Uma venda com os itens pedidos (produto, descrição e quantas escolhas gravadas), mais o cartão (o cabeçalho da via).
  async function vendaComItens(t: string, u: string, especs: { produtoId: string | null; descricao: string; escolhas: number }[]) {
    const comanda = await um(`insert into comanda (tenant_id, unidade_id, status, cliente) values ($1,$2,'fechada','Cliente') returning id`, [t, u]);
    const itens: string[] = [];
    for (const e of especs) {
      const ci = await um(
        `insert into comanda_item (tenant_id, comanda_id, produto_id, descricao, quantidade, preco_unitario) values ($1,$2,$3,$4,1,10) returning id`,
        [t, comanda, e.produtoId, e.descricao],
      );
      itens.push(ci);
      for (let k = 0; k < e.escolhas; k++)
        await q(`insert into comanda_item_complemento (tenant_id, comanda_item_id, tipo, nome) values ($1,$2,'adicionar',$3)`, [t, ci, `Extra ${k + 1}`]);
    }
    await q(`insert into producao_pedido (tenant_id, unidade_id, comanda_id, origem, numero) values ($1,$2,$3,'balcao',42)`, [t, u, comanda]);
    return { comanda, itens };
  }

  it('contagem: 24 itens e 32 adicionais = 7 consultas (eram 53); com repetido, fora da cozinha e sem cadastro = 7 (eram 51)', async () => {
    const t = await empresa('teste contexto em lote');
    const u = await loja(t);
    const ids: string[] = [];
    for (let i = 0; i < 24; i++) ids.push(await produtoDe(t, `Prato ${i + 1}`));
    // 2 escolhas nos 8 primeiros e 1 nos demais = 32
    const v = await vendaComItens(t, u, ids.map((id, i) => ({ produtoId: id, descricao: `Prato ${i + 1}`, escolhas: i < 8 ? 2 : 1 })));
    const a = await contar(() => svc.contextoDaComanda(t, v.comanda));
    expect(a.r.daProducao).toHaveLength(24);
    expect(a.r.daProducao.reduce((s: number, it: any) => s + it.escolhas.length, 0)).toBe(32);

    // O 2º caso do auditor: 21 pratos, o 1º repetido, um produto que não vai para a cozinha e um item sem cadastro.
    const bebida = await produtoDe(t, 'Refrigerante', { vai: false });
    const especs = [
      ...ids.slice(0, 21).map((id, i) => ({ produtoId: id, descricao: `Prato ${i + 1}`, escolhas: 1 })),
      { produtoId: ids[0], descricao: 'Prato 1', escolhas: 2 },
      { produtoId: bebida, descricao: 'Refrigerante', escolhas: 1 },
      { produtoId: null, descricao: 'Item do canal', escolhas: 1 },
    ];
    const v2 = await vendaComItens(t, u, especs);
    const b = await contar(() => svc.contextoDaComanda(t, v2.comanda));
    expect(b.r.daProducao).toHaveLength(23);
    expect(b.r.resto).toEqual([{ quantidade: 1, descricao: 'Refrigerante' }]);

    // As contagens juntas (no código antigo a falha mostra as duas: 53 e 51): o cartão, os itens, o pedido do canal, os
    // produtos, as escolhas, o cliente da venda e o número do pedido — sete, com qualquer quantidade de itens.
    expect({ vinteEQuatroItens: a.n, comRepetidoForaESemCadastro: b.n }).toEqual({ vinteEQuatroItens: 7, comRepetidoForaESemCadastro: 7 });
  });

  it('equivalência: a saída integral igual à forma antiga — repetido, fora da cozinha, sem cadastro, de outra empresa, excluído, escolhas intercaladas e o canal', async () => {
    const t = await empresa('teste contexto equivalencia');
    const u = await loja(t);
    const t2 = await empresa('teste contexto outra empresa');
    const lanche = await produtoDe(t, 'Lanche');
    const bebida = await produtoDe(t, 'Refrigerante', { vai: false });
    const daOutra = await produtoDe(t2, 'Produto da outra empresa');
    const excluido = await produtoDe(t, 'Antigo', { excluido: true });
    const pizza = await produtoDe(t, 'Pizza');
    const torta = await produtoDe(t, 'Torta');
    const comanda = await um(`insert into comanda (tenant_id, unidade_id, status, cliente) values ($1,$2,'fechada','Maria') returning id`, [t, u]);
    const ci = (produtoId: string | null, descricao: string, quantidade = 1, observacao: string | null = null) =>
      um(
        `insert into comanda_item (tenant_id, comanda_id, produto_id, descricao, quantidade, preco_unitario, observacao)
         values ($1,$2,$3,$4,$5,10,$6) returning id`,
        [t, comanda, produtoId, descricao, quantidade, observacao],
      );
    const esc = (item: string, linhas: [string, string, string | null][]) =>
      q(
        `insert into comanda_item_complemento (tenant_id, comanda_item_id, tipo, nome, opcao_id)
         values ${linhas.map((_, i) => `($1,$2,$${i * 3 + 3},$${i * 3 + 4},$${i * 3 + 5}::uuid)`).join(',')}`,
        [t, item, ...linhas.flat()],
      );
    const i0 = await ci(lanche, 'Lanche', 2, 'bem passado');
    const i1 = await ci(bebida, 'Refrigerante');
    const i2 = await ci(null, 'Item do canal');
    const i3 = await ci(lanche, 'Lanche'); // o mesmo produto de novo
    const i4 = await ci(daOutra, 'De outra empresa');
    const i5 = await ci(excluido, 'Antigo');
    const i6 = await ci(pizza, 'Pizza');
    const i7 = await ci(torta, 'Torta');
    await esc(i0, [['adicionar', 'Bacon', randomUUID()], ['remover', 'Cebola', null]]);
    await esc(i1, [['adicionar', 'Gelo', null]]);
    await esc(i2, [['adicionar', 'Molho', null]]);
    await esc(i3, [['adicionar', 'Queijo', randomUUID()]]);
    // Escolhas intercaladas entre dois itens (gravações separadas): cada item com as suas, na ordem física.
    await esc(i6, [['adicionar', 'Calabresa', null]]);
    await esc(i7, [['adicionar', 'Chantilly', null]]);
    await esc(i6, [['remover', 'Azeitona', null]]);
    await esc(i7, [['adicionar', 'Morango', null]]);
    await esc(i6, [['adicionar', 'Borda', randomUUID()]]);
    await q(`insert into producao_pedido (tenant_id, unidade_id, comanda_id, origem, numero, senha, plataforma) values ($1,$2,$3,'delivery',31,17,'iFood')`, [t, u, comanda]);
    // O pedido do canal: o "Molho extra" do Lanche sem vínculo (falta nas gravadas) e a ENCOMENDA.
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, itens, total, status, comanda_id, numero)
       values ($1,$2,'ifood',$3,'retirada',$4::jsonb,80,'confirmado',$5,10)`,
      [
        t, u, `ext-${randomUUID()}`,
        JSON.stringify([
          { descricao: 'Lanche', quantidade: 2, precoUnitario: 10, observacao: 'bem passado', complementos: 'Bacon · Sem cebola · Molho extra' },
          { descricao: 'Pizza', quantidade: 1, precoUnitario: 10, complementos: 'Calabresa' },
        ]),
        comanda,
      ],
    );
    const novo = await svc.contextoDaComanda(t, comanda);
    const velho = await contextoDaComandaAntigo(db, t, comanda);
    expect(novo).toEqual(velho);

    // Os casos escritos à mão:
    expect(novo.daProducao.map((x: any) => x.comandaItemId)).toEqual([i0, i2, i3, i4, i5, i6, i7]);
    expect(novo.resto).toEqual([{ quantidade: 1, descricao: 'Refrigerante' }]);
    expect(novo.daProducao[0].produto.id).toBe(lanche);
    expect(novo.daProducao[2].produto.id).toBe(lanche); // o repetido também acha o produto
    expect(novo.daProducao[1].produto).toEqual(produtoDoCanalSemCadastro('Item do canal'));
    expect(novo.daProducao[3].produto).toEqual(produtoDoCanalSemCadastro('De outra empresa')); // de outra empresa = sem cadastro
    expect(novo.daProducao[4].produto.id).toBe(excluido); // o excluído continua achado, como antes
    expect(novo.daProducao[5].escolhas.map((e: any) => e.nome)).toEqual(['Calabresa', 'Azeitona', 'Borda']);
    expect(novo.daProducao[6].escolhas.map((e: any) => e.nome)).toEqual(['Chantilly', 'Morango']);
    expect(novo.daProducao[0].complementosTexto).toContain('Molho extra'); // o adicional do canal sem vínculo
    expect(novo.daProducao[0].opcaoIds).toHaveLength(1);
    expect(novo.ctx).toMatchObject({ cliente: 'Maria', pedidoNumero: 10, origem: 'delivery', senha: 17 });
    expect(novo.numero).toBe(31);
    // A venda sem cartão continua sem contexto.
    const semCartao = await um(`insert into comanda (tenant_id, unidade_id, status) values ($1,$2,'fechada') returning id`, [t, u]);
    expect(await svc.contextoDaComanda(t, semCartao)).toBeNull();
  });
});
