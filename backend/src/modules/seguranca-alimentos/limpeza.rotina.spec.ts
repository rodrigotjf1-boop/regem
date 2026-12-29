import { Logger } from '@nestjs/common';
import { AlimentosLimpezaRotina } from './limpeza.rotina';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A limpeza do que é de quem saiu há mais tempo que o prazo: quando ela roda e o que diz ao falhar. O que sai e o que fica, contra o Postgres,
// está em `equipe-pg.teste-spec.ts`.
describe('a limpeza da segurança dos alimentos', () => {
  const CHAVES = ['EDGE_MODE', 'SEGURANCA_DOS_ALIMENTOS'] as const;
  const antes = CHAVES.map((k) => [k, process.env[k]] as const);
  const por = (chave: (typeof CHAVES)[number], valor?: string) => (valor === undefined ? delete process.env[chave] : (process.env[chave] = valor));
  const calado = (nivel: 'error' | 'log') => jest.spyOn(Logger.prototype, nivel).mockImplementation(() => undefined);

  beforeEach(() => {
    por('EDGE_MODE');
    por('SEGURANCA_DOS_ALIMENTOS', '1');
  });
  afterEach(() => {
    jest.restoreAllMocks();
    for (const [chave, valor] of antes) por(chave, valor);
  });

  it('com a peça desligada, ou no servidor da loja, nem abre o banco', async () => {
    const semBanco = new Proxy({}, { get: () => { throw new Error('leu o banco'); } }) as any;
    const rotina = new AlimentosLimpezaRotina(semBanco, {} as any);
    const erro = calado('error');
    por('SEGURANCA_DOS_ALIMENTOS');
    await rotina.rodar();
    por('SEGURANCA_DOS_ALIMENTOS', '1');
    por('EDGE_MODE', 'true');
    await rotina.rodar();
    expect(erro).not.toHaveBeenCalled();
    // Ligada, na nuvem: aí, sim, ela lê.
    por('EDGE_MODE');
    await rotina.rodar();
    expect(erro.mock.calls).toEqual([['A limpeza da segurança dos alimentos falhou: leu o banco']]);
  });

  it('uma volta por vez; sem a 637 não reclama, e a falha vai ao log sem os valores da consulta', async () => {
    const rotina = new AlimentosLimpezaRotina({} as any, {} as any);
    const volta = jest.spyOn(rotina, 'tirarOsAntigos').mockResolvedValue({ pessoas: 0, falharam: 0 });
    const [erro, nota] = [calado('error'), calado('log')];

    let soltar!: () => void;
    volta.mockImplementationOnce(() => new Promise((r) => (soltar = () => r({ pessoas: 3, falharam: 0 }))));
    const primeira = rotina.rodar();
    await rotina.rodar();
    expect(volta).toHaveBeenCalledTimes(1);
    soltar();
    await primeira;
    expect(nota.mock.calls).toEqual([['Segurança dos alimentos: saiu o que era de 3 pessoa(s) que deixaram a loja há mais tempo que o prazo.']]);

    volta.mockRejectedValueOnce(Object.assign(new Error('relation "sst_curso" does not exist'), { code: '42P01' }));
    await rotina.rodar();
    expect(erro).not.toHaveBeenCalled();
    volta.mockRejectedValueOnce(Object.assign(new Error('Failed query: delete\nparams: um-id'), { cause: Object.assign(new Error('deadlock detected'), { code: '40P01' }) }));
    await rotina.rodar();
    expect(erro.mock.calls).toEqual([['A limpeza da segurança dos alimentos falhou: [40P01] deadlock detected']]);
    // A falha não deixa a rotina presa, e sem nada para tirar nem o log fala.
    await rotina.rodar();
    expect(volta).toHaveBeenCalledTimes(4);
    expect(nota).toHaveBeenCalledTimes(1);
  });
});
