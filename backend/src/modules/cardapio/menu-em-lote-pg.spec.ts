import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { CashbackService } from '../cashback/cashback.service';
import { FidelidadeService } from '../fidelidade/fidelidade.service';
import { FiscalService } from '../fiscal/fiscal.service';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { VendasService } from '../vendas/vendas.service';
import { CardapioService } from './cardapio.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A MONTAGEM DO CARDÁPIO PÚBLICO — DES-R1-09 (auditoria de DESEMPENHO, rodada 1, 05/12/2026), contra o Postgres (TEST_PG_URL).
//
// A montagem filtrava as listas INTEIRAS da empresa para cada produto: as etapas (duas vezes — o esgotado e a lista), as opções
// de cada etapa e as variações. 200 produtos com 400 etapas, 2.000 opções e 400 variações davam ~1,4 milhão de comparações por
// abertura. Agora agrupa por produto e por etapa UMA vez.
// · contagem: quantas vezes o `produtoId`/`grupoId` das linhas lidas é consultado (cada linha que um `select` devolve vira um
//   `Proxy` que conta) — o antigo dá produtos × listas e reprova;
// · equivalência: a ordem das etapas e das opções, a variação inativa/apagada, a opção fora de venda, a etapa obrigatória (ou com
//   mínimo) sem opção à venda (esgotado), a sem nenhuma opção, a opcional, a regra e a imagem da origem — nos dois códigos.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('menu-em-lote-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

