import { totaisDoRelatorio, unidadeDaSoma } from './totais-do-relatorio';

// Os totais do relatório planejado × produzido por unidade (EST-R2-24, rodada 2 da auditoria do Estoque) — a conta sem banco.
// O caso do auditor e a prova pela consulta de verdade estão em `ordem-producao-lista.spec.ts` (Postgres).
describe('totais do relatório de ordens por unidade (EST-R2-24)', () => {
  it('massa vai para kg e volume para litro; o resto fica pelo nome da lista', () => {
    expect(unidadeDaSoma('grama')).toEqual({ unidade: 'kg', fator: 0.001 });
    expect(unidadeDaSoma('Kg')).toEqual({ unidade: 'kg', fator: 1 });
    expect(unidadeDaSoma('ml')).toEqual({ unidade: 'litro', fator: 0.001 });
    expect(unidadeDaSoma('un')).toEqual({ unidade: 'unidade', fator: 1 });
    expect(unidadeDaSoma('porção')).toEqual({ unidade: 'porção', fator: 1 });
    expect(unidadeDaSoma(null)).toEqual({ unidade: 'unidade', fator: 1 });
  });

  it('o caso do auditor: 1 kg + 1000 g planejados, 0,5 kg + 500 g feitos = 2 kg, 1 kg, 50% (antes: 1.001, 501, 50%)', () => {
    const r = totaisDoRelatorio([
      { unidade: 'kg', ordens: 1, planejado: '1', produzido: '0.5' },
      { unidade: 'grama', ordens: 1, planejado: '1000', produzido: '500' },
    ]);
    expect(r).toEqual({
      ordens: 2,
      totais: [{ unidade: 'kg', ordens: 2, planejado: 2, produzido: 1, quebra: 1, aderencia: 50 }],
      unidadeTotal: 'kg',
      planejadoTotal: 2,
      produzidoTotal: 1,
      quebraTotal: 1,
      aderenciaMedia: 50,
    });
  });

  it('grandezas que não se somam ficam separadas e os campos de antes viram null; sem ordens, zero', () => {
    const r = totaisDoRelatorio([
      { unidade: 'kg', ordens: 1, planejado: '1', produzido: '1' },
      { unidade: 'porção', ordens: 3, planejado: '30', produzido: '27' },
    ]);
    expect(r.totais.map((t) => [t.unidade, t.planejado, t.produzido, t.aderencia])).toEqual([['porção', 30, 27, 90], ['kg', 1, 1, 100]]);
    expect(r).toMatchObject({ ordens: 4, unidadeTotal: null, planejadoTotal: null, produzidoTotal: null, aderenciaMedia: null });
    expect(totaisDoRelatorio([])).toEqual({ ordens: 0, totais: [], unidadeTotal: null, planejadoTotal: 0, produzidoTotal: 0, quebraTotal: 0, aderenciaMedia: null });
  });

  it('a soma não carrega o ruído do binário (V157)', () => {
    const r = totaisDoRelatorio([
      { unidade: 'grama', ordens: 3, planejado: '300', produzido: '300' },
      { unidade: 'kg', ordens: 1, planejado: '0.1', produzido: '0' },
    ]);
    expect(r.totais[0]).toMatchObject({ planejado: 0.4, produzido: 0.3, quebra: 0.1 });
  });
});
