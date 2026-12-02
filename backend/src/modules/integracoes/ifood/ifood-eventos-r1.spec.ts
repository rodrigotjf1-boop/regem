import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { IfoodService } from './ifood.service';
import { IfoodPoller } from './ifood.poller';
import { IfoodAvaliacoesPoller } from './ifood-avaliacoes.poller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria de Integrações, rodada 1 (29/11/2026) — os eventos do iFood:
//  • INT-R1-28: 200 com corpo ilegível ou sem a lista era "fila vazia e saudável";
//  • INT-R1-27: a falha de rede / 503 na confirmação de leitura contava como confirmado;
//  • INT-R1-25: a leitura das avaliações parava na 3ª página (a 151ª ficava de fora) e o 503 na página 2 era sucesso;
//  • INT-R1-26: a rotina de 30 min recomeçava a cada deploy e nunca rodava com a nuvem atualizada a cada 20 min;
//  • INT-R1-08 e 21: o pedido alterado (OPA) e a mudança de endereço (DAR) eram confirmados só com a telemetria;
//  • decisão do dono: o diagnóstico do evento não tratado é gravado ANTES da confirmação.

// O config da integração "no banco": o helper que mescla as chaves (V82) grava aqui.
const mockConfigNoBanco: Record<string, any> = {};
jest.mock('../config-da-integracao', () => ({
  mesclarNoConfigDaIntegracao: async (_db: any, _id: string, parcial: Record<string, unknown>, o: { tirar?: string[] } = {}) => {
    for (const k of o.tirar ?? []) delete mockConfigNoBanco[k];
    return Object.assign(mockConfigNoBanco, parcial);
  },
  // A reserva condicional (INT-R2-08): grava só se a chave ainda vale o que quem chama leu.
  reservarNoConfigDaIntegracao: async (_db: any, _id: string, c: { chave: string; esperado: unknown }, parcial: Record<string, unknown>, o: { tirar?: string[] } = {}) => {
    if ((mockConfigNoBanco[c.chave] ?? null) !== (c.esperado ?? null)) return null;
    for (const k of o.tirar ?? []) delete mockConfigNoBanco[k];
    return Object.assign(mockConfigNoBanco, parcial);
  },
}));

const ig: any = { id: 'ig-1', tenantId: 'loja-1', unidadeId: null, merchantId: 'm-1', config: {} };
const resposta = (status: number, corpo?: string) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => corpo ?? '',
    json: async () => JSON.parse(corpo ?? ''),
  }) as any;

function servico(req: (path: string, init?: any) => Promise<any>) {
  const s: any = Object.create(IfoodService.prototype);
  s.logger = { log() {}, warn() {}, error() {} };
  s.saude = [] as any[];
  s.anotarSaude = async (_id: string, falhou: boolean, motivo: string | null = null) => void s.saude.push({ falhou, motivo });
  // O `req` de verdade recebe (ig, caminho, init): o teste olha só o caminho e o init.
  s.req = (_ig: any, path: string, init?: any) => req(path, init);
  return s as IfoodService & { saude: any[] };
}

describe('iFood — o polling de eventos (INT-R1-28)', () => {
  it('200 com JSON ilegível, com objeto no lugar da lista ou sem corpo: nenhum evento E a saúde marca a falha', async () => {
    for (const corpo of ['{oops', '{"events":[]}', '']) {
      const s = servico(async () => resposta(200, corpo));
      expect(await s.polling(ig)).toEqual([]);
      expect(s.saude).toEqual([{ falhou: true, motivo: 'resposta_invalida' }]);
    }
  });

  it('controles: 204 é fila vazia saudável; a lista válida é lida e limpa a marca', async () => {
    const vazio = servico(async () => resposta(204));
    expect(await vazio.polling(ig)).toEqual([]);
    expect(vazio.saude).toEqual([{ falhou: false, motivo: null }]);
    const lista = servico(async () => resposta(200, '[{"id":"e1","code":"PLC","orderId":"o1"}]'));
    expect(await lista.polling(ig)).toEqual([{ id: 'e1', code: 'PLC', orderId: 'o1' }]);
    expect(lista.saude).toEqual([{ falhou: false, motivo: null }]);
  });
});

