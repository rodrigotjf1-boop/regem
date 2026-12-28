import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as ts from 'typescript';
import { semSorteio } from './sem-sorteio.teste-spec';

// A guarda do teste que fica vermelho por sorte (ERR-408, 414, 442, 492, 545, 590, e o CI do #1904): "não aparece" procurando um número
// curto num texto que leva uuid ou data-hora. O texto passa pelo `semSorteio` antes.
const SRC = join(__dirname, '..');

/** Sempre os mesmos ids e as mesmas horas: a guarda não pode, ela mesma, depender da sorte. */
function amostra(): { ids: string[]; horas: string[] } {
  let semente = 20261225;
  const sorteia = () => {
    semente = (semente + 0x6d2b79f5) | 0;
    let t = Math.imul(semente ^ (semente >>> 15), 1 | semente);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const hexa = (n: number) => Array.from({ length: n }, () => Math.floor(sorteia() * 16).toString(16)).join('');
  const id = () => `"${hexa(8)}-${hexa(4)}-4${hexa(3)}-${'89ab'[Math.floor(sorteia() * 4)]}${hexa(3)}-${hexa(12)}"`;
  const hora = () => `"${new Date(Date.UTC(2026, 11, 25) + Math.floor(sorteia() * 86_400_000)).toISOString()}"`;
  return { ids: Array.from({ length: 60_000 }, id), horas: Array.from({ length: 20_000 }, hora) };
}
const { ids, horas } = amostra();

/** Cinco algarismos casam com um id a cada 40 mil, e a amostra mal os vê. Só que a trilha inteira leva dezenas de ids e de resumos (o CI do #1950). */
const CINCO = /^[0-9a-f]{5}$/i;
/**
 * A procura casa com um id ou com uma hora POR SORTE: com alguns, e não com todos (quem casa com todos procura a própria forma do id, e
 * essa conferência é de propósito). Quatro algarismos casam com uns 15 dos 60 mil ids; os de cinco se conhecem pela forma.
 */
export function casaPorSorte(procura: RegExp): boolean {
  if (procura.source.split('|').some((x) => CINCO.test(x))) return true;
  return [ids, horas].some((lista) => {
    const casos = lista.filter((x) => procura.test(x)).length;
    return casos >= 5 && casos < lista.length;
  });
}

const SORTEIA = /randomUUID|gen_random_uuid|TEST_PG_URL/;
const MONTADO = /JSON\.stringify\(|\.text\(\)/;

/** As conferências "não aparece" que podem cair por sorte, com a linha e a procura. Segue a constante do texto e a lista do `for`. */
export function conferenciasPorSorte(texto: string): string[] {
  if (!SORTEIA.test(texto) || !/\.not\s*\.\s*(toContain|toMatch)\(/.test(texto)) return [];
  const fonte = ts.createSourceFile('x.spec.ts', texto, ts.ScriptTarget.Latest, true);

  const daConstante = (de: ts.Node, nome: string): ts.Expression | null => {
    for (let n: ts.Node | undefined = de.parent; n; n = n.parent) {
      if (!ts.isBlock(n) && !ts.isSourceFile(n)) continue;
      for (const s of n.statements) {
        if (!ts.isVariableStatement(s)) continue;
        for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === nome && d.initializer) return d.initializer;
      }
    }
    return null;
  };
  const daLista = (nome: ts.Identifier): ts.Expression | null => {
    for (let n: ts.Node | undefined = nome.parent; n; n = n.parent) {
      if (!ts.isForOfStatement(n) || !ts.isVariableDeclarationList(n.initializer)) continue;
      const d = n.initializer.declarations[0].name;
      if (ts.isIdentifier(d) && d.text === nome.text) return ts.isIdentifier(n.expression) ? daConstante(n, n.expression.text) : n.expression;
    }
    return null;
  };
  const procuras = (a: ts.Expression | null | undefined): RegExp[] => {
    if (!a) return [];
    if (ts.isAsExpression(a)) return procuras(a.expression);
    if (ts.isArrayLiteralExpression(a)) return a.elements.flatMap(procuras);
    if (ts.isStringLiteralLike(a)) return a.text ? [new RegExp(a.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))] : [];
    if (ts.isRegularExpressionLiteral(a)) {
      const fim = a.text.lastIndexOf('/');
      return [new RegExp(a.text.slice(1, fim), a.text.slice(fim + 1).replace(/[gy]/g, ''))];
    }
    if (ts.isIdentifier(a)) {
      const de = daLista(a) ?? daConstante(a, a.text);
      return de && !ts.isIdentifier(de) ? procuras(de) : [];
    }
    return [];
  };

  const achados: string[] = [];
  const visitar = (no: ts.Node): void => {
    if (ts.isCallExpression(no) && ts.isPropertyAccessExpression(no.expression) && /^(toContain|toMatch)$/.test(no.expression.name.text)) {
      const nao = no.expression.expression;
      if (ts.isPropertyAccessExpression(nao) && nao.name.text === 'not' && ts.isCallExpression(nao.expression)) {
        const alvo: ts.Expression | undefined = nao.expression.arguments[0];
        const origem = alvo && ((ts.isIdentifier(alvo) && daConstante(no, alvo.text)) || alvo).getText(fonte);
        if (origem && MONTADO.test(origem) && !/semSorteio\(/.test(origem)) {
          const linha = fonte.getLineAndCharacterOfPosition(no.getStart(fonte)).line + 1;
          for (const p of procuras(no.arguments[0])) if (casaPorSorte(p)) achados.push(`${linha} · ${p.source}`);
        }
      }
    }
    ts.forEachChild(no, visitar);
  };
  visitar(fonte);
  return achados;
}

const arquivos = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? arquivos(p) : p.endsWith('spec.ts') ? [p] : [];
  });

