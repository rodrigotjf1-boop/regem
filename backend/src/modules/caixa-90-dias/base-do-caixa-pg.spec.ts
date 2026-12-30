import { randomUUID } from 'node:crypto';
import { somarDias } from '../../common/data';
import { URL_PG } from '../contas-a-pagar/contas-pg.teste-spec';
import { garantirDeTodoMes } from '../contas-a-pagar/contas.comum';
import type { LidoDoCaixa } from './base-do-caixa.service';
import { AGORA, montarCaixa } from './caixa-pg.teste-spec';
import { AJUSTE_DE_FABRICA } from './caixa.regras';
import { BASE, HOJE, NA_HORA, SALDO, SALDO_EM, SALDO_NO_FIM, SEMANAS, TAXAS } from './desenho.teste-spec';
import { oQueResolve, prever, type BaseDoCaixa } from './e-se';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DO BANCO À CONTA (CX-2 a CX-4) — o caixa dos próximos dias com os serviços e as leituras de verdade. O que se prova aqui é o que as contas puras
// não veem: de onde vem cada número, o que fica fora e o que não pode contar duas vezes.

(URL_PG ? describe : describe.skip)('o caixa dos próximos dias, lido do banco', () => {
  const caixa = montarCaixa('base_do_caixa');
  beforeAll(() => caixa.subir(), 180_000);
  afterAll(() => caixa.descer(), 60_000);

  /** Uma loja só, com venda no Pix todos os dias e o extrato de ontem. */
  const comum = async (o: { vende?: number; saldo?: number } = {}) => {
    const e = await caixa.empresa({ umaLojaSo: true });
    await caixa.semanas(e, e.centro, 'pix', Array<number>(7).fill(o.vende ?? 100_000));
    await caixa.extrato(e, e.centro, { saldo: o.saldo ?? SALDO });
    return e;
  };
  const saidas = (r: LidoDoCaixa, ate = '2027-02-12'): [string, string, number, string][] =>
    (r.base?.saidas ?? []).filter((s) => s.dia <= ate).sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : a.nome < b.nome ? -1 : 1)).map((s) => [s.dia, s.nome, s.centavos, s.deOnde]);
  const entraNo = (r: LidoDoCaixa, dia: string): number => (r.base?.entra.get(dia) ?? []).reduce((s, p) => s + p.centavos, 0);

  it('do banco à tela, as semanas, o dia mais baixo e as saídas são os do desenho, no centavo', async () => {
    const e = await caixa.doDesenho();
    const r = await caixa.ler(e);
    expect(r).toMatchObject({ hoje: HOJE, ate: '2027-04-29', faltam: [], saldo: { de: 'extrato', centavos: SALDO, em: SALDO_EM } });

    const p = prever(r.base!);
    expect(p.semanas.map((s) => [s.id, s.menor.centavos, s.situacao])).toEqual(SEMANAS);
    expect(p.dias[p.dias.length - 1].saldoCentavos).toBe(SALDO_NO_FIM);
    expect(p.menor).toEqual({ dia: '2027-02-09', centavos: -518_100 });
    // As saídas são as do desenho puro: o mesmo dia, o mesmo custo, a mesma resposta.
    const saidasDe = (b: BaseDoCaixa) => oQueResolve(b, prever(b), TAXAS)!.opcoes.map((o) => [o.chave, o.pior, o.custoCentavos, o.resolve, o.mudancas.map((m) => [m.alvo.dia, m.para, m.centavos])]);
    expect(saidasDe(r.base!)).toEqual(saidasDe(BASE));

    // A que já é conta sai pela conta, com o vencimento dela; as próximas, pelo costume, e sempre como previsão.
    const bebida = r.base!.saidas.filter((s) => s.nome === 'Bebida e mercearia' || s.nome === 'Recebimento 2027-01-28');
    expect(bebida.slice(0, 2).map((s) => [s.dia, s.deOnde, s.previsao])).toEqual([['2027-01-29', 'lancada', false], ['2027-02-05', 'costume', true]]);
    expect(r.fracos.filter((f) => f.lojaId === e.praia).map((f) => [f.dia, f.nome, f.peso])).toEqual([
      ['2027-02-07', 'Carnaval', 0.9], ['2027-02-08', 'Carnaval', 0.8], ['2027-02-09', 'Carnaval', 0.7], ['2027-02-10', 'Carnaval', 0.9],
    ]);
  });

  it('a venda cancelada, a aberta e a de outra empresa não entram na média', async () => {
    const e = await comum();
    const outra = await comum({ vende: 900_000 });
    const terca = '2027-02-02';
    const antes = await caixa.ler(e);
    expect(entraNo(antes, terca)).toBe(100_000);
    for (const status of ['cancelada', 'aberta']) await caixa.vendas(e, e.centro, [{ dia: '2027-01-26', forma: 'pix', centavos: 800_000 }], status);
    await caixa.titulo(outra, outra.centro, 'Conta da outra empresa', 5_000_000, terca);
    const r = await caixa.ler(e);
    expect(entraNo(r, terca)).toBe(100_000);
    expect(saidas(r)).toEqual([]);
    expect(saidas(await caixa.ler(outra))).toEqual([[terca, 'Conta da outra empresa', 5_000_000, 'lancada']]);
  });

  it('o extrato velho ou com um pedaço faltando não começa a conta, e diz até quando vai', async () => {
    const velho = await caixa.empresa({ umaLojaSo: true });
    await caixa.semanas(velho, velho.centro, 'pix', NA_HORA);
    await caixa.extrato(velho, velho.centro, { em: '2027-01-26' });
    expect(await caixa.ler(velho)).toMatchObject({ base: null, faltam: [{ oQue: 'saldo', texto: 'O último extrato é de terça, 26/01.' }] });

    const comFalha = await caixa.empresa({ umaLojaSo: true });
    await caixa.semanas(comFalha, comFalha.centro, 'pix', NA_HORA);
    await caixa.extrato(comFalha, comFalha.centro, { ate: '2027-01-15', em: '2027-01-15' });
    await caixa.extrato(comFalha, comFalha.centro, { de: '2027-01-20' });
    const r = await caixa.ler(comFalha);
    expect(r.base).toBeNull();
    expect(r.faltam.map((f) => f.texto)).toEqual(['O extrato vai até 17/01: faltam os dias 18/01 a 19/01.']);

    const semNada = await caixa.empresa({ umaLojaSo: true });
    await caixa.semanas(semNada, semNada.centro, 'pix', NA_HORA);
    expect((await caixa.ler(semNada)).faltam.map((f) => f.texto)).toEqual(['Ainda não há extrato do banco.']);
  });

  it('o saldo que a pessoa disse vale até o próximo extrato, e o extrato vence', async () => {
    const e = await caixa.empresa({ umaLojaSo: true });
    await caixa.semanas(e, e.centro, 'pix', NA_HORA);
    await caixa.extrato(e, e.centro, { em: '2027-01-26', quando: '2027-01-27T09:00:00-03:00' });
    const digitado = { centavos: 3_000_000, dia: HOJE, quando: new Date(`${HOJE}T10:00:00-03:00`), quem: 'Paulo' };
    const dito = await caixa.ler(e, { digitado });
    expect(dito).toMatchObject({ faltam: [], saldo: { de: 'digitado', centavos: 3_000_000, em: HOJE, avisos: ['O último extrato é de terça, 26/01.'] } });
    // O saldo já é o de hoje, com a venda de hoje dentro.
    expect(prever(dito.base!).dias[0]).toMatchObject({ entraCentavos: 0, saldoCentavos: 3_000_000 });
    await caixa.extrato(e, e.centro, { quando: `${HOJE}T11:00:00-03:00` });
    expect((await caixa.ler(e, { digitado })).saldo).toMatchObject({ de: 'extrato', centavos: SALDO });
  });

  it('a compra que já é conta sai uma vez só, pela conta; a que o dono disse que já pagou, nenhuma', async () => {
    const e = await comum();
    const carne = await caixa.todaSemana(e, e.centro, 'Carne', 2, 820_000);
    await caixa.todaSemana(e, e.centro, 'Padaria', 1, 40_000);
    expect(saidas(await caixa.ler(e), '2027-02-09')).toEqual([
      ['2027-02-01', 'Padaria', 40_000, 'costume'], ['2027-02-02', 'Carne', 820_000, 'costume'], ['2027-02-08', 'Padaria', 40_000, 'costume'], ['2027-02-09', 'Carne', 820_000, 'costume'],
    ]);
    // Uma pelo cadastro do fornecedor; a outra, digitada com o nome dele. A que vence na segunda de Carnaval sai na quarta: não há banco antes.
    await caixa.titulo(e, e.centro, 'Boleto do frigorífico', 910_000, '2027-02-03', { fornecedorId: carne });
    await caixa.titulo(e, null, 'Padaria, pão da semana', 45_000, '2027-02-08');
    const r = await caixa.ler(e);
    expect(saidas(r, '2027-02-10')).toEqual([
      ['2027-02-01', 'Padaria', 40_000, 'costume'], ['2027-02-03', 'Boleto do frigorífico', 910_000, 'lancada'], ['2027-02-09', 'Carne', 820_000, 'costume'],
      ['2027-02-10', 'Padaria, pão da semana', 45_000, 'lancada'],
    ]);
    // Desligado o costume, só o que já é conta.
    const semCostume = await caixa.ler(e, { ajuste: { ...AJUSTE_DE_FABRICA, costume: false } });
    expect(saidas(semCostume, '2027-02-10').map((s) => s[3])).toEqual(['lancada', 'lancada']);
  });

  it('a entrega sem conta vale pelas linhas da nota, e o prazo é o do vencimento dela', async () => {
    const e = await comum();
    const gas = await caixa.fornecedor(e, { nome: 'Gás e carvão' });
    for (const dia of ['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26']) await caixa.entrega(e, e.centro, gas, dia, 60_000, { semConta: true, vence: somarDias(dia, 7) });
    expect(saidas(await caixa.ler(e), '2027-02-16')).toEqual([['2027-02-10', 'Gás e carvão', 60_000, 'costume'], ['2027-02-16', 'Gás e carvão', 60_000, 'costume']]);
  });

  it('o pedido que ainda não chegou toma o lugar da compra de costume daquela semana', async () => {
    const e = await comum();
    const carne = await caixa.todaSemana(e, e.centro, 'Carne', 2, 820_000);
    const lista = (dia: string, custo: number, status = 'aberta') => caixa.q(
      `with l as (insert into compra_lista (tenant_id, unidade_id, nome, fornecedor_id, data_recebimento, status) values ($1, $2, 'Pedido', $3, $4, $5) returning id),
            i as (insert into item_estoque (tenant_id, nome) values ($1, $6) returning id)
       insert into compra_item (tenant_id, lista_id, item_id, quantidade, custo_unitario) select $1, l.id, i.id, 10, $7 from l, i`,
      [e.t, e.centro, carne, dia, status, `Peça ${randomUUID().slice(0, 8)}`, custo],
    );
    await lista('2027-02-02', 930);
    // O que atrasou um dia ainda deve chegar; o de dezembro ninguém fechou, o recebido já virou conta, e o cancelado não vem.
    await lista('2027-01-28', 100);
    await lista('2026-12-20', 500);
    await lista('2027-02-04', 700, 'recebida');
    await lista('2027-02-05', 300, 'cancelada');
    expect(saidas(await caixa.ler(e), '2027-02-09')).toEqual([
      [HOJE, 'Carne', 100_000, 'pedido'], ['2027-02-02', 'Carne', 930_000, 'pedido'], ['2027-02-09', 'Carne', 820_000, 'costume'],
    ]);
  });

  it('o gasto do caixa que se repete é previsto; a sangria guardada não é gasto, e a compra pelo caixa fica fora, dita', async () => {
    const e = await comum();
    const tipo = async (nome: string, grupo: string, gasto: boolean): Promise<string> =>
      (await caixa.q(`insert into tipo_sangria (id, tenant_id, nome, grupo, conta_como_gasto) values ($1, $2, $3, $4, $5) returning id::text as id`, [randomUUID(), e.t, nome, grupo, gasto]))[0].id;
    const sai = (dia: string, categoria: string, reais: number, tipoId: string | null = null) =>
      caixa.q(`insert into lancamento_caixa (tenant_id, unidade_id, tipo, valor, data, categoria, forma, tipo_sangria_id) values ($1, $2, 'saida', $3, $4, $5, 'dinheiro', $6)`, [e.t, e.centro, reais, dia, categoria, tipoId]);
    const [lixo, cofre, feira] = [await tipo('Lixo', 'Serviços', true), await tipo('Cofre', '', false), await tipo('Feira', 'Compras', true)];
    for (const sabado of ['2027-01-09', '2027-01-16', '2027-01-23']) {
      await sai(sabado, 'pagamento_entregador', 180);
      await sai(sabado, 'sangria', 50, lixo);
      await sai(sabado, 'sangria', 2_000, cofre);
      await sai(sabado, 'sangria', 300, feira);
      await sai(sabado, 'sangria', 70);
    }
    // Já saiu hoje, em dinheiro, e o saldo de ontem não sabe.
    await sai(HOJE, 'pagamento_entregador', 90);
    const r = await caixa.ler(e);
    expect(saidas(r, '2027-02-06')).toEqual([
      [HOJE, 'Pagar entregador', 9_000, 'caixa'], ['2027-01-30', 'Lixo', 5_000, 'caixa'], ['2027-01-30', 'Pagar entregador', 18_000, 'caixa'],
      ['2027-02-06', 'Lixo', 5_000, 'caixa'], ['2027-02-06', 'Pagar entregador', 18_000, 'caixa'],
    ]);
    expect(r.base!.saidas.find((s) => s.dia === HOJE)).toMatchObject({ paga: true, previsao: false });
    expect(r.avisos.join('\n')).toContain('A compra paga com o dinheiro do caixa ficou fora do costume');
  });

  it('a conta de todo mês que ainda não chegou vem pelo último valor; a que espera a conferência, pelo dela; a segurada fica fora, dita', async () => {
    const e = await comum();
    await garantirDeTodoMes(caixa.db, e.t, null);
    const luz = (await caixa.q(`select id::text as id from conta_todo_mes where tenant_id = $1 and tipo = 'luz'`, [e.t]))[0].id;
    await caixa.titulo(e, e.centro, 'Conta de luz de dezembro', 70_000, '2026-12-15', { categoria: 'luz', pagaEm: '2026-12-15' });
    await caixa.titulo(e, e.centro, 'Conta de luz', 71_200, '2027-01-18', { categoria: 'luz', pagaEm: '2027-01-18' });
    await caixa.titulo(e, e.centro, 'Água de dezembro', 30_000, '2026-12-20', { categoria: 'água', pagaEm: '2026-12-20' });
    const emConferencia = (situacao: string, centavos: number, vence: string, todoMes: string | null) => caixa.q(
      `insert into conta_pagar (tenant_id, unidade_id, situacao, origem, quem, descricao, valor_centavos, vencimento, todo_mes_id) values ($1, $2, $3, 'foto', 'Empresa de teste', 'Conta', $4, $5, $6)`,
      [e.t, e.centro, situacao, centavos, vence, todoMes]);
    await emConferencia('conferir', 74_900, '2027-02-17', luz);
    await emConferencia('segurada', 555_000, '2027-02-10', null);
    const r = await caixa.ler(e);
    // Fevereiro pelo papel que chegou; março e abril pelo valor dele, que é o último que se viu.
    expect(saidas(r, '2027-04-29').filter((s) => s[1] === 'Luz').map(([dia, , centavos, de]) => [dia, centavos, de])).toEqual([
      ['2027-02-17', 74_900, 'todo_mes'], ['2027-03-18', 71_200, 'todo_mes'], ['2027-04-19', 71_200, 'todo_mes'],
    ]);
    expect(saidas(r, '2027-04-29').filter((s) => s[1] === 'Água').map(([dia]) => dia)).toEqual(['2027-02-22', '2027-03-22', '2027-04-20']);
    const avisos = r.avisos.join('\n');
    expect(avisos).toContain('1 conta espera a sua conferência em Contas a pagar, e ficou fora: R$ 5.550,00.');
    expect(avisos).toContain('Já devia ter chegado neste mês, e ficou fora: Água.');
    expect(avisos).toContain('Conta de todo mês que ainda não veio com valor, e ficou fora:');
  });

  it('o que cada forma paga: a taxa e o prazo combinados, o cartão sem combinado cheio, e o vale sem combinado fora', async () => {
    const e = await caixa.empresa({ umaLojaSo: true });
    await caixa.extrato(e, e.centro);
    const igual = Array<number>(7).fill(100_000);
    await caixa.taxa(e, e.centro, 'debito', 200, 1);
    for (const forma of ['debito', 'credito', 'vr']) await caixa.semanas(e, e.centro, forma, igual);
    const r = await caixa.ler(e);
    // Terça: o que se vendeu na segunda, com 2% a menos no débito e o crédito cheio.
    expect(entraNo(r, '2027-02-02')).toBe(98_000 + 100_000);
    // Segunda: o fim de semana inteiro cai junto, com a sexta.
    expect(entraNo(r, '2027-02-01')).toBe(3 * (98_000 + 100_000));
    expect(entraNo(r, '2027-01-31')).toBe(0);
    expect(r.base!.entra.get('2027-02-02')!.map((p) => [p.nome, p.debito ?? false])).toEqual([['Cartão de crédito', false], ['Cartão de débito', true]]);
    expect(r.avisos).toEqual(expect.arrayContaining([
      'Falta a taxa combinada de cartão de crédito: contei o valor cheio, no dia de banco seguinte. Diga a taxa e o prazo em Formas de pagamento › Taxas do mês.',
      'Ficou fora: vale-refeição. Sem o prazo combinado, não sei o dia em que cai. Diga a taxa e o prazo em Formas de pagamento › Taxas do mês.',
    ]));
  });

  it('o aplicativo entra pelo que o extrato mostrou; sem 4 semanas dele, a venda fica fora, dita, e nada se estima', async () => {
    const quartas = ['2027-01-27', '2027-01-20', '2027-01-13', '2027-01-06', '2026-12-30', '2026-12-23', '2026-12-16', '2026-12-09'];
    const linhas = (fonte: string) => [
      ...Array.from({ length: 70 }, (_, i) => ({ dia: somarDias(SALDO_EM, -i), centavos: 1 })), ...quartas.map((dia) => ({ dia, centavos: 350_000, fonte, situacao: 'a_conferir' })),
    ];
    const vendeuNoIfood = (e: { t: string; centro: string }) => caixa.q(
      `with c as (insert into comanda (tenant_id, unidade_id, status, total, forma, fechada_em) values ($1, $2, 'fechada', 1500, 'online', $3) returning id)
       insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, criado_em, external_id, pago, pago_online, status_pagamento, comanda_id)
       select $1, $2, 'ifood', 'entrega', 'concluido', 1500, $3, $4, true, true, 'aprovado', c.id from c`,
      [e.t, e.centro, '2027-01-20T20:00:00-03:00', randomUUID()]);

    const deposita = await caixa.empresa({ umaLojaSo: true });
    await caixa.semanas(deposita, deposita.centro, 'pix', Array<number>(7).fill(100_000));
    await caixa.extrato(deposita, deposita.centro, { linhas: linhas('ifood') });
    await vendeuNoIfood(deposita);
    const r = await caixa.ler(deposita);
    expect([entraNo(r, '2027-02-03'), entraNo(r, '2027-02-04')]).toEqual([100_000 + 350_000, 100_000]);
    expect(r.avisos.join('\n')).not.toContain('iFood');

    const semDeposito = await comum();
    await vendeuNoIfood(semDeposito);
    const s = await caixa.ler(semDeposito);
    expect(entraNo(s, '2027-02-03')).toBe(100_000);
    expect(s.avisos.join('\n')).toContain('Vendido pelo iFood e pago nele nas últimas 4 semanas: R$ 1.500,00. Vejo a venda, não o que ele desconta');
  });

  it('a loja nova entra com a média do que já vendeu; a parada não; sem 4 semanas em nenhuma, a conta não começa', async () => {
    const e = await caixa.empresa();
    await caixa.extrato(e, e.centro);
    await caixa.semanas(e, e.centro, 'pix', Array<number>(7).fill(100_000));
    await caixa.semanas(e, e.praia, 'pix', Array<number>(7).fill(50_000), 2);
    const r = await caixa.ler(e);
    expect(entraNo(r, '2027-02-02')).toBe(150_000);
    expect(r.avisos).toEqual(expect.arrayContaining([
      'Praia vende no Regem há menos de 4 semanas: a média ainda pode mudar.', 'Não há extrato de Praia: se ela tem conta própria no banco, o dinheiro que está lá não entrou na conta.',
    ]));

    await caixa.q(`update comanda set fechada_em = fechada_em - interval '30 days' where tenant_id = $1 and unidade_id = $2`, [e.t, e.praia]);
    const parou = await caixa.ler(e);
    expect(entraNo(parou, '2027-02-02')).toBe(100_000);
    expect(parou.avisos).toContain('Praia não vende desde 29/12: não contei venda nela.');

    const nova = await caixa.empresa({ umaLojaSo: true });
    await caixa.extrato(nova, nova.centro);
    await caixa.semanas(nova, nova.centro, 'pix', NA_HORA, 2);
    expect(await caixa.ler(nova)).toMatchObject({ base: null, faltam: [{ oQue: 'venda' }] });
  });

  it('o dia que a loja avisou que fecha não vende, e não puxa a média para baixo', async () => {
    const e = await comum();
    await caixa.q(`delete from comanda where tenant_id = $1 and (fechada_em at time zone 'America/Sao_Paulo')::date = '2027-01-26'`, [e.t]);
    const semAviso = await caixa.ler(e);
    expect(entraNo(semAviso, '2027-02-02')).toBe(87_500);
    const fecha = (dia: string) => caixa.q(`insert into horario_especial (tenant_id, unidade_id, data, nome, funcionamento) values ($1, $2, $3, 'Fechada para obra', 'fechada')`, [e.t, e.centro, dia]);
    await fecha('2027-01-26');
    await fecha('2027-02-16');
    const r = await caixa.ler(e);
    expect([entraNo(r, '2027-02-02'), entraNo(r, '2027-02-16')]).toEqual([100_000, 0]);
    expect(r.fracos).toEqual([{ lojaId: e.centro, dia: '2027-02-16', nome: 'Loja fechada', peso: 0 }]);
  });

  it('com a agenda de impostos: o salário sem valor não começa a conta, e o que está nas duas telas sai uma vez', async () => {
    const e = await caixa.empresa({ umaLojaSo: true, comecouEm: '2027-01-21' });
    await caixa.semanas(e, e.centro, 'pix', Array<number>(7).fill(1_000_000));
    await caixa.extrato(e, e.centro);
    await caixa.comAAgenda(async () => {
      // São três folhas até o fim de abril, e pede-se só a primeira: as outras são estimadas por ela.
      const janeiro = `salario.2027-01.${e.centro}`;
      expect(await caixa.ler(e)).toMatchObject({
        base: null, faltam: [{ oQue: 'folha', texto: 'Falta o valor: Salários de janeiro, para sexta, 05/02. Informe o total da folha que o contador mandou.', obrigacaoId: janeiro }],
      });
      await caixa.agenda.obrigacoes.informarFolha(e.paulo, null, janeiro, { versao: '0', liquidaCentavos: 2_000_000, brutaCentavos: 2_500_000 });

      // A folha digitada também em Contas a pagar é a mesma: vale a da agenda. O DAS, que a agenda não sabe quanto é, vale pelo que foi digitado.
      await caixa.titulo(e, e.centro, 'Salários', 1_990_000, '2027-02-05', { categoria: 'folha' });
      for (const [i, vence] of ['2027-02-22', '2027-03-22', '2027-04-20'].entries()) await caixa.titulo(e, e.centro, 'DAS', 800_000 + i, vence, { categoria: 'imposto' });
      const r = await caixa.ler(e);
      const doTipo = (casa: RegExp) => r.base!.saidas.filter((s) => casa.test(s.nome)).map((s) => [s.dia, s.centavos, s.deOnde, s.previsao]).sort();
      expect(r.faltam).toEqual([]);
      expect(doTipo(/sal[aá]rio/i)).toEqual([['2027-02-05', 2_000_000, 'agenda', false], ['2027-03-05', 2_000_000, 'agenda', true], ['2027-04-06', 2_000_000, 'agenda', true]]);
      expect(doTipo(/^das\b/i)).toEqual([['2027-02-22', 800_000, 'lancada', false], ['2027-03-22', 800_001, 'lancada', false], ['2027-04-20', 800_002, 'lancada', false]]);
      expect(r.avisos.join('\n')).toContain('A conta "Salários" parece ser Salários de janeiro: contei uma vez só, pelo valor da agenda de impostos.');
    });
    // Desligada a agenda, o que está em Contas a pagar vale como está, e o caixa não cobra dela o que falta.
    const sem = await caixa.ler(e);
    expect(sem.faltam).toEqual([]);
    expect(saidas(sem, '2027-02-22').map(([dia, nome, centavos]) => [dia, nome, centavos])).toEqual([['2027-02-05', 'Salários', 1_990_000], ['2027-02-22', 'DAS', 800_000]]);
    expect(sem.avisos.join('\n')).not.toContain('agenda');
  });

  it('sem a agenda e sem a conta lançada, os salários e o imposto ficam fora, ditos', async () => {
    const e = await comum();
    const r = await caixa.ler(e);
    expect(r.agenda).toBeNull();
    expect(r.avisos).toContain('Os salários e o imposto do mês não estão em Contas a pagar, e ficaram fora da conta.');
    await caixa.comAAgenda(async () => {
      const ligada = await caixa.ler(e);
      expect(ligada.avisos).toContain('Os salários e o imposto do mês não estão em Contas a pagar, e ficaram fora da conta. Abra Impostos e obrigações uma vez, e a conta passa a ter.');
      // Ler o caixa não abre a agenda de ninguém.
      expect(await caixa.q(`select 1 from obrigacao_ajuste where tenant_id = $1`, [e.t])).toEqual([]);
    });
  });

  it('o conserto escolhido sai no dia combinado; sem o dia, fica fora, dito', async () => {
    const e = await comum();
    const escolher = async (nome: string, centavos: number, vemEm: string | null) => {
      const [id, aparelho] = [randomUUID(), randomUUID()];
      await caixa.q(`insert into aparelho (id, tenant_id, unidade_id, nome, tipo) values ($1, $2, $3, 'Coifa', 'coifa')`, [aparelho, e.t, e.centro]);
      await caixa.q(`insert into manutencao_orcamento (id, tenant_id, unidade_id, aparelho_id, o_que) values ($1, $2, $3, $4, 'limpeza do duto')`, [id, e.t, e.centro, aparelho]);
      await caixa.q(
        `insert into manutencao_orcamento_empresa (id, tenant_id, unidade_id, orcamento_id, nome, preco_centavos, vem_em, anotado_em, escolhida_em) values ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
        [randomUUID(), e.t, e.centro, id, nome, centavos, vemEm, AGORA]);
    };
    await escolher('Limpa Dutos', 115_000, '2027-02-09');
    await escolher('Conserta Tudo', 90_000, null);
    const r = await caixa.ler(e);
    expect(saidas(r)).toEqual([['2027-02-09', 'Limpa Dutos', 115_000, 'orcamento']]);
    expect(r.avisos).toContain('Conserto escolhido, sem o dia marcado, e fora da conta: Conserta Tudo.');
    // Já virou conta: sai pela conta.
    await caixa.titulo(e, e.centro, 'Nota da Limpa Dutos', 115_000, '2027-02-20');
    expect(saidas(await caixa.ler(e), '2027-02-28')).toEqual([['2027-02-22', 'Nota da Limpa Dutos', 115_000, 'lancada']]);
  });

  it('a conta paga depois do dia do saldo sai uma vez, também em dinheiro; a sem vencimento é dita', async () => {
    const e = await comum();
    await caixa.titulo(e, e.centro, 'Dedetização', 50_000, HOJE, { pagaEm: HOJE, forma: 'dinheiro' });
    await caixa.titulo(e, e.centro, 'Paga ontem, já no saldo', 70_000, SALDO_EM, { pagaEm: SALDO_EM });
    await caixa.titulo(e, e.centro, 'Conserto sem data', 10_000, null);
    const r = await caixa.ler(e);
    expect(r.base!.saidas.map((s) => [s.nome, s.centavos, s.paga])).toEqual([['Dedetização', 50_000, true]]);
    expect(r.avisos).toContain('Sem vencimento em Contas a pagar, e fora da conta: "Conserto sem data".');
  });
});
