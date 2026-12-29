import {
  MINUTOS_QUE_O_CLIENTE_CANCELA,
  QUER_CANCELAR,
  caminhoDoCancelamento,
  ehCanceladoPeloCliente,
  ehTravaDeCancelar,
  motivoDoCancelamentoNaTrilha,
  motivoDoCancelamentoPeloCliente,
  naCozinhaDesde,
  rotuloDoAvisoPeloTexto,
  textoDoNaoVaiReceber,
  textoDoPedidoCanceladoAoEntregador,
  textoDoSeguirComOPedido,
} from './cancelamento-pelo-cliente';
import { rotuloDoAviso } from './aviso-ao-entregador';

// O CLIENTE CANCELA PELO ATENDENTE (C12, protótipo aprovado pelo dono em 30/11/2026 com as correções).
describe('o cancelamento pelo cliente', () => {
  it('o caminho pela situação do pedido e pelo ajuste (o fluxo do dono)', () => {
    // em análise ou em produção: o ajuste decide
    expect(caminhoDoCancelamento('novo', 'entrega', true)).toBe('cancela');
    expect(caminhoDoCancelamento('confirmado', 'retirada', true)).toBe('cancela');
    expect(caminhoDoCancelamento('confirmado', 'entrega', false)).toBe('pausa');
    // pronto: a comida está feita — pausa mesmo com o ajuste ligado (CP-3)
    expect(caminhoDoCancelamento('pronto', 'entrega', true)).toBe('pausa');
    // em rota: a equipe (e o entregador)
    expect(caminhoDoCancelamento('despachado', 'entrega', true)).toBe('rota');
    expect(caminhoDoCancelamento('despachado', 'retirada', true)).toBe('pausa');
    // encerrado: nada a cancelar
    for (const s of ['entregue', 'concluido', 'cancelado']) expect(caminhoDoCancelamento(s, 'entrega', true)).toBe('encerrado');
    // situação desconhecida: a equipe decide
    expect(caminhoDoCancelamento('qualquer', 'entrega', true)).toBe('pausa');
  });

  // Regra do dono (29/12/2026): "até uns 20 min depois e ainda estar em produção. depois disso só o atendimento consegue cancelar".
  it('em produção, o cliente cancela até os 20 minutos; depois, só a equipe', () => {
    const agora = new Date('2026-12-29T20:00:00-03:00');
    const ha = (min: number, seg = 0) => new Date(agora.getTime() - min * 60_000 - seg * 1000);
    const em = (status: string, desde: Date | null, liga = true) => caminhoDoCancelamento(status, 'entrega', liga, desde, agora);
    expect(MINUTOS_QUE_O_CLIENTE_CANCELA).toBe(20);
    expect(em('confirmado', ha(0))).toBe('cancela');
    expect(em('confirmado', ha(20))).toBe('cancela'); // aos 20 em ponto
    expect(em('confirmado', ha(20, 1))).toBe('pausa');
    expect(em('confirmado', ha(90))).toBe('pausa');
    // O ajuste desligado e o pronto não mudam: a equipe, também nos primeiros minutos.
    expect(em('confirmado', ha(1), false)).toBe('pausa');
    expect(em('pronto', ha(1))).toBe('pausa');
    // Em rota e encerrado: o caminho de cada um, em qualquer tempo.
    expect(em('despachado', ha(90))).toBe('rota');
    expect(em('entregue', ha(90))).toBe('encerrado');
  });

  it('os 20 minutos contam da entrada em produção; sem ela, da hora do pedido; esperando o Pix, não contam', () => {
    const criadoEm = new Date('2026-12-29T19:00:00-03:00');
    const confirmadoEm = new Date('2026-12-29T19:09:00-03:00');
    expect(naCozinhaDesde({ criadoEm, confirmadoEm })).toEqual(confirmadoEm);
    expect(naCozinhaDesde({ criadoEm, confirmadoEm: confirmadoEm.toISOString() })).toEqual(confirmadoEm);
    // A loja aceitou sem sinal: aqui o pedido ainda está "em análise", mas a cozinha já pode estar fazendo.
    expect(naCozinhaDesde({ criadoEm, confirmadoEm: null })).toEqual(criadoEm);
    // O Pix que não caiu: a cozinha nem recebeu.
    expect(naCozinhaDesde({ criadoEm, confirmadoEm: null }, true)).toBeNull();
    expect(naCozinhaDesde({ criadoEm: 'não é data' })).toBeNull();
    expect(caminhoDoCancelamento('novo', 'entrega', true, null)).toBe('cancela');
  });

  it('o motivo gravado e a marca "pelo cliente" (o KDS recebe só a marca)', () => {
    expect(motivoDoCancelamentoPeloCliente('  tive   um imprevisto ')).toBe('Cancelado pelo cliente (WhatsApp): tive um imprevisto');
    expect(motivoDoCancelamentoPeloCliente('')).toBe('Cancelado pelo cliente (WhatsApp)');
    expect(motivoDoCancelamentoPeloCliente('x'.repeat(300)).length).toBeLessThanOrEqual('Cancelado pelo cliente (WhatsApp): '.length + 140);
    expect(ehCanceladoPeloCliente('Cancelado pelo cliente (WhatsApp): tive um imprevisto')).toBe(true);
    expect(ehCanceladoPeloCliente('pedido cancelado')).toBe(false);
    expect(ehCanceladoPeloCliente(undefined)).toBe(false);
  });

  it('na trilha, do cancelamento pelo WhatsApp vai só o fato; o motivo de quem cancelou por outro caminho fica como está', () => {
    expect(motivoDoCancelamentoNaTrilha('Cancelado pelo cliente (WhatsApp): mudei para a rua de cima')).toBe('Cancelado pelo cliente (WhatsApp)');
    for (const motivo of ['Cancelado pelo cliente (WhatsApp)', 'Cancelado pelo cliente (encomenda)', 'Acabou o pão', '', null, undefined]) {
      expect(motivoDoCancelamentoNaTrilha(motivo)).toBe(motivo);
    }
  });

  it('a pausa se reconhece pelo "quer" da trava', () => {
    expect(QUER_CANCELAR).toBe('Cancelar o pedido');
    expect(ehTravaDeCancelar(' Cancelar o pedido ')).toBe(true);
    expect(ehTravaDeCancelar('➕ 1 Batata frita média')).toBe(false);
  });

  it('os avisos ao entregador (correção do dono) e o rótulo que o app mostra', () => {
    const espera = textoDoNaoVaiReceber('#123');
    expect(espera).toBe('O cliente disse pelo WhatsApp que não vai receber o pedido #123 e pediu o cancelamento. Segure o pedido e aguarde a loja decidir antes de seguir.');
    expect(textoDoPedidoCanceladoAoEntregador('123', true)).toBe('Pedido cancelado #123: desconsidere este pedido e siga para a próxima entrega.');
    expect(textoDoPedidoCanceladoAoEntregador('123', false)).toBe('Pedido cancelado #123: desconsidere este pedido e volte à loja.');
    expect(rotuloDoAvisoPeloTexto(espera)).toBe('Cliente não vai receber');
    expect(rotuloDoAvisoPeloTexto(textoDoPedidoCanceladoAoEntregador('9', false))).toBe('Pedido cancelado');
    expect(rotuloDoAvisoPeloTexto('Leva a maquininha')).toBeNull();
    // o rótulo de sempre continua: o `outro` do robô é a portaria; o da equipe, o recado
    expect(rotuloDoAviso('atendimento', 'outro', espera)).toBe('Cliente não vai receber');
    expect(rotuloDoAviso('robo', 'outro', 'O cliente vai aguardar na portaria')).toBe('Resposta ao aviso da portaria');
    expect(rotuloDoAviso('atendimento', 'outro', 'Leva a maquininha')).toBe('Recado do atendimento');
    expect(rotuloDoAviso('robo', 'demora')).toBe('O cliente está reclamando da demora');
  });

  it('"Seguir com o pedido": a mensagem da equipe; sem ela, a frase padrão', () => {
    expect(textoDoSeguirComOPedido('#57', '  O pedido já estava saindo. ')).toBe('Sobre o cancelamento do seu pedido nº 57: O pedido já estava saindo.');
    expect(textoDoSeguirComOPedido(null, '')).toBe('A loja não conseguiu cancelar o seu pedido: ele segue para você. Se precisar, fale com a gente por aqui.');
  });
});
