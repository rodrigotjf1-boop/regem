import { deflateSync } from 'node:zlib';
import PDFDocument = require('pdfkit');
import { AUTO, jpegDeTeste, pdfDeTeste } from './papeis.teste-spec';
import { MAX_FLUXO, MAX_TRABALHO, PdfIlegivel, PdfMinimo, POR_BYTE_ABERTO, fotosEmPdf, medidasDoJpeg, soLetrasENumeros, trechoNoTexto } from './pdf-minimo';

// O PDF sem IA: contar as páginas, ler o texto de cada uma e separar páginas. O que ele não entende tem de dizer que não
// entende (null), nunca dar por conferido.

const juntar = (...x: Array<string | Buffer>): Buffer => Buffer.concat(x.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : p)));
const motivo = (b: Buffer): string => {
  try {
    PdfMinimo.abrir(b);
  } catch (e) {
    if (e instanceof PdfIlegivel) return e.motivo;
    throw e;
  }
  return 'abriu';
};

describe('PdfMinimo — páginas e texto', () => {
  const DEFESA = 'Defesa no prazo de 15 (quinze) dias, contados da ciência.';
  it.each([
    ['às claras', { comprimir: false }],
    ['comprimido', {}],
    ['com os objetos juntos num fluxo', { pacote: true }],
    ['com a fonte de dois bytes e a tabela de letras', { tabela: true }],
    ['com tudo isso junto', { pacote: true, tabela: true }],
  ])('conta as páginas e lê o texto com acento: %s', (_, o) => {
    const pdf = PdfMinimo.abrir(pdfDeTeste(AUTO.paginas, o));
    expect(pdf.paginas).toBe(2);
    expect(trechoNoTexto(DEFESA, pdf.textoDaPagina(2)!)).toBe(true);
    expect(trechoNoTexto(DEFESA, pdf.textoDaPagina(1)!)).toBe(false);
    expect(pdf.textoDaPagina(3)).toBeNull();
  });

  it('lê o PDF do gerador do próprio Regem (pdfkit)', async () => {
    const pedacos: Buffer[] = [];
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const pronto = new Promise<void>((ok) => doc.on('end', ok));
    doc.on('data', (b: Buffer) => pedacos.push(b));
    doc.fontSize(11).text('Vigência: das 24h de 15/02/2026 às 24h de 15/02/2027.');
    doc.addPage().text('Prêmio em 12 parcelas; a última em 15/01/2027. Condições gerais da apólice de exemplo.');
    doc.end();
    await pronto;
    const pdf = PdfMinimo.abrir(Buffer.concat(pedacos));
    expect(pdf.paginas).toBe(2);
    expect(trechoNoTexto('às 24h de 15/02/2027', pdf.textoDaPagina(1)!)).toBe(true);
    expect(trechoNoTexto('a última em 15/01/2027', pdf.textoDaPagina(2)!)).toBe(true);
    const so = PdfMinimo.abrir(pdf.soAsPaginas([2])!);
    expect(so.paginas).toBe(1);
    expect(trechoNoTexto('a última em 15/01/2027', so.textoDaPagina(1)!)).toBe(true);
  });

  it('diz que não dá para conferir: fonte sem tabela, texto escondido sob a foto e página sem letra', () => {
    expect(PdfMinimo.abrir(pdfDeTeste(AUTO.paginas, { semTabela: true })).textoDaPagina(1)).toBeNull();
    expect(PdfMinimo.abrir(pdfDeTeste(AUTO.paginas, { escondido: true })).textoDaPagina(1)).toBeNull();
    expect(PdfMinimo.abrir(pdfDeTeste([[]])).textoDaPagina(1)).toBeNull();
  });

  it('lê o que foi digitado no formulário, e ele vai junto na página separada', () => {
    const pdf = PdfMinimo.abrir(pdfDeTeste([['Formulário de exemplo com o prazo abaixo'], ['outra página']], { formulario: 'Vence em 30/09/2027' }));
    expect(trechoNoTexto('Vence em 30/09/2027', pdf.textoDaPagina(1)!)).toBe(true);
    const separada = pdf.soAsPaginas([1])!;
    const so = PdfMinimo.abrir(separada);
    expect(so.paginas).toBe(1);
    expect(trechoNoTexto('Vence em 30/09/2027', so.textoDaPagina(1)!)).toBe(true);
    // Como carimbo e com a marca de imprimir: sem as duas, quem desenha a página deixa o campo em branco.
    expect(separada.toString('latin1')).toMatch(/\/Subtype \/Stamp\n/);
    expect(separada.toString('latin1')).toMatch(/\/F 4\n/);
  });

  it('o objeto escrito de novo no fim do arquivo vale no lugar do antigo', () => {
    const b = pdfDeTeste([['O prazo antigo é 10/01/2027, no papel de exemplo.']], { comprimir: false });
    const novo = 'BT /F1 11 Tf 50 780 Td (O prazo novo e 20/02/2027, no papel de exemplo.) Tj ET';
    const pdf = PdfMinimo.abrir(Buffer.concat([b, Buffer.from(`11 0 obj\n<</Length ${novo.length}>>\nstream\n${novo}\nendstream\nendobj\ntrailer\n<</Root 1 0 R/Prev 0>>\n`)]));
    expect(trechoNoTexto('20/02/2027', pdf.textoDaPagina(1)!)).toBe(true);
    expect(trechoNoTexto('10/01/2027', pdf.textoDaPagina(1)!)).toBe(false);
  });

  it('o arquivo com senha e o que não é PDF dizem por quê', () => {
    expect(motivo(pdfDeTeste(AUTO.paginas, { senha: true }))).toBe('cifrado');
    expect(motivo(pdfDeTeste(AUTO.paginas, { senha: true, pacote: true }))).toBe('cifrado');
    expect(motivo(Buffer.from('%PDF-1.4 resto que não é nada'))).toBe('quebrado');
    expect(motivo(pdfDeTeste(AUTO.paginas).subarray(0, 60))).toBe('quebrado');
  });
});

