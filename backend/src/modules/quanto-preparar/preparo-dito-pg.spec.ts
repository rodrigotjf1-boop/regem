import { randomUUID } from 'node:crypto';
import { pelaRota } from '../../common/pela-rota.teste-spec';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { HOJE } from './desenho-do-preparo.teste-spec';
import { abrirABancada, AGORA, as, recusado, servicosDo, URL_PG, type Bancada } from './preparo.semente.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A PESSOA DIZ E OS AJUSTES: quanto já tem, até que horas, o que houve num dia, a data que se manda contar, a folga e a hora da lista.
// Nada disso muda a venda nem a previsão que já saiu, e cada um só mexe no que é dele.
(URL_PG ? describe : describe.skip)('o que a pessoa diz do preparo', () => {
  jest.setTimeout(180_000);
  let b: Bancada;
  let s: ReturnType<typeof servicosDo>;
  const [ONTEM, AMANHA] = [somarDias(HOJE, -1), somarDias(HOJE, 1)];
  const todoDia = (q: number, n = 70): Record<string, number> => Object.fromEntries(Array.from({ length: n }, (_, k) => [somarDias(HOJE, -(k + 1)), q]));

  beforeAll(async () => {
    b = await abrirABancada('preparo_dito');
    s = servicosDo(b);
  });
  afterAll(() => b?.fechar());

  async function empresa() {
    const casa = await b.novaEmpresa(['Loja Um', 'Loja Dois']);
    const [um, dois] = casa.lojas;
    await casa.pedidos(um, todoDia(10));
    const carne = await casa.insumo('Carne moída', 1);
    await b.q("update item_estoque set unidade_medida = 'kg' where id = $1", [carne]);
    const pao = await casa.insumo('Pão', 1);
    const burger = await casa.preparado('Hambúrguer', { rende: 5, leva: { [carne]: 0.15 } });
    await casa.saiu(um, burger.item, todoDia(100));
    const dono = await casa.pessoa('Dona', 'presidente');
    const gerente = await casa.pessoa('Gerente', 'gerente', { unidade: um });
    const cozinha = await casa.pessoa('Cozinha', 'execucao', { unidade: um });
    const linha = async (agora = AGORA) => (await s.tela.lista(dono, um, agora)).itens.find((l) => l.item === burger.item)!;
    const conta = async (agora = AGORA) => s.contas.daLoja(casa.t, { id: um, nome: '', fuso: null, sozinha: false }, agora);
    return { casa, t: casa.t, um, dois, carne, pao, burger, dono, gerente, cozinha, linha, conta };
  }

  it('o que já tem: vale para hoje, desconta o que sair depois, e esquecer volta ao estoque', async () => {
    const { casa, t, um, burger, cozinha, linha } = await empresa();
    expect(await linha()).toMatchObject({ tem: null, fazer: 110 });
    const diz = (quanto: number | null) => s.dito.oQueTem(cozinha, um, { loja: um, item: burger.item, quanto }, AGORA);
    expect(await diz(30)).toEqual({ quanto: 30 });
    expect(await linha()).toMatchObject({ tem: 30, temDeQuem: 'pessoa', fazer: 80 });
    // Dez saíram depois que ela olhou: tem 20, e os dez já fazem parte do que devia sair hoje.
    await casa.saiu(um, burger.item, { [HOJE]: 10 }, { hora: '14:30' });
    expect(await linha(as(HOJE, '15:00'))).toMatchObject({ tem: 20, saiuHoje: 10, fazer: 80 });
    // No dia seguinte, o que ela viu ontem não vale mais.
    expect(await linha(as(AMANHA, '14:00'))).toMatchObject({ tem: null, temDeQuem: null });
    expect(await diz(null)).toEqual({ quanto: null });
    expect(await linha()).toMatchObject({ tem: null, temDeQuem: null });
    expect((await b.trilha(t, 'disse_o_que_ja_tem_pronto')).map((l) => l.detalhe)).toEqual([{ nome: 'Hambúrguer', quanto: 30 }, { nome: 'Hambúrguer', quanto: null }]);
    const errado = (o: object) => recusado(s.dito.oQueTem(cozinha, um, { loja: um, item: burger.item, quanto: 1, ...o }, AGORA));
    for (const o of [{ quanto: -1 }, { quanto: '3' }, { quanto: undefined }, { hora: '10:00' }]) expect(await errado(o)).toMatchObject({ status: 400 });
    expect(await errado({ item: randomUUID() })).toMatchObject({ code: 'ITEM_FORA_DA_LISTA' });
  });

  it('até que horas é da gestão; a folga e o pacote, só do presidente; só o que veio muda, e o igual não se grava', async () => {
    const { t, um, carne, pao, burger, dono, gerente, cozinha, linha } = await empresa();
    const muda = (u: any, o: object, item = burger.item) => s.dito.mudarItem(u, um, { loja: um, item, ...o });
    expect(await recusado(muda(cozinha, { prontoAte: '18:00' }))).toMatchObject({ status: 403, code: 'SO_A_GESTAO' });
    expect(await recusado(muda(gerente, { folga: 20 }))).toMatchObject({ status: 403, code: 'SO_PRESIDENTE' });
    expect(await recusado(muda(gerente, { pacote: 2 }, carne))).toMatchObject({ status: 403 });
    await muda(gerente, { prontoAte: '18:00' });
    await muda(dono, { folga: 20 });
    expect(await linha()).toMatchObject({ prontoAte: '18:00', folga: { pct: 20, soma: 20 }, fazer: 120 });
    await muda(gerente, { prontoAte: '18:00' });
    await muda(dono, { folga: null });
    expect(await linha()).toMatchObject({ prontoAte: '18:00', folga: { pct: 10 } });
    expect((await b.trilha(t, 'mudou_o_preparo_de_um_item')).map((l) => l.detalhe)).toEqual([
      { de: { prontoAte: null }, para: { prontoAte: '18:00' } }, { de: { folga: null }, para: { folga: 20 } }, { de: { folga: 20 }, para: { folga: null } },
    ]);
    // O pacote é do insumo que entra numa receita da loja: o hambúrguer leva 150 g, e amanhã devem sair 110.
    await muda(dono, { pacote: 2 }, carne);
    const [loja] = (await s.tela.lista(dono, um, AGORA)).lojas;
    expect(loja.freezer).toEqual([{ item: carne, nome: 'Carne moída', unidade: 'kg', pacotes: 9, pacote: 2, quanto: 18, tem: null }]);
    await s.dito.oQueTem(cozinha, um, { loja: um, item: carne, quanto: 3 }, AGORA);
    expect((await s.tela.lista(dono, um, AGORA)).lojas[0].freezer).toMatchObject([{ pacotes: 7, tem: 3 }]);
    expect(await recusado(muda(dono, { pacote: 12 }, pao))).toMatchObject({ status: 400, code: 'NAO_ENTRA_NO_PREPARO' });
    expect(await recusado(muda(dono, { prontoAte: '18:00' }, pao))).toMatchObject({ status: 404, code: 'ITEM_FORA_DA_LISTA' });
    for (const o of [{}, { prontoAte: '25:00' }, { folga: 51 }, { folga: 2.5 }, { pacote: 0 }, { nome: 'x' }]) expect(await recusado(muda(dono, o))).toMatchObject({ status: 400 });
  });

  it('"o que houve ontem?": o dia sai da conta dos próximos, a previsão que já saiu fica, e desfazer o devolve', async () => {
    const { casa, t, um, burger, dono, gerente, cozinha, conta } = await empresa();
    const anota = (u: any, o: object, agora = AGORA) => s.dito.anotar(u, um, { loja: um, dia: ONTEM, tipo: 'fora', motivo: 'Promoção', ...o }, agora);
    await casa.saiu(um, burger.item, { [ONTEM]: 700 });
    const daQuinta = async () => (await conta(as(somarDias(HOJE, 6), '14:00'))).itens[0].parecidos.find((p) => p.dia === ONTEM)!;
    expect(await daQuinta()).toMatchObject({ precisou: 800, fora: null });
    expect(await recusado(anota(cozinha, {}))).toMatchObject({ status: 403, code: 'SO_A_GESTAO' });
    const { id } = await anota(gerente, {});
    expect((await daQuinta()).fora).toEqual({ tipo: 'tirado', nome: 'Promoção' });
    expect((await s.tela.acertos(dono, um, AGORA)).lojas[0].motivo).toMatchObject({ id, motivo: 'Promoção' });
    // De novo, corrige a mesma linha.
    expect(await anota(dono, { motivo: 'Faltou outro produto' })).toEqual({ id });
    expect(await s.dito.desfazer(gerente, um, id)).toEqual({ ok: true });
    expect((await daQuinta()).fora).toBeNull();
    for (const x of [id, 'x', randomUUID()]) expect(await recusado(s.dito.desfazer(gerente, um, x))).toMatchObject({ status: 404, code: 'NAO_ACHEI' });
    expect((await b.trilha(t, 'contou_o_que_houve_no_dia')).map((l) => l.detalhe.motivo)).toEqual(['Promoção', 'Faltou outro produto']);
    expect(await b.trilha(t, 'desfez_o_que_houve_no_dia')).toHaveLength(1);
    // Hoje ainda não terminou; o de 61 dias atrás já não entra em conta nenhuma.
    for (const dia of [HOJE, AMANHA, somarDias(HOJE, -61)]) expect(await recusado(anota(gerente, { dia }))).toMatchObject({ status: 400, code: 'DIA_FORA_DO_PRAZO' });
    for (const o of [{ dia: '2027-02-30' }, { motivo: undefined }, { motivo: 'Porque sim' }, { item: burger.item }, { tipo: 'festa' }]) expect(await recusado(anota(gerente, o))).toMatchObject({ status: 400, code: 'CORPO_INVALIDO' });
  });

  it('"acabou antes de fechar": a pessoa diz a hora, e o dia passa a contar o que faltou', async () => {
    const { casa, um, burger, gerente, conta } = await empresa();
    const acabou = (o: object, agora = AGORA) => s.dito.anotar(gerente, um, { loja: um, dia: ONTEM, tipo: 'acabou', item: burger.item, hora: '11:00', ...o }, agora);
    // Nas outras quintas, metade dos pedidos chega depois das 12h: metade do dia já tinha saído às 12h30.
    await b.q(`update comanda set aberta_em = aberta_em + interval '3 hours', fechada_em = fechada_em + interval '3 hours'
                where tenant_id = $1 and id in (select id from (select id, row_number() over (partition by fechada_em order by id) as n from comanda where tenant_id = $1) x where n > 5)`, [casa.t]);
    await acabou({ hora: '12:30' });
    const daQuinta = (await conta(as(somarDias(HOJE, 6), '14:00'))).itens[0].parecidos.find((p) => p.dia === ONTEM)!;
    expect(daQuinta).toMatchObject({ saiu: 100, acabouAs: '12:30', parte: 0.5, precisou: 200 });
    expect(await recusado(acabou({ dia: HOJE, hora: '15:00' }))).toMatchObject({ code: 'HORA_NO_FUTURO' });
    // À 1h da manhã o dia ainda é o de hoje, e as 23h já passaram.
    await expect(acabou({ dia: HOJE, hora: '23:00' }, as(AMANHA, '01:00'))).resolves.toHaveProperty('id');
    for (const o of [{ item: undefined }, { hora: undefined }, { hora: '9h' }, { motivo: 'Promoção' }]) expect(await recusado(acabou(o))).toMatchObject({ status: 400 });
    expect(await recusado(acabou({ item: randomUUID() }))).toMatchObject({ code: 'ITEM_FORA_DA_LISTA' });
  });

  it('a data que a loja viveu uma vez só entra na conta se a pessoa mandar, e desfazer a tira', async () => {
    const { casa, um, dono, gerente } = await empresa();
    // No ano passado, a loja vendeu 30% a mais no Dia dos Namorados do que nas sextas de antes.
    await casa.pedidos(um, { ...Object.fromEntries(Array.from({ length: 8 }, (_, k) => [somarDias('2026-06-12', -7 * (k + 1)), 10])), '2026-06-12': 13 });
    const amanha = async () => (await s.tela.lista(dono, um, AGORA)).lojas[0].dataDeAmanha!;
    const conta = async () => (await s.contas.daLoja(casa.t, { id: um, nome: '', fuso: null, sozinha: false }, AGORA)).itens[0].amanha!.valor;
    expect(await amanha()).toMatchObject({ dia: AMANHA, nome: 'Dia dos Namorados', vezes: 1, vale: false, podeContar: true, mandou: null, exemplo: { nome: 'Hambúrguer', de: 100, para: 130 } });
    expect(await conta()).toBeCloseTo(100, 6);
    const { id } = await s.dito.anotar(gerente, um, { loja: um, dia: AMANHA, tipo: 'contar' }, AGORA);
    expect(await amanha()).toMatchObject({ vale: true, podeContar: false, mandou: id });
    expect(await conta()).toBeCloseTo(130, 6);
    expect(await s.dito.anotar(gerente, um, { loja: um, dia: AMANHA, tipo: 'contar' }, AGORA)).toEqual({ id });
    await s.dito.desfazer(gerente, um, id);
    expect([(await amanha()).mandou, await conta()]).toEqual([null, expect.closeTo(100, 6)]);
    // Com o ajuste desligado, contar a data não mudaria nada: a tela não oferece e a porta recusa.
    await s.ajustes.salvar(dono, { chuvaEDatas: false });
    expect(await amanha()).toMatchObject({ vezes: 1, vale: false, podeContar: false });
    expect(await recusado(s.dito.anotar(gerente, um, { loja: um, dia: AMANHA, tipo: 'contar' }, AGORA))).toMatchObject({ status: 409, code: 'DATA_SEM_CONTA' });
    await s.ajustes.salvar(dono, { chuvaEDatas: true });
    for (const dia of [HOJE, somarDias(HOJE, 2)]) expect(await recusado(s.dito.anotar(gerente, um, { loja: um, dia, tipo: 'contar' }, AGORA))).toMatchObject({ status: 409, code: 'DATA_SEM_CONTA' });
    expect(await recusado(s.dito.anotar(gerente, um, { loja: um, dia: AMANHA, tipo: 'contar', motivo: 'Promoção' }, AGORA))).toMatchObject({ code: 'CORPO_INVALIDO' });
  });

  it('os ajustes são do presidente: só o que veio muda, a folga de todos vence a de cada item, e a conta se refaz', async () => {
    const { t, um, carne, burger, dono, gerente, cozinha, linha } = await empresa();
    const deFabrica = { prontaAs: '14:00', chuvaEDatas: true, folga: null, freezer: true, gerenteRecebe: true, presidenteRecebe: 'semana' };
    expect(await s.ajustes.ler(gerente, um)).toEqual({
      valores: deFabrica, deFabrica, podeMudar: false, congelados: [{ id: um, nome: 'Loja Um', insumos: [{ item: carne, nome: 'Carne moída', unidade: 'kg', pacote: null }] }],
    });
    expect(await recusado(s.ajustes.ler(cozinha, um))).toMatchObject({ status: 403 });
    expect(await recusado(s.ajustes.salvar(gerente, { folga: 5 }))).toMatchObject({ status: 403, code: 'SO_PRESIDENTE' });
    await s.dito.mudarItem(dono, um, { loja: um, item: burger.item, folga: 20 });
    expect(await s.ajustes.salvar(dono, { folga: 15 })).toEqual({ valores: { ...deFabrica, folga: 15 } });
    expect((await linha()).folga).toMatchObject({ pct: 15 });
    // Dois presidentes, cada um com um ajuste: nenhum desfaz o do outro.
    await Promise.all([s.ajustes.salvar(dono, { prontaAs: '11:00' }), s.ajustes.salvar(dono, { chuvaEDatas: false })]);
    expect(await s.ajustes.salvar(dono, { folga: null })).toEqual({ valores: { ...deFabrica, prontaAs: '11:00', chuvaEDatas: false } });
    expect((await linha()).folga).toMatchObject({ pct: 20 });
    await s.ajustes.salvar(dono, { folga: null });
    expect(await b.trilha(t, 'mudou_ajustes_do_preparo')).toHaveLength(4);
    for (const o of [{}, { prontaAs: '12:00' }, { folga: 7 }, { freezer: 'sim' }, { freezer: null }, { gerenteRecebe: 'sim' }, { presidenteRecebe: 'tudo' }, { presidenteRecebe: null }, { avisos: true }]) expect(await recusado(s.ajustes.salvar(dono, o))).toMatchObject({ status: 400 });
  });

  it('"Quem recebe" é a regra de cada aviso: só muda o que a pessoa escolheu, e o que se mudou no Mister aparece aqui', async () => {
    const { t, um, dono } = await empresa();
    const regras = () => b.q(`select tipo, ligado, destinos from mister_aviso_regra where tenant_id = $1 order by tipo`, [t]);
    const recebem = async () => {
      const { gerenteRecebe, presidenteRecebe } = (await s.ajustes.ler(dono, um)).valores;
      return [gerenteRecebe, presidenteRecebe];
    };
    expect([await recebem(), await regras()]).toEqual([[true, 'semana'], []]);
    // Igual ao que já vale: nada se grava.
    await s.ajustes.salvar(dono, { gerenteRecebe: true, presidenteRecebe: 'semana' });
    expect(await regras()).toEqual([]);
    await s.ajustes.salvar(dono, { presidenteRecebe: 'lista', prontaAs: '16:00' });
    expect([await recebem(), await regras()]).toEqual([
      [true, 'lista'],
      [{ tipo: 'preparo_lista', ligado: true, destinos: ['gerente', 'presidente'] }, { tipo: 'preparo_semana', ligado: false, destinos: ['presidente'] }],
    ]);
    await Promise.all([s.ajustes.salvar(dono, { gerenteRecebe: false }), s.ajustes.salvar(dono, { presidenteRecebe: 'nada' })]);
    // Os do lixo vão junto: para o gerente, é uma escolha só.
    expect([await recebem(), (await regras()).map((r: any) => [r.tipo, r.ligado])]).toEqual([
      [false, 'nada'], ['lixo_sobrou', 'lixo_vence', 'preparo_lista', 'preparo_semana', 'preparo_vai_acabar'].map((x) => [x, false]),
    ]);
    // Ligado de novo só para um: o outro, que estava na lista guardada, não volta junto.
    await s.ajustes.salvar(dono, { presidenteRecebe: 'lista' });
    expect([await recebem(), (await regras()).find((r: any) => r.tipo === 'preparo_lista')]).toEqual([[false, 'lista'], { tipo: 'preparo_lista', ligado: true, destinos: ['presidente'] }]);
    // Mudado em Mister › Avisos e relatórios: a tela daqui lê a mesma regra, e o aviso que ela não mostra fica como está.
    await b.q(`update mister_aviso_regra set ligado = true, destinos = '{presidente}' where tenant_id = $1 and tipo in ('preparo_vai_acabar', 'preparo_semana')`, [t]);
    await s.ajustes.salvar(dono, { presidenteRecebe: 'semana' });
    expect([await recebem(), (await regras()).map((r: any) => [r.tipo, r.ligado, r.destinos])]).toEqual([
      [false, 'semana'],
      [['lixo_sobrou', false, ['gerente']], ['lixo_vence', false, ['gerente']], ['preparo_lista', false, ['presidente']], ['preparo_semana', true, ['presidente']], ['preparo_vai_acabar', true, ['presidente']]],
    ]);
    const trilha = await b.trilha(t, 'mudou_ajustes_do_preparo');
    expect(trilha.map((x: any) => x.detalhe ?? x)).toContainEqual({ de: { prontaAs: '14:00', presidenteRecebe: 'semana' }, para: { prontaAs: '16:00', presidenteRecebe: 'lista' } });
    expect(trilha).toHaveLength(5);
  });

  it('o gerente não mexe na outra loja, nem a outra empresa nesta', async () => {
    const [a, outra] = [await empresa(), await empresa()];
    const { id } = await s.dito.anotar(a.dono, a.um, { loja: a.um, dia: ONTEM, tipo: 'fora', motivo: 'Promoção' }, AGORA);
    const quem = [[{ ...a.gerente, unidadeId: a.dois }, a.um], [outra.dono, a.um], [outra.dono, 'todas']] as const;
    for (const [user, loja] of quem) {
      const pede = (metodo: string, o: object) => recusado(pelaRota(s.porta, metodo, { user, headers: { 'x-unidade-id': loja }, ...o }));
      const linha = { loja: a.um, item: a.burger.item };
      const recusas = [
        await pede('mudarItem', { body: { ...linha, prontoAte: '18:00' } }), await pede('oQueTem', { body: { ...linha, quanto: 1 } }), await pede('anotar', { body: { loja: a.um, dia: ONTEM, tipo: 'fora', motivo: 'Promoção' } }),
        await pede('desfazer', { params: { id } }), await pede('item', { query: linha }),
      ];
      for (const r of recusas) expect(['LOJA_NAO_ENCONTRADA', 'NAO_ACHEI', 'SEM_LOJA']).toContain(r.code);
    }
    expect(await b.q('select id from preparo_dia where tenant_id = any($1::uuid[])', [[a.t, outra.t]])).toEqual([{ id }]);
    expect(await b.q('select 1 from preparo_item where tenant_id = any($1::uuid[])', [[a.t, outra.t]])).toEqual([]);
  });
});
