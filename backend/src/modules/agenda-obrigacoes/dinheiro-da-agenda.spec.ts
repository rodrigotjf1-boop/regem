import { somarDias } from '../../common/data';
import { faixaDoCaixa, fraseDoDecimo } from './agenda.textos';
import {
  anoDoDecimo, caixaDiaADia, dasPelaVenda, emVigor, entradasPorDiaDaSemana, fgtsDe, fgtsDoMes, fimDoCaixa, guardarParaODecimo, vendaDoMes, type SaidaDoCaixa,
} from './dinheiro-da-agenda';

const HOJE = '2026-12-23';

describe('o valor que se espera', () => {
  it('o informado do mês, ou o último de antes, e nunca o de depois', () => {
    const L = [{ mes: '2026-10', centavos: 100 }, { mes: '2026-12', centavos: 300 }];
    expect([emVigor(L, '2026-12'), emVigor(L, '2026-11'), emVigor(L, '2026-09')]).toEqual([{ mes: '2026-12', centavos: 300, estimado: false }, { mes: '2026-10', centavos: 100, estimado: true }, null]);
  });

  it('o FGTS: 8% da folha, e o da parcela do 13º em novembro e em dezembro', () => {
    expect([fgtsDe(6_048_000), fgtsDoMes(6_048_000, '2026-10'), fgtsDoMes(6_048_000, '2026-11'), fgtsDoMes(6_048_000, '2026-12')]).toEqual([483_840, 483_840, 725_760, 725_760]);
  });

  it('o DAS acompanha a venda, e o mês em curso só é projetado depois de uma semana', () => {
    const porDia = new Map([['2026-11-10', 9_000_000], ['2026-11-30', 1_000_000], ['2026-12-01', 1_100_000], ['2026-12-22', 1_100_000], ['2026-12-23', 5_000_000]]);
    expect(vendaDoMes(porDia, '2026-11', HOJE)).toEqual({ centavos: 10_000_000, projetada: false });
    // 22 dias fechados de 31, sem contar o dia de hoje.
    expect(vendaDoMes(porDia, '2026-12', HOJE)).toEqual({ centavos: 3_100_000, projetada: true });
    expect([vendaDoMes(porDia, '2026-12', '2026-12-07'), vendaDoMes(porDia, '2027-01', HOJE), vendaDoMes(new Map(), '2026-11', HOJE)]).toEqual([null, null, null]);
    expect(dasPelaVenda(12_000_000, 700_000, 10_000_000)).toBe(840_000);
    // Sem a venda do mês da última guia, não há com que comparar: nulo, e nunca infinito.
    expect([dasPelaVenda(12_000_000, 700_000, 0), dasPelaVenda(0, 700_000, 0)]).toEqual([null, null]);
  });
});

describe('quanto guardar para o 13º', () => {
  it('o de 2027, como no protótipo: a folha com o FGTS dividida de janeiro a novembro', () => {
    expect(anoDoDecimo(HOJE)).toBe(2027);
    const g = guardarParaODecimo({ ano: 2027, comecouEm: HOJE, hoje: HOJE, folhaNoComeco: 6_048_000, folhaDeAgosto: null });
    expect(g).toEqual({ ano: 2027, folhaCentavos: 6_048_000, fgtsCentavos: 483_840, totalCentavos: 6_531_840, porMesCentavos: 593_804, de: '2027-01', ate: '2027-11', refeita: false });
    expect(fraseDoDecimo(g, '2027-11-30')).toBe('Separando R$ 5.938,04 por mês, de janeiro a novembro, o dinheiro está lá em 30/11/2027, quando vence a 1ª parcela.');
  });

  it('em setembro a conta é refeita com a folha de agosto, descontando o que já devia estar guardado', () => {
    const o = { ano: 2027, comecouEm: HOJE, folhaNoComeco: 6_048_000, folhaDeAgosto: 6_600_000 };
    expect(guardarParaODecimo({ ...o, hoje: '2027-08-31' })).toMatchObject({ porMesCentavos: 593_804, refeita: false });
    const g = guardarParaODecimo({ ...o, hoje: '2027-09-01' });
    expect(g).toMatchObject({ folhaCentavos: 6_600_000, totalCentavos: 7_128_000, de: '2027-09', refeita: true });
    // O guardado até agosto mais os três meses que faltam: nunca menos que o total.
    const guardado = 8 * 593_804 + 3 * g.porMesCentavos;
    expect(guardado - g.totalCentavos).toBeGreaterThanOrEqual(0);
    expect(guardado - g.totalCentavos).toBeLessThan(3);
    // A folha que caiu muito não pede dinheiro de volta.
    expect(guardarParaODecimo({ ...o, folhaDeAgosto: 1_000_000, hoje: '2027-09-01' }).porMesCentavos).toBe(0);
  });

  it('a agenda que começou no meio do ano divide pelos meses que restam', () => {
    const o = { ano: 2026, folhaNoComeco: 1_000_000, folhaDeAgosto: null };
    expect(guardarParaODecimo({ ...o, comecouEm: '2026-07-10', hoje: '2026-07-10' })).toMatchObject({ de: '2026-07', porMesCentavos: 216_000 });
    const novembro = guardarParaODecimo({ ...o, comecouEm: '2026-11-20', hoje: '2026-11-20' });
    expect(fraseDoDecimo(novembro, '2026-11-30')).toBe('Separando R$ 10.800,00 em novembro, o dinheiro está lá em 30/11/2026, quando vence a 1ª parcela.');
  });
});

