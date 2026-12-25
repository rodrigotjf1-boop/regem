import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';

// NENHUMA CONSULTA SEM A EMPRESA. As consultas deste módulo são escritas à mão, e uma que procura só pelo id lê ou grava a conta de outra
// empresa se o id vier de fora. Aqui, em cada `sql` do módulo, toda tabela citada tem de trazer a empresa dela: com apelido, o
// `apelido.tenant_id` (a junção casa a empresa nas duas pontas); sem apelido, o `tenant_id`. Sem banco: lê o código.

/** O `from` e o `update` que não falam de tabela: a trava da linha, o "é diferente de" e a parte de uma data. */
const SEM_TABELA = /\bfor\s+(?:no\s+key\s+)?update\b(?:\s+of\s+\w+(?:\s*,\s*\w+)*)?(?:\s+(?:skip\s+locked|nowait))?|\bdistinct\s+from\b|\bextract\s*\(\s*\w+\s+from\b/gi;
/** O que vem depois de `from`/`join` e não é tabela, e o que vem depois de uma tabela e não é o apelido dela. */
const NAO_E_TABELA = /^(set|lateral|unnest|select|generate_series|jsonb_array_elements)$/i;
const NAO_E_APELIDO = /^(where|set|on|using|order|group|limit|left|join|inner|cross|values|as|for|and|returning|do|default|union|having)$/i;

/** As consultas de um arquivo e as tabelas citadas sem a empresa. */
function lerConsultas(arquivo: string, texto: string): { consultas: number; semAEmpresa: string[] } {
  const fonte = ts.createSourceFile(arquivo, texto, ts.ScriptTarget.ES2021, true);
  const semAEmpresa: string[] = [];
  let consultas = 0;
  const conferir = (consulta: string, linha: number): void => {
    // O nome dado no `with` é da própria consulta: a tabela de verdade está dentro dele.
    const daConsulta = new Set([...consulta.matchAll(/(?:\bwith\s+(?:recursive\s+)?|,\s*)([a-z_]+)\s*(?:\([^)]*\)\s*)?as\s+(?:materialized\s+)?\(/gi)].map((m) => m[1]));
    for (const [, como, tabela, segundo] of consulta.matchAll(/\b(from|join|update|into)\s+(?:public\.)?([a-z_]+)(?:\s+(?:as\s+)?([a-z]\w*))?/gi)) {
      // `empresa` é a própria: o id dela é a empresa.
      if (tabela === 'empresa' || daConsulta.has(tabela) || NAO_E_TABELA.test(tabela)) continue;
      const apelido = segundo && !NAO_E_APELIDO.test(segundo) && como.toLowerCase() !== 'into' ? segundo : null;
      const tem = apelido ? new RegExp(`\\b${apelido}\\.tenant_id\\b`).test(consulta) : new RegExp(`(?<![.\\w])tenant_id\\b|\\b${tabela}\\.tenant_id\\b`).test(consulta);
      if (!tem) semAEmpresa.push(`${arquivo}:${linha} · ${como} ${tabela}${apelido ? ` ${apelido}` : ''}`);
    }
  };
  const andar = (no: ts.Node): void => {
    if (ts.isTaggedTemplateExpression(no) && no.tag.getText(fonte) === 'sql') {
      const consulta = no.template.getText(fonte).replace(SEM_TABELA, ' ');
      if (/\b(from|join|update|into)\s+[a-z_]+/i.test(consulta)) {
        consultas += 1;
        conferir(consulta, fonte.getLineAndCharacterOfPosition(no.getStart(fonte)).line + 1);
      }
      return; // os pedaços de dentro já vieram no texto do de fora
    }
    ts.forEachChild(no, andar);
  };
  andar(fonte);
  return { consultas, semAEmpresa };
}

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