descrever('a montagem do cardápio agrupa etapas, opções e variações uma vez (DES-R1-09, Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const base = drizzle(pool, { schema }) as any;
  // As leituras de chave: com a contagem ligada, cada linha que um `select` devolve passa por um `Proxy` que conta os acessos
  // a `produtoId` e `grupoId` (o filtro "deste produto"/"desta etapa" que o antigo repetia por produto).
  let contandoLeituras = false;
  let leituras = 0;
  const CHAVES = new Set<PropertyKey>(['produtoId', 'grupoId']);
  const contarLinha = (linha: any) =>
    linha && typeof linha === 'object'
      ? new Proxy(linha, { get: (o, k, r) => { if (contandoLeituras && CHAVES.has(k)) leituras += 1; return Reflect.get(o, k, r); } })
      : linha;
  const envolver = (alvo: any): any =>
    new Proxy(alvo, {
      get(o, k) {
        const v = Reflect.get(o, k, o);
        if (k === 'then' && typeof v === 'function')
          return (ok: any, falha: any) => v.call(o, (r: any) => ok(Array.isArray(r) ? r.map(contarLinha) : r), falha);
        if (typeof v !== 'function') return v;
        return (...a: any[]) => {
          const r = v.apply(o, a);
          return r && typeof r === 'object' && typeof r.then === 'function' ? envolver(r) : r;
        };
      },
    });
  const db = new Proxy(base, {
    get(o, k) {
      const v = Reflect.get(o, k, o);
      if (k === 'select' && typeof v === 'function') return (...a: any[]) => (contandoLeituras ? envolver(v.apply(o, a)) : v.apply(o, a));
      return typeof v === 'function' ? v.bind(o) : v;
    },
  });

  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const fiscal = new FiscalService(db, auditoria);
  const producao = new ProducaoPedidoService(db, auditoria, eventos);
  const vendas = new VendasService(db, auditoria, eventos, producao, fiscal, {} as any);
  const cardapio = new CardapioService(db, vendas, {} as any, {} as any, new FidelidadeService(db), new CashbackService(db), eventos, {} as any, auditoria);
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const um = async (s: string, p: any[] = []) => (await q(s, p))[0];
  const empresas: string[] = [];
  const edgeOriginal = process.env.EDGE_MODE;

  beforeAll(() => {
    delete process.env.EDGE_MODE; // como a NUVEM (o jest do CI roda sem EDGE_MODE — V44)
  });
  afterAll(async () => {
    if (edgeOriginal !== undefined) process.env.EDGE_MODE = edgeOriginal;
    if (empresas.length) {
      for (const t of ['cardapio_config', 'complemento_opcao', 'complemento_grupo', 'complemento', 'opcao', 'produto_variacao', 'produto',
        'categoria_produto', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  async function contarLeituras<T>(fn: () => Promise<T>) {
    leituras = 0;
    contandoLeituras = true;
    try {
      return { r: await fn(), n: leituras };
    } finally {
      contandoLeituras = false;
    }
  }

  async function empresaNova(nome: string) {
    const t = (await um(`insert into empresa (nome) values ($1) returning id`, [nome])).id as string;
    empresas.push(t);
    const u = (await um(`insert into unidade (tenant_id, nome) values ($1,'Loja de teste') returning id`, [t])).id as string;
    const categoria = (await um(`insert into categoria_produto (tenant_id, nome) values ($1,'Categoria de teste') returning id`, [t])).id as string;
    const produto = async (nome: string, preco: number) =>
      (await um(
        `insert into produto (tenant_id, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque) values ($1,$2,$3,$4,false,false) returning id`,
        [t, nome, categoria, preco],
      )).id as string;
    const variacao = async (produtoId: string, nome: string, preco: number, extra: { ativo?: boolean; apagada?: boolean } = {}) =>
      (await um(
        `insert into produto_variacao (tenant_id, produto_id, nome, preco_venda, ativo, deleted_at) values ($1,$2,$3,$4,$5, case when $6 then now() end) returning id`,
        [t, produtoId, nome, preco, extra.ativo !== false, extra.apagada === true],
      )).id as string;
    // A opção do catálogo (a ORIGEM: esgotada, desativada, imagem) e o complemento reutilizável (a regra da etapa).
    const origem = async (nome: string, extra: { codigo?: string | null; esgotado?: boolean; ativo?: boolean; imagem?: string | null } = {}) =>
      (await um(
        `insert into opcao (tenant_id, nome, codigo_pdv, esgotado, ativo, imagem_ref) values ($1,$2,$3,$4,$5,$6) returning id`,
        [t, nome, extra.codigo ?? null, extra.esgotado === true, extra.ativo !== false, extra.imagem ?? null],
      )).id as string;
    const complemento = async (nome: string, regra: string) =>
      (await um(`insert into complemento (tenant_id, nome, regra) values ($1,$2,$3) returning id`, [t, nome, regra])).id as string;
    // A etapa e a opção MATERIALIZADAS no produto (o que o cardápio lê).
    const etapa = async (
      produtoId: string,
      nome: string,
      e: { origem?: string | null; min?: number; max?: number | null; obrigatorio?: boolean; ordem?: number; apagada?: boolean } = {},
    ) =>
      (await um(
        `insert into complemento_grupo (tenant_id, produto_id, nome, tipo, min, max, obrigatorio, ordem, origem_complemento_id, deleted_at)
         values ($1,$2,$3,'adicionar',$4,$5,$6,$7,$8, case when $9 then now() end) returning id`,
        [t, produtoId, nome, e.min ?? 0, e.max ?? null, e.obrigatorio === true, e.ordem ?? 0, e.origem ?? null, e.apagada === true],
      )).id as string;
    const opcaoNa = async (
      grupoId: string,
      nome: string,
      e: { origem?: string | null; codigo?: string | null; preco?: number; ordem?: number; apagada?: boolean; padrao?: boolean } = {},
    ) =>
      (await um(
        `insert into complemento_opcao (tenant_id, grupo_id, nome, preco_delta, codigo_pdv, ordem, origem_opcao_id, padrao_marcada, deleted_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8, case when $9 then now() end) returning id`,
        [t, grupoId, nome, e.preco ?? 0, e.codigo ?? null, e.ordem ?? 0, e.origem ?? null, e.padrao === true, e.apagada === true],
      )).id as string;
    const token = `tk-${randomUUID()}`;
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, modo) values ($1,$2,$3,true,'retirada')`, [t, u, token]);
    return { t, u, categoria, token, produto, variacao, origem, complemento, etapa, opcaoNa };
  }

  it('contagem: o cardápio de 40 produtos (80 etapas, 400 opções, 80 variações) consulta as chaves ~1 vez por linha', async () => {
    const l = await empresaNova('teste cardápio em lote — volume');
    const ok = await l.origem('Origem à venda');
    const esgotada = await l.origem('Origem esgotada', { esgotado: true });
    const comp = await l.complemento('Complemento de teste', 'varias_com_repeticao');
    const [tot] = await q(
      `with p as (
         insert into produto (tenant_id, nome, categoria_id, preco_venda, vai_para_producao, controla_estoque)
         select $1, 'Prod ' || lpad(i::text, 2, '0'), $2, 10, false, false from generate_series(1, 40) i
         returning id, nome
       ), pi as (select id, substring(nome from 6)::int as i from p),
       v as (
         insert into produto_variacao (tenant_id, produto_id, nome, preco_venda, ativo)
         select $1, pi.id, x.nome, 12, x.ativo from pi cross join (values ('Grande', true), ('Inativa', false)) x(nome, ativo)
         returning id
       ), g as (
         insert into complemento_grupo (tenant_id, produto_id, nome, tipo, min, max, obrigatorio, ordem, origem_complemento_id)
         select $1, pi.id, x.nome, 'adicionar', x.mn, 5, x.obrig, x.ordem, $3
           from pi cross join (values ('G obrigatória', 1, true, 1), ('G opcional', 0, false, 0)) x(nome, mn, obrig, ordem)
         returning id, produto_id, obrigatorio
       ), o as (
         insert into complemento_opcao (tenant_id, grupo_id, nome, preco_delta, codigo_pdv, ordem, origem_opcao_id)
         select $1, g.id, 'Opção ' || k, k, 'C' || k, 10 - k, case when g.obrigatorio and pi.i % 7 = 0 then $5::uuid else $4::uuid end
           from g join pi on pi.id = g.produto_id cross join generate_series(1, 5) k
         returning id
       )
       select (select count(*) from v)::int as v, (select count(*) from g)::int as g, (select count(*) from o)::int as o`,
      [l.t, l.categoria, comp, ok, esgotada],
    );
    expect(tot).toEqual({ v: 80, g: 80, o: 400 });
    const { r, n } = await contarLeituras(() => cardapio.menu(l.token));
    const menu: any = r;
    expect(menu.produtos).toHaveLength(40);
    // Esgotado pela etapa obrigatória sem opção à venda: os produtos 7, 14, 21, 28 e 35.
    expect(menu.produtos.filter((p: any) => p.esgotado).map((p: any) => p.nome)).toEqual(['Prod 07', 'Prod 14', 'Prod 21', 'Prod 28', 'Prod 35']);
    expect(menu.produtos.every((p: any) => p.variacoes.length === 1 && p.grupos.length === 2)).toBe(true);
    // As opções de cada etapa na `ordem` (Opção 5 tem ordem 5 … Opção 1 tem ordem 9).
    expect(menu.produtos[0].grupos.map((g: any) => g.nome)).toEqual(['G opcional', 'G obrigatória']);
    expect(menu.produtos[0].grupos[1].opcoes.map((o: any) => o.nome)).toEqual(['Opção 5', 'Opção 4', 'Opção 3', 'Opção 2', 'Opção 1']);
    // Agrupar lê cada etapa, opção e variação uma vez (80 + 400 + 80 = 560); o antigo filtrava as listas inteiras por produto
    // (40 × 80 etapas, duas vezes; 40 × 80 variações; 80 etapas × 400 opções; …) — dezenas de milhares.
    // Com DES_MOSTRAR_CONTAGEM=1 o número sai na saída (o `console.log` do jest só aparece em teste que falha).
    if (process.env.DES_MOSTRAR_CONTAGEM) process.stdout.write(`DES-R1-09: ${n} leituras de produtoId/grupoId na montagem\n`);
    expect(n).toBeLessThanOrEqual(2 * (80 + 400 + 80));
  });

  it('equivalência: ordem, opcionais, variações inativas, fora de venda e esgotados como antes', async () => {
    const l = await empresaNova('teste cardápio em lote — casos');
    const esgotada = await l.origem('Origem esgotada', { esgotado: true });
    const inativa = await l.origem('Origem desativada', { ativo: false });
    const comImagem = await l.origem('Ketchup do catálogo', { codigo: 'K1', imagem: 'img/ketchup.png' });
    const repete = await l.complemento('Molho do catálogo', 'varias_com_repeticao');

    // A: etapas fora da ordem de criação, opção apagada, opção de origem esgotada (some), etapa apagada, variações inativa e apagada.
    const a = await l.produto('A lanche', 20);
    const aMolho = await l.etapa(a, 'Molho', { origem: repete, max: 3, ordem: 2 });
    const aPonto = await l.etapa(a, 'Ponto', { obrigatorio: true, min: 1, max: 1, ordem: 1 });
    await l.etapa(a, 'Apagada', { ordem: 0, apagada: true });
    const ketchup = await l.opcaoNa(aMolho, 'Ketchup', { origem: comImagem, codigo: 'K1', preco: 1.5, ordem: 1 });
    const barbecue = await l.opcaoNa(aMolho, 'Barbecue', { codigo: 'K2', preco: 2, ordem: 0, padrao: true });
    await l.opcaoNa(aMolho, 'Apagado', { codigo: 'K3', ordem: 3, apagada: true });
    const mal = await l.opcaoNa(aPonto, 'Mal passado', { ordem: 0 });
    await l.opcaoNa(aPonto, 'Bem passado', { origem: esgotada, ordem: 1 });
    const grande = await l.variacao(a, 'Grande', 25);
    const media = await l.variacao(a, 'Média', 22);
    await l.variacao(a, 'Inativa', 1, { ativo: false });
    await l.variacao(a, 'Apagada', 1, { apagada: true });
    // B: etapa obrigatória com TODAS as opções fora de venda → esgotado (a etapa aparece sem opção).
    const b = await l.produto('B suco', 8);
    const bGelo = await l.etapa(b, 'Gelo', { obrigatorio: true, max: 1 });
    await l.opcaoNa(bGelo, 'Com gelo', { origem: esgotada });
    await l.opcaoNa(bGelo, 'Sem gelo', { origem: inativa, ordem: 1 });
    // C: etapa OPCIONAL com todas fora de venda → não esgota.
    const c = await l.produto('C combo', 15);
    const cExtra = await l.etapa(c, 'Extras', { max: 2 });
    await l.opcaoNa(cExtra, 'Cheddar', { origem: esgotada, codigo: 'X1' });
    // D: etapa obrigatória SEM nenhuma opção → não esgota (nada a escolher, nada fora de venda).
    const d = await l.produto('D água', 5);
    const dVazia = await l.etapa(d, 'Vazia', { obrigatorio: true });
    // E: sem etapa nem variação.
    const e = await l.produto('E torta', 30);
    // F: etapa não obrigatória mas com mínimo 1, todas fora de venda → esgotado.
    const f = await l.produto('F mínimo', 9);
    const fMin = await l.etapa(f, 'Mínimo', { min: 1, max: 2 });
    await l.opcaoNa(fMin, 'Só esgotada', { origem: inativa });
    // G: pede 4 opções DIFERENTES e tem 3 à venda → esgotado (o cliente abria e não saía da etapa — 26/12/2026).
    const g = await l.produto('G quatro diferentes', 60);
    const gQuatro = await l.etapa(g, 'Sanduíches', { obrigatorio: true, min: 4, max: 4 });
    for (const [i, nome] of ['Um', 'Dois', 'Três'].entries()) await l.opcaoNa(gQuatro, nome, { ordem: i });
    await l.opcaoNa(gQuatro, 'Quatro', { origem: esgotada, ordem: 3 });
    // H: os mesmos 4, com repetição → uma opção já basta.
    const h = await l.produto('H quatro com repetição', 60);
    const hQuatro = await l.etapa(h, 'Sanduíches', { origem: repete, obrigatorio: true, min: 4, max: 4 });
    await l.opcaoNa(hQuatro, 'Um', {});

    const menu: any = await cardapio.menu(l.token);
    const porNome = new Map(menu.produtos.map((p: any) => [p.nome, p]));
    expect(menu.produtos.map((p: any) => p.nome)).toEqual(['A lanche', 'B suco', 'C combo', 'D água', 'E torta', 'F mínimo', 'G quatro diferentes', 'H quatro com repetição']);
    expect(porNome.get('G quatro diferentes')).toMatchObject({ id: g, esgotado: true });
    expect(porNome.get('H quatro com repetição')).toMatchObject({ id: h, esgotado: false });
    const so = (p: any) => ({ id: p.id, esgotado: p.esgotado, grupos: p.grupos, variacoes: [...p.variacoes].sort((x: any, y: any) => x.nome.localeCompare(y.nome)) });
    expect(so(porNome.get('A lanche'))).toEqual({
      id: a,
      esgotado: false,
      grupos: [
        { id: aPonto, nome: 'Ponto', tipo: 'adicionar', min: 1, max: 1, obrigatorio: true, regra: 'uma',
          opcoes: [{ id: mal, nome: 'Mal passado', precoDelta: 0, informativa: true, padraoMarcada: false, imagemRef: null }] },
        { id: aMolho, nome: 'Molho', tipo: 'adicionar', min: 0, max: 3, obrigatorio: false, regra: 'varias_com_repeticao',
          opcoes: [
            { id: barbecue, nome: 'Barbecue', precoDelta: 2, informativa: false, padraoMarcada: true, imagemRef: null },
            { id: ketchup, nome: 'Ketchup', precoDelta: 1.5, informativa: false, padraoMarcada: false, imagemRef: 'img/ketchup.png' },
          ] },
      ],
      variacoes: [
        { id: grande, nome: 'Grande', precoVenda: 25, atributos: {} },
        { id: media, nome: 'Média', precoVenda: 22, atributos: {} },
      ],
    });
    expect(so(porNome.get('B suco'))).toEqual({
      id: b, esgotado: true, variacoes: [],
      grupos: [{ id: bGelo, nome: 'Gelo', tipo: 'adicionar', min: 0, max: 1, obrigatorio: true, regra: 'uma', opcoes: [] }],
    });
    expect(so(porNome.get('C combo'))).toEqual({
      id: c, esgotado: false, variacoes: [],
      grupos: [{ id: cExtra, nome: 'Extras', tipo: 'adicionar', min: 0, max: 2, obrigatorio: false, regra: 'varias_sem_repeticao', opcoes: [] }],
    });
    expect(so(porNome.get('D água'))).toEqual({
      id: d, esgotado: false, variacoes: [],
      grupos: [{ id: dVazia, nome: 'Vazia', tipo: 'adicionar', min: 0, max: null, obrigatorio: true, regra: 'varias_sem_repeticao', opcoes: [] }],
    });
    expect(so(porNome.get('E torta'))).toEqual({ id: e, esgotado: false, grupos: [], variacoes: [] });
    expect(so(porNome.get('F mínimo'))).toEqual({
      id: f, esgotado: true, variacoes: [],
      grupos: [{ id: fMin, nome: 'Mínimo', tipo: 'adicionar', min: 1, max: 2, obrigatorio: false, regra: 'varias_sem_repeticao', opcoes: [] }],
    });
  });
});
