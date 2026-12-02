import { Logger } from '@nestjs/common';
import { AppError } from '../../../common/errors/app-error';
import { IfoodPoller } from './ifood.poller';

/* eslint-disable @typescript-eslint/no-explicit-any */
// ERR-244: a volta em que o iFood não respondeu a tempo virava ERRO na telemetria (console da
// distribuição), embora a seguinte, 30 s depois, lesse os eventos normalmente — o que não foi lido
// não é reconhecido e volta no próximo polling. Agora é aviso com o motivo; o erro de verdade segue.

describe('IfoodPoller — falha passageira do iFood', () => {
  const ig = { id: 'ig-1', tenantId: 'loja-1', unidadeId: null, merchantId: 'm-1' };
  let erro: jest.SpyInstance;
  let aviso: jest.SpyInstance;
  let linha: jest.SpyInstance;
  const edge = process.env.EDGE_MODE;

  beforeEach(() => {
    delete process.env.EDGE_MODE;
    erro = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    aviso = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    linha = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    if (edge === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edge;
  });

  const montar = (polling: jest.Mock) =>
    new IfoodPoller(
      { integracoesAtivas: async () => [ig], polling, reconciliarCancels: async () => 0 } as any,
      {} as any,
    );

  it('o iFood demorou numa volta e respondeu na seguinte: aviso e "voltou", nenhum erro', async () => {
    const polling = jest.fn().mockRejectedValueOnce(AppError.externalTimeout()).mockResolvedValueOnce([]);
    const poller = montar(polling);
    await poller.tick();
    await poller.tick();
    expect(polling).toHaveBeenCalledTimes(2);
    expect(erro).not.toHaveBeenCalled();
    expect(aviso).toHaveBeenCalledWith(
      'poller iFood loja loja-1: falha passageira (1ª seguida; tenta de novo na próxima volta) — O serviço externo demorou a responder. (tempo esgotado)',
    );
    expect(linha.mock.calls.map((c) => c[0])).toContainEqual(expect.stringMatching(/^poller iFood loja loja-1: voltou a responder depois de 1 falha\(s\) seguida\(s\)/));
  });

  it('erro que não é de rede (banco, código) continua ERRO na hora, com o stack', async () => {
    const falha = new Error('column "x" does not exist');
    const poller = montar(jest.fn().mockRejectedValue(falha));
    await poller.tick();
    expect(erro).toHaveBeenCalledWith('poller iFood loja loja-1: column "x" does not exist', falha.stack);
    expect(aviso).not.toHaveBeenCalled();
  });
});

// ERR-251: com o servidor da loja ligado, quem aceita o pedido é ele. O "pronto / despachado /
// concluído" do iFood que chega antes disso não pode tirar o pedido de 'novo' sem venda: o
// evento fica SEM confirmação de leitura e volta no próximo polling (o iFood guarda por 8 h).
describe('IfoodPoller — evento de status antes de o servidor da loja aceitar', () => {
  const ig = { id: 'ig-1', tenantId: 'loja-1', unidadeId: null, merchantId: 'm-1' };
  const edge = process.env.EDGE_MODE;
  beforeEach(() => {
    delete process.env.EDGE_MODE;
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    if (edge === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edge;
  });

  it('DSP adiado não é confirmado (volta); CFM e o DSP já aplicado são confirmados', async () => {
    const eventos = [
      { id: 'e1', code: 'CFM', orderId: 'o-novo' },
      { id: 'e2', code: 'DSP', orderId: 'o-novo' },
      { id: 'e3', code: 'DSP', orderId: 'o-aceito' },
      { id: 'e4', code: 'CON', orderId: 'o-novo' },
    ];
    const reconhecidos: any[] = [];
    const reflexos: string[] = [];
    const poller = new IfoodPoller(
      {
        integracoesAtivas: async () => [ig],
        polling: async () => eventos,
        acknowledge: async (_ig: any, evs: any[]) => void reconhecidos.push(...evs),
        reconciliarCancels: async () => 0,
      } as any,
      {
        materializarSeNovoExterno: async () => 'adiado',
        refletirStatusExterno: async (_t: string, _c: string, orderId: string, alvo: string) => {
          reflexos.push(`${orderId}:${alvo}`);
          return orderId === 'o-novo' ? 'adiado' : 'aplicado';
        },
      } as any,
    );
    await poller.tick();
    expect(reflexos).toEqual(['o-novo:despachado', 'o-aceito:despachado', 'o-novo:concluido']);
    expect(reconhecidos.map((e) => e.id)).toEqual(['e1', 'e3']);
  });
});

// DISPUTAS (central de atendimento, Onda 1, PR 2): HSD e HSS eram confirmados e jogados fora. Agora cada um é GRAVADO
// antes da confirmação de leitura; o que falhou ao gravar fica sem confirmação e volta no próximo polling.
describe('IfoodPoller — disputa e encerramento vão para a central', () => {
  const ig = { id: 'ig-1', tenantId: 'loja-1', unidadeId: null, merchantId: 'm-1' };
  const edge = process.env.EDGE_MODE;
  beforeEach(() => {
    delete process.env.EDGE_MODE;
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    if (edge === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edge;
  });

  it('HSD vira caso e HSS encerra; a disputa que não gravou não é confirmada', async () => {
    const eventos = [
      { id: 'e1', code: 'HSD', orderId: 'o-1', metadata: { id: 'd-1' } },
      { id: 'e2', code: 'HANDSHAKE_SETTLEMENT', orderId: 'o-1', metadata: { disputeId: 'd-1', status: 'ACCEPTED' } },
      { id: 'e3', code: 'HSD', orderId: 'o-2', metadata: { id: 'd-falha' } },
    ];
    const reconhecidos: any[] = [];
    const disputas: string[] = [];
    const encerramentos: string[] = [];
    const poller = new IfoodPoller(
      {
        integracoesAtivas: async () => [ig],
        polling: async () => eventos,
        acknowledge: async (_ig: any, evs: any[]) => void reconhecidos.push(...evs),
        reconciliarCancels: async () => 0,
        registrarDisputa: async (_ig: any, ev: any) => {
          if (ev.metadata.id === 'd-falha') throw new Error('banco fora');
          disputas.push(ev.metadata.id);
          return { aberto: true, id: 'c-1' };
        },
        // Como o serviço real: true = gravado (INT-R2-05 — o poller só confirma o encerramento gravado).
        registrarEncerramento: async (_ig: any, ev: any) => (encerramentos.push(`${ev.metadata.disputeId}:${ev.metadata.status}`), true),
      } as any,
      {} as any,
    );
    await poller.tick();
    expect(disputas).toEqual(['d-1']);
    expect(encerramentos).toEqual(['d-1:ACCEPTED']);
    expect(reconhecidos.map((e) => e.id)).toEqual(['e1', 'e2']);
  });
});

// ERR-421: o evento que o Regem não trata (mudança de endereço, pedido alterado, o desconhecido) era confirmado e jogado
// fora sem rastro. Agora vai à telemetria (a forma, sem valores) — e é confirmado do mesmo jeito; o só informativo, não.
describe('IfoodPoller — o que o Regem ainda não trata vai à telemetria', () => {
  const ig = { id: 'ig-1', tenantId: 'loja-1', unidadeId: null, merchantId: 'm-1' };
  const edge = process.env.EDGE_MODE;
  beforeEach(() => {
    delete process.env.EDGE_MODE;
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    if (edge === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edge;
  });

  // 29/11/2026 (INT-R1-08, 21): DAR e OPA deixaram a telemetria — viram caso na central (`ifood-eventos-r1.spec`).
  it('o desconhecido e a disputa sem id são anotados; DAR e OPA viram caso; o informativo e o tratado, não; todos confirmados', async () => {
    const eventos = [
      { id: 'e1', code: 'DAR', fullCode: 'DELIVERY_ADDRESS_CHANGE_REQUESTED', orderId: 'o-1', metadata: { address: { complement: 'apto 2' } } },
      { id: 'e2', code: 'OPA', fullCode: 'ORDER_PATCHED', orderId: 'o-2', metadata: { changes: [{ changeType: 'ADD_ITEMS' }] } },
      { id: 'e3', code: 'XYZ', orderId: 'o-3', metadata: { observacao: 'x' } },
      { id: 'e4', code: 'HSD', orderId: 'o-4', metadata: { action: 'ADD_OBSERVATION' } },
      { id: 'e5', code: 'ADR', fullCode: 'ASSIGN_DRIVER', orderId: 'o-5' },
      { id: 'e6', code: 'CLT', orderId: 'o-5' },
      { id: 'e7', code: 'HSD', orderId: 'o-6', metadata: { id: 'd-1' } },
    ];
    const reconhecidos: any[] = [];
    const anotados: string[] = [];
    const casos: string[] = [];
    const poller = new IfoodPoller(
      {
        integracoesAtivas: async () => [ig],
        polling: async () => eventos,
        acknowledge: async (_ig: any, evs: any[]) => void reconhecidos.push(...evs),
        reconciliarCancels: async () => 0,
        registrarDisputa: async (_ig: any, ev: any) => ({ aberto: !!ev.metadata?.id, id: ev.metadata?.id ? 'c-1' : null }),
        registrarPedidoAlterado: async (_ig: any, ev: any) => (casos.push(ev.id), { gravado: true, aberto: true }),
        registrarPedidoDeEndereco: async (_ig: any, ev: any) => (casos.push(ev.id), { gravado: true, aberto: true }),
        // Gravou (true): o evento pode ser confirmado — a decisão do dono é o diagnóstico antes da confirmação.
        anotarEventoNaoTratado: async (_ig: any, ev: any) => (anotados.push(ev.id), true),
      } as any,
      {} as any,
    );
    await poller.tick();
    expect(anotados).toEqual(['e3', 'e4']);
    expect(casos).toEqual(['e1', 'e2']);
    expect(reconhecidos.map((e) => e.id)).toEqual(['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7']);
  });
});

// O "monitoramento proativo" (pendência da análise da homologação do iFood): a linha do log de cada volta com eventos diz
// quanto tempo levou cada parte — o polling, a gravação e a confirmação de leitura. Só medida: nada muda no que se faz.
describe('IfoodPoller — o tempo de cada parte na linha do log', () => {
  const ig = { id: 'ig-1', tenantId: 'loja-1', unidadeId: null, merchantId: 'm-1' };
  const edge = process.env.EDGE_MODE;
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    if (edge === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edge;
  });

  it('o polling, a gravação e a confirmação, em milissegundos; a volta sem evento não escreve nada', async () => {
    delete process.env.EDGE_MODE;
    const linha = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    let agora = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => agora);
    let vez = 0;
    const poller = new IfoodPoller(
      {
        integracoesAtivas: async () => [ig],
        // 1ª volta: dois eventos (o iFood leva 120 ms); 2ª: nenhum.
        polling: async () => ((agora += 120), vez++ === 0 ? [{ id: 'e1', code: 'ADR', orderId: 'o-1' }, { id: 'e2', code: 'XYZ', orderId: 'o-2' }] : []),
        // Gravou (true): o diagnóstico vem antes da confirmação (decisão do dono, 29/11).
        anotarEventoNaoTratado: async () => ((agora += 35), true),
        acknowledge: async () => void (agora += 80),
        reconciliarCancels: async () => 0,
      } as any,
      {} as any,
    );
    await poller.tick();
    expect(linha.mock.calls.map((c) => c[0])).toContainEqual('loja loja-1: 2 evento(s) (polling 120 ms, gravação 35 ms, confirmação 80 ms)');
    linha.mockClear();
    await poller.tick();
    expect(linha.mock.calls.map((c) => c[0]).filter((t) => String(t).startsWith('loja loja-1:'))).toEqual([]);
  });
});
