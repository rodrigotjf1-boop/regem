import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { FichasService } from '../fichas/fichas.service';
import { ProdutoService } from './produto.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CATÁLOGO DO TOTEM (`GET /sync/catalogo`, `catalogoParaSync`) com a FOTO e a VENDA de cada opção — contra o Postgres real.
//
// O dono (09/12/2026, foto do totem no Brasa 2.0): "incluir as fotos dos adicionais e opções, nesse tema não aparece". O
// totem mostra a foto da opção quando ela vem, mas o catálogo mandava só nome, preço e código. Agora cada opção leva:
//  · `imagem`: a mesma do balcão e do cardápio digital — a da opção de origem (Cadastros › Cardápio › Opções) e, sem ela,
//    a do produto do mesmo código PDV;
//  · `disponivel`: false quando a opção de origem está fora de venda pela régua do cardápio (`opcaoForaDeVenda`:
//    desativada, esgotada, apagada ou pausada no Regem). A pausa só do iFood não tira a opção do totem.
// A pausa acontece DEPOIS de o produto estar montado (é assim na loja): o teste monta e depois muda a origem.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('catalogo-para-sync-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

descrever('catálogo do totem: foto e venda de cada opção', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool) as any;
  const fichas = new FichasService(db);
  const produtos = new ProdutoService(db, { registrar: async () => undefined } as any, undefined as any, fichas);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const um = async (s: string, p: any[] = []) => (await q(s, p))[0].id as string;

  afterAll(async () => {
    if (empresas.length) {
      for (const t of ['complemento_opcao', 'complemento_grupo', 'produto_complemento', 'complemento_item', 'complemento', 'opcao', 'produto'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  }, 120_000);

  it('cada opção leva a foto (da origem, senão do produto do mesmo código) e se está à venda', async () => {
    const t = await um(`insert into empresa (nome) values ('teste catálogo do totem') returning id`);
    empresas.push(t);
    const opcao = (nome: string, codigo: string | null, imagem: string | null) =>
      um(`insert into opcao (tenant_id, nome, codigo_pdv, imagem_ref) values ($1, $2, $3, $4) returning id`, [t, nome, codigo, imagem]);
    const bacon = await opcao('Bacon', 'B1', 'https://foto/bacon.png');
    const coca = await opcao('Coca lata', 'K1', null); // sem foto própria: a do produto "Coca lata" (mesmo código)
    const cheddar = await opcao('Cheddar', 'C1', 'https://foto/cheddar.png');
    const barbecue = await opcao('Barbecue', 'M1', null);
    const ovo = await opcao('Ovo', 'O1', null);
    const picles = await opcao('Picles', 'P1', null);
    const cebola = await opcao('Cebola', 'E1', null);
    await q(`insert into produto (tenant_id, nome, codigo, imagem_ref) values ($1, 'Coca lata', 'K1', 'https://foto/coca.png')`, [t]);
    const etapa = await um(`insert into complemento (tenant_id, nome, min, max) values ($1, 'Adicionais', 0, 7) returning id`, [t]);
    const itens = [bacon, coca, cheddar, barbecue, ovo, picles, cebola];
    for (const [i, id] of itens.entries())
      await q(`insert into complemento_item (tenant_id, complemento_id, opcao_id, preco, ordem) values ($1, $2, $3, 2, $4)`, [t, etapa, id, i]);
    const xBurger = await um(`insert into produto (tenant_id, nome, codigo) values ($1, 'X-burger', 'X1') returning id`, [t]);
    await q(`insert into produto_complemento (tenant_id, produto_id, complemento_id, ordem) values ($1, $2, $3, 0)`, [t, xBurger, etapa]);
    await produtos.materializarProduto(t, xBurger);
    // Um grupo próprio do produto (sem opção de origem): a opção dele vale como está.
    const proprio = (await produtos.criarGrupo(t, xBurger, { nome: 'Ponto da carne', tipo: 'escolha' })).id;
    await produtos.criarOpcao(t, proprio, { nome: 'Ao ponto', codigoPdv: 'PT1' });

    // Depois de montado, a loja mexe nas opções (como na Gestão do catálogo e no Cadastros).
    await q(`update opcao set esgotado = true where id = $1`, [cheddar]);
    await q(`update opcao set canais_pausados = '["regem"]'::jsonb where id = $1`, [barbecue]);
    await q(`update opcao set canais_pausados = '["ifood"]'::jsonb where id = $1`, [ovo]); // só no iFood: segue no totem
    await q(`update opcao set ativo = false where id = $1`, [picles]);
    await q(`update opcao set deleted_at = now() where id = $1`, [cebola]);

    const cat = await produtos.catalogoParaSync(t, null);
    const x = cat.produtos.find((p: any) => p.id === xBurger)!;
    const porNome = new Map<string, any>();
    for (const g of x.grupos) for (const o of g.opcoes) porNome.set(o.nome, o);
    const visto = (nome: string) => ({ imagem: porNome.get(nome)?.imagem, disponivel: porNome.get(nome)?.disponivel });
    expect(visto('Bacon')).toEqual({ imagem: 'https://foto/bacon.png', disponivel: true });
    expect(visto('Coca lata')).toEqual({ imagem: 'https://foto/coca.png', disponivel: true });
    expect(visto('Cheddar')).toEqual({ imagem: 'https://foto/cheddar.png', disponivel: false });
    expect(visto('Barbecue')).toEqual({ imagem: null, disponivel: false });
    expect(visto('Ovo')).toEqual({ imagem: null, disponivel: true });
    expect(visto('Picles')).toEqual({ imagem: null, disponivel: false });
    expect(visto('Cebola')).toEqual({ imagem: null, disponivel: false });
    expect(visto('Ao ponto')).toEqual({ imagem: null, disponivel: true });
    // O que já ia continua igual (nome, preço, código e ordem).
    expect(porNome.get('Bacon')).toMatchObject({ codigoPdv: 'B1', precoDelta: expect.anything(), ordem: 0 });
  });

  // Pergunta do dono (26/12/2026): "por que alguns combos no totem estão como esgotado?". O combo pede 4 sanduíches, a etapa
  // deixa repetir e tem 3 opções; sem a regra no catálogo, o totem contava opções diferentes (3 < 4) e o tirava de venda.
  it('cada etapa leva a regra dela — a da etapa de origem; sem origem, deduzida do máximo', async () => {
    const t = await um(`insert into empresa (nome) values ('teste catálogo do totem — regra da etapa') returning id`);
    empresas.push(t);
    const combo = await um(`insert into produto (tenant_id, nome, codigo) values ($1, 'Combo de quatro', 'CQ1') returning id`, [t]);
    const regras = { Sanduíches: 'varias_com_repeticao', Molhos: 'varias_sem_repeticao', Bebida: 'uma' } as const;
    for (const [i, [nome, regra]] of Object.entries(regras).entries()) {
      const etapa = await um(`insert into complemento (tenant_id, nome, regra, obrigatorio, min, max) values ($1, $2, $3, true, 1, $4) returning id`, [t, nome, regra, regra === 'uma' ? 1 : 4]);
      const op = await um(`insert into opcao (tenant_id, nome, codigo_pdv) values ($1, $2, $3) returning id`, [t, `Opção de ${nome}`, `OP${i}`]);
      await q(`insert into complemento_item (tenant_id, complemento_id, opcao_id, preco, ordem) values ($1, $2, $3, 0, 0)`, [t, etapa, op]);
      await q(`insert into produto_complemento (tenant_id, produto_id, complemento_id, ordem) values ($1, $2, $3, $4)`, [t, combo, etapa, i]);
    }
    await produtos.materializarProduto(t, combo);
    // Grupos próprios do produto: sem etapa de origem.
    await produtos.criarGrupo(t, combo, { nome: 'Ponto da carne', tipo: 'escolha', max: 1 } as any);
    await produtos.criarGrupo(t, combo, { nome: 'Extras', tipo: 'escolha', max: 3 } as any);
    const cat = await produtos.catalogoParaSync(t, null);
    const doCombo = cat.produtos.find((p: any) => p.id === combo)!;
    expect(Object.fromEntries(doCombo.grupos.map((g: any) => [g.nome, g.regra]))).toEqual({
      ...regras,
      'Ponto da carne': 'uma',
      Extras: 'varias_sem_repeticao',
    });
  });

  it('a foto e a venda são da empresa do catálogo: a opção de mesmo código de outra empresa não entra', async () => {
    const t = await um(`insert into empresa (nome) values ('teste catálogo do totem — empresa A') returning id`);
    const outra = await um(`insert into empresa (nome) values ('teste catálogo do totem — empresa B') returning id`);
    empresas.push(t, outra);
    // Só a OUTRA empresa tem o produto com foto no código K1.
    await q(`insert into produto (tenant_id, nome, codigo, imagem_ref) values ($1, 'Coca da outra', 'K1', 'https://foto/da-outra.png')`, [outra]);
    const coca = await um(`insert into opcao (tenant_id, nome, codigo_pdv) values ($1, 'Coca lata', 'K1') returning id`, [t]);
    const etapa = await um(`insert into complemento (tenant_id, nome, min, max) values ($1, 'Bebida', 0, 1) returning id`, [t]);
    await q(`insert into complemento_item (tenant_id, complemento_id, opcao_id, preco, ordem) values ($1, $2, $3, 0, 0)`, [t, etapa, coca]);
    const lanche = await um(`insert into produto (tenant_id, nome, codigo) values ($1, 'Combo', 'CB1') returning id`, [t]);
    await q(`insert into produto_complemento (tenant_id, produto_id, complemento_id, ordem) values ($1, $2, $3, 0)`, [t, lanche, etapa]);
    await produtos.materializarProduto(t, lanche);

    const cat = await produtos.catalogoParaSync(t, null);
    const op = cat.produtos.find((p: any) => p.id === lanche)!.grupos[0].opcoes[0];
    expect(op).toMatchObject({ nome: 'Coca lata', imagem: null, disponivel: true });
  });
});
