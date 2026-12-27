import { WhatsappService } from './whatsapp.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O texto de status que o robô do WhatsApp repassa ao cliente, no pedido CANCELADO (06/11/2026): pago online (Pix aprovado),
// avisa que o valor volta sozinho — a nuvem pede o estorno total ao gateway (mig 372); o Pix que venceu sem pagar e o
// pedido sem pagamento online seguem com o texto de antes.
describe('texto de status do pedido cancelado (robô do WhatsApp)', () => {
  const texto = (p: { status: string; statusPagamento: string | null; tipo: string | null; motivoCancelamento?: string | null }) =>
    (Object.create(WhatsappService.prototype) as any).textoStatusPedido(p) as string;

  it('pago online: avisa o estorno automático', () => {
    expect(texto({ status: 'cancelado', statusPagamento: 'aprovado', tipo: 'entrega' })).toBe(
      'Seu pedido foi cancelado. O valor pago no Pix será devolvido automaticamente para a mesma conta, pela instituição financeira — costuma cair em poucos minutos.',
    );
  });

  it('o Pix que venceu sem pagar e o pagamento na entrega: o texto de antes', () => {
    expect(texto({ status: 'cancelado', statusPagamento: 'aguardando', tipo: 'entrega' })).toBe('Seu pedido foi cancelado por falta de pagamento no prazo.');
    expect(texto({ status: 'cancelado', statusPagamento: 'na_entrega', tipo: 'retirada' })).toBe('Seu pedido foi cancelado.');
  });

  // ERR-2054 (a noite de 26/12/2026): o motivo estava gravado e o atendente dizia que não tinha essa informação.
  it('diz por que foi cancelado, por uma frase da lista — nunca o texto da equipe nem o nome de quem autorizou', () => {
    const c = { status: 'cancelado', tipo: 'entrega' };
    expect(texto({ ...c, statusPagamento: 'na_entrega', motivoCancelamento: 'FORA DA AREA DE ENTREGA (autorizado por Fulana Teste)' })).toBe(
      'Seu pedido foi cancelado porque o endereço fica fora da nossa área de entrega.',
    );
    expect(texto({ ...c, statusPagamento: 'aprovado', motivoCancelamento: 'falta de energia' })).toMatch(/^Seu pedido foi cancelado por causa de uma falta de energia na loja\. O valor pago no Pix será devolvido/);
    expect(texto({ ...c, statusPagamento: 'na_entrega', motivoCancelamento: 'CLIENTE EM DEBITO (autorizado por Fulana Teste)' })).toBe(
      'Seu pedido foi cancelado. O motivo quem explica é a equipe da loja.',
    );
    // O prazo do Pix é o motivo; o que a loja cancelou ainda esperando o Pix leva o dela.
    expect(texto({ ...c, statusPagamento: 'aguardando', motivoCancelamento: 'Pagamento PIX não recebido no prazo (10 min)' })).toBe('Seu pedido foi cancelado por falta de pagamento no prazo.');
    expect(texto({ ...c, statusPagamento: 'aguardando', motivoCancelamento: 'pediu duas vezes' })).toBe('Seu pedido foi cancelado porque estava repetido (havia outro pedido igual).');
  });

  it('o texto do robô é o mesmo da página do pedido', () => {
    const { readFileSync } = require('node:fs');
    const { join } = require('node:path');
    const tela = readFileSync(join(__dirname, '../../../../frontend/src/components/loja/cardapio/texto-do-estorno.ts'), 'utf8');
    const doRobo = texto({ status: 'cancelado', statusPagamento: 'aprovado', tipo: 'entrega' }).replace('Seu pedido foi cancelado. ', '');
    expect(tela).toContain(doRobo);
  });
});
