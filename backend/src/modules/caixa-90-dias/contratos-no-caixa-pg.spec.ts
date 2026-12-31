import { randomUUID } from 'node:crypto';
import { inserir } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { URL_PG } from '../contas-a-pagar/contas-pg.teste-spec';
import { AGORA, montarCaixa } from './caixa-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS CONTRATOS NO CAIXA DOS PRÓXIMOS DIAS (CX3): o aluguel, o seguro e a internet que ainda não são conta pesam no mês deles; o mesmo aluguel,
// no contrato e na conta lançada, conta uma vez só; e, com a chave dos contratos desligada, o caixa é o de antes.

jest.setTimeout(60_000);

(URL_PG ? describe : describe.skip)('os contratos no caixa dos próximos dias (Postgres)', () => {
  const caixa = montarCaixa('contratosnocaixa');
  const { q } = caixa;
  const antes = process.env.CONTRATOS_DA_LOJA;
  beforeAll(async () => {
    await caixa.subir();
    for (const m of ['602_vencimentos.sql', '617_leitor_de_documentos.sql', '660_contratos_da_loja.sql']) await caixa.outraVez(m);
  }, 180_000);
  beforeEach(() => void (process.env.CONTRATOS_DA_LOJA = '1'));
  afterAll(async () => {
    if (antes === undefined) delete process.env.CONTRATOS_DA_LOJA;
    else process.env.CONTRATOS_DA_LOJA = antes;
    await caixa.descer();
  }, 60_000);

  const contrato = (e: { t: string }, loja: string | null, o: Record<string, unknown>) =>
    inserir(q, 'contrato_loja', { id: randomUUID(), tenant_id: e.t, unidade_id: loja, criado_por_nome: 'Paulo', ...o }) as Promise<any>;
  const doContrato = async (e: { t: string }) => {
    const l = await caixa.ler(e);
    return { avisos: l.avisos, L: (l.base?.saidas ?? []).filter((s) => s.deOnde === 'contrato').map((s) => [s.nome, s.dia, s.centavos]) };
  };

  it('o aluguel lançado conta pela conta, e o contrato completa só o mês que falta', async () => {
    const e = await caixa.doDesenho();
    await contrato(e, e.praia, { tipo: 'aluguel', nome: 'Aluguel da Loja Norte', valor_centavos: 697_600, dia_do_mes: 5, com_quem: 'Imobiliária Vila Nova' });
    const comTudoLancado = await caixa.ler(e);
    expect((await doContrato(e)).L).toEqual([]);
    delete process.env.CONTRATOS_DA_LOJA;
    const semOsContratos = await caixa.ler(e);
    expect(semOsContratos.base).toEqual(comTudoLancado.base);
    expect(semOsContratos.avisos).toEqual(comTudoLancado.avisos);
    process.env.CONTRATOS_DA_LOJA = '1';

    // Tirada a conta de março, o contrato cobre o buraco: o caixa não muda um centavo.
    await q(`update titulo_financeiro set status = 'cancelado' where tenant_id = $1 and descricao = 'Aluguel da Loja Norte' and vencimento = '2027-03-05'`, [e.t]);
    expect((await doContrato(e)).L).toEqual([['Aluguel da Loja Norte', '2027-03-05', 697_600]]);
    const soma = (L: readonly { centavos: number }[]) => L.reduce((s, x) => s + x.centavos, 0);
    expect(soma((await caixa.ler(e)).base!.saidas)).toBe(soma(comTudoLancado.base!.saidas));
  });

  it('o seguro para na última parcela, a internet segue, e o que não cobra por mês não entra', async () => {
    const e = await caixa.doDesenho();
    await contrato(e, e.centro, { tipo: 'seguro', nome: 'Seguro da Loja Centro', valor_centavos: 21_400, dia_do_mes: 15, acaba_em: '2027-02-20' });
    await contrato(e, e.praia, { tipo: 'servico', ramo: 'internet', nome: 'Internet da Loja Norte', valor_centavos: 18_990, dia_do_mes: 12 });
    await contrato(e, null, { tipo: 'marca', nome: 'Marca Burger da Praça', valor_centavos: 100_000, dia_do_mes: 10 });
    await contrato(e, e.praia, { tipo: 'servico', ramo: 'seguranca', nome: 'Segurança da porta', valor_centavos: 52_000, dia_do_mes: 1, encerrado_em: AGORA });
    const { avisos, L } = await doContrato(e);
    expect(L.sort()).toEqual([
      ['Internet da Loja Norte', '2027-02-12', 18_990], ['Internet da Loja Norte', '2027-03-12', 18_990], ['Internet da Loja Norte', '2027-04-12', 18_990], ['Seguro da Loja Centro', '2027-02-15', 21_400],
    ]);
    expect(avisos.filter((a) => /contrato/i.test(a))).toEqual([]);
  });

  it('sem o valor ou o dia, a conta diz o que ficou de fora; com a conta lançada, não', async () => {
    const e = await caixa.doDesenho();
    await contrato(e, e.praia, { tipo: 'aluguel', nome: 'Aluguel da Loja Norte', valor_centavos: 697_600 });
    await contrato(e, e.centro, { tipo: 'servico', ramo: 'pragas', nome: 'Controle de pragas', com_quem: 'Dedetizadora Exemplo' });
    const { avisos, L } = await doContrato(e);
    expect(L).toEqual([]);
    expect(avisos).toContain('Sem o valor ou o dia de pagar, e fora da conta: Controle de pragas. Complete em Vencimentos › Contratos.');
  });

  it('o contrato de outra empresa não pesa aqui, e a tela diz de onde a saída veio', async () => {
    const [e, outra] = [await caixa.doDesenho(), await caixa.empresa()];
    await contrato(outra, outra.centro, { tipo: 'aluguel', nome: 'Aluguel de lá', valor_centavos: 500_000, dia_do_mes: 8 });
    await contrato(e, e.praia, { tipo: 'servico', ramo: 'internet', nome: 'Internet da Loja Norte', valor_centavos: 18_990, dia_do_mes: 2 });
    const { conta }: any = await caixa.porta.ler(e.paulo, {});
    const semana = conta.semanas.find((s: any) => s.saem.some((x: any) => x.nome === 'Internet da Loja Norte'));
    expect(semana.saem.find((x: any) => x.nome === 'Internet da Loja Norte')).toMatchObject({ deOnde: 'Do contrato', previsao: true, centavos: 18_990 });
    expect(semana.deOnde).toContainEqual({ titulo: 'Dos contratos da loja', centavos: 18_990 });
    expect(JSON.stringify(conta)).not.toContain('Aluguel de lá');
  });
});
