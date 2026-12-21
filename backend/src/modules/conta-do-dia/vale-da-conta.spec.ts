import { oValeExplicaADiferenca } from './vale-da-conta';

// O 409 do pagamento só diz "o vale mudou" quando um desconto de vale possível explica a diferença do líquido (V74): com a
// mesma versão e o mesmo mês, o bruto e o INSS não mudam. O líquido que nenhum vale explica segue o 409 do INSS, como antes.
describe('oValeExplicaADiferenca', () => {
  // Bruto − INSS = R$ 532,85; base R$ 400,00 → o maior desconto possível é R$ 24,00 (6%).
  const agora = (desconto: number) => ({ liquidoCentavos: 53285 - desconto, vale: { baseCentavos: 40000, descontoCentavos: desconto } });

  it('a tela leu antes do vale ser marcado: o desconto visto era 0', () => {
    expect(oValeExplicaADiferenca(agora(1000), 53285)).toBe(true);
  });

  it('a tela leu outro vale (R$ 10,00 visto, R$ 24,00 agora) e o vale desmarcado depois', () => {
    expect(oValeExplicaADiferenca(agora(2400), 53285 - 1000)).toBe(true);
    expect(oValeExplicaADiferenca(agora(0), 53285 - 2400)).toBe(true);
  });

  it('o líquido igual não é diferença', () => {
    expect(oValeExplicaADiferenca(agora(1000), 53285 - 1000)).toBe(false);
  });

  it('um líquido que nenhum vale explica: acima do sem desconto, desconto maior que 6% da base, número estranho', () => {
    expect(oValeExplicaADiferenca(agora(1000), 53285 + 1)).toBe(false);
    expect(oValeExplicaADiferenca(agora(1000), 53285 - 2401)).toBe(false);
    expect(oValeExplicaADiferenca(agora(1000), 1)).toBe(false);
    expect(oValeExplicaADiferenca(agora(1000), Number('abc'))).toBe(false);
    expect(oValeExplicaADiferenca(agora(1000), 12.5)).toBe(false);
  });

  it('sem base (a conta da falta), só o líquido sem desconto é explicado', () => {
    const semBase = { liquidoCentavos: -5000, vale: { baseCentavos: 0, descontoCentavos: 0 } };
    expect(oValeExplicaADiferenca(semBase, -4999)).toBe(false);
    expect(oValeExplicaADiferenca(semBase, -5001)).toBe(false);
  });
});
