import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DIAS_DE_AVISO,
  ITENS_COM_VALIDADE,
  ITENS_DA_PASTA,
  pastaDoMotofrete,
  periculosidadeDoTurno,
  situacaoDoItem,
  VEICULOS,
  veiculoQueVale,
  type DocumentoDaPasta,
} from './motofrete';
import { ehPrestador, msgPrestadorEscolhe } from './prestador';

// O MOTOFRETE (frente 5 da contratação): quem tem os 30% e a situação da pasta, nas datas da aba "Entregadores".

describe('a periculosidade do turno', () => {
  it('30% do entregador de moto; 0 das outras funções e dos outros veículos', () => {
    expect(periculosidadeDoTurno('Entregador', 'moto')).toBe(30);
    expect(periculosidadeDoTurno('ENTREGADOR de moto', 'moto')).toBe(30);
    for (const v of ['bicicleta', 'carro', 'a_pe']) expect(periculosidadeDoTurno('Entregador', v)).toBe(0);
    for (const f of ['Atendente', 'Chapeiro', '', null, undefined]) expect(periculosidadeDoTurno(f, 'moto')).toBe(0);
  });

  it('sem o veículo informado vale moto: a falta do dado não tira o adicional', () => {
    for (const v of [null, undefined, '', 'patinete']) {
      expect(veiculoQueVale(v)).toBe('moto');
      expect(periculosidadeDoTurno('Entregador', v)).toBe(30);
    }
  });
});

describe('a pasta do motofrete', () => {
  const HOJE = '2027-01-25';
  const completa = (inspecao: string | null): DocumentoDaPasta[] =>
    ITENS_DA_PASTA.map((item) => ({ item, venceEm: item === 'cnh' ? '2030-03-14' : item === 'inspecao' ? inspecao : null }));

  it('os três estados do Diego: em dia, a inspeção vencendo e a inspeção vencida', () => {
    expect(pastaDoMotofrete(completa('2027-06-10'), HOJE, 'moto')).toMatchObject({ situacao: 'em_dia', impede: false });
    expect(pastaDoMotofrete(completa('2027-02-01'), HOJE, 'moto')).toMatchObject({ situacao: 'vencendo', impede: false });
    expect(pastaDoMotofrete(completa('2027-01-24'), HOJE, 'moto')).toMatchObject({ situacao: 'vencido', impede: true });
  });

  it('a fronteira: vale no dia do vencimento; avisa a partir de 15 dias antes', () => {
    const s = (venceEm: string) => situacaoDoItem({ item: 'cnh', venceEm }, HOJE);
    expect(DIAS_DE_AVISO).toBe(15);
    expect([s('2027-01-24'), s('2027-01-25'), s('2027-02-09'), s('2027-02-10')]).toEqual(['vencido', 'vencendo', 'vencendo', 'em_dia']);
  });

  it('o item que falta impede, e o vencido é pior que o que falta', () => {
    const semCurso = completa('2027-06-10').filter((d) => d.item !== 'curso');
    const p = pastaDoMotofrete(semCurso, HOJE, null);
    expect(p).toMatchObject({ situacao: 'falta', impede: true });
    expect(p.itens.map((i) => i.item)).toEqual([...ITENS_DA_PASTA]);
    expect(p.itens.find((i) => i.item === 'curso')).toEqual({ item: 'curso', situacao: 'falta', venceEm: null });
    expect(pastaDoMotofrete(semCurso.map((d) => (d.item === 'cnh' ? { ...d, venceEm: '2026-12-31' } : d)), HOJE, 'moto').situacao).toBe('vencido');
  });

  it('quem não entrega de moto não tem a pasta (a lei é do motofrete)', () => {
    for (const v of ['bicicleta', 'carro', 'a_pe']) expect(pastaDoMotofrete([], HOJE, v)).toEqual({ situacao: 'nao_se_aplica', itens: [], impede: false });
  });
});

describe('o mesmo que a mig 594 aceita', () => {
  const mig = readFileSync(resolve(__dirname, '../../../database/migrations/594_entregador_motofrete.sql'), 'utf8');
  const lista = (trecho: RegExp) => [...(trecho.exec(mig)?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);

  it('os veículos, os itens da pasta e os itens com validade', () => {
    expect(lista(/veiculo in \(([^)]*)\)/)).toEqual([...VEICULOS]);
    expect(lista(/check \(item in \(([^)]*)\)/)).toEqual([...ITENS_DA_PASTA]);
    expect(lista(/check \(item not in \(([^)]*)\)/)).toEqual([...ITENS_COM_VALIDADE]);
  });
});

describe('o prestador', () => {
  it('é só o vínculo MEI; a frase leva o nome', () => {
    expect(['mei', 'pj', 'autonomo', 'intermitente', 'clt', null].map((v) => ehPrestador(v))).toEqual([true, false, false, false, false, false]);
    expect(msgPrestadorEscolhe('Elias Costa')).toBe('Elias Costa é MEI prestador: ofereça o pedido a ele, e ele aceita ou recusa.');
    expect(msgPrestadorEscolhe(' ')).toMatch(/^Este entregador é MEI prestador/);
  });
});
