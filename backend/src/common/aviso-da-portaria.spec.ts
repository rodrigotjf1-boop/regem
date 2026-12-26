import {
  BOTOES_DA_PORTARIA,
  RESPOSTA_AO_CLIENTE,
  botoesDaPortaria,
  ehEnderecoDePredio,
  lerMinutosDaPortaria,
  pedidoJaPago,
  respostaDaPortaria,
  textoAoEntregador,
} from './aviso-da-portaria';
import { DeliveryService } from '../modules/delivery/delivery.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O AVISO DA PORTARIA (Q5, mig 527; pedido do dono, 29/11/2026): o endereço de prédio pelo complemento, os botões e o texto.

describe('o endereço é de prédio?', () => {
  it('pelo complemento e pela referência, com as abreviações de sempre', () => {
    for (const t of [
      'apto 302',
      'Apartamento 12, bloco B',
      'ap 302',
      'AP302',
      'apt 5',
      'bl 2 ap 101',
      'bl b',
      'Bloco C',
      'torre 3, 12º andar',
      'Cond. Jardim das Flores',
      'condomínio Solar',
      'Edifício Atlântico',
      'prédio azul, interfone 21',
      'Residencial Primavera casa 4',
      'deixar na portaria',
      'cobertura',
    ])
      expect([t, ehEnderecoDePredio(t)]).toEqual([t, true]);
  });

  it('casa, fundos, loja e a rua NÃO são prédio (o nome da rua nunca entra)', () => {
    for (const t of ['casa 2, portão azul', 'fundos', 'sem referência', 'em frente à padaria', 'loja 3', 'Rua Torres Homem, 40', 'Rua do Apolo', 'ao lado do blocão', ''])
      expect([t, ehEnderecoDePredio(t)]).toEqual([t, false]);
    expect(ehEnderecoDePredio(null, undefined)).toBe(false);
  });
});

