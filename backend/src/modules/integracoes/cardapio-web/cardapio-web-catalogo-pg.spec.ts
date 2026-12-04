import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../../db/schema';
import { CardapioWebService } from './cardapio-web.service';
import { adaptarCardapioWeb } from '../../delivery/adapters';
import { VendasService } from '../../vendas/vendas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DE INTEGRAÇÕES, RODADA 1 REFEITA (03/12/2026) — o importador do catálogo do Cardápio Web contra o Postgres
// (TEST_PG_URL), com o serviço de verdade e o catálogo de mentira (o `GET /api/partner/v1/catalog` do contrato):
//  · INT-R1-49: o grupo "Tamanho" de escolha única, mínimo 1 e máximo 1, entrava com mínimo 0, sem máximo e opcional;
//  · INT-R1-50: a opção B falhava uma vez; o grupo e a A ficavam gravados e a reimportação pulava o produto ("já tem grupo");
//    o cadastro que já ficou pela metade se repara na reimportação;
//  · INT-R1-51: duas opções "Molho" sem código (ids 112 e 113, grupos diferentes) — o pedido liga cada uma à SUA opção.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cardapio-web-catalogo-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('Cardápio Web — importar o catálogo (Postgres)', () => {
  let pool: Pool;
  let db: any;
  const T = randomUUID();
  const extras = [randomUUID(), randomUUID(), randomUUID()];
  const SUFIXO = randomUUID().replace(/-/g, '').slice(0, 12);
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditorias: any[] = [];
  let catalogo: any = { categories: [] };

  // O serviço de verdade (montado sem o Nest: o banco, sem pedidos, sem eventos e a trilha que anota) — `any` para a mesma spec
  // rodar contra a versão de antes (V137) e provar a falha pelo comportamento.
  const servico = (banco: any): any => {
    const svc = new (CardapioWebService as any)(banco, {}, undefined, { registrar: async (e: any) => void auditorias.push(e) });
    (svc as any).logger = { log() {}, warn() {}, error() {}, debug() {} };
    (svc as any).req = async () => ({ ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(catalogo)) });
    return svc;
  };
  const doCatalogo = (...items: any[]) => ({ categories: [{ id: 1, name: 'Lanches do teste', status: 'ACTIVE', items }] });
  const grupos = async (codigo: string, tenant = T) =>
    q(
      `select g.id, g.nome, g.min, g.max, g.obrigatorio,
              coalesce(json_agg(json_build_object('id', o.id, 'nome', o.nome, 'codigo', o.codigo_pdv) order by o.ordem, o.nome)
                       filter (where o.id is not null), '[]') as opcoes
         from complemento_grupo g
         join produto p on p.id = g.produto_id
         left join complemento_opcao o on o.grupo_id = g.id and o.deleted_at is null
        where p.tenant_id = $1 and p.codigo = $2 and g.deleted_at is null
        group by g.id order by g.ordem, g.nome`,
      [tenant, codigo],
    );

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
    for (const t of [T, ...extras]) {
      await q(`insert into empresa (id, nome) values ($1, 'teste catálogo do Cardápio Web')`, [t]);
      await q(`insert into integracao (tenant_id, canal, ativo, token, config) values ($1, 'cardapio_web', true, 'tk', '{"env":"sandbox"}'::jsonb)`, [t]);
    }
  });

  afterAll(async () => {
    if (!pool) return;
    await q(`drop trigger if exists teste_cw_falha_${SUFIXO} on complemento_opcao`).catch(() => undefined);
    await q(`drop function if exists teste_cw_falha_${SUFIXO}()`).catch(() => undefined);
    for (const t of [T, ...extras]) {
      for (const tab of ['complemento_opcao', 'complemento_grupo', 'produto', 'categoria_produto', 'integracao', 'sync_exclusao'])
        await q(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [t]).catch(() => undefined);
    }
    await pool.end();
  });

  it('INT-R1-49: o "Tamanho" de escolha única (mínimo 1, máximo 1) é gravado obrigatório, com os limites do contrato', async () => {
    catalogo = doCatalogo({
      id: 4901,
      external_code: null,
      name: 'Suco do teste',
      price: 10,
      option_groups: [
        {
          id: 501,
          name: 'Tamanho',
          status: 'ACTIVE',
          choice_type: 'SINGLE',
          price_calculation_type: 'SUM',
          minimum_quantity: 1,
          maximum_quantity: 1,
          options: [
            { id: 9001, name: 'Pequeno', external_code: null, price: 0 },
            { id: 9002, name: 'Grande', external_code: null, price: 6 },
          ],
        },
      ],
    });
    const r = await servico(db).importarCatalogo(T);
    expect(r).toMatchObject({ produtos: 1, complementos: 2 });
    const [g] = await grupos('cw4901');
    // Antes: min 0, max null, obrigatorio false (o importador lia `min_quantity`/`max_quantity`, que o contrato não tem).
    expect(g).toMatchObject({ nome: 'Tamanho', min: 1, max: 1, obrigatorio: true });
    expect(g.opcoes.map((o: any) => o.codigo)).toEqual(['cw4901g501o9001', 'cw4901g501o9002']);
  });

  it('INT-R1-50: a opção B falha uma vez — nada do item fica pela metade, e a reimportação grava o grupo inteiro', async () => {
    // A falha de verdade, no banco: o gatilho recusa a opção "B que falha" desta empresa (só enquanto existir).
    await q(`create or replace function teste_cw_falha_${SUFIXO}() returns trigger language plpgsql as $f$
               begin
                 if new.tenant_id = '${T}'::uuid and new.nome = 'B que falha' then raise exception 'falha simulada da opção B'; end if;
                 return new;
               end $f$`);
    await q(`create trigger teste_cw_falha_${SUFIXO} before insert on complemento_opcao for each row execute function teste_cw_falha_${SUFIXO}()`);
    catalogo = doCatalogo({
      id: 950,
      external_code: null,
      name: 'Prato do teste',
      price: 30,
      option_groups: [
        {
          id: 77,
          name: 'Acompanhamento',
          choice_type: 'MULTIPLE',
          minimum_quantity: 0,
          maximum_quantity: 2,
          options: [
            { id: 1, name: 'A que grava', external_code: null, price: 2 },
            { id: 2, name: 'B que falha', external_code: null, price: 3 },
          ],
        },
      ],
    });
    try {
      await expect(servico(db).importarCatalogo(T)).rejects.toThrow(/falha simulada/);
    } finally {
      await q(`drop trigger if exists teste_cw_falha_${SUFIXO} on complemento_opcao`);
    }
    // A transação do item desfez tudo dele: nem o produto ficou (antes: o produto, o grupo e a A).
    expect(await q(`select 1 from produto where tenant_id = $1 and codigo = 'cw950'`, [T])).toHaveLength(0);

    const r = await servico(db).importarCatalogo(T);
    // Antes: "0 complementos" — o produto já tinha grupo e era pulado; o grupo seguia só com a A.
    expect(r.complementos).toBe(2);
    const gs = await grupos('cw950');
    expect(gs).toHaveLength(1);
    expect(gs[0].opcoes.map((o: any) => [o.nome, o.codigo])).toEqual([
      ['A que grava', 'cw950g77o1'],
      ['B que falha', 'cw950g77o2'],
    ]);
    // E reimportar de novo não duplica nada.
    expect((await servico(db).importarCatalogo(T)).complementos).toBe(0);
    expect((await grupos('cw950'))[0].opcoes).toHaveLength(2);
  });

  it('INT-R1-49/50/51: o cadastro já gravado pela metade se repara — a opção que falta entra, os limites e o código posicional se acertam, o código do dono fica', async () => {
    // Como a versão antiga deixou: o produto com o grupo "Ponto da carne" (mínimo 0, sem máximo, opcional), só a opção A e o
    // código pela POSIÇÃO; e o grupo "Molho" com o código que o dono pôs (o do Anota Aí, como a mig 513).
    const [{ id: cat }] = await q(`insert into categoria_produto (tenant_id, nome, ordem, ativo, disponibilidade) values ($1, 'Lanches do teste 2', 0, true, '{}'::jsonb) returning id`, [T]);
    const [{ id: prod }] = await q(
      `insert into produto (tenant_id, nome, tipo, unidade_medida, preco_venda, categoria_id, codigo) values ($1, 'Picanha', 'simples', 'un', 50, $2, 'cw900') returning id`,
      [T, cat],
    );
    const [{ id: gPonto }] = await q(
      `insert into complemento_grupo (tenant_id, produto_id, nome, tipo, min, max, obrigatorio, ordem) values ($1, $2, 'Ponto da carne', 'adicionar', 0, null, false, 0) returning id`,
      [T, prod],
    );
    const [{ id: oA }] = await q(
      `insert into complemento_opcao (tenant_id, grupo_id, nome, preco_delta, codigo_pdv, ordem) values ($1, $2, 'A ponto', 0, 'cw900c0o0', 0) returning id`,
      [T, gPonto],
    );
    const [{ id: gMolho }] = await q(
      `insert into complemento_grupo (tenant_id, produto_id, nome, tipo, min, max, obrigatorio, ordem) values ($1, $2, 'Molho', 'adicionar', 0, 1, false, 1) returning id`,
      [T, prod],
    );
    const [{ id: oMolho }] = await q(
      `insert into complemento_opcao (tenant_id, grupo_id, nome, preco_delta, codigo_pdv, ordem) values ($1, $2, 'Barbecue', 2, '45', 0) returning id`,
      [T, gMolho],
    );
    catalogo = doCatalogo({
      id: 900,
      external_code: null,
      name: 'Picanha',
      price: 50,
      option_groups: [
        {
          id: 301,
          name: 'Ponto da carne',
          choice_type: 'SINGLE',
          minimum_quantity: 1,
          maximum_quantity: 1,
          options: [
            { id: 31, name: 'A ponto', external_code: null, price: 0 },
            { id: 32, name: 'Bem passado', external_code: null, price: 0 },
          ],
        },
        { id: 302, name: 'Molho', choice_type: 'SINGLE', minimum_quantity: 0, maximum_quantity: 1, options: [{ id: 41, name: 'Barbecue', external_code: null, price: 2 }] },
      ],
    });
    auditorias.length = 0;
    const r = await servico(db).importarCatalogo(T, { id: null, perfil: 'presidente' });
    expect(r).toMatchObject({ produtos: 0, complementos: 1, gruposAcertados: 1, codigosAcertados: 1 });
    const gs = await grupos('cw900');
    expect(gs).toHaveLength(2); // nenhum grupo duplicado
    expect(gs[0]).toMatchObject({ id: gPonto, min: 1, max: 1, obrigatorio: true });
    expect(gs[0].opcoes).toEqual([
      { id: oA, nome: 'A ponto', codigo: 'cw900g301o31' },
      expect.objectContaining({ nome: 'Bem passado', codigo: 'cw900g301o32' }),
    ]);
    // O código que o dono pôs fica.
    expect(gs[1]).toMatchObject({ id: gMolho, min: 0, max: 1, obrigatorio: false });
    expect(gs[1].opcoes).toEqual([{ id: oMolho, nome: 'Barbecue', codigo: '45' }]);
    // A troca de código vai à trilha (V57: de → para → id).
    expect(auditorias).toEqual([
      expect.objectContaining({
        acao: 'trocou_codigo_pdv',
        atorPerfil: 'presidente',
        detalhe: expect.objectContaining({
          origem: 'importar_cardapio_web',
          trocas: [{ tipo: 'opcao_do_produto', id: oA, nome: 'A ponto', de: 'cw900c0o0', para: 'cw900g301o31' }],
        }),
      }),
    ]);
  });

  it('INT-R1-51: H77 com duas opções "Molho" (ids 112 e 113) sem código — o pedido com `option_id` liga cada uma à SUA opção', async () => {
    catalogo = doCatalogo({
      id: 7700,
      external_code: 'H77',
      name: 'Hambúrguer 77',
      price: 30,
      option_groups: [
        { id: 1001, name: 'Molho da carne', choice_type: 'SINGLE', minimum_quantity: 0, maximum_quantity: 1, options: [{ id: 112, name: 'Molho', external_code: null, price: 2 }] },
        { id: 1002, name: 'Molho da batata', choice_type: 'SINGLE', minimum_quantity: 0, maximum_quantity: 1, options: [{ id: 113, name: 'Molho', external_code: null, price: 3 }] },
      ],
    });
    await servico(db).importarCatalogo(T);
    const [{ id: prod }] = await q(`select id from produto where tenant_id = $1 and codigo = 'H77'`, [T]);
    const gs = await grupos('H77');
    const daCarne = gs.find((g: any) => g.nome === 'Molho da carne').opcoes[0].id;
    const daBatata = gs.find((g: any) => g.nome === 'Molho da batata').opcoes[0].id;

    const pedido = adaptarCardapioWeb({
      id: 1,
      items: [
        {
          item_id: 7700,
          external_code: 'H77',
          name: 'Hambúrguer 77',
          quantity: 1,
          unit_price: 30,
          total_price: 35,
          options: [
            { option_id: 112, external_code: null, name: 'Molho', quantity: 1, unit_price: 2, option_group_id: 1001, option_group_name: 'Molho da carne' },
            { option_id: 113, external_code: null, name: 'Molho', quantity: 1, unit_price: 3, option_group_id: 1002, option_group_name: 'Molho da batata' },
          ],
        },
      ],
    });
    // O mesmo caminho da venda do canal (`venderExterno`): o adicional casa pelo código DENTRO do produto.
    const { snapshots, naoLigados } = await (VendasService.prototype as any).resolverComplementosPorCodigo.call(
      {},
      db,
      T,
      prod,
      pedido.itens[0].complementosItens,
    );
    // Antes: nenhum snapshot — o pedido mandava as duas sem código (e o catálogo tinha gravado H77c0o0 e H77c1o0).
    expect(naoLigados).toEqual([]);
    expect(snapshots.map((s: any) => s.opcaoId)).toEqual([daCarne, daBatata]);
  });

  it('INT-R1-51 (rodada 2): preencher, trocar e tirar o código do adicional no Cardápio Web — o pedido sempre acha a MESMA opção', async () => {
    const catalogoCom = (external_code: string | null) =>
      doCatalogo({
        id: 410,
        external_code: null,
        name: 'Lanche da rodada 2',
        price: 20,
        option_groups: [{ id: 42, name: 'Adicionais', choice_type: 'MULTIPLE', minimum_quantity: 0, maximum_quantity: 3, options: [{ id: 8, name: 'Bacon', external_code, price: 4 }] }],
      });
    const pedidoCom = (external_code: string | null) =>
      adaptarCardapioWeb({
        items: [
          {
            item_id: 410,
            external_code: null,
            name: 'Lanche da rodada 2',
            quantity: 1,
            total_price: 24,
            options: [{ option_id: 8, option_group_id: 42, option_group_name: 'Adicionais', external_code, name: 'Bacon', quantity: 1, unit_price: 4 }],
          },
        ],
      }).itens[0].complementosItens!;
    const achar = async (compl: any[]) => {
      const [{ id: prod }] = await q(`select id from produto where tenant_id = $1 and codigo = 'cw410'`, [T]);
      const r = await (VendasService.prototype as any).resolverComplementosPorCodigo.call({}, db, T, prod, compl);
      return { opcoes: r.snapshots.map((s: any) => s.opcaoId), naoLigados: r.naoLigados };
    };
    const opcao = async () => (await q(`select o.id, o.codigo_pdv, o.origem_externa from complemento_opcao o join complemento_grupo g on g.id = o.grupo_id join produto p on p.id = g.produto_id where p.tenant_id = $1 and p.codigo = 'cw410' and o.deleted_at is null`, [T]))[0];

    catalogo = catalogoCom(null);
    await servico(db).importarCatalogo(T);
    const antes = await opcao();
    expect(antes).toMatchObject({ codigo_pdv: 'cw410g42o8', origem_externa: 'cardapio_web:42:8' });
    // Um pedido recebido ANTES desta versão (sem a identidade; o código é a chave estável) — ainda não aceito.
    const recebidoAntes = [{ nome: 'Bacon', codigo: 'cw410g42o8', quantidade: 1 }];

    // PREENCHER: a loja põe "BAC" no Cardápio Web e reimporta — a mesma opção ganha o código da loja.
    catalogo = catalogoCom('BAC');
    await servico(db).importarCatalogo(T);
    expect(await opcao()).toEqual({ id: antes.id, codigo_pdv: 'BAC', origem_externa: 'cardapio_web:42:8' });
    expect(await achar(pedidoCom('BAC'))).toEqual({ opcoes: [antes.id], naoLigados: [] });
    // O pedido recebido antes (com a chave) não perde o vínculo.
    expect(await achar(recebidoAntes)).toEqual({ opcoes: [antes.id], naoLigados: [] });

    // TROCAR: "BAC2" lá. Antes da reimportação o pedido já chega com o código novo — e acha pela identidade.
    expect(await achar(pedidoCom('BAC2'))).toEqual({ opcoes: [antes.id], naoLigados: [] });
    catalogo = catalogoCom('BAC2');
    await servico(db).importarCatalogo(T);
    // O código do Regem é do dono (V57): fica "BAC"; a opção é a mesma e o pedido acha.
    expect(await opcao()).toEqual({ id: antes.id, codigo_pdv: 'BAC', origem_externa: 'cardapio_web:42:8' });
    expect(await achar(pedidoCom('BAC2'))).toEqual({ opcoes: [antes.id], naoLigados: [] });

    // TIRAR: sem código lá — o pedido vem com a chave estável e a identidade, e acha.
    catalogo = catalogoCom(null);
    await servico(db).importarCatalogo(T);
    expect(await opcao()).toEqual({ id: antes.id, codigo_pdv: 'BAC', origem_externa: 'cardapio_web:42:8' });
    expect(await achar(pedidoCom(null))).toEqual({ opcoes: [antes.id], naoLigados: [] });
    // Nenhuma opção duplicada no caminho.
    expect(await q(`select count(*)::int as n from complemento_opcao o join complemento_grupo g on g.id = o.grupo_id join produto p on p.id = g.produto_id where p.tenant_id = $1 and p.codigo = 'cw410'`, [T])).toEqual([{ n: 1 }]);
  });

  it('V136: tudo do item pelo `tx` — três importações juntas com o pool de 2 conexões terminam (sem esperar conexão dentro da transação)', async () => {
    const pequeno = new Pool({ connectionString: URL_PG, max: 2 });
    try {
      const dbPequeno = drizzle(pequeno, { schema });
      catalogo = doCatalogo(
        ...[1, 2, 3].map((n) => ({
          id: 8800 + n,
          external_code: null,
          name: `Item ${n}`,
          price: 10,
          option_groups: [{ id: 70 + n, name: 'Extra', minimum_quantity: 0, maximum_quantity: 2, options: [{ id: n, name: 'Queijo' }, { id: 10 + n, name: 'Ovo' }] }],
        })),
      );
      const corrida = Promise.all(extras.map((t) => servico(dbPequeno).importarCatalogo(t)));
      const prazo = new Promise((_, nao) => setTimeout(() => nao(new Error('travou: o pool acabou dentro da transação')), 30_000));
      const r: any = await Promise.race([corrida, prazo]);
      expect(r.map((x: any) => [x.produtos, x.complementos])).toEqual([
        [3, 6],
        [3, 6],
        [3, 6],
      ]);
    } finally {
      await pequeno.end();
    }
  });
});