describe('o caixa dia a dia', () => {
  const sai = (dia: string, centavos: number, mais: Partial<SaidaDoCaixa> = {}): SaidaDoCaixa => ({ dia, nome: 'Conta', centavos, estimado: false, ids: [], folha: false, paga: false, ...mais });
  const tudo = { temFolha: true, semValor: false };
  const conta = (saldoCentavos: number, saldoEm: string, porDia = 0) => ({ saldoCentavos, saldoEm, entradas: Array<number>(7).fill(porDia) });

  it('vai até o DAS do mês seguinte, mesmo quando o dia 20 não tem banco', () => {
    expect([fimDoCaixa(HOJE), fimDoCaixa('2027-01-04')]).toEqual(['2027-01-20', '2027-02-22']);
  });

  it('diz o dia em que o dinheiro não dá, quanto falta e o que é: no total do mês, janeiro fecharia positivo', () => {
    const c = caixaDiaADia({
      hoje: HOJE, ate: '2027-01-20', contas: [conta(4_000_000, '2026-12-22', 200_000)],
      saidas: [sai('2026-12-30', 3_000_000), sai('2027-01-07', 5_320_000, { ids: ['salario.2026-12.x'], folha: true }), sai('2027-01-20', 1_000_000, { ids: ['das.2026-12.empresa'] })],
    });
    expect(c.dias.map((d) => [d.dia, d.entraCentavos, d.saiCentavos, d.saldoCentavos])).toEqual([
      [HOJE, 0, 0, 4_000_000],
      // O dinheiro que entra no dia 30 só conta no dia seguinte.
      ['2026-12-30', 1_400_000, 3_000_000, 2_400_000],
      ['2027-01-07', 1_600_000, 5_320_000, -1_320_000],
      ['2027-01-20', 2_600_000, 1_000_000, 280_000],
    ]);
    expect(c).toMatchObject({ menor: { dia: '2027-01-07', centavos: -1_320_000 }, falta: { dia: '2027-01-07', centavos: 1_320_000, folha: true }, naoCobre: ['salario.2026-12.x'] });
    expect(faixaDoCaixa(c, HOJE, tudo)).toEqual({
      tom: 'critico', titulo: 'Janeiro: na quinta, 07/01, faltam R$ 13.200,00 para os salários', texto: 'O saldo volta a ficar positivo na quarta, 20/01. O que pagar primeiro é com você.',
    });
  });

  it('o vencido sai hoje, e o que entrou depois do extrato também conta', () => {
    const c = caixaDiaADia({ hoje: HOJE, ate: '2026-12-24', contas: [conta(100_000, '2026-12-20', 10_000)], saidas: [sai('2026-12-01', 200_000), sai('2026-12-22', 5_000)] });
    expect(c.dias).toMatchObject([{ dia: HOJE, entraCentavos: 20_000, saiCentavos: 205_000, saldoCentavos: -85_000 }, { dia: '2026-12-24', saldoCentavos: -75_000 }]);
    expect(faixaDoCaixa(c, HOJE, tudo)).toMatchObject({ titulo: 'Hoje, faltam R$ 850,00 para o que já venceu e o que vence hoje', texto: expect.stringContaining('não volta a ficar positivo até 24/12') });
  });

  it('quando dá, diz o menor saldo; e não fala da folha que não está na conta, nem dá por certo o que ainda não tem valor', () => {
    const c = caixaDiaADia({ hoje: HOJE, ate: '2027-01-20', contas: [conta(100_000, '2026-12-22')], saidas: [sai('2027-01-05', 40_000)] });
    expect(faixaDoCaixa(c, HOJE, tudo)).toEqual({ tom: 'ok', titulo: 'O caixa cobre a folha até 20/01', texto: 'O menor saldo é de R$ 600,00, na terça, 05/01.' });
    expect(faixaDoCaixa(c, HOJE, { temFolha: false, semValor: false }).titulo).toBe('O caixa cobre as contas até 20/01');
    expect(faixaDoCaixa(c, HOJE, { temFolha: true, semValor: true })).toMatchObject({ tom: 'info', titulo: 'Pelo que já tem valor, o caixa cobre a folha até 20/01' });
  });

  it('é a mesma conta do caixa de 90 dias: até o DAS do mês que vem, o saldo de cada dia é igual, com o fim ali ou três meses à frente', () => {
    const fim = fimDoCaixa(HOJE);
    const o = {
      hoje: HOJE, contas: [{ saldoCentavos: 4_000_000, saldoEm: '2026-12-21', entradas: [450_000, 0, 310_000, 320_000, 380_000, 610_000, 700_000] }],
      // As de depois do dia 20 não mudam nada antes dele.
      saidas: [
        sai('2026-12-15', 90_000), sai('2026-12-30', 3_000_000), sai('2027-01-07', 5_320_000, { ids: ['salario.2026-12.x'], folha: true }),
        sai('2027-01-20', 1_000_000), sai('2027-02-05', 5_400_000, { folha: true }), sai('2027-03-22', 310_000),
      ],
    };
    const agenda = caixaDiaADia({ ...o, ate: fim });
    const longa = caixaDiaADia({ ...o, ate: somarDias(HOJE, 90), todosOsDias: true });
    expect(longa.dias).toHaveLength(91);
    const saldoEm = new Map(longa.dias.map((d) => [d.dia, d.saldoCentavos]));
    expect(agenda.dias.map((d) => [d.dia, saldoEm.get(d.dia)])).toEqual(agenda.dias.map((d) => [d.dia, d.saldoCentavos]));
    expect(agenda.dias.map((d) => d.dia)).toEqual([HOJE, '2026-12-30', '2027-01-07', fim]);
    // O que falta primeiro também é o mesmo, e a entrada dita dia a dia dá o mesmo que a média do dia da semana.
    expect(longa.falta).toEqual(agenda.falta);
    const porData = (dia: string): number => o.contas[0].entradas[new Date(`${dia}T00:00:00Z`).getUTCDay()];
    expect(caixaDiaADia({ ...o, ate: fim, contas: [{ ...o.contas[0], entradas: porData }] })).toEqual(agenda);
  });

  it('com o dia em que cada venda cai, o que entra num dia já paga o que sai nele', () => {
    const o = { hoje: HOJE, ate: '2026-12-25', contas: [conta(100_000, '2026-12-22', 10_000)], saidas: [sai(HOJE, 105_000)] };
    expect(caixaDiaADia(o).dias.map((d) => [d.dia, d.entraCentavos, d.saldoCentavos])).toEqual([[HOJE, 0, -5_000], ['2026-12-25', 20_000, 15_000]]);
    expect(caixaDiaADia({ ...o, entraNoDia: true, todosOsDias: true }).dias.map((d) => [d.dia, d.entraCentavos, d.saldoCentavos])).toEqual([
      [HOJE, 10_000, 5_000], ['2026-12-24', 10_000, 15_000], ['2026-12-25', 10_000, 25_000],
    ]);
    // O saldo de hoje já tem o que entrou hoje: a venda do dia não conta de novo.
    expect(caixaDiaADia({ ...o, contas: [conta(100_000, HOJE, 10_000)], entraNoDia: true }).dias[0]).toMatchObject({ entraCentavos: 0, saldoCentavos: -5_000 });
  });

  it('o que costuma entrar: a média de cada dia da semana nas 8 semanas que o extrato cobre, e nunca com menos de 4', () => {
    const ate = '2026-12-22';
    const dias = Array.from({ length: 56 }, (_, i) => somarDias(ate, -i)).map((dia, i) => ({ dia, entrouCentavos: i % 7 === 0 ? 80_000 : 0 }));
    const o = { ate, dias, vendas: new Set<string>() };
    // 22/12/2026 é uma terça.
    const porDia = [0, 0, 80_000, 0, 0, 0, 0];
    expect(entradasPorDiaDaSemana({ ...o, periodos: [{ contaId: 'c', de: '2026-10-01', ate }] })).toEqual({ porDia, semanas: 8 });
    expect(entradasPorDiaDaSemana({ ...o, periodos: [{ contaId: 'c', de: '2026-11-25', ate }] })).toEqual({ porDia, semanas: 4 });
    expect(entradasPorDiaDaSemana({ ...o, periodos: [{ contaId: 'c', de: '2026-11-26', ate }] })).toBeNull();
    // Um buraco de 5 dias em que a loja vendeu: o arquivo veio cortado.
    const comBuraco = dias.filter((d) => d.dia < '2026-12-10' || d.dia > '2026-12-15');
    expect(entradasPorDiaDaSemana({ ate, dias: comBuraco, vendas: new Set(['2026-12-12']), periodos: [{ contaId: 'c', de: '2026-10-01', ate }] })).toBeNull();
  });
});
