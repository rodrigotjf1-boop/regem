// pdfkit é CommonJS (`module.exports = PDFDocument`): sem esModuleInterop, `import PDFDocument from` compila e vira `undefined`
// em execução (ERR-1829).
import PDFDocument = require('pdfkit');
import { reais, TAXA_OPCIONAL, type Folha, type ItemDaFolha, type LetraDaFolha } from './folha';

// O DESENHO DO CARDÁPIO DE PAPEL (PA-3, PA-4, PA-6 e PA-8): A4, preto no branco, sem foto, com a letra padrão do PDF — sai em
// qualquer impressora e gasta pouca tinta. Duas colunas na letra normal; na grande (19 pt no nome), uma. O item nunca se parte
// entre duas colunas, o título da categoria anda com o primeiro item dela, e a última página reparte as colunas por igual.
// Toda página leva no pé a data dos preços: dá para conferir na mesa se a folha é a de agora.

export type CabecalhoDaFolha = {
  loja: string;
  titulo: string;
  logo: Buffer | null;
  /** "24/12/2026". */
  data: string;
  /** A frase dos alérgenos no pé de cada página (só com os alérgenos na folha). */
  cautela: string | null;
  /** A frase do asterisco, no pé de cada página (só com algum prato cru ou mal passado na folha). */
  asterisco?: string | null;
  taxaServico: boolean;
};

const TINTA = '#000000';
const TEXTO = '#333333';
const OURO = '#E2A340';
const MARGEM = 42; // 15 mm: cabe na margem de qualquer impressora
const VAO = 26;
const COMUM = 'Helvetica';
const FORTE = 'Helvetica-Bold';

const LETRA: Readonly<Record<LetraDaFolha, { colunas: number; loja: number; sub: number; titulo: number; nome: number; texto: number; miudo: number; pe: number }>> = {
  normal: { colunas: 2, loja: 20, sub: 11, titulo: 12.5, nome: 10.5, texto: 9, miudo: 8.5, pe: 8 },
  grande: { colunas: 1, loja: 28, sub: 16, titulo: 21, nome: 19, texto: 16, miudo: 15, pe: 12 },
};
const entrelinha = (tamanho: number) => tamanho * 1.24;

const ESPECIAIS = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');

/** O texto que a letra padrão do PDF escreve (WinAnsi): a letra que ela não tem vira a mesma sem o acento; o resto sai. */
export function paraAFonte(t: string): string {
  let r = '';
  for (const ch of t.normalize('NFC')) {
    const n = ch.codePointAt(0) as number;
    if ((n >= 0x20 && n <= 0x7e) || (n >= 0xa0 && n <= 0xff) || ESPECIAIS.has(ch)) r += ch;
    else {
      const base = ch.normalize('NFD').replace(/\p{M}/gu, '');
      if (/^[\x20-\x7e]+$/.test(base)) r += base;
    }
  }
  return r.replace(/ {2,}/g, ' ').trim();
}

/** O texto em linhas que cabem na largura; a palavra maior que a linha se parte. */
export function quebrarLinhas(texto: string, largura: number, medir: (t: string) => number): string[] {
  const linhas: string[] = [];
  let atual = '';
  for (const palavra of texto.split(' ').filter(Boolean)) {
    const junta = atual ? `${atual} ${palavra}` : palavra;
    if (medir(junta) <= largura) {
      atual = junta;
      continue;
    }
    if (atual) linhas.push(atual);
    let resto = palavra;
    while (resto.length > 1 && medir(resto) > largura) {
      let n = resto.length - 1;
      while (n > 1 && medir(resto.slice(0, n)) > largura) n--;
      linhas.push(resto.slice(0, n));
      resto = resto.slice(n);
    }
    atual = resto;
  }
  if (atual) linhas.push(atual);
  return linhas;
}

export type MedidaDaPeca = {
  altura: number;
  /** O espaço antes dela, quando não é a primeira da coluna. */
  antes: number;
  /** Não se separa da próxima (o título e o primeiro item; o nome e a descrição). */
  presa: boolean;
};
export type LugarDaPeca = { pagina: number; coluna: number; y: number };

