// pdfkit é CommonJS (`module.exports = PDFDocument`): sem esModuleInterop, `import PDFDocument from` compila e vira `undefined`
// em execução (ERR-1829).
import PDFDocument = require('pdfkit');
import { paraAFonte } from '../cardapio-papel/pdf-da-folha';
import { desenharPlanilha, MARGEM_DA_FOLHA as MARGEM } from '../cozinha/cozinha-planilha-pdf';
import type { ParteDaPasta, PapelNaPasta, PastaEmTexto, TextoNaPasta } from './pasta';

// O DESENHO DA PASTA DO FISCAL (SA-14): A4, preto no branco, com a letra padrão do PDF. A primeira folha diz o que tem, em que folha está, e o
// que falta. Uma parte que não se consegue desenhar vira uma linha que diz isso, e as outras saem: a pasta abre sempre.

const TINTA = '#000000';
export const TEXTO = '#333333';
const LINHA = '#B8C2CB';
const NAO_SAIU = 'Esta parte não saiu na pasta. Abra pelo Regem e mostre na tela.';

/** A fonte padrão do PDF não tem o sinal de menos de verdade. */
const noPapel = (t: string): string => paraAFonte(t.replace(/−/g, '-'));

/** Um documento de folhas A4 com o pé numerado: `titulo` é o do arquivo, `pe` é o que vai escrito embaixo de cada folha. */
export function emFolhas(titulo: string, pe: string, desenhar: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: MARGEM, bufferPages: true, lang: 'pt-BR', displayTitle: true, info: { Title: noPapel(titulo), Author: 'Regem' } });
  const pedacos: Buffer[] = [];
  doc.on('data', (c: Buffer) => pedacos.push(c));
  const pronto = new Promise<Buffer>((ok, falhou) => {
    doc.on('end', () => ok(Buffer.concat(pedacos)));
    doc.on('error', falhou);
  });
  desenhar(doc);
  const { start, count } = doc.bufferedPageRange();
  for (let i = 0; i < count; i++) {
    doc.switchToPage(start + i);
    // O pé fica dentro da margem de baixo: com ela de pé, o PDF abriria uma folha nova só para ele.
    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(8).fillColor(TEXTO).text(noPapel(`${pe}. Folha ${i + 1} de ${count}`), MARGEM, doc.page.height - MARGEM, { width: doc.page.width - 2 * MARGEM, lineBreak: false });
  }
  doc.end();
  return pronto;
}

export const pdfDaPasta = (p: PastaEmTexto): Promise<Buffer> =>
  emFolhas(`Pasta para a fiscalização, ${p.loja}`, `${p.loja}. Pasta para a fiscalização, ${p.dia}`, (doc) => desenharAPasta(doc, p));

function desenharAPasta(doc: PDFKit.PDFDocument, p: PastaEmTexto): void {
  const f = folhaCorrida(doc);
  /** Em que folha cada parte começa. */
  const comeca = new Map<ParteDaPasta, number>();
  const folhas = (): number => doc.bufferedPageRange().count;
  const parte = (qual: ParteDaPasta, desenhar: () => void): void => {
    f.outraFolha();
    if (!comeca.has(qual)) comeca.set(qual, folhas());
    try {
      desenhar();
    } catch {
      f.escrever(NAO_SAIU, 10, { cor: TEXTO });
    }
  };

  // A primeira folha é escrita no fim, quando já se sabe em que folha cada parte está. O que falta pode passar de uma: abre-se o lugar dela.
  const primeiras = medirAPrimeira(p);
  for (let i = 1; i < primeiras; i++) doc.addPage();

  for (const t of p.textos) parte('procedimentos', () => desenharTexto(f, t));
  for (const m of p.planilhas)
    parte('planilhas', () => {
      desenharPlanilha(doc, m);
    });
  if (p.curso.pessoas.length) parte('cursos', () => desenharCurso(f, p.curso));
  for (const qual of ['licenca', 'agua', 'pragas'] as const) for (const papel of p.papeis[qual] ?? []) parte(qual, () => desenharPapel(f, papel));

  doc.switchToPage(0);
  desenharAPrimeira(folhaCorrida(doc, { emFolhasAbertas: true }), p, comeca);
}

