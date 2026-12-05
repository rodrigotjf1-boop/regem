import { Logger } from '@nestjs/common';
import { AppError } from '../../../common/errors/app-error';
import { esperaPedidaPeloCanal, ESPERA_PADRAO_DO_LIMITE_MS, POLLER_ERRO_APOS_MS } from '../../../common/falhas-do-poller';
import { IfoodService } from './ifood.service';
import { IfoodPoller } from './ifood.poller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// INT-R3-03 (auditoria de Integrações, rodada 3, 01/12/2026): a resposta 429 do iFood reiniciava o contador de recuperação.
// A consulta devolvia lista vazia no 429 (e em todo erro HTTP), o poller contava "voltou a responder" e a sequência de
// tempos esgotados recomeçava — o erro dos 5 min só voltava na 13ª volta (6 min). Agora o 429, o erro HTTP e o 200 sem a
// lista LANÇAM (`RespostaRecusadaDoCanal`), o contador só zera com 204 ou a lista, e a loja limitada espera o `Retry-After`
// sem parar as outras.

const resposta = (status: number, corpo = '', cabecalhos: Record<string, string> = {}) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (n: string) => cabecalhos[n.toLowerCase()] ?? null },
    text: async () => corpo,
    json: async () => JSON.parse(corpo),
  }) as any;

/** O IfoodService de verdade (o `polling`), com o transporte de mentira por loja (merchantId) e a saúde anotada em memória. */
function servico(transporte: (merchant: string) => Promise<any>) {
  const s: any = Object.create(IfoodService.prototype);
  s.logger = { log() {}, warn() {}, error() {} };
  s.saude = [] as any[];
  s.anotarSaude = async (id: string, falhou: boolean, motivo: string | null = null) => void s.saude.push({ id, falhou, motivo });
  s.req = (ig: any) => transporte(ig.merchantId);
  return s;
}

describe('INT-R3-03 — o polling do iFood devolve resultado explícito', () => {
  const ig: any = { id: 'ig-a', tenantId: 'loja-a', unidadeId: null, merchantId: 'm-a', config: {} };

  it('429 LANÇA com o código e a espera do Retry-After (segundos ou data); sem o cabeçalho, a espera padrão', async () => {
    const s = servico(async () => resposta(429, 'Too Many Requests', { 'retry-after': '90' }));
    await expect(s.polling(ig)).rejects.toMatchObject({ name: 'RespostaRecusadaDoCanal', status: 429, esperaMs: 90_000 });
    expect(s.saude).toEqual([{ id: 'ig-a', falhou: true, motivo: 'http_429' }]);
    const semCabecalho = servico(async () => resposta(429));
    await expect(semCabecalho.polling(ig)).rejects.toMatchObject({ status: 429, esperaMs: ESPERA_PADRAO_DO_LIMITE_MS });
    const agora = Date.parse('2026-12-01T12:00:00Z');
    expect(esperaPedidaPeloCanal('Tue, 01 Dec 2026 12:02:00 GMT', agora)).toBe(120_000);
    expect(esperaPedidaPeloCanal('0', agora)).toBe(0);
    expect(esperaPedidaPeloCanal('lixo', agora)).toBe(ESPERA_PADRAO_DO_LIMITE_MS);
    // Um cabeçalho exagerado não para a loja por uma hora: no máximo os 5 min do alerta.
    expect(esperaPedidaPeloCanal('3600', agora)).toBe(POLLER_ERRO_APOS_MS);
  });

  it('503 também LANÇA (não é "fila vazia"); controles: 204 = vazio, 200 com a lista = os eventos', async () => {
    await expect(servico(async () => resposta(503, 'fora')).polling(ig)).rejects.toMatchObject({ name: 'RespostaRecusadaDoCanal', status: 503 });
    expect(await servico(async () => resposta(204)).polling(ig)).toEqual([]);
    expect(await servico(async () => resposta(200, '[{"id":"e1","code":"KEEPALIVE"}]')).polling(ig)).toEqual([{ id: 'e1', code: 'KEEPALIVE' }]);
  });
});

