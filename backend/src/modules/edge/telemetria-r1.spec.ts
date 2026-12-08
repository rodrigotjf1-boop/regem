import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConsoleLogger } from '@nestjs/common';
import { throwError } from 'rxjs';
import { TelemetriaInterceptor } from './telemetria.interceptor';
import { EdgeService } from './edge.service';
import { TelemetriaLogger } from '../../common/telemetria-logger';
import { ESPERA_INICIAL_MS, JanelaDaTelemetria } from './envio-da-telemetria';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R1-101 (auditoria do Edge, PDF 345cb252, 07/12/2026): os três remetentes de telemetria do servidor da loja — o interceptor do
// 5xx da API, o erro da tela encaminhado (`encaminharErroCliente`) e o `logger.error` (`TelemetriaLogger`; o 5xx da API passa por ele
// também, pelo filtro de exceções) — marcavam a janela de 5 min ANTES de enviar, por um `fetch` solto que engolia a falha. O cenário
// do auditor: o mesmo erro duas vezes; a 1ª tentativa recebe EAI_AGAIN (o nome não resolveu, o pedido nem saiu); o transporte volta
// antes do 2º, dentro dos 5 min — uma tentativa e ZERO recebimentos. Agora: o cliente compartilhado (a abertura que falha tenta de
// novo na hora — V121) e a janela só depois da CONFIRMAÇÃO da nuvem (V142).
// A nuvem é um transporte falso (o `transporteDaNuvem` de cada remetente e o `fetch` global — o código antigo chamava o global; a
// prova no antigo troca SÓ os arquivos dos remetentes pela cópia da base, V137).

const NUVEM = 'https://nuvem.teste/api/v1';
const fetchOriginal = (global as any).fetch;
const ENV = ['EDGE_MODE', 'CLOUD_API', 'SYNC_TOKEN'] as const;
const envAntes: Record<string, string | undefined> = {};

beforeAll(() => {
  for (const k of ENV) envAntes[k] = process.env[k];
  process.env.EDGE_MODE = 'true';
  process.env.CLOUD_API = NUVEM;
  process.env.SYNC_TOKEN = 'tok-telemetria';
});
afterAll(() => {
  (global as any).fetch = fetchOriginal;
  for (const k of ENV) {
    if (envAntes[k] === undefined) delete process.env[k];
    else process.env[k] = envAntes[k];
  }
});

/** O nome da nuvem não resolveu — o pedido nem saiu (como o undici a lança). */
const falhaDeNome = () =>
  Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new Error('getaddrinfo EAI_AGAIN nuvem.teste'), { code: 'EAI_AGAIN', hostname: 'nuvem.teste' }),
  });
const resposta = (status: number, texto: string) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => JSON.parse(texto),
  text: async () => texto,
});

/**
 * A nuvem falsa: `roteiro(n)` decide a n-ésima chamada ('nome' = EAI_AGAIN; um número = esse status com o corpo dado; 'ok' = 201
 * `{ ok: true }`, o que a rota devolve). `recebidos` = os avisos que a nuvem CONFIRMOU.
 */
function nuvemFalsa(roteiro: (n: number) => 'nome' | 'ok' | { status: number; corpo: string }) {
  const recebidos: any[] = [];
  let n = 0;
  const transporte = jest.fn(async (url: string, pedido: any) => {
    n++;
    expect(url).toBe(`${NUVEM}/edge/telemetria`);
    expect(pedido.headers['x-sync-token']).toBe('tok-telemetria');
    const r = roteiro(n);
    if (r === 'nome') throw falhaDeNome();
    if (r === 'ok') {
      recebidos.push(JSON.parse(pedido.body));
      return resposta(201, '{"ok":true}');
    }
    return resposta(r.status, r.corpo);
  });
  (global as any).fetch = transporte;
  return { transporte, recebidos };
}

/** Deixa o envio em segundo plano terminar (o envio não espera relógio: a abertura que falha tenta de novo na hora). */
async function assentar() {
  for (let i = 0; i < 40; i++) await new Promise((ok) => setImmediate(ok));
}

