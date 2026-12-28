// OS CUPONS DO ATACAREJO NUM PDF: a lista das compras lançadas pela foto e, depois, uma folha por foto. O que ficou sem foto é dito na lista, com o
// porquê: nunca some calado. Preto no branco, para a impressora do escritório.
import PDFDocument = require('pdfkit'); // CommonJS: `import … from` compilaria e viraria `undefined` (ERR-1829)
import { cnpjComMascara } from '../../common/cnpj';
import { paraAFonte } from '../cardapio-papel/pdf-da-folha';
import type { CupomDoAtacarejo } from './fontes/compra';
import { diaBr, emReais, mesComAno, quantos } from './pacote.textos';

/** O cupom e a foto dele ou, sem ela, por que não está aqui. */
export type CupomNoPdf = CupomDoAtacarejo & { imagem: Buffer | null; semFoto: string | null };

const [OURO, TINTA, CINZA, LINHA] = ['#E2A340', '#0F2230', '#5B6B78', '#C9D1D8'];
const MARGEM = 48;
/** A foto maior que isto, aberta, não cabe na memória do servidor: 50 milhões de pontos é o dobro da câmera de um celular. */
const PONTOS_DEMAIS = 50_000_000;

/**
 * A foto entra num PDF? Quem responde é um rascunho, jogado fora: uma imagem quebrada no documento de verdade o deixaria sem fim. O tamanho do PNG
 * é lido antes, no começo do arquivo, porque ele é aberto ponto a ponto; o JPEG entra como veio.
 */
export function fotoAbre(imagem: Buffer): boolean {
  if (imagem[0] === 0x89 && (imagem.length < 24 || imagem.readUInt32BE(16) * imagem.readUInt32BE(20) > PONTOS_DEMAIS)) return false;
  try {
    new PDFDocument({ size: 'A4', margin: 0 }).image(imagem, 0, 0, { fit: [100, 100] });
    return true;
  } catch {
    return false;
  }
}

/** "Atacarejo Sol, CNPJ 11.222.333/0001-81". */
const quemVendeu = (c: CupomDoAtacarejo): string => [c.quem ?? 'Sem o nome de quem vendeu', c.cnpj ? `CNPJ ${cnpjComMascara(c.cnpj)}` : null].filter(Boolean).join(', ');

export function cuponsEmPdf(o: { empresa: string; mes: string; cupons: readonly CupomNoPdf[] }): Promise<Buffer> {
  const titulo = `Cupons do atacarejo: ${mesComAno(o.mes).toLowerCase()}`;
  const doc = new PDFDocument({ size: 'A4', margin: MARGEM, bufferPages: true, lang: 'pt-BR', info: { Title: paraAFonte(`${titulo}, ${o.empresa}`), Author: 'Regem' } });
  const pedacos: Buffer[] = [];
  doc.on('data', (b: Buffer) => pedacos.push(b));
  const pronto = new Promise<Buffer>((ok, falhou) => {
    doc.on('end', () => ok(Buffer.concat(pedacos)));
    doc.on('error', falhou);
  });
  const [largura, fundo] = [doc.page.width - 2 * MARGEM, doc.page.height - MARGEM - 16];
  const letra = (tamanho: number, forte = false, cor = TINTA): typeof doc => doc.font(forte ? 'Helvetica-Bold' : 'Helvetica').fontSize(tamanho).fillColor(cor);
  let y = MARGEM;
  const escrever = (t: string, tamanho: number, { forte = false, cor = TINTA, ate = largura, depois = 2 } = {}): void => {
    const pronta = paraAFonte(t);
    const h = letra(tamanho, forte).heightOfString(pronta, { width: ate });
    letra(tamanho, forte, cor).text(pronta, MARGEM, y, { width: ate });
    y += h + depois;
  };

  escrever(o.empresa, 11, { forte: true, cor: OURO });
  escrever(titulo, 17, { forte: true, depois: 5 });
  const total = o.cupons.reduce((s, c) => s + c.centavos, 0);
  escrever(`${quantos(o.cupons.length, 'compra lançada', 'compras lançadas')} no Regem pela foto do cupom, ${emReais(total)}.`, 10, { cor: CINZA, depois: 10 });
  const VALOR = 100;
  o.cupons.forEach((c, i) => {
    if (y + 46 > fundo) {
      doc.addPage();
      y = MARGEM;
    }
    doc.moveTo(MARGEM, y).lineTo(MARGEM + largura, y).lineWidth(0.5).strokeColor(LINHA).stroke();
    y += 6;
    letra(10.5, true).text(emReais(c.centavos), MARGEM + largura - VALOR, y, { width: VALOR, align: 'right', lineBreak: false });
    escrever(`Cupom ${i + 1}. ${quemVendeu(c)}`, 10.5, { forte: true, ate: largura - VALOR - 12 });
    const quando = c.diaImpresso ? diaBr(c.dia) : `${diaBr(c.dia)}, o dia da foto: a leitura não pegou o dia do cupom`;
    escrever([c.loja.nome, quando, c.semFoto].filter(Boolean).join('. ') + '.', 9.5, { cor: CINZA, depois: 7 });
  });

  o.cupons.forEach((c, i) => {
    if (!c.imagem) return;
    doc.addPage();
    y = MARGEM;
    escrever(`Cupom ${i + 1}. ${quemVendeu(c)}`, 12, { forte: true });
    escrever(`${c.loja.nome}. ${diaBr(c.dia)}. ${emReais(c.centavos)}.`, 10, { cor: CINZA, depois: 8 });
    doc.image(c.imagem, MARGEM, y, { fit: [largura, fundo - y], align: 'center' });
  });

  const { start, count } = doc.bufferedPageRange();
  for (let i = 0; i < count; i++) {
    doc.switchToPage(start + i);
    doc.page.margins.bottom = 0; // com a margem de pé, o pé da folha abriria outra só para ele
    letra(8, false, CINZA).text(paraAFonte(`${o.empresa}. ${titulo}. Folha ${i + 1} de ${count}`), MARGEM, doc.page.height - MARGEM + 6, { width: largura, lineBreak: false, ellipsis: true });
  }
  doc.end();
  return pronto;
}
