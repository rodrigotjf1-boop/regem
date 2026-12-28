import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { textoDoPedido } from './envio.textos';
import { CORPO_DO_MODELO, corpoDeExemplo, EXEMPLO_DO_MODELO, MENSAGEM_DE_EXEMPLO, PDF_DE_EXEMPLO, pdfDaMensagem, variavel } from './modelo-do-pedido';
import { modeloNaTela } from './modelo.service';

// O MODELO DA META e o PDF do pedido: o que a Meta analisa, o que o fornecedor recebe e o que o presidente lê em Configurações › Compras.

/** O que está escrito no PDF (as letras saem em hexadecimal, num trecho comprimido por página). Um "\r" antes do fim é o último byte da página (ERR-2071). */
const textoDoPdf = (pdf: Buffer): string =>
  [...pdf.toString('latin1').matchAll(/stream\n([\s\S]*?)\nendstream/g)]
    .map((m) => {
      try {
        return inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1');
      } catch {
        return '';
      }
    })
    .flatMap((s) => [...s.matchAll(/\[([^\]]*)\] TJ/g)].map((t) => [...t[1].matchAll(/<([0-9a-f]+)>/g)].map((h) => Buffer.from(h[1], 'hex').toString('latin1')).join('')))
    .join('\n');

describe('o modelo do pedido no WhatsApp oficial', () => {
  it('o corpo tem as três variáveis do exemplo, e a tela mostra a frase pronta', () => {
    expect([...CORPO_DO_MODELO.matchAll(/\{\{(\d)\}\}/g)].map((m) => m[1])).toEqual(['1', '2', '3']);
    expect(EXEMPLO_DO_MODELO).toHaveLength(3);
    // A Meta recusa a variável no começo ou no fim, e o texto acima de 1.024 letras.
    expect(CORPO_DO_MODELO).toMatch(/^[^{].*[^}]$/);
    expect(corpoDeExemplo()).toBe('Olá, Caio. Aqui é Burger da Praça, loja Centro. Segue o pedido de compra nº 4, no documento acima. Pode responder por aqui?');
  });

  it('a variável vai numa linha só, sem espaço repetido e nunca vazia', () => {
    expect(['Boa\nMesa   Ltda', '', '  ', 'x'.repeat(300)].map(variavel)).toEqual(['Boa Mesa Ltda', '-', '-', 'x'.repeat(200)]);
  });

  it('a situação do modelo, e quando dá para mandar', () => {
    const l = (status: string, metaId: string | null = null, minutos = 0, motivo: string | null = null) => ({ status, metaId, motivo, minutos });
    const deu = (tipo: Parameters<typeof modeloNaTela>[0], linha: Parameters<typeof modeloNaTela>[1]) => {
      const m = modeloNaTela(tipo, linha);
      return [m.situacao, m.podeMandar, m.motivo];
    };
    expect(deu('sem_whatsapp', null)).toEqual(['sem_whatsapp', false, null]);
    expect(deu('qr', l('aprovado', '1'))).toEqual(['dispensa', false, null]);
    expect(deu('cloud', null)).toEqual(['falta', true, null]);
    expect(deu('cloud', l('rascunho'))).toEqual(['falta', true, null]);
    // Está indo agora; e o que parou no meio do caminho pode ir de novo.
    expect(deu('cloud', l('pendente', null, 1))).toEqual(['em_analise', false, null]);
    expect(deu('cloud', l('pendente', null, 5))).toEqual(['falta', true, null]);
    expect(deu('cloud', l('pendente', '1', 900))).toEqual(['em_analise', false, null]);
    expect(deu('cloud', l('aprovado', '1'))).toEqual(['aprovado', false, null]);
    // A recusa na porta da Meta, que nem deu um número ao modelo, se manda de novo; a da análise, não.
    expect(deu('cloud', l('rejeitado', null, 0, 'INVALID_FORMAT'))).toEqual(['recusado', true, 'INVALID_FORMAT']);
    expect(deu('cloud', l('rejeitado', '1', 0, 'INVALID_FORMAT'))).toEqual(['recusado', false, 'INVALID_FORMAT']);
    expect(deu('cloud', l('pausado', '1'))).toEqual(['recusado', false, 'A Meta pausou o modelo.']);
  });

  it('o PDF traz o pedido inteiro, sem o título em dobro e sem o que a letra não escreve', async () => {
    const assunto = 'Pedido de compra nº 7: Burger da Praça';
    const pdf = await pdfDaMensagem({ assunto, texto: `${assunto}\nEntrega: quarta, 13/01\n\n• Muçarela: 10 caixas de 4 kg 🧀\n\nObrigada — Renata` });
    const texto = textoDoPdf(pdf);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(texto.split('\n')).toEqual(expect.arrayContaining(['REGEM', assunto, 'Entrega: quarta, 13/01', 'Enviado pelo Regem, o sistema da loja.']));
    expect(texto.match(/Pedido de compra nº 7/g)).toHaveLength(1);
    expect(texto).toMatch(/Muçarela: 10 caixas de 4 kg$/m);
    // Um pedido grande ocupa mais de uma página, e o último produto está lá.
    const muitos = Array.from({ length: 120 }, (_, i) => `• Produto ${i + 1}: 1 caixa`).join('\n');
    expect(textoDoPdf(await pdfDaMensagem({ assunto, texto: `${assunto}\n${muitos}` }))).toContain('Produto 120: 1 caixa');
  });

  it('o PDF de exemplo que a Meta baixa está na tela publicada, com a mensagem de verdade', () => {
    const texto = textoDoPdf(readFileSync(join(__dirname, '../../../../../frontend/public', PDF_DE_EXEMPLO)));
    expect(texto).toContain(MENSAGEM_DE_EXEMPLO.assunto);
    expect(texto).toMatch(/Refrigerante em lata: 25 fardos de 12 latas/);
    // O exemplo tem o formato do texto que sai, linha por linha.
    const linhas = [{ nome: 'Refrigerante em lata', marca: null, quanto: '25 fardos de 12 latas' }, { nome: 'Muçarela em peça', marca: null, quanto: '8 peças de 4 kg' }];
    expect(textoDoPedido({ numero: 4, de: 'Burger da Praça, loja Centro', fornecedor: 'Boa Mesa Distribuidora', contato: 'Caio', entregaEm: '2027-01-13', entregaAs: '09:00', linhas })).toBe(MENSAGEM_DE_EXEMPLO.texto);
  });
});
