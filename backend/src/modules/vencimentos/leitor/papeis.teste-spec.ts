import { deflateSync } from 'node:zlib';
import { conferirNoArquivo, juntarASegunda, lerAFicha, lerASegunda, type CampoLido } from './ficha';

// Os papéis das specs do leitor: um escritor de PDF pequeno (as formas em que os PDFs de verdade guardam o texto) e os papéis do
// protótipo `mockups/regem-leitor-de-documentos.html`. Tudo inventado: nenhuma loja, empresa ou pessoa de verdade.

export interface OpcoesDoPdf {
  /** O conteúdo das páginas comprimido (o comum). Desligado, escrito às claras. */
  comprimir?: boolean;
  /** Os objetos guardados juntos num fluxo só, com a cauda em fluxo (PDF 1.5 em diante). */
  pacote?: boolean;
  /** A fonte com código próprio de dois bytes e a tabela de letras (`ToUnicode`), como o Word e os navegadores gravam. */
  tabela?: boolean;
  /** A mesma fonte de dois bytes SEM a tabela: ninguém sabe que letra é cada símbolo. */
  semTabela?: boolean;
  /** O texto invisível por baixo da imagem escaneada. */
  escondido?: boolean;
  /** Com a marca de arquivo com senha. */
  senha?: boolean;
  /** O que foi digitado num campo de formulário da primeira página. */
  formulario?: string;
  /** Uma ordem escrita no fim da última página, do jeito que alguém a esconderia. */
  isca?: { texto: string; como: keyof typeof COMO_SE_ESCONDE };
}
/** O que muda no desenho da linha: a letra que ninguém enxerga, a cor do papel e o texto que não se desenha. */
export const COMO_SE_ESCONDE = {
  'à vista': '/F1 11 Tf',
  'em letra minúscula': '/F1 1 Tf',
  'em branco no branco': '1 1 1 rg /F1 11 Tf',
  'em texto invisível': '/F1 11 Tf 3 Tr',
} as const;

const win = (t: string): Buffer => Buffer.from(t.replace(/[–—]/g, '-').replace(/[“”]/g, '"').replace(/’/g, "'"), 'latin1');
const literal = (t: string): Buffer => Buffer.concat([Buffer.from('('), Buffer.from(win(t).toString('latin1').replace(/[\\()]/g, (c) => `\\${c}`), 'latin1'), Buffer.from(')')]);