// ─── A folha corrida ─────────────────────────────────────────────────────────

type FolhaCorrida = ReturnType<typeof folhaCorrida>;
/** Escreve de cima para baixo e passa para a folha seguinte quando não cabe. `emFolhasAbertas`: a seguinte já existe (as primeiras). */
export function folhaCorrida(doc: PDFKit.PDFDocument, o: { emFolhasAbertas?: boolean } = {}) {
  const largura = doc.page.width - 2 * MARGEM;
  const fundo = doc.page.height - MARGEM - 18;
  let y = MARGEM;
  let folha = 0;
  const letra = (tamanho: number, forte = false, cor = TINTA) => doc.font(forte ? 'Helvetica-Bold' : 'Helvetica').fontSize(tamanho).fillColor(cor);
  const altura = (t: string, tamanho: number, forte = false, l = largura): number => letra(tamanho, forte).heightOfString(noPapel(t), { width: l });
  const outraFolha = (): void => {
    if (o.emFolhasAbertas) doc.switchToPage(++folha);
    else doc.addPage();
    y = MARGEM;
  };
  const caber = (h: number): boolean => {
    if (y + h <= fundo || y === MARGEM) return false;
    outraFolha();
    return true;
  };
  const escrever = (t: string, tamanho: number, c: { forte?: boolean; cor?: string; depois?: number; recuo?: number } = {}): void => {
    const recuo = c.recuo ?? 0;
    // Um parágrafo maior que a folha inteira parte nas linhas dele.
    for (const pedaco of altura(t, tamanho, c.forte, largura - recuo) > fundo - MARGEM ? t.split('\n').flatMap((l) => aosPedacos(l, 900)) : [t]) {
      const h = altura(pedaco, tamanho, c.forte, largura - recuo);
      caber(h);
      letra(tamanho, c.forte, c.cor).text(noPapel(pedaco), MARGEM + recuo, y, { width: largura - recuo });
      y += h + (c.depois ?? 3);
    }
  };
  /** Colunas lado a lado, com a altura da maior. `embaixo`: uma segunda linha na mesma coluna. */
  const colunas = (celulas: readonly { t: string; l: number; forte?: boolean; embaixo?: string }[], tamanho: number): boolean => {
    const deCima = (c: (typeof celulas)[number]): number => altura(c.t || ' ', tamanho, c.forte, c.l - 8);
    const h = Math.max(...celulas.map((c) => deCima(c) + (c.embaixo ? altura(c.embaixo, tamanho, false, c.l - 8) : 0)));
    const virou = caber(h + 8);
    let x = MARGEM;
    for (const c of celulas) {
      const segunda = y + deCima(c);
      if (c.t) letra(tamanho, c.forte).text(noPapel(c.t), x, y, { width: c.l - 8 });
      if (c.embaixo) letra(tamanho, false, TEXTO).text(noPapel(c.embaixo), x, segunda, { width: c.l - 8 });
      x += c.l;
    }
    y += h + 4;
    return virou;
  };
  const risco = (): void => {
    doc.moveTo(MARGEM, y).lineTo(MARGEM + largura, y).lineWidth(0.5).strokeColor(LINHA).stroke();
    y += 5;
  };
  const pular = (n: number): void => {
    y += n;
  };
  return { doc, largura, escrever, colunas, risco, caber, pular, outraFolha, altura, sobra: () => fundo - y, onde: () => y };
}
/** Um texto sem fim em pedaços, sempre num espaço. */
function aosPedacos(t: string, tamanho: number): string[] {
  const r: string[] = [];
  let resto = t;
  while (resto.length > tamanho) {
    const corte = resto.lastIndexOf(' ', tamanho);
    r.push(resto.slice(0, corte > 0 ? corte : tamanho));
    resto = resto.slice(corte > 0 ? corte + 1 : tamanho);
  }
  return [...r, resto];
}

// ─── A primeira folha ────────────────────────────────────────────────────────

