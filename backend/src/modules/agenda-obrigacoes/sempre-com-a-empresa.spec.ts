import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lerConsultas } from '../../common/consultas-com-a-empresa.teste-spec';

// NENHUMA CONSULTA SEM A EMPRESA: a régua, com o que ela lê e o teste dela, é a de Contas a pagar.

describe('as consultas da agenda', () => {
  it('toda tabela citada traz a empresa dela', () => {
    // A porta da guia em Contas a pagar e os feriados da cidade nasceram com a agenda.
    const arquivos = [...readdirSync(__dirname).filter((a) => a.endsWith('.ts') && !a.endsWith('spec.ts')), '../contas-a-pagar/guia-nas-contas.service.ts', '../perfil-cliente/feriados-da-cidade.ts'];
    const lidos = arquivos.map((a) => lerConsultas(a, readFileSync(join(__dirname, a), 'utf8')));
    expect(lidos.flatMap((l) => l.semAEmpresa)).toEqual([]);
    expect(lidos.reduce((soma, l) => soma + l.consultas, 0)).toBeGreaterThan(35); // a varredura achou mesmo as consultas
  });
});
