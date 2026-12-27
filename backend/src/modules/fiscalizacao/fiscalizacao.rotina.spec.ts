import { Logger } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { fiscalizacaoLigada } from '../../common/fiscalizacao-ligada';
import { CLOUD_ONLY_MODULES } from '../../edge-manifest';
import { FiscalizacaoController } from './fiscalizacao.controller';
import { FiscalizacaoRotina } from './fiscalizacao.rotina';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ONDE A PEÇA RODA e quem abre cada porta (QF1): só na nuvem, desligada de fábrica, e a gerência só nas portas que não falam do papel.

const comAmbiente = async (env: { FISCALIZACAO?: string; EDGE_MODE?: string }, fn: () => unknown): Promise<void> => {
  const antes = { FISCALIZACAO: process.env.FISCALIZACAO, EDGE_MODE: process.env.EDGE_MODE };
  const por = (e: Record<string, string | undefined>) => Object.entries(e).forEach(([k, v]) => (v === undefined ? delete process.env[k] : (process.env[k] = v)));
  por({ FISCALIZACAO: undefined, EDGE_MODE: undefined, ...env });
  try {
    await fn();
  } finally {
    por(antes);
  }
};

describe('a fiscalização: só na nuvem, e desligada de fábrica', () => {
  it('o módulo está na lista dos que não vão ao servidor da loja, e o controlador recusa lá', () => {
    expect(CLOUD_ONLY_MODULES).toContain('FiscalizacaoModule');
    expect(Reflect.getMetadata(CLOUD_ONLY, FiscalizacaoController)).toBe(true);
  });

  it('só liga com FISCALIZACAO=1, e nunca no servidor da loja', async () => {
    for (const v of [undefined, '', '0', 'true', 'sim']) await comAmbiente({ FISCALIZACAO: v }, () => expect([v, fiscalizacaoLigada()]).toEqual([v, false]));
    await comAmbiente({ FISCALIZACAO: ' 1 ' }, () => expect(fiscalizacaoLigada()).toBe(true));
    await comAmbiente({ FISCALIZACAO: '1', EDGE_MODE: 'true' }, () => expect(fiscalizacaoLigada()).toBe(false));
  });
});

describe('quem abre cada porta', () => {
  const portas = Object.getOwnPropertyNames(FiscalizacaoController.prototype).filter((n) => n !== 'constructor' && Reflect.hasMetadata(PATH_METADATA, (FiscalizacaoController.prototype as any)[n]));
  const papeis = (nome: string): string[] => Reflect.getMetadata(ROLES_KEY, (FiscalizacaoController.prototype as any)[nome]) ?? Reflect.getMetadata(ROLES_KEY, FiscalizacaoController);

  it('a gerência abre a visita, manda a foto, vê a parte dela e dá como feito; o papel, o valor, a defesa e os ajustes são do presidente', () => {
    const daGerencia = portas.filter((n) => papeis(n).includes('gerente'));
    expect(daGerencia.sort()).toEqual([
      'comecarVisita', 'corrigirVisita', 'desfazerPonto', 'disponivel', 'engano', 'feito', 'foto', 'fotoDaVisita', 'listar', 'mandar', 'orientou', 'paraMostrar', 'pergunta', 'quemEOFiscal', 'saiu', 'verVisitas',
    ]);
    expect(portas.length).toBeGreaterThan(daGerencia.length);
    for (const n of portas) expect([n, papeis(n).filter((p) => p !== 'presidente' && p !== 'gerente')]).toEqual([n, []]);
  });
});

describe('a volta que acerta as datas em Vencimentos', () => {
  it('nunca no servidor da loja nem com a peça desligada; uma por vez; sem a 633 não reclama, e a falha vai ao log', async () => {
    const volta = { acertar: jest.fn(async () => 0) };
    const rotina = new FiscalizacaoRotina(volta as any);
    const erro = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const nota = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    try {
      await comAmbiente({}, () => rotina.rodar());
      await comAmbiente({ FISCALIZACAO: '1', EDGE_MODE: 'true' }, () => rotina.rodar());
      expect(volta.acertar).not.toHaveBeenCalled();

      await comAmbiente({ FISCALIZACAO: '1' }, async () => {
        let soltar!: () => void;
        volta.acertar.mockImplementationOnce(() => new Promise((r) => (soltar = () => r(2))));
        const primeira = rotina.rodar();
        await rotina.rodar(); // a anterior ainda não terminou
        expect(volta.acertar).toHaveBeenCalledTimes(1);
        soltar();
        await primeira;
        expect(nota).toHaveBeenCalledWith('Fiscalização: a data de 2 papel(éis) foi acertada em Vencimentos.');

        volta.acertar.mockRejectedValueOnce(Object.assign(new Error('relation "fiscalizacao_ajuste" does not exist'), { code: '42P01' }));
        await expect(rotina.rodar()).resolves.toBeUndefined();
        expect(erro).not.toHaveBeenCalled();
        // A outra falha vai ao log sem os valores da consulta, e a volta seguinte roda.
        volta.acertar.mockRejectedValueOnce(Object.assign(new Error('Failed query: update x\nparams: um-id'), { cause: Object.assign(new Error('deadlock detected'), { code: '40P01' }) }));
        await expect(rotina.rodar()).resolves.toBeUndefined();
        expect(erro.mock.calls).toEqual([['A volta da fiscalização falhou: [40P01] deadlock detected']]);
        nota.mockClear();
        await rotina.rodar();
        expect(volta.acertar).toHaveBeenCalledTimes(4);
        // Sem nada para acertar, nem o log fala.
        expect(nota).not.toHaveBeenCalled();
      });
    } finally {
      erro.mockRestore();
      nota.mockRestore();
    }
  });
});
