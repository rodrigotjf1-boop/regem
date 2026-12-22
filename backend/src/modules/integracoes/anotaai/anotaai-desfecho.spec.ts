import { desfechoDoAnotaAi, mensagemDoAnotaAi, recusouNoCorpo } from './anotaai-desfecho';
import { AnotaAiService, recusaNoCorpoDoAnotaAi } from './anotaai.service';
import { DesfechoNoCanal } from '../../delivery/pedido-envio';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS RESPOSTAS DO ANOTA AÍ QUE NÃO SÃO FALHA DO ENVIO (pedido do dono, 22/12/2026: "sumir com avisos vermelhos de erros no
// delivery que ficam no topo da página"). Cada resposta medida na nuvem (30 dias) tem a sua linha (V20): o texto exato que o
// Anota Aí mandou, o HTTP e a ação — e o que o Regem registra.

const FINALIZADO = { success: false, message: 'O pedido 6761a0b2c3d4e5f6a7b8c9d0 já está finalizado.' };
const CANCELADO = { sucess: false, message: 'Esse pedido já foi cancelado' }; // a grafia "sucess" é a do Anota Aí
const DUPLICADA = {
  success: false,
  message: 'Requisição duplicada: o status deste pedido (ready) já está sendo atualizado ou foi atualizado há pouco. Aguarde alguns segundos.',
};
const INVALIDO = { success: false, message: 'Pedido em estado inválido' };

describe('Anota Aí — a resposta que não é falha do envio', () => {
  it.each([
    // [ação, HTTP, corpo, desfecho]
    ['finalizar', 400, FINALIZADO, { resultado: 'enviado', motivo: 'o pedido já estava finalizado no Anota Aí' }],
    ['ready', 400, FINALIZADO, { resultado: 'nao_enviado', motivo: 'o pedido já está finalizado no Anota Aí — nada a marcar como pronto' }],
    ['cancel', 400, FINALIZADO, null], // a loja cancelou e o canal diz que concluiu: continua falha (pede gente)
    ['finalizar', 410, null, { resultado: 'nao_enviado', motivo: 'o Anota Aí não aceita mais mudança neste pedido (HTTP 410)' }],
    ['ready', 410, null, { resultado: 'nao_enviado', motivo: 'o Anota Aí não aceita mais mudança neste pedido (HTTP 410)' }],
    ['cancel', 410, null, null], // o cancelamento não chegou lá: continua falha
    ['finalizar', 400, CANCELADO, { resultado: 'nao_enviado', motivo: 'o pedido já foi cancelado no Anota Aí — nada a mudar lá; confira a venda no Regem' }],
    ['ready', 400, CANCELADO, { resultado: 'nao_enviado', motivo: 'o pedido já foi cancelado no Anota Aí — nada a mudar lá; confira a venda no Regem' }],
    ['cancel', 400, CANCELADO, { resultado: 'enviado', motivo: 'o pedido já estava cancelado no Anota Aí' }],
    ['ready', 400, DUPLICADA, null],
    ['finalizar', 400, INVALIDO, null],
    ['finalizar', 500, null, null],
    ['finalizar', 200, INVALIDO, null],
  ] as const)('%s, HTTP %s, %j → %j', (acao, http, corpo, esperado) => {
    expect(desfechoDoAnotaAi(acao, http, mensagemDoAnotaAi(corpo))).toEqual(esperado);
  });

  it('a mensagem e a recusa no corpo: as duas grafias ("success" e "sucess"), e o corpo sem nada', () => {
    expect(mensagemDoAnotaAi(CANCELADO)).toBe('esse pedido já foi cancelado');
    expect(mensagemDoAnotaAi({ error: 'X' })).toBe('x');
    expect(mensagemDoAnotaAi(null)).toBe('');
    expect(mensagemDoAnotaAi('texto')).toBe('');
    expect(recusouNoCorpo(CANCELADO)).toBe(true);
    expect(recusouNoCorpo(FINALIZADO)).toBe(true);
    expect(recusouNoCorpo({ success: true })).toBe(false);
    expect(recusouNoCorpo({})).toBe(false);
    expect(recusouNoCorpo(null)).toBe(false);
    // o 2xx com a grafia "sucess" agora também é recusa (antes valia como feito)
    expect(recusaNoCorpoDoAnotaAi(CANCELADO)).toBe('Esse pedido já foi cancelado');
  });

  describe('as ações do serviço', () => {
    function comResposta(status: number, corpo: any) {
      const svc: any = new AnotaAiService({} as any, {} as any, { emit: () => true } as any);
      const avisos: string[] = [];
      svc.logger = { log: () => undefined, warn: (m: string) => avisos.push(m), error: () => undefined };
      svc.req = async () => ({
        ok: status >= 200 && status < 300,
        status,
        json: async () => (corpo === null ? Promise.reject(new Error('sem corpo')) : corpo),
        text: async () => '',
      });
      return { svc, avisos };
    }
    const ig = { id: 'x', tenantId: 'x', unidadeId: null, token: 'tok', lojaId: 'l', config: {} };

    it('finalizar com "já está finalizado" → DesfechoNoCanal enviado, sem aviso no log', async () => {
      const c = comResposta(400, FINALIZADO);
      const r = await c.svc.finalizar(ig, 'p1');
      expect(r).toBeInstanceOf(DesfechoNoCanal);
      expect(r).toMatchObject({ resultado: 'enviado', motivo: 'o pedido já estava finalizado no Anota Aí' });
      expect(c.avisos).toEqual([]);
    });

    it('o 410 sem corpo: não enviado no finalizar e no pronto; no cancelar e no aceitar continua falso', async () => {
      expect(await comResposta(410, null).svc.finalizar(ig, 'p1')).toMatchObject({ resultado: 'nao_enviado' });
      expect(await comResposta(410, null).svc.pronto(ig, 'p1')).toMatchObject({ resultado: 'nao_enviado' });
      expect(await comResposta(410, null).svc.cancelar(ig, 'p1')).toBe(false);
      expect(await comResposta(410, null).svc.aceitar(ig, 'p1')).toBe(false);
    });

    it('"já foi cancelado" (com "sucess") no pronto → não enviado; no cancelar → enviado', async () => {
      expect(await comResposta(400, CANCELADO).svc.pronto(ig, 'p1')).toMatchObject({ resultado: 'nao_enviado' });
      expect(await comResposta(400, CANCELADO).svc.cancelar(ig, 'p1')).toMatchObject({ resultado: 'enviado' });
    });

    it('o aceite (do poller) segue verdadeiro/falso: nunca devolve o desfecho', async () => {
      expect(await comResposta(400, FINALIZADO).svc.aceitar(ig, 'p1')).toBe(false);
      expect(await comResposta(200, { success: true }).svc.aceitar(ig, 'p1')).toBe(true);
      expect(await comResposta(200, CANCELADO).svc.aceitar(ig, 'p1')).toBe(false);
    });

    it('a recusa de verdade continua falsa, com o HTTP no log', async () => {
      const c = comResposta(400, INVALIDO);
      expect(await c.svc.finalizar(ig, 'p1')).toBe(false);
      expect(c.avisos.join(' ')).toMatch(/acao \/order\/finalize\/p1 400/);
      expect(await comResposta(200, { success: true }).svc.finalizar(ig, 'p1')).toBe(true);
    });
  });
});
