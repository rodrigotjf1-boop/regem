import type { Loja } from '../compras-prontas/compras-prontas.comum';
import { exigirLojas } from '../compras-prontas/compras-prontas.comum';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { HOJE } from './desenho-do-preparo.teste-spec';
import { lerSaidas, lerTempos } from './preparo.leitura';
import { abrirABancada, AGORA, as, inserir, servicosDo, URL_PG, type Bancada, type Casa } from './preparo.semente.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A CONTA LÊ, caso por caso, no Postgres: quais vendas contam, em que dia elas caem, o que já tem pronto e o que é de cada loja.
(URL_PG ? describe : describe.skip)('as leituras do quanto preparar', () => {
  jest.setTimeout(180_000);
  let b: Bancada;
  let s: ReturnType<typeof servicosDo>;
  const sexta = (k: number) => somarDias(HOJE, -7 * k);
  const sextas = (q: number, n = 8): Record<string, number> => Object.fromEntries(Array.from({ length: n }, (_, k) => [sexta(k + 1), q]));
  const todoDia = (q: number, n = 70): Record<string, number> => Object.fromEntries(Array.from({ length: n }, (_, k) => [somarDias(HOJE, -(k + 1)), q]));
  /** A empresa, as lojas dela como o servidor as lê, e a conta refeita do zero a cada pergunta. */
  async function empresa(lojas: string[] = ['Loja Um', 'Loja Dois']) {
    const casa = await b.novaEmpresa(lojas);
    const dono = await casa.pessoa('Dono', 'presidente');
    const lidas = await exigirLojas(b.db, dono, null);
    const loja = (k = 0): Loja => lidas.find((l) => l.id === casa.lojas[k])!;
    const conta = async (item: string, k = 0, agora = AGORA) => {
      await b.q('delete from preparo_loja where tenant_id = $1', [casa.t]);
      return (await s.contas.daLoja(casa.t, loja(k), agora)).itens.find((i) => i.id === item);
    };
    const linha = async (item: string, k = 0, agora = AGORA) => (await s.tela.lista(dono, casa.lojas[k], agora)).itens.find((i) => i.item === item);
    return { casa, dono, loja, conta, linha };
  }
  const saidas = async (casa: Casa, loja: Loja, item: string) => Object.fromEntries((await lerSaidas(b.db, casa.t, loja, [item], somarDias(HOJE, -20), HOJE)).get(item) ?? []);

  beforeAll(async () => {
    b = await abrirABancada('preparo_leitura');
    s = servicosDo(b);
  });
  afterAll(() => b?.fechar());

  it('conta a venda no dia de trabalho; a cancelada, a perda e o que virou outra receita não contam', async () => {
    const { casa, loja } = await empresa();
    const [um] = casa.lojas;
    const { item } = await casa.preparado('Hambúrguer');
    const cancelada = await casa.venda(um, sexta(1), [], { comanda: 'cancelada' });
    await casa.saiu(um, item, { [sexta(1)]: 10 });
    await casa.saiu(um, item, { [sexta(1)]: 7 }, { comanda: cancelada });
    await casa.saiu(um, item, { [sexta(1)]: 3 }, { ref: 'desperdicio' });
    await casa.saiu(um, item, { [sexta(1)]: 5 }, { ref: 'producao' });
    // A da 1h da manhã é da noite de ontem; a das 6h já é do dia novo.
    await casa.saiu(um, item, { [somarDias(sexta(1), 1)]: 2 }, { hora: '01:00' });
    await casa.saiu(um, item, { [somarDias(sexta(1), 1)]: 4 }, { hora: '06:00' });
    // A baixa que o Regem refez dias depois, de madrugada, já traz o dia certo.
    await casa.saiu(um, item, { [somarDias(sexta(1), 4)]: 1 }, { hora: '01:00', diaDoBanco: sexta(1) });
    expect(await saidas(casa, loja(), item)).toEqual({ [sexta(1)]: 13, [somarDias(sexta(1), 1)]: 4 });
  });

  it('o que saiu numa loja não aparece na outra; sem loja, só vale na empresa de uma loja só', async () => {
    const duas = await empresa();
    const { item } = await duas.casa.preparado('Molho', { unidade: 'kg' });
    await duas.casa.saiu(duas.casa.lojas[0], item, sextas(10));
    await duas.casa.saiu(null, item, sextas(90));
    expect((await duas.conta(item))!.previsao!.media).toBe(10);
    expect(await duas.conta(item, 1)).toBeUndefined();
    const uma = await empresa(['A única']);
    const dela = await uma.casa.preparado('Molho', { unidade: 'kg' });
    await uma.casa.saiu(uma.casa.lojas[0], dela.item, sextas(10));
    await uma.casa.saiu(null, dela.item, sextas(90));
    expect((await uma.conta(dela.item))!.previsao!.media).toBe(100);
    // O item cadastrado só para a outra loja não é daqui.
    const so = await duas.casa.preparado('Só da Dois', { loja: duas.casa.lojas[1] });
    await duas.casa.saiu(duas.casa.lojas[0], so.item, sextas(5));
    expect(await duas.conta(so.item)).toBeUndefined();
  });

  it('só entra o que a loja faz e guarda: o insumo comprado e a ficha apagada ficam de fora', async () => {
    const { casa, conta } = await empresa();
    const [um] = casa.lojas;
    const comprado = await casa.insumo('Queijo', 30);
    const apagada = await casa.preparado('Receita antiga');
    await b.q('update ficha_tecnica set deleted_at = now() where id = $1', [apagada.ficha]);
    for (const i of [comprado, apagada.item]) await casa.saiu(um, i, sextas(10));
    expect([await conta(comprado), await conta(apagada.item)]).toEqual([undefined, undefined]);
    // A receita que rende em porções não daria entrada num item em kg: a conta aparece, e a quantidade da ordem, não.
    const outra = await casa.preparado('Feijão', { unidade: 'kg', rende: 20, rendeEm: 'porção' });
    await casa.saiu(um, outra.item, sextas(10));
    expect(await conta(outra.item)).toMatchObject({ passo: null, previsao: { media: 10 } });
  });

  it('item novo: "ainda não dá", quantas vezes viu e quando vale', async () => {
    const { casa, linha, dono } = await empresa();
    const [um] = casa.lojas;
    const { item } = await casa.preparado('Costela', { unidade: 'kg' });
    await casa.pedidos(um, todoDia(5));
    await casa.saiu(um, item, { [sexta(1)]: 9, [sexta(2)]: 8, [somarDias(HOJE, -2)]: 4 });
    expect(await linha(item)).toMatchObject({ situacao: 'cedo', fazer: null, deveSair: null, comecarAs: null, falta: { vistos: 2, faltam: 1, valeEm: somarDias(HOJE, 7) } });
    const [l] = (await s.tela.lista(dono, um, AGORA)).lojas;
    expect([l.nova, l.semItens]).toEqual([true, false]);
    // Nada se grava para um dia sem conta.
    expect(await b.q('select 1 from preparo_previsao where tenant_id = $1', [casa.t])).toEqual([]);
  });

  it('a receita mudada ontem não reescreve o que já saiu; o item que só entra pela receita segue a de hoje, e a gaveta diz', async () => {
    const { casa, dono, conta } = await empresa();
    const [um] = casa.lojas;
    const burger = await casa.preparado('Hambúrguer');
    const molho = await casa.preparado('Molho', { unidade: 'kg', rende: 5 });
    const lanche = await casa.ficha('Lanche', [{ nome: 'hambúrguer', item: burger.item, quantidade: 1 }, { nome: 'molho', sub: molho.ficha, quantidade: 0.05 }]);
    const prato = await casa.prato({ nome: 'Lanche', ficha: lanche, venda: 30 });
    for (const dia of Object.keys(sextas(1))) {
      const comanda = await casa.venda(um, dia, [{ prato, quantidade: 40, preco: 30 }]);
      await casa.saiu(um, burger.item, { [dia]: 40 }, { comanda });
    }
    const media = async () => [(await conta(burger.item))!.previsao!.media, (await conta(molho.item))!.previsao!.media];
    expect(await media()).toEqual([40, 2]);
    await b.q('update ficha_ingrediente set quantidade = quantidade * 2 where ficha_id = $1', [lanche]);
    expect(await media()).toEqual([40, 4]);
    const gaveta = async (item: string) => s.tela.item(dono, um, { loja: um, item }, AGORA);
    expect([(await gaveta(burger.item)).pelaReceita, (await gaveta(molho.item)).pelaReceita]).toEqual([false, true]);
    expect((await gaveta(molho.item)).quemUsa).toEqual([{ nome: 'Lanche', quanto: 0.1 }]);
  });

  it('pela receita: a variação, o combo, a parte que só vai na entrega e a venda que não conta', async () => {
    const { casa, loja, conta } = await empresa();
    const [um, dois] = casa.lojas;
    const molho = await casa.preparado('Molho', { unidade: 'kg', rende: 5 });
    const ficha = await casa.ficha('Porção', [{ nome: 'molho', sub: molho.ficha, quantidade: 0.1 }, { nome: 'pote', sub: molho.ficha, quantidade: 0.02, so: 'delivery' }]);
    const porcao = await casa.prato({ nome: 'Porção', ficha, venda: 20 });
    const grande = await inserir(b.q, 'produto_variacao', { tenant_id: casa.t, produto_id: porcao, nome: 'Grande', preco_venda: 30, fator_ficha: 2 });
    const combo = await casa.prato({ nome: 'Combo', venda: 50, mais: { tipo: 'combo' } });
    await inserir(b.q, 'produto_combo_item', { tenant_id: casa.t, combo_produto_id: combo, componente_produto_id: porcao, quantidade: 3 });
    const vende = (dia: string, itens: any[], o = {}, onde = um) => casa.venda(onde, dia, itens.map((i) => ({ quantidade: 10, preco: 20, ...i })), o);
    await vende(sexta(1), [{ prato: porcao }]);
    await vende(sexta(1), [{ prato: porcao, variacao: grande }]);
    await vende(sexta(2), [{ prato: combo }]);
    await vende(sexta(3), [{ prato: porcao }], { canal: 'ifood' });
    // O estorno, a comanda aberta e a outra loja.
    await vende(sexta(3), [{ prato: porcao }], { comanda: 'cancelada' });
    await vende(sexta(3), [{ prato: porcao }], { comanda: 'aberta' });
    await vende(sexta(3), [{ prato: porcao }], {}, dois);
    const i = (await conta(molho.item))!;
    expect(i.pelaReceita).toBe(true);
    expect(i.parecidos.slice(0, 3).map((p) => [p.dia, p.saiu])).toEqual([[sexta(1), 3], [sexta(2), 3], [sexta(3), 1.2]]);
    expect(await lerTempos(b.db, casa.t, loja(), [], HOJE)).toEqual(new Map());
  });

  it('o dia em que a loja não abriu não é zero, e a loja que avisou que não abre hoje não tem lista', async () => {
    const { casa, dono, conta } = await empresa();
    const [um] = casa.lojas;
    const { item } = await casa.preparado('Hambúrguer');
    const semA = (dias: Record<string, number>) => Object.fromEntries(Object.entries(dias).filter(([d]) => d !== sexta(3)));
    await casa.pedidos(um, semA(todoDia(20)));
    await casa.saiu(um, item, semA(sextas(100)));
    const i = (await conta(item))!;
    expect([i.previsao!.n, i.previsao!.media, i.parecidos.find((p) => p.dia === sexta(3))!.fora]).toEqual([7, 100, { tipo: 'fechada', nome: 'A loja não abriu' }]);
    const especial = await inserir(b.q, 'horario_especial', { tenant_id: casa.t, unidade_id: um, data: HOJE, nome: 'Obra', funcionamento: 'fechada' });
    await b.q('delete from preparo_loja where tenant_id = $1', [casa.t]);
    const lista = await s.tela.lista(dono, um, AGORA);
    expect([lista.lojas[0].fechada, lista.itens]).toEqual(['avisou', []]);
    expect(await b.q('select 1 from preparo_previsao where tenant_id = $1', [casa.t])).toEqual([]);
    await b.q('delete from horario_especial where id = $1', [especial]);
  });

  it('a previsão de hoje fica como foi feita: nem a venda que chega depois, nem a de hoje a refazem', async () => {
    const { casa, dono, conta } = await empresa();
    const [um] = casa.lojas;
    const { item } = await casa.preparado('Hambúrguer');
    await casa.pedidos(um, todoDia(20));
    await casa.saiu(um, item, todoDia(100));
    const gravada = async () => b.q('select previsto::float8 as previsto, dias, versao, gravada_em from preparo_previsao where tenant_id = $1 and dia = $2', [casa.t, HOJE]);
    await s.tela.lista(dono, um, AGORA);
    const primeira = await gravada();
    expect(primeira).toEqual([expect.objectContaining({ previsto: 100, dias: 8 })]);
    // De hoje, 900: a conta de hoje não muda. A que faltava da sexta passada muda a conta, e não o que já estava gravado.
    await casa.pedidos(um, { [HOJE]: 5 });
    await casa.saiu(um, item, { [HOJE]: 900 }, { hora: '13:00' });
    expect((await conta(item))!.previsao!.valor).toBe(100);
    await casa.saiu(um, item, { [sexta(1)]: 80 });
    expect((await conta(item))!.previsao!.valor).toBe(110);
    await s.tela.lista(dono, um, as(HOJE, '18:00'));
    expect(await gravada()).toEqual(primeira);
    // Amanhã, o previsto de hoje é o que se gravou, e o real é o que saiu.
    const ultimos = (await conta(item, 0, as(somarDias(HOJE, 1), '14:00')))!.ultimos;
    expect(ultimos.find((d) => d.dia === HOJE)).toMatchObject({ previsto: 100, precisou: 900, gravada: true });
  });

  it('o que já tem: o saldo sem o que venceu; sem estoque controlado, "não sei"', async () => {
    const { casa, linha } = await empresa();
    const [um, dois] = casa.lojas;
    const [com, sem] = [await casa.preparado('Hambúrguer'), await casa.preparado('Batata')];
    for (const { item } of [com, sem]) await casa.saiu(um, item, sextas(100));
    expect(await linha(sem.item)).toMatchObject({ tem: null, temDeQuem: null, fazer: 110 });
    await casa.conta(um, com.item, 40);
    const lote = (l: Record<string, unknown>) => inserir(b.q, 'lote', { tenant_id: casa.t, item_id: com.item, unidade_id: um, ...l });
    const vencido = await lote({ quantidade: 25, validade: somarDias(HOJE, -1) });
    await lote({ quantidade: 90, validade: HOJE });
    await lote({ quantidade: 90, validade: somarDias(HOJE, -1), unidade_id: dois });
    expect(await linha(com.item)).toMatchObject({ tem: 15, temDeQuem: 'estoque', fazer: 95 });
    // Do vencido, dez já tinham saído.
    await inserir(b.q, 'movimento_lote', { tenant_id: casa.t, movimento_id: vencido, lote_id: vencido, quantidade: 10 });
    expect(await linha(com.item)).toMatchObject({ tem: 25, fazer: 85 });
  });

  it('a hora de começar sai das ordens que a loja mediu, e a esquecida aberta não mede', async () => {
    const { casa, conta } = await empresa();
    const [um, dois] = casa.lojas;
    const { item, ficha } = await casa.preparado('Hambúrguer', { rende: 10 });
    await casa.saiu(um, item, sextas(100));
    await casa.feita(um, ficha, 50, 40);
    await casa.feita(um, ficha, 100, 60);
    await casa.feita(um, ficha, 100, 60 * 13);
    await casa.feita(um, ficha, 100, 900, { status: 'cancelada' });
    await casa.feita(um, ficha, 2, 30, { unidade: 'porção' });
    await casa.feita(dois, ficha, 100, 5);
    expect((await conta(item))!.tempo).toBeNull();
    await casa.feita(um, ficha, 150, 80);
    expect((await conta(item))!.tempo).toEqual({ base: expect.closeTo(20, 6), cada: expect.closeTo(0.4, 6), ordens: 3 });
  });

  it('a outra empresa não vê nada daqui', async () => {
    const [a, outra] = [await empresa(), await empresa()];
    const { item } = await a.casa.preparado('Hambúrguer');
    await a.casa.saiu(a.casa.lojas[0], item, sextas(100));
    expect((await s.tela.lista(outra.dono, null, AGORA)).itens).toEqual([]);
    await expect(s.tela.lista(outra.dono, a.casa.lojas[0], AGORA)).rejects.toMatchObject({ response: { code: 'LOJA_NAO_ENCONTRADA' } });
    await expect(s.tela.item(outra.dono, null, { loja: a.casa.lojas[0], item }, AGORA)).rejects.toMatchObject({ status: 404 });
    await expect(s.tela.item(outra.dono, null, { loja: outra.casa.lojas[0], item }, AGORA)).rejects.toMatchObject({ response: { code: 'ITEM_FORA_DA_LISTA' } });
  });
});