describe('EDGE-R1-101: o interceptor do 5xx da API', () => {
  function interceptor(transporte: any): TelemetriaInterceptor {
    const i: any = new TelemetriaInterceptor(); // lê EDGE_MODE, CLOUD_API e SYNC_TOKEN ao nascer
    i.transporteDaNuvem = transporte;
    return i;
  }
  /** Um erro na API local (sem status = 500), como o Nest o entrega ao interceptor. */
  async function erroNaApi(i: TelemetriaInterceptor, mensagem: string) {
    const ctx: any = { switchToHttp: () => ({ getRequest: () => ({ url: '/api/v1/vendas', method: 'POST' }) }) };
    const next: any = { handle: () => throwError(() => new Error(mensagem)) };
    let devolvido: unknown;
    await new Promise<void>((ok) => i.intercept(ctx, next).subscribe({ error: (e) => ((devolvido = e), ok()), complete: () => ok() }));
    expect((devolvido as Error)?.message).toBe(mensagem); // a resposta da API não muda
    await assentar();
  }

  it('o cenário do auditor: a 1ª tentativa com EAI_AGAIN — a abertura que falha tenta de novo na hora e a nuvem recebe', async () => {
    const { transporte, recebidos } = nuvemFalsa((n) => (n === 1 ? 'nome' : 'ok'));
    const i = interceptor(transporte);
    await erroNaApi(i, 'relation "x" does not exist (1)');
    await erroNaApi(i, 'relation "x" does not exist (2)'); // o mesmo erro (os números não contam), dentro dos 5 min
    // Antes: uma tentativa e zero recebimentos.
    expect(transporte).toHaveBeenCalledTimes(2);
    expect(recebidos.map((r) => [r.origem, r.tipo, r.mensagem])).toEqual([['api', 'http_500', 'relation "x" does not exist (1)']]);
  });

  it('a nuvem fora nas 3 tentativas do 1º erro e de volta antes do 2º: o 2º vai e chega; depois, a janela vale', async () => {
    let fora = true;
    const { transporte, recebidos } = nuvemFalsa(() => (fora ? 'nome' : 'ok'));
    const i = interceptor(transporte);
    await erroNaApi(i, 'timeout ao ler o estoque');
    expect(recebidos).toEqual([]);
    expect(transporte).toHaveBeenCalledTimes(3); // as tentativas da abertura (TENTATIVAS_PADRAO)
    fora = false;
    await erroNaApi(i, 'timeout ao ler o estoque'); // antes: calado pela janela marcada no envio que falhou
    expect(recebidos.map((r) => r.mensagem)).toEqual(['timeout ao ler o estoque']);
    await erroNaApi(i, 'timeout ao ler o estoque'); // confirmado há pouco: dentro da janela, não repete
    expect(transporte).toHaveBeenCalledTimes(4);
    expect(recebidos).toHaveLength(1);
  });

  it.each([
    ['503 do gateway', { status: 503, corpo: 'Service Unavailable' }],
    ['200 com a página de um portal da rede', { status: 200, corpo: '<html>entre no wi-fi</html>' }],
    ['429 da nuvem', { status: 429, corpo: '{"message":"ThrottlerException"}' }],
  ])('%s não é confirmação: o próximo igual vai', async (_nome, r) => {
    const { transporte, recebidos } = nuvemFalsa((n) => (n === 1 ? r : 'ok'));
    const i = interceptor(transporte);
    await erroNaApi(i, `falha sem confirmação ${_nome}`);
    await erroNaApi(i, `falha sem confirmação ${_nome}`);
    expect(transporte).toHaveBeenCalledTimes(2); // antes: 1
    expect(recebidos).toHaveLength(1); // antes: 0
  });

  it('o mesmo erro durante o envio em andamento não abre outro envio (a reserva)', async () => {
    let liberar!: () => void;
    const segura = new Promise<void>((ok) => (liberar = ok));
    const recebidos: any[] = [];
    const transporte = jest.fn(async (_url: string, pedido: any) => {
      await segura;
      recebidos.push(JSON.parse(pedido.body));
      return resposta(201, '{"ok":true}');
    });
    (global as any).fetch = transporte;
    const i = interceptor(transporte);
    for (let k = 0; k < 3; k++) await erroNaApi(i, 'deadlock detected');
    expect(transporte).toHaveBeenCalledTimes(1);
    liberar();
    await assentar();
    expect(recebidos).toHaveLength(1);
    await erroNaApi(i, 'deadlock detected');
    expect(transporte).toHaveBeenCalledTimes(1);
  });
});

