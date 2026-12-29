import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { itemNoCartao, ProducaoPedidoService } from './producao-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS ESCOLHAS EM DESTAQUE NO KDS (pedido do dono, 29/12/2026): "no kds alguns pedidos do cardápio regem, os adicionais e
// alterações… não está saindo como destaque em vermelho, está agrupado entre parênteses". O cartão pinta de vermelho a linha
// própria das escolhas (`complementos_texto`); o pedido do nosso cardápio era gravado com elas no fim do nome e a linha vazia.

describe('itemNoCartao: o nome e as escolhas como a cozinha lê', () => {
  const nosso = {
    descricao: 'TRIO X-BURG (Batata Frita - Grande, Creme Cheese, Coca Cola - Lata)',
    // a ordem gravada não é a do nome
    escolhas: [
      { tipo: 'adicionar', nome: 'Coca Cola - Lata' },
      { tipo: 'adicionar', nome: 'Batata Frita - Grande' },
      { tipo: 'adicionar', nome: 'Creme Cheese' },
    ],
  };

  it('a lista do nosso cardápio sai do nome e vira a linha das escolhas', () => {
    expect(itemNoCartao(nosso)).toEqual({
      descricao: 'TRIO X-BURG',
      complementosTexto: '+ Coca Cola - Lata · + Batata Frita - Grande · + Creme Cheese',
    });
  });

  it('a repetição e a retirada; o parêntese que é do nome do produto fica', () => {
    expect(
      itemNoCartao({
        descricao: 'Dois Mr 02 (Duplo Cheddar) + Batata (2x Bacon, Cebola)',
        escolhas: [
          { tipo: 'adicionar', nome: 'Bacon' },
          { tipo: 'remover', nome: 'Cebola' },
          { tipo: 'adicionar', nome: 'Bacon' },
        ],
      }),
    ).toEqual({ descricao: 'Dois Mr 02 (Duplo Cheddar) + Batata', complementosTexto: '+ 2x Bacon · sem Cebola' });
  });

  it('o item que já tem a linha própria (balcão, iFood, 99) e o sem escolha ficam como estavam', () => {
    const doIfood = { descricao: 'X-Bacon (promo)', complementosTexto: '+ Ovo · sem Picles', escolhas: [{ tipo: 'adicionar', nome: 'Ovo' }] };
    expect(itemNoCartao(doIfood)).toEqual({ descricao: 'X-Bacon (promo)', complementosTexto: '+ Ovo · sem Picles' });
    expect(itemNoCartao({ descricao: 'Numero 09 (Bacon)', escolhas: [] })).toEqual({ descricao: 'Numero 09 (Bacon)', complementosTexto: null });
    expect(itemNoCartao({ descricao: 'Batata', complementosTexto: '' })).toEqual({ descricao: 'Batata', complementosTexto: null });
  });

  it('o que o canal mandou a mais continua, depois das escolhas', () => {
    expect(
      itemNoCartao({ descricao: 'Trio (Batata)', complementosTexto: 'CONFERIR: + Molho', escolhas: [{ tipo: 'adicionar', nome: 'Batata' }] }),
    ).toEqual({ descricao: 'Trio', complementosTexto: '+ Batata · CONFERIR: + Molho' });
  });
});

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-escolhas-em-destaque-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

descrever('KDS: as escolhas do pedido do cardápio na linha vermelha (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: ProducaoPedidoService;
  const antes = process.env.EDGE_MODE;
  const [T, U, COZ, CHAPA] = Array.from({ length: 4 }, () => randomUUID());
  let trio: any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const doCardapio = (batata: string) => ({
    produto: trio,
    descricao: `TRIO 09 (${batata}, Coca Cola - Lata)`,
    quantidade: 1,
    opcaoIds: [],
    escolhas: [
      { tipo: 'adicionar', nome: batata },
      { tipo: 'adicionar', nome: 'Coca Cola - Lata' },
    ],
  });

  beforeAll(async () => {
    process.env.EDGE_MODE = 'true'; // como na loja: o cartão nasce no servidor dela
    pool = new Pool({ connectionString: URL_PG, max: 6 });
    db = drizzle(pool, { schema });
    svc = new ProducaoPedidoService(db, { registrar: async () => undefined } as any, { emit: () => true } as any);
    await q(`insert into empresa (id, nome) values ($1,'kds escolhas')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja')`, [U, T]);
    await q(`insert into setor (id, tenant_id, unidade_id, nome) values ($1,$2,$3,'Cozinha')`, [COZ, T, U]);
    await q(
      `insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, escopo) values ($1,$2,$3,'Chapa',$4,'kds',true,'producao')`,
      [CHAPA, T, U, 'tok-' + CHAPA],
    );
    const id = randomUUID();
    await q(`insert into produto (id, tenant_id, nome, vai_para_producao, setor_producao_id) values ($1,$2,'TRIO 09',true,$3)`, [id, T, COZ]);
    await q(`insert into produto_destino_producao (tenant_id, produto_id, equipamento_id) values ($1,$2,$3)`, [T, id, CHAPA]);
    [trio] = await db.select().from(schema.produto).where(eq(schema.produto.id, id));
  });

  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    if (!pool) return;
    for (const t of ['impressao_job', 'producao_pedido_item', 'producao_pedido', 'comanda', 'produto_destino_producao', 'produto', 'equipamento', 'setor', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('o pedido que entra e o item posto depois: o nome limpo e as escolhas em linha própria, na fila que o KDS lê', async () => {
    const [{ id: cmd }] = await q(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo) values ($1,$2,'fechada',3,'D') returning id`, [T, U]);
    await db.transaction((tx: any) =>
      svc.criarPedidos(
        tx,
        { tenantId: T, unidadeId: U, comandaId: cmd, origem: 'delivery', plataforma: 'Cardápio', senha: 3, senhaPrefixo: 'D', setorId: null },
        [doCardapio('Batata Frita - Grande')] as any,
      ),
    );
    const naTela = async () => {
      const fila = (await svc.filaKds(T, { unidadeId: U, equipamentoId: CHAPA, canal: 'todos' })) as any;
      return fila.pedidos
        .flatMap((p: any) => p.itens)
        .map((i: any) => [i.descricao, i.complementosTexto])
        .sort((a: string[], b: string[]) => a[1].localeCompare(b[1]));
    };
    // Antes: ['TRIO 09 (Batata Frita - Grande, Coca Cola - Lata)', null].
    expect(await naTela()).toEqual([['TRIO 09', '+ Batata Frita - Grande · + Coca Cola - Lata']]);

    // O cliente acrescenta outro TRIO pelo atendente: o mesmo no cartão alterado.
    await db.transaction((tx: any) =>
      svc.aplicarAlteracaoNaCozinha(tx, {
        tenantId: T,
        unidadeId: U,
        comandaId: cmd,
        postos: [doCardapio('Batata Frita - Media')] as any,
        tirados: [],
        agora: new Date(),
      }),
    );
    expect(await naTela()).toEqual([
      ['TRIO 09', '+ Batata Frita - Grande · + Coca Cola - Lata'],
      ['TRIO 09', '+ Batata Frita - Media · + Coca Cola - Lata'],
    ]);
  });
});