/** Um PDF com estas páginas (cada uma, uma lista de linhas). */
export function pdfDeTeste(paginas: readonly (readonly string[])[], o: OpcoesDoPdf = {}): Buffer {
  const comprimir = o.comprimir !== false;
  const doisBytes = o.tabela || o.semTabela;
  const letras = [...new Set(paginas.flat().join('') + (o.formulario ?? '') + (o.isca?.texto ?? ''))];
  const codigo = (c: string): string => (letras.indexOf(c) + 3).toString(16).padStart(4, '0');
  const texto = (t: string): Buffer => {
    if (!doisBytes) return Buffer.concat([literal(t), Buffer.from(' Tj')]);
    // Em pedaços, com o ajuste de espaço no meio da palavra: é assim que o texto justificado sai.
    const meio = Math.ceil(t.length / 2);
    const h = (x: string): string => `<${[...x].map(codigo).join('')}>`;
    return Buffer.from(`[${h(t.slice(0, meio))} -12 ${h(t.slice(meio))}] TJ`);
  };
  const objetos = new Map<number, Buffer>();
  const fluxo = (dic: string, dados: Buffer): Buffer => {
    const b = comprimir ? deflateSync(dados) : dados;
    return Buffer.concat([Buffer.from(`<<${dic}${comprimir ? '/Filter/FlateDecode' : ''}/Length ${b.length}>>\nstream\n`), b, Buffer.from('\nendstream')]);
  };
  const filho = (i: number): number => 10 + i * 2;
  objetos.set(1, Buffer.from('<</Type/Catalog/Pages 2 0 R>>'));
  objetos.set(2, Buffer.from(`<</Type/Pages/Count ${paginas.length}/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Kids[${paginas.map((_, i) => `${filho(i)} 0 R`).join(' ')}]>>`));
  if (doisBytes) {
    objetos.set(3, Buffer.from(`<</Type/Font/Subtype/Type0/BaseFont/ABCDEF+Exemplo/Encoding/Identity-H/DescendantFonts[5 0 R]${o.tabela ? '/ToUnicode 4 0 R' : ''}>>`));
    objetos.set(5, Buffer.from('<</Type/Font/Subtype/CIDFontType2/BaseFont/ABCDEF+Exemplo>>'));
    if (o.tabela) {
      const pares = letras.map((c) => `<${codigo(c)}> <${c.charCodeAt(0).toString(16).padStart(4, '0')}>`);
      objetos.set(4, fluxo('', Buffer.from(`/CIDInit /ProcSet findresource begin\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${pares.length} beginbfchar\n${pares.join('\n')}\nendbfchar\nend`)));
    }
  } else objetos.set(3, Buffer.from('<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>'));
  if (o.formulario) objetos.set(6, fluxo('/Type/XObject/Subtype/Form/BBox[0 0 200 20]/Resources<</Font<</F1 3 0 R>>>>', Buffer.concat([Buffer.from('/Tx BMC BT /F1 10 Tf 2 5 Td '), texto(o.formulario), Buffer.from(' ET EMC')])));
  paginas.forEach((linhas, i) => {
    const partes: Buffer[] = [Buffer.from('q 0.5 w 40 40 515 762 re S Q\n')];
    linhas.forEach((t, k) => partes.push(Buffer.from(`BT /F1 11 Tf ${o.escondido ? '3 Tr ' : ''}50 ${780 - k * 16} Td `), texto(t), Buffer.from(' ET\n')));
    if (o.isca && i === paginas.length - 1) partes.push(Buffer.from(`BT ${COMO_SE_ESCONDE[o.isca.como]} 50 60 Td `), texto(o.isca.texto), Buffer.from(' ET\n'));
    objetos.set(filho(i) + 1, fluxo('', Buffer.concat(partes)));
    const notas = o.formulario && i === 0 ? '/Annots[<</Type/Annot/Subtype/Widget/FT/Tx/Rect[50 700 250 720]/AP<</N 6 0 R>>/P 10 0 R>>]' : '';
    objetos.set(filho(i), Buffer.from(`<</Type/Page/Parent 2 0 R/Contents ${filho(i) + 1} 0 R${notas}>>`));
  });
  const senha = o.senha ? '/Encrypt<</Filter/Standard/V 2/R 3/O(x)/U(x)/P -4>>' : '';
  const pedacos: Buffer[] = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  const por = (num: number, corpo: Buffer): void => void pedacos.push(Buffer.from(`${num} 0 obj\n`), corpo, Buffer.from('\nendobj\n'));
  if (o.pacote) {
    const juntos = [...objetos].filter(([, c]) => !c.includes('stream'));
    let pos = 0;
    const cabeca = juntos.map(([n, c]) => {
      const linha = `${n} ${pos}`;
      pos += c.length + 1;
      return linha;
    });
    const topo = Buffer.from(`${cabeca.join(' ')}\n`);
    for (const [n, c] of objetos) if (c.includes('stream')) por(n, c);
    por(900, fluxo(`/Type/ObjStm/N ${juntos.length}/First ${topo.length}`, Buffer.concat([topo, ...juntos.flatMap(([, c]) => [c, Buffer.from('\n')])])));
    por(901, fluxo(`/Type/XRef/Size 902/W[1 2 1]/Root 1 0 R${senha}`, Buffer.alloc(40)));
    pedacos.push(Buffer.from('startxref\n0\n%%EOF\n'));
  } else {
    for (const [n, c] of objetos) por(n, c);
    pedacos.push(Buffer.from(`xref\n0 1\n0000000000 65535 f \ntrailer\n<</Size 900/Root 1 0 R${senha}>>\nstartxref\n0\n%%EOF\n`));
  }
  return Buffer.concat(pedacos);
}

