import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lerConsultas } from '../../common/consultas-com-a-empresa.teste-spec';

// NENHUMA CONSULTA SEM A EMPRESA: a régua, com o que ela lê e o teste dela, é a de Contas a pagar.

describe('as consultas do caixa dos próximos dias', () => {
  const lidos = readdirSync(__dirname).filter((a) => a.endsWith('.ts') && !a.endsWith('spec.ts')).map((a) => ({ a, ...lerConsultas(a, readFileSync(join(__dirname, a), 'utf8')) }));

  it('toda tabela citada traz a empresa dela', () => {
    // Os juros são dado público, iguais para todas as empresas: a tabela nem tem a coluna, e só estes dois arquivos falam com ela.
    const dosJuros = ['juros-do-banco-central.ts', 'juros.rotina.ts'];
    expect(lidos.filter((l) => !dosJuros.includes(l.a)).flatMap((l) => l.semAEmpresa)).toEqual([]);
    expect(lidos.filter((l) => dosJuros.includes(l.a)).flatMap((l) => l.semAEmpresa).filter((s) => !/bc_juro/.test(s))).toEqual([]);
    expect(lidos.reduce((soma, l) => soma + l.consultas, 0)).toBeGreaterThan(30); // a varredura achou mesmo as consultas
  });
  it('a tabela dos juros não sai desses dois arquivos', () => {
    const falam = readdirSync(__dirname).filter((a) => a.endsWith('.ts') && !a.endsWith('spec.ts')).filter((a) => /\bbc_juro\b/.test(readFileSync(join(__dirname, a), 'utf8')));
    expect(falam.sort()).toEqual(['juros-do-banco-central.ts', 'juros.rotina.ts']);
  });
});
