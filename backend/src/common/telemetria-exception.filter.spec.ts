import { Logger } from '@nestjs/common';
import { TelemetriaExceptionFilter } from './telemetria-exception.filter';
import { TelemetriaBridge } from './telemetria-bridge';
import { TerceiroIndisponivelException } from './errors/terceiro-indisponivel';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Todo 500 tem de deixar RASTRO LOCAL: a resposta é mascarada e a telemetria só existe com o
// sink da nuvem armado. Reproduzido (set/2026): três 500 no servidor local e zero linhas no log.
describe('TelemetriaExceptionFilter — log local do 5xx', () => {
  const host = (req: any) => {
    const res: any = { headersSent: false, status: jest.fn(() => res), json: jest.fn(() => res) };
    return {
      res,
      h: {
        getType: () => 'http',
        switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
      } as any,
    };
  };

  it('500 inesperado: responde mascarado E registra método, rota, requestId e a causa real', () => {
    const spy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const f = new TelemetriaExceptionFilter({} as any);
    const { h, res } = host({ method: 'GET', originalUrl: '/api/v1/impressao/avisos-roteamento', requestId: 'req-123' });
    f.catch(Object.assign(new Error('coluna u.ativo não existe'), { code: '42703' }), h);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json.mock.calls[0][0].message).toBe('Ocorreu um erro interno.');
    const linha = String(spy.mock.calls[0]?.[0] ?? '');
    expect(linha).toContain('GET /api/v1/impressao/avisos-roteamento');
    expect(linha).toContain('req-123');
    expect(linha).toContain('coluna u.ativo não existe');
    spy.mockRestore();
  });

  // Achado do vigia de 10/12/2026: "Não deu para melhorar o pedido agora" (a IA da empresa caiu) chegava ao console como erro
  // http_503, com a pilha — sem nada a fazer no Regem. O serviço de FORA que não respondeu é aviso, com tipo próprio.
  it('503 do serviço de fora (TerceiroIndisponivelException): aviso no log e na telemetria, a resposta igual', () => {
    const { ServiceUnavailableException } = jest.requireActual('@nestjs/common');
    const erro = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const aviso = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const ativo = jest.spyOn(TelemetriaBridge, 'ativo', 'get').mockReturnValue(true);
    const reportar = jest.spyOn(TelemetriaBridge, 'reportar').mockImplementation(() => undefined);
    try {
      const f = new TelemetriaExceptionFilter({} as any);
      const msg = 'Não deu para melhorar o pedido agora. Você pode criar o banner com o seu texto.';
      const { h, res } = host({ method: 'POST', originalUrl: '/api/v1/cardapio/banner-ia/melhorar', requestId: 'req-9', user: { tenantId: 't1' } });
      const ex = new TerceiroIndisponivelException(msg, 'IA da empresa');
      expect(ex).toBeInstanceOf(ServiceUnavailableException); // quem já tratava o 503 continua tratando
      f.catch(ex, h);
      // A resposta: o mesmo 503 com a mensagem pronta para a pessoa.
      expect(res.status).toHaveBeenCalledWith(503);
      expect(res.json.mock.calls[0][0]).toMatchObject({ statusCode: 503, message: msg, requestId: 'req-9' });
      // O log: aviso com quem não respondeu, nada de erro.
      expect(erro).not.toHaveBeenCalled();
      expect(String(aviso.mock.calls[0]?.[0] ?? '')).toContain('POST /api/v1/cardapio/banner-ia/melhorar → 503 [req-9] (IA da empresa não respondeu)');
      // A telemetria: aviso, tipo próprio, sem a pilha.
      expect(reportar).toHaveBeenCalledTimes(1);
      expect(reportar.mock.calls[0][0]).toBe('t1');
      expect(reportar.mock.calls[0][1]).toMatchObject({ origem: 'api', nivel: 'warn', tipo: 'terceiro_indisponivel', stack: null });
      expect((reportar.mock.calls[0][1] as any).mensagem).toBe(`IA da empresa: ${msg}`);

      // O 503 comum (sem ser do terceiro) continua erro, com o tipo de sempre.
      reportar.mockClear();
      f.catch(new ServiceUnavailableException('Fila cheia.'), host({ method: 'GET', url: '/y' }).h);
      expect(erro).toHaveBeenCalledTimes(1);
      expect(reportar.mock.calls[0][1]).toMatchObject({ nivel: 'error', tipo: 'http_503' });
    } finally {
      erro.mockRestore();
      aviso.mockRestore();
      ativo.mockRestore();
      reportar.mockRestore();
    }
  });

  it('4xx de rotina não polui o log', () => {
    const spy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { BadRequestException } = jest.requireActual('@nestjs/common');
    const f = new TelemetriaExceptionFilter({} as any);
    f.catch(new BadRequestException('Informe o e-mail.'), host({ method: 'POST', url: '/x' }).h);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
