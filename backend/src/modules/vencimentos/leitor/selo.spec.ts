import { seloConfere, selar, type CampoSelado, type OndeFoiLido } from './selo';

// O SELO DO CAMPO LIDO: o que a leitura deu volta igual, ou vale como digitado.

const ONDE: OndeFoiLido = { tenantId: 'empresa-a', sha256: 'a'.repeat(64), tipo: 'auto_infracao' };
const CAMPO: CampoSelado = {
  chave: 'prazo',
  partes: { quantos: 15, unidade: 'dias', ate: null },
  pagina: 2,
  clausula: null,
  trecho: 'Defesa no prazo de 15 (quinze) dias',
  duasVezes: true,
  noArquivo: true,
};

describe('o selo do campo lido', () => {
  const antes = process.env.JWT_SECRET;
  beforeEach(() => void (process.env.JWT_SECRET = 'segredo-de-teste-bem-comprido'));
  afterAll(() => {
    if (antes === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = antes;
  });

  it('confere com o campo como saiu, mesmo com as partes em outra ordem', () => {
    const selo = selar(ONDE, CAMPO)!;
    expect(selo).toMatch(/^[\w-]{43}$/);
    expect(seloConfere(ONDE, CAMPO, selo)).toBe(true);
    expect(seloConfere(ONDE, { ...CAMPO, partes: { ate: null, unidade: 'dias', quantos: 15 } }, selo)).toBe(true);
  });

  it('não confere com o valor, a página, o trecho ou o "lido duas vezes" mudado, nem com outro arquivo, tipo ou empresa', () => {
    const selo = selar(ONDE, CAMPO)!;
    const mudados: CampoSelado[] = [
      { ...CAMPO, partes: { quantos: 30, unidade: 'dias', ate: null } },
      { ...CAMPO, partes: { quantos: 15, unidade: 'dias_uteis', ate: null } },
      { ...CAMPO, pagina: 1 },
      { ...CAMPO, trecho: 'Defesa no prazo de 30 dias' },
      { ...CAMPO, duasVezes: false },
      { ...CAMPO, chave: 'ciencia' },
    ];
    for (const c of mudados) expect(seloConfere(ONDE, c, selo)).toBe(false);
    for (const onde of [{ ...ONDE, tenantId: 'empresa-b' }, { ...ONDE, sha256: 'b'.repeat(64) }, { ...ONDE, tipo: 'aluguel' }]) expect(seloConfere(onde, CAMPO, selo)).toBe(false);
  });

  it('selo que não é selo, e servidor sem segredo: nada confere e nada quebra', () => {
    for (const x of [undefined, null, 7, '', 'x', 'a'.repeat(43), '=/+'.repeat(20), {}]) expect(seloConfere(ONDE, CAMPO, x)).toBe(false);
    const selo = selar(ONDE, CAMPO)!;
    process.env.JWT_SECRET = ' ';
    expect(selar(ONDE, CAMPO)).toBeNull();
    expect(seloConfere(ONDE, CAMPO, selo)).toBe(false);
  });
});