describe('PdfMinimo — os jeitos de escrever que os programas usam', () => {
  const TEXTO = 'BT /F1 11 Tf 50 780 Td (O prazo de defesa acaba em 05/01/2027, no papel de exemplo.) Tj ET';
  const umaFolha = (fluxo: Buffer | string, antes = ''): Buffer =>
    juntar(
      '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Resources<</Font<</F1 5 0 R>>>>>>endobj\n3 0 obj<</Type/Page/Contents 4 0 R>>endobj\n5 0 obj<</Type/Font/Subtype/Type1/Encoding/WinAnsiEncoding>>endobj\n',
      `4 0 obj${antes}`,
      fluxo,
      '\nendobj\ntrailer<</Root 1 0 R>>',
    );
  const hexadecimal = (b: Buffer): string => `${b.toString('hex')}>`;
  const ascii85 = (b: Buffer): string => {
    let s = '';
    for (let i = 0; i < b.length; i += 4) {
      const grupo = Buffer.alloc(4);
      b.copy(grupo, 0, i);
      let x = grupo.readUInt32BE(0);
      const cinco = Array.from({ length: 5 }, () => {
        const c = String.fromCharCode(33 + (x % 85));
        x = Math.floor(x / 85);
        return c;
      });
      s += cinco.reverse().join('').slice(0, Math.min(4, b.length - i) + 1);
    }
    return `${s}~>`;
  };
  const t = Buffer.from(TEXTO);
  it.each([
    ['em hexadecimal', '/ASCIIHexDecode', hexadecimal(t)],
    ['em ASCII85', '/ASCII85Decode', ascii85(t)],
    ['em ASCII85 por cima do comprimido', '[/ASCII85Decode/FlateDecode]', ascii85(deflateSync(t))],
    ['em hexadecimal por cima do comprimido', '[/AHx /Fl]', hexadecimal(deflateSync(t))],
  ])('abre o texto %s', (_, filtro, dados) => {
    const pdf = PdfMinimo.abrir(umaFolha(`<</Filter${filtro}/Length ${dados.length}>>\nstream\n${dados}\nendstream`));
    expect(pdf.temOTrecho(1, 'acaba em 05/01/2027')).toBe(true);
  });

  it('o tamanho errado do fluxo, o comentário depois do "obj" e a compressão que ele não abre', () => {
    expect(PdfMinimo.abrir(umaFolha(`<</Length 7>>\nstream\n${TEXTO}\nendstream`)).temOTrecho(1, 'acaba em 05/01/2027')).toBe(true);
    expect(PdfMinimo.abrir(umaFolha(`<</Length 99999>>\nstream\n${TEXTO}\nendstream`, ' % escrito à mão\n')).temOTrecho(1, 'acaba em 05/01/2027')).toBe(true);
    expect(PdfMinimo.abrir(umaFolha(`<</Filter/LZWDecode/Length ${TEXTO.length}>>\nstream\n${TEXTO}\nendstream`)).temOTrecho(1, 'acaba em 05/01/2027')).toBeNull();
  });

  it('o trecho: está, não está, e a página que não dá para conferir', () => {
    const pdf = PdfMinimo.abrir(umaFolha(`<</Length ${TEXTO.length}>>\nstream\n${TEXTO}\nendstream`));
    expect(pdf.temOTrecho(1, 'O prazo de DEFESA acaba em 05/01/2027')).toBe(true);
    expect(pdf.temOTrecho(1, 'acaba em 06/01/2027')).toBe(false);
    expect(pdf.temOTrecho(2, 'acaba em 05/01/2027')).toBeNull();
    expect(PdfMinimo.abrir(pdfDeTeste(AUTO.paginas, { semTabela: true })).temOTrecho(1, 'Vigilância')).toBeNull();
  });
});

