import { menorNaNoite, pendenciasDoCandidato, querANoite } from './pendencias';

// As pendências da ficha saem das respostas por REGRA (mig 580): a mesma lista na tela, na gaveta e no aviso do Mister.
describe('pendências da ficha do candidato', () => {
  const codigos = (r: Parameters<typeof pendenciasDoCandidato>[0]) => pendenciasDoCandidato(r).map((p) => p.codigo);

  it('noite = o turno da noite ou "Dia e noite"', () => {
    expect([querANoite('noite'), querANoite('tanto'), querANoite('dia'), querANoite(null)]).toEqual([true, true, false, false]);
  });

  it('o menor de 18 só trava à noite, e sem a resposta não presume (CI-17)', () => {
    expect(menorNaNoite({ maiorDe18: false, turno: 'noite' })).toBe(true);
    expect(menorNaNoite({ maiorDe18: false, turno: 'tanto' })).toBe(true);
    expect(menorNaNoite({ maiorDe18: false, turno: 'dia' })).toBe(false);
    expect(menorNaNoite({ maiorDe18: null, turno: 'noite' })).toBe(false);
    expect(menorNaNoite({ maiorDe18: true, turno: 'noite' })).toBe(false);
  });

  it('a ficha da Carla do protótipo: só "sem ônibus na volta"', () => {
    const p = pendenciasDoCandidato({ maiorDe18: true, turno: 'noite', voltaNoite: 'nao_tem', ctpsDigital: 'tem', tipoVaga: 'horista', contaBanco: true, adaptacao: null });
    expect(p.map((x) => x.curto)).toEqual(['Sem ônibus na volta']);
  });

  it('a ficha da Fernanda do protótipo: menor à noite e sem a Carteira de Trabalho Digital', () => {
    expect(codigos({ maiorDe18: false, turno: 'noite', voltaNoite: 'tem', ctpsDigital: 'nao_tem', tipoVaga: 'horista', contaBanco: true })).toEqual([
      'menor_noite',
      'sem_ctps',
    ]);
  });

  it('o ônibus na volta só pesa para quem trabalha à noite; "não sei" da carteira também é pendência', () => {
    expect(codigos({ turno: 'dia', voltaNoite: 'nao_tem', ctpsDigital: 'nao_sei' })).toEqual(['sem_ctps']);
  });

  it('só vaga fixa, sem conta e a adaptação (o texto dele vai como o que fazer)', () => {
    const p = pendenciasDoCandidato({ tipoVaga: 'fixa', contaBanco: false, adaptacao: '  Uso cadeira de rodas  ' });
    expect(p.map((x) => x.codigo)).toEqual(['so_fixa', 'sem_conta', 'adaptacao']);
    expect(p[2].fazer).toBe('Uso cadeira de rodas');
  });

  it('a ficha sem respostas (a pré-entrevista no começo) não tem pendência', () => {
    expect(pendenciasDoCandidato({})).toEqual([]);
    expect(codigos({ adaptacao: '   ', contaBanco: null })).toEqual([]);
  });
});
