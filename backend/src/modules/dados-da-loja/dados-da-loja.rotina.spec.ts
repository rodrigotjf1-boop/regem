import { Logger } from '@nestjs/common';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { CLOUD_ONLY_MODULES } from '../../edge-manifest';
import { CopiaPublicaController } from './copia-publica.controller';
import { DadosDaLojaController } from './dados-da-loja.controller';
import { DadosDaLojaRotina } from './dados-da-loja.rotina';

/* eslint-disable @typescript-eslint/no-explicit-any */

describe('dados da loja: só na nuvem', () => {
  it('o módulo está na lista dos que não vão ao servidor da loja, e os dois controladores recusam lá', () => {
    expect(CLOUD_ONLY_MODULES).toContain('DadosDaLojaModule');
    for (const c of [DadosDaLojaController, CopiaPublicaController]) expect([c.name, Reflect.getMetadata(CLOUD_ONLY, c)]).toEqual([c.name, true]);
  });
});

describe('a rotina que tira a cópia vencida', () => {
  it('nunca no servidor da loja, uma volta por vez; sem a 624 não derruba nem reclama, e a falha vai ao log', async () => {
    const antes = process.env.EDGE_MODE;
    const volta = { tirarAsVencidas: jest.fn(async () => ({ sairam: 0, falharam: 0 })) };
    const rotina = new DadosDaLojaRotina(volta as any);
    const erro = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const nota = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    try {
      process.env.EDGE_MODE = 'true';
      await rotina.rodar();
      expect(volta.tirarAsVencidas).not.toHaveBeenCalled();

      delete process.env.EDGE_MODE;
      let soltar!: () => void;
      volta.tirarAsVencidas.mockImplementationOnce(() => new Promise((r) => (soltar = () => r({ sairam: 2, falharam: 0 }))));
      const primeira = rotina.rodar();
      await rotina.rodar(); // a anterior ainda não terminou
      expect(volta.tirarAsVencidas).toHaveBeenCalledTimes(1);
      soltar();
      await primeira;
      expect(nota).toHaveBeenCalledWith('Dados da loja: 2 cópia(s) vencida(s) saíram.');

      volta.tirarAsVencidas.mockRejectedValueOnce(Object.assign(new Error('relation "dados_arquivo" does not exist'), { code: '42P01' }));
      await expect(rotina.rodar()).resolves.toBeUndefined();
      expect(erro).not.toHaveBeenCalled();
      // A outra falha vai ao log sem os valores da consulta, e a volta seguinte roda.
      volta.tirarAsVencidas.mockRejectedValueOnce(Object.assign(new Error('Failed query: update x\nparams: um-id'), { cause: Object.assign(new Error('deadlock detected'), { code: '40P01' }) }));
      await expect(rotina.rodar()).resolves.toBeUndefined();
      expect(erro.mock.calls).toEqual([['A volta dos dados da loja falhou: [40P01] deadlock detected']]);
      nota.mockClear();
      await rotina.rodar();
      expect(volta.tirarAsVencidas).toHaveBeenCalledTimes(4);
      // Sem nada para tirar, nem o log fala.
      expect(nota).not.toHaveBeenCalled();
    } finally {
      erro.mockRestore();
      nota.mockRestore();
      if (antes === undefined) delete process.env.EDGE_MODE;
      else process.env.EDGE_MODE = antes;
    }
  });
});
