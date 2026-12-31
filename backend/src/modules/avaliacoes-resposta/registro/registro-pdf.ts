// pdfkit é CommonJS (`module.exports = PDFDocument`): sem esModuleInterop, `import PDFDocument from` compila e vira `undefined`
// em execução (ERR-1829).
import PDFDocument = require('pdfkit');
import { paraAFonte } from '../../cardapio-papel/pdf-da-folha';
import { diaCurto, diaDe, horaDe } from '../avaliacoes.comum';
import { NOME_DO_LUGAR_DO_REGISTRO } from '../problemas/problemas.textos';
import { contasDoMes, mesDito, numerosDoMes } from './registro.regras';
import type { OMes } from './registro.service';

// A LISTA DO MÊS NO PAPEL: as mesmas linhas e as mesmas contas da tela, da mais nova para a mais antiga. Sem o nome dos clientes e sem o que eles
// escreveram (RC-14). Preto no branco, para qualquer impressora.

/** O que vai escrito, já pronto. O desenho (`pdfDoRegistro`) só arruma na folha. */
export interface FolhaDoRegistro {
  lojas: string;
  titulo: string;
  baixada: string;
  numeros: { nome: string; valor: string }[];
  nota: string;
  linhas: { quando: string; onde: string; assunto: string; feito: string; situacao: string }[];
}

export function folhaDoRegistro(m: OMes, quemBaixou: string | null, agora: number): FolhaDoRegistro {
  const hoje = diaDe(agora, null);
  const varias = m.lojas.length > 1;
  return {
    lojas: m.lojas.map((l) => l.nome).join(', '),
    titulo: `Reclamações de ${mesDito(m.mes)}`,
    baixada: `Baixada em ${diaCurto(hoje)}/${hoje.slice(0, 4)}, às ${horaDe(agora, null)}${quemBaixou ? `, por ${quemBaixou}` : ''}${m.corrente ? '. O mês ainda não acabou' : ''}`,
    numeros: numerosDoMes(contasDoMes(m.linhas)),
    nota: 'Esta lista não leva o nome dos clientes nem o que eles escreveram.',
    linhas: m.linhas.map((x) => ({
      quando: `${diaCurto(x.dia)}, ${x.hora}`,
      onde: [NOME_DO_LUGAR_DO_REGISTRO[x.lugar], varias ? (x.loja ?? 'Sem a loja') : null].filter(Boolean).join(' · '),
      assunto: x.assunto,
      feito: x.feito,
      situacao: x.resolvida ? `Resolvida em ${diaCurto(x.resolvida)}` : 'Aberta',
    })),
  };
}
/** "Reclamações de janeiro de 2027 - Loja Centro.pdf". */
export const nomeDaLista = (f: FolhaDoRegistro): string => `${f.titulo} - ${f.lojas}`.replace(/[\\/:*?"<>|]/g, '-').slice(0, 120) + '.pdf';

const TINTA = '#000000';
const TEXTO = '#333333';
const LINHA = '#B8C2CB';
const MARGEM = 40;
const VAO = 10;
const COLUNAS: readonly { nome: string; parte: number; de: keyof FolhaDoRegistro['linhas'][number] }[] = [
  { nome: 'Quando', parte: 0.13, de: 'quando' }, { nome: 'Onde', parte: 0.19, de: 'onde' }, { nome: 'O que aconteceu', parte: 0.27, de: 'assunto' }, { nome: 'O que foi feito', parte: 0.26, de: 'feito' },
  { nome: 'Situação', parte: 0.15, de: 'situacao' },
];

export function pdfDoRegistro(f: FolhaDoRegistro): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: MARGEM, bufferPages: true, info: { Title: paraAFonte(`${f.titulo}, ${f.lojas}`), Author: 'Regem' } });
  const pedacos: Buffer[] = [];
  doc.on('data', (c: Buffer) => pedacos.push(c));
  const pronto = new Promise<Buffer>((ok, falhou) => {
    doc.on('end', () => ok(Buffer.concat(pedacos)));
    doc.on('error', falhou);
  });
  desenhar(doc, f);
  const { start, count } = doc.bufferedPageRange();
  for (let i = 0; i < count; i++) {
    doc.switchToPage(start + i);
    // O pé fica dentro da margem de baixo: com ela de pé, o PDF abriria uma folha nova só para ele.
    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(8).fillColor(TEXTO);
    doc.text(paraAFonte(`${f.titulo}. Folha ${i + 1} de ${count}`), MARGEM, doc.page.height - MARGEM, { width: doc.page.width - 2 * MARGEM, lineBreak: false });
  }
  doc.end();
  return pronto;
}

