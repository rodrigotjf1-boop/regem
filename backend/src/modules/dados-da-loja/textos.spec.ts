import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';

// O QUE ESTA ÁREA NUNCA DIZ: que "não foi nada"; que a pessoa mande foto de documento; que dado ou imagem vá por conversa ou e-mail; que "sou eu"
// basta. E nenhum travessão, que na tela da loja parece defeito. A varredura lê os textos dos arquivos, no servidor e na tela, e não os comentários.

const RAIZ = join(__dirname, '..', '..', '..', '..');
/** Cada pasta, com quantos textos ela tem no mínimo: se o jeito de escrever mudar e a varredura deixar de ler, ela não passa em branco. */
const PASTAS: [string, number][] = [
  ['backend/src/modules/dados-da-loja', 300],
  ['frontend/src/components/dados-da-loja', 300],
  ['frontend/src/components/copia-publica', 20],
  ['frontend/src/app/dados-da-loja', 5],
  ['frontend/src/app/d', 2],
];
/** O que fala do pedido de dados fora das pastas: os avisos e a conversa do Mister, as contas da tela, e por onde pedir, no cardápio e na página de vagas. */
const SOLTOS: [string, number][] = [
  ['backend/src/modules/mister/mister-avisos-dados-da-loja.ts', 20],
  ['backend/src/modules/mister/mister-avisos-dos-casos.ts', 15],
  ['backend/src/modules/mister/mister-dados-ferramentas.ts', 40],
  ['backend/src/modules/mister/mister-acoes-dados.ts', 30],
  ['backend/src/modules/mister/mister-dados.service.ts', 5],
  ['backend/src/modules/mister/mister-dados-avaliacao.ts', 10],
  ['frontend/src/lib/dados-da-loja.ts', 40],
  ['frontend/src/lib/cameras-da-loja.ts', 20],
  ['frontend/src/lib/casos-da-loja.ts', 20],
  ['frontend/src/lib/api-dados-da-loja.ts', 20],
  ['frontend/src/lib/api-copia-publica.ts', 5],
  ['frontend/src/lib/pedir-dados.ts', 3],
  ['frontend/src/components/loja/pedir-dados.tsx', 2],
  ['frontend/src/components/vagas/publico/pedir-dados.tsx', 2],
];

interface Texto { onde: string; frase: string }

