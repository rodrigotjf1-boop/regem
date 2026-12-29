import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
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

const lidos = new Map<string, ts.SourceFile | null>();
function arquivoVizinho(de: string, para: string): ts.SourceFile | null {
  if (!para.startsWith('.')) return null;
  const p = `${join(dirname(de), para)}.ts`;
  if (!lidos.has(p)) lidos.set(p, existsSync(p) ? ts.createSourceFile(p, readFileSync(p, 'utf8'), ts.ScriptTarget.Latest, true) : null);
  return lidos.get(p) ?? null;
}

/** `expect([x, texto.includes(x)]).toEqual([x, false])` e `expect(texto.includes(x)).toBe(false)`: a mesma conferência, escrita de outro jeito (o CI das compras, 28/12). */
function esperaQueNaoTenha(chamada: ts.CallExpression): boolean {
  const lista = ts.isArrayLiteralExpression(chamada.parent) ? chamada.parent : null;
  const oExpect = (lista ?? chamada).parent;
  if (!ts.isCallExpression(oExpect) || !ts.isIdentifier(oExpect.expression) || oExpect.expression.text !== 'expect') return false;
  const compara = oExpect.parent?.parent;
  if (!compara || !ts.isCallExpression(compara)) return false;
  const esperado = compara.arguments[0];
  const dele = lista ? esperado && ts.isArrayLiteralExpression(esperado) && esperado.elements[lista.elements.indexOf(chamada)] : esperado;
  return !!dele && dele.kind === ts.SyntaxKind.FalseKeyword;
}

/**
 * As conferências "não aparece" que podem cair por sorte, com a linha e a procura. Segue a constante do texto e a lista do `for`; com o `caminho`, também o que
 * vem do arquivo vizinho: o número (`import { PIN }`) e a ajuda que monta o texto.
 */