describe('EDGE-R1-101: o erro da tela encaminhado pelo servidor da loja (`encaminharErroCliente`)', () => {
  function servico(transporte: any): any {
    const s: any = new EdgeService({} as any);
    s.transporteDaNuvem = transporte;
    return s;
  }

  it('o cenário do auditor: dois erros iguais do navegador; a 1ª tentativa com EAI_AGAIN — a nuvem recebe', async () => {
    const { transporte, recebidos } = nuvemFalsa((n) => (n === 1 ? 'nome' : 'ok'));
    const s = servico(transporte);
    expect(await s.encaminharErroCliente({ mensagem: 'TypeError: x is undefined (linha 10)', url: '/pdv' })).toEqual({ ok: true });
    await assentar();
    expect(await s.encaminharErroCliente({ mensagem: 'TypeError: x is undefined (linha 10)', url: '/pdv' })).toEqual({ ok: true });
    await assentar();
    expect(transporte).toHaveBeenCalledTimes(2); // antes: 1
    expect(recebidos.map((r) => [r.origem, r.tipo, r.mensagem])).toEqual([['frontend', 'front', 'TypeError: x is undefined (linha 10)']]);
  });

  it('a nuvem fora no 1º e de volta antes do 2º: o 2º vai e chega', async () => {
    let fora = true;
    const { transporte, recebidos } = nuvemFalsa(() => (fora ? 'nome' : 'ok'));
    const s = servico(transporte);
    await s.encaminharErroCliente({ mensagem: 'ChunkLoadError: o pedaço 7 não carregou' });
    await assentar();
    expect(recebidos).toEqual([]);
    fora = false;
    await s.encaminharErroCliente({ mensagem: 'ChunkLoadError: o pedaço 7 não carregou' });
    await assentar();
    expect(recebidos.map((r) => r.mensagem)).toEqual(['ChunkLoadError: o pedaço 7 não carregou']); // antes: nenhum
  });
});

describe('EDGE-R1-101: o `logger.error` do servidor da loja (`TelemetriaLogger`)', () => {
  beforeAll(() => {
    jest.spyOn(ConsoleLogger.prototype, 'error').mockImplementation(() => undefined); // sem o texto no console do teste
  });
  afterAll(() => jest.restoreAllMocks());

  it('o mesmo erro duas vezes; a 1ª tentativa com EAI_AGAIN — a nuvem recebe', async () => {
    const { transporte, recebidos } = nuvemFalsa((n) => (n === 1 ? 'nome' : 'ok'));
    (TelemetriaLogger as any).transporteDaNuvem = transporte;
    const l = new TelemetriaLogger();
    l.error('HTTP 500 POST /api/v1/caixa: conexão perdida', undefined, 'HTTP 5xx');
    await assentar();
    l.error('HTTP 500 POST /api/v1/caixa: conexão perdida', undefined, 'HTTP 5xx');
    await assentar();
    expect(transporte).toHaveBeenCalledTimes(2); // antes: 1
    expect(recebidos.map((r) => [r.origem, r.tipo])).toEqual([['backend', 'log:HTTP 5xx']]);
  });

  it('a nuvem fora no 1º e de volta antes do 2º: o 2º vai e chega', async () => {
    let fora = true;
    const { transporte, recebidos } = nuvemFalsa(() => (fora ? 'nome' : 'ok'));
    (TelemetriaLogger as any).transporteDaNuvem = transporte;
    const l = new TelemetriaLogger();
    l.error('o poller da 99 parou', undefined, 'Food99');
    await assentar();
    fora = false;
    l.error('o poller da 99 parou', undefined, 'Food99');
    await assentar();
    expect(recebidos.map((r) => r.mensagem)).toEqual(['o poller da 99 parou']); // antes: nenhum
  });
});

