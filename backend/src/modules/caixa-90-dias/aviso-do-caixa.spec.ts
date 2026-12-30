import { randomUUID } from 'node:crypto';
import { apertoDeAvisar } from './caixa.regras';
import { fraseDaSaida } from './caixa.textos';
import { BASE, lancada, LOJA, SAIDAS, TAXAS } from './desenho.teste-spec';
import { juroDoLimite, juroEscrito, type LinhaDoBanco } from './dinheiro.textos';
import { oQueResolve, prever, type BaseDoCaixa } from './e-se';
import { saldoNaMensagem } from './tela-do-caixa';

// O QUE VAI NO AVISO DO CAIXA (CX-5): qual aperto vale um aviso, a saída mais barata em uma frase, o juro do limite e o dia do saldo.

const frase = (b: BaseDoCaixa, dia: string, taxas = TAXAS): string | null => fraseDaSaida(oQueResolve(b, prever(b), taxas), dia);
const comMais = (...mais: ReturnType<typeof lancada>[]): BaseDoCaixa => ({ ...BASE, saidas: [...SAIDAS, ...mais] });

describe('o aperto que vale um aviso', () => {
  const { semanas } = prever(BASE);
  it('o do desenho: o dia em que a falta chega ao combinado, e o mais baixo', () => {
    expect(apertoDeAvisar(semanas, 300_000)).toEqual({ desde: '2027-02-09', baixo: { dia: '2027-02-09', centavos: -518_100 } });
    expect(apertoDeAvisar(semanas, 518_100)?.desde).toBe('2027-02-09');
    expect(apertoDeAvisar(semanas, 518_101)).toBeNull();
  });
  it('a falta que começa pequena conta do dia em que chega ao combinado; a primeira, quando qualquer falta serve', () => {
    // Na sexta, 05/02, passam a faltar R$ 1.000,00; na segunda, 08/02, a falta cresce.
    const p = prever(comMais(lancada('2027-02-05', 'Conserto do freezer', 321_400), lancada('2027-02-08', 'Conserto do ar', 700_000)));
    const saldo = (dia: string): number => p.dias.find((d) => d.dia === dia)!.saldoCentavos;
    expect(saldo('2027-02-05')).toBe(-100_000);
    const grande = apertoDeAvisar(p.semanas, 300_000)!;
    expect([grande.desde > '2027-02-05', -saldo(grande.desde) >= 300_000, grande.baixo.dia]).toEqual([true, true, '2027-02-09']);
    expect(apertoDeAvisar(p.semanas, 1)?.desde).toBe('2027-02-05');
  });
  it('o primeiro aperto é pequeno e o segundo, grande: o aviso é do segundo', () => {
    const p = prever(comMais(lancada('2027-03-05', 'Reforma do salão', 1_500_000)));
    expect(p.semanas.filter((s) => s.situacao === 'falta').map((s) => s.id)).toEqual(['2027-02-08', '2027-03-01', '2027-03-08']);
    expect(apertoDeAvisar(p.semanas, 1_000_000)).toMatchObject({ desde: '2027-03-05' });
    expect(apertoDeAvisar(p.semanas, 300_000)).toMatchObject({ desde: '2027-02-09' });
  });
  it('sem falta nenhuma, nulo: a semana que só aperta não é aviso', () => {
    expect(apertoDeAvisar(prever({ ...BASE, saldos: [{ ...BASE.saldos[0], centavos: 4_000_000 }] }).semanas, 1)).toBeNull();
    expect(apertoDeAvisar([], 1)).toBeNull();
  });
});

describe('a saída mais barata, em uma frase', () => {
  it('a do desenho não custa nada; a mudança que resolve vem antes do dinheiro que custa', () => {
    expect(frase(BASE, '2027-02-09')).toBe('O mais barato é pagar Carne na quinta. Não custa nada, e o caixa não fica mais negativo.');
  });
  it('só o cartão resolve: com o preço, ou dizendo que falta a taxa', () => {
    const semCompra: BaseDoCaixa = { ...BASE, saidas: SAIDAS.map((s) => ({ ...s, deOnde: 'lancada' as const, nome: s.nome.replace('Retirada dos sócios', 'Outra conta') })) };
    expect(frase(semCompra, '2027-02-09')).toBe('O mais barato é antecipar R$ 6.000,00 do cartão. Custa R$ 12,92, e o caixa não fica mais negativo.');
    expect(frase(semCompra, '2027-02-09', {})).toBe('O que resolve é antecipar R$ 6.000,00 do cartão. Falta a taxa da semana para dizer quanto custa.');
  });
  it('nada resolve sozinho: a mensagem não promete, e diz onde ver', () => {
    const fundo = comMais(lancada('2027-02-09', 'Equipamento', 9_000_000));
    expect(oQueResolve(fundo, prever(fundo), TAXAS)!.opcoes.some((o) => o.resolve)).toBe(false);
    expect(frase(fundo, '2027-02-09')).toBe('Nenhuma saída resolve o aperto inteiro. Na tela estão as que ajudam, e quanto ainda falta em cada uma.');
  });
  it('o "E se…" olha outro aperto, ou não falta nada: sem frase', () => {
    expect(frase(BASE, '2027-03-05')).toBeNull();
    expect(fraseDaSaida(null, '2027-02-09')).toBeNull();
  });
});

describe('o juro do limite, uma vez por mês', () => {
  const linha = (dia: string, centavos: number, descricao: string, lojaId = LOJA): LinhaDoBanco => ({ lojaId, dia, centavos, descricao, doAplicativo: false });
  const L = [
    linha('2026-12-11', -3_100, 'JUROS LIMITE'), linha('2026-12-12', -900, 'ENCARGOS LIMITE'), linha('2026-12-12', -80, 'JUROS LIMITE', randomUUID()),
    linha('2026-12-11', -50_000, 'PARCELA EMPRESTIMO JUROS'), linha('2026-12-21', 800, 'JUROS RENDIMENTO CDB'),
  ];
  it('soma a empresa inteira no mês mais novo em que ele aparece, e nada do que é de outra coisa', () => {
    expect(juroDoLimite(L, '2027-01-29')).toEqual({ mes: '2026-12', centavos: 4_080, dias: 2 });
    expect(juroDoLimite([...L, linha('2027-01-05', -400, 'JUROS LIMITE')], '2027-01-29')).toEqual({ mes: '2027-01', centavos: 400, dias: 1 });
    expect([juroDoLimite(L, '2027-02-01'), juroDoLimite([], '2027-01-29')]).toEqual([null, null]);
    expect(juroEscrito({ mes: '2026-12', centavos: 4_080, dias: 2 })).toBe('R$ 40,80 em dezembro, em 2 dias.');
    expect(juroEscrito({ mes: '2027-01', centavos: 400, dias: 1 })).toBe('R$ 4,00 em janeiro, em 1 dia.');
  });
});

it('o saldo na mensagem leva sempre o dia dele: ela é lida depois', () => {
  const s = (o: object): any => ({ de: 'extrato', em: '2027-01-28', saldos: [BASE.saldos[0]], ...o });
  expect([
    saldoNaMensagem(s({})), saldoNaMensagem(s({ saldos: [BASE.saldos[0], BASE.saldos[0]] })), saldoNaMensagem(s({ de: 'digitado' })),
  ]).toEqual(['pelo extrato de quinta, 28/01', 'pelos extratos do banco, o mais antigo de quinta, 28/01', 'pelo saldo dito na quinta, 28/01']);
});