describe('PdfMinimo — o arquivo feito para travar', () => {
  const MB = 1024 * 1024;
  const rep = (texto: string, bytes: number): Buffer => Buffer.alloc(Math.floor(bytes / texto.length) * texto.length, texto, 'latin1');
  const FOLHA = '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page>>endobj\n';
  const CAUDA = '\ntrailer<</Root 1 0 R>>';
  /** Um arquivo de uma folha em branco com isto solto no meio. */
  const solto = (...x: Array<string | Buffer>): Buffer => juntar('%PDF-1.4\n', FOLHA, ...x, CAUDA);
  const fluxo = (num: number, dic: string, dados: Buffer | string, comprimir = true): Buffer => {
    const b = comprimir ? deflateSync(dados) : Buffer.from(dados);
    return juntar(`${num} 0 obj<<${dic}${comprimir ? '/Filter/FlateDecode' : ''}/Length ${b.length}>>stream\n`, b, '\nendstream endobj\n');
  };
  /** Um arquivo com `quantas` páginas, todas com o conteúdo do objeto 4. */
  const paginas = (quantas: number, conteudo: Buffer | string, recursos = '/Font<</F1 5 0 R>>', ...mais: Array<string | Buffer>): Buffer =>
    juntar(
      `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Resources<<${recursos}>>/Kids[${Array.from({ length: quantas }, (_, i) => `${100 + i} 0 R`).join(' ')}]>>endobj\n5 0 obj<</Type/Font/Subtype/Type1/Encoding/WinAnsiEncoding>>endobj\n`,
      ...Array.from({ length: quantas }, (_, i) => `${100 + i} 0 obj<</Type/Page/Contents 4 0 R>>endobj\n`),
      fluxo(4, '', conteudo),
      ...mais,
      CAUDA,
    );
  /** Tudo o que a leitura faz com um arquivo: contar, o título, um trecho procurado em todas as páginas, separar todas. */
  function usar(b: Buffer): { motivo: string | null; trabalho: PdfMinimo['trabalho']; conferidas: number; separou: boolean } {
    let pdf: PdfMinimo;
    try {
      pdf = PdfMinimo.abrir(b);
    } catch (e) {
      return { motivo: (e as PdfIlegivel).motivo, trabalho: { abrir: Infinity, texto: 0, separar: 0 }, conferidas: 0, separou: false };
    }
    pdf.textoDaPagina(1);
    const todas = Array.from({ length: pdf.paginas }, (_, i) => i + 1);
    const conferidas = todas.filter((n) => pdf.temOTrecho(n, 'um trecho que não está no papel') !== null).length;
    return { motivo: null, separou: pdf.soAsPaginas(todas) !== null, conferidas, trabalho: pdf.trabalho };
  }
  // Nenhuma etapa passa do teto por mais que a maior cobrança feita de uma vez: a de um fluxo que não coube.
  const LIMITE = MAX_TRABALHO + MAX_FLUXO * POR_BYTE_ABERTO;

  it('o teto é o medido: subir um destes números é medir de novo o pior caso', () => {
    expect(MAX_TRABALHO).toBeLessThanOrEqual(80_000_000);
    expect(MAX_FLUXO).toBeLessThanOrEqual(8 * MB);
  });

  // O que se lê uma vez só paga na proporção do tamanho: um laço que volte atrás passaria do teto, e o arquivo deixaria de abrir.
  it.each<[string, () => Buffer, number]>([
    ['um nome de 9,9 MB', () => solto('9 0 obj/', rep('a', 9.9 * MB), ' endobj'), 3],
    ['um texto de 9,9 MB', () => solto('9 0 obj(', rep('a', 9.9 * MB), ') endobj'), 3],
    ['um texto de 9,9 MB só de barras', () => solto('9 0 obj(', rep('\\351', 9.9 * MB), ') endobj'), 7],
    ['um hexadecimal de 9,9 MB', () => solto('9 0 obj<', rep('61', 9.9 * MB), '> endobj'), 5],
    ['9,9 MB de algarismos', () => solto(rep('1', 9.9 * MB)), 2],
    ['o começo de objeto repetido sem fim de linha', () => solto(rep('1 0 obj%', MB)), 4],
    ['o fim de arquivo repetido sem fecho', () => solto(rep('trailer(', MB)), 4],
  ])('abre em tempo proporcional ao tamanho: %s', (_, arquivo, porByte) => {
    const b = arquivo();
    const r = usar(b);
    expect(r).toMatchObject({ motivo: null, separou: true });
    expect(r.trabalho.abrir).toBeLessThan(b.length * porByte);
  });

  it.each<[string, () => Buffer]>([
    ['objetos com a lista que nunca fecha', () => solto(rep('1 0 obj[', 9.9 * MB))],
    ['objetos com sessenta listas abertas', () => solto(rep(`9 0 obj${'['.repeat(61)} `, 9.9 * MB))],
    ['fluxos com o tamanho que aponta longe', () => solto(rep('5 0 obj<</Length 5000000>>stream\nendstream ', 4.5 * MB), rep('x', 5.3 * MB))],
    [
      'um pacote com 50 mil objetos no mesmo lugar',
      () => {
        const pares = Array.from({ length: 50_000 }, (_, i) => `${1000 + i} 0`).join(' ');
        return solto(fluxo(9, `/Type/ObjStm/N 50000/First ${pares.length + 1}`, `${pares} [${'1 '.repeat(50_000)}]`));
      },
    ],
    [
      'cinco mil nós que dividem os mesmos vinte mil filhos',
      () =>
        juntar(
          `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 10 0 R>>endobj\n5 0 obj[${Array.from({ length: 20_000 }, (_, i) => `${10 + (i % 5000)} 0 R`).join(' ')}]endobj\n`,
          ...Array.from({ length: 5000 }, (_, i) => `${10 + i} 0 obj<</Type/Pages/Kids 5 0 R>>endobj\n`),
          CAUDA,
        ),
    ],
  ])('dá trabalho demais e não abre: %s', (_, arquivo) => {
    expect(motivo(arquivo())).toBe('pesado');
  });

  it.each<[string, () => Buffer]>([
    ['fluxos que abrem em 39 MB', () => paginas(10, rep(' ', 39 * MB))],
    ['cem páginas que abrem em 7,9 MB de espaços', () => paginas(100, rep(' ', 7.9 * MB))],
    ['cem páginas com um texto de 7,9 MB', () => paginas(100, juntar('BT /F1 9 Tf (', rep('a', 7.9 * MB), ') Tj ET'))],
    ['cem páginas com um nome de 7,9 MB', () => paginas(100, juntar('/', rep('a', 7.9 * MB), ' gs'))],
    ['quatro milhões de operadores', () => paginas(3, rep('1 Td ', 7.9 * MB))],
    ['quatro milhões de textos de uma letra', () => paginas(5, juntar('BT /F1 9 Tf ', rep('(a)Tj ', 7.9 * MB)))],
    ['cem páginas de 99 mil letras', () => paginas(100, juntar('BT /F1 9 Tf (', rep('abcde fghi', 99_000), ') Tj ET'))],
    ['o mesmo desenho de 7 MB chamado 600 vezes', () => paginas(1, '/X Do '.repeat(600), '/XObject<</X 6 0 R>>', fluxo(6, '/Subtype/Form', rep(' ', 7 * MB)))],
    ['a mesma faixa de 65 mil letras escrita mil vezes', () => paginas(1, 'BT /F6 9 Tf (a) Tj ET', '/Font<</F6 6 0 R>>', '6 0 obj<</Subtype/Type0/ToUnicode 7 0 R>>endobj\n', fluxo(7, '', juntar('beginbfrange ', rep('<0000><FFFE><0041>', 18_000), ' endbfrange')))],
    [
      'mil fontes com a mesma tabela de letras de 2 MB',
      () => {
        const mil = Array.from({ length: 1000 }, (_, i) => i);
        return paginas(1, `BT ${mil.map((i) => `/F${i} 9 Tf (a) Tj`).join(' ')} ET`, `/Font<<${mil.map((i) => `/F${i} ${1000 + i} 0 R`).join(' ')}>>`, fluxo(7, '', juntar('1 beginbfchar ', rep('<0041><0041>\n', 2 * MB), ' endbfchar')), ...mil.map((i) => `${1000 + i} 0 obj<</Subtype/Type0/ToUnicode 7 0 R>>endobj\n`));
      },
    ],
  ])('abre, mas o texto não se confere e a leitura para no teto: %s', (_, arquivo) => {
    const r = usar(arquivo());
    expect(r).toMatchObject({ motivo: null, separou: true });
    expect(r.conferidas).toBeLessThan(40);
    expect(r.trabalho.texto).toBeGreaterThan(MAX_TRABALHO);
    expect(r.trabalho.texto).toBeLessThanOrEqual(LIMITE);
  });

  it('separar cem páginas que herdam 1 MB de recursos para no teto, sem gastar o que era do texto', () => {
    const b = juntar(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[${'3 0 R '.repeat(1)}${Array.from({ length: 100 }, (_, i) => `${10 + i} 0 R`).join(' ')}]/Resources<</X[`, rep('1 ', MB), ']>>>>endobj\n', ...Array.from({ length: 100 }, (_, i) => `${10 + i} 0 obj<</Type/Page>>endobj\n`), CAUDA);
    const r = usar(b);
    expect(r).toMatchObject({ motivo: null, separou: false });
    expect(r.trabalho.separar).toBeGreaterThan(MAX_TRABALHO);
    expect(r.trabalho.separar).toBeLessThanOrEqual(LIMITE);
    expect(r.trabalho.texto).toBeLessThan(MAX_TRABALHO / 100);
  });

  it('o contrato de cem páginas cheias, como os programas de texto o escrevem, cabe com folga e se confere inteiro', () => {
    const FRASE = 'O locatario pagara o aluguel ate o dia dez de cada mes, com o reajuste anual pelo indice desta clausula. ';
    const pagina = (n: number): string =>
      Array.from({ length: 50 }, (_, l) => {
        const linha = (l ? FRASE.repeat(2).slice((l * 7 + n) % 40) : `Clausula ${n} do contrato de exemplo. ${FRASE}`).slice(0, 75);
        return `q\n0.000008871 0 595.32 841.92 re\nW* n\nBT\n/F1 11.04 Tf\n1 0 0 1 85.104 ${(742.3 - l * 13.6).toFixed(2)} Tm\n0 g\n0 G\n[${linha.match(/.{1,3}/g)!.map((x, k) => `(${x})${k % 2 ? '-3' : '4'}`).join('')}] TJ\nET\nQ\n`;
      }).join('');
    const cem = Array.from({ length: 100 }, (_, i) => i + 1);
    const pdf = PdfMinimo.abrir(
      juntar(
        `%PDF-1.7\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Resources<</Font<</F1 5 0 R>>>>/Kids[${cem.map((n) => `${n * 10} 0 R`).join(' ')}]>>endobj\n5 0 obj<</Type/Font/Subtype/TrueType/Encoding/WinAnsiEncoding>>endobj\n`,
        ...cem.flatMap((n) => [`${n * 10} 0 obj<</Type/Page/Contents ${n * 10 + 1} 0 R>>endobj\n`, fluxo(n * 10 + 1, '', pagina(n))]),
        CAUDA,
      ),
    );
    expect(cem.filter((n) => pdf.temOTrecho(n, `Clausula ${n} do contrato`) !== true)).toEqual([]);
    expect(pdf.temOTrecho(100, 'Clausula 99 do contrato')).toBe(false);
    expect(pdf.trabalho.texto).toBeLessThan(MAX_TRABALHO * 0.65);
    expect(pdf.trabalho.abrir).toBeLessThan(MAX_TRABALHO * 0.05);
  });

  it('a árvore de páginas que dá a volta não prende', () => {
    const b = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[2 0 R 3 0 R 2 0 R]>>endobj\n3 0 obj<</Type/Page/Contents 3 0 R>>endobj\ntrailer<</Root 1 0 R>>');
    expect(PdfMinimo.abrir(b).paginas).toBe(1);
  });

  it('o fluxo que abre em dezenas de MB para no teto, sem encher a memória', () => {
    const bomba = deflateSync(Buffer.alloc(60 * 1024 * 1024, 32));
    const b = Buffer.concat([
      Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page/Contents 4 0 R>>endobj\n4 0 obj<</Filter/FlateDecode/Length ${bomba.length}>>\nstream\n`),
      bomba,
      Buffer.from('\nendstream endobj\ntrailer<</Root 1 0 R>>'),
    ]);
    const pdf = PdfMinimo.abrir(b);
    expect(pdf.paginas).toBe(1);
    expect(pdf.textoDaPagina(1)).toBeNull();
  });

  it('listas dentro de listas sem fim não derrubam a leitura', () => {
    const b = Buffer.from(`%PDF-1.4\n9 0 obj ${'['.repeat(5000)} endobj\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page>>endobj\ntrailer<</Root 1 0 R>>`);
    expect(PdfMinimo.abrir(b).paginas).toBe(1);
  });
});

