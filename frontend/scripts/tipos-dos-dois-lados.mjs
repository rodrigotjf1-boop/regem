// O QUE OS CONFERIDORES DAS COMPRAS USAM PARA COMPARAR A TELA COM A PORTA: os campos de cada `type`, abertos até as folhas e com os que podem vir
// nulos (V74, ERR-1919), as listas e as constantes do servidor, e os campos de cada DTO (V100, V158). Só lê os arquivos, pela árvore do TypeScript.
// Usado por `check-compras-prontas.mjs`, `check-compras-entrega.mjs` e `check-caixa-90-dias.mjs`.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

export const ler = (arquivo) => ts.createSourceFile(arquivo, readFileSync(arquivo, 'utf8'), ts.ScriptTarget.ES2022, true);
/** Os `type` e as `interface` de vários arquivos, pelo nome. A interface vale como o tipo dos campos dela. */
export const tiposDe = (...arquivos) =>
  new Map(
    arquivos.flatMap((a) =>
      ler(a).statements.flatMap((t) => (ts.isTypeAliasDeclaration(t) ? [[t.name.text, t.type]] : ts.isInterfaceDeclaration(t) ? [[t.name.text, ts.factory.createTypeLiteralNode(t.members)]] : [])),
    ),
  );
const nulo = (t) => ts.isLiteralTypeNode(t) && t.literal.kind === ts.SyntaxKind.NullKeyword;
export const textos = (t) => (ts.isUnionTypeNode(t) ? [...t.types] : [t]).filter((x) => ts.isLiteralTypeNode(x) && ts.isStringLiteral(x.literal)).map((x) => x.literal.text);
/** As palavras de um tipo feito de textos, com as dos tipos que ele junta, em ordem. */
export const palavras = (tipos, t) =>
  (ts.isUnionTypeNode(t) ? [...t.types] : [t])
    .flatMap((x) => (ts.isTypeReferenceNode(x) && tipos.has(x.typeName.getText()) ? palavras(tipos, tipos.get(x.typeName.getText())) : textos(x)))
    .sort();

/** Os campos de um tipo, abertos até as folhas: ".entrega.dia", ".limite.hora?" (pode vir nulo), ".itens[].nome". */
function campos(tipo, tipos, onde = '') {
  if (ts.isParenthesizedTypeNode(tipo) || ts.isTypeOperatorNode(tipo)) return campos(tipo.type, tipos, onde);
  if (ts.isArrayTypeNode(tipo)) return campos(tipo.elementType, tipos, `${onde}[]`);
  if (ts.isTypeLiteralNode(tipo)) return tipo.members.flatMap((m) => campos(m.type, tipos, `${onde}.${m.name.text}`));
  if (ts.isIntersectionTypeNode(tipo)) return tipo.types.flatMap((t) => campos(t, tipos, onde));
  if (ts.isUnionTypeNode(tipo)) {
    const cheios = tipo.types.filter((t) => !nulo(t));
    const lugar = cheios.length < tipo.types.length ? `${onde}?` : onde;
    return cheios.length === 1 ? campos(cheios[0], tipos, lugar) : [lugar];
  }
  if (ts.isTypeReferenceNode(tipo)) {
    const nome = tipo.typeName.getText();
    const [de, quais] = tipo.typeArguments ?? [];
    if (nome === 'Pick') return textos(quais).map((c) => `${onde}.${c}`);
    if (nome === 'Omit') return campos(de, tipos, onde).filter((c) => !textos(quais).includes(c.slice(onde.length + 1).split(/[.?[]/)[0]));
    // A lista de situações e o que vem de outro arquivo contam como folha.
    if (tipos.has(nome) && !textos(tipos.get(nome)).length) return campos(tipos.get(nome), tipos, onde);
  }
  return [onde];
}
export const camposDe = (tipos, nome) => {
  assert.ok(tipos.has(nome), `o tipo ${nome} não foi achado`);
  return campos(tipos.get(nome), tipos).sort();
};

/**
 * Compara um valor de verdade (a resposta gravada do servidor) com um tipo exportado do arquivo, por dentro: o que a tela lê e o servidor não
 * manda, o que ele manda e o tipo não tem, e o que veio de outro jeito (ERR-1919). Devolve as diferenças, com o lugar de cada uma.
 */
export function comparador(arquivo) {
  const programa = ts.createProgram([arquivo], { strict: true, noEmit: true, types: [], target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, skipLibCheck: true });
  const tc = programa.getTypeChecker();
  const doArquivo = tc.getExportsOfModule(tc.getSymbolAtLocation(programa.getSourceFile(arquivo)));
  const F = ts.TypeFlags;
  const comparar = (valor, tipo, onde) => {
    const errado = (o) => [`${onde}: ${o}, e veio ${JSON.stringify(valor)?.slice(0, 60)}`];
    if (tipo.isUnion()) {
      // O nulo não disputa com o objeto: senão, a diferença que apareceria é "nulo, e veio um objeto".
      const cabem = tipo.types.filter((t) => valor === null || !(t.flags & F.Null));
      return cabem.map((t) => comparar(valor, t, onde)).sort((a, b) => a.length - b.length)[0];
    }
    if (tipo.flags & F.Null) return valor === null ? [] : errado('nulo');
    if (tipo.flags & (F.StringLiteral | F.NumberLiteral)) return valor === tipo.value ? [] : errado(JSON.stringify(tipo.value));
    if (tipo.flags & F.BooleanLiteral) return valor === (tipo.intrinsicName === 'true') ? [] : errado(tipo.intrinsicName);
    if (tipo.flags & F.String) return typeof valor === 'string' ? [] : errado('um texto');
    if (tipo.flags & F.Number) return typeof valor === 'number' ? [] : errado('um número');
    if (tc.isArrayType(tipo)) return Array.isArray(valor) ? valor.flatMap((v, i) => comparar(v, tc.getTypeArguments(tipo)[0], `${onde}[${i}]`)) : errado('uma lista');
    if (!(tipo.flags & (F.Object | F.Intersection))) return valor === undefined ? [] : errado(tc.typeToString(tipo));
    if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) return errado('um objeto');
    const daTela = tc.getPropertiesOfType(tipo);
    return [
      ...daTela.flatMap((p) => {
        if (p.name in valor) return comparar(valor[p.name], tc.getTypeOfSymbol(p), `${onde}.${p.name}`);
        return p.flags & ts.SymbolFlags.Optional ? [] : [`${onde}.${p.name}: a tela lê, e o servidor não manda`];
      }),
      ...Object.keys(valor).filter((k) => !daTela.some((p) => p.name === k)).map((k) => `${onde}.${k}: o servidor manda, e o tipo da tela não tem`),
    ];
  };
  return (valor, nome, onde) => {
    const simbolo = doArquivo.find((s) => s.name === nome);
    assert.ok(simbolo, `${nome} não está em ${arquivo}`);
    return comparar(valor, tc.getDeclaredTypeOfSymbol(simbolo), onde);
  };
}

