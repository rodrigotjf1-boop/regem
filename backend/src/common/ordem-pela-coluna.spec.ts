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
      const visitar = (no: ts.Node): void => {
        if (ts.isNoSubstitutionTemplateLiteral(no) || ts.isTemplateExpression(no)) {
          for (const nome of ordensPelaSaida(no.getText())) achados.push(`${relative(SRC, p).replace(/\\/g, '/')} · ${nome}`);
        }
        ts.forEachChild(no, visitar);
      };
      visitar(ts.createSourceFile(p, texto, ts.ScriptTarget.Latest, true));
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
});