describe('soAsPaginas — a segunda leitura recebe só a página da data', () => {
  it.each([
    ['comprimido', {}],
    ['objetos juntos e tabela de letras', { pacote: true, tabela: true }],
  ])('leva a página pedida e nada das outras: %s', (_, o) => {
    const so = PdfMinimo.abrir(PdfMinimo.abrir(pdfDeTeste(AUTO.paginas, o)).soAsPaginas([2])!);
    expect(so.paginas).toBe(1);
    expect(trechoNoTexto('Ciência em 21/12/2026', so.textoDaPagina(1)!)).toBe(true);
    expect(trechoNoTexto('câmara fria', so.textoDaPagina(1)!)).toBe(false);
  });

  it('na ordem pedida, e recusa a página que não existe', () => {
    const pdf = PdfMinimo.abrir(pdfDeTeste([['Primeira folha do papel de exemplo'], ['Segunda folha do papel de exemplo'], ['Terceira folha do papel de exemplo']]));
    const so = PdfMinimo.abrir(pdf.soAsPaginas([3, 1])!);
    expect([1, 2].map((n) => so.textoDaPagina(n))).toEqual(['Terceira folha do papel de exemplo', 'Primeira folha do papel de exemplo']);
    expect(pdf.soAsPaginas([4])).toBeNull();
    expect(pdf.soAsPaginas([])).toBeNull();
  });
});

