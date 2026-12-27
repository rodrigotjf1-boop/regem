import { lerXlsx } from '../modules/cliente/ler-xlsx';
import { abrirZip, folhasDaPlanilha } from './abrir-zip.teste-spec';
import { escreverCsv, escreverXlsx, escreverXlsxComFolhas } from './escrever-planilha';

// Escritor de planilha (Excel e CSV). O .xlsx é conferido de três jeitos: o leitor do próprio
// projeto lê de volta o que foi escrito; o ZIP é aberto à mão (assinaturas, tamanhos e CRC de
// cada parte, como um descompactador faria); e as partes obrigatórias do formato estão lá.

describe('escrever planilha', () => {
  const LINHAS = [
    ['Produto', 'Unidade', 'Estoque mínimo', 'Custo médio'],
    ['Açúcar refinado 1 kg', 'pacote', 12, 4.89],
    ['Molho "da casa" <picante> & doce', 'pote', 0.5, null],
    ['', 'kg', 3, 23.060345],
    ['=SOMA(A1:A9)', 'unidade', 0, 0],
  ];

  it('o que escreve, o leitor do projeto lê igual (texto, número, vazio e caracteres do XML)', () => {
    const lido = lerXlsx(escreverXlsx(LINHAS, { planilha: 'Produtos', larguras: [38, 12, 16, 14] }));
    expect(lido).toEqual([
      ['Produto', 'Unidade', 'Estoque mínimo', 'Custo médio'],
      ['Açúcar refinado 1 kg', 'pacote', '12', '4.89'],
      ['Molho "da casa" <picante> & doce', 'pote', '0.5'],
      ['', 'kg', '3', '23.060345'],
      ['=SOMA(A1:A9)', 'unidade', '0', '0'],
    ]);
  });

  it('o ZIP é válido (tamanho e CRC de cada parte) e tem as partes que o formato exige', () => {
    const partes = abrirZip(escreverXlsx(LINHAS));
    expect(Object.keys(partes).sort()).toEqual(
      ['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml'].sort(),
    );
    // número vai como número (o Excel soma) e texto vai dentro da célula, com o XML escapado
    const folha = partes['xl/worksheets/sheet1.xml'];
    expect(folha).toContain('<c r="C2"><v>12</v></c>');
    expect(folha).toContain('<c r="A3" t="inlineStr"><is><t xml:space="preserve">Molho &quot;da casa&quot; &lt;picante&gt; &amp; doce</t></is></c>');
    expect(folha).toContain('<c r="A1" s="1" t="inlineStr">'); // cabeçalho em negrito
    expect(folha).not.toContain('r="A4"'); // célula vazia não é escrita
    // toda parte citada no [Content_Types] e nos relacionamentos existe
    for (const alvo of ['/xl/workbook.xml', '/xl/worksheets/sheet1.xml', '/xl/styles.xml'])
      expect(partes['[Content_Types].xml']).toContain(`PartName="${alvo}"`);
    expect(partes['_rels/.rels']).toContain('Target="xl/workbook.xml"');
    expect(partes['xl/_rels/workbook.xml.rels']).toContain('Target="worksheets/sheet1.xml"');
    expect(partes['xl/_rels/workbook.xml.rels']).toContain('Target="styles.xml"');
    // o estilo 1 (negrito) que o cabeçalho usa existe
    expect(partes['xl/styles.xml']).toContain('<cellXfs count="2">');
  });

  it('caractere de controle some (um só invalida o arquivo no Excel) e o nome da planilha é saneado', () => {
    const buf = escreverXlsx([['Produto'], ['Pão\u0000 de\u0008 queijo\u001F']], {
      planilha: 'Produtos/2026: [teste] *?' + 'x'.repeat(40),
    });
    expect(lerXlsx(buf)).toEqual([['Produto'], ['Pão de queijo']]);
    const nome = /<sheet name="([^"]*)"/.exec(abrirZip(buf)['xl/workbook.xml'])?.[1] ?? '';
    expect(nome).toHaveLength(31);
    expect(nome).not.toMatch(/[[\]:*?/\\]/);
  });

  it('coluna depois da Z vira AA, AB…', () => {
    const linha = Array.from({ length: 28 }, (_, i) => `c${i}`);
    const folha = abrirZip(escreverXlsx([linha]))['xl/worksheets/sheet1.xml'];
    expect(folha).toContain('<c r="Z1"');
    expect(folha).toContain('<c r="AA1"');
    expect(folha).toContain('<c r="AB1"');
  });

  it('o mesmo conteúdo gera o mesmo arquivo, byte a byte', () => {
    expect(escreverXlsx(LINHAS).equals(escreverXlsx(LINHAS))).toBe(true);
  });

  it('várias folhas: uma por assunto, na ordem, cada uma com a sua largura e ligada ao arquivo certo', () => {
    const buf = escreverXlsxComFolhas([
      { nome: 'Por dia', linhas: [['Dia', 'Vendas'], ['31/12/2026', 3]], larguras: [12, 9] },
      { nome: 'Por forma', linhas: [['Forma'], ['=1+1'], ['Dinheiro & Pix']] },
    ]);
    expect(folhasDaPlanilha(buf)).toEqual({
      'Por dia': [['Dia', 'Vendas'], ['31/12/2026', '3']],
      'Por forma': [['Forma'], ['=1+1'], ['Dinheiro & Pix']],
    });
    const partes = abrirZip(buf);
    expect(partes['xl/worksheets/sheet1.xml']).toContain('<col min="1" max="1" width="12" customWidth="1"/>');
    expect(partes['xl/worksheets/sheet2.xml']).not.toContain('<cols>');
    expect(partes['xl/worksheets/sheet2.xml']).not.toContain('<f>'); // texto de outra pessoa nunca vira fórmula
    // toda folha está no índice de tipos, e o estilo vem depois delas
    for (const n of [1, 2]) expect(partes['[Content_Types].xml']).toContain(`PartName="/xl/worksheets/sheet${n}.xml"`);
    expect(partes['xl/_rels/workbook.xml.rels']).toContain('Id="rId3"');
    // e a de uma folha só é a mesma, por qualquer uma das duas portas
    expect(escreverXlsx(LINHAS, { planilha: 'Produtos', larguras: [38] }).equals(escreverXlsxComFolhas([{ nome: 'Produtos', linhas: LINHAS, larguras: [38] }]))).toBe(true);
  });

  it('o nome da folha não se repete, nem trocando a caixa: o Excel recusa o arquivo', () => {
    const comprido = 'Vendas da loja do centro da cidade';
    const nomes = Object.keys(folhasDaPlanilha(escreverXlsxComFolhas(['Loja', 'loja', 'LOJA', comprido, comprido, "'Loja'"].map((nome) => ({ nome, linhas: [['a']] })))));
    expect(nomes).toEqual(['Loja', 'loja (2)', 'LOJA (3)', 'Vendas da loja do centro da cid', 'Vendas da loja do centro da (2)', ' Loja ']);
    expect(nomes.every((n) => n.length <= 31)).toBe(true);
  });

  it('dinheiro em centavos vira número com duas casas, sem erro de arredondamento; sem ele, os estilos são os de antes', () => {
    const buf = escreverXlsx([['Valor'], [1]]);
    expect(abrirZip(buf)['xl/styles.xml']).toContain('<cellXfs count="2">');
    const comDinheiro = abrirZip(escreverXlsxComFolhas([{ nome: 'V', linhas: [['Valor'], [{ centavos: 1_234_567_89 }], [{ centavos: -5 }], [{ centavos: 0 }], [{ centavos: 29 }], [{ centavos: NaN }]] }]));
    const folha = comDinheiro['xl/worksheets/sheet1.xml'];
    for (const [ref, valor] of [['A2', '1234567.89'], ['A3', '-0.05'], ['A4', '0.00'], ['A5', '0.29']]) expect(folha).toContain(`<c r="${ref}" s="2"><v>${valor}</v></c>`);
    expect(folha).not.toContain('r="A6"'); // o que não é número fica em branco, nunca zero
    expect(comDinheiro['xl/styles.xml']).toContain('<cellXfs count="3">');
    expect(comDinheiro['xl/styles.xml']).toContain('numFmtId="4"');
  });

  it('CSV: ponto e vírgula, vírgula decimal, BOM, CRLF e aspas onde precisa', () => {
    const texto = escreverCsv([
      ['Produto', 'Custo médio'],
      ['Açúcar; refinado', 4.89],
      ['Molho "da casa"', null],
      ['Linha\nquebrada', 1000.5],
    ]).toString('utf8');
    expect(texto.charCodeAt(0)).toBe(0xfeff);
    expect(texto.slice(1)).toBe(
      'Produto;Custo médio\r\n"Açúcar; refinado";4,89\r\n"Molho ""da casa""";\r\n"Linha\nquebrada";1000,5\r\n',
    );
  });

  it('CSV: texto que o Excel executaria como fórmula ganha apóstrofo; número negativo não', () => {
    const campos = escreverCsv([['=1+1', '+55 21', '-oferta', '@comando', -3.5, 'normal']])
      .toString('utf8')
      .slice(1)
      .trim()
      .split(';');
    expect(campos).toEqual(["'=1+1", "'+55 21", "'-oferta", "'@comando", '-3,5', 'normal']);
  });
});