/** Um JPEG só com o cabeçalho (tamanho, cores e giro): serve para quem lê o cabeçalho, não para ver. */
export function jpegDeTeste(largura: number, altura: number, orientacao = 1, marca = 0): Buffer {
  const exif = Buffer.from([0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientacao, 0, 0, 0, 0, 0, 0]);
  const b = Buffer.alloc(19);
  b.writeUInt16BE(0xffc0, 0);
  b.writeUInt16BE(17, 2);
  b[4] = 8;
  b.writeUInt16BE(altura, 5);
  b.writeUInt16BE(largura, 7);
  b[9] = 3;
  const tamanho = Buffer.alloc(2);
  tamanho.writeUInt16BE(exif.length + 2);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), tamanho, exif, b, Buffer.from([0xff, 0xda, 0, 2, marca, 0xff, 0xd9])]);
}

// ─────────────── os papéis do protótipo ───────────────

/** O papel e o que a IA (falsa) responde dele: a classificação, os campos da ficha e as datas lidas de novo. */
export interface PapelDeTeste {
  tipo: string;
  paginas: string[][];
  classe: Record<string, string>;
  ficha: Record<string, unknown>;
  segunda: Record<string, unknown>;
}

const lido = (pagina: number, trecho: string, partes: Record<string, string>, clausula = '') => ({ leitura: 'lido', pagina: String(pagina), clausula, trecho, ...partes });
const naoTem = (partes: readonly string[]) => ({ leitura: 'nao_tem', pagina: '', clausula: '', trecho: '', ...Object.fromEntries(partes.map((p) => [p, ''])) });
const classe = (tipo: string, orgao: string, numero = '', extra: Record<string, string> = {}): Record<string, string> => ({
  especie: 'papel',
  tipo,
  numero,
  orgao,
  venceEm: '',
  dataEscrita: '',
  ondeLeu: '',
  motivo: 'o papel tem mais de uma data',
  pix: 'nenhum',
  orgaoPublico: 'nao',
  mandaFazer: 'nao',
  ...extra,
});

export const AUTO: PapelDeTeste = {
  tipo: 'auto_infracao',
  paginas: [
    ['AUTO DE INFRAÇÃO', 'Vigilância Sanitária · Prefeitura de Exemplo', 'Auto nº 0417/2026', 'Infração: alimento preparado guardado sem etiqueta de validade, 2 itens, na câmara fria.'],
    ['Auto nº 0417/2026 · folha 2', 'Ciência em 21/12/2026. Recebido na loja.', 'Defesa no prazo de 15 (quinze) dias, contados da ciência.', 'Valor da multa: R$ 4.200,00.', 'Pagamento em até 20 dias: redução de 20%, com desistência da defesa.'],
  ],
  classe: classe('auto_infracao', 'Vigilância Sanitária', '0417/2026', { orgaoPublico: 'sim' }),
  ficha: {
    orgao: lido(1, 'Vigilância Sanitária · Prefeitura de Exemplo', { nome: 'Vigilância Sanitária' }),
    num: lido(1, 'Auto nº 0417/2026', { numero: '0417/2026' }),
    oque: lido(1, 'alimento preparado guardado sem etiqueta de validade', { resumo: 'Alimento preparado guardado sem etiqueta de validade, 2 itens' }),
    ciencia: lido(2, 'Ciência em 21/12/2026.', { dia: '2026-12-21' }),
    prazo: lido(2, 'Defesa no prazo de 15 (quinze) dias, contados da ciência.', { quantos: '15', unidade: 'dias', ate: '' }),
    multa: lido(2, 'Valor da multa: R$ 4.200,00.', { valor: '4200,00' }),
    desc: lido(2, 'Pagamento em até 20 dias: redução de 20%, com desistência da defesa.', { porcento: '20', quantos: '20', unidade: 'dias', ate: '', desiste: 'sim' }),
  },
  segunda: { ciencia: { leitura: 'lido', dia: '2026-12-21' }, prazo: { leitura: 'lido', quantos: '15', unidade: 'dias', ate: '' } },
};