describe('INT-R3-03 — o poller: tempo esgotado → 429 → tempos esgotados, e outra loja com 204 (15 voltas de 30 s)', () => {
  const edge = process.env.EDGE_MODE;
  beforeEach(() => delete process.env.EDGE_MODE);
  afterEach(() => {
    jest.restoreAllMocks();
    if (edge === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edge;
  });

  it('o 429 não zera a sequência: o erro sai aos 5 min (11ª volta), a loja limitada espera o Retry-After e a outra segue', async () => {
    const A: any = { id: 'ig-a', tenantId: 'loja-a', unidadeId: null, merchantId: 'm-a', config: {} };
    const B: any = { id: 'ig-b', tenantId: 'loja-b', unidadeId: null, merchantId: 'm-b', config: {} };
    let volta = 0;
    const consultas: Record<string, number[]> = { 'm-a': [], 'm-b': [] };
    const s = servico(async (merchant) => {
      consultas[merchant].push(volta);
      if (merchant === 'm-b') return resposta(204);
      if (volta === 2) return resposta(429, '', { 'retry-after': '60' });
      if (volta === 15) return resposta(204);
      throw AppError.externalTimeout();
    });
    s.integracoesAtivas = async () => [A, B];
    const linhas: Array<{ volta: number; nivel: string; texto: string }> = [];
    for (const nivel of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, nivel).mockImplementation((m: any) => void linhas.push({ volta, nivel, texto: String(m) }));
    const poller: any = new IfoodPoller(s, {} as any);
    const T0 = Date.parse('2026-12-01T18:00:00Z');
    // O relógio da volta vai no parâmetro E no `Date.now` (o mesmo instante): a prova também roda no código antigo, em que
    // o `tick` não recebia o instante e a sequência de falhas lia o relógio.
    const relogio = jest.spyOn(Date, 'now');
    for (volta = 1; volta <= 15; volta++) {
      const t = T0 + (volta - 1) * 30_000;
      relogio.mockReturnValue(t);
      await poller.tick(t);
    }

    const daLojaA = linhas.filter((l) => l.texto.startsWith('poller iFood loja loja-a'));
    // Antes: "voltou a responder" na própria volta do 429 (a lista vazia) — agora só no 204 da 15ª volta.
    expect(daLojaA.filter((l) => /voltou a responder/.test(l.texto)).map((l) => l.volta)).toEqual([15]);
    // O erro da sequência sai aos 5 min da PRIMEIRA falha (11ª volta, t = 300 s) — antes, na 13ª (6 min).
    expect(daLojaA.find((l) => l.nivel === 'error')?.volta).toBe(11);
    expect(daLojaA.find((l) => l.nivel === 'error')?.texto).toMatch(/sem resposta há 5 min/);
    // O Retry-After de 60 s: a loja A não é consultada na 3ª volta (t = 60 s); volta a ser na 4ª (t = 90 s).
    expect(consultas['m-a']).toEqual([1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    // A outra loja do mesmo ciclo segue com as 15 consultas e nunca entra em falha.
    expect(consultas['m-b']).toHaveLength(15);
    expect(linhas.filter((l) => l.texto.startsWith('poller iFood loja loja-b'))).toEqual([]);
  });
});

// INT-R4-09 (auditoria de Integrações, rodada 4, 02/12/2026): a espera pedida pelo iFood calava o erro dos 5 min. O cenário
// do auditor: quatro minutos de falhas (8 tempos esgotados), o 429 na 9ª volta pedindo 300 s, a próxima consulta válida no
// 9º minuto. A loja A ficou 540 s sem leitura válida e "voltou a responder depois de 9 falhas" sem o erro; a loja B foi
// consultada 19 vezes. Agora a volta em espera confere a idade da sequência (sem chamar o iFood nem contar tentativa).
describe('INT-R4-09 — o poller em espera do Retry-After ainda dá o erro dos 5 min', () => {
  const edge = process.env.EDGE_MODE;
  beforeEach(() => delete process.env.EDGE_MODE);
  afterEach(() => {
    jest.restoreAllMocks();
    if (edge === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edge;
  });

  async function rodar(retryAfter: string, voltas: number, validaNa: number) {
    const A: any = { id: 'ig-a', tenantId: 'loja-a', unidadeId: null, merchantId: 'm-a', config: {} };
    const B: any = { id: 'ig-b', tenantId: 'loja-b', unidadeId: null, merchantId: 'm-b', config: {} };
    let volta = 0;
    const consultas: Record<string, number[]> = { 'm-a': [], 'm-b': [] };
    const s = servico(async (merchant) => {
      consultas[merchant].push(volta);
      if (merchant === 'm-b') return resposta(204);
      if (volta === 9) return resposta(429, '', { 'retry-after': retryAfter });
      if (volta >= validaNa) return resposta(204);
      throw AppError.externalTimeout();
    });
    s.integracoesAtivas = async () => [A, B];
    const linhas: Array<{ volta: number; nivel: string; texto: string }> = [];
    for (const nivel of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, nivel).mockImplementation((m: any) => void linhas.push({ volta, nivel, texto: String(m) }));
    const poller: any = new IfoodPoller(s, {} as any);
    const T0 = Date.parse('2026-12-02T18:00:00Z');
    const relogio = jest.spyOn(Date, 'now');
    for (volta = 1; volta <= voltas; volta++) {
      const t = T0 + (volta - 1) * 30_000;
      relogio.mockReturnValue(t);
      await poller.tick(t);
    }
    return { consultas, daLojaA: linhas.filter((l) => l.texto.startsWith('poller iFood loja loja-a')), daLojaB: linhas.filter((l) => l.texto.startsWith('poller iFood loja loja-b')) };
  }

  it('429 com 300 s depois de 4 min de falhas: o erro sai aos 5 min (11ª volta, em espera), uma vez; "voltou" no 9º minuto depois de 9 falhas', async () => {
    const { consultas, daLojaA, daLojaB } = await rodar('300', 19, 19);
    const erros = daLojaA.filter((l) => l.nivel === 'error');
    // Antes: nenhum erro (a loja em espera não passava pelo contador).
    expect(erros.map((l) => l.volta)).toEqual([11]);
    expect(erros[0].texto).toMatch(/sem resposta há 5 min \(9 tentativas seguidas\)/);
    expect(erros[0].texto).toMatch(/esperando o tempo que o canal pediu/);
    // Nada de consulta antes da hora: as 8 falhas, o 429 e a válida no 9º minuto (t = 540 s, 19ª volta).
    expect(consultas['m-a']).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 19]);
    // A recuperação conta só as tentativas de verdade (nenhuma fictícia nas 9 voltas de espera).
    expect(daLojaA.filter((l) => /voltou a responder/.test(l.texto)).map((l) => [l.volta, l.texto.match(/depois de (\d+) falha/)?.[1]])).toEqual([[19, '9']]);
    // A outra loja segue a cada 30 s (19 consultas) e nunca entra em falha.
    expect(consultas['m-b']).toHaveLength(19);
    expect(daLojaB).toEqual([]);
  });

  it('controle: com 60 s pedidos, o erro sai aos 5 min também (a 11ª volta consulta e falha) — e uma vez só', async () => {
    const { consultas, daLojaA } = await rodar('60', 19, 19);
    expect(daLojaA.filter((l) => l.nivel === 'error').map((l) => l.volta)).toEqual([11]);
    expect(consultas['m-a']).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  });
});
