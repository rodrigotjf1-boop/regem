import { somarDias } from '../../common/data';
import { URL_PG } from '../contas-a-pagar/contas-pg.teste-spec';
import { AGORA, montarCaixa } from './caixa-pg.teste-spec';
import { HOJE, SALDO, SALDO_NO_FIM } from './desenho.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PREVISÃO DE CADA DIA CONTRA O QUE ACONTECEU (o portão da CX1) — com os serviços e o banco de verdade: a fotografia do dia é uma só e não muda, a
// rotina guarda a de cada empresa sem parar na que falha, e um mês depois o extrato diz se o dia do menor saldo era aquele.

(URL_PG ? describe : describe.skip)('a previsão guardada do caixa', () => {
  const caixa = montarCaixa('previsao_do_caixa');
  beforeAll(() => caixa.subir(), 180_000);
  afterAll(() => caixa.descer(), 60_000);
  afterEach(() => {
    process.env.CAIXA_90_DIAS = '1';
    jest.restoreAllMocks();
  });

  /** Uma loja que vende R$ 1.000 por dia no Pix e já abriu o caixa. */
  const comum = async (o: { extrato?: boolean } = {}) => {
    const e = await caixa.empresa({ umaLojaSo: true });
    await caixa.semanas(e, e.centro, 'pix', Array<number>(7).fill(100_000));
    if (o.extrato !== false) await caixa.extrato(e, e.centro, {});
    await caixa.q(`insert into caixa_dias_ajuste (tenant_id) values ($1)`, [e.t]);
    return e;
  };
  const guardadas = (t: string) =>
    caixa.q(`select feita_em::text as dia, saldo_em::text as "saldoEm", saldo_de as de, saldos from caixa_dias_previsao where tenant_id = $1 order by feita_em`, [t]);
  const volta = (t: string, agora = new Date(AGORA)) => caixa.rotina.volta(agora, t);

  it('a fotografia do dia do desenho: um saldo para cada um dos 90 dias, e a segunda do mesmo dia não a muda', async () => {
    const e = await caixa.doDesenho();
    expect(await caixa.guardada.guardar(e.t, new Date(AGORA))).toBe(true);
    const [f] = await guardadas(e.t);
    expect([f.dia, f.saldoEm, f.de, f.saldos.length]).toEqual([HOJE, '2027-01-28', 'extrato', 91]);
    const saldos: number[] = f.saldos.map(Number);
    // Em 09/02, o menor; em 29/04, o fim da conta.
    expect([Math.min(...saldos), saldos.indexOf(Math.min(...saldos)), saldos[90]]).toEqual([-518_100, 11, SALDO_NO_FIM]);

    await caixa.titulo(e, e.centro, 'Conserto da câmara fria', 900_000, '2027-02-01');
    expect(await caixa.guardada.guardar(e.t, new Date(AGORA))).toBe(false);
    expect((await guardadas(e.t))[0].saldos).toEqual(f.saldos);
    // No dia seguinte, outra, já com a conta nova.
    expect(await caixa.guardada.guardar(e.t, new Date('2027-01-30T09:00:00-03:00'))).toBe(true);
    expect((await guardadas(e.t)).map((x) => x.dia)).toEqual([HOJE, '2027-01-30']);
  });

  it('um mês depois, o extrato mostra que o menor saldo caiu no dia que a conta disse, e quanto ela errou por dia', async () => {
    const e = await comum();
    await caixa.titulo(e, e.centro, 'Reforma', 4_000_000, '2027-02-10');
    await caixa.guardada.guardar(e.t, new Date(AGORA));
    expect(await caixa.guardada.prova(e.t)).toEqual({ ultima: null, completas: 0, acertaramODia: 0 });

    // Vendeu R$ 900 por dia, e não R$ 1.000. O que só mudou de conta também mexe no saldo do banco; o repasse que ainda não caiu, não.
    const dias = Array.from({ length: 30 }, (_, i) => somarDias(HOJE, i));
    await caixa.extrato(e, e.centro, {
      saldo: SALDO + 30 * 90_000 - 4_000_000, em: '2027-02-27', de: HOJE, ate: '2027-02-27', quando: '2027-02-28T09:00:00-03:00',
      linhas: [
        ...dias.map((dia) => ({ dia, centavos: 90_000 })), { dia: '2027-02-10', centavos: -4_000_000 },
        { dia: '2027-02-03', centavos: -50_000, situacao: 'nao_e_da_loja' }, { dia: '2027-02-03', centavos: 50_000, tipo: 'transferencia_contas' },
        { dia: '2027-02-05', centavos: 777_000, situacao: 'esperado', fonte: '99' },
      ],
    });
    const p = await caixa.guardada.prova(e.t);
    expect(p).toMatchObject({
      completas: 1, acertaramODia: 1,
      ultima: {
        feitaEm: HOJE, ate: '2027-02-27', completa: true, errouEmDias: 0,
        previsto: { dia: '2027-02-10', centavos: SALDO + 13 * 100_000 - 4_000_000 }, real: { dia: '2027-02-10', centavos: SALDO + 13 * 90_000 - 4_000_000 },
        // R$ 100 a menos no primeiro dia, R$ 200 no segundo… R$ 3.000 no último: em média, R$ 1.550.
        erroMedioCentavos: 155_000,
      },
    });
    expect(p.ultima!.dias).toHaveLength(30);

    // Um pedaço que falta no extrato não vira acerto nem erro: só se sabe do fim da sexta em diante (no sábado e no domingo não há banco).
    await caixa.q(`update banco_importacao set periodo_de = '2027-02-15' where tenant_id = $1 and saldo_em = '2027-02-27'`, [e.t]);
    const cortada = await caixa.guardada.prova(e.t);
    expect([cortada.completas, cortada.ultima!.completa, cortada.ultima!.dias[0].dia]).toEqual([0, false, '2027-02-12']);
  });

  it('a rotina guarda a de cada empresa que já abriu o caixa e tem saldo, uma vez por dia', async () => {
    const [comExtrato, semExtrato] = [await comum(), await comum({ extrato: false })];
    const nuncaAbriu = await caixa.empresa({ umaLojaSo: true });
    await caixa.extrato(nuncaAbriu, nuncaAbriu.centro, {});
    expect(await volta(comExtrato.t)).toEqual({ guardadas: 1, falharam: 0 });
    expect(await volta(semExtrato.t)).toEqual({ guardadas: 0, falharam: 0 });
    expect(await volta(nuncaAbriu.t)).toEqual({ guardadas: 0, falharam: 0 });

    // A que já tem a de hoje nem é lida de novo.
    const ler = jest.spyOn(caixa.base, 'ler');
    expect(await volta(comExtrato.t, new Date('2027-01-29T18:11:00-03:00'))).toEqual({ guardadas: 0, falharam: 0 });
    expect(ler).not.toHaveBeenCalled();

    // Sem extrato, o saldo que a pessoa digitou serve de começo, e fica dito que era ele.
    await caixa.q(`insert into caixa_dias_saldo (id, tenant_id, centavos, dia) values (gen_random_uuid(), $1, 1500000, $2)`, [semExtrato.t, HOJE]);
    expect(await volta(semExtrato.t, new Date('2027-01-29T18:11:00-03:00'))).toEqual({ guardadas: 1, falharam: 0 });
    expect((await guardadas(semExtrato.t)).map((f) => [f.dia, f.saldoEm, f.de, Number(f.saldos[0])])).toEqual([[HOJE, HOJE, 'digitado', 1_500_000]]);
  });

  it('a que falha não para as outras, espera algumas horas e volta; com a chave desligada, nada se guarda', async () => {
    const [ruim, boa] = [await comum(), await comum()];
    const deVerdade = caixa.base.ler.bind(caixa.base);
    const ler = jest.spyOn(caixa.base, 'ler').mockImplementation((t, ...resto) => (t === ruim.t ? Promise.reject(new Error('caiu no meio')) : deVerdade(t, ...resto)));
    const erro = jest.spyOn((caixa.rotina as any).log, 'error').mockImplementation(() => undefined);
    jest.spyOn(caixa.guardada, 'semADeHoje').mockResolvedValue([ruim.t, boa.t]);
    expect(await caixa.rotina.volta(new Date(AGORA), ruim.t)).toEqual({ guardadas: 1, falharam: 1 });
    expect((await guardadas(boa.t)).length).toBe(1);
    expect(erro).toHaveBeenCalledTimes(1);

    ler.mockClear();
    await caixa.rotina.volta(new Date('2027-01-29T12:41:00-03:00'), ruim.t);
    expect(ler).not.toHaveBeenCalled();
    await caixa.rotina.volta(new Date('2027-01-29T15:41:00-03:00'), ruim.t);
    expect(ler).toHaveBeenCalled();

    const aVolta = jest.spyOn(caixa.rotina, 'volta');
    delete process.env.CAIXA_90_DIAS;
    await caixa.rotina.rodar();
    expect(aVolta).not.toHaveBeenCalled();
  });

  it('a previsão sai do banco depois de 120 dias, e uma empresa não mexe na de outra', async () => {
    const [e, outra] = [await comum(), await comum()];
    for (const t of [e.t, outra.t])
      for (const dia of ['2026-09-30', '2026-10-01'])
        await caixa.q(`insert into caixa_dias_previsao (tenant_id, feita_em, saldo_em, saldo_de, saldos) values ($1, $2, $2, 'extrato', '{100,200}')`, [t, dia]);
    await volta(e.t);
    expect((await guardadas(e.t)).map((f) => f.dia)).toEqual(['2026-10-01', HOJE]);
    expect((await guardadas(outra.t)).map((f) => f.dia)).toEqual(['2026-09-30', '2026-10-01']);
    expect((await caixa.guardada.prova(outra.t)).ultima).toBeNull();
  });
});