/** Os textos de um arquivo, frase a frase. A consulta ao banco (`sql`), o nome do módulo importado e o comentário não são texto. */
function textosDe(arquivo: string, conteudo: string): Texto[] {
  const fonte = ts.createSourceFile(arquivo, conteudo, ts.ScriptTarget.ES2021, true, arquivo.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const achados: Texto[] = [];
  const guardar = (no: ts.Node, texto: string) => {
    const linha = fonte.getLineAndCharacterOfPosition(no.getStart(fonte)).line + 1;
    for (const frase of texto.split(/[.!?\n]+/)) if (/\p{L}{2}|[—–]/u.test(frase)) achados.push({ onde: `${arquivo}:${linha}`, frase: frase.replace(/\s+/g, ' ').trim() });
  };
  const andar = (no: ts.Node): void => {
    if (ts.isImportDeclaration(no) || ts.isExportDeclaration(no) || ts.isLiteralTypeNode(no)) return;
    if (ts.isTaggedTemplateExpression(no) && no.tag.getText(fonte) === 'sql') return;
    if (ts.isStringLiteral(no) || ts.isNoSubstitutionTemplateLiteral(no) || ts.isJsxText(no)) guardar(no, no.text);
    if (ts.isTemplateExpression(no)) guardar(no, [no.head.text, ...no.templateSpans.map((s) => s.literal.text)].join('X'));
    ts.forEachChild(no, andar);
  };
  andar(fonte);
  return achados;
}

const NEGA = /(?<!\p{L})(n[ãa]o|nem|nunca|ningu[ée]m|sem|nenhum\p{L}*)(?!\p{L})/iu;
const REGRAS: Record<string, (frase: string) => boolean> = {
  'tem travessão': (f) => /[—–]/.test(f),
  'diz que não foi nada': (f) => /n[ãa]o (foi|[ée]|houve|aconteceu) nada|tranquil|sem risco|nada de mais/i.test(f),
  'pede foto do documento': (f) => (/(?<!\p{L})foto\p{L}*[^,;:]*(documento|identidade|crach|(?<!\p{L})(rg|cnh)(?!\p{L}))/iu.test(f) || /(?<!\p{L})(mand|envi)\p{L}*[^,;:]*documento/iu.test(f)) && !NEGA.test(f),
  'manda dado ou imagem por conversa': (f) =>
    /(?<!\p{L})(mand|envi|repass)\p{L}*[^,;:]*(c[óo]pia|grava[çc]|v[íi]deo|imagem|imagens|dados|arquivo)[^,;:]*(conversa|whatsapp|e-?mail|mensagem)/iu.test(f) && !NEGA.test(f),
  'aceita a palavra da pessoa como prova': (f) => /basta (a pessoa )?(dizer|falar|confirmar)|(?<!\p{L})sou eu(?!\p{L})/iu.test(f) && !NEGA.test(f),
};
const oQueNaoPode = (t: Texto[]): string[] => t.flatMap(({ onde, frase }) => Object.entries(REGRAS).filter(([, pega]) => pega(frase)).map(([regra]) => `${onde} · ${regra}: ${frase}`));

const daPasta = (pasta: string): string[] =>
  readdirSync(join(RAIZ, pasta), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? daPasta(`${pasta}/${e.name}`) : /\.tsx?$/.test(e.name) && !/spec\.tsx?$/.test(e.name) ? [`${pasta}/${e.name}`] : [],
  );

describe('os textos dos dados da loja', () => {
  it.each(PASTAS)('nada do que não se diz em %s', (pasta, minimo) => {
    const textos = daPasta(pasta).flatMap((a) => textosDe(a, readFileSync(join(RAIZ, a), 'utf8')));
    expect(oQueNaoPode(textos)).toEqual([]);
    expect(textos.length).toBeGreaterThan(minimo);
  });

  it.each(SOLTOS)('nem em %s', (arquivo, minimo) => {
    const textos = textosDe(arquivo, readFileSync(join(RAIZ, arquivo), 'utf8'));
    expect(oQueNaoPode(textos)).toEqual([]);
    expect(textos.length).toBeGreaterThan(minimo);
  });

  it('a guarda reprova cada uma, também partida num modelo ou solta na tela, e deixa passar a que diz para não fazer', () => {
    const pega = (codigo: string, arquivo = 'x.ts') => oQueNaoPode(textosDe(arquivo, codigo)).map((x) => x.split(' · ')[1].split(':')[0]);
    expect(pega(`const a = 'Pedido — feito';`)).toEqual(['tem travessão']);
    expect(pega(`const a = 'Pode apagar a conta. Não foi nada!';`)).toEqual(['diz que não foi nada']);
    expect(pega('const a = `Oi, ${nome}. Mande a foto do seu documento por aqui.`;')).toEqual(['pede foto do documento']);
    expect(pega('const a = `Mandamos a gravação ${dia} pela conversa`;')).toEqual(['manda dado ou imagem por conversa']);
    expect(pega('const T = () => <p>Mande a cópia pelo WhatsApp</p>;', 'x.tsx')).toEqual(['manda dado ou imagem por conversa']);
    expect(pega(`const a = 'Basta a pessoa dizer o nome';`)).toEqual(['aceita a palavra da pessoa como prova']);
    expect(
      pega(`
        // Comentário — com travessão.
        import x from './nao-foi-nada';
        const b = sql\`select 1 -- não foi nada\`;
        const c = ['Não mande o vídeo por conversa.', 'Peça um documento com foto e compare com o rosto.', 'Ninguém tira foto do documento.', 'Mande o link de um jeito e o código de outro.'];
      `),
    ).toEqual([]);
  });
});
