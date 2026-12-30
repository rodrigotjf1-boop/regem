import * as ts from 'typescript';

// A régua "nenhuma consulta sem a empresa": numa consulta escrita à mão, a que procura só pelo id lê ou grava a linha de outra empresa se o
// id vier de fora. Aqui, em cada `sql` de um arquivo, toda tabela citada tem de trazer a empresa dela: com apelido, o `apelido.tenant_id`
// (a junção casa a empresa nas duas pontas); sem apelido, o `tenant_id`. Sem banco: lê o código. Quem usa: as specs `sempre-com-a-empresa`
// de `contas-a-pagar` e de `agenda-obrigacoes`.

/** O `from` e o `update` que não falam de tabela: a trava da linha, o "é diferente de" e a parte de uma data. */
const SEM_TABELA = /\bfor\s+(?:no\s+key\s+)?update\b(?:\s+of\s+\w+(?:\s*,\s*\w+)*)?(?:\s+(?:skip\s+locked|nowait))?|\bdistinct\s+from\b|\bextract\s*\(\s*\w+\s+from\b/gi;
/** O que vem depois de `from`/`join` e não é tabela, e o que vem depois de uma tabela e não é o apelido dela. */
const NAO_E_TABELA = /^(set|lateral|unnest|select|generate_series|jsonb_array_elements)$/i;
const NAO_E_APELIDO = /^(where|set|on|using|order|group|limit|left|join|inner|cross|values|as|for|and|returning|do|default|union|having)$/i;

/** As consultas de um arquivo e as tabelas citadas sem a empresa. */
export function lerConsultas(arquivo: string, texto: string): { consultas: number; semAEmpresa: string[] } {
  const fonte = ts.createSourceFile(arquivo, texto, ts.ScriptTarget.ES2021, true);
  const semAEmpresa: string[] = [];
  let consultas = 0;
  const conferir = (consulta: string, linha: number): void => {
    // O nome dado no `with` é da própria consulta: a tabela de verdade está dentro dele.
    const daConsulta = new Set([...consulta.matchAll(/(?:\bwith\s+(?:recursive\s+)?|,\s*)([a-z_]\w*)\s*(?:\([^)]*\)\s*)?as\s+(?:materialized\s+)?\(/gi)].map((m) => m[1]));
    // O nome da tabela pode ter número (`repasse_99_semana`).
    for (const [, como, tabela, segundo] of consulta.matchAll(/\b(from|join|update|into)\s+(?:public\.)?([a-z_]\w*)(?:\s+(?:as\s+)?([a-z]\w*))?/gi)) {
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