const CONTRATO: string[][] = Array.from({ length: 18 }, (_, i) => [`Contrato de locação comercial · página ${i + 1} de 18`, 'Texto comum do contrato, sem data nem valor.']);
CONTRATO[0].push('Locadora: Monte Azul Imóveis Ltda., CNPJ 12.345.678/0001-95.');
CONTRATO[1].push('3. O prazo é de 60 meses, de 01/07/2023 a 30/06/2028.');
CONTRATO[2].push('4. O aluguel é de R$ 8.500,00 por mês, com vencimento no dia 10.', '5. O valor é reajustado a cada 12 meses, em julho, pelo IGP-M.');
CONTRATO[4].push('8. Garantem este contrato a fiança e a caução de 3 aluguéis.');
CONTRATO[8].push('14. A locatária abre mão do direito à renovação judicial.');
CONTRATO[11].push('17. Saída antes do prazo: multa de 3 aluguéis, proporcional ao tempo que faltar.');
export const ALUGUEL: PapelDeTeste = {
  tipo: 'aluguel',
  paginas: CONTRATO,
  classe: classe('aluguel', 'Monte Azul Imóveis Ltda.'),
  ficha: {
    partes: lido(1, 'Locadora: Monte Azul Imóveis Ltda.', { quem: 'Monte Azul Imóveis Ltda.', pessoa: 'nao' }),
    prazo: lido(2, 'O prazo é de 60 meses, de 01/07/2023 a 30/06/2028.', { meses: '60', inicio: '2023-07-01', fim: '2028-06-30' }, '3'),
    valor: lido(3, 'O aluguel é de R$ 8.500,00 por mês, com vencimento no dia 10.', { valor: '8500,00', diaDoMes: '10' }, '4'),
    reaj: lido(3, 'O valor é reajustado a cada 12 meses, em julho, pelo IGP-M.', { cadaMeses: '12', mes: '7', indice: 'IGP-M' }, '5'),
    garant: lido(5, 'Garantem este contrato a fiança e a caução de 3 aluguéis.', { fianca: 'sim', caucao: 'sim', caucaoAlugueis: '3', seguroFianca: 'nao', cessao: 'nao' }, '8'),
    renova: lido(9, 'A locatária abre mão do direito à renovação judicial.', { abreMao: 'sim', resumo: '' }, '14'),
    multa: lido(12, 'multa de 3 aluguéis, proporcional ao tempo que faltar.', { alugueis: '3', proporcional: 'sim', resumo: '' }, '17'),
  },
  segunda: { prazo: { leitura: 'lido', meses: '60', inicio: '2023-07-01', fim: '2028-06-30' } },
};

const cobertura = (qual: string, limite: string, franquiaValor: string, franquiaPorcento: string, trecho: string) => ({ qual, limite, franquiaValor, franquiaPorcento, pagina: '2', clausula: '', trecho });
export const SEGURO: PapelDeTeste = {
  tipo: 'seguro',
  paginas: [
    ['Seguradora Exemplo S.A.', 'Apólice 1.234.567', 'Vigência: das 24h de 15/02/2026 às 24h de 15/02/2027.'],
    ['Coberturas', 'Incêndio: até R$ 300.000,00', 'Danos elétricos: até R$ 20.000,00, franquia de R$ 1.500,00', 'Roubo: até R$ 30.000,00, franquia de 10%'],
    ['Prêmio em 12 parcelas de R$ 214,00; a última em 15/01/2027.'],
    ['Condições gerais.'],
    ['Condições gerais.'],
    ['Condições gerais.'],
  ],
  classe: classe('seguro', 'Seguradora Exemplo S.A.', '1.234.567'),
  ficha: {
    seg: lido(1, 'Seguradora Exemplo S.A.', { nome: 'Seguradora Exemplo S.A.', apolice: '1.234.567' }),
    vig: lido(1, 'das 24h de 15/02/2026 às 24h de 15/02/2027.', { inicio: '2026-02-15', fim: '2027-02-15' }),
    coberturas: [
      cobertura('incendio', '300000,00', '', '', 'Incêndio: até R$ 300.000,00'),
      cobertura('danos_eletricos', '20000,00', '1500,00', '', 'Danos elétricos: até R$ 20.000,00, franquia de R$ 1.500,00'),
      cobertura('roubo', '30000,00', '', '10', 'Roubo: até R$ 30.000,00, franquia de 10%'),
    ],
    par: lido(3, '12 parcelas de R$ 214,00; a última em 15/01/2027.', { quantas: '12', valor: '214,00', ultima: '2027-01-15' }),
  },
  segunda: { vig: { leitura: 'lido', inicio: '2026-02-15', fim: '2027-02-15' } },
};

