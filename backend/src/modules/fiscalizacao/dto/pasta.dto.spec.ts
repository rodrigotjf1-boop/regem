import { randomUUID } from 'node:crypto';
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import * as d from './pasta.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS PORTAS DA PASTA (QF3; V100 e V158): cada uma lê só o que a tela manda, com o valor exato. O que veio a mais, ou torto, volta 400 com o nome do campo, antes de
// qualquer leitura.

type Classe = new () => object;
const recusa = (C: Classe, corpo: unknown): string => {
  try {
    lerPelaPorta(C as any, corpo);
  } catch (e: any) {
    expect([e.getStatus(), e.getResponse().code]).toEqual([400, 'CORPO_INVALIDO']);
    return e.getResponse().message;
  }
  throw new Error(`passou: ${JSON.stringify(corpo)}`);
};

const ID = randomUUID();
const RESUMO = 'a1'.repeat(32);
/** Um corpo certo de cada porta, com tudo o que ela aceita; o que pode faltar; e o que pode vir vazio, porque vazio quer dizer alguma coisa. */
const PORTAS: [string, Classe, Record<string, unknown>, string[], string[]][] = [
  ['mudar a pasta', d.MudarPastaDto, { versao: 0, tirar: 'curso', por: `arrumado:${ID}`, perguntar: ID, naoPerguntar: `${ID}_${ID}`, de: '2027-01-01', ate: '2027-03-31', texto: 'Segue a pasta.', textoDe: RESUMO },
    ['tirar', 'por', 'perguntar', 'naoPerguntar', 'de', 'ate', 'texto', 'textoDe'], ['de', 'ate', 'texto']],
  ['o preparo', d.PreparoDto, { para: 'pasta' }, [], []],
  ['mandar', d.SaidaDto, { versao: 3, visto: RESUMO, pessoas: [ID, RESUMO], escrito: 'enviar 4', pin: '730951', chave: ID, tudo: true }, ['tudo'], []],
  ['liberar dado de cliente', d.LiberarClienteDto, { versao: 3, campos: ['nome', 'telefone', 'endereco'], de: '2027-01-13', ate: '2027-01-14', pedidos: ['#102', 'AB-7'], motivo: 'Quem comprou no dia 13', pin: '730951', chave: ID }, ['pedidos'], []],
];
const DIAS = ['08/04/2027', '2027-02-30', '2027-4-8', '', 20270408];
const TORTOS: Record<string, unknown[]> = {
  versao: [-1, 1.5, '1', 'x', null], tirar: ['', 'nada', 'arrumado', 5, `curso:${ID}`, `arrumado:${ID}x`, ' curso'].filter((x) => x !== 'arrumado'), por: ['', 'nada', 7, `licencas:${ID}:1`], perguntar: ['', 'sem', 9, `${ID}_`, `${ID}_x`],
  naoPerguntar: ['', 'sem', `${ID}-${ID}`], de: DIAS, ate: DIAS, texto: ['', 'x'.repeat(6001), 5, {}], textoDe: ['', 'A1'.repeat(32), RESUMO.slice(1), 5, null], para: ['tudo', '', null, 1, ['pasta']],
  visto: ['', RESUMO.toUpperCase(), `${RESUMO}0`, null, 5], pessoas: [[], ['Dr. Reis'], [ID, ID], ID, null, Array.from({ length: 21 }, () => randomUUID()), [null]], escrito: ['x'.repeat(41), 4, null], pin: [730951, 'x'.repeat(21), null],
  chave: ['', 'x', null, `${ID}0`, 4], tudo: ['true', 1, null], campos: [[], ['cpf'], ['nome', 'nome'], 'nome', null], pedidos: [['1 2'], ['x'.repeat(41)], ['1', '1'], '#102', null, Array.from({ length: 21 }, (_, i) => String(i))],
  motivo: ['abcd', 'x'.repeat(301), 5, null],
};

describe.each(PORTAS)('a porta: %s', (_nome, C, certo, opcionais, vazios) => {
  it('aceita o que a tela manda, e só com o obrigatório', () => {
    expect(lerPelaPorta(C as any, certo)).toEqual(certo);
    const so = Object.fromEntries(Object.entries(certo).filter(([k]) => !opcionais.includes(k)));
    expect(lerPelaPorta(C as any, so)).toEqual(so);
    for (const k of vazios) expect(lerPelaPorta(C as any, { ...so, [k]: null })).toEqual({ ...so, [k]: null });
  });

  it('recusa o campo a mais pelo nome, e o corpo que não é um objeto', () => {
    expect(recusa(C, { ...certo, tenantId: ID })).toContain('Campo que a tela não manda: "tenantId".');
    for (const x of [null, undefined, 'oi', [certo], 5]) expect(recusa(C, x)).toBe('O pedido precisa vir num objeto JSON.');
  });

  it('recusa cada valor torto, e o obrigatório que faltou', () => {
    for (const campo of Object.keys(certo)) {
      expect([campo, TORTOS[campo]?.length > 0]).toEqual([campo, true]);
      for (const v of TORTOS[campo]) expect([campo, v, recusa(C, { ...certo, [campo]: v }).length > 0]).toEqual([campo, v, true]);
      if (opcionais.includes(campo)) continue;
      const { [campo]: _sem, ...resto } = certo;
      expect([campo, recusa(C, resto).length > 0]).toEqual([campo, true]);
    }
  });
});

it('o que se pode pôr é a lista da tela: nem o papel do fiscal, nem o dado de cliente', () => {
  expect(['temperaturas', 'ponto', 'licencas'].every(d.podePor)).toBe(true);
  expect(['papel', 'clientes', `licencas:${ID}`, 'nada', ''].some(d.podePor)).toBe(false);
});
