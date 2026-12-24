import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FichasService } from '../fichas/fichas.service';
import { ProdutoService } from './produto.service';
import { setorDoProdutoNovo } from '../../../../frontend/src/lib/setor-do-produto-novo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O SETOR DO PRODUTO NOVO (pedido do dono, 24/12/2026: "ainda vou cadastrar produtos, deixe a opção dele default para quando
// houver novos cadastros ja fique com a config similar a dos novos"). O produto criado SEM o campo "Setor de produção (KDS)" (a
// planilha, o Mister, a porta) nasce como os outros da mesma categoria estão — o setor da maioria dos ativos dela, com o "sem
// setor" contando; a categoria vazia segue a loja inteira; no empate, um setor vence o "sem setor" e, entre setores, o de menor
// id. O "nenhum" escolhido (null) e o produto que não vai para a produção ficam como vieram. A tela sugere o mesmo setor ao abrir
// o cadastro novo (`frontend/src/lib/setor-do-produto-novo.ts`): a comparação no fim sorteia lojas e confere os dois lados.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('setor-do-produto-novo-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('o setor do produto novo: como os outros da categoria (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 4 });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined, registrarNaTransacao: async () => undefined } as any;
  const produtos = new (ProdutoService as any)(db, auditoria, { flashProdutos: async () => undefined }, new FichasService(db)) as ProdutoService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const um = async (s: string, p: any[] = []) => (await q(s, p))[0].id as string;
  const empresas: string[] = [];

  afterAll(async () => {
    if (empresas.length) {
      for (const t of ['produto_categoria_extra', 'produto_variacao', 'produto', 'setor', 'categoria_produto', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  async function loja() {
    const t = await um(`insert into empresa (nome) values ('teste setor do produto novo') returning id`);
    empresas.push(t);
    const u = await um(`insert into unidade (tenant_id, nome) values ($1,'Loja de teste') returning id`, [t]);
    const setor = (nome: string) => um(`insert into setor (tenant_id, unidade_id, nome) values ($1,$2,$3) returning id`, [t, u, nome]);
    const categoria = (nome: string) => um(`insert into categoria_produto (tenant_id, nome) values ($1,$2) returning id`, [t, nome]);
    const produto = (cat: string, setorId: string | null, extra: { ativo?: boolean; apagado?: boolean } = {}) =>
      um(
        `insert into produto (tenant_id, nome, categoria_id, preco_venda, vai_para_producao, setor_producao_id, ativo, deleted_at)
         values ($1,$2,$3,'10',$4,$5,$6,$7) returning id`,
        [t, `Produto ${randomUUID().slice(0, 8)}`, cat, setorId !== null, setorId, extra.ativo !== false, extra.apagado ? new Date() : null],
      );
    return { t, u, setor, categoria, produto };
  }
  const criar = async (t: string, dto: any) => {
    const p: any = await produtos.criar(t, null as any, 'gerente', { nome: `Novo ${randomUUID().slice(0, 8)}`, precoVenda: 10, ...dto });
    return ((await q(`select setor_producao_id::text as s from produto where id = $1`, [p.id]))[0].s as string | null) ?? null;
  };

  it('sem o campo: o setor da maioria da categoria; a categoria sem setor continua sem; a vazia segue a loja inteira', async () => {
    const l = await loja();
    const chapa = await l.setor('Chapa');
    const bar = await l.setor('Bar');
    const lanches = await l.categoria('Lanches');
    const bebidas = await l.categoria('Bebidas');
    const nova = await l.categoria('Nova');
    for (let i = 0; i < 3; i++) await l.produto(lanches, chapa);
    await l.produto(lanches, null);
    await l.produto(bebidas, null);
    await l.produto(bebidas, null);
    await l.produto(bebidas, bar);
    expect(await criar(l.t, { categoriaId: lanches })).toBe(chapa);
    // As bebidas que não vão à cozinha: o novo refrigerante continua sem setor (não cai no KDS da chapa).
    expect(await criar(l.t, { categoriaId: bebidas })).toBeNull();
    // A categoria vazia segue a loja inteira — os dois criados acima contam: chapa 4 × sem setor 4 (empate: o setor vence) × bar 1.
    expect(await criar(l.t, { categoriaId: nova })).toBe(chapa);
    // Com a maioria da loja sem setor: chapa 5 × sem setor 7 × bar 1 — a categoria vazia nasce sem setor.
    for (let i = 0; i < 3; i++) await l.produto(bebidas, null);
    const nova2 = await l.categoria('Nova 2');
    expect(await criar(l.t, { categoriaId: nova2 })).toBeNull();
  });

  it('o "nenhum" escolhido (null), o setor escolhido e o produto que não vai para a produção ficam como vieram', async () => {
    const l = await loja();
    const chapa = await l.setor('Chapa');
    const bar = await l.setor('Bar');
    const lanches = await l.categoria('Lanches');
    for (let i = 0; i < 3; i++) await l.produto(lanches, chapa);
    expect(await criar(l.t, { categoriaId: lanches, setorProducaoId: null })).toBeNull();
    expect(await criar(l.t, { categoriaId: lanches, setorProducaoId: bar })).toBe(bar);
    expect(await criar(l.t, { categoriaId: lanches, vaiParaProducao: false })).toBeNull();
  });

  it('no empate um setor vence o "sem setor" e, entre setores, o de menor id; inativo e apagado não contam; setor apagado = sem setor', async () => {
    const l = await loja();
    const [s1, s2] = [await l.setor('Setor 1'), await l.setor('Setor 2')].sort();
    const apagado = await l.setor('Apagado');
    await q(`update setor set deleted_at = now() where id = $1`, [apagado]);
    const a = await l.categoria('A');
    await l.produto(a, null);
    await l.produto(a, s2);
    expect(await criar(l.t, { categoriaId: a, setorProducaoId: undefined })).toBe(s2); // 1 × 1: o setor vence
    const b = await l.categoria('B');
    await l.produto(b, s2);
    await l.produto(b, s1);
    expect(await criar(l.t, { categoriaId: b })).toBe(s1); // 1 × 1: o menor id
    const c = await l.categoria('C');
    await l.produto(c, s2, { ativo: false });
    await l.produto(c, s2, { apagado: true });
    await l.produto(c, s1);
    expect(await criar(l.t, { categoriaId: c })).toBe(s1);
    const d = await l.categoria('D');
    await l.produto(d, apagado);
    await l.produto(d, apagado);
    await l.produto(d, s1);
    expect(await criar(l.t, { categoriaId: d })).toBeNull(); // 2 "sem setor" (o apagado) × 1
  });

  it('a mesma resposta do servidor e da tela em lojas sorteadas (a régua é a mesma nos dois lados)', async () => {
    // Sorteio com semente fixa: a mesma rodada sempre (um caso que falhe se reproduz).
    let semente = 20261224;
    const sorteio = (n: number) => {
      semente = (semente * 1103515245 + 12345) % 2147483648;
      return semente % n;
    };
    for (let rodada = 0; rodada < 12; rodada++) {
      const l = await loja();
      const setores = [await l.setor('S1'), await l.setor('S2'), await l.setor('S3')];
      const apagado = await l.setor('Apagado');
      await q(`update setor set deleted_at = now() where id = $1`, [apagado]);
      const cats = [await l.categoria('C1'), await l.categoria('C2'), await l.categoria('C3'), await l.categoria('Vazia')];
      const opcoes = [null, ...setores, apagado];
      const daTela: { ativo: boolean; categoriaId: string; setorProducaoId: string | null }[] = [];
      for (let i = 0, total = 3 + sorteio(10); i < total; i++) {
        const cat = cats[sorteio(3)];
        const setor = opcoes[sorteio(opcoes.length)];
        const ativo = sorteio(6) > 0;
        await l.produto(cat, setor, { ativo });
        daTela.push({ ativo, categoriaId: cat, setorProducaoId: setor });
      }
      const existentes = setores.map((id) => ({ id })); // a tela recebe só os setores que existem
      for (const cat of [...cats, null]) {
        const servidor = await (produtos as any).setorDosOutrosProdutos(l.t, cat);
        expect({ rodada, cat, setor: servidor ?? '' }).toEqual({ rodada, cat, setor: setorDoProdutoNovo(daTela, existentes, cat) });
      }
    }
  });
});
