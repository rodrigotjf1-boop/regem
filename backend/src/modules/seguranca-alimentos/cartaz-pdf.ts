// pdfkit é CommonJS (`module.exports = PDFDocument`): sem esModuleInterop, `import PDFDocument from` compila e vira `undefined`
// em execução (ERR-1829).
import PDFDocument = require('pdfkit');
import { paraAFonte } from '../cardapio-papel/pdf-da-folha';
import { citarNorma, NORMAS, numeroQueValeOuVem } from '../cozinha/regras-da-cozinha';

// O CARTAZ DE LAVAR AS MÃOS: uma folha A4, com cada passo desenhado, para pôr nas pias só de mãos e nos banheiros (RDC 216/2004, itens 4.3.2 e
// 4.6.4; Portaria CVS 3/2026, arts. 17 e 18). Preto no branco, sai em qualquer impressora. Os desenhos são feitos aqui, em traço: nenhuma imagem
// de outra pessoa. O tempo de esfregar só sai onde a regra do estado o diz: a nacional não dá número.

export interface Cartaz {
  titulo: string;
  /** "Esfregue por 40 segundos ou mais", ou nulo onde a regra não dá o tempo. */
  tempo: string | null;
  passos: ReadonlyArray<{ faz: string; como: string }>;
  quando: readonly string[];
  naCozinha: string;
  regra: string;
}

/** O que está escrito no cartaz da loja. Puro: é o que o teste confere. */
export function textoDoCartaz(uf: string | null, hoje: string): Cartaz {
  const segundos = numeroQueValeOuVem('maos_segundos', uf, hoje)?.valor;
  const cartaz = numeroQueValeOuVem('cartaz_das_maos', uf, hoje);
  const doEstado = cartaz?.norma.uf ? `, e ${citarNorma(cartaz)}` : '';
  return {
    titulo: 'Lave as mãos assim',
    tempo: segundos ? `Esfregue por ${segundos} segundos ou mais` : null,
    passos: [
      { faz: 'Molhe', como: 'as mãos e os antebraços' },
      { faz: 'Ponha o sabonete', como: 'líquido e sem cheiro' },
      { faz: 'Esfregue as palmas', como: 'uma na outra' },
      { faz: 'Esfregue as costas', como: 'das duas mãos, e entre os dedos' },
      { faz: 'Esfregue as unhas', como: 'e os polegares, os punhos e os antebraços' },
      { faz: 'Enxágue', como: 'as mãos e os antebraços, até sair o sabonete' },
      { faz: 'Seque com papel', como: 'e ponha na lixeira, sem tocar nela' },
      { faz: 'Passe o antisséptico', como: 'se o sabonete não for antisséptico' },
    ],
    quando: [
      'Ao chegar, e toda vez que parar e voltar',
      'Antes de tocar na comida pronta',
      'Depois do banheiro',
      'Depois de tossir, espirrar ou mexer no cabelo',
      'Depois do lixo, do pano e da limpeza',
      'Depois do dinheiro, do cartão e do celular',
      'Depois de mexer em caixa, saco, garrafa e sapato',
      'Depois de tocar em comida crua',
    ],
    naCozinha: 'Na cozinha: cabelo preso e coberto, unha curta e sem esmalte, sem anel, brinco, pulseira nem relógio.',
    regra: `Regra: ${NORMAS.rdc_216_2004.nome}, itens 4.3.2 e 4.6.4${doEstado}`,
  };
}

const TINTA = '#000000';
const PAPEL = '#FFFFFF';
const CLARO = '#E6EAEE';
const MARGEM = 32;