describe('o teste não fica vermelho por sorte: número curto não se procura em texto com id ou hora sorteada', () => {
  it('toda conferência "não aparece" sobre um texto montado passa pelo `semSorteio` (common/sem-sorteio.teste-spec.ts)', () => {
    let olhados = 0;
    const achados = arquivos(SRC).flatMap((p) => {
      const texto = readFileSync(p, 'utf8');
      if (SORTEIA.test(texto)) olhados++;
      return p === __filename ? [] : conferenciasPorSorte(texto).map((a) => `${relative(SRC, p).replace(/\\/g, '/')}:${a}`);
    });
    expect(olhados).toBeGreaterThan(200);
    expect(achados).toEqual([]);
  }, 60_000);

  it('a guarda pega o número curto direto, pela constante e pela lista do laço; e deixa passar o que não depende de sorte', () => {
    const teste = (corpo: string) => conferenciasPorSorte(`const T = randomUUID();\nit('x', async () => {\n${corpo}\n});`);
    expect(teste(`expect(JSON.stringify(r)).not.toContain('4321');`)).toEqual(['3 · 4321']);
    expect(teste(`const texto = await (await pede()).text();\nfor (const p of ['Rua', '4321', '21099000']) expect(texto).not.toContain(p);`)).toEqual(['4 · 4321']);
    expect(teste(`const SEGREDOS = ['1990'] as const;\nconst t = JSON.stringify(r);\nfor (const s of SEGREDOS) expect(t).not.toContain(s);`)).toEqual(['5 · 1990']);
    expect(teste(`expect(JSON.stringify(r)).not.toMatch(/FULANO|\\d{8}/);`)).toHaveLength(1);
    // Cinco algarismos, sozinhos ou entre as alternativas.
    expect(teste(`expect(JSON.stringify(r)).not.toContain('54321');`)).toEqual(['3 · 54321']);
    expect(teste(`expect(JSON.stringify(r)).not.toMatch(/FULANO|90000/);`)).toHaveLength(1);
    // O valor escrito que casa com o décimo de segundo da hora.
    expect(teste(`expect(JSON.stringify(r)).not.toContain('52.9');`)).toHaveLength(1);

    expect(teste(`expect(semSorteio(r)).not.toContain('4321');`)).toEqual([]);
    expect(teste(`const texto = semSorteio(await (await pede()).text());\nexpect(texto).not.toContain('4321');`)).toEqual([]);
    expect(teste(`expect(JSON.stringify(r)).not.toContain('21987654321');`)).toEqual([]);
    expect(teste(`expect(JSON.stringify(r)).not.toMatch(/telefone|R\\$/);`)).toEqual([]);
    // "Nenhum id vai à tela": casa com todos, é de propósito.
    expect(teste(`expect(JSON.stringify(r)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);`)).toEqual([]);
    // Sem nada sorteado no arquivo, não há sorte.
    expect(conferenciasPorSorte(`it('x', () => { expect(JSON.stringify(r)).not.toContain('4321'); });`)).toEqual([]);
  });

  it('o `semSorteio` tira o id, a hora e o resumo, e o valor que vazou continua à vista', () => {
    const sorteado = {
      versao: 'a9b72ec087f4fa5adfccce1c41954550', // o resumo que derrubou o CI do #1067
      loja_id: '0b1e6915-4550-4c1e-9a3f-00000000a455', // o id que derrubou o do #875
      gerado_em: '2026-11-16T20:09:23.512Z', // "3.5" na hora
      do_banco: '2026-11-16 17:09:23.512034-03',
    };
    expect(semSorteio(sorteado)).toBe('{"versao":"<resumo>","loja_id":"<uuid>","gerado_em":"<hora>","do_banco":"<hora>"}');
    expect(semSorteio(JSON.stringify(sorteado))).toBe(semSorteio(sorteado));
    expect(semSorteio(undefined)).toBe('');

    expect(semSorteio({ preco_centavos: 4550, preco: '45.50', telefone: '9999999999' })).toBe('{"preco_centavos":4550,"preco":"45.50","telefone":"9999999999"}');
    // O código de barras (44 algarismos) não é um resumo.
    const barras = '34191790010104351004791020150008291070026000';
    expect(semSorteio({ barras })).toContain(barras);
    // A data sem hora também fica.
    expect(semSorteio({ nascimento: '1990-05-20' })).toContain('1990');
  });
});
