import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lerConsultas } from '../../common/consultas-com-a-empresa.teste-spec';

// NENHUMA CONSULTA SEM A EMPRESA: a régua, com o que ela lê, mora em `common/consultas-com-a-empresa.teste-spec.ts`.

describe('as consultas das contas a pagar', () => {
  it('toda tabela citada traz a empresa dela', () => {
    // Os do Mister que também leem as contas à mão entram na mesma régua.
    const arquivos = [...readdirSync(__dirname).filter((a) => a.endsWith('.ts') && !a.endsWith('spec.ts')), '../mister/mister-contas.service.ts', '../mister/mister-avisos-contas.leitura.ts', '../mister/mister-contas-para-voce.ts'];
    const lidos = arquivos.map((a) => lerConsultas(a, readFileSync(join(__dirname, a), 'utf8')));
    expect(lidos.flatMap((l) => l.semAEmpresa)).toEqual([]);
    // A varredura está mesmo achando as consultas: se o jeito de escrever mudar, ela não passa em branco.
    expect(lidos.reduce((soma, l) => soma + l.consultas, 0)).toBeGreaterThan(80);
  });

  it('a guarda reprova a que procura só pelo id e a junção que não casa a empresa', () => {
    const faltas = (consulta: string) => lerConsultas('exemplo.ts', `const x = sql\`${consulta}\`;`).semAEmpresa;
    expect(faltas('update conta_pagar set situacao = 1 where id = ${id}::uuid')).toEqual(['exemplo.ts:1 · update conta_pagar']);
    expect(faltas('select 1 from conta_pagar_evento e where e.conta_id = ${id}::uuid')).toEqual(['exemplo.ts:1 · from conta_pagar_evento e']);
    expect(faltas('select 1 from conta_pagar c join titulo_financeiro t on t.id = c.titulo_id where c.tenant_id = ${t}::uuid')).toEqual(['exemplo.ts:1 · join titulo_financeiro t']);
    expect(faltas('update conta_pagar set situacao = 1 where tenant_id = ${t}::uuid and id = ${id}::uuid')).toEqual([]);
    expect(faltas('with a as (select id from conta_pagar where tenant_id = ${t}::uuid) select 1 from a')).toEqual([]);
    expect(faltas('select 1 from conta_pagar c join titulo_financeiro t on t.id = c.titulo_id and t.tenant_id = c.tenant_id for update of c')).toEqual([]);
  });
});
