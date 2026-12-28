import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { StreamableFile } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { ASTERISCO } from '../../common/avisos-do-prato';
import { hojeISO } from '../../common/data';
import { CardapioPapelController } from './cardapio-papel.controller';
import { CardapioPapelService } from './cardapio-papel.service';
import { paginasDoPdf } from './paginas-do-pdf.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O cardápio de papel (mig 616, só nuvem) contra Postgres de verdade: a migration (duas vezes), o que a folha escreve a partir
// do cadastro, a folha guardada com os preços, a faixa do que mudou (PA-7), "Não uso mais o papel", a separação entre empresas,
// o nome da loja em uso e nunca o de outra (V59), e o número de consultas igual com poucos ou muitos produtos (V166). A tabela
// é @cloud-only: a spec aplica a 616 com a trava da empresa (ERR-329, ERR-377).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cardapio-papel-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);
const MIG = join(__dirname, '../../../../database/migrations/616_cardapio_de_papel.sql');
const MESA = { tipo: 'mesa', letra: 'normal', descricao: true, adicionais: true, alergenos: false, taxaServico: false, pausados: false, categorias: null };

descrever('cardápio de papel (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: CardapioPapelService;
  const auditoria: any[] = [];
  let consultas = 0;
  const T = randomUUID();
  const T2 = randomUUID();
  let lojaA = '';
  let lojaB = '';
  let lanches = '';
  let bebidas = '';
  let doces = '';
  let xBurger = '';
  let suco = '';
  let grupoDoBurger = '';
  const pessoa = (tenantId = T) => ({ tenantId, colaboradorId: null, categoria: 'gerente', nome: 'Pessoa de teste' }) as any;
  const q = async (texto: string, params: unknown[] = []) => (await pool.query(texto, params)).rows as any[];
  const um = async (texto: string, params: unknown[] = []) => (await q(texto, params))[0].id as string;
  const produto = (nome: string, preco: number, categoria: string | null, mais: Record<string, unknown> = {}, t = T) => {
    const c = { tenant_id: t, nome, preco_venda: preco, categoria_id: categoria, ...mais };
    const colunas = Object.keys(c);
    return um(`insert into produto (${colunas.join(', ')}) values (${colunas.map((_, i) => `$${i + 1}`).join(', ')}) returning id`, Object.values(c));
  };
  const folhas = (t = T) => q(`select tipo, chave, opcoes, precos, gerado_por_nome, dispensado_em from cardapio_papel where tenant_id = $1 order by criado_em`, [t]);
  const aplicar = () =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        const r: any = await c.query(comTravaDaEmpresa(readFileSync(MIG, 'utf8')));
        await c.query('commit');
        return r;
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM (V44)
    pool = new Pool({ connectionString: URL_PG });
    const cru = drizzle(pool, { schema });
    db = new Proxy(cru, {
      get(alvo: any, nome) {
        if (nome !== 'execute') return alvo[nome];
        return (...a: any[]) => {
          consultas++;
          return alvo.execute(...a);
        };
      },
    });
    // Duas vezes: a migration é idempotente. A conferência dela vem toda verdadeira.
    await aplicar();
    const r = await aplicar();
    const conferencia = (Array.isArray(r) ? r : [r]).filter((x: any) => x.command === 'SELECT' && x.fields?.some((f: any) => f.name === 'ok')).pop();
    expect(conferencia.rows).toHaveLength(3);
    expect(conferencia.rows.every((l: any) => l.ok === true)).toBe(true);

    svc = new CardapioPapelService(db, { registrar: async (e: any) => void auditoria.push(e) } as any);
    await q(`insert into empresa (id, nome) values ($1, 'Rede de teste do papel'), ($2, 'Outra empresa do papel')`, [T, T2]);
    lojaA = await um(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [T]);
    lojaB = await um(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [T]);
    const categoria = (nome: string, ordem: number, ativo = true, janelas: unknown[] = [], t = T) =>
      um(`insert into categoria_produto (tenant_id, nome, ordem, ativo, disponibilidade) values ($1, $2, $3, $4, $5::jsonb) returning id`, [t, nome, ordem, ativo, JSON.stringify(janelas)]);
    lanches = await categoria('Lanches', 1, true, [{ dias: [1, 2, 3, 4, 5], inicio: '11:00', fim: '15:00' }]);
    bebidas = await categoria('Bebidas', 2);
    doces = await categoria('Doces', 3);
    const desligada = await categoria('Verão passado', 4, false);
    xBurger = await produto('X-Burger', 20, lanches, { descricao: 'Pão, carne e queijo', preco_cardapio: 25, preco_promocional: 15 });
    await produto('X-Salada', 22, lanches);
    suco = await produto('Suco', 0, bebidas);
    await produto('Guaraná', 4, bebidas);
    const pudim = await produto('Pudim', 9, desligada);
    await produto('Bala solta', 1, null);
    // Fora do papel: inativo, apagado, só do cardápio digital, sem preço; pausado à mão (com aviso).
    await produto('Antigo', 10, lanches, { ativo: false });
    await produto('Apagado', 10, lanches, { deleted_at: new Date() });
    await produto('Só do delivery', 10, lanches, { disponivel_balcao: false, disponivel_cardapio: true });
    await produto('Sem preço', 0, lanches);
    await produto('Milk-shake', 18, doces, { disponivel_balcao: false, disponivel_cardapio: false });
    await q(`insert into produto_categoria_extra (id, tenant_id, produto_id, categoria_id) values ($1, $2, $3, $4)`, [randomUUID(), T, pudim, doces]);
    for (const [nome, preco, ativo] of [['300 ml', 8, true], ['500 ml', 11, true], ['1 litro', 20, false]] as const) {
      await q(`insert into produto_variacao (tenant_id, produto_id, nome, preco_venda, ativo) values ($1, $2, $3, $4, $5)`, [T, suco, nome, preco, ativo]);
    }
    grupoDoBurger = await um(`insert into complemento_grupo (tenant_id, produto_id, nome, tipo) values ($1, $2, 'Adicionais', 'adicionar') returning id`, [T, xBurger]);
    const tirar = await um(`insert into complemento_grupo (tenant_id, produto_id, nome, tipo) values ($1, $2, 'Tirar', 'remover') returning id`, [T, xBurger]);
    const cheddar = await um(`insert into opcao (tenant_id, nome, codigo_pdv, esgotado) values ($1, 'Cheddar', '502', true) returning id`, [T]);
    for (const [grupo, nome, preco, codigo, origem] of [
      [grupoDoBurger, 'Bacon', 5, '501', null],
      [grupoDoBurger, 'Cheddar', 4, '502', cheddar],
      [grupoDoBurger, 'Bem passado', 0, null, null],
      [tirar, 'Cebola', 0, '900', null],
    ]) {
      await q(`insert into complemento_opcao (tenant_id, grupo_id, nome, preco_delta, codigo_pdv, origem_opcao_id) values ($1, $2, $3, $4, $5, $6)`, [T, grupo, nome, preco, codigo, origem]);
    }
    // A outra empresa, com um produto de nome igual.
    await produto('X-Burger', 99, await categoria('Lanches', 1, true, [], T2), {}, T2);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of [T, T2]) {
      for (const tab of ['cardapio_papel', 'cardapio_config', 'complemento_opcao', 'complemento_grupo', 'opcao', 'produto_variacao', 'produto_categoria_extra', 'produto', 'categoria_produto', 'unidade']) {
        await q(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => {});
      }
      await q(`delete from empresa where id = $1`, [t]).catch(() => {});
    }
    await pool.end();
  });
  beforeEach(async () => {
    auditoria.length = 0;
    await q(`delete from cardapio_papel where tenant_id in ($1, $2)`, [T, T2]);
  });

  it('a gaveta: as categorias com produto, na ordem do cadastro, e o que fica de fora com o nome', async () => {
    expect(await svc.opcoes(pessoa())).toEqual({
      categorias: [
        { id: lanches, nome: 'Lanches' },
        { id: bebidas, nome: 'Bebidas' },
        { id: doces, nome: 'Doces' },
        { id: 'outros', nome: 'Outros' },
      ],
      pausados: ['Milk-shake'],
      adicionaisPausados: ['Cheddar'],
      semPreco: ['Sem preço'],
      temAlergenos: false,
      ultima: null,
    });
  });

  it('a folha sai com o preço do BALCÃO, sem a promoção, e guarda cada preço que escreveu', async () => {
    const a = await svc.gerar(pessoa(), lojaA, { ...MESA, tipo: 'braile' });
    expect(a.nome).toBe(`cardapio-para-braile-${hojeISO()}.txt`);
    expect(a.bytes.toString('utf8').slice(1).split('\r\n')).toEqual([
      'REDE DE TESTE DO PAPEL',
      `Cardápio com os preços de ${hojeISO().split('-').reverse().join('/')}`,
      '',
      'LANCHES',
      'Horário: segunda a sexta, das 11:00 às 15:00.',
      'X-Burger. R$ 20,00. Pão, carne e queijo. Adicionais: Bacon, mais R$ 5,00.',
      'X-Salada. R$ 22,00.',
      '',
      'BEBIDAS',
      'Guaraná. R$ 4,00.',
      'Suco. 300 ml: R$ 8,00. 500 ml: R$ 11,00.',
      '',
      'DOCES',
      'Pudim. R$ 9,00.',
      '',
      'OUTROS',
      'Bala solta. R$ 1,00.',
      '',
    ]);

    const mesa = await svc.gerar(pessoa(), lojaA, MESA);
    expect([mesa.nome, mesa.tipo, mesa.bytes.subarray(0, 5).toString()]).toEqual([`cardapio-de-papel-${hojeISO()}.pdf`, 'application/pdf', '%PDF-']);
    const guardadas = await folhas();
    expect(guardadas.map((f) => [f.tipo, f.chave, f.gerado_por_nome])).toEqual([
      ['braile', 'braile|todas', 'Pessoa de teste'],
      ['mesa', 'mesa|todas', 'Pessoa de teste'],
    ]);
    expect(guardadas[1].precos.map((p: any) => [p.n, p.p])).toEqual([
      ['X-Burger', [2000]],
      ['Bacon', [500]],
      ['X-Salada', [2200]],
      ['Guaraná', [400]],
      ['Suco · 300 ml', [800]],
      ['Suco · 500 ml', [1100]],
      ['Pudim', [900]],
      ['Bala solta', [100]],
    ]);
    expect(auditoria.map((x) => [x.acao, x.entidadeTipo, x.detalhe.folha])).toEqual([
      ['cardapio_papel.baixar', 'cardapio_papel', 'braile'],
      ['cardapio_papel.baixar', 'cardapio_papel', 'mesa'],
    ]);
  });

  it('PA-7: preço que muda acende a faixa, com o de antes e o de agora; a folha nova apaga', async () => {
    expect(await svc.situacao(pessoa())).toEqual({ folhas: [] });
    await svc.gerar(pessoa(), lojaA, MESA);
    expect(await svc.situacao(pessoa())).toEqual({ folhas: [] });
    await q(`update produto set preco_venda = 21.5 where id = $1`, [xBurger]);
    await q(`update complemento_opcao set preco_delta = 6 where grupo_id = $1 and nome = 'Bacon'`, [grupoDoBurger]);
    const novo = await produto('Batata', 15, lanches);
    try {
      const { folhas: velhas } = await svc.situacao(pessoa());
      expect(velhas).toHaveLength(1);
      expect(velhas[0]).toMatchObject({
        opcoes: MESA,
        categorias: null,
        precos: [
          { nome: 'X-Burger', de: [2000], para: [2150] },
          { nome: 'Bacon (adicional)', de: [500], para: [600] },
        ],
        quantosPrecos: 2,
        sairam: [],
        quantosSairam: 0,
        entraram: ['Batata'],
        quantosEntraram: 1,
      });
      expect(velhas[0].saiuEm).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
      expect((await svc.opcoes(pessoa())).ultima).toMatchObject({ mudou: true });
      await svc.gerar(pessoa(), lojaA, MESA);
      expect(await svc.situacao(pessoa())).toEqual({ folhas: [] });
      expect((await svc.opcoes(pessoa())).ultima).toMatchObject({ quem: 'Pessoa de teste', opcoes: MESA, mudou: false });
    } finally {
      await q(`update produto set preco_venda = 20 where id = $1`, [xBurger]);
      await q(`update complemento_opcao set preco_delta = 5 where grupo_id = $1 and nome = 'Bacon'`, [grupoDoBurger]);
      await q(`delete from produto where id = $1`, [novo]);
    }
  });

  it('produto novo sozinho e pausa do dia não acendem a faixa; o apagado acende', async () => {
    await svc.gerar(pessoa(), lojaA, MESA);
    const novo = await produto('Batata', 15, lanches);
    await q(`update produto set disponivel_balcao = false, disponivel_cardapio = false where id = $1`, [xBurger]);
    try {
      expect(await svc.situacao(pessoa())).toEqual({ folhas: [] });
      await q(`update produto set disponivel_balcao = true, disponivel_cardapio = true, ativo = false where id = $1`, [xBurger]);
      expect((await svc.situacao(pessoa())).folhas[0]).toMatchObject({ quantosPrecos: 0, sairam: ['X-Burger', 'Bacon (adicional)'], entraram: ['Batata'] });
    } finally {
      await q(`update produto set disponivel_balcao = true, disponivel_cardapio = true, ativo = true where id = $1`, [xBurger]);
      await q(`delete from produto where id = $1`, [novo]);
    }
  });

  it('a mesma folha baixada de novo no mesmo dia não vira outra linha; a letra, o preço e o dia fazem', async () => {
    await svc.gerar(pessoa(), lojaA, MESA);
    await svc.gerar(pessoa(), lojaA, MESA);
    expect(await folhas()).toHaveLength(1);
    await svc.gerar(pessoa(), lojaA, { ...MESA, letra: 'grande' });
    expect(await folhas()).toHaveLength(2);
    await q(`update cardapio_papel set criado_em = criado_em - interval '2 days' where tenant_id = $1`, [T]);
    await svc.gerar(pessoa(), lojaA, { ...MESA, letra: 'grande' });
    expect(await folhas()).toHaveLength(3);
  });

  it('duas folhas no mesmo segundo: a última é a que saiu depois, nunca a do desempate pelo id (LIC-461)', async () => {
    const gerarEm = async (opcoes: Record<string, unknown>, comecoDoId: string, fracao: string) => {
      const jaTinha = new Set((await q(`select id from cardapio_papel where tenant_id = $1`, [T])).map((x) => x.id));
      await svc.gerar(pessoa(), lojaA, opcoes);
      const nova = (await q(`select id from cardapio_papel where tenant_id = $1`, [T])).find((x) => !jaTinha.has(x.id));
      const id = comecoDoId + randomUUID().slice(8);
      await q(`update cardapio_papel set id = $2, criado_em = $3::timestamptz where id = $1`, [nova.id, id, `2026-01-10 12:00:00.${fracao}-03`]);
    };
    // A mais velha fica com o id maior: no desempate por ele, a última seria ela.
    await gerarEm(MESA, 'ffffffff', '100000');
    await gerarEm({ ...MESA, letra: 'grande' }, '00000000', '900000');
    expect((await svc.opcoes(pessoa())).ultima).toMatchObject({ saiuEm: '2026-01-10T15:00:00Z', opcoes: { tipo: 'mesa', letra: 'grande' } });
    // Entre folhas de tipos diferentes também: a da porta saiu antes da mesa, no mesmo segundo.
    await gerarEm({ ...MESA, tipo: 'porta' }, 'ffffffff', '500000');
    expect((await svc.opcoes(pessoa())).ultima).toMatchObject({ opcoes: { tipo: 'mesa', letra: 'grande' } });
  });

  it('cada conjunto de categorias é uma folha: a das bebidas não cobra o preço dos lanches', async () => {
    await svc.gerar(pessoa(), lojaA, MESA);
    await svc.gerar(pessoa(), lojaA, { ...MESA, categorias: [bebidas] });
    await q(`update produto set preco_venda = 23 where id = $1`, [xBurger]);
    try {
      const { folhas: velhas } = await svc.situacao(pessoa());
      expect(velhas.map((f) => f.categorias)).toEqual([null]);
      await q(`update produto_variacao set preco_venda = 9 where produto_id = $1 and nome = '300 ml'`, [suco]);
      expect((await svc.situacao(pessoa())).folhas.map((f) => [f.categorias, f.quantosPrecos]).sort()).toEqual([[['Bebidas'], 1], [null, 2]].sort());
      // A seção dos produtos sem categoria também tem nome na faixa.
      await svc.gerar(pessoa(), lojaA, { ...MESA, categorias: [bebidas, 'outros'] });
      await q(`update produto_variacao set preco_venda = 10 where produto_id = $1 and nome = '300 ml'`, [suco]);
      expect((await svc.situacao(pessoa())).folhas.map((f) => f.categorias)).toContainEqual(['Bebidas', 'Outros']);
    } finally {
      await q(`update produto set preco_venda = 20 where id = $1`, [xBurger]);
      await q(`update produto_variacao set preco_venda = 8 where produto_id = $1 and nome = '300 ml'`, [suco]);
    }
  });

  it('"Não uso mais o papel" para de avisar, só na empresa de quem pediu; a próxima folha volta a contar', async () => {
    await svc.gerar(pessoa(), lojaA, MESA);
    await q(`update produto set preco_venda = 23 where id = $1`, [xBurger]);
    try {
      const [velha] = (await svc.situacao(pessoa())).folhas;
      expect(await svc.dispensar(pessoa(T2), { ids: [velha.id] })).toEqual({ dispensadas: 0 });
      expect((await svc.situacao(pessoa())).folhas).toHaveLength(1);
      auditoria.length = 0;
      expect(await svc.dispensar(pessoa(), { ids: [velha.id] })).toEqual({ dispensadas: 1 });
      expect(await svc.dispensar(pessoa(), { ids: [velha.id] })).toEqual({ dispensadas: 0 });
      expect(auditoria.map((x) => x.acao)).toEqual(['cardapio_papel.dispensar']);
      expect(await svc.situacao(pessoa())).toEqual({ folhas: [] });
      await svc.gerar(pessoa(), lojaA, MESA);
      await q(`update produto set preco_venda = 24 where id = $1`, [xBurger]);
      expect((await svc.situacao(pessoa())).folhas).toHaveLength(1);
    } finally {
      await q(`update produto set preco_venda = 20 where id = $1`, [xBurger]);
    }
    for (const corpo of [null, {}, { ids: [] }, { ids: ['x'] }, { ids: 'x' }]) await expect(svc.dispensar(pessoa(), corpo)).rejects.toThrow('Diga qual folha');
  });

  it('o cardápio que está na mesa, para quem precisa saber se ele está em dia: sem folha, em dia, com preço antigo e fora de uso', async () => {
    expect(await svc.folhaEmUso(T)).toBeNull();
    // A lista da porta não é o cardápio que o cliente lê na mesa.
    await svc.gerar(pessoa(), lojaA, { ...MESA, tipo: 'porta' });
    expect(await svc.folhaEmUso(T)).toBeNull();
    const naData = (quando: string) => q(`update cardapio_papel set criado_em = $2::timestamptz where tenant_id = $1 and criado_em > now() - interval '1 hour'`, [T, quando]);
    await svc.gerar(pessoa(), lojaA, { ...MESA, categorias: [bebidas] });
    await naData('2026-01-10 12:00:00-03');
    await svc.gerar(pessoa(), lojaA, { ...MESA, taxaServico: true });
    await naData('2026-02-20 12:00:00-03');
    expect(await svc.folhaEmUso(T)).toEqual({ saiuEm: '2026-02-20T15:00:00Z', mudou: false, taxaServico: true });
    expect(await svc.folhaEmUso(T2)).toBeNull();
    await q(`update produto_variacao set preco_venda = 9 where produto_id = $1 and nome = '300 ml'`, [suco]);
    try {
      // As duas folhas da mesa trazem a bebida: a data é a da mais nova que está errada.
      expect(await svc.folhaEmUso(T)).toMatchObject({ saiuEm: '2026-02-20T15:00:00Z', mudou: true });
      const { folhas: velhas } = await svc.situacao(pessoa());
      await svc.dispensar(pessoa(), { ids: velhas.filter((f) => f.categorias === null && f.opcoes.tipo === 'mesa').map((f) => f.id) });
      expect(await svc.folhaEmUso(T)).toEqual({ saiuEm: '2026-01-10T15:00:00Z', mudou: true, taxaServico: false });
    } finally {
      await q(`update produto_variacao set preco_venda = 8 where produto_id = $1 and nome = '300 ml'`, [suco]);
    }
  });

  it('a outra empresa só vê e só imprime o dela', async () => {
    await svc.gerar(pessoa(), lojaA, MESA);
    const a = await svc.gerar(pessoa(T2), null, { ...MESA, tipo: 'braile' });
    expect(a.bytes.toString('utf8')).toContain('X-Burger. R$ 99,00.');
    expect(a.bytes.toString('utf8')).not.toContain('X-Salada');
    expect((await svc.opcoes(pessoa(T2))).ultima).toMatchObject({ opcoes: { tipo: 'braile' } });
    expect(await folhas(T2)).toHaveLength(1);
  });

  it('o nome é o da loja em uso, senão o da empresa: nunca o de outra loja (V59)', async () => {
    const primeira = async (loja: string | null) => (await svc.gerar(pessoa(), loja, { ...MESA, tipo: 'braile' })).bytes.toString('utf8').slice(1).split('\r\n')[0];
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, nome_publico, alergenos_cautela) values ($1, $2, $3, 'Lanchonete da Praça', 'Avise a equipe.')`, [T, lojaA, randomUUID()]);
    expect(await primeira(lojaA)).toBe('LANCHONETE DA PRAÇA');
    expect(await primeira(lojaB)).toBe('REDE DE TESTE DO PAPEL');
    // "Todas as lojas" com uma configuração só: é ela.
    expect(await primeira(null)).toBe('LANCHONETE DA PRAÇA');
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, nome_publico) values ($1, $2, $3, 'Quiosque do Centro')`, [T, lojaB, randomUUID()]);
    expect(await primeira(lojaB)).toBe('QUIOSQUE DO CENTRO');
    expect(await primeira(null)).toBe('REDE DE TESTE DO PAPEL');
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, nome_publico) values ($1, null, $2, 'A rede inteira')`, [T, randomUUID()]);
    expect(await primeira(null)).toBe('A REDE INTEIRA');
    expect(await primeira(lojaA)).toBe('LANCHONETE DA PRAÇA');
    await q(`delete from cardapio_config where tenant_id = $1`, [T]);
  });

  it('o prato cru ou mal passado: o asterisco e a frase saem com ou sem os alérgenos, e nunca na lista da porta', async () => {
    await q(`update produto set cru = true where id = $1`, [xBurger]);
    try {
      const braile = async (alergenos: boolean) => (await svc.gerar(pessoa(), lojaA, { ...MESA, tipo: 'braile', alergenos })).bytes.toString('utf8');
      const sem = await braile(false);
      expect(sem).toContain('X-Burger *. R$ 20,00.');
      expect(sem).toContain(`\r\n* ${ASTERISCO}\r\n`);
      expect(sem).not.toMatch(/alérgenos/i);
      expect(await braile(true)).toContain('X-Burger *. R$ 20,00. Pão, carne e queijo. Adicionais: Bacon, mais R$ 5,00. Alérgenos: não informado.');
      const pdf = async (tipo: string) => paginasDoPdf((await svc.gerar(pessoa(), lojaA, { ...MESA, tipo })).bytes).join('\n').replace(/\n/g, ' ');
      expect(await pdf('mesa')).toContain(`* ${ASTERISCO}`);
      const porta = await pdf('porta');
      expect(porta).toContain('X-Burger');
      expect(porta).not.toContain('*');
      // O nome guardado com o preço é o puro: a marca não faz o papel parecer desatualizado.
      const gravadas = await folhas();
      for (const f of gravadas) expect(f.precos.map((p: any) => p.n)).toContain('X-Burger');
    } finally {
      await q(`update produto set cru = null where id = $1`, [xBurger]);
    }
  });

  it('com os alérgenos: o informado diz o que contém, os outros "não informado", e o pé manda perguntar', async () => {
    const ajuste = { conferido: true, contem: ['Trigo', 'Leite'], podeConter: ['Soja'], gluten: 'sim', lactose: 'sim' };
    await q(`update produto set alergenos_ajuste = $2::jsonb where id = $1`, [xBurger, JSON.stringify(ajuste)]);
    try {
      expect((await svc.opcoes(pessoa())).temAlergenos).toBe(true);
      const texto = (await svc.gerar(pessoa(), lojaA, { ...MESA, tipo: 'braile', alergenos: true })).bytes.toString('utf8');
      expect(texto).toContain('CONTÉM: TRIGO, LEITE. PODE CONTER: SOJA. Contém glúten. Contém lactose.');
      expect(texto).toContain('X-Salada. R$ 22,00. Alérgenos: não informado.');
      expect(texto).toContain('Onde está "não informado" ou "a conferir", pergunte à equipe. Os adicionais podem mudar os alérgenos. Nossa cozinha prepara');
      expect(texto).not.toMatch(/não contém/i);
    } finally {
      await q(`update produto set alergenos_ajuste = null where id = $1`, [xBurger]);
    }
    // Quem não marcou nada recebe a folha de sempre: nenhuma palavra sobre alérgenos, nem "não informado".
    expect((await svc.gerar(pessoa(), lojaA, { ...MESA, tipo: 'braile', alergenos: true })).bytes.toString('utf8')).not.toMatch(/alérgenos|não informado|\*/i);
  });

  it('sem produto para imprimir, diz por quê e não guarda folha', async () => {
    await expect(svc.gerar(pessoa(), lojaA, { ...MESA, categorias: [randomUUID()] })).rejects.toThrow('As categorias marcadas não têm produto com preço à venda no balcão.');
    const vazia = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'Vazia')`, [vazia]);
    await expect(svc.gerar(pessoa(vazia), null, MESA)).rejects.toThrow('Nada para imprimir');
    await q(`delete from empresa where id = $1`, [vazia]);
    await expect(svc.gerar(pessoa(), lojaA, { ...MESA, tipo: 'cartaz' })).rejects.toThrow('Escolha a folha');
    expect(await folhas()).toEqual([]);
  });

  it('V166: o número de consultas é o mesmo com 11 ou com 71 produtos', async () => {
    const contar = async (f: () => Promise<unknown>) => {
      consultas = 0;
      await f();
      return consultas;
    };
    const medir = async () => [await contar(() => svc.opcoes(pessoa())), await contar(() => svc.gerar(pessoa(), lojaA, MESA)), await contar(() => svc.situacao(pessoa()))];
    const antes = await medir();
    await q(`insert into produto (tenant_id, nome, preco_venda, categoria_id) select $1, 'Produto ' || n, n, $2 from generate_series(1, 60) n`, [T, lanches]);
    await q(`delete from cardapio_papel where tenant_id = $1`, [T]);
    expect(await medir()).toEqual(antes);
    await q(`delete from produto where tenant_id = $1 and nome like 'Produto %'`, [T]);
  });

  it('a porta devolve o arquivo para baixar, com o nome e o tamanho', async () => {
    const r = await new CardapioPapelController(svc).folha(pessoa(), lojaA, { ...MESA, tipo: 'porta' });
    expect(r).toBeInstanceOf(StreamableFile);
    const h = r.getHeaders();
    expect(h.type).toBe('application/pdf');
    expect(h.disposition).toContain(`attachment; filename="lista-de-precos-${hojeISO()}.pdf"`);
    expect(h.length).toBeGreaterThan(500);
    // A lista da porta não escreveu o adicional, então não cobra o preço dele depois.
    expect((await folhas())[0].precos.map((p: any) => p.n)).not.toContain('Bacon');
  });
});