/** O valor de um `const NOME = …`, exportado ou não. */
export function valorDe(arquivo, nome) {
  for (const n of ler(arquivo).statements.filter(ts.isVariableStatement))
    for (const d of n.declarationList.declarations) if (d.name.getText() === nome) return ts.isAsExpression(d.initializer) ? d.initializer.expression : d.initializer;
  throw new Error(`${nome} não está em ${arquivo}`);
}
export const listaDe = (arquivo, nome) => valorDe(arquivo, nome).elements.map((e) => (ts.isNumericLiteral(e) ? Number(e.text) : e.text));
export const chavesDe = (arquivo, nome) => valorDe(arquivo, nome).properties.map((p) => p.name.getText()).sort();
/** O texto de uma função exportada, para rodar aqui a da porta. */
export const funcaoDe = (arquivo, nome) => ler(arquivo).statements.find((n) => ts.isFunctionDeclaration(n) && n.name?.text === nome).getText();

/** Os campos de cada DTO destes arquivos, com os do que ele estende. */
export function dtosDe(...arquivos) {
  const classes = arquivos.flatMap((a) => [...ler(a).statements].filter(ts.isClassDeclaration));
  return function camposDoDto(classe) {
    const c = classes.find((n) => n.name?.text === classe);
    assert.ok(c, `${classe} não está nos DTOs`);
    const mae = c.heritageClauses?.[0]?.types[0].expression.getText();
    return [...(mae ? camposDoDto(mae) : []), ...c.members.filter(ts.isPropertyDeclaration).map((m) => m.name.getText())].sort();
  };
}

/** Todo arquivo de código de uma pasta, juntos: para saber se um texto existe nela. */
export const fonteDe = (pasta) =>
  readdirSync(pasta, { withFileTypes: true })
    .map((a) => (a.isDirectory() ? fonteDe(join(pasta, a.name)) : /\.tsx?$/.test(a.name) && !/spec\.ts$/.test(a.name) ? readFileSync(join(pasta, a.name), 'utf8') : ''))
    .join('\n');

/** As rotas de um controlador: "POST /compras-prontas/diferencas/x/foto". */
export const rotasDe = (arquivo, base) => [...readFileSync(arquivo, 'utf8').matchAll(/@(Get|Post|Put|Patch|Delete)\('([^']+)'\)/g)].map((m) => `${m[1].toUpperCase()} ${base}/${m[2].replace(/:\w+/g, 'x')}`);

export const emJs = (texto) => ts.transpileModule(texto, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
export const semNbsp = (s) => String(s).replace(/\u00a0|\u202f/g, ' ');

/** Conta os casos e põe o nome do caso na frente do que falhou. */
export function contador() {
  let casos = 0;
  const caso = async (nome, conferir) => {
    try {
      await conferir();
    } catch (e) {
      e.message = `${nome}: ${e.message}`;
      throw e;
    }
    casos++;
  };
  return { caso, quantos: () => casos };
}
