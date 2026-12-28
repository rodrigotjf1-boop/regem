import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { hojeISO } from '../../common/data';
import { pelaRota } from '../../common/pela-rota.teste-spec';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import * as schema from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ComprasController } from '../compras/compras.controller';
import { ComprasService } from '../compras/compras.service';
import { ProdutoController } from '../produto/produto.controller';
import { ProdutoService } from '../produto/produto.service';
import { RecebimentoController } from '../recebimento/recebimento.controller';
import { RecebimentoService } from '../recebimento/recebimento.service';
import { chaveEmGrupos, emitenteDaChave, folhaDaSuspeita } from './destilado-suspeita';
import { CNPJ_COM_LETRAS, chaveDeTeste, provaDeTeste } from './destilado.teste-spec';
import { DestiladosController } from './destilados.controller';
import { DestiladosService } from './destilados.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS TELAS DO DESTILADO (CF-12, mig 635), contra Postgres (TEST_PG_URL): o que a entrada mostra a quem confere, o que se junta quando alguém
// desconfia de uma garrafa, a pasta em PDF e a pausa dos drinques numa chamada só. As mesmas respostas vão para o roteiro de tela.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('destilados-telas-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(120_000);

describe('a folha da bebida separada (sem banco)', () => {
  const chave = chaveDeTeste(55);
  const entrada = {
    id: 'e1', dia: '2026-12-20', hora: '09:41', em: '2026-12-20 12:41:00+00', quantidade: 6, nota: '55', chave, lote: 'L-55', fotoLacre: 'https://a.exemplo/1.jpg', fotoRotulo: 'https://a.exemplo/2.jpg',
    pessoas: ['Ana Exemplo', 'Beto Exemplo'], recebeu: 'Ana Exemplo', vendedor: 'Adega Exemplo',
  };
  const s = {
    produto: { id: 'i1', nome: 'Gin da casa', unidade: 'garrafa' }, saldo: 4, entradas: [entrada], escolhida: 'e1',
    vendido: { porDia: [{ dia: '2026-12-21', quantidade: 0.5 }, { dia: '2026-12-22', quantidade: 1.5 }], total: 2 }, drinques: [], complementos: [],
  };
  const de = { loja: 'Loja Exemplo', quem: 'Ana Exemplo', em: new Date('2026-12-23T02:10:00Z'), fuso: 'America/Sao_Paulo' };
  const texto = (x: unknown) => JSON.stringify(x);

  it('traz a nota, o emitente que está na chave, quem recebeu, as fotos e o que foi vendido', () => {
    const { arquivo, papel } = folhaDaSuspeita(s, de);
    expect(arquivo).toBe('bebida-separada-2026-12-22.pdf'); // o dia da loja, não o do servidor
    expect(papel.sub).toEqual(['Loja Exemplo', 'Feita em 22/12/2026, às 23:10, por Ana Exemplo.']);
    expect(chaveEmGrupos(chave).split(' ')).toHaveLength(11);
    expect(emitenteDaChave(chave)).toEqual(['CNPJ de quem emitiu', '11.222.333/0001-81']);
    for (const t of ['11.222.333/0001-81', 'Adega Exemplo', 'L-55', 'Ana Exemplo e Beto Exemplo', '20/12/2026, às 09:41, por Ana Exemplo', '21/12/2026']) expect(texto(papel)).toContain(t);
  });
  it('a chave de quem tem CNPJ com letras sai inteira, de quatro em quatro; a do produtor rural não mostra o CPF à parte', () => {
    const folha = (cnpj: string) => texto(folhaDaSuspeita({ ...s, entradas: [{ ...entrada, chave: chaveDeTeste(56, { cnpj }) }] }, de).papel);
    const comLetras = folha(CNPJ_COM_LETRAS);
    for (const t of ['"3526 1212 ABC3 4501 DE35 5500 1000 0000 5610 0000 392', '"12.ABC.345/01DE-35"']) expect(comLetras).toContain(t);
    const produtor = folha('00052998224725');
    expect(produtor).toContain('["Quem emitiu","Pessoa física, com o CPF dentro da chave"]');
    expect(produtor).not.toMatch(/CNPJ de quem emitiu|529\.982\.247-25/);
  });
  it('não conclui nada sobre a bebida', () => {
    const t = texto(folhaDaSuspeita(s, de).papel).toLowerCase();
    expect(t).not.toMatch(/fals|adulter|metanol|contamin|própria para consumo|imprópria|é segura(?!:)/);
    expect(t).toContain('não dizem se ela é segura');
  });
  it('sem entrada com a nota guardada, diz isso no lugar da nota', () => {
    expect(texto(folhaDaSuspeita({ ...s, entradas: [], escolhida: null }, de).papel)).toContain('Nenhuma entrada deste produto tem a chave da nota guardada');
  });
});

