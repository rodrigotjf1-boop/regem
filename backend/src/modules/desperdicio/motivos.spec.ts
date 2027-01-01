import { BadRequestException } from '@nestjs/common';
import { MOTIVO_DA_SOBRA, MOTIVOS_DESPERDICIO, ORIGEM_DA_SOBRA, exigirMotivo, motivoDito, normalizarMotivo } from './motivos';

// Motivo do desperdício é LISTA FECHADA: o que já se gravava e os jeitos comuns de escrever caem
// num motivo da lista; o resto é recusado (não vira motivo novo).
describe('motivos de desperdício', () => {
  it('a lista é a aprovada e cada item é a própria forma normalizada', () => {
    expect([...MOTIVOS_DESPERDICIO]).toEqual(['Validade', 'Preparo', 'Queda', 'Transporte', 'Cancelamento', 'Outro']);
    for (const m of MOTIVOS_DESPERDICIO) expect(normalizarMotivo(m)).toBe(m);
  });

  it('reconhece caixa, acento, espaço e o que o sistema já gravava', () => {
    expect(normalizarMotivo('validade')).toBe('Validade'); // a perda por etiqueta gravava assim
    expect(normalizarMotivo('  PREPARO ')).toBe('Preparo');
    expect(normalizarMotivo('Validade vencida')).toBe('Validade');
    expect(normalizarMotivo('queimou')).toBe('Preparo');
    expect(normalizarMotivo('Quebra')).toBe('Queda');
    expect(normalizarMotivo('outros')).toBe('Outro');
  });

  it('texto fora da lista não vira motivo', () => {
    for (const t of ['forno', 'cliente devolveu', '', '   ', 'validade e queda']) expect([t, normalizarMotivo(t)]).toEqual([t, null]);
    expect(normalizarMotivo(undefined)).toBeNull();
    expect(normalizarMotivo(3)).toBeNull();
  });

  it('a sobra do dia usa um motivo da lista, e a origem é que diz que foi a sobra', () => {
    expect(MOTIVOS_DESPERDICIO).toContain(MOTIVO_DA_SOBRA);
    expect(motivoDito({ motivo: MOTIVO_DA_SOBRA, origem: ORIGEM_DA_SOBRA })).toBe('Sobra do dia');
    expect(motivoDito({ motivo: 'Outro', origem: null })).toBe('Outro');
    expect(motivoDito({ motivo: 'validade' })).toBe('Validade');
    expect(motivoDito({ motivo: ' forno ' })).toBe('forno'); // o texto antigo, de antes da lista fechada
    expect(motivoDito({ motivo: '  ', origem: null })).toBe('Sem motivo');
  });

  it('exigirMotivo devolve o da lista ou recusa com 400 mostrando as opções', () => {
    expect(exigirMotivo('queda')).toBe('Queda');
    expect(() => exigirMotivo('forno')).toThrow(BadRequestException);
    expect(() => exigirMotivo('forno')).toThrow(/Validade, Preparo, Queda, Transporte, Cancelamento, Outro/);
  });
});