function desenhar(doc: PDFKit.PDFDocument, f: FolhaDoRegistro): void {
  const largura = doc.page.width - 2 * MARGEM;
  const fundo = doc.page.height - MARGEM - 18;
  const util = largura - VAO * (COLUNAS.length - 1);
  let y = MARGEM;
  const letra = (tamanho: number, forte = false, cor = TINTA) => doc.font(forte ? 'Helvetica-Bold' : 'Helvetica').fontSize(tamanho).fillColor(cor);
  const altura = (t: string, l: number, tamanho: number, forte = false) => letra(tamanho, forte).heightOfString(paraAFonte(t), { width: l });
  const escrever = (t: string, tamanho: number, o: { forte?: boolean; cor?: string; depois?: number } = {}) => {
    const h = altura(t, largura, tamanho, o.forte);
    letra(tamanho, o.forte, o.cor).text(paraAFonte(t), MARGEM, y, { width: largura });
    y += h + (o.depois ?? 2);
  };
  /** Uma linha da tabela, cada parte na sua coluna, quebrando dentro dela. */
  const fileira = (partes: readonly string[], forte: boolean): void => {
    let x = MARGEM;
    COLUNAS.forEach((c, i) => {
      const l = c.parte * util;
      letra(8.5, forte).text(paraAFonte(partes[i]), x, y, { width: l });
      x += l + VAO;
    });
  };
  const alturaDa = (partes: readonly string[], forte: boolean): number => Math.max(...COLUNAS.map((c, i) => altura(partes[i], c.parte * util, 8.5, forte)));
  const risco = () => doc.moveTo(MARGEM, y).lineTo(MARGEM + largura, y).lineWidth(0.5).strokeColor(LINHA).stroke();
  const cabecalho = () => {
    const nomes = COLUNAS.map((c) => c.nome);
    fileira(nomes, true);
    y += alturaDa(nomes, true) + 4;
    risco();
    y += 5;
  };

  escrever(f.lojas, 11, { forte: true });
  escrever(f.titulo, 16, { forte: true, depois: 3 });
  escrever(f.baixada, 8.5, { cor: TEXTO, depois: 8 });
  const cada = largura / f.numeros.length;
  f.numeros.forEach((n, i) => {
    letra(8.5, false, TEXTO).text(paraAFonte(n.nome), MARGEM + i * cada, y, { width: cada - VAO });
    letra(12, true).text(paraAFonte(n.valor), MARGEM + i * cada, y + 12, { width: cada - VAO });
  });
  y += 12 + Math.max(...f.numeros.map((n) => altura(n.valor, cada - VAO, 12, true))) + 8;
  escrever(f.nota, 8.5, { cor: TEXTO, depois: 12 });
  if (!f.linhas.length) return escrever('Nenhuma reclamação neste mês.', 10);
  cabecalho();
  for (const l of f.linhas) {
    const partes = COLUNAS.map((c) => l[c.de]);
    const h = alturaDa(partes, false);
    if (y + h > fundo) {
      doc.addPage();
      y = MARGEM;
      cabecalho();
    }
    fileira(partes, false);
    y += h + 4;
    risco();
    y += 5;
  }
}