describe('iFood — a confirmação de leitura diz o que confirmou (INT-R1-27)', () => {
  const eventos = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `e${i}` }));

  it('503 e a rede caída NÃO contam como confirmado; 202 conta', async () => {
    const s503 = servico(async () => resposta(503));
    expect(await s503.acknowledge(ig, eventos(3))).toMatchObject({ confirmados: 0, pendentes: 3 });
    const sRede = servico(async () => {
      throw Object.assign(new TypeError('fetch failed'), {});
    });
    expect(await sRede.acknowledge(ig, eventos(2))).toMatchObject({ confirmados: 0, pendentes: 2 });
    const s202 = servico(async () => resposta(202));
    expect(await s202.acknowledge(ig, eventos(2))).toMatchObject({ confirmados: 2, pendentes: 0 });
  });

  it('2.001 eventos em dois lotes (2.000 + 1): só o lote que falhou fica pendente', async () => {
    const lotes: number[] = [];
    const s = servico(async (_p, init) => {
      const n = JSON.parse(init.body).length;
      lotes.push(n);
      return resposta(n === 2000 ? 503 : 202);
    });
    expect(await s.acknowledge(ig, eventos(2001))).toMatchObject({ confirmados: 1, pendentes: 2000 });
    expect(lotes).toEqual([2000, 1]);
  });
});

describe('iFood — a leitura das avaliações vai até o fim da janela (INT-R1-25)', () => {
  const pagina = (n: number, inicio: number) => JSON.stringify({ reviews: Array.from({ length: n }, (_, i) => ({ id: `r${inicio + i}` })) });

  it('151 avaliações em páginas de 50: a 151ª é lida (antes parava na 3ª página)', async () => {
    const paginas: string[] = [];
    const s = servico(async (path) => {
      const p = Number(new URL(`https://x${path}`).searchParams.get('page'));
      paginas.push(String(p));
      return resposta(200, p <= 3 ? pagina(50, (p - 1) * 50) : pagina(1, 150));
    });
    const r = await s.avaliacoes(ig, { desde: new Date(Date.now() - 7 * 86_400_000) });
    expect(r.ok).toBe(true);
    expect(r.itens).toHaveLength(151);
    expect(r.itens[150].id).toBe('r150');
    expect(paginas).toEqual(['1', '2', '3', '4']);
    expect(r.incompleto).toBeUndefined();
  });

  it('503 na página 2: devolve as 50 lidas MARCADAS como incompletas (antes era sucesso inteiro); 503 na 1ª é falha', async () => {
    const s = servico(async (path) => {
      const p = Number(new URL(`https://x${path}`).searchParams.get('page'));
      return p === 1 ? resposta(200, pagina(50, 0)) : resposta(503);
    });
    const r = await s.avaliacoes(ig, { desde: new Date() });
    expect(r).toMatchObject({ ok: true, incompleto: { pagina: 2, status: 503 } });
    expect(r.itens).toHaveLength(50);
    const primeira = servico(async () => resposta(503));
    expect(await primeira.avaliacoes(ig, { desde: new Date() })).toEqual({ ok: false, status: 503, itens: [] });
  });
});

