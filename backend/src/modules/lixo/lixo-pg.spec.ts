import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { ModuloService } from '../modulo/modulo.service';
import { diaDaSemana, somarDias } from '../perfil-cliente/calendario-regra';
import { HOJE as HOJE_DO_PREPARO } from '../quanto-preparar/desenho-do-preparo.teste-spec';
import { HOJE, NA_TELA, type Coisa } from './desenho-do-lixo.teste-spec';
import { abrirABancada, AGORA, anotar, as, inserir, lote, produzido, recusado, semearOLixo, servicosDo, URL_PG, type Bancada, type Casa } from './lixo.semente.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE VAI PARA O LIXO, num Postgres de verdade: o desenho aprovado, o total que é o de Estoque › Desperdício, a mudança em teste, o que vence antes de
// ser usado e o que a lista do preparo respeita. Nenhuma resposta diz quem anotou.
(URL_PG ? describe : describe.skip)('o que vai para o lixo', () => {
  jest.setTimeout(180_000);
  let b: Bancada;
  let s: ReturnType<typeof servicosDo>;

  beforeAll(async () => {
    b = await abrirABancada('lixo');
    s = servicosDo(b);
  });
  afterEach(() => void (process.env.QUANTO_PREPARAR = '1'));
  afterAll(() => b?.fechar());

  const diasAtras = (n: number): string => somarDias(HOJE, -n);
  async function empresa() {
    const casa = await b.novaEmpresa(['Loja Um', 'Loja Dois']);
    const [um, dois] = casa.lojas;
    return {
      casa, t: casa.t, um, dois, dono: await casa.pessoa('Dono', 'presidente'), gerente: await casa.pessoa('Gerente da Um', 'gerente', { unidade: um }),
      cozinheiro: await casa.pessoa('Zuleide da Cozinha', 'execucao', { unidade: um }),
    };
  }
  const oDesenho = () => semearOLixo(b);
  const chaveDe = (d: Awaited<ReturnType<typeof oDesenho>>, item: string | null) => Object.entries(d.de).find(([, id]) => id === item)?.[0];
  /** A conta que a tela de Estoque › Desperdício faz com as linhas que recebe. */
  const comoNoDesperdicio = async (u: AuthUser, loja: string | null, inicio: string, fim: string) =>
    Math.round((await s.desperdicio.findAll(u, loja, { inicio, fim })).reduce((n, l) => n + Number(l.quantidade ?? 0) * Number(l.custoUnitario ?? 0), 0) * 100);

  it('dá o que o dono aprovou no protótipo: o total, os motivos, os dias em branco e a lista na mesma ordem', async () => {
    expect(HOJE).toBe(HOJE_DO_PREPARO);
    const d = await oDesenho();
    const r = await s.lixo.tela(d.dono, null, AGORA);
    expect([r.periodo.de, r.periodo.ate, r.total.centavos, r.total.motivos.map((m) => [m.motivo, m.vezes, m.centavos])]).toEqual(['2027-06-01', '2027-06-10', NA_TELA.total, NA_TELA.motivos.map((m) => [...m])]);
    expect(r.semRegistro).toEqual([{ loja: d.dois, dias: NA_TELA.semRegistroNaNorte, dito: `Loja Norte: ${NA_TELA.semRegistroNaNorte} dias sem nenhuma anotação. Isso não quer dizer que não teve lixo.` }]);
    expect(r.linhas.map((l) => [chaveDe(d, l.item), l.loja === d.um ? 'c' : 'n', l.quanto, l.vezes, l.motivo, l.centavos, l.situacao])).toEqual(NA_TELA.lista.map((l) => [...l]));
    expect(r.linhas[1].repete).toBe('Toda terça, 3 seguidas. Sobra do dia.');
    expect(r.emTeste).toEqual([expect.objectContaining({ id: d.mudanca, nome: 'Brownie', menos: 4, ficou: false, terminou: false })]);
    expect((await s.lixo.tela(d.dono, d.dois, AGORA)).total.centavos).toBe(NA_TELA.totalDaNorte);
    // O total é o da tela de Estoque › Desperdício no mesmo período, em cada loja e em todas.
    for (const loja of [null, d.um, d.dois]) expect((await s.lixo.tela(d.dono, loja, AGORA)).total.centavos).toBe(await comoNoDesperdicio(d.dono, loja, '2027-06-01', '2027-06-10'));
  });

  it('o total continua o do Desperdício com fração de centavo, sem custo, sem item e sem loja', async () => {
    const { casa, um, dois, dono } = await empresa();
    const item = await casa.insumo('Queijo', 1);
    for (const [k, [quanto, custo]] of ([[0.333, 7.777], [1.111, 3.333], [0.015, 0.33], [2.5, null], [4, 0], [7, 0.005]] as const).entries()) await anotar(b, casa, k % 2 ? um : dois, diasAtras(k + 1), { item, quanto, custo, unidade: 'un' });
    await anotar(b, casa, um, diasAtras(2), { quanto: 3, custo: 1.115 });
    await anotar(b, casa, null, diasAtras(3), { item, quanto: 1.7, custo: 2.221, unidade: 'un' });
    await anotar(b, casa, um, diasAtras(1), { quanto: null, custo: 9 });
    const daqui = await s.lixo.tela(dono, null, AGORA);
    expect(daqui.total.centavos).toBe(await comoNoDesperdicio(dono, null, '2027-06-01', '2027-06-10'));
    expect(daqui.total).toMatchObject({ vezes: 9, semValor: 3 });
    for (const loja of [um, dois]) expect((await s.lixo.tela(dono, loja, AGORA)).total.centavos).toBe(await comoNoDesperdicio(dono, loja, '2027-06-01', '2027-06-10'));
    expect(daqui.linhas.filter((l) => l.item === null)).toEqual([expect.objectContaining({ nome: 'Anotado sem o produto', vezes: 2, situacao: 'solto' })]);
  });

  it('ninguém anotou: a tela diz quantos dias ficaram em branco, e o "não sobrou nada" não é um deles', async () => {
    const { casa, um, gerente } = await empresa();
    // A loja abriu de terça a domingo: a segunda fechada não conta como dia sem anotação.
    await casa.pedidos(um, Object.fromEntries(Array.from({ length: 10 }, (_, k) => diasAtras(k + 1)).filter((d) => diaDaSemana(d) !== 1).map((d) => [d, 3])));
    expect((await s.lixo.tela(gerente, um, AGORA)).semRegistro).toEqual([{ loja: um, dias: 9, dito: '9 dias sem nenhuma anotação. Isso não quer dizer que não teve lixo.' }]);
    await s.sobra.nadaSobrou(gerente, um, { loja: um, dia: diasAtras(1) }, as(HOJE, '01:00'));
    const r = await s.lixo.tela(gerente, um, AGORA);
    expect([r.total.vezes, r.linhas, r.semRegistro[0].dias]).toEqual([0, [], 8]);
  });

  it('nenhuma resposta diz quem anotou, nem para o presidente; e os reais só saem para quem vê os valores', async () => {
    const d = await oDesenho();
    await lote(b, d.casa, d.um, d.de.frango, 12, somarDias(HOJE, 1));
    const tudo = async (u: AuthUser, loja: string | null, lj: string) =>
      JSON.stringify([
        await s.lixo.tela(u, loja, AGORA), await s.vencendo.tela(u, loja, AGORA),
        ...(await Promise.all((lj === d.um ? ['alface', 'brownie', 'burger'] : ['molho', 'batata']).map((k) => s.lixo.item(u, loja, { loja: lj, item: d.de[k as Coisa] }, AGORA)))),
      ]);
    for (const texto of [await tudo(d.dono, null, d.um), await tudo(d.dono, d.dois, d.dois), await tudo(d.gerente, d.um, d.um)]) {
      expect(texto).not.toMatch(/zuleide/i);
      expect(texto).not.toContain(d.cozinheiro.colaboradorId!);
      expect(texto).not.toMatch(/"(registrado|respondido|pedido|por|quem|colaborador)\w*":/i);
    }
    const semValores = JSON.parse(await tudo(d.gerente, d.um, d.um));
    const reais: unknown[] = [];
    JSON.stringify(semValores, (k, v) => (/centavos/i.test(k) && reais.push(v), v));
    expect([reais.length > 20, reais.every((v) => v === null)]).toEqual([true, true]);
    // O gerente só alcança a loja dele, também pela gaveta.
    expect(await recusado(s.lixo.item(d.gerente, d.um, { loja: d.dois, item: d.de.molho }, AGORA))).toMatchObject({ status: 404, code: 'LOJA_NAO_ENCONTRADA' });
    expect(semValores[0].lojas).toEqual([{ id: d.um, nome: 'Loja Centro' }]);
    expect(await recusado(s.lixo.tela(d.cozinheiro, d.um, AGORA))).toMatchObject({ status: 403 });
  });

  // ─── A mudança ─────────────────────────────────────────────────────────────

  /** Um item que a loja faz, que sobra toda terça há 3 semanas: fez 12 kg em cada uma. */
  async function queSobra(e: { casa: Casa; um: string }, nome = 'Molho da casa') {
    const i = await e.casa.preparado(nome, { unidade: 'kg', rende: 0.5, custo: 14.8 });
    const tercas = [1, 2, 3].map((k) => diasAtras(3 + 7 * (k - 1)));
    for (const [k, dia] of tercas.entries()) {
      await anotar(b, e.casa, e.um, dia, { item: i.item, quanto: [1.8, 2.1, 1.9][k], custo: 14.8, unidade: 'kg', motivo: 'Outro', origem: 'sobra_do_dia' });
      await produzido(b, e.casa, e.um, i.item, dia, 12);
    }
    return { ...i, tercas };
  }

  it('a gaveta diz o que se repete, o que o Regem acha e a mudança; testar grava uma vez, com quem decidiu na trilha', async () => {
    const e = await empresa();
    const { item } = await queSobra(e);
    const g = await s.lixo.item(e.dono, null, { loja: e.um, item }, AGORA);
    const datas = ['2027-06-15', '2027-06-22', '2027-06-29'];
    expect(g).toMatchObject({
      topo: 'Sobra toda terça, há 3 semanas.', situacao: 'repete', acho: ['A loja faz 12 kg toda terça. Pela conta, na terça, bastavam 10,1 kg.'], mudanca: null,
      proposta: { menos: 1.5, fazia: 12, diaSemana: 2, datas, dita: 'Fazer 1,5 kg a menos nas próximas 3 terças: 15/06, 22/06 e 29/06.', evitaCentavos: 8880 },
    });
    expect(g.semanas.map((x) => x.quanto)).toEqual([1.9, 2.1, 1.8]);
    const corpo = { loja: e.um, item, menos: 1.5 };
    // A proposta que mudou volta com a de agora, e nada é gravado.
    expect(await recusado(s.acoes.testar(e.gerente, e.um, { ...corpo, menos: 2 }, AGORA))).toMatchObject({ status: 409, code: 'A_CONTA_MUDOU', details: { menos: 1.5, datas } });
    const r = await Promise.all([s.acoes.testar(e.gerente, e.um, corpo, AGORA), s.acoes.testar(e.gerente, e.um, corpo, AGORA)]);
    expect([r[0].id === r[1].id, r[0].datas]).toEqual([true, datas]);
    expect(await s.acoes.testar(e.dono, null, corpo, AGORA)).toEqual({ id: r[0].id, datas, menos: 1.5, repetida: true });
    expect(await b.q('select count(*)::int as n from lixo_mudanca where tenant_id = $1', [e.t])).toEqual([{ n: 1 }]);
    const t = await s.lixo.tela(e.gerente, e.um, AGORA);
    expect([t.linhas[0].situacao, t.emTeste[0]]).toEqual(['testa', expect.objectContaining({ menos: 1.5, datas: 0, desde: '2027-06-15', ate: '2027-06-29' })]);
    expect((await b.trilha(e.t, 'testou_fazer_menos'))[0]).toMatchObject({ actor_id: e.gerente.colaboradorId, detalhe: { item: 'Molho da casa', menos: 1.5 } });
  });

  it('a mudança é um teto na lista do preparo, só nas datas do teste; "voltar" tira, e quem decidiu depois é avisado', async () => {
    const e = await empresa();
    const { item } = await queSobra(e);
    // Nas terças sai muito: a conta pediria mais do que os 12 que a loja fazia.
    await e.casa.saiu(e.um, item, Object.fromEntries(Array.from({ length: 70 }, (_, k) => [diasAtras(k + 1), 14 + (k % 2)])));
    await e.casa.pedidos(e.um, Object.fromEntries(Array.from({ length: 70 }, (_, k) => [diasAtras(k + 1), 5])));
    const linha = async (agora: Date) => (await s.preparo.tela.lista(e.dono, e.um, agora)).itens.find((l) => l.item === item)!;
    const [terca, quarta] = [as('2027-06-15', '10:00'), as('2027-06-16', '10:00')];
    const livre = (await linha(terca)).fazer!;
    expect(livre).toBeGreaterThan(12);
    const { id } = await s.acoes.testar(e.gerente, e.um, { loja: e.um, item, menos: 1.5 }, AGORA);
    expect(await linha(terca)).toMatchObject({ fazer: 10.5, freio: { tipo: 'teste', teto: 10.5, menos: 1.5, ficou: false } });
    const noOutroDia = await linha(quarta);
    expect([noOutroDia.fazer! > 12, noOutroDia.freio]).toEqual([true, undefined]);
    const versao = (await s.lixo.tela(e.gerente, e.um, AGORA)).emTeste[0].versao;
    expect(await s.acoes.decidir(e.gerente, e.um, id, { fim: 'ficou', versao })).toEqual({ fim: 'ficou', repetida: false });
    expect(await s.acoes.decidir(e.gerente, e.um, id, { fim: 'ficou', versao })).toEqual({ fim: 'ficou', repetida: true });
    // Depois do fim do teste, a que ficou continua valendo nas terças.
    expect(await linha(as('2027-07-13', '10:00'))).toMatchObject({ freio: { ficou: true } });
    expect(await recusado(s.acoes.decidir(e.dono, e.um, id, { fim: 'voltou', versao }))).toMatchObject({ status: 409, code: 'JA_DECIDIDA' });
    const [ficou] = (await s.lixo.tela(e.dono, e.um, AGORA)).ficaram;
    expect(await s.acoes.decidir(e.dono, e.um, id, { fim: 'voltou', versao: ficou.versao })).toMatchObject({ repetida: false });
    expect([(await linha(terca)).fazer, (await linha(terca)).freio]).toEqual([livre, undefined]);
    // De outra loja, ou um id que não existe: não há o que decidir.
    const daOutra = await e.casa.pessoa('Gerente da Dois', 'gerente', { unidade: e.dois });
    expect(await recusado(s.acoes.decidir(daOutra, e.dois, id, { fim: 'voltou', versao: 1 }))).toMatchObject({ status: 404 });
    for (const x of [randomUUID(), 'nada']) expect(await recusado(s.acoes.decidir(e.dono, null, x, { fim: 'voltou', versao: 1 }))).toMatchObject({ status: 404, code: 'NAO_ENCONTRADA' });
  });

  it('"valeu a mudança?" compara as mesmas datas, conta se faltou, e o dia sem anotação se diz', async () => {
    const e = await empresa();
    const { item } = await e.casa.preparado('Brownie', { custo: 3.9 });
    const segundas = [1, 2, 3, 4].map((k) => somarDias('2027-06-07', -7 * (k - 1)));
    for (const [dia, quanto] of [[segundas[3], 4], [segundas[2], 5], [segundas[1], 1]] as const) await anotar(b, e.casa, e.um, dia, { item, quanto, custo: 3.9, unidade: 'un' });
    await inserir(b.q, 'lixo_mudanca', { tenant_id: e.t, unidade_id: e.um, item_id: item, tipo: 'teste', situacao: 'teste', menos: 4, fazia: 20, dia_semana: 1, desde: segundas[1], ate: '2027-06-14' });
    await inserir(b.q, 'preparo_dia', { tenant_id: e.t, unidade_id: e.um, item_id: item, dia: segundas[0], tipo: 'acabou', motivo: 'Acabou', hora: '20:40', sabido_em: segundas[0] });
    const [v] = (await s.lixo.tela(e.dono, e.um, AGORA)).emTeste;
    expect(v).toMatchObject({ datas: 2, somaAntes: 9, somaDepois: 1, centavos: 3120, faltou: 1, semRegistro: 1, terminou: false });
    expect(v.depois).toEqual([{ dia: segundas[1], quanto: 1, semRegistro: false, faltou: false }, { dia: segundas[0], quanto: 0, semRegistro: true, faltou: true }]);
  });

  it('só propõe onde fazer menos resolve: nem no que se compra, nem no que queimou', async () => {
    const e = await empresa();
    const alface = await e.casa.insumo('Alface', 8.9);
    const { item: burger } = await e.casa.preparado('Hambúrguer', { custo: 4 });
    for (const k of [2, 9, 16]) {
      await anotar(b, e.casa, e.um, diasAtras(k), { item: alface, quanto: 2, motivo: 'Validade' });
      await anotar(b, e.casa, e.um, diasAtras(k), { item: burger, quanto: 5, motivo: 'Preparo' });
    }
    const [a, h] = [await s.lixo.item(e.dono, e.um, { loja: e.um, item: alface }, AGORA), await s.lixo.item(e.dono, e.um, { loja: e.um, item: burger }, AGORA)];
    expect([a.proposta, a.podeMudarPedido, h.proposta, h.podeMudarPedido]).toEqual([null, true, null, false]);
    expect(await recusado(s.acoes.testar(e.dono, e.um, { loja: e.um, item: alface, menos: 1 }, AGORA))).toMatchObject({ status: 400, code: 'SEM_PROPOSTA' });
    expect(await recusado(s.lixo.item(e.dono, e.um, { loja: e.um, item: randomUUID() }, AGORA))).toMatchObject({ status: 404, code: 'ITEM_FORA_DA_LISTA' });
  });

  it('"já sei o motivo" cala o item por 30 dias, e o texto fica só na tela', async () => {
    const e = await empresa();
    const { item } = await queSobra(e);
    const corpo = { loja: e.um, item, texto: '  O freezer   parou de gelar ' };
    expect(await s.acoes.seiOMotivo(e.gerente, e.um, corpo, AGORA)).toEqual({ ate: '2027-07-11' });
    await s.acoes.seiOMotivo(e.gerente, e.um, corpo, AGORA);
    expect(await b.q('select texto, tipo, situacao from lixo_mudanca where tenant_id = $1', [e.t])).toEqual([{ texto: 'O freezer parou de gelar', tipo: 'motivo', situacao: 'sabe' }]);
    expect((await s.lixo.tela(e.dono, e.um, AGORA)).linhas[0]).toMatchObject({ situacao: 'repete', sabeAte: '2027-07-11' });
    expect((await s.lixo.item(e.dono, e.um, { loja: e.um, item }, AGORA)).sabe).toEqual({ ate: '2027-07-11', texto: 'O freezer parou de gelar' });
    expect(JSON.stringify(await b.trilha(e.t, 'disse_o_motivo_do_lixo'))).not.toContain('freezer');
    expect((await s.lixo.tela(e.dono, e.um, as('2027-07-12', '12:00'))).linhas.every((l) => l.sabeAte === null)).toBe(true);
  });

  // ─── O que vence antes de ser usado ────────────────────────────────────────

  async function comLote() {
    const e = await empresa();
    const frango = (await e.casa.preparado('Filé de frango marinado', { unidade: 'kg', rende: 0.5, custo: 23.9 })).item;
    const queijo = await e.casa.insumo('Queijo', 30);
    await b.q('update item_estoque set custo_medio = 23.9 where id = $1', [frango]);
    // Saem 4 kg de frango por dia, e 1 de queijo: em dois dias (hoje e amanhã) usam-se 8 e 2.
    for (const [item, q] of [[frango, 4], [queijo, 1]] as const) await e.casa.saiu(e.um, item, Object.fromEntries(Array.from({ length: 56 }, (_, k) => [diasAtras(k + 1), q])));
    await e.casa.pedidos(e.um, Object.fromEntries(Array.from({ length: 70 }, (_, k) => [diasAtras(k + 1), 5])));
    return { ...e, frango, queijo };
  }

  it('o lote que vence logo e não deve ser usado até lá, pelo ritmo da loja; o vencido fica fora', async () => {
    const e = await comLote();
    const [f, q] = [await lote(b, e.casa, e.um, e.frango, 12, somarDias(HOJE, 1), { codigo: 'F-20' }), await lote(b, e.casa, e.um, e.queijo, 5, somarDias(HOJE, 2))];
    const [folgado] = [await lote(b, e.casa, e.um, await e.casa.insumo('Alface', 9), 3, somarDias(HOJE, 1))];
    await lote(b, e.casa, e.um, e.frango, 7, diasAtras(1));
    await lote(b, e.casa, e.um, e.queijo, 50, somarDias(HOJE, 9));
    const r = await s.vencendo.tela(e.dono, e.um, AGORA);
    expect(r).toMatchObject({ dias: 2, doar: true, falharam: [] });
    const por = new Map(r.lotes.map((l) => [l.id, l]));
    expect([...por.keys()].sort()).toEqual([f, q, folgado].sort());
    // Com o previsto da lista do preparo (4 por dia), devem sobrar perto de 4 dos 12.
    expect(por.get(f)).toMatchObject({ nome: 'Filé de frango marinado', codigo: 'F-20', faltam: 1, resta: 12, preparado: true, primeiro: false, naoPreparar: false });
    expect(por.get(f)!.sobra).toBeCloseTo(4, 0);
    expect(por.get(f)!.centavos).toBe(Math.round(por.get(f)!.sobra! * 2390));
    expect(por.get(q)).toMatchObject({ sobra: 2, faltam: 2, preparado: false, centavos: 6000 });
    // Sem custo no cadastro, o valor é "não sei", e nunca R$ 0,00.
    await b.q('update item_estoque set custo_medio = 0 where id = $1', [e.frango]);
    expect((await s.vencendo.tela(e.dono, e.um, AGORA)).lotes.find((l) => l.id === f)).toMatchObject({ resta: 12, centavos: null });
    // Sem ritmo conhecido, a resposta é "não sei".
    expect(por.get(folgado)).toMatchObject({ sobra: null, centavos: null });
    expect((await s.vencendo.tela(e.gerente, e.um, AGORA)).lotes.every((l) => l.centavos === null)).toBe(true);
    // O que já saiu hoje não se desconta de novo.
    await e.casa.saiu(e.um, e.queijo, { [HOJE]: 1 }, { hora: '12:00' });
    expect((await s.vencendo.tela(e.dono, e.um, AGORA)).lotes.find((l) => l.id === q)!.sobra).toBe(3);
  });

  it('"usar primeiro" grava o lote e avisa a cozinha uma vez só; com a marca, a lista do preparo para de pedir o item', async () => {
    const e = await comLote();
    const f = await lote(b, e.casa, e.um, e.frango, 2, somarDias(HOJE, 1), { codigo: 'F-20' });
    const linha = async () => (await s.preparo.tela.lista(e.dono, e.um, AGORA)).itens.find((l) => l.item === e.frango)!;
    const antes = await linha();
    expect([antes.fazer! > 0, antes.freio]).toEqual([true, undefined]);
    s.recados.length = 0;
    const corpo = { loja: e.um, lote: f, naoPreparar: true, vale: true };
    const r = await Promise.all([s.acoes.usarPrimeiro(e.gerente, e.um, corpo, AGORA), s.acoes.usarPrimeiro(e.gerente, e.um, corpo, AGORA)]);
    expect(r.map((x) => x.repetida).sort()).toEqual([false, true]);
    expect(r.every((x) => x.vale && x.avisou)).toBe(true);
    const avisos = await b.q('select titulo, detalhe, fica, entregar_na_loja, unidade_id as loja, tipo from alerta_kds where tenant_id = $1', [e.t]);
    expect(avisos).toEqual([{
      titulo: 'Use primeiro: Filé de frango marinado', detalhe: 'Lote F-20. Restam 2 kg, até 12/06. Não preparar mais enquanto ele não acabar.', fica: true, entregar_na_loja: true, loja: e.um, tipo: 'loja',
    }]);
    expect(s.recados).toHaveLength(1);
    expect(await linha()).toMatchObject({ fazer: 0, freio: { tipo: 'lote', codigo: 'F-20', resta: 2 } });
    expect((await s.vencendo.tela(e.dono, e.um, AGORA)).lotes.find((l) => l.id === f)).toBeUndefined();
    // Voltar atrás não manda recado novo, e a lista volta a pedir.
    expect(await s.acoes.usarPrimeiro(e.gerente, e.um, { ...corpo, naoPreparar: false, vale: false }, AGORA)).toEqual({ vale: false, avisou: false, repetida: false });
    expect([(await linha()).fazer, s.recados.length]).toEqual([antes.fazer, 1]);
    // O lote que acaba solta o item sozinho.
    await s.acoes.usarPrimeiro(e.gerente, e.um, corpo, AGORA);
    await b.q('update lote set esgotado = true where id = $1', [f]);
    expect((await linha()).freio).toBeUndefined();
    expect(await recusado(s.acoes.usarPrimeiro(e.gerente, e.um, corpo, AGORA))).toMatchObject({ status: 409, code: 'LOTE_ACABOU' });
  });

  it('o vencido não se usa primeiro, nem o lote de outra loja; e "não preparar mais" só vale no que a loja faz', async () => {
    const e = await comLote();
    const [vencido, daOutra, doQueijo] = [await lote(b, e.casa, e.um, e.frango, 2, diasAtras(1)), await lote(b, e.casa, e.dois, e.frango, 2, somarDias(HOJE, 1)), await lote(b, e.casa, e.um, e.queijo, 4, somarDias(HOJE, 1))];
    const pedir = (o: Record<string, unknown>) => recusado(s.acoes.usarPrimeiro(e.gerente, e.um, { loja: e.um, naoPreparar: false, vale: true, ...o }, AGORA));
    expect(await pedir({ lote: vencido })).toMatchObject({ status: 400, code: 'VENCIDO' });
    expect(await pedir({ lote: daOutra })).toMatchObject({ status: 409, code: 'LOTE_ACABOU' });
    expect(await pedir({ lote: doQueijo, naoPreparar: true })).toMatchObject({ status: 400, code: 'NAO_PREPARA' });
    expect(await pedir({ lote: doQueijo, loja: e.dois })).toMatchObject({ status: 404 });
    expect(await b.q('select 1 from lote_primeiro where tenant_id = $1', [e.t])).toEqual([]);
  });

  it('uma loja que falha não esconde as outras, e a tela diz qual foi', async () => {
    const e = await comLote();
    await lote(b, e.casa, e.um, e.queijo, 9, somarDias(HOJE, 1));
    const daLoja = s.vencendo.daLoja.bind(s.vencendo);
    const espia = jest.spyOn(s.vencendo, 'daLoja').mockImplementation((t, l, d, a) => (l.id === e.dois ? Promise.reject(new Error('caiu')) : daLoja(t, l, d, a)));
    const r = await s.vencendo.tela(e.dono, null, AGORA);
    espia.mockRestore();
    expect([r.falharam, r.lotes.map((l) => l.loja)]).toEqual([[{ id: e.dois, nome: 'Loja Dois' }], [e.um]]);
  });

  it('"prato do dia" mostra os pratos à venda que levam o item, do que leva mais ao que leva menos', async () => {
    const e = await comLote();
    for (const [nome, quanto] of [['Frango crocante', 0.14], ['Salada com frango', 0.12]] as const) await e.casa.prato({ nome, venda: 30, ficha: await e.casa.ficha(nome, [{ nome: 'frango', item: e.frango, quantidade: quanto }]) });
    const r = await s.vencendo.pratos(e.gerente, e.um, { loja: e.um, item: e.frango });
    expect([r.nome, r.unidade, r.pratos.map((p: any) => p.nome)]).toEqual(['Filé de frango marinado', 'kg', ['Frango crocante', 'Salada com frango']]);
    // A tela abre o produto em Cadastros pelo id.
    expect(r.pratos.every((p: any) => /^[0-9a-f-]{36}$/.test(p.produto))).toBe(true);
  });

  // ─── A lista de amanhã e os ajustes ────────────────────────────────────────

  it('o que foi guardado ontem com etiqueta conta como o que já tem, no item sem saldo no estoque', async () => {
    const e = await empresa();
    const { item } = await e.casa.preparado('Arroz', { unidade: 'kg', rende: 0.5, validade: 2 });
    await e.casa.saiu(e.um, item, Object.fromEntries(Array.from({ length: 70 }, (_, k) => [diasAtras(k + 1), 10])));
    await e.casa.pedidos(e.um, Object.fromEntries(Array.from({ length: 70 }, (_, k) => [diasAtras(k + 1), 5])));
    const linha = async () => (await s.preparo.tela.lista(e.dono, e.um, AGORA)).itens.find((l) => l.item === item)!;
    const antes = await linha();
    expect(antes.tem).toBeNull();
    await s.sobra.responder(e.gerente, e.um, { loja: e.um, dia: diasAtras(1), item, fim: 'guardado', quanto: 3 }, as(HOJE, '01:00'));
    const depois = await linha();
    expect([depois.tem, depois.temDeQuem, antes.fazer! - depois.fazer!]).toEqual([3, 'guardado', 3]);
  });

  it('os ajustes são do presidente, mudam só o que veio e ficam na trilha; iguais, nada se grava', async () => {
    const e = await empresa();
    expect(await s.ajustes.ler(e.gerente)).toEqual({ valores: { perguntar: true, diasAntes: 2, doar: true, naLoja: false }, deFabrica: { perguntar: true, diasAntes: 2, doar: true, naLoja: false }, podeMudar: false });
    expect(await recusado(s.ajustes.salvar(e.gerente, { doar: false }))).toMatchObject({ status: 403 });
    await Promise.all([s.ajustes.salvar(e.dono, { diasAntes: 3 }), s.ajustes.salvar(e.dono, { naLoja: true })]);
    expect((await s.ajustes.ler(e.dono)).valores).toEqual({ perguntar: true, diasAntes: 3, doar: true, naLoja: true });
    await s.ajustes.salvar(e.dono, { diasAntes: 3 });
    expect((await b.trilha(e.t, 'mudou_ajustes_do_lixo')).map((x) => x.detalhe.para).sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)))).toEqual([{ diasAntes: 3 }, { naLoja: true }]);
    for (const c of [{}, { diasAntes: 4 }, { perguntar: 'sim' }, { avisar: true }]) expect(await recusado(s.ajustes.salvar(e.dono, c))).toMatchObject({ status: 400, code: 'CORPO_INVALIDO' });
  });

  it('o menu e a tela só ganham as partes com a chave, para quem tem a permissão; na loja, com o ajuste que desceu', async () => {
    const e = await empresa();
    const modulos = new ModuloService(b.db, undefined as any);
    const marcas = async (u: AuthUser) => {
      const r: Record<string, boolean> = await modulos.meus(u);
      return [r.o_lixo, r.sobra_do_dia];
    };
    const com = { ...e.gerente, permissoes: { desperdicio: true } } as AuthUser;
    const daCozinha = { ...e.cozinheiro, permissoes: { desperdicio: true } } as AuthUser;
    const sem = { ...e.gerente, permissoes: { desperdicio: false } } as AuthUser;
    expect([await marcas(e.dono), await marcas(com), await marcas(daCozinha), await marcas(sem)]).toEqual([[true, true], [true, true], [undefined, true], [undefined, undefined]]);
    delete process.env.QUANTO_PREPARAR;
    await s.ajustes.salvar(e.dono, { naLoja: true }).catch(() => undefined);
    expect([await marcas(e.dono), await marcas(com)]).toEqual([[undefined, undefined], [undefined, undefined]]);
    process.env.EDGE_MODE = 'true';
    try {
      expect(await marcas(com)).toEqual([undefined, undefined]);
      await inserir(b.q, 'lixo_ajuste', { id: e.t, tenant_id: e.t, na_loja: true });
      expect([await marcas(com), await marcas(daCozinha)]).toEqual([[undefined, true], [undefined, true]]);
    } finally {
      delete process.env.EDGE_MODE;
    }
  });

  it('com a chave desligada, nada daqui existe, e a lista do preparo não muda', async () => {
    const e = await empresa();
    const { item } = await queSobra(e);
    delete process.env.QUANTO_PREPARAR;
    for (const p of [
      () => s.lixo.tela(e.dono, null, AGORA), () => s.lixo.item(e.dono, null, { loja: e.um, item }, AGORA), () => s.vencendo.tela(e.dono, null, AGORA), () => s.vencendo.pratos(e.dono, null, { loja: e.um, item }),
      () => s.acoes.testar(e.dono, null, { loja: e.um, item, menos: 1.5 }, AGORA), () => s.acoes.decidir(e.dono, null, randomUUID(), { fim: 'ficou', versao: 1 }), () => s.acoes.seiOMotivo(e.dono, null, { loja: e.um, item, texto: 'abc' }, AGORA),
      () => s.acoes.usarPrimeiro(e.dono, null, { loja: e.um, lote: randomUUID(), naoPreparar: false, vale: true }, AGORA), () => s.ajustes.ler(e.dono), () => s.ajustes.salvar(e.dono, { doar: false }),
    ])
      expect(await recusado(p())).toMatchObject({ status: 404 });
    expect(await b.q('select 1 from lixo_mudanca where tenant_id = $1 union all select 1 from lixo_ajuste where tenant_id = $1', [e.t])).toEqual([]);
  });
});