export function conferenciasPorSorte(texto: string, caminho?: string): string[] {
  if (!SORTEIA.test(texto) || !/\.not\s*\.\s*(toContain|toMatch)\(|\.includes\(/.test(texto)) return [];
  const fonte = ts.createSourceFile('x.spec.ts', texto, ts.ScriptTarget.Latest, true);

  const doVizinho = (nome: string): ts.Expression | ts.FunctionDeclaration | null => {
    for (const s of caminho ? fonte.statements : []) {
      const nomes = ts.isImportDeclaration(s) ? s.importClause?.namedBindings : undefined;
      if (!nomes || !ts.isNamedImports(nomes)) continue;
      const e = nomes.elements.find((x) => x.name.text === nome);
      const vizinho = e && arquivoVizinho(caminho as string, ((s as ts.ImportDeclaration).moduleSpecifier as ts.StringLiteral).text);
      if (!e || !vizinho) continue;
      const la = (e.propertyName ?? e.name).text;
      for (const d of vizinho.statements) {
        if (ts.isFunctionDeclaration(d) && d.name?.text === la) return d;
        if (!ts.isVariableStatement(d)) continue;
        for (const v of d.declarationList.declarations) if (ts.isIdentifier(v.name) && v.name.text === la && v.initializer) return v.initializer;
      }
    }
    return null;
  };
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
      const de = daLista(a) ?? daConstante(a, a.text) ?? doVizinho(a.text);
      return de && !ts.isIdentifier(de) && !ts.isFunctionDeclaration(de) ? procuras(de) : [];
    }
    return [];
  };
  /** O que monta o texto procurado: a conta da constante e, se é uma ajuda (`semCodigos(resposta)`), o corpo dela também. */
  const origemDe = (alvo: ts.Expression): string => {
    const conta = (ts.isIdentifier(alvo) && daConstante(alvo, alvo.text)) || alvo;
    const nome = ts.isCallExpression(conta) && ts.isIdentifier(conta.expression) ? conta.expression.text : null;
    const ajuda = nome && (daConstante(conta, nome) ?? doVizinho(nome));
    return `${conta.getText()}${ajuda ? `\n${ajuda.getText()}` : ''}`;
  };

  const achados: string[] = [];
  const conferir = (no: ts.CallExpression, alvo: ts.Expression | undefined): void => {
    const origem = alvo && origemDe(alvo);
    if (!origem || !MONTADO.test(origem) || /semSorteio\(/.test(origem)) return;
    const linha = fonte.getLineAndCharacterOfPosition(no.getStart(fonte)).line + 1;
    for (const p of procuras(no.arguments[0])) if (casaPorSorte(p)) achados.push(`${linha} · ${p.source}`);
  };
  const visitar = (no: ts.Node): void => {
    if (ts.isCallExpression(no) && ts.isPropertyAccessExpression(no.expression)) {
      const { name: metodo, expression: antes } = no.expression;
      if (/^(toContain|toMatch)$/.test(metodo.text) && ts.isPropertyAccessExpression(antes) && antes.name.text === 'not' && ts.isCallExpression(antes.expression))
        conferir(no, antes.expression.arguments[0]);
      else if (metodo.text === 'includes' && esperaQueNaoTenha(no)) conferir(no, antes);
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
      return p === __filename ? [] : conferenciasPorSorte(texto, p).map((a) => `${relative(SRC, p).replace(/\\/g, '/')}:${a}`);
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
    // A outra forma: "[o que se procura, está lá?] é [o mesmo, não]".
    expect(teste(`const t = JSON.stringify(r);\nfor (const x of ['Rua', '279']) expect([x, t.includes(x)]).toEqual([x, false]);`)).toEqual(['4 · 279']);
    expect(teste(`expect(JSON.stringify(r).includes('4321')).toBe(false);`)).toEqual(['3 · 4321']);
    expect(teste(`expect([r.ok, JSON.stringify(r).includes('4321')]).toEqual([true, false]);`)).toEqual(['3 · 4321']);
    // A ajuda que monta o texto sem passar pelo `semSorteio`.
    expect(teste(`const semIds = (v: unknown) => JSON.stringify(v).replace(/x/g, '');\nconst t = semIds(r);\nexpect(t).not.toContain('4321');`)).toEqual(['5 · 4321']);

    expect(teste(`expect(semSorteio(r)).not.toContain('4321');`)).toEqual([]);
    expect(teste(`const texto = semSorteio(await (await pede()).text());\nexpect(texto).not.toContain('4321');`)).toEqual([]);
    expect(teste(`expect(JSON.stringify(r)).not.toContain('21987654321');`)).toEqual([]);
    expect(teste(`expect(JSON.stringify(r)).not.toMatch(/telefone|R\\$/);`)).toEqual([]);
    // "Nenhum id vai à tela": casa com todos, é de propósito.
    expect(teste(`expect(JSON.stringify(r)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);`)).toEqual([]);
    // Está lá, e é para estar.
    expect(teste(`expect([r.ok, JSON.stringify(r).includes('4321')]).toEqual([false, true]);`)).toEqual([]);
    expect(teste(`expect([semSorteio(r).includes('4321'), ['4321'].includes('1')]).toEqual([false, false]);`)).toEqual([]);
    expect(teste(`const semIds = (v: unknown) => semSorteio(v).trim();\nexpect(semIds(r)).not.toContain('4321');`)).toEqual([]);
    // Sem nada sorteado no arquivo, não há sorte.
    expect(conferenciasPorSorte(`it('x', () => { expect(JSON.stringify(r)).not.toContain('4321'); });`)).toEqual([]);
  });

  it('o número e a ajuda que vêm do arquivo vizinho também contam', () => {
    const vizinho = join(__dirname, 'sem-sorteio.teste-spec.ts');
    const texto = (corpo: string) => `import { PIN_DA_GUARDA } from './sem-sorteio.teste-spec';\nconst T = randomUUID();\nit('x', () => {\n${corpo}\n});`;
    expect(existsSync(vizinho)).toBe(true);
    expect(conferenciasPorSorte(texto('expect(JSON.stringify(r)).not.toContain(PIN_DA_GUARDA);'), __filename)).toEqual(['4 · 4321']);
    expect(conferenciasPorSorte(texto('expect(semSorteio(r)).not.toContain(PIN_DA_GUARDA);'), __filename)).toEqual([]);
    // Sem o caminho, o vizinho não se acha: só a varredura o passa.
    expect(conferenciasPorSorte(texto('expect(JSON.stringify(r)).not.toContain(PIN_DA_GUARDA);'))).toEqual([]);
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
    // O resumo cortado, como a versão que a tela devolve; o CNPJ com letras tem 14, e continua à vista.
    expect(semSorteio({ versao: '9c45000e1b7a4f02', outra: 'a1b2c345000d5e6f70819a2b', cnpj: '12ABC34501DE35' })).toBe('{"versao":"<resumo>","outra":"<resumo>","cnpj":"12ABC34501DE35"}');

    expect(semSorteio({ preco_centavos: 4550, preco: '45.50', telefone: '9999999999' })).toBe('{"preco_centavos":4550,"preco":"45.50","telefone":"9999999999"}');
    // O código de barras (44 algarismos) não é um resumo.
    const barras = '34191790010104351004791020150008291070026000';
    expect(semSorteio({ barras })).toContain(barras);
    // A data sem hora também fica.
    expect(semSorteio({ nascimento: '1990-05-20' })).toContain('1990');
  });
});
