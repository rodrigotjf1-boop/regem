import { sql } from 'drizzle-orm';
import { fichaComCustoCompleto, type FichaCusto } from '../../common/regras-negocio';
import { canalDeOutraPlataforma } from '../../common/grupo-do-canal';
import { canalDoPedidoDoDelivery } from '../../common/preco-do-canal';
import { TaxasService } from '../conferencia/taxas.service';
import { inserir } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { lerPratos } from '../fichas/custo-do-prato';
import { carregarEstruturaDasFichas, fichaCustoDe } from '../fichas/fichas-carga';
import { custosDaLoja, lerCadastro, lerCombos } from './custos-dos-pratos';
import { CUSTOS_DO_DESENHO, DO_DESENHO, HOJE_DO_DESENHO, linhaDoDesenho, PRATOS_DO_DESENHO, vendasDoDesenho } from './desenho-do-lucro.teste-spec';
import { linhas, lojasDaEmpresa } from './lucro.comum';
import { lerTrocasDePreco, sqlLugarDoPedido } from './lucro.leitura';
import { A_645, A_659, abrirABancada, PRIMEIRO_DIA, semearODesenho, URL_PG, type Bancada, type Casa, type Desenho } from './lucro.semente.teste-spec';
import { QuadroDoLucroService, type QuadroLido } from './quadro-do-lucro.service';
import { montarQuadro, type Quadro } from './quadro-do-lucro';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O cadastro, o custo, as taxas e as vendas do banco, e a conta que sai deles: a loja do desenho tem de dar os números do desenho. E o que o
// desenho não mostra: outra empresa, duas lojas com custo próprio, variação, combo, revenda, o que falta e o canal de cada venda.

const comBanco = URL_PG ? describe : describe.skip;