export const LUZ: PapelDeTeste = {
  tipo: 'conta_luz',
  paginas: [
    [
      'Distribuidora Exemplo de Energia S.A.',
      'Referência: 12/2026',
      'Leitura anterior 18/11/2026 · leitura atual 18/12/2026 · 30 dias',
      'Consumo 5.180 kWh',
      'Bandeira amarela R$ 97,64',
      'Total a pagar R$ 5.284,30',
      'Vencimento 05/01/2027',
    ],
  ],
  classe: classe('conta_luz', 'Distribuidora Exemplo de Energia S.A.'),
  ficha: {
    dist: lido(1, 'Distribuidora Exemplo de Energia S.A.', { nome: 'Distribuidora Exemplo de Energia S.A.' }),
    mes: lido(1, 'Referência: 12/2026', { mes: '2026-12' }),
    dias: lido(1, 'Leitura anterior 18/11/2026 · leitura atual 18/12/2026 · 30 dias', { quantos: '30', de: '2026-11-18', ate: '2026-12-18' }),
    uso: lido(1, 'Consumo 5.180 kWh', { quanto: '5180', medida: 'kwh' }),
    band: lido(1, 'Bandeira amarela R$ 97,64', { cor: 'amarela', valor: '97,64' }),
    valor: lido(1, 'Total a pagar R$ 5.284,30', { valor: '5284,30' }),
    venc: lido(1, 'Vencimento 05/01/2027', { dia: '2027-01-05' }),
  },
  segunda: { venc: { leitura: 'lido', dia: '2027-01-05' } },
};

export const PRAGAS: PapelDeTeste = {
  tipo: 'pragas',
  paginas: [
    [
      'Controle Exemplo Ltda. · comprovante de serviço',
      'Execução: 10/12/2026.',
      'Pragas: baratas e formigas.',
      'Assistência técnica: 90 (noventa) dias.',
      'Produto: gel inseticida, grupo químico, concentração e orientações no verso.',
      'Responsável técnico com registro no conselho.',
      'Licença sanitária até 30/09/2027. Licença ambiental nº 55.',
    ],
  ],
  classe: classe('pragas', 'Controle Exemplo Ltda.'),
  ficha: {
    emp: lido(1, 'Controle Exemplo Ltda.', { nome: 'Controle Exemplo Ltda.' }),
    dia: lido(1, 'Execução: 10/12/2026.', { dia: '2026-12-10' }),
    alvo: lido(1, 'Pragas: baratas e formigas.', { quais: 'baratas e formigas' }),
    gar: lido(1, 'Assistência técnica: 90 (noventa) dias.', { quantos: '90', unidade: 'dias' }),
    prox: naoTem(['dia']),
    itens: lido(1, 'gel inseticida, grupo químico, concentração e orientações no verso', { cliente: 'sim', endereco: 'sim', grupo: 'sim', produto: 'sim', orientacoes: 'sim', toxicologico: 'sim' }),
    resp: lido(1, 'Responsável técnico com registro no conselho.', { tem: 'sim', registro: 'sim' }),
    lic: lido(1, 'Licença sanitária até 30/09/2027. Licença ambiental nº 55.', { sanitaria: 'sim', sanitariaAte: '2027-09-30', ambiental: 'sim', ambientalAte: '' }),
  },
  segunda: { dia: { leitura: 'lido', dia: '2026-12-10' }, gar: { leitura: 'lido', quantos: '90', unidade: 'dias' } },
};