describe('trechoNoTexto — o trecho existe na página?', () => {
  const PAGINA = 'Cláusula 14. A locatária abre mão do direito à renova- ção judicial. Locador: Fulano de Exemplo, casado.';
  it('sem acento, sem espaço a mais e com a palavra quebrada na linha', () => {
    expect(trechoNoTexto('a  LOCATARIA abre mão do direito à renovação judicial', PAGINA)).toBe(true);
    expect(soLetrasENumeros('Nº 1ª — ﬁança')).toBe('no1afianca');
  });
  it('o que não está escrito não passa', () => {
    expect(trechoNoTexto('A locatária tem direito à renovação judicial', PAGINA)).toBe(false);
    expect(trechoNoTexto('Cláusula 15', PAGINA)).toBe(false);
    expect(trechoNoTexto('14', PAGINA)).toBe(false);
    expect(trechoNoTexto('[nome]', PAGINA)).toBe(false);
  });
  it('o trecho com o nome escondido continua conferível, na mesma ordem', () => {
    expect(trechoNoTexto('Locador: [nome], casado', PAGINA)).toBe(true);
    expect(trechoNoTexto('casado [nome] Locador', PAGINA)).toBe(false);
  });
});

describe('as fotos do mesmo papel num arquivo só', () => {
  it('lê o tamanho e o giro do JPEG', () => {
    expect(medidasDoJpeg(jpegDeTeste(3000, 4000, 6))).toEqual({ largura: 3000, altura: 4000, cores: 3, giro: 90, invertido: false });
    expect(medidasDoJpeg(Buffer.from('não é foto'))).toBeNull();
    expect(medidasDoJpeg(jpegDeTeste(0, 4000))).toBeNull();
  });
  it('uma página por foto, na ordem, e cada uma se separa de novo', () => {
    const pdf = PdfMinimo.abrir(fotosEmPdf([jpegDeTeste(3000, 4000, 1, 7), jpegDeTeste(4000, 3000, 8, 9)])!);
    expect(pdf.paginas).toBe(2);
    const so = pdf.soAsPaginas([2])!;
    expect(so.includes(jpegDeTeste(4000, 3000, 8, 9))).toBe(true);
    expect(so.includes(jpegDeTeste(3000, 4000, 1, 7))).toBe(false);
    expect(so.toString('latin1')).toContain('/Rotate 270');
    expect(fotosEmPdf([jpegDeTeste(10, 10), Buffer.from('x')])).toBeNull();
  });
});