descrever('destilado: as telas (Postgres real)', () => {
  const doRoteiro = respostasDoRoteiro('destilado-respostas.json');
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const flash = { flashProdutos: jest.fn() } as any;
  const eventos = { emit: jest.fn() } as any;
  /** Um PNG de um pixel: a foto que abre. */
  const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const midia = { abrirDaEmpresa: jest.fn(async () => ({ buffer: PIXEL, mime: 'image/png' })) } as any;
  const q = (s: string, p: any[] = []) => repetirNoImpasse(async () => (await pool.query(s, p)).rows);

  beforeAll(() => {
    pool = new Pool({ connectionString: URL_PG, max: 6 });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  });

  async function casa(nome: string) {
    const t = randomUUID();
    await q('insert into empresa (id, nome) values ($1, $2)', [t, `Bar Exemplo`]);
    empresas.push(t);
    const loja = (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Centro', 'America/Sao_Paulo') returning id`, [t]))[0].id as string;
    const pessoa = async (n: string, status = 'ativo') => (await q('insert into colaborador (tenant_id, nome, status) values ($1, $2, $3) returning id', [t, n, status]))[0].id as string;
    const [ana, beto] = [await pessoa('Ana Exemplo'), await pessoa('Beto Exemplo')];
    await pessoa('Dora que saiu', 'inativo');
    const insumo = async (n: string, marcado = false) =>
      (
        await q(
          `insert into item_estoque (tenant_id, nome, unidade_medida, alcool, destilado, destilado_em) values ($1, $2, 'garrafa', $3, $3, case when $3::text is null then null else now() - interval '30 days' end) returning id`,
          [t, n, marcado ? 'sim' : null],
        )
      )[0].id as string;
    const gin = await insumo(`Gin ${nome}`, true);
    const fornecedor = (await q(`insert into fornecedor (tenant_id, nome, cnpj) values ($1, 'Adega Exemplo', '11.222.333/0001-81') returning id`, [t]))[0].id as string;
    const auditoria = new AuditoriaService(db);
    const produtos = new ProdutoService(db, auditoria, flash, {} as any);
    const compras = new ComprasService(db, eventos, auditoria);
    const notas = new RecebimentoService(db, auditoria, eventos);
    const destilados = new DestiladosService(db, midia);
    const user = (ver: boolean) => ({ tenantId: t, colaboradorId: ana, nome: 'Ana Exemplo', categoria: ver ? 'presidente' : 'gerente', unidadeId: ver ? null : loja, permissoes: { ver_financeiro: ver } }) as any;
    const porta = new DestiladosController(destilados);
    const get = (metodo: string, ver: boolean, o: { params?: any; query?: any } = {}) => pelaRota(porta, metodo, { user: user(ver), headers: { 'x-unidade-id': loja }, ...o });
    /** Uma nota de gin que entrou, a R$ `custo`. */
    const receber = async (numero: number, garrafas: number, custo: number) => {
      const n: any = await notas.create(t, { fornecedorId: fornecedor, notaRef: String(numero), itens: [{ itemId: gin, qtdEsperada: garrafas, qtdRecebida: garrafas, custoUnitario: custo }] } as any, loja);
      const det: any = await notas.findOne(t, n.id, loja);
      await notas.confirmar(t, ana, 'gerente', n.id, loja, { destilados: [{ linhaId: det.itens[0].id, ...provaDeTeste(t, numero, [ana, beto]) }] as any });
      return n.id as string;
    };
    return { t, loja, ana, beto, gin, insumo, fornecedor, compras, notas, produtos, destilados, user, get, receber };
  }

  it('a entrada: os destilados do pedido, a equipe da loja, o preço da última vez e de quem veio; sem ver valores, nenhum número em reais', async () => {
    const c = await casa('da entrada');
    await c.receber(9101, 6, 80);
    const p: any = await c.compras.createLista(c.t, { nome: 'Adega', fornecedorId: c.fornecedor, itens: [{ itemId: c.gin, quantidade: 6, custoUnitario: 40 }, { itemId: await c.insumo('Limão'), quantidade: 3 }] } as any, c.loja);
    const r = await c.get('daEntrada', true, { query: { tipo: 'compra', id: p.id } });
    expect(r).toMatchObject({
      eu: c.ana,
      pessoas: [{ id: c.ana, nome: 'Ana Exemplo' }, { id: c.beto, nome: 'Beto Exemplo' }], // quem saiu não aparece
      vendedor: { nome: 'Adega Exemplo', cnpj: '11.222.333/0001-81', jaVendeu: true },
      linhas: [{ itemId: c.gin, nome: 'Gin da entrada', unidade: 'garrafa', quantidade: 6, custo: 40, anterior: { custo: 80 }, prova: null }],
    });
    doRoteiro('entrada', r);
    const gerente = await c.get('daEntrada', false, { query: { tipo: 'compra', id: p.id } });
    expect(gerente.linhas).toEqual([{ ...r.linhas[0], custo: null, anterior: null }]);
    await expect(c.get('daEntrada', true, { query: { tipo: 'outro', id: p.id } })).rejects.toMatchObject({ response: { code: 'CORPO_INVALIDO' } });
    await expect(c.get('daEntrada', true, { query: { tipo: 'recebimento', id: randomUUID() } })).rejects.toMatchObject({ response: { code: 'DOCUMENTO_NAO_ENCONTRADO' } });
    const outra = await casa('de outra empresa');
    await expect(outra.get('daEntrada', true, { query: { tipo: 'compra', id: p.id } })).rejects.toMatchObject({ response: { code: 'DOCUMENTO_NAO_ENCONTRADO' } });
  });

  it('a primeira compra de um vendedor novo, sem preço de antes', async () => {
    const c = await casa('primeira');
    const n: any = await c.notas.create(c.t, { fornecedorId: c.fornecedor, itens: [{ itemId: c.gin, qtdRecebida: 6, custoUnitario: 28 }] } as any, c.loja);
    const r = await c.get('daEntrada', true, { query: { tipo: 'recebimento', id: n.id } });
    expect(r).toMatchObject({ vendedor: { jaVendeu: false }, linhas: [{ quantidade: 6, custo: 28, anterior: null }] });
    doRoteiro('primeira compra', r);
  });

  it('o recebimento pelas portas das duas telas: o que abre, a recusa sem a nota, o pedido que entra e a nota com uma bebida que volta', async () => {
    const c = await casa('da casa');
    await c.receber(9301, 6, 80);
    const [vodca, limao] = [await c.insumo('Vodca da casa', true), await c.insumo('Limão')];
    const [pedidos, notas] = [new ComprasController(c.compras), new RecebimentoController(c.notas)];
    const pela = (porta: object, metodo: string, o: { params?: any; query?: any; body?: any } = {}) => pelaRota(porta, metodo, { user: c.user(true), headers: { 'x-unidade-id': c.loja }, ...o });
    const recusa = (p: Promise<unknown>): Promise<any> => p.then(() => { throw new Error('não recusou'); }, (e) => (typeof e.getResponse === 'function' ? e.getResponse() : Promise.reject(e)));
    const doPedido = [[c.gin, 6, 40], [vodca, 3, 60], [limao, 10, 2]] as const;
    const p: any = await c.compras.createLista(c.t, { nome: 'Adega de sexta', fornecedorId: c.fornecedor, itens: doPedido.map(([itemId, quantidade, custoUnitario]) => ({ itemId, quantidade, custoUnitario })) } as any, c.loja);
    const n: any = await c.notas.create(c.t, { fornecedorId: c.fornecedor, notaRef: '9303', itens: doPedido.map(([itemId, qtdRecebida, custoUnitario]) => ({ itemId, qtdEsperada: qtdRecebida, qtdRecebida, custoUnitario })) } as any, c.loja);

    doRoteiro('pedidos · lista', await pela(pedidos, 'listListas', { query: { dias: '30' } }));
    const aberto = await pela(pedidos, 'getLista', { params: { id: p.id } });
    expect(aberto.itens.map((i: any) => [i.nome, i.destilado])).toEqual(expect.arrayContaining([['Gin da casa', true], ['Vodca da casa', true], ['Limão', false]]));
    doRoteiro('pedido · aberto', aberto);
    const doGin = await c.get('daEntrada', true, { query: { tipo: 'compra', id: p.id } });
    expect(doGin.linhas.map((l: any) => [l.nome, l.quantidade, l.anterior?.custo ?? null])).toEqual([['Gin da casa', 6, 80], ['Vodca da casa', 3, null]]);
    doRoteiro('pedido · entrada', doGin);
    doRoteiro('notas · lista', await pela(notas, 'findAll', { query: { dias: '30' } }));
    const daNota = await c.get('daEntrada', true, { query: { tipo: 'recebimento', id: n.id } });
    doRoteiro('nota · entrada', daNota);

    // O pedido: sem a chave, nada entra; com a nota das duas, entra tudo.
    const linhas = (destilado?: (item: string) => object) =>
      aberto.itens.map((i: any) => ({ compraItemId: i.id, qtdRecebida: Number(i.quantidade), ...(i.destilado && destilado ? { destilado: destilado(i.itemId) } : {}) }));
    const receber = (itens: object[]) => pela(pedidos, 'receber', { params: { id: p.id }, body: { itens } });
    const semNota = await recusa(receber(linhas()));
    expect(semNota).toMatchObject({ statusCode: 409, code: 'DESTILADO_SEM_NOTA' });
    doRoteiro('recusa · sem a nota', semNota);
    const recebido = await receber(linhas((item) => provaDeTeste(c.t, 9302, [c.ana, c.beto], { lote: item === c.gin ? 'L-1' : 'L-2' })));
    expect(recebido).toMatchObject({ ok: true });
    doRoteiro('pedido · recebido', recebido);

    // A nota avulsa: a que já entrou não entra de novo. O gin volta ao vendedor, e o resto entra.
    const [oGin, aVodca] = ['Gin da casa', 'Vodca da casa'].map((nome) => daNota.linhas.find((l: any) => l.nome === nome).linhaId as string);
    const confirmar = (numero: number) =>
      pela(notas, 'confirmar', { params: { id: n.id }, body: { destilados: [{ linhaId: oGin, devolver: true }, { linhaId: aVodca, ...provaDeTeste(c.t, numero, [c.ana, c.beto]) }] } });
    const usada = await recusa(confirmar(9302));
    expect(usada).toMatchObject({ statusCode: 409, code: 'NOTA_JA_USADA', message: expect.stringMatching(/^Esta nota já deu entrada em 3 garrafas de "Vodca da casa", em \d\d\/\d\d, por Ana\. /) });
    doRoteiro('recusa · a nota já entrou', usada);
    const volta = await confirmar(9303);
    expect(volta).toMatchObject({ ok: true, entradas: 2, devolvidas: 1 });
    doRoteiro('nota · com a que volta', volta);
    const depois = await pela(notas, 'findOne', { params: { id: n.id } });
    expect(depois.itens.find((i: any) => i.id === oGin)).toMatchObject({ obs: expect.stringContaining('Voltou ao vendedor') });
    doRoteiro('nota · depois', depois);
  });

  it('a suspeita: o que já está junto, o vendido desde a entrada sem a venda cancelada, e tudo que leva a bebida', async () => {
    const c = await casa('suspeito');
    await c.receber(9201, 4, 80);
    await q(`update destilado_entrada set conferida_em = conferida_em - interval '3 days' where tenant_id = $1`, [c.t]);
    await c.receber(9202, 6, 80);
    const [nova] = await q('select id, conferida_em from destilado_entrada where tenant_id = $1 order by conferida_em desc limit 1', [c.t]);
    const hoje = hojeISO();
    const venda = async (quantidade: number, cancelada = false) => {
      const comanda = randomUUID();
      const um = (tipo: string, ref: string) =>
        q(
          `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, ref_tipo, ref_id, data) values ($1, $2, $3, $4, $5, 'venda', $6, $7, $8)`,
          [c.t, c.loja, c.gin, tipo, quantidade, ref, comanda, hoje],
        );
      await um('saida', 'venda');
      if (cancelada) await um('entrada', 'estorno');
    };
    await venda(0.5);
    await venda(0.25);
    await venda(1, true);
    const ficha = async (nome: string, de: { item?: string; sub?: string }) => {
      const id = (await q(`insert into ficha_tecnica (tenant_id, nome, rendimento, rendimento_unidade) values ($1, $2, 1, 'unidade') returning id`, [c.t, nome]))[0].id as string;
      await q(`insert into ficha_ingrediente (tenant_id, ficha_id, item_id, sub_ficha_id, insumo_nome, quantidade, unidade) values ($1, $2, $3, $4, 'x', 1, 'unidade')`, [c.t, id, de.item ?? null, de.sub ?? null]);
      return id;
    };
    const produto = async (nome: string, o: { ficha?: string; item?: string; extra?: string } = {}) =>
      (await q(`insert into produto (tenant_id, nome, preco_venda, ficha_id, item_id) values ($1, $2, 30, $3, $4) returning id`, [c.t, nome, o.ficha ?? null, o.item ?? null]))[0].id as string;
    const direta = await ficha('Gin tônica', { item: c.gin });
    const base = await ficha('Xarope de gin', { item: c.gin });
    const porSub = await ficha('Negroni', { sub: base });
    const [tonica, negroni, dose] = [await produto('Gin tônica', { ficha: direta }), await produto('Negroni', { ficha: porSub }), await produto('Dose de gin', { item: c.gin })];
    const combo = await produto('Combo da noite');
    await q('insert into produto_combo_item (tenant_id, combo_produto_id, componente_produto_id) values ($1, $2, $3)', [c.t, combo, tonica]);
    const semMais = await produto('Combo que não leva mais');
    await q('insert into produto_combo_item (tenant_id, combo_produto_id, componente_produto_id, deleted_at) values ($1, $2, $3, now())', [c.t, semMais, tonica]);
    await produto('Suco de limão');
    await q(`insert into opcao (tenant_id, nome, item_id) values ($1, 'Dose extra de gin', $2)`, [c.t, c.gin]);

    const s = await c.get('suspeita', false, { params: { id: c.gin } });
    expect(s).toMatchObject({
      produto: { id: c.gin, nome: 'Gin suspeito', unidade: 'garrafa' },
      saldo: 9.25,
      escolhida: nova.id,
      vendido: { porDia: [{ dia: hoje, quantidade: 0.75 }], total: 0.75 },
      complementos: ['Dose extra de gin'],
    });
    expect(s.entradas.map((e: any) => [e.nota, e.quantidade, e.chave, e.lote, e.vendedor, e.recebeu, e.pessoas])).toEqual([
      ['9202', 6, chaveDeTeste(9202), 'L-9202', 'Adega Exemplo', 'Ana Exemplo', ['Ana Exemplo', 'Beto Exemplo']],
      ['9201', 4, chaveDeTeste(9201), 'L-9201', 'Adega Exemplo', 'Ana Exemplo', ['Ana Exemplo', 'Beto Exemplo']],
    ]);
    expect(s.drinques.map((d: any) => d.nome)).toEqual(['Combo da noite', 'Dose de gin', 'Gin tônica', 'Negroni']);
    expect(JSON.stringify(s)).not.toMatch(/custo|preco|R\$/i); // esta tela não tem número em reais, para ninguém
    doRoteiro('suspeita', s);

    // A pasta: as duas fotos abertas pela porta da mídia, e a que não abre não derruba o papel.
    const pdf = await c.destilados.pasta(c.user(false), c.gin, null, c.loja, new Date('2026-12-26T15:00:00Z'));
    expect([pdf.nome, pdf.bytes.subarray(0, 5).toString()]).toEqual(['bebida-separada-2026-12-26.pdf', '%PDF-']);
    expect(midia.abrirDaEmpresa).toHaveBeenCalledWith(c.t, s.entradas[0].fotoLacre, 8 * 1024 * 1024);
    midia.abrirDaEmpresa.mockResolvedValueOnce(null);
    await expect(c.destilados.pasta(c.user(false), c.gin, s.entradas[1].id, c.loja)).resolves.toMatchObject({ nome: expect.stringMatching(/\.pdf$/) });

    // "Pausar os N drinques": uma chamada, cada um nos canais dele; o que já estava pausado não grava de novo.
    await q(`update produto set disponivel_balcao = false, disponivel_cardapio = false where id = $1`, [dose]);
    await q(`update produto set canais_pausados = '["keeta"]' where id = $1`, [negroni]);
    const doProduto = new ProdutoController(c.produtos);
    const pausar = (produtos: unknown) => pelaRota(doProduto, 'pausarVarios', { user: c.user(false), body: { produtos } });
    const r = await pausar([{ id: tonica, canais: ['regem', 'ifood'] }, { id: negroni, canais: ['99food', 'regem'] }, { id: dose, canais: ['regem'] }]);
    expect(r).toEqual({ mudaram: [{ id: tonica, canais: ['regem', 'ifood'] }, { id: negroni, canais: ['99food', 'regem'] }], jaPausados: 1 });
    doRoteiro('pausar os drinques', r);
    const lidos = await q('select nome, disponivel_balcao as b, disponivel_cardapio as c, canais_pausados as p from produto where id = any($1::uuid[]) order by nome', [[tonica, negroni, combo]]);
    expect(lidos).toEqual([
      { nome: 'Combo da noite', b: true, c: true, p: [] },
      { nome: 'Gin tônica', b: false, c: false, p: ['ifood'] },
      { nome: 'Negroni', b: false, c: false, p: ['keeta', '99food'] },
    ]);
    expect(flash.flashProdutos).toHaveBeenLastCalledWith([tonica, negroni]);
    const trilha = await q(`select entidade_id, detalhe->>'canal' as canal from audit_log where tenant_id = $1 and acao = 'pausou_produto_no_canal'`, [c.t]);
    expect(trilha.map((x: any) => `${x.entidade_id}:${x.canal}`).sort()).toEqual([`${tonica}:regem`, `${tonica}:ifood`, `${negroni}:99food`, `${negroni}:regem`].sort());

    // Tudo ou nada: um produto de fora recusa os outros.
    await expect(pausar([{ id: combo, canais: ['regem'] }, { id: randomUUID(), canais: ['regem'] }])).rejects.toMatchObject({ response: { code: 'PRODUTO_NAO_ENCONTRADO' } });
    expect((await q('select disponivel_balcao as b from produto where id = $1', [combo]))[0].b).toBe(true);
    await expect(pausar([{ id: combo, canais: ['keeta'] }])).rejects.toMatchObject({ response: { code: 'CORPO_INVALIDO' } });
    await expect(pausar([])).rejects.toMatchObject({ response: { code: 'CORPO_INVALIDO' } });
  });

  it('a suspeita só abre no produto marcado, e só na empresa dele', async () => {
    const c = await casa('fechado');
    const limao = await c.insumo('Limão');
    await expect(c.get('suspeita', true, { params: { id: limao } })).rejects.toMatchObject({ response: { code: 'PRODUTO_NAO_ENCONTRADO' } });
    await expect((await casa('vizinha')).get('suspeita', true, { params: { id: c.gin } })).rejects.toMatchObject({ response: { code: 'PRODUTO_NAO_ENCONTRADO' } });
    const s = await c.get('suspeita', true, { params: { id: c.gin } });
    expect(s).toMatchObject({ entradas: [], escolhida: null, vendido: { porDia: [], total: 0 }, drinques: [] });
    doRoteiro('suspeita sem entrada', s);
  });
});
