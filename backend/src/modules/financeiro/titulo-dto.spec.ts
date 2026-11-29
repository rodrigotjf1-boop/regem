import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { CreateTituloDto } from './dto/create-titulo.dto';
import { PagarTituloDto } from './dto/pagar-titulo.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// FIN-R1-03 (auditoria do Financeiro, 28/11/2026): a tela de Contas a pagar lia o valor com `Number(texto.replace(',', '.'))
// || 0` — "1.200,50" virava R$ 0,00 e o servidor gravava a conta de zero. A tela passou ao leitor comum; aqui o corpo passa
// pelo MESMO pipe da API (main.ts) e o valor que não é positivo é recusado no servidor também.
const pipe = new ValidationPipe({ whitelist: true, transform: true });
const pelaApi = (metatype: any, corpo: any) => pipe.transform(corpo, { type: 'body', metatype, data: '' });
const conta = (valor: unknown) => ({ tipo: 'pagar', descricao: 'Boleto da luz', valor });

describe('valor das contas pela API (FIN-R1-03)', () => {
  it('a conta de zero, negativa ou com 3 casas é recusada (400)', async () => {
    for (const v of [0, -10, 10.123]) await expect(pelaApi(CreateTituloDto, conta(v))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('o valor certo chega ao serviço como foi digitado', async () => {
    expect(await pelaApi(CreateTituloDto, conta(1200.5))).toMatchObject({ valor: 1200.5 });
  });

  it('FIN-R3-06: a chave do formulário chega ao serviço (o whitelist não a descarta, V100); chave torta é recusada', async () => {
    const chave = '3f1c2b9e-1111-4a2b-9c3d-123456789abc';
    expect(await pelaApi(CreateTituloDto, { ...conta(100), chave })).toMatchObject({ chave });
    await expect(pelaApi(CreateTituloDto, { ...conta(100), chave: 'a b' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a baixa: sem valor passa (quita o saldo); valor parcial passa; zero ou negativo é recusado', async () => {
    expect(await pelaApi(PagarTituloDto, {})).toEqual({});
    expect(await pelaApi(PagarTituloDto, { valor: 40, forma: 'pix' })).toMatchObject({ valor: 40, forma: 'pix' });
    for (const v of [0, -5]) await expect(pelaApi(PagarTituloDto, { valor: v })).rejects.toBeInstanceOf(BadRequestException);
  });
});
