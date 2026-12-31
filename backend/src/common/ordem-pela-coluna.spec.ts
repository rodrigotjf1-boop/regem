import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as ts from 'typescript';

// Guarda da LIC-461 (reincidiu no cardápio de papel): no Postgres, o nome solto no `order by` é procurado primeiro entre as
// colunas de SAÍDA. Em `to_char(criado_em …SS) as criado_em … order by criado_em desc` a ordem é a do TEXTO, ao segundo: duas
// linhas no mesmo segundo empatam e o desempate (quase sempre o id) sorteia qual é "a última". A ordem vai qualificada pela
// tabela (`p.criado_em`) ou a saída ganha outro nome.
const SRC = join(__dirname, '..');

/** As consultas em que o texto ordena igual à coluna, com o motivo. */
const PODE: Readonly<Record<string, string>> = {
  'modules/mister/mister-vigia.service.ts · quando': 'o lembrete é marcado ao minuto, e o desempate é o `criado_em` da tabela',
};

/** Os nomes de data-hora que a consulta ordena pela saída, já arredondada pelo `to_char` (com microssegundos não arredonda). */
export function ordensPelaSaida(consulta: string): string[] {
  const arredondadas = new Set<string>();
  for (const m of consulta.matchAll(/to_char\(((?:[^()]|\([^()]*\))*)\)\s+as\s+(\w+)/gi)) {
    if (/HH24/.test(m[1]) && /SS/.test(m[1]) && !/SS\.US/.test(m[1])) arredondadas.add(m[2].toLowerCase());
  }
  if (!arredondadas.size) return [];
  const ruins: string[] = [];
  for (const o of consulta.matchAll(/order\s+by\s+([^)`]*)/gi)) {
    for (const parte of o[1].split(/\blimit\b|\boffset\b|\bfor\s+update\b/i)[0].split(',')) {
      const nome = /^\s*(\w+)\s*(?:asc|desc)?\s*(?:nulls\s+(?:first|last))?\s*$/i.exec(parte)?.[1]?.toLowerCase();
      if (nome && arredondadas.has(nome)) ruins.push(nome);
    }
  }
  return ruins;
}

/**
 * Os pedaços de consulta que o arquivo guarda fora dela: a constante com as colunas (`const LINHA = sql`…``) e o ajudante da data-hora
 * (`const iso = (c) => sql.raw(`to_char(…)`)`). Sem abri-los, a guarda não via a ordem pela saída de nenhum dos dois (ERR-2147).
 */
function pedacosDe(fonte: ts.SourceFile): Map<string, ts.Node> {
  const pedacos = new Map<string, ts.Node>();
  const primeiroModelo = (no: ts.Node): ts.Node | undefined =>
    ts.isNoSubstitutionTemplateLiteral(no) || ts.isTemplateExpression(no) ? no : ts.forEachChild(no, primeiroModelo);
  const visitar = (no: ts.Node): void => {
    const nome = ts.isVariableDeclaration(no) && ts.isIdentifier(no.name) && no.initializer ? no.name.text : ts.isFunctionDeclaration(no) ? no.name?.text : undefined;
    // Só o que é um pedaço: a constante e o ajudante curtos, e não o serviço inteiro que por acaso tem um modelo dentro.
    if (nome && no.getText().length < 3000 && /to_char\(|\$\{/i.test(no.getText())) {
      const modelo = primeiroModelo(no);
      if (modelo) pedacos.set(nome, modelo);
    }
    ts.forEachChild(no, visitar);
  };
  visitar(fonte);
  return pedacos;
}

/** O texto da consulta com os pedaços abertos no lugar em que entram. */
function porExtenso(modelo: ts.Node, pedacos: Map<string, ts.Node>, fundo = 0): string {
  if (!ts.isTemplateExpression(modelo)) return ts.isNoSubstitutionTemplateLiteral(modelo) ? modelo.text : modelo.getText();
  return modelo.templateSpans.reduce((texto, parte) => {
    const e = parte.expression;
    const nome = ts.isIdentifier(e) ? e.text : ts.isCallExpression(e) && ts.isIdentifier(e.expression) ? e.expression.text : null;
    const dentro = ts.isTaggedTemplateExpression(e) ? e.template : nome ? pedacos.get(nome) : undefined;
    return `${texto}${dentro && dentro !== modelo && fundo < 4 ? porExtenso(dentro, pedacos, fundo + 1) : 'x'}${parte.literal.text}`;
  }, modelo.head.text);
}

/** As ordens pela saída de cada consulta escrita no arquivo. */
export function ordensDoArquivo(nome: string, texto: string): string[] {
  const fonte = ts.createSourceFile(nome, texto, ts.ScriptTarget.Latest, true);
  const pedacos = pedacosDe(fonte);
  const achados: string[] = [];
  const visitar = (no: ts.Node): void => {
    if (ts.isNoSubstitutionTemplateLiteral(no) || ts.isTemplateExpression(no)) achados.push(...ordensPelaSaida(no.getText()), ...ordensPelaSaida(porExtenso(no, pedacos)));
    ts.forEachChild(no, visitar);
  };
  visitar(fonte);
  return [...new Set(achados)];
}

const arquivos = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? arquivos(p) : p.endsWith('.ts') && !p.endsWith('spec.ts') ? [p] : [];
  });

describe('a ordem vai pela coluna da tabela, nunca pela data-hora já arredondada da saída (LIC-461)', () => {
  it('nenhuma consulta do backend ordena pelo texto do `to_char`', () => {
    const achados: string[] = [];
    let olhados = 0;
    for (const p of arquivos(SRC)) {
      const texto = readFileSync(p, 'utf8');
      if (!/to_char\(/i.test(texto) || !/order\s+by/i.test(texto)) continue;
      olhados++;
      for (const nome of ordensDoArquivo(p, texto)) achados.push(`${relative(SRC, p).replace(/\\/g, '/')} · ${nome}`);
    }
    expect(olhados).toBeGreaterThan(20);
    expect([...new Set(achados)].filter((a) => !PODE[a])).toEqual([]);
    // A exceção que deixou de existir sai da lista.
    expect(Object.keys(PODE).filter((a) => !achados.includes(a))).toEqual([]);
  });

  it('o padrão pega o defeito e deixa passar o que ordena certo', () => {
    const iso = `to_char(criado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
    expect(ordensPelaSaida(`select distinct on (chave) id::text as id, ${iso} as criado_em from t order by chave, criado_em desc, id desc`)).toEqual(['criado_em']);
    expect(ordensPelaSaida(`select ${iso} as quando from t order by quando limit 1`)).toEqual(['quando']);
    expect(ordensPelaSaida(`select ${iso} as criado_em from t p order by p.criado_em desc`)).toEqual([]);
    expect(ordensPelaSaida(`select ${iso} as saiu_em from t order by criado_em desc`)).toEqual([]);
    expect(ordensPelaSaida(`select ${iso.replace('SS', 'SS.US')} as criado_em from t order by criado_em desc`)).toEqual([]);
    expect(ordensPelaSaida(`select to_char(dia, 'YYYY-MM-DD') as dia from t order by dia`)).toEqual([]);
  });

  it('enxerga a coluna que vem do ajudante ou da constante, também dentro do `union`', () => {
    const iso = "const iso = (c: string) => sql.raw(`to_char(${c} at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')`);\n";
    const arquivo = (consulta: string, antes = iso): string[] => ordensDoArquivo('x.ts', `${antes}const r = db.execute(sql\`${consulta}\`);`);
    expect(arquivo("select * from (select id, ${iso('v.em')} as em from v union all select id, ${iso('g.em')} from g) x order by em desc, id limit ${N}")).toEqual(['em']);
    expect(arquivo("select ${LINHA} from t order by criado_em desc limit 1", `${iso}const LINHA = sql\`id::text as id, \${iso('criado_em')} as criado_em\`;\n`)).toEqual(['criado_em']);
    expect(arquivo("select * from (select id, ${iso('v.em')} as em, v.em as ordem from v) x order by x.ordem desc, x.id")).toEqual([]);
    expect(arquivo("select ${iso('t.em')} as em from t order by em", iso.replace('SS', 'SS.US'))).toEqual([]);
  });
});