export function pdfDoCartaz(c: Cartaz): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 0, lang: 'pt-BR', displayTitle: true, info: { Title: paraAFonte(c.titulo), Author: 'Regem' } });
  const pedacos: Buffer[] = [];
  doc.on('data', (p: Buffer) => pedacos.push(p));
  const pronto = new Promise<Buffer>((ok, falhou) => {
    doc.on('end', () => ok(Buffer.concat(pedacos)));
    doc.on('error', falhou);
  });
  const largura = doc.page.width - 2 * MARGEM;
  const escrever = (t: string, x: number, y: number, l: number, tamanho: number, o: { forte?: boolean; cor?: string; meio?: boolean } = {}): number => {
    doc.font(o.forte ? 'Helvetica-Bold' : 'Helvetica').fontSize(tamanho).fillColor(o.cor ?? TINTA);
    const texto = paraAFonte(t);
    const opcoes = { width: l, align: o.meio ? ('center' as const) : ('left' as const), lineGap: 0 };
    doc.text(texto, x, y, opcoes);
    return doc.heightOfString(texto, opcoes);
  };

  let y = MARGEM;
  y += escrever(c.titulo, MARGEM, y, largura, 40, { forte: true, meio: true }) + 2;
  if (c.tempo) {
    doc.roundedRect(MARGEM + largura * 0.14, y, largura * 0.72, 30, 15).fill(TINTA);
    escrever(c.tempo, MARGEM + largura * 0.14, y + 7, largura * 0.72, 17, { forte: true, cor: PAPEL, meio: true });
    y += 30;
  }
  y += 12;

  // Os oito passos, dois por linha, na ordem de quem lê. O pé leva o "quando" e a regra: a altura de cada quadro é o que sobra.
  const alturaDoPe = 176;
  const [vaoX, vaoY] = [12, 10];
  const linhas = Math.ceil(c.passos.length / 2);
  const alto = (doc.page.height - MARGEM - alturaDoPe - y - (linhas - 1) * vaoY) / linhas;
  const largo = (largura - vaoX) / 2;
  c.passos.forEach((passo, i) => {
    const x = MARGEM + (i % 2) * (largo + vaoX);
    const topo = y + Math.floor(i / 2) * (alto + vaoY);
    doc.roundedRect(x, topo, largo, alto, 10).lineWidth(1.4).strokeColor(TINTA).stroke();
    const lado = Math.min(alto - 12, largo * 0.5);
    doc.save().translate(x + 8, topo + (alto - lado) / 2).scale(lado / 100);
    DESENHOS[i]?.(doc);
    doc.restore();
    const xt = x + lado + 14;
    const lt = largo - lado - 20;
    doc.circle(xt + 11, topo + 19, 11).fill(TINTA);
    escrever(String(i + 1), xt, topo + 12.5, 22, 14, { forte: true, cor: PAPEL, meio: true });
    const h = escrever(passo.faz, xt, topo + 36, lt, 14.5, { forte: true });
    escrever(passo.como, xt, topo + 38 + h, lt, 11.5);
  });

  let yp = doc.page.height - MARGEM - alturaDoPe + 14;
  doc.roundedRect(MARGEM, yp, largura, 134, 10).fill(CLARO);
  escrever('Quando lavar', MARGEM + 14, yp + 10, largura - 28, 16, { forte: true });
  const metade = Math.ceil(c.quando.length / 2);
  const coluna = (largura - 28 - 14) / 2;
  c.quando.forEach((t, i) => {
    const x = MARGEM + 14 + Math.floor(i / metade) * (coluna + 14);
    const yi = yp + 34 + (i % metade) * 17.5;
    doc.circle(x + 3, yi + 5, 2.2).fill(TINTA);
    escrever(t, x + 11, yi, coluna - 11, 10);
  });
  escrever(c.naCozinha, MARGEM + 14, yp + 110, largura - 28, 10, { forte: true });
  yp += 141;
  escrever(c.regra, MARGEM, yp, largura, 7.5, { cor: '#333333' });
  doc.end();
  return pronto;
}

// ─── Os desenhos: cada um num quadro de 100 por 100 ──────────────────────────

type Doc = PDFKit.PDFDocument;
type Ponto = readonly [number, number];
const TRACO = 1.7;