/** As peças que andam juntas a partir de `de`: até onde vão e a altura de todas. */
function presasEm(pecas: MedidaDaPeca[], de: number): { fim: number; total: number } {
  let fim = de;
  let total = pecas[de].altura;
  while (pecas[fim].presa && fim + 1 < pecas.length) {
    fim++;
    total += pecas[fim].antes + pecas[fim].altura;
  }
  return { fim, total };
}

function encher(pecas: MedidaDaPeca[], de: number, colunas: number, altura: number): { ate: number; lugares: Array<{ coluna: number; y: number }> } {
  const lugares: Array<{ coluna: number; y: number }> = [];
  let coluna = 0;
  let y = 0;
  let i = de;
  while (i < pecas.length) {
    const juntas = presasEm(pecas, i);
    let fim = juntas.fim;
    const total = juntas.total;
    const inicio = y === 0 ? 0 : y + pecas[i].antes;
    if (y > 0 && inicio + total > altura) {
      if (coluna + 1 >= colunas) break;
      coluna++;
      y = 0;
      continue;
    }
    // Um item maior que a coluna inteira solta as partes dele: cada uma segue sozinha, em vez de passar por cima do pé.
    if (total > altura) fim = i;
    let onde = inicio;
    for (let k = i; k <= fim; k++) {
      if (k > i) onde += pecas[k].antes;
      lugares.push({ coluna, y: onde });
      onde += pecas[k].altura;
    }
    y = onde;
    i = fim + 1;
  }
  return { ate: i, lugares };
}

/** Reparte as peças em colunas e páginas, na ordem. Na última página, as colunas ficam da menor altura em que tudo ainda cabe. */
export function repartir(pecas: MedidaDaPeca[], colunas: number, alturaDaPagina: (pagina: number) => number): { paginas: number; lugares: LugarDaPeca[] } {
  const lugares: LugarDaPeca[] = [];
  let i = 0;
  let pagina = 0;
  while (i < pecas.length) {
    const altura = alturaDaPagina(pagina);
    let cheia = encher(pecas, i, colunas, altura);
    if (cheia.ate === pecas.length && colunas > 1) {
      // Nunca abaixo do maior grupo que anda junto: menor que ele, o título se soltaria do primeiro item.
      let maior = 0;
      for (let k = i; k < pecas.length; ) {
        const juntas = presasEm(pecas, k);
        maior = Math.max(maior, juntas.total);
        k = juntas.fim + 1;
      }
      let baixo = Math.min(altura, maior);
      let alto = altura;
      const noPiso = encher(pecas, i, colunas, baixo);
      if (noPiso.ate === pecas.length) {
        cheia = noPiso;
        alto = baixo;
      }
      for (let volta = 0; volta < 12; volta++) {
        const meio = (baixo + alto) / 2;
        const tentativa = encher(pecas, i, colunas, meio);
        if (tentativa.ate === pecas.length) {
          alto = meio;
          cheia = tentativa;
        } else baixo = meio;
      }
    }
    for (const l of cheia.lugares) lugares.push({ pagina, ...l });
    i = cheia.ate;
    pagina++;
  }
  return { paginas: Math.max(1, pagina), lugares };
}

type Peca = MedidaDaPeca & { desenhar: (x: number, y: number) => void };

