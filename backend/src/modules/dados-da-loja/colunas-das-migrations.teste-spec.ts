import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// AS TABELAS E COLUNAS QUE AS MIGRATIONS CRIAM, lidas do texto delas (sem banco): é o que deixa a varredura do mapa dos dados de pessoa ver a
// tabela só da nuvem, que o banco do CI não tem. `esquecer-cliente-nuvem.spec.ts` monta um banco com todas elas e confere que esta leitura e o
// banco dão as MESMAS tabelas e colunas: se uma migration nova usar uma forma que esta leitura não conhece, é lá que aparece.

export const PASTA_DAS_MIGRATIONS = join(__dirname, '..', '..', '..', '..', 'database', 'migrations');

/** tabela → coluna → tipo (como está escrito, em minúsculas). */
export type Colunas = Map<string, Map<string, string>>;

/** O texto sem comentário e com as frases entre aspas vazias (uma frase pode trazer "create table" ou uma vírgula). */
function limpo(texto: string): string {
  let saida = '';
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (c === '-' && texto[i + 1] === '-') {
      while (i < texto.length && texto[i] !== '\n') i++;
      saida += '\n';
    } else if (c === '/' && texto[i + 1] === '*') {
      i = texto.indexOf('*/', i + 2);
      if (i < 0) return saida;
      i += 1;
      saida += ' ';
    } else if (c === "'") {
      i++;
      while (i < texto.length && (texto[i] !== "'" || texto[i + 1] === "'")) i += texto[i] === "'" ? 2 : 1;
      saida += "''";
    } else saida += c;
  }
  return saida;
}

/** Do "(" em `de` até o ")" que o fecha: o que está dentro. */
function dentroDosParenteses(texto: string, de: number): string {
  let fundo = 0;
  for (let i = de; i < texto.length; i++) {
    if (texto[i] === '(') fundo++;
    else if (texto[i] === ')' && --fundo === 0) return texto.slice(de + 1, i);
  }
  return texto.slice(de + 1);
}

function pedacos(corpo: string): string[] {
  const p: string[] = [];
  let fundo = 0;
  let inicio = 0;
  for (let i = 0; i < corpo.length; i++) {
    if (corpo[i] === '(') fundo++;
    else if (corpo[i] === ')') fundo--;
    else if (corpo[i] === ',' && fundo === 0) {
      p.push(corpo.slice(inicio, i));
      inicio = i + 1;
    }
  }
  p.push(corpo.slice(inicio));
  return p.map((x) => x.trim()).filter(Boolean);
}

const NAO_E_COLUNA = new Set(['constraint', 'primary', 'unique', 'check', 'foreign', 'exclude', 'like']);
const COLUNA = /^"?([a-z_][a-z0-9_]*)"?\s+(double\s+precision|character\s+varying|timestamp\s+with(?:out)?\s+time\s+zone|time\s+with(?:out)?\s+time\s+zone|"?[a-z_][a-z0-9_.]*"?)(\s*\([^)]*\))?(\s*\[\s*\])?/i;

const guardar = (em: Colunas, tabela: string, pedaco: string) => {
  const m = COLUNA.exec(pedaco);
  if (!m || NAO_E_COLUNA.has(m[1].toLowerCase())) return;
  const t = em.get(tabela) ?? em.set(tabela, new Map()).get(tabela)!;
  if (!t.has(m[1].toLowerCase())) t.set(m[1].toLowerCase(), `${m[2].toLowerCase().replace(/\s+/g, ' ')}${m[4] ? '[]' : ''}`);
};

/** Uma migration por cima do que já foi lido. */
export function lerMigration(texto: string, em: Colunas): void {
  const t = limpo(texto);
  const passos = /create\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?([a-z0-9_]+)"?\s*\(|alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(?:public\.)?"?([a-z0-9_]+)"?\s+([^;]*);|drop\s+table\s+(?:if\s+exists\s+)?(?:public\.)?"?([a-z0-9_]+)"?/gi;
  for (const m of t.matchAll(passos)) {
    if (m[1]) {
      for (const p of pedacos(dentroDosParenteses(t, m.index + m[0].length - 1))) guardar(em, m[1].toLowerCase(), p);
    } else if (m[2]) {
      const tabela = m[2].toLowerCase();
      for (const p of pedacos(m[3])) {
        const mais = /^add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?/i.exec(p);
        const menos = /^drop\s+column\s+(?:if\s+exists\s+)?"?([a-z0-9_]+)"?/i.exec(p);
        const troca = /^rename\s+(?:column\s+)?"?([a-z0-9_]+)"?\s+to\s+"?([a-z0-9_]+)"?/i.exec(p);
        if (mais) guardar(em, tabela, p.slice(mais[0].length));
        else if (menos) em.get(tabela)?.delete(menos[1].toLowerCase());
        else if (troca && em.get(tabela)?.has(troca[1].toLowerCase())) {
          em.get(tabela)!.set(troca[2].toLowerCase(), em.get(tabela)!.get(troca[1].toLowerCase())!);
          em.get(tabela)!.delete(troca[1].toLowerCase());
        }
      }
    } else if (m[4]) em.delete(m[4].toLowerCase());
  }
}

/** Todas as migrations, na ordem. */
export function colunasDasMigrations(): Colunas {
  const em: Colunas = new Map();
  for (const f of readdirSync(PASTA_DAS_MIGRATIONS).filter((n) => n.endsWith('.sql')).sort()) lerMigration(readFileSync(join(PASTA_DAS_MIGRATIONS, f), 'utf8'), em);
  return em;
}
