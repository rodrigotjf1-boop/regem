// pdfkit é CommonJS: o import por require (sem esModuleInterop, o default vira undefined).
import PDFDocument = require('pdfkit');
import { cnpjComMascara } from '../../common/cnpj';
import { dataHoraNoFuso } from '../../common/data';
import { diaBr } from '../contas-a-pagar/contas.regras';
import { documentoLido } from '../contas-a-pagar/quem-recebe';
import { DIAS_PARA_CONTESTAR, prazoDoGolpe, reaisDe } from './mister-avisos-contas';
import type { ComprovanteGuardado } from './mister-contas';

// AS PROVAS DO PIX NUM PDF (CB-13; protótipo, "No celular", "Paguei, e ele não recebeu"): a cobrança, o comprovante e o que ficou anotado no
// Regem, para a pessoa mostrar ao banco. Tudo do código e dos registros da loja: a IA não escreve nada aqui. O Regem não pede nem contesta
// a devolução. Os números de conta e de Pix saem com a máscara de sempre.

export interface ProvasDoPix {
  empresa: string;
  /** Quando o PDF foi montado (ISO). */
  em: string;
  conta: { quem: string; valorCentavos: number | null; vencimento: string | null; situacao: string; deOndeVeio: string };
  /** Quem devia receber, pelo cadastro. */
  devia: { nome: string | null; cnpj: string | null };
  /** O que a cobrança dizia, linha a linha: o que chegou e o que o Regem tinha. */
  cobranca: { oQue: string; chegou: string; noRegem: string; resultado: string }[];
  comprovante: ComprovanteGuardado | null;
  oQueAconteceu: { quando: string; texto: string; quem: string }[];
  fotos: { titulo: string; imagem: Buffer }[];
}

const OURO = '#E2A340';
const TINTA = '#0F2230';
const CINZA = '#5B6B78';
/** O maior tanto de linhas da história que entra: o começo dela é o que o banco quer ver. */
const LINHAS_DA_HISTORIA = 40;

const semAcento = (v: string): string => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
/** "provas-do-pix-2026-12-21-boa-vista-carnes.pdf" */
export const nomeDasProvas = (o: { quem: string; pixEm: string | null }): string => `${['provas-do-pix', o.pixEm, semAcento(o.quem) || null].filter(Boolean).join('-')}.pdf`;

/** Quem recebeu, como o banco escreveu: o CNPJ inteiro, o CPF só com o meio. */
export function recebedorNoPdf(k: Pick<ComprovanteGuardado, 'recebedorNome' | 'recebedorDocumento'>): string {
  const doc = documentoLido(k.recebedorDocumento);
  const documento = doc.cnpj ? `CNPJ ${cnpjComMascara(doc.cnpj)}` : doc.cpf ? `CPF ${doc.cpf}` : null;
  return [k.recebedorNome, documento].filter(Boolean).join(' · ') || 'o comprovante não diz';
}

export function gerarProvasDoPix(p: ProvasDoPix): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `Provas do Pix · ${p.conta.quem}`, Author: 'Regem · Mister' } });
  const pedacos: Buffer[] = [];
  doc.on('data', (c) => pedacos.push(c as Buffer));
  const pronto = new Promise<Buffer>((ok, falhou) => {
    doc.on('end', () => ok(Buffer.concat(pedacos)));
    doc.on('error', falhou);
  });

  const L = doc.page.margins.left;
  const W = doc.page.width - L - doc.page.margins.right;
  const titulo = (t: string) => {
    if (doc.y > doc.page.height - 140) doc.addPage();
    doc.moveDown(0.9).fillColor(TINTA).font('Helvetica-Bold').fontSize(13).text(t, L, doc.y, { width: W });
    doc.moveDown(0.3);
  };
  const campo = (rotulo: string, valor: string) => {
    if (doc.y > doc.page.height - 90) doc.addPage();
    const y = doc.y;
    doc.fillColor(CINZA).font('Helvetica').fontSize(9.5).text(rotulo, L, y + 1, { width: 140 });
    const fimDoRotulo = doc.y;
    doc.fillColor(TINTA).font('Helvetica-Bold').fontSize(10.5).text(valor, L + 148, y, { width: W - 148 });
    doc.y = Math.max(doc.y, fimDoRotulo) + 5;
  };

  doc.fillColor(OURO).font('Helvetica-Bold').fontSize(11).text('REGEM', L, 48, { characterSpacing: 2 });
  doc.fillColor(TINTA).font('Helvetica').fontSize(11).text(`${p.empresa} · contas a pagar`, L + 62, 48, { width: W - 62 });
  doc.moveDown(0.4).fillColor(CINZA).fontSize(9).text(`Montado em ${dataHoraNoFuso(new Date(p.em))} com os registros do Regem. Quem pede a devolução é a empresa, no banco dela.`, L, doc.y, { width: W });
  doc.moveDown(0.5);
  doc.moveTo(L, doc.y).lineTo(L + W, doc.y).lineWidth(1.5).strokeColor(OURO).stroke();
  doc.moveDown(0.7).fillColor(TINTA).font('Helvetica-Bold').fontSize(17).text(`Provas do Pix${p.comprovante?.data ? ` de ${diaBr(p.comprovante.data)}` : ''} · ${p.conta.quem}`, L, doc.y, { width: W });

  titulo('O pagamento');
  if (p.comprovante) {
    campo('Valor', p.comprovante.valorCentavos == null ? 'não lido' : reaisDe(p.comprovante.valorCentavos));
    campo('Data', p.comprovante.data ? diaBr(p.comprovante.data) : 'não lida');
    campo('Quem recebeu', recebedorNoPdf(p.comprovante));
    if (p.comprovante.data) campo('Prazo para pedir', `até ${diaBr(prazoDoGolpe(p.comprovante.data))} (${DIAS_PARA_CONTESTAR} dias depois do Pix)`);
  } else {
    campo('Comprovante', 'não foi mandado ao Regem');
  }

  titulo('Quem devia receber');
  campo('Nome', p.devia.nome ?? p.conta.quem);
  campo('CNPJ no cadastro', p.devia.cnpj ? cnpjComMascara(p.devia.cnpj) : 'não está no cadastro');

  titulo('A cobrança');
  campo('De', p.conta.quem);
  campo('Valor', p.conta.valorCentavos == null ? 'não lido' : reaisDe(p.conta.valorCentavos));
  campo('Vencimento', p.conta.vencimento ? diaBr(p.conta.vencimento) : 'não diz');
  campo('Como chegou', p.conta.deOndeVeio);
  campo('Situação no Regem', p.conta.situacao);
  for (const l of p.cobranca) campo(l.oQue, `${l.chegou} · no Regem: ${l.noRegem} · ${l.resultado}`);

  titulo('O que ficou anotado');
  const historia = p.oQueAconteceu.slice(0, LINHAS_DA_HISTORIA);
  for (const h of historia) campo(h.quando, `${h.texto}${h.quem ? ` ${h.quem}` : ''}`);
  if (p.oQueAconteceu.length > historia.length) campo('', `e mais ${p.oQueAconteceu.length - historia.length} anotações, em Financeiro › Contas a pagar`);

  for (const f of p.fotos) {
    doc.addPage();
    doc.fillColor(TINTA).font('Helvetica-Bold').fontSize(13).text(f.titulo, L, 48, { width: W });
    doc.image(f.imagem, L, 74, { fit: [W, doc.page.height - 74 - 60], align: 'center' });
  }
  doc.end();
  return pronto;
}