/** O PDF da folha (o cardápio da mesa ou a lista de preços da porta). */
export async function desenharFolha(folha: Folha, cab: CabecalhoDaFolha, letra: LetraDaFolha): Promise<Buffer> {
  const t = LETRA[letra];
  const loja = paraAFonte(cab.loja) || 'Cardápio';
  const doc = new PDFDocument({ size: 'A4', margin: 0, lang: 'pt-BR', displayTitle: true, info: { Title: `${cab.titulo} · ${loja}`, Author: loja } });
  const partes: Buffer[] = [];
  doc.on('data', (b) => partes.push(b as Buffer));
  const pronto = new Promise<Buffer>((ok, erro) => {
    doc.on('end', () => ok(Buffer.concat(partes)));
    doc.on('error', erro);
  });
  const largura = doc.page.width - MARGEM * 2;
  const alturaDaFolha = doc.page.height;
  const larguraDaColuna = (largura - VAO * (t.colunas - 1)) / t.colunas;

  const medidor = (fonte: string, tamanho: number) => (texto: string) => {
    doc.font(fonte).fontSize(tamanho);
    return doc.widthOfString(texto);
  };
  const escrever = (texto: string, x: number, y: number, fonte: string, tamanho: number, cor: string) => {
    doc.font(fonte).fontSize(tamanho).fillColor(cor).text(texto, x, y, { lineBreak: false });
  };
  /** Um parágrafo da coluna. */
  const paragrafo = (texto: string, fonte: string, tamanho: number, cor: string, antes: number, presa: boolean): Peca | null => {
    const linhas = quebrarLinhas(paraAFonte(texto), larguraDaColuna, medidor(fonte, tamanho));
    if (!linhas.length) return null;
    const passo = entrelinha(tamanho);
    return { altura: linhas.length * passo, antes, presa, desenhar: (x, y) => linhas.forEach((l, k) => escrever(l, x, y + k * passo, fonte, tamanho, cor)) };
  };
  /** O nome, os pontinhos e o preço alinhado à direita, na última linha do nome. */
  const linhaDePreco = (nome: string, preco: string, forte: boolean, recuo: number, antes: number): Peca => {
    const fonte = forte ? FORTE : COMUM;
    const medir = medidor(fonte, t.nome);
    const doPreco = medir(preco);
    const linhas = quebrarLinhas(paraAFonte(nome) || 'Item', larguraDaColuna - recuo - doPreco - 14, medir);
    const passo = entrelinha(t.nome);
    return {
      altura: linhas.length * passo,
      antes,
      presa: true,
      desenhar: (x, y) => {
        linhas.forEach((l, k) => escrever(l, x + recuo, y + k * passo, fonte, t.nome, TINTA));
        const base = y + (linhas.length - 1) * passo;
        const direita = x + larguraDaColuna;
        escrever(preco, direita - doPreco, base, fonte, t.nome, TINTA);
        const de = x + recuo + medir(linhas[linhas.length - 1]) + 4;
        const ate = direita - doPreco - 4;
        if (ate - de > 8) {
          const risco = base + t.nome * 0.78;
          doc.save().lineWidth(0.7).strokeColor('#777777').dash(0.8, { space: 2.2 }).moveTo(de, risco).lineTo(ate, risco).stroke().undash().restore();
        }
      },
    };
  };
  const adicionais = (grupos: ItemDaFolha['grupos'], antes: number) =>
    grupos.map((g) => paragrafo(`${g.nome}: ${g.opcoes.map((o) => `${o.nome} + ${reais(o.centavos)}`).join(' · ')}`, COMUM, t.miudo, TEXTO, antes, true));

  const pecas: Peca[] = [];
  const por = (...novas: Array<Peca | null>) => {
    for (const n of novas) if (n) pecas.push(n);
  };
  for (const s of folha.secoes) {
    const titulo = quebrarLinhas(paraAFonte(s.nome.toUpperCase()) || 'CARDÁPIO', larguraDaColuna, medidor(FORTE, t.titulo));
    const passo = entrelinha(t.titulo);
    pecas.push({
      altura: titulo.length * passo + 4,
      antes: t.nome * 1.3,
      presa: true,
      desenhar: (x, y) => {
        titulo.forEach((l, k) => escrever(l, x, y + k * passo, FORTE, t.titulo, TINTA));
        const base = y + titulo.length * passo + 1;
        doc.save().lineWidth(0.8).strokeColor('#999999').moveTo(x, base).lineTo(x + larguraDaColuna, base).stroke().restore();
      },
    });
    por(s.horario ? paragrafo(`Horário: ${s.horario}`, COMUM, t.miudo, TEXTO, 3, true) : null, ...adicionais(s.grupos, 3));
    for (const i of s.itens) {
      const primeira = pecas.length;
      if (i.centavos === null) {
        por(paragrafo(i.nome, FORTE, t.nome, TINTA, t.nome * 0.55, true), ...i.variacoes.map((v) => linhaDePreco(v.nome, reais(v.centavos), false, 8, 1)));
      } else {
        por(linhaDePreco(i.nome, `${i.aPartirDe ? 'a partir de ' : ''}${reais(i.centavos)}`, true, 0, t.nome * 0.55));
      }
      por(i.descricao ? paragrafo(i.descricao, COMUM, t.texto, TEXTO, 1, true) : null, ...adicionais(i.grupos, 1));
      por(i.alergenos ? paragrafo(i.alergenos, COMUM, t.miudo, TEXTO, 1, true) : null);
      // O item inteiro anda junto; a última peça dele solta a próxima.
      if (pecas.length > primeira) pecas[pecas.length - 1].presa = false;
    }
  }

  // O pé, igual em toda página: a frase do asterisco, a cautela, a taxa e a data dos preços.
  const medirPe = medidor(COMUM, t.pe);
  const doPe = [cab.asterisco, cab.cautela, cab.taxaServico ? TAXA_OPCIONAL : null].filter((x): x is string => !!x).flatMap((x) => quebrarLinhas(paraAFonte(x), largura, medirPe));
  const passoDoPe = entrelinha(t.pe);
  const alturaDoPe = (doPe.length + 1) * passoDoPe + 8;
  // O cabeçalho da primeira página.
  const ladoDoLogo = cab.logo ? 46 : 0;
  const xDoNome = MARGEM + (cab.logo ? ladoDoLogo + 12 : 0);
  const nomeDaLoja = quebrarLinhas(loja, doc.page.width - MARGEM - xDoNome, medidor(FORTE, t.loja));
  const alturaDoNome = nomeDaLoja.length * entrelinha(t.loja) + entrelinha(t.sub);
  const topo1 = MARGEM + Math.max(ladoDoLogo, alturaDoNome) + 20;
  const topo = (pagina: number) => (pagina === 0 ? topo1 : MARGEM);
  const { paginas, lugares } = repartir(pecas, t.colunas, (pagina) => alturaDaFolha - MARGEM - alturaDoPe - 10 - topo(pagina));

  let daVez = 0;
  for (let pagina = 0; pagina < paginas; pagina++) {
    if (pagina > 0) doc.addPage();
    else {
      if (cab.logo) {
        try {
          doc.image(cab.logo, MARGEM, MARGEM, { fit: [ladoDoLogo, ladoDoLogo] });
        } catch {
          /* o logotipo que o PDF não lê não impede a folha */
        }
      }
      nomeDaLoja.forEach((l, k) => escrever(l, xDoNome, MARGEM + k * entrelinha(t.loja), FORTE, t.loja, TINTA));
      escrever(cab.titulo, xDoNome, MARGEM + nomeDaLoja.length * entrelinha(t.loja), COMUM, t.sub, TINTA);
      doc.lineWidth(2).strokeColor(OURO).moveTo(MARGEM, topo1 - 12).lineTo(MARGEM + largura, topo1 - 12).stroke();
    }
    for (; daVez < lugares.length && lugares[daVez].pagina === pagina; daVez++) {
      const l = lugares[daVez];
      pecas[daVez].desenhar(MARGEM + l.coluna * (larguraDaColuna + VAO), topo(pagina) + l.y);
    }
    const yDoPe = alturaDaFolha - MARGEM - alturaDoPe;
    doc.lineWidth(0.6).strokeColor('#999999').moveTo(MARGEM, yDoPe).lineTo(MARGEM + largura, yDoPe).stroke();
    [...doPe, `Preços de ${cab.data} · ${loja} · página ${pagina + 1} de ${paginas}`].forEach((l, k) => escrever(l, MARGEM, yDoPe + 6 + k * passoDoPe, COMUM, t.pe, TEXTO));
  }
  doc.end();
  return pronto;
}