describe('EDGE-R1-101: a janela e a espera', () => {
  it('a janela de 5 min conta da CONFIRMAÇÃO, não do início do envio', () => {
    let t = 0;
    const j = new JanelaDaTelemetria(5 * 60_000, () => t);
    expect(j.reservar('k')).toBe(true);
    t = 4 * 60_000; // a nuvem demorou (ou as tentativas)
    j.concluir('k', true);
    t = 6 * 60_000; // 6 min depois do início, 2 min depois da confirmação
    expect(j.reservar('k')).toBe('repetido');
    t = 9 * 60_000 + 1;
    expect(j.reservar('k')).toBe(true);
  });

  it('uma falha não espera; duas seguidas esperam 5 s, depois 10 s…; a confirmação zera', () => {
    let t = 0;
    const j = new JanelaDaTelemetria(5 * 60_000, () => t);
    expect(j.reservar('a')).toBe(true);
    j.concluir('a', false);
    expect(j.reservar('a')).toBe(true); // a falha passageira não cala o próximo
    j.concluir('a', false);
    expect(j.reservar('b')).toBe('esperando'); // a nuvem fora: sem rajada de chamadas
    t += ESPERA_INICIAL_MS;
    expect(j.reservar('b')).toBe(true);
    j.concluir('b', false);
    t += ESPERA_INICIAL_MS;
    expect(j.reservar('b')).toBe('esperando');
    t += ESPERA_INICIAL_MS;
    expect(j.reservar('b')).toBe(true);
    j.concluir('b', true);
    expect(j.reservar('c')).toBe(true); // confirmou: a espera zerou
  });
});

