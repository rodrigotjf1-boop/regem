import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lerConsultas } from '../../common/consultas-com-a-empresa.teste-spec';

// NENHUMA CONSULTA SEM A EMPRESA: a régua, com o que ela lê e o teste dela, é a de Contas a pagar.

describe('as consultas dos contratos da loja', () => {
  it('toda tabela citada traz a empresa dela', () => {
    const lidos = readdirSync(__dirname).filter((a) => a.endsWith('.ts') && !a.endsWith('spec.ts')).map((a) => lerConsultas(a, readFileSync(join(__dirname, a), 'utf8')));
    // `cadeia` é o nome que `cadeiaDosPapeis` dá, no `with`, aos papéis que ela já leu com a empresa: a régua não vê o que vem de outra função.
    expect(lidos.flatMap((l) => l.semAEmpresa).filter((s) => !/ cadeia k$/.test(s))).toEqual([]);
    expect(lidos.reduce((soma, l) => soma + l.consultas, 0)).toBeGreaterThan(30); // a varredura achou mesmo as consultas
  });
});