comBanco('o quadro do lucro lido do banco', () => {
  let b: Bancada;
  let quadros: QuadroDoLucroService;
  let d: Desenho;
  const ler = async (t: string, soEstas?: readonly string[]): Promise<QuadroLido> => {
    const lojas = await lojasDaEmpresa(b.db, t);
    return quadros.ler(t, soEstas ? lojas.filter((l) => soEstas.includes(l.id)) : lojas, HOJE_DO_DESENHO);
  };
  const doPrato = (q: Quadro, id: string) => {
    const p = q.pratos.find((x) => x.id === id);
    if (!p) throw new Error('o prato não está no quadro');
    return p;
  };

  beforeAll(async () => {
    b = await abrirABancada('lucro_quadro');
    quadros = new QuadroDoLucroService(b.db, new TaxasService(b.db, b.auditoria));
    d = await semearODesenho(b);
  }, 180_000);
  afterAll(() => b?.fechar(), 60_000);

  it('a 645 entra duas vezes, e as onze linhas da conferência dela vêm com ok', async () => {
    await b.aplicar(A_645);
    const conferencia = await b.q(A_645.slice(A_645.indexOf('-- ===== Conferência')));
    expect(conferencia).toHaveLength(11);
    expect(conferencia.filter((l) => l.ok !== true)).toEqual([]);
  });

  it('a 659 entra duas vezes sem trocar a norma que a DMS já leu, e as dez linhas da conferência dela vêm com ok', async () => {
    await b.q(`update vencimento_regra set conferida_em = '2027-01-05', prazo_texto = 'Taxa de até 3% e repasse em até 10 dias corridos' where tipo = 'vale_limite'`);
    await b.aplicar(A_659);
    const conferencia = await b.q(A_659.slice(A_659.indexOf('-- ===== Conferência')));
    expect(conferencia).toHaveLength(10);
    expect(conferencia.filter((l) => l.ok !== true)).toEqual([]);
    expect(await b.q(`select prazo_texto, conferida_em is not null as lida from vencimento_regra where tipo = 'vale_limite'`)).toEqual([
      { prazo_texto: 'Taxa de até 3% e repasse em até 10 dias corridos', lida: true },
    ]);
  });

  it('a loja do desenho dá os números do desenho: cada prato, os totais e o que ficou de fora', async () => {
    const lido = await ler(d.t);
    const puro = montarQuadro({
      cadastro: PRATOS_DO_DESENHO.map(linhaDoDesenho), lojas: [{ id: d.loja, custos: CUSTOS_DO_DESENHO, taxas: DO_DESENHO }], vendas: vendasDoDesenho(d.loja),
      direitos: { ifood: true, '99food': true },
    });
    const essencial = (q: Quadro, nome: (id: string) => string) => ({
      pratos: q.pratos
        .map((p) => ({
          prato: nome(p.id), tipo: p.tipo, vendeu: p.vendeu, onde: p.onde, semPreco: p.semPreco, fonte: p.fonte, falta: p.falta && [p.falta.motivo, p.falta.nomes], resumo: p.resumo,
          lugares: p.lugares.map(({ lugar, conta, vendeu, sobrou }) => ({ lugar, conta, vendeu, sobrou })),
        }))
        .sort((x, y) => (x.prato < y.prato ? -1 : 1)),
      totais: q.totais, fora: q.fora, arredonda: q.arredonda,
    });
    expect(essencial(lido, (id) => d.doDesenho.get(id)!)).toEqual(essencial(puro, (id) => id));
    expect([lido.de, lido.ate, lido.hoje]).toEqual([PRIMEIRO_DIA, HOJE_DO_DESENHO, HOJE_DO_DESENHO]);
    // De onde saiu a taxa de cada lugar: do que entrou nas vendas, com a taxa que a loja combinou.
    expect(lido.taxas).toEqual([
      { lojaId: d.loja, salvas: true, maquininha: expect.any(Number), pagamento: { balcao: { pct: 2.9, de: 'vendas', semTaxa: [] }, cardapio: { pct: 1, de: 'vendas', semTaxa: [] } } },
    ]);
    for (const p of PRATOS_DO_DESENHO) expect([p.id, lido.trocas.get(d.id[p.id])]).toEqual([p.id, { mudou: p.subiu, subiu: p.subiu }]);
  });

  it('pausado no iFood e sem venda lá, o prato não está no iFood; o que vendeu no período continua na conta', async () => {
    await b.q(`update produto set canais_pausados = '["ifood"]'::jsonb where id = any($1::uuid[])`, [[d.id.caldo, d.id.exec]]);
    await b.q(`update produto set no_ifood = true, preco_ifood = 21 where id = $1`, [d.id.caldo]);
    const q = await ler(d.t);
    expect(doPrato(q, d.id.caldo).onde.map((o) => o.lugar)).toEqual(['balcao', 'cardapio']);
    expect(doPrato(q, d.id.exec).onde.map((o) => o.lugar)).toEqual(['balcao', 'cardapio', 'ifood', '99food']);
    await b.q(`update produto set canais_pausados = '[]'::jsonb where id = any($1::uuid[])`, [[d.id.caldo, d.id.exec]]);
    expect(doPrato(await ler(d.t), d.id.caldo).onde.map((o) => o.lugar)).toEqual(['balcao', 'cardapio', 'ifood']);
    await b.q(`update produto set no_ifood = false, preco_ifood = null where id = $1`, [d.id.caldo]);
  });

  it('o lugar de cada pedido é o do preço que ele cobrou, e o de um aplicativo sem preço no Regem fica de fora', async () => {
    const canais = ['cardapio', 'CARDAPIO', 'manual', 'ifood', '99food', 'keeta', 'anotaai', 'cardapio_web', 'rappi', 'totem', 'gogem', 'balcao', 'n8n', '', null];
    const casos = canais.flatMap((canal) => ['entrega', 'retirada', 'consumo'].map((tipo) => ({ canal, tipo })));
    const r = linhas(
      await b.db.execute(sql`
        select pe.canal, pe.tipo, ${sqlLugarDoPedido('pe')} as lugar
          from jsonb_to_recordset(${JSON.stringify(casos)}::jsonb) as pe(canal text, tipo text)`),
    );
    expect(r).toHaveLength(casos.length);
    for (const { canal, tipo, lugar } of r) {
      const c = canal === null ? null : String(canal).toLowerCase();
      // O Anota AI é o cardápio digital da loja em outro endereço; os outros aplicativos sem conta aqui ficam de fora.
      const quer = c === 'ifood' || c === '99food' ? c : c === 'anotaai' ? 'cardapio' : canalDeOutraPlataforma(c) ? 'outro' : canalDoPedidoDoDelivery(c, tipo);
      expect([canal, tipo, lugar]).toEqual([canal, tipo, quer]);
    }
  });

  it('a data da última mudança de preço é a do relógio da loja, e a variação tem a dela', async () => {
    const casa = await b.novaEmpresa();
    const prato = await casa.prato({ nome: 'Marmita', venda: 25 });
    const variacao = await inserir(b.q, 'produto_variacao', { tenant_id: casa.t, produto_id: prato, nome: 'Grande', preco_venda: 30 });
    await casa.troca(prato, '2026-11-20', 20, 25);
    await casa.troca(prato, '2026-12-15', 26, 25);
    await casa.troca(prato, '2026-12-20', null, 28, { canal: 'cardapio' }); // o que estava em branco ganhou preço: mudou, e não subiu
    await casa.troca(prato, '2026-12-01', 27, 30, { variacao });
    // 1h30 da manhã no UTC ainda é a véspera na loja; e a linha que não é de preço não conta.
    const linhaDaTrilha = { tenant_id: casa.t, tipo: 'cadastro', entidade_tipo: 'produto', entidade_id: prato };
    await inserir(b.q, 'audit_log', { ...linhaDaTrilha, acao: 'mudou_preco_do_canal', detalhe: { canal: 'ifood', de: '20.00', para: '21.00' }, created_at: '2026-12-10T01:30:00Z' });
    await inserir(b.q, 'audit_log', { ...linhaDaTrilha, acao: 'pausou_produto', detalhe: { de: '1.00', para: '2.00' }, created_at: '2026-12-30T12:00:00Z' });
    expect(await lerTrocasDePreco(b.db, casa.t)).toEqual(
      new Map([[prato, { mudou: '2026-12-20', subiu: '2026-12-09' }], [`${prato}:${variacao}`, { mudou: '2026-12-01', subiu: '2026-12-01' }]]),
    );
  });

  describe('o que o desenho não mostra', () => {
    let casa: Casa;
    let centro: string;
    let norte: string;
    const id: Record<string, string> = {};

    beforeAll(async () => {
      casa = await b.novaEmpresa(['Loja Centro', 'Loja Norte']);
      [centro, norte] = casa.lojas;
      await casa.direito('ifood_pelo_orzuni');
      const grupo = await casa.grupo('Almoço');
      const [arroz, tomate, farinha] = [await casa.insumo('Arroz', 5, { [norte]: 7 }), await casa.insumo('Tomate', 0), await casa.insumo('Farinha', 0)];
      const molho = await casa.ficha('Molho', [{ nome: 'Tomate', item: tomate }, { nome: 'Alho', custo: 1 }]);
      // Dois produtos feitos na loja: a receita do pão tem custo em parte; a da broa, em nada, e aí vale o custo dela no estoque, que falta.
      const paoDaCasa = await casa.ficha('Pão da casa', [{ nome: 'Farinha', item: farinha }, { nome: 'Fermento', custo: 0.5 }]);
      const pao = await inserir(b.q, 'item_estoque', { tenant_id: casa.t, nome: 'Pão', custo_medio: 0, ficha_id: paoDaCasa });
      const broaDaCasa = await casa.ficha('Broa da casa', [{ nome: 'Farinha', item: farinha }]);
      const broa = await inserir(b.q, 'item_estoque', { tenant_id: casa.t, nome: 'Broa', custo_medio: 0, ficha_id: broaDaCasa });
      const agua = await casa.insumo('Água mineral', 1.5);
      const marmita = await casa.ficha('Marmita', [{ nome: 'Arroz', item: arroz, quantidade: 2 }, { nome: 'Marmitex', custo: 0.8, so: 'delivery' }]);
      const criar = async (chave: string, p: Parameters<Casa['prato']>[0]) => (id[chave] = await casa.prato({ grupo, ...p }));
      await criar('marmita', { nome: 'Marmita', ficha: marmita, venda: 0, ifood: 32, mais: { tipo: 'variavel' } });
      id.pequena = `${id.marmita}:${await inserir(b.q, 'produto_variacao', { tenant_id: casa.t, produto_id: id.marmita, nome: 'Pequena', preco_venda: 20, fator_ficha: 0.75 })}`;
      id.grande = `${id.marmita}:${await inserir(b.q, 'produto_variacao', { tenant_id: casa.t, produto_id: id.marmita, nome: 'Grande', preco_venda: 28, preco_cardapio: 30 })}`;
      await criar('agua', { nome: 'Água', item: agua, venda: 5 });
      await criar('fardo', { nome: 'Fardo de água', item: agua, venda: 25, mais: { item_fator: 6 } });
      await criar('massa', { nome: 'Massa ao molho', ficha: await casa.ficha('Massa', [{ nome: 'Molho', sub: molho }]), venda: 30 });
      await criar('sanduiche', { nome: 'Sanduíche', ficha: await casa.ficha('Sanduíche', [{ nome: 'Pão', item: pao }, { nome: 'Queijo', custo: 3 }]), venda: 18 });
      await criar('cafe', { nome: 'Café com broa', ficha: await casa.ficha('Café com broa', [{ nome: 'Broa', item: broa }, { nome: 'Café', custo: 1 }]), venda: 12 });
      await criar('cerveja', { nome: 'Cerveja', venda: 9 });
      await criar('vazia', { nome: 'Ficha vazia', ficha: await casa.ficha('Vazia', []), venda: 9 });
      await criar('brinde', { nome: 'Brinde', venda: 1, mais: { preco_custo: 0 } });
      await criar('digitado', { nome: 'Doce comprado', item: agua, venda: 12, mais: { preco_custo: 4 } });
      await criar('combo', { nome: 'Combo do dia', venda: 40, mais: { tipo: 'combo' } });
      await criar('comboSemCusto', { nome: 'Combo sem custo', venda: 40, mais: { tipo: 'combo' } });
      for (const [combo, componente, quantidade] of [['combo', 'agua', 2], ['combo', 'marmita', 1], ['combo', 'brinde', 1], ['comboSemCusto', 'massa', 1], ['comboSemCusto', 'agua', 1]] as const)
        await inserir(b.q, 'produto_combo_item', { tenant_id: casa.t, combo_produto_id: id[combo], componente_produto_id: id[componente], quantidade });
      await criar('soNorte', { nome: 'Só na Norte', item: agua, venda: 6, mais: { unidade_id: norte } });
      await criar('inativo', { nome: 'Fora do cardápio', item: agua, venda: 6, mais: { ativo: false } });
      await casa.venda(centro, HOJE_DO_DESENHO, [{ prato: id.agua, quantidade: 3, preco: 5 }], { forma: 'dinheiro' });
      await casa.venda(centro, HOJE_DO_DESENHO, [{ prato: id.marmita, variacao: id.pequena.split(':')[1], quantidade: 2, preco: 20 }], { forma: 'debito' });
      await casa.venda(norte, HOJE_DO_DESENHO, [{ prato: id.marmita, variacao: id.pequena.split(':')[1], quantidade: 1, preco: 20 }]);
      await casa.venda(null, HOJE_DO_DESENHO, [{ prato: id.agua, quantidade: 4, preco: 5 }]);
      await casa.venda(centro, HOJE_DO_DESENHO, [{ prato: id.marmita, quantidade: 5, preco: 32 }], { canal: 'ifood' });
      // O que não é venda: a comanda cancelada, a aberta e o pedido que o aplicativo cancelou.
      await casa.venda(centro, HOJE_DO_DESENHO, [{ prato: id.agua, quantidade: 50, preco: 5 }], { comanda: 'cancelada' });
      await casa.venda(centro, HOJE_DO_DESENHO, [{ prato: id.agua, quantidade: 50, preco: 5 }], { comanda: 'aberta' });
      await casa.venda(centro, HOJE_DO_DESENHO, [{ prato: id.agua, quantidade: 50, preco: 5 }], { canal: 'ifood', status: 'cancelado' });
      // Um aplicativo que não tem preço no Regem, e a 99, que esta empresa não ligou.
      await casa.venda(centro, HOJE_DO_DESENHO, [{ prato: id.agua, quantidade: 7, preco: 5 }], { canal: 'keeta' });
      await casa.venda(centro, HOJE_DO_DESENHO, [{ prato: id.agua, quantidade: 6, preco: 5 }], { canal: '99food' });
      await casa.combinado(centro, 'debito', 200);
    }, 120_000);

    it('o custo é o de cada loja: a ficha pelo custo médio dela, a variação pela porção, a revenda pela embalagem e o combo pela soma', async () => {
      const q = await ler(casa.t);
      const custoEm = (prato: string, lugar: string) => doPrato(q, id[prato]).lugares.find((l) => l.lugar === lugar)!.partes.map((p) => [p.lojaId, p.custo.ficha, p.custo.embalagem]);
      expect(custoEm('pequena', 'balcao')).toEqual([[centro, 750, 0], [norte, 1050, 0]]);
      expect(custoEm('pequena', 'cardapio')).toEqual([[centro, 750, 60], [norte, 1050, 60]]);
      expect(custoEm('marmita', 'ifood')).toEqual([[centro, 1000, 80], [norte, 1400, 80]]);
      expect(custoEm('fardo', 'balcao')).toEqual([[centro, 900, 0], [norte, 900, 0]]);
      expect(custoEm('digitado', 'balcao')).toEqual([[centro, 400, 0], [norte, 400, 0]]);
      expect(custoEm('combo', 'balcao')).toEqual([[centro, 1300, 0], [norte, 1700, 0]]);
      expect(custoEm('combo', 'cardapio')).toEqual([[centro, 1300, 80], [norte, 1700, 80]]);
      expect(custoEm('soNorte', 'balcao')).toEqual([[norte, 150, 0]]);
      expect(Object.fromEntries(['pequena', 'agua', 'digitado', 'combo'].map((p) => [p, doPrato(q, id[p]).fonte]))).toEqual({ pequena: 'ficha', agua: 'estoque', digitado: 'manual', combo: 'combo' });
    });

    it('o que falta aparece pelo nome do insumo, também dentro da receita que entra em outra; e nunca vale zero', async () => {
      const q = await ler(casa.t);
      const falta = Object.fromEntries(q.pratos.filter((p) => p.falta).map((p) => [p.linha.nome, [p.falta!.motivo, p.falta!.nomes]]));
      expect(falta).toEqual({
        'Massa ao molho': ['insumo', ['Tomate']], Sanduíche: ['insumo', ['Farinha']], 'Café com broa': ['insumo', ['Broa']], Cerveja: ['sem_ficha', []],
        'Ficha vazia': ['ficha_vazia', []], 'Combo sem custo': ['combo', ['Massa ao molho']], Brinde: ['zerado', []],
      });
      for (const p of q.pratos.filter((x) => x.falta)) expect([p.linha.nome, p.tipo, p.lugares, p.resumo]).toEqual([p.linha.nome, 'custo', [], null]);
      // A ficha vai pelo nome DELA, que é o que se procura em Fichas técnicas, e não pelo do prato.
      expect(Object.fromEntries(q.pratos.filter((p) => p.falta).map((p) => [p.linha.nome, p.falta!.ficha]))).toEqual({
        'Massa ao molho': 'Massa', Sanduíche: 'Sanduíche', 'Café com broa': 'Café com broa', 'Ficha vazia': 'Vazia', Cerveja: null, 'Combo sem custo': null, Brinde: null,
      });
    });

    it('a venda conta no prato, na loja e no lugar certos, e o que não entra na conta é dito', async () => {
      const q = await ler(casa.t);
      const vendeu = (prato: string) => doPrato(q, id[prato]).onde.filter((o) => o.vendeu > 0).map((o) => [o.lugar, o.vendeu]);
      expect([vendeu('agua'), vendeu('pequena'), vendeu('marmita')]).toEqual([[['balcao', 3]], [['balcao', 3]], [['ifood', 5]]]);
      expect(doPrato(q, id.pequena).lugares[0].partes.map((p) => [p.lojaId, p.vendeu])).toEqual([[centro, 2], [norte, 1]]);
      expect(q.fora.vendas).toEqual({ aplicativo: 13, variacao: 0, semLoja: 4, foraDoCardapio: 0 });
      // Na Centro: 15 em dinheiro, que não paga taxa, e 40 no débito a 2%. A Norte não disse a do crédito: vai a da maquininha.
      const pagamento = (loja: string) => q.taxas.find((t) => t.lojaId === loja)!.pagamento.balcao;
      expect(pagamento(centro)).toEqual({ pct: 1.45, de: 'vendas', semTaxa: [] });
      expect(pagamento(norte)).toEqual({ pct: q.taxas[1].maquininha, de: 'vendas', semTaxa: ['credito'] });
      expect(q.taxas.map((t) => t.salvas)).toEqual([false, false]);
    });

    it('com uma loja só à vista, o prato, a venda e o custo são os dela', async () => {
      const q = await ler(casa.t, [centro]);
      expect(q.pratos.map((p) => p.id)).not.toContain(id.soNorte);
      expect(doPrato(q, id.pequena).lugares[0].partes.map((p) => [p.lojaId, p.vendeu])).toEqual([[centro, 2]]);
      expect(q.taxas.map((t) => t.lojaId)).toEqual([centro]);
    });

    it('nenhuma empresa vê o prato nem a venda da outra', async () => {
      const [desta, daOutra] = [await ler(casa.t), await ler(d.t)];
      const [daqui, dela] = [new Set(desta.pratos.map((p) => p.linha.produtoId)), new Set(Object.values(d.id))];
      expect([...daqui].filter((p) => dela.has(p))).toEqual([]);
      expect(daOutra.pratos.every((p) => dela.has(p.linha.produtoId))).toBe(true);
      // Uma empresa com a loja da outra: nem prato nem venda dela aparece.
      const trocado = await quadros.ler(casa.t, await lojasDaEmpresa(b.db, d.t), HOJE_DO_DESENHO);
      expect(trocado.pratos.map((p) => p.linha.produtoId).filter((p) => dela.has(p))).toEqual([]);
      expect(trocado.fora.vendas.foraDoCardapio).toBe(0);
    });

    it('o cadastro lido aqui é o que as Fichas técnicas leem: mesma ficha, mesma porção e mesmo preço', async () => {
      const [aqui, la] = [await lerCadastro(b.db, casa.t), await lerPratos(b.db, casa.t, null)];
      const centavos = (v: number) => Math.round(v * 100);
      expect(la.length).toBeGreaterThan(8);
      for (const p of la) {
        const chave = p.variacaoId ? `${p.produtoId}:${p.variacaoId}` : p.produtoId;
        const x = aqui.find((l) => l.id === chave)!;
        expect([chave, x.nome, x.fichaId, x.itemId, x.fator, centavos(x.venda), centavos(x.cardapio ?? x.venda), x.lojaId]).toEqual([
          chave, p.nome, p.fichaId, p.itemId, p.fator, p.precoCentavos, p.cardapioCentavos, p.unidadeId,
        ]);
      }
    });

    it('a lista do que falta numa ficha só fica vazia quando a régua das Fichas técnicas a dá por completa', async () => {
      const estrutura = await carregarEstruturaDasFichas(b.db, casa.t);
      const [cadastro, combos] = [await lerCadastro(b.db, casa.t), await lerCombos(b.db, casa.t)];
      const porFicha = new Map<string, any[]>(estrutura.fichas.map((f: any) => [f.id, []]));
      for (const i of estrutura.ings) porFicha.get(i.fichaId)!.push(i);
      // Com o tomate e a farinha sem custo e, depois, com um de cada vez.
      const itens = estrutura.ings.filter((i: any) => i.itemId).map((i: any) => String(i.itemId));
      for (const semCusto of [[], itens, ...itens.map((i) => [i])]) {
        const custo = (item: string) => (semCusto.includes(item) ? 0 : 2);
        const mapa: Record<string, FichaCusto> = {};
        for (const f of estrutura.fichas) mapa[f.id] = fichaCustoDe(f, porFicha.get(f.id)!, estrutura.fichaDoItem, custo);
        const custos = custosDaLoja(estrutura, cadastro, combos, custo);
        for (const p of cadastro.filter((x) => x.fichaId && x.digitado === null))
          for (const canal of ['balcao', 'delivery'] as const) {
            const completa = fichaComCustoCompleto(p.fichaId!, mapa, canal, estrutura.mesmaEmbalagem);
            const falta = custos.falta(p, canal);
            expect([p.nome, canal, falta.motivo === 'zerado', !!custos.custo(p, canal)]).toEqual([p.nome, canal, completa, completa]);
            if (!completa && falta.motivo === 'insumo') expect(falta.nomes.length).toBeGreaterThan(0);
          }
      }
    });
  });
});
