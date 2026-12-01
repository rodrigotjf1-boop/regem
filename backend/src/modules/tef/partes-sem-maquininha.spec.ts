import { partesSemMaquininhaSemConfirmacao } from './pagamentos-da-venda';

// FIN-R5-03, reteste da rodada 8 (auditoria do Financeiro): numa venda com parte JÁ aprovada na maquininha, a parte de cartão/Pix
// sem aprovação só entra com a confirmação do operador de que recebeu por outro meio. A MESMA regra do PDV (V74): estes casos são os
// de `frontend/scripts/check-balcao.mjs` › "FIN-R5-03 (rodada 8)" (`partesSemMaquininhaParaConfirmar`), na linguagem do servidor
// (`eletronica` = a forma é de cartão/Pix no cadastro; com o TEF ligado, a falta de aprovação já é o 409 TEF_EXIGE_MAQUININHA).
describe('a parte de cartão sem a maquininha numa venda com parte aprovada (FIN-R5-03, rodada 8)', () => {
  const parte = (forma: string, valor: number, fora?: boolean) => ({ forma, valor, ...(fora === undefined ? {} : { recebidoForaDaMaquininha: fora }) });

  it('ligado → desligado depois da 1ª aprovação: a 2ª (crédito) precisa da confirmação; com ela, segue', () => {
    expect(partesSemMaquininhaSemConfirmacao([parte('Débito', 20), parte('Crédito', 25.9)], [true, true], ['tef-20', null])).toEqual([1]);
    expect(partesSemMaquininhaSemConfirmacao([parte('Débito', 20), parte('Crédito', 25.9, true)], [true, true], ['tef-20', null])).toEqual([]);
  });

  it('sem parte aprovada (a loja sem TEF, ou nada cobrado ainda): o cartão sem maquininha é o recebimento de sempre', () => {
    expect(partesSemMaquininhaSemConfirmacao([parte('Débito', 20), parte('Crédito', 25.9)], [true, true], [null, null])).toEqual([]);
  });

  it('o dinheiro nunca pede; as duas aprovadas, nada a confirmar; o Pix sem maquininha numa venda com aprovação pede', () => {
    expect(partesSemMaquininhaSemConfirmacao([parte('Débito', 20), parte('Dinheiro', 25.9)], [true, false], ['tef-20', null])).toEqual([]);
    expect(partesSemMaquininhaSemConfirmacao([parte('Débito', 20), parte('Crédito', 25.9)], [true, true], ['tef-20', 'tef-25'])).toEqual([]);
    expect(
      partesSemMaquininhaSemConfirmacao([parte('Débito', 20), parte('Crédito', 25.9), parte('Pix', 1)], [true, true, true], ['tef-20', null, null]),
    ).toEqual([1, 2]);
  });

  it('a confirmação é só `true` (V15): texto, 1 ou ausente não confirmam', () => {
    for (const fora of ['true', 1, null, undefined] as any[])
      expect(
        partesSemMaquininhaSemConfirmacao([parte('Débito', 20), { forma: 'Crédito', valor: 25.9, recebidoForaDaMaquininha: fora }], [true, true], ['tef-20', null]),
      ).toEqual([1]);
  });
});
