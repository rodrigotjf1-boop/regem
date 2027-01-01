import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as ts from 'typescript';

/**
 * AJUDA DE TESTE: os textos que uma pessoa lê, tirados do código pela árvore do TypeScript (e não por expressão regular): o que está entre
 * aspas, o modelo de texto com os buracos e o que está solto no JSX. Ficam de fora o que não é texto de gente: importação, tipo, SQL, a
 * linha de log do servidor e a palavra solta (chave, classe, nome de campo).
 */

export const RAIZ_DO_REPO = join(__dirname, '../../..');

export interface TextoLido {
  /** O arquivo desde a raiz do repositório, com barra normal. */
  arquivo: string;
  linha: number;
  texto: string;
}

export const caminhoCurto = (arquivo: string): string => relative(RAIZ_DO_REPO, arquivo).replace(/\\/g, '/');

export function arquivosDe(pasta: string): string[] {
  const inteira = join(RAIZ_DO_REPO, pasta);
  if (!existsSync(inteira)) return [];
  return readdirSync(inteira)
    .map((n) => join(inteira, n))
    .flatMap((p) => (statSync(p).isDirectory() ? arquivosDe(caminhoCurto(p)) : /\.tsx?$/.test(p) && !/spec\.tsx?$/.test(p) ? [caminhoCurto(p)] : []));
}

const LOG = /(?:^|\.)(?:log|logger|console)\.\w+$/;
const ROTA = /^(?:GET|POST|PUT|PATCH|DELETE) \//;
/** As palavras da busca (o que a pessoa pode digitar) e o nome do botão, que se escreve como está na tela. */
const CAMPO_QUE_NAO_SE_LE = new Set(['palavras', 'botoes']);

/** `pular`: o nome da função (ou componente) cujo texto não entra. */
export function textosDoArquivo(arquivo: string, pular: readonly string[] = []): TextoLido[] {
  return textosDoCodigo(arquivo, readFileSync(join(RAIZ_DO_REPO, arquivo), 'utf8'), pular);
}

export function textosDoCodigo(arquivo: string, codigo: string, pular: readonly string[] = []): TextoLido[] {
  const fonte = ts.createSourceFile(arquivo, codigo, ts.ScriptTarget.Latest, true, arquivo.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const textos: TextoLido[] = [];
  const guardar = (no: ts.Node, texto: string): void => {
    const limpo = texto.replace(/\s+/g, ' ').trim();
    // Palavra solta é chave, classe ou nome de campo; o rótulo de uma palavra só ("Token") é o que fica de fora desta prova.
    if (/\s/.test(limpo) && !ROTA.test(limpo)) textos.push({ arquivo, linha: fonte.getLineAndCharacterOfPosition(no.getStart(fonte)).line + 1, texto: limpo });
  };
  const andar = (no: ts.Node): void => {
    if (ts.isImportDeclaration(no) || ts.isTypeNode(no)) return;
    if (ts.isTaggedTemplateExpression(no) && /sql/i.test(no.tag.getText(fonte))) return;
    if (ts.isCallExpression(no) && LOG.test(no.expression.getText(fonte))) return;
    if (ts.isFunctionDeclaration(no) && no.name && pular.includes(no.name.text)) return;
    if (ts.isVariableDeclaration(no) && ts.isIdentifier(no.name) && pular.includes(no.name.text)) return;
    if (ts.isPropertyAssignment(no) && CAMPO_QUE_NAO_SE_LE.has(no.name.getText(fonte))) return;
    if (ts.isStringLiteralLike(no)) return guardar(no, no.text);
    if (ts.isTemplateExpression(no)) {
      guardar(no, [no.head.text, ...no.templateSpans.map((s) => `…${s.literal.text}`)].join(''));
      no.templateSpans.forEach((s) => andar(s.expression));
      return;
    }
    if (ts.isJsxText(no)) return guardar(no, no.text);
    ts.forEachChild(no, andar);
  };
  andar(fonte);
  return textos;
}
