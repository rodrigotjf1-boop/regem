import { domingoQuinzenalDe } from './domingo-quinzenal';

// O sinal do domingo a cada 2 semanas (CLT, art. 386): só o sexo 'F' liga; sem o sexo informado, a regra geral do comércio.
describe('domingoQuinzenalDe (CLT, art. 386)', () => {
  it("sexo 'F' = domingo a cada 2 semanas", () => {
    expect(domingoQuinzenalDe({ sexo: 'F' })).toBe(true);
  });

  it("sexo 'M', não informado (null), ausente ou fora da lista = a regra geral (falso)", () => {
    expect(domingoQuinzenalDe({ sexo: 'M' })).toBe(false);
    expect(domingoQuinzenalDe({ sexo: null })).toBe(false);
    expect(domingoQuinzenalDe({})).toBe(false);
    // O valor exato do S-2200: minúscula ou texto por extenso não ligam o sinal (o serviço recusa antes de gravar).
    expect(domingoQuinzenalDe({ sexo: 'f' })).toBe(false);
    expect(domingoQuinzenalDe({ sexo: 'Feminino' })).toBe(false);
  });

  it('a convenção que dispense o art. 386 desliga o sinal (hoje ninguém passa a opção)', () => {
    expect(domingoQuinzenalDe({ sexo: 'F' }, { dispensaArt386: true })).toBe(false);
    expect(domingoQuinzenalDe({ sexo: 'F' }, { dispensaArt386: false })).toBe(true);
    expect(domingoQuinzenalDe({ sexo: 'M' }, { dispensaArt386: true })).toBe(false);
  });
});