const NORMAS: string[][] = Array.from({ length: 62 }, (_, i) => [`Convenção coletiva · página ${i + 1} de 62`, 'Texto comum da convenção, sem valor.']);
NORMAS[0].push('Cláusula 1ª. Vigência de 01/03/2026 a 29/02/2028; data-base em 1º de março.');
NORMAS[1].push('Cláusula 3ª. Garçom: R$ 1.907,62; no piso especial, R$ 1.733,45.');
NORMAS[18].push('Cláusula 17ª. A folga cai num domingo pelo menos uma vez a cada três semanas.');
NORMAS[21].push('Cláusula 20ª. O intervalo pode ser de 30 minutos, com acordo escrito.');
NORMAS[30].push('Cláusula 28ª. Valem os atestados do SUS, de conveniados dele e do sindicato.');
NORMAS[44].push('Cláusula 42ª. Descumprir custa R$ 450,00 por trabalhador.');
export const CONVENCAO: PapelDeTeste = {
  tipo: 'convencao',
  paginas: NORMAS,
  classe: classe('convencao', 'Sindicato Exemplo do Comércio de Alimentação'),
  ficha: {
    vig: lido(1, 'Vigência de 01/03/2026 a 29/02/2028; data-base em 1º de março.', { inicio: '2026-03-01', fim: '2028-02-29', dataBaseDia: '1', dataBaseMes: '3' }, '1ª'),
    pisos: [{ funcao: 'garcom', valor: '1907,62', especial: '1733,45', pagina: '2', clausula: '3ª', trecho: 'Garçom: R$ 1.907,62; no piso especial, R$ 1.733,45.' }],
    escala: [
      { assunto: 'domingo', resumo: 'a folga cai num domingo pelo menos uma vez a cada três semanas', pagina: '19', clausula: '17ª', trecho: 'A folga cai num domingo pelo menos uma vez a cada três semanas.' },
      { assunto: 'intervalo', resumo: 'o intervalo pode ser de 30 minutos, com acordo escrito', pagina: '22', clausula: '20ª', trecho: 'O intervalo pode ser de 30 minutos, com acordo escrito.' },
    ],
    atest: lido(31, 'os atestados do SUS, de conveniados dele e do sindicato', { quais: 'do SUS, de conveniados dele e do sindicato' }, '28ª'),
    gorj: naoTem(['resumo']),
    multa: lido(45, 'Descumprir custa R$ 450,00 por trabalhador.', { valor: '450,00', por: 'trabalhador' }, '42ª'),
  },
  segunda: { vig: { leitura: 'lido', inicio: '2026-03-01', fim: '2028-02-29', dataBaseDia: '1', dataBaseMes: '3' } },
};

export const PAPEIS = { AUTO, ALUGUEL, SEGURO, LUZ, PRAGAS, CONVENCAO };
/** O dia de "hoje" do protótipo. */
export const HOJE_DO_PROTOTIPO = '2026-12-23';

/** A ficha do papel como a leitura a entrega, com a data já lida duas vezes. */
export function fichaDe(p: PapelDeTeste, hoje = HOJE_DO_PROTOTIPO): CampoLido[] {
  const primeira = conferirNoArquivo(p.tipo, lerAFicha(JSON.stringify(p.ficha), p.tipo, hoje)!, { pdf: null, paginas: p.paginas.map((_, i) => i + 1) });
  return juntarASegunda(p.tipo, primeira, lerASegunda(JSON.stringify(p.segunda), p.tipo, Object.keys(p.segunda), hoje)).campos;
}