describe('os botões e os minutos', () => {
  it('o título de cada botão cabe no WhatsApp (até 20 letras)', () => {
    for (const b of BOTOES_DA_PORTARIA) expect(b.titulo.length).toBeLessThanOrEqual(20);
  });

  it('a resposta pelo id do botão (mensagem normal) e pelo texto (botão do modelo da Meta)', () => {
    expect(respostaDaPortaria('', 'portaria_aguardo')).toBe('aguardo');
    expect(respostaDaPortaria('qualquer', 'portaria_deixar')).toBe('deixar');
    expect(respostaDaPortaria('Aguardo na portaria')).toBe('aguardo');
    expect(respostaDaPortaria('deixe na portaria')).toBe('deixar');
    expect(respostaDaPortaria('pode subir, apto 302')).toBeNull();
    expect(respostaDaPortaria('', 'outro_botao')).toBeNull();
    expect(respostaDaPortaria('', 'portaria_nao_desco')).toBeNull(); // o botão antigo não existe mais
  });

  // O dono, 30/11/2026: "hoje entregador não é obrigado a subir em prédios… a não ser que seja para entregador deixar na
  // portaria caso já esteja pago".
  it('"Deixe na portaria" só no pedido JÁ PAGO; o de pagar na entrega leva só "Aguardo na portaria"', () => {
    expect(botoesDaPortaria(true)).toEqual([
      { id: 'portaria_aguardo', titulo: 'Aguardo na portaria' },
      { id: 'portaria_deixar', titulo: 'Deixe na portaria' },
    ]);
    expect(botoesDaPortaria(false)).toEqual([{ id: 'portaria_aguardo', titulo: 'Aguardo na portaria' }]);
  });

  it('pago = o Pix confirmado (`pago`) ou nada a receber na porta (a parte pré-paga cobre o total); o resto não', () => {
    expect(pedidoJaPago({ pago: true, total: 50 })).toBe(true);
    expect(pedidoJaPago({ pago: false, total: 50, pagamentos: [{ rotulo: 'pix', valor: 50, prepago: true }] })).toBe(true);
    expect(pedidoJaPago({ pago: false, total: '50.00', pagamentos: [{ rotulo: 'pix', valor: 30, prepago: true }, { rotulo: 'dinheiro', valor: 20 }] })).toBe(false);
    expect(pedidoJaPago({ pago: false, total: 50, pagamentos: null })).toBe(false); // paga na entrega
    expect(pedidoJaPago({ pago: false, total: 0 })).toBe(false); // total zerado: o lado seguro
    // O prêmio da fidelidade cobriu tudo (25/12/2026): nada a receber na porta, então "Deixe na portaria" aparece.
    expect(pedidoJaPago({ pago: false, total: '0.00', desconto: '42.90' })).toBe(true);
    expect(pedidoJaPago({ pago: false, total: '0.00', desconto: '0.00', descontos: [{ origem: 'fidelidade', quemBanca: 'loja', valor: 42.9 }] })).toBe(true);
    expect(pedidoJaPago({ pago: false, total: '8.00', desconto: '42.90' })).toBe(false); // o item à parte se paga na porta
    expect(pedidoJaPago({} as any)).toBe(false);
  });

  it('o que o entregador lê: aguarda; deixar com o código para concluir; deixar a pagar = receba antes', () => {
    expect(textoAoEntregador('aguardo')).toBe('O cliente vai aguardar na portaria.');
    expect(textoAoEntregador('deixar', '4821')).toBe('O cliente pediu para DEIXAR NA PORTARIA (o pedido já está pago). Código de entrega para concluir: 4821.');
    expect(textoAoEntregador('deixar', null)).toBe('O cliente pediu para DEIXAR NA PORTARIA (o pedido já está pago).');
    expect(textoAoEntregador('deixar_a_pagar', '4821')).toContain('NÃO está pago');
    expect(textoAoEntregador('deixar_a_pagar', '4821')).not.toContain('4821'); // a pagar: o código não vai
    expect(RESPOSTA_AO_CLIENTE.deixar_a_pagar).toContain('pago na entrega');
  });

  it('os minutos: desligado, 2, 3 ou 5; ausente = null (mantém); o resto é inválido', () => {
    expect([0, 2, 3, 5].map(lerMinutosDaPortaria)).toEqual([0, 2, 3, 5]);
    expect(['3'].map(lerMinutosDaPortaria)).toEqual([3]);
    expect([undefined, null, ''].map(lerMinutosDaPortaria)).toEqual([null, null, null]);
    for (const v of [1, 4, 10, -1, 'x']) expect(Number.isNaN(lerMinutosDaPortaria(v))).toBe(true);
  });
});

describe('o texto do aviso', () => {
  const texto = (ped: any) => (DeliveryService as any).textoNotificacao('chegando_portaria', ped);

  it('diz que está chegando, em quantos minutos, e pergunta se pode aguardar na portaria', () => {
    const t = texto({ displayId: '4821', chegandoMinutos: 3 });
    expect(t.titulo).toBe('Pedido chegando');
    expect(t.texto).toContain('está chegando');
    expect(t.texto).toContain('chega em cerca de 3 minutos');
    expect(t.texto).toContain('Você pode aguardar na portaria?');
    expect(texto({ chegandoMinutos: 1 }).texto).toContain('cerca de 1 minuto.');
    expect(texto({}).texto).toContain('chega em poucos minutos');
  });

  it('pago: "se preferir, ele deixa o pedido lá"; a pagar: "o pagamento é na entrega"', () => {
    expect(texto({ chegandoMinutos: 2, pago: true, total: 50 }).texto).toContain('Se preferir, ele deixa o pedido lá.');
    const aPagar = texto({ chegandoMinutos: 2, pago: false, total: 50 }).texto;
    expect(aPagar).toContain('O pagamento é na entrega.');
    expect(aPagar).not.toContain('deixa o pedido');
  });

  it('o nome e o telefone do entregador só quando ELE autorizou (o que vem no pedido)', () => {
    expect(texto({ chegandoMinutos: 2 }).texto).toContain('O entregador chega');
    expect(texto({ chegandoMinutos: 2, chegandoEntregadorNome: 'Carlos', chegandoEntregadorTelefone: '(21) 98765-4321' }).texto).toContain(
      'O entregador Carlos (21987654321) chega',
    );
  });
});
