import {
  CODIGO_PEDIDO_EM_ALTERACAO,
  VALIDADE_DA_TRAVA_MIN,
  ateDaTrava,
  horaDaTrava,
  linhaDaTravaDoPagamento,
  linhaDaTravaNaConferencia,
  motivoDoLiberar,
  recusaDaTrava,
  textoDaTravaVencida,
  textoDoPedidoLiberado,
  travaVale,
} from './pedido-trava';
import { VALIDADE_DO_PIX_DO_ADICIONAL_MIN } from '../cardapio/adicional-pix';
import { ehTravaDePagamento, querPagarNoPix } from '../../common/pagamento-pelo-cliente';

// A TRAVA DO PEDIDO ENQUANTO O CLIENTE ALTERA (mig 517) — as regras puras. Protótipo aprovado em 28/11/2026:
// `mockups/regem-pedido-em-alteracao.html` (TR-1 a TR-8).
describe('trava do pedido em alteração — regras', () => {
  const agora = Date.parse('2026-11-28T22:50:00Z'); // 19:50 em São Paulo

  it('TR-3: vale 10 minutos sem resposta — o MESMO prazo do Pix do item novo (a trava acompanha o Pix)', () => {
    expect(VALIDADE_DA_TRAVA_MIN).toBe(10);
    expect(VALIDADE_DA_TRAVA_MIN).toBe(VALIDADE_DO_PIX_DO_ADICIONAL_MIN);
    expect(ateDaTrava(agora).getTime()).toBe(agora + 10 * 60_000);
  });

  it('só a ativa e dentro do prazo segura o pedido (o fim por tempo não depende de ninguém gravar)', () => {
    const ate = new Date(agora + 60_000).toISOString();
    expect(travaVale({ situacao: 'ativa', ate }, agora)).toBe(true);
    expect(travaVale({ situacao: 'ativa', ate }, agora + 61_000)).toBe(false);
    for (const s of ['confirmada', 'desistiu', 'vencida', 'liberada', 'descartada'] as const)
      expect(travaVale({ situacao: s, ate }, agora)).toBe(false);
    expect(travaVale(null, agora)).toBe(false);
  });

  it('a hora sai no fuso da operação, não no do servidor (a nuvem roda em UTC)', () => {
    expect(horaDaTrava(new Date(agora + 10 * 60_000))).toBe('20:00');
  });

  it('TR-2: a recusa diz o motivo e leva o código, a hora e o que o cliente quer (a tela monta o diálogo)', () => {
    const r = recusaDaTrava({ id: 't1', ate: new Date(agora + 10 * 60_000).toISOString(), quer: '➕ 1 Batata frita média' });
    expect(r).toEqual({
      statusCode: 409,
      code: CODIGO_PEDIDO_EM_ALTERACAO,
      message: 'O cliente está alterando este pedido pelo WhatsApp (até 20:00). Espere a resposta dele ou libere o pedido.',
      trava: { id: 't1', ate: '2026-11-28T23:00:00.000Z', quer: '➕ 1 Batata frita média' },
    });
  });

  it('C12: a pausa do cancelamento pedido pelo cliente — a recusa diz que ele pediu para cancelar, sem a hora (prazo técnico)', () => {
    const r = recusaDaTrava({ id: 't2', ate: new Date(agora + 12 * 3600_000).toISOString(), quer: 'Cancelar o pedido' });
    expect(r.code).toBe(CODIGO_PEDIDO_EM_ALTERACAO);
    expect(r.message).toBe('O cliente pediu para cancelar este pedido pelo WhatsApp. Cancele o pedido ou siga com ele (na gaveta do pedido).');
    expect(r.trava.quer).toBe('Cancelar o pedido');
  });

  // TR-9 (pedido do dono, 31/12/2026): "uma trava avisando que o cliente está efetuando pagamento no pix, impedindo despachar".
  it('TR-9: o cliente pagando no Pix — a marca se reconhece pelo começo, e a recusa diz a hora e o que acontece ao liberar', () => {
    const quer = querPagarNoPix(30.5);
    expect(quer).toBe('Pagar no Pix agora (R$ 30,50): espere o pagamento cair antes de despachar');
    expect(ehTravaDePagamento(quer)).toBe(true);
    for (const outro of ['Cancelar o pedido', '➕ 1 Batata frita média', 'Pagar no cartão', '', null, undefined]) expect(ehTravaDePagamento(outro)).toBe(false);
    const r = recusaDaTrava({ id: 't3', ate: new Date(agora + 10 * 60_000).toISOString(), quer });
    expect(r.code).toBe(CODIGO_PEDIDO_EM_ALTERACAO);
    expect(r.message).toBe(
      'O cliente está pagando este pedido no Pix agora (até 20:00). Espere o pagamento cair ou libere o pedido: o Pix é cancelado e ele paga como estava.',
    );
  });

  it('TR-9: as linhas ao cliente falam da LOJA segurar (a cozinha segue) — decidindo, pagando, sem resposta e liberado', () => {
    const ate = new Date(agora + 10 * 60_000);
    expect(linhaDaTravaDoPagamento(ate)).toBe('⏸ Pedi para a loja segurar o seu pedido enquanto você decide (até 20:00).');
    expect(linhaDaTravaDoPagamento(ate, true)).toBe('⏸ Pedi para a loja segurar o seu pedido enquanto você paga (até 20:00).');
    expect(textoDaTravaVencida('123', true)).toBe(
      'Como não tive a sua resposta, o pedido nº 123 *segue como estava* ✅, sem o Pix.\n\nSe ainda quiser pagar no Pix, é só me dizer antes de ele sair.',
    );
    const semPix = textoDoPedidoLiberado('123', false, true);
    expect(semPix).toBe('A loja precisou seguir com o pedido nº 123 *como estava*: o pagamento fica como você tinha escolhido no pedido.');
    // Quem pagou no mesmo segundo não pode ler "nada foi cobrado".
    const comPix = textoDoPedidoLiberado('123', true, true);
    expect(comPix).toContain('O Pix foi cancelado, não precisa pagar. Se você já pagou, o valor volta sozinho para a sua conta.');
    expect(comPix).not.toContain('nada foi cobrado');
  });

  it('TR-8: a conferência diz que o Regem PEDIU para a cozinha segurar — nunca que a cozinha parou', () => {
    const linha = linhaDaTravaNaConferencia(new Date(agora + 10 * 60_000));
    expect(linha).toBe('⏸ Pedi para a cozinha segurar o seu pedido enquanto você confere (até 20:00).');
    expect(linha).not.toMatch(/parou|não sai/i);
  });

  it('TR-5 e TR-4: os avisos ao cliente — segue como estava; a loja liberou (com e sem o Pix cancelado)', () => {
    expect(textoDaTravaVencida('123')).toBe(
      'Como não tive a sua resposta, o pedido nº 123 *segue como estava* ✅ e a cozinha continuou.\n\n' +
        'Se ainda quiser mudar, é só me dizer — enquanto ele não sair, dá para mudar.',
    );
    expect(textoDoPedidoLiberado('123', false)).toBe(
      'A loja precisou seguir com o pedido nº 123 *como estava*, sem a mudança.\n\nSe quiser, alguém da equipe fala com você por aqui.',
    );
    expect(textoDoPedidoLiberado('123', true)).toContain('O Pix do item novo foi cancelado — nada foi cobrado.');
  });

  it('TR-4: o motivo do "Liberar o pedido" é obrigatório, sem espaço sobrando e com limite', () => {
    expect(motivoDoLiberar('  entregador   já está aqui ')).toBe('entregador já está aqui');
    expect(motivoDoLiberar('   ')).toBeNull();
    expect(motivoDoLiberar(undefined)).toBeNull();
    expect(motivoDoLiberar('x'.repeat(500))).toHaveLength(200);
  });
});
