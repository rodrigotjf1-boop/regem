import { BadRequestException, ConflictException, ValidationPipe } from '@nestjs/common';
import { totalDaVenda } from '../../common/total-da-venda';
import { RECUSA_DO_TOTEM, contaDoTotem, emReais, recusaDosItens } from './conferencia-do-totem';
import { VendaExternaConferirDto } from './dto/venda-externa-conferir.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A venda do totem conferida ANTES de o cliente pagar: as regras sem banco e o corpo da rota. Os casos de ponta a ponta
// ficam em `totem/totem-antes-de-cobrar-pg.spec.ts` e `totem/venda-totem-fiscal.spec.ts`.

describe('a conferência da venda do totem', () => {
  // É contrato: o GoGeM escolhe o texto do cliente e decide se devolve o pagamento por estes códigos.
  it('os códigos que o GoGeM lê', () => {
    expect(RECUSA_DO_TOTEM).toEqual({
      itemSemCodigo: 'ITEM_SEM_CODIGO',
      codigoNaoEncontrado: 'CODIGO_NAO_ENCONTRADO',
      totalDiferente: 'TOTAL_DIFERENTE_DO_COBRADO',
      notaNaoSairia: 'NOTA_FISCAL_NAO_SAIRIA',
      registradoComoFalha: 'PAGAMENTO_REGISTRADO_COMO_FALHA',
    });
  });

  it('item sem código ou sem cadastro é recusa, com o texto da venda', () => {
    for (const code of [RECUSA_DO_TOTEM.itemSemCodigo, RECUSA_DO_TOTEM.codigoNaoEncontrado])
      expect(recusaDosItens(new BadRequestException({ code, message: 'Código ZZ9 não encontrado' }))).toEqual({
        code,
        message: 'Código ZZ9 não encontrado',
      });
  });

  it('qualquer outra falha NÃO é recusa: tem de subir, e o totem segue como sempre', () => {
    for (const e of [
      new Error('banco fora'),
      new BadRequestException('sem código de recusa'),
      new BadRequestException({ code: 'OUTRO', message: 'x' }),
      new ConflictException({ code: RECUSA_DO_TOTEM.registradoComoFalha, message: 'x' }),
      { code: RECUSA_DO_TOTEM.codigoNaoEncontrado, message: 'não é exceção da API' },
      null,
      undefined,
    ])
      expect(recusaDosItens(e)).toBeNull();
  });

  it('a conta é a da venda, linha por linha em centavos', () => {
    const itens = [
      { precoUnitario: 23, quantidade: 2 },
      { precoUnitario: 0.1, quantidade: 3 },
      { precoUnitario: 19.99, quantidade: 1 },
    ];
    expect(contaDoTotem(itens).totalCentavos).toBe(4600 + 30 + 1999);
    expect(contaDoTotem(itens, 10)).toEqual(totalDaVenda(itens, 10));
    for (const semTaxa of [undefined, null, 0, '', 'x']) expect(contaDoTotem(itens, semTaxa as any)).toEqual(totalDaVenda(itens, 0));
  });

  it('centavos em reais, como o cliente lê', () => {
    expect([10350, 5, 0, 15700].map(emReais)).toEqual(['103,50', '0,05', '0,00', '157,00']);
  });
});

describe('o corpo da conferência, pelo mesmo pipe da API', () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true });
  const validar = (corpo: unknown): Promise<any> => pipe.transform(corpo, { type: 'body', metatype: VendaExternaConferirDto });
  const itens = [{ codigoPdv: 'LT1', quantidade: 2, observacao: 'sem cebola' }];

  it('leva os itens, o total em centavos e a taxa; o que não é do contrato fica de fora', async () => {
    const dto = await validar({ itens, totalCentavos: 4600, taxaServicoPct: 10, cpf: '12345678909', forma: 'pix' });
    expect(JSON.parse(JSON.stringify(dto))).toEqual({ itens, totalCentavos: 4600, taxaServicoPct: 10 });
  });

  it('corpo sem itens, ou com o total que não é centavo inteiro, é 400', async () => {
    for (const corpo of [
      {},
      { itens: [], totalCentavos: 100 },
      { itens: [{ quantidade: 1 }], totalCentavos: 100 },
      { itens: [{ codigoPdv: 'LT1', quantidade: 0 }], totalCentavos: 100 },
      { itens },
      { itens, totalCentavos: 46.5 },
      { itens, totalCentavos: -1 },
      { itens, totalCentavos: '4600' },
    ])
      await expect(validar(corpo)).rejects.toThrow(BadRequestException);
  });
});