/** Um traço grosso de ponta redonda, com o contorno: o dedo, o braço, o cano. */
function capsula(d: Doc, a: Ponto, b: Ponto, grossura: number, o: { so?: 'contorno' | 'miolo'; cor?: string } = {}): void {
  d.lineCap('round').lineJoin('round');
  if (o.so !== 'miolo') d.moveTo(a[0], a[1]).lineTo(b[0], b[1]).lineWidth(grossura + 2 * TRACO).strokeColor(TINTA).stroke();
  if (o.so !== 'contorno') d.moveTo(a[0], a[1]).lineTo(b[0], b[1]).lineWidth(grossura).strokeColor(o.cor ?? PAPEL).stroke();
}
/** Várias partes que se juntam numa forma só: primeiro todos os contornos, depois todos os miolos. */
function juntas(d: Doc, partes: ReadonlyArray<readonly [Ponto, Ponto, number]>): void {
  for (const [a, b, g] of partes) capsula(d, a, b, g, { so: 'contorno' });
  for (const [a, b, g] of partes) capsula(d, a, b, g, { so: 'miolo' });
}

/** Uma mão com o braço, os dedos para cima, no ponto e no ângulo pedidos. `abertos`: os dedos separados. */
function mao(d: Doc, x: number, y: number, giro: number, o: { tamanho?: number; espelho?: boolean; abertos?: boolean; braco?: number } = {}): void {
  const t = o.tamanho ?? 1;
  const abre = o.abertos ? 1 : 0;
  d.save().translate(x, y).rotate(giro).scale(o.espelho ? -t : t, t);
  const dedos: Array<readonly [Ponto, Ponto, number]> = [
    [[-9.6, -4], [-10.4 - 4.6 * abre, -24], 5.6],
    [[-3.2, -6], [-3.5 - 1.4 * abre, -29], 5.8],
    [[3.3, -6], [3.5 + 1.4 * abre, -27], 5.6],
    [[9.4, -3], [10 + 4.4 * abre, -20], 5],
  ];
  juntas(d, [
    ...dedos,
    // O polegar, a palma e o braço.
    [[-9, 10], [-20, -3], 6.4],
    [[-6.2, 2], [-6.2, 12], 12.4],
    [[6.2, 2], [6.2, 12], 12.4],
    [[0, 4], [0, 14], 14],
    [[0, 14], [0, o.braco ?? 46], 15],
  ]);
  if (!abre) for (const de of [-6.5, 0, 6.5]) d.moveTo(de, -4).lineTo(de, -22).lineWidth(1).strokeColor(TINTA).stroke();
  d.restore();
}

/** A torneira, com a água a cair a partir da ponta dela. */
function torneira(d: Doc, x: number, y: number, ate: number): void {
  for (const [i, dx] of [-4, 0, 4].entries()) d.moveTo(x + dx, y + 9).lineTo(x + dx, ate - (i % 2) * 4).lineWidth(1.6).dash(5, { space: 3 }).strokeColor(TINTA).stroke().undash();
  juntas(d, [
    [[x, y], [x, y - 8], 9],
    [[x, y - 8], [x + 30, y - 8], 9],
    [[x + 30, y - 8], [x + 30, y + 16], 11],
  ]);
  capsula(d, [x + 8, y - 20], [x + 26, y - 20], 4.5);
  capsula(d, [x + 17, y - 18], [x + 17, y - 14], 4);
}
function gota(d: Doc, x: number, y: number, t = 1): void {
  d.save().translate(x, y).scale(t);
  d.path('M0 -7 C 3 -2 4.6 0 4.6 3 A 4.6 4.6 0 0 1 -4.6 3 C -4.6 0 -3 -2 0 -7 Z').lineWidth(1.5).fillAndStroke(PAPEL, TINTA);
  d.restore();
}
function bolhas(d: Doc, onde: ReadonlyArray<readonly [number, number, number]>): void {
  for (const [x, y, r] of onde) d.circle(x, y, r).lineWidth(1.3).fillAndStroke(PAPEL, TINTA);
}
/** Uma seta em arco: a mão vai e volta. */
function vaiEVolta(d: Doc, caminho: string, pontas: ReadonlyArray<readonly [number, number, number]>): void {
  d.path(caminho).lineWidth(2.2).strokeColor(TINTA).stroke();
  for (const [x, y, giro] of pontas) {
    d.save().translate(x, y).rotate(giro);
    d.path('M0 -5 L 5 4 L -5 4 Z').fill(TINTA);
    d.restore();
  }
}

