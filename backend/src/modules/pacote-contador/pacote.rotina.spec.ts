import { Logger } from '@nestjs/common';
import type { PacoteDiaService, Volta } from './pacote-dia.service';
import { PacoteRotina } from './pacote.rotina';

/* eslint-disable @typescript-eslint/no-explicit-any */

const NADA: Volta = { apagados: 0, papeis: 0, voltasApagadas: 0, resumidos: 0, montados: 0, comparados: 0, cobrancas: 0, recados: 0, falhas: 0 };

describe('a volta do pacote do contador', () => {
  const [ditos, falhas]: [string[], string[]] = [[], []];
  const umaVolta = jest.fn<Promise<Volta>, []>();
  const nova = () => new PacoteRotina({ umaVolta } as unknown as PacoteDiaService);
  const edge = process.env.EDGE_MODE;

  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation((x: any) => void ditos.push(String(x)));
    jest.spyOn(Logger.prototype, 'error').mockImplementation((x: any) => void falhas.push(String(x)));
  });
  afterAll(() => jest.restoreAllMocks());
  beforeEach(() => {
    [ditos.length, falhas.length] = [0, 0];
    umaVolta.mockReset().mockResolvedValue(NADA);
    delete process.env.EDGE_MODE;
  });
  afterEach(() => {
    if (edge === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edge;
  });

  it('no servidor da loja, nada roda', async () => {
    process.env.EDGE_MODE = 'true';
    await nova().rodar();
    expect(umaVolta).not.toHaveBeenCalled();
  });

  it('uma volta por vez: a que chega no meio de outra espera a próxima', async () => {
    let soltar = (_: Volta): void => undefined;
    umaVolta.mockReturnValueOnce(new Promise((ok) => { soltar = ok; }));
    const rotina = nova();
    const primeira = rotina.rodar();
    await rotina.rodar();
    expect(umaVolta).toHaveBeenCalledTimes(1);
    soltar(NADA);
    await primeira;
    await rotina.rodar();
    expect(umaVolta).toHaveBeenCalledTimes(2);
  });

  it('o log diz o que foi feito, e não diz nada quando não houve o que fazer', async () => {
    await nova().rodar();
    expect(ditos).toEqual([]);
    umaVolta.mockResolvedValue({ ...NADA, montados: 2, cobrancas: 1, falhas: 1 });
    await nova().rodar();
    expect(ditos).toEqual(['Pacote do contador: 2 mês(es) montado(s), 1 recibo(s) cobrado(s), 1 falha(s).']);
  });

  it('sem as tabelas, sai calada; outra falha vai ao log só com o código, e a volta seguinte roda', async () => {
    umaVolta.mockRejectedValueOnce(Object.assign(new Error('relation "pacote_arquivo" does not exist'), { code: '42P01' }));
    const rotina = nova();
    await rotina.rodar();
    expect(falhas).toEqual([]);
    umaVolta.mockRejectedValueOnce(Object.assign(new Error('Helena Castro'), { code: '57P01' }));
    await rotina.rodar();
    expect(falhas).toEqual(['A volta do pacote do contador falhou: 57P01']);
    await rotina.rodar();
    expect(umaVolta).toHaveBeenCalledTimes(3);
  });
});