// Z-L2 (auditoria do Edge, PDF 345cb252, achado lateral da integração): na NUVEM, o `registrarTelemetria` avisava a distribuição
// (DIST_ALERT_WEBHOOK) por um `fetch` solto, sem prazo e com `.catch(() => {})` — o gancho fora do ar (500) ou a rede que falhava não
// deixavam rastro, e um endereço pendurado segurava a conexão sem limite. Agora: `fetchExterno` (prazo) e o log da falha.
describe('Z-L2: o alerta da distribuição pelo `registrarTelemetria` (nuvem)', () => {
  const GANCHO = 'https://alertas.distribuicao.teste/gancho';
  const EMPRESA = '00000000-0000-4000-8000-0000000000a1';
  let ganchoAntes: string | undefined;
  beforeAll(() => {
    ganchoAntes = process.env.DIST_ALERT_WEBHOOK;
    process.env.DIST_ALERT_WEBHOOK = GANCHO;
  });
  afterAll(() => {
    if (ganchoAntes === undefined) delete process.env.DIST_ALERT_WEBHOOK;
    else process.env.DIST_ALERT_WEBHOOK = ganchoAntes;
    (global as any).fetch = fetchOriginal;
  });

  /** O banco falso responde se o insert foi a 1ª ocorrência (`inserido`) — só a 1ª (ou o `fatal`) avisa a distribuição. */
  function servico(primeira = true) {
    const db = { execute: jest.fn(async () => ({ rows: [{ inserido: primeira }] })) };
    const s: any = new EdgeService(db as any);
    const avisos: string[] = [];
    jest.spyOn(s.logger, 'warn').mockImplementation((m: any) => {
      avisos.push(String(m));
    });
    jest.spyOn(s.logger, 'error').mockImplementation(() => undefined);
    return { s, avisos };
  }
  const doAlerta = (avisos: string[]) => avisos.filter((a) => /alerta da distribuição/.test(a));

  it('o gancho responde 500: a falha fica no log, sem o endereço (antes: calada)', async () => {
    const chamadas: string[] = [];
    (global as any).fetch = jest.fn(async (url: string) => {
      chamadas.push(url);
      return resposta(500, 'erro interno');
    });
    const { s, avisos } = servico();
    expect(await s.registrarTelemetria(EMPRESA, { origem: 'sync', mensagem: 'o ciclo falhou' })).toEqual({ ok: true });
    await assentar();
    expect(chamadas).toEqual([GANCHO]);
    expect(doAlerta(avisos)).toEqual([expect.stringMatching(/HTTP 500/)]);
    expect(avisos.join('\n')).not.toContain('alertas.distribuicao.teste');
  });

  it('a rede falha: a falha fica no log (antes: calada)', async () => {
    (global as any).fetch = jest.fn(async () => {
      throw falhaDeNome();
    });
    const { s, avisos } = servico();
    expect(await s.registrarTelemetria(EMPRESA, { origem: 'sync', mensagem: 'o ciclo falhou de novo' })).toEqual({ ok: true });
    await assentar();
    expect(doAlerta(avisos)).toEqual([expect.stringMatching(/não foi entregue/)]);
  });

  it('o envio leva prazo — o gancho pendurado não segura a conexão sem limite (antes: sem `signal`)', async () => {
    let sinal: unknown;
    (global as any).fetch = jest.fn(async (_url: string, pedido: any) => {
      sinal = pedido?.signal;
      return resposta(204, '');
    });
    const { s, avisos } = servico();
    await s.registrarTelemetria(EMPRESA, { origem: 'api', nivel: 'fatal', mensagem: 'a API caiu' });
    await assentar();
    expect(sinal).toBeInstanceOf(AbortSignal);
    expect(doAlerta(avisos)).toEqual([]); // entregue: nada no log
  });

  it('a 2ª ocorrência do mesmo erro (não fatal) não chama o gancho', async () => {
    const transporte = jest.fn(async () => resposta(204, ''));
    (global as any).fetch = transporte;
    const { s } = servico(false);
    await s.registrarTelemetria(EMPRESA, { origem: 'sync', mensagem: 'o ciclo falhou' });
    await assentar();
    expect(transporte).not.toHaveBeenCalled();
  });
});

describe('EDGE-R1-101: a rede pelo cliente compartilhado (V121, ERR-1423)', () => {
  const semComentarios = (texto: string) => texto.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const fetchSolto = (texto: string) => texto.match(/(?<![\w.$])fetch\(/g) ?? [];

  it('nenhum `fetch` solto no interceptor, no logger e no `encaminharErroCliente`', () => {
    for (const arq of [join(__dirname, 'telemetria.interceptor.ts'), join(__dirname, '..', '..', 'common', 'telemetria-logger.ts')]) {
      const fonte = semComentarios(readFileSync(arq, 'utf8'));
      expect([arq, fetchSolto(fonte)]).toEqual([arq, []]);
      expect(fonte).toMatch(/enviarTelemetria\(/);
    }
    const svc = semComentarios(readFileSync(join(__dirname, 'edge.service.ts'), 'utf8'));
    const corpo = svc.slice(svc.indexOf('async encaminharErroCliente('), svc.indexOf('async enviarLogs('));
    expect(corpo.length).toBeGreaterThan(200);
    expect(fetchSolto(corpo)).toEqual([]);
    expect(corpo).toMatch(/enviarTelemetria\(/);
  });

  it('nenhum `fetch` solto no alerta da distribuição (`registrarTelemetria`, Z-L2)', () => {
    const svc = semComentarios(readFileSync(join(__dirname, 'edge.service.ts'), 'utf8'));
    const corpo = svc.slice(svc.indexOf('async registrarTelemetria('), svc.indexOf('async encaminharErroCliente('));
    expect(corpo.length).toBeGreaterThan(200);
    expect(fetchSolto(corpo)).toEqual([]);
    expect(corpo).toMatch(/fetchExterno\(/);
  });
});