describe('iFood — a rotina das avaliações sobrevive aos reinícios (INT-R1-26, V104)', () => {
  const edge = process.env.EDGE_MODE;
  beforeEach(() => delete process.env.EDGE_MODE);
  afterEach(() => {
    if (edge === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edge;
    jest.restoreAllMocks();
  });

  it('a volta é curta (≤ 5 min): o relógio de 30 min não depende de o processo durar 30 min', () => {
    const ms = Reflect.getMetadata('SCHEDULE_INTERVAL_OPTIONS', IfoodAvaliacoesPoller.prototype.tick);
    expect(ms?.timeout ?? ms).toBeLessThanOrEqual(5 * 60 * 1000);
  });

  it('quatro processos seguidos de 20 min cada: a loja é lida a cada 30 min, pela marca gravada na integração', async () => {
    // A "nuvem": a integração com o config que a rotina grava (mesclado no banco — `mockConfigNoBanco`).
    for (const k of Object.keys(mockConfigNoBanco)) delete mockConfigNoBanco[k];
    mockConfigNoBanco.atendimentoIfood = { avaliacoes: true };
    const db: any = {};
    const lidas: number[] = [];
    const ifood: any = {
      integracoesAtivas: async () => [{ ...ig, config: { ...mockConfigNoBanco } }],
      avaliacoes: async () => ({ ok: true, status: 200, itens: [] }),
    };
    const T0 = Date.parse('2026-11-29T12:00:00Z');
    // Cada processo vive 20 min e a rotina olha a cada 5 min (o que o agendador faria).
    for (let processo = 0; processo < 4; processo++) {
      const p = new IfoodAvaliacoesPoller(db, ifood);
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const daLoja = jest.spyOn(p, 'daLoja');
      for (let min = 5; min <= 20; min += 5) {
        const agora = T0 + (processo * 20 + min) * 60_000;
        await p.tick(agora);
        if (daLoja.mock.calls.length) lidas.push((agora - T0) / 60_000);
        daLoja.mockClear();
      }
    }
    // 80 minutos: lida aos 5, 35 e 65 (antes, nenhuma — cada processo morria antes dos 30 min).
    expect(lidas).toEqual([5, 35, 65]);
  });
});

describe('iFood — o poller com o pedido alterado, a mudança de endereço e o diagnóstico antes da confirmação', () => {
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

  const rodar = async (eventos: any[], o: { alterado?: boolean; endereco?: boolean; anotou?: boolean; ack?: any } = {}) => {
    const reconhecidos: string[] = [];
    const chamadas: string[] = [];
    const ifood: any = {
      integracoesAtivas: async () => [ig],
      reconciliarCancels: async () => 0,
      polling: async () => eventos,
      registrarPedidoAlterado: async (_ig: any, ev: any) => {
        chamadas.push(`alterado:${ev.orderId}`);
        return { gravado: o.alterado ?? true, aberto: true };
      },
      registrarPedidoDeEndereco: async (_ig: any, ev: any) => {
        chamadas.push(`endereco:${ev.orderId}`);
        return { gravado: o.endereco ?? true, aberto: true };
      },
      anotarEventoNaoTratado: async (_ig: any, ev: any) => {
        chamadas.push(`telemetria:${ev.code}`);
        return o.anotou ?? true;
      },
      acknowledge: async (_ig: any, evs: any[]) => {
        reconhecidos.push(...evs.map((e) => e.id));
        return o.ack ?? { confirmados: evs.length, pendentes: 0, falhas: [] };
      },
    };
    await new IfoodPoller(ifood, {} as any).tick();
    return { reconhecidos, chamadas };
  };

  it('OPA e DAR viram caso na central (não só telemetria) e são confirmados depois de gravados', async () => {
    const r = await rodar([
      { id: 'e1', code: 'OPA', fullCode: 'ORDER_PATCHED', orderId: 'o1', metadata: { changes: [{ changeType: 'DELETE_ITEMS', items: [{}] }] } },
      { id: 'e2', code: 'DAR', orderId: 'o2' },
    ]);
    expect(r.chamadas).toEqual(['alterado:o1', 'endereco:o2']);
    expect(r.reconhecidos).toEqual(['e1', 'e2']);
  });

  it('o caso não gravou (sem o detalhe, ou o pedido ainda fora do Regem): SEM confirmação — o iFood repete', async () => {
    const r = await rodar(
      [
        { id: 'e1', code: 'OPA', orderId: 'o1' },
        { id: 'e2', code: 'DAR', orderId: 'o2' },
      ],
      { alterado: false, endereco: false },
    );
    expect(r.reconhecidos).toEqual([]);
  });

  it('decisão do dono: o diagnóstico do evento desconhecido que não gravou fica SEM confirmação; o que gravou é confirmado', async () => {
    const naoGravou = await rodar([{ id: 'e1', code: 'XYZ', orderId: 'o1' }], { anotou: false });
    expect(naoGravou.reconhecidos).toEqual([]);
    const gravou = await rodar([{ id: 'e1', code: 'XYZ', orderId: 'o1' }], { anotou: true });
    expect(gravou.reconhecidos).toEqual(['e1']);
  });

  it('a confirmação que falhou aparece na linha do log (não conta como confirmada)', async () => {
    const linha = jest.spyOn(Logger.prototype, 'log');
    await rodar([{ id: 'e1', code: 'KEEPALIVE' }], { ack: { confirmados: 0, pendentes: 1, falhas: ['HTTP 503'] } });
    expect(linha.mock.calls.map((c) => String(c[0]))).toContainEqual(expect.stringMatching(/0 evento\(s\), 1 sem confirmação de leitura/));
  });
});