const DESENHOS: ReadonlyArray<(d: Doc) => void> = [
  // Molhe
  (d) => {
    torneira(d, 56, 30, 58);
    mao(d, 50, 76, 84, { abertos: true, braco: 48 });
    gota(d, 58, 94, 0.8);
    gota(d, 72, 90, 0.7);
  },
  // Ponha o sabonete
  (d) => {
    d.roundedRect(36, 4, 34, 36, 5).lineWidth(2 * TRACO).strokeColor(TINTA).stroke();
    d.roundedRect(43, 11, 20, 14, 2).lineWidth(1.4).stroke();
    d.roundedRect(47, 41.5, 12, 7, 2).fill(TINTA);
    gota(d, 53, 60, 1);
    mao(d, 50, 80, 84, { braco: 48 });
  },
  // As palmas
  (d) => {
    mao(d, 44, 62, 24, { espelho: true, braco: 36 });
    mao(d, 58, 60, -24, { braco: 38 });
    bolhas(d, [[20, 30, 5], [28, 18, 3.4], [82, 26, 4.6], [74, 14, 3], [88, 40, 3]]);
  },
  // As costas e entre os dedos
  (d) => {
    mao(d, 46, 58, 52, { abertos: true, braco: 44 });
    mao(d, 58, 54, -46, { abertos: true, braco: 44, espelho: true });
    bolhas(d, [[14, 30, 4.6], [50, 10, 3.6], [88, 26, 4], [60, 92, 3.4]]);
  },
  // As unhas, os polegares e os punhos
  (d) => {
    mao(d, 36, 40, 0, { abertos: true, braco: 52 });
    // A outra mão fecha em volta do punho.
    juntas(d, [
      ...[58, 65, 72, 79].map((y): readonly [Ponto, Ponto, number] => [[58, y + 1], [28, y], 5.4]),
      [[59, 62], [59, 77], 12],
      [[62, 70], [90, 76], 15],
    ]);
    vaiEVolta(d, 'M 74 20 C 90 28 90 40 76 48', [[72, 19, -62], [74, 49, 238]]);
    bolhas(d, [[10, 66, 4], [14, 80, 2.8], [66, 95, 3.4]]);
  },
  // Enxágue
  (d) => {
    torneira(d, 50, 25, 52);
    mao(d, 38, 72, 74, { abertos: true, braco: 34 });
    mao(d, 62, 76, -72, { abertos: true, braco: 34, espelho: true });
    gota(d, 50, 98, 0.8);
    gota(d, 34, 95, 0.65);
    gota(d, 66, 97, 0.65);
  },
  // Seque com papel
  (d) => {
    d.roundedRect(30, 3, 48, 20, 4).lineWidth(2 * TRACO).fillAndStroke(PAPEL, TINTA);
    d.moveTo(38, 18).lineTo(70, 18).lineWidth(2.4).stroke();
    mao(d, 40, 78, 72, { braco: 40 });
    d.path('M 38 24 L 70 24 L 72 66 L 66 71 L 60 66 L 54 71 L 48 66 L 42 71 L 36 66 Z').lineWidth(TRACO).fillAndStroke(PAPEL, TINTA);
    for (const y of [36, 48]) d.moveTo(44, y).lineTo(64, y).lineWidth(0.9).strokeColor(TINTA).stroke();
  },
  // O antisséptico
  (d) => {
    d.roundedRect(52, 30, 34, 50, 6).lineWidth(2 * TRACO).fillAndStroke(PAPEL, TINTA);
    d.roundedRect(62, 20, 14, 10, 2).lineWidth(TRACO).fillAndStroke(PAPEL, TINTA);
    capsula(d, [69, 13], [69, 18], 4);
    capsula(d, [69, 11], [48, 13], 5);
    d.moveTo(69, 46).lineTo(69, 64).moveTo(60, 55).lineTo(78, 55).lineWidth(4).lineCap('butt').strokeColor(TINTA).stroke();
    gota(d, 44, 30, 0.9);
    mao(d, 34, 62, 40, { braco: 40 });
  },
];
