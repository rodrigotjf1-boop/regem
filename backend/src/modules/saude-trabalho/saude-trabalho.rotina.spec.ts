import { Logger } from '@nestjs/common';
import { SaudeAcidentesRotina } from './saude-acidentes.rotina';
import { SaudeTrabalhoRotina } from './saude-trabalho.rotina';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A rotina que tira o que é de quem saiu há mais tempo que o prazo: quando ela roda e o que diz ao falhar. O que sai e o que fica, contra o
// Postgres, está em `expurgo-pg.teste-spec.ts`.
describe('a rotina do expurgo da saúde e segurança', () => {
  const antes = { EDGE_MODE: process.env.EDGE_MODE, SAUDE_E_SEGURANCA: process.env.SAUDE_E_SEGURANCA };
  const naLoja = (liga: boolean) => (liga ? (process.env.EDGE_MODE = 'true') : delete process.env.EDGE_MODE);
  const ligada = (liga: boolean) => (liga ? (process.env.SAUDE_E_SEGURANCA = '1') : delete process.env.SAUDE_E_SEGURANCA);
  afterEach(() => {
    jest.restoreAllMocks();
    for (const [k, v] of Object.entries(antes)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('com a peça desligada, ou no servidor da loja, nem abre o banco', async () => {
    const semBanco = new Proxy({}, { get: () => { throw new Error('leu o banco'); } }) as any;
    const rotina = new SaudeTrabalhoRotina(semBanco, {} as any, {} as any);
    const erro = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    for (const [loja, liga] of [[false, false], [true, true]]) {
      naLoja(loja);
      ligada(liga);
      await rotina.rodar();
    }
    expect(erro).not.toHaveBeenCalled();
    // Ligada, na nuvem: aí, sim, ela lê.
    naLoja(false);
    ligada(true);
    await rotina.rodar();
    expect(erro.mock.calls).toEqual([['O expurgo da saúde e segurança falhou: leu o banco']]);
  });

  it('uma volta por vez; sem a 632 não reclama, e a falha vai ao log sem os valores da consulta', async () => {
    naLoja(false);
    ligada(true);
    const rotina = new SaudeTrabalhoRotina({} as any, {} as any, {} as any);
    const volta = jest.spyOn(rotina, 'tirarOsAntigos').mockResolvedValue({ pessoas: 0, falharam: 0 });
    const erro = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const nota = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    let soltar!: () => void;
    volta.mockImplementationOnce(() => new Promise((r) => (soltar = () => r({ pessoas: 3, falharam: 0 }))));
    const primeira = rotina.rodar();
    await rotina.rodar();
    expect(volta).toHaveBeenCalledTimes(1);
    soltar();
    await primeira;
    expect(nota.mock.calls).toEqual([['Saúde e segurança: saiu o que era de 3 pessoa(s) que deixaram a loja há mais tempo que o prazo.']]);

    volta.mockRejectedValueOnce(Object.assign(new Error('relation "sst_exame" does not exist'), { code: '42P01' }));
    await rotina.rodar();
    expect(erro).not.toHaveBeenCalled();
    volta.mockRejectedValueOnce(Object.assign(new Error('Failed query: delete\nparams: um-id'), { cause: Object.assign(new Error('deadlock detected'), { code: '40P01' }) }));
    await rotina.rodar();
    expect(erro.mock.calls).toEqual([['O expurgo da saúde e segurança falhou: [40P01] deadlock detected']]);
    // A falha não deixa a rotina presa, e sem nada para tirar nem o log fala.
    await rotina.rodar();
    expect(volta).toHaveBeenCalledTimes(4);
    expect(nota).toHaveBeenCalledTimes(1);
  });
});

// A que pergunta ao contador pelo número. O que ela manda, e quando, está em `acidente-contador-pg.teste-spec.ts`.
describe('a rotina do acidente que espera o número', () => {
  const CHAVES = ['EDGE_MODE', 'SAUDE_E_SEGURANCA', 'PACOTE_DO_CONTADOR'] as const;
  const antes = CHAVES.map((k) => [k, process.env[k]] as const);
  const com = (loja: boolean, saude: boolean, pacote: boolean) =>
    [loja ? 'true' : undefined, saude ? '1' : undefined, pacote ? '1' : undefined].forEach((v, i) => (v === undefined ? delete process.env[CHAVES[i]] : (process.env[CHAVES[i]] = v)));
  afterEach(() => {
    jest.restoreAllMocks();
    for (const [k, v] of antes) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('só na nuvem, com a peça e o pacote do contador ligados', async () => {
    const semBanco = new Proxy({}, { get: () => { throw new Error('leu o banco'); } }) as any;
    const rotina = new SaudeAcidentesRotina(semBanco, {} as any);
    const erro = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    for (const [loja, saude, pacote] of [[true, true, true], [false, false, true], [false, true, false]]) {
      com(loja, saude, pacote);
      await rotina.aCadaCincoMinutos();
    }
    expect(erro).not.toHaveBeenCalled();
    com(false, true, true);
    await rotina.aCadaCincoMinutos();
    expect(erro.mock.calls).toEqual([['O contador não foi lembrado de um acidente nesta volta: leu o banco']]);
  });

  it('uma volta por vez; sem a 642 não reclama, e a falha não a deixa presa', async () => {
    com(false, true, true);
    const rotina = new SaudeAcidentesRotina({} as any, {} as any);
    const volta = jest.spyOn(rotina, 'perguntarPeloNumero').mockResolvedValue(0);
    const erro = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    let soltar!: () => void;
    volta.mockImplementationOnce(() => new Promise((r) => (soltar = () => r(1))));
    const primeira = rotina.aCadaCincoMinutos();
    await rotina.aCadaCincoMinutos();
    expect(volta).toHaveBeenCalledTimes(1);
    soltar();
    await primeira;
    volta.mockRejectedValueOnce(Object.assign(new Error('relation "sst_acidente" does not exist'), { code: '42P01' }));
    await rotina.aCadaCincoMinutos();
    expect(erro).not.toHaveBeenCalled();
    volta.mockRejectedValueOnce(Object.assign(new Error('Failed query: select\nparams: um-id'), { cause: Object.assign(new Error('deadlock detected'), { code: '40P01' }) }));
    await rotina.aCadaCincoMinutos();
    expect(erro.mock.calls).toEqual([['O contador não foi lembrado de um acidente nesta volta: [40P01] deadlock detected']]);
    await rotina.aCadaCincoMinutos();
    expect(volta).toHaveBeenCalledTimes(4);
  });
});