/** Quantas folhas o índice e a lista do que falta ocupam: escritos uma vez num documento que ninguém vê. */
function medirAPrimeira(p: PastaEmTexto): number {
  const rascunho = new PDFDocument({ size: 'A4', margin: MARGEM, bufferPages: true });
  rascunho.on('data', () => undefined);
  desenharAPrimeira(folhaCorrida(rascunho), p, new Map());
  const { count } = rascunho.bufferedPageRange();
  rascunho.end();
  return count;
}

function desenharAPrimeira(f: FolhaCorrida, p: PastaEmTexto, comeca: ReadonlyMap<ParteDaPasta, number>): void {
  f.escrever(p.loja, 11, { forte: true });
  f.escrever('Pasta para a fiscalização', 18, { forte: true, depois: 4 });
  f.escrever(p.montada, 9, { cor: TEXTO, depois: 14 });

  f.escrever('O que está aqui', 12.5, { forte: true, depois: 6 });
  const [estado, folha] = [82, 62];
  for (const l of p.linhas) {
    f.risco();
    const n = comeca.get(l.parte);
    f.colunas([{ t: l.nome, forte: true, embaixo: l.texto, l: f.largura - estado - folha }, { t: l.ok ? 'Completo' : 'Incompleto', l: estado, forte: !l.ok }, { t: n ? `Folha ${n}` : 'Não está', l: folha }], 10);
  }
  f.pular(14);

  f.escrever('O que falta', 12.5, { forte: true, depois: 6 });
  if (!p.falta.length) f.escrever('Nada do que o Regem guarda para esta pasta.', 10);
  for (const t of p.falta) f.escrever(`•  ${t}`, 10);
  f.pular(10);

  f.escrever('O que a loja mostra em papel', 12.5, { forte: true, depois: 6 });
  for (const t of p.naLoja) f.escrever(`•  ${t}`, 10);
}

// ─── As partes ───────────────────────────────────────────────────────────────

export function desenharTexto(f: FolhaCorrida, t: TextoNaPasta): void {
  f.escrever(t.titulo, 16, { forte: true, depois: 4 });
  f.escrever(t.sub, 9, { cor: TEXTO, depois: 12 });
  for (const s of t.secoes) {
    f.caber(46);
    f.escrever(s.titulo, 11, { forte: true, depois: 4 });
    s.itens.forEach((item, i) => f.escrever(s.itens.length > 1 ? `${i + 1}.  ${item}` : item, 10, { recuo: 8 }));
    f.pular(8);
  }
  f.caber(30);
  f.risco();
  f.escrever(t.leram, 9, { cor: TEXTO });
}

export function desenharCurso(f: FolhaCorrida, c: PastaEmTexto['curso']): void {
  f.escrever('Curso de manipulação de alimentos', 16, { forte: true, depois: 4 });
  if (c.pede) f.escrever(c.pede, 9, { cor: TEXTO, depois: 12 });
  const l = [f.largura * 0.27, f.largura * 0.28, f.largura * 0.25, f.largura * 0.2];
  const cabeca = (): void => {
    f.colunas(['Pessoa', 'Função', 'Curso', 'Certificado'].map((t, i) => ({ t, l: l[i], forte: true })), 9.5);
  };
  cabeca();
  for (const p of c.pessoas) {
    if (f.caber(44)) cabeca();
    f.risco();
    f.colunas([{ t: p.nome, l: l[0], forte: true }, { t: p.funcao, l: l[1] }, { t: p.curso, l: l[2] }, { t: p.papel, l: l[3] }], 9.5);
  }
}

function desenharPapel(f: FolhaCorrida, p: PapelNaPasta): void {
  f.escrever(p.titulo, 16, { forte: true, depois: 8 });
  for (const l of p.linhas) f.colunas([{ t: l.nome, l: 90, forte: true }, { t: l.valor, l: f.largura - 90 }], 10);
  f.pular(10);
  if (p.imagem)
    try {
      f.doc.image(p.imagem, MARGEM, f.onde(), { fit: [f.largura, f.sobra() - 6], align: 'center' });
      return;
    } catch {
      /* a foto que o PDF não lê vira a frase de baixo */
    }
  f.escrever(p.aviso ?? 'A foto deste papel não abriu aqui. Mostre pelo Regem, em Vencimentos.', 10, { cor: TEXTO });
}
