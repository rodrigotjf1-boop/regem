import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO EDGE (PDF 345cb252, 07/12/2026) — FRENTE D, o transporte do daemon (`fetchT` do `edge/sync-daemon.mjs`):
//  • EDGE-R1-100: a conferência rápida dos pedidos promete 20 s por pergunta, mas cada tentativa recebia o prazo INTEIRO — numa
//    rede lenta, três vezes 20 s e as pausas de 0,6 e 1,2 s ocupavam 61,8 s (o ciclo espera por ela antes do recebimento). Agora o
//    prazo é TOTAL (V106): a nova tentativa recebe só o que sobrou e a pausa que não cabe não acontece.
//  • EDGE-R1-115: a nova tentativa depois de um 502/503/504 não entrava na medida da batida (`novasTentativas`) — a rede que
//    respondia pelo gateway parecia limpa. Agora conta, separada das falhas de abertura (quem as conta é o conector).
// O `fetchT` DO DAEMON TESTADO é avaliado a partir do TEXTO do arquivo (como o `desempenho-r2-daemon.spec` faz com a telemetria),
// com o transporte, o relógio monotônico, o `setTimeout` e o `AbortSignal.timeout` falsos: o relógio só anda quando o transporte
// "demora" ou a pausa "dorme" — o tempo medido é exato e o teste não espera nada de verdade.
// SYNC_DAEMON_DO_TESTE: outra cópia do daemon (a versão antiga, para provar que o teste reprova nela).
const EDGE = join(__dirname, '..', '..', '..', 'edge');
const DAEMON = process.env.SYNC_DAEMON_DO_TESTE || join(EDGE, 'sync-daemon.mjs');
const FONTE = readFileSync(DAEMON, 'utf8').replace(/\r\n/g, '\n');

/** Um módulo do edge "ESM puro, sem import", avaliado como texto (o mesmo código que o daemon importa). */
function carregar(arquivo: string): Record<string, any> {
  const fonte = readFileSync(join(EDGE, arquivo), 'utf8').replace(/\r\n/g, '\n');
  const nomes = [...fonte.matchAll(/^export (?:const|async function|function) (\w+)/gm)].map((x) => x[1]);
  const corpo = fonte.replace(/^export (const|async function|function) /gm, '$1 ') + `\nreturn { ${nomes.join(', ')} };`;
  return new Function(corpo)();
}
const rede = carregar('rede-regras.mjs');
const ritmo = carregar('sync-push-ritmo.mjs');

type Passo = { demora: number | 'tudo'; status?: number; erro?: 'reset' | 'abertura' };
type Chamada = { inicio: number; prazo: number; metodo: string };
type Transporte = {
  fetchT: (url: string, opts?: any, ms?: number) => Promise<any>;
  contagem: { aberturas: number; falhas: number; novasTentativas: number };
  chamadas: Chamada[];
  pausas: number[];
  agora: () => number;
};

/**
 * O `fetchT` do daemon com o mundo falso. `passos`: o que cada tentativa faz — `demora` (ms; 'tudo' = o prazo inteiro que ela
 * recebeu, e então o prazo vence), e o desfecho: `status` (a resposta) ou `erro` ('reset' = a conexão caiu no meio;
 * 'abertura' = não abriu). Sem `status` nem `erro`, a tentativa termina com o prazo vencido (como o `AbortSignal.timeout`).
 */
function transporteDoDaemon(passos: Passo[], tentativas = 3): Transporte {
  const ini = FONTE.indexOf('function causaErro(');
  const funcao = FONTE.indexOf('async function fetchT(', ini);
  const fim = FONTE.indexOf('\n}\n', funcao);
  if (ini < 0 || funcao < 0 || fim < 0) throw new Error('sync-daemon.mjs mudou: o fetchT (e o causaErro antes dele) não foi encontrado');
  const trecho = FONTE.slice(ini, fim + 3);
  let relogio = 0;
  const chamadas: Chamada[] = [];
  const pausas: number[] = [];
  const fila = [...passos];
  const performance = { now: () => relogio };
  const AbortSignal = { timeout: (ms: number) => ({ prazo: ms }) };
  const setTimeout = (fn: () => void, ms: number) => {
    pausas.push(ms);
    relogio += ms;
    Promise.resolve().then(fn);
    return 0;
  };
  const fetchDoUndici = async (_url: string, o: any) => {
    const prazo = Number(o?.signal?.prazo);
    chamadas.push({ inicio: relogio, prazo, metodo: String(o?.method ?? 'GET') });
    const p = fila.shift() ?? { demora: 'tudo' };
    const demora = p.demora === 'tudo' ? prazo : Math.min(p.demora, prazo);
    relogio += demora;
    if (p.erro === 'reset' && demora < prazo) {
      throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) });
    }
    if (p.erro === 'abertura' && demora < prazo) {
      throw Object.assign(new TypeError('fetch failed'), {
        cause: Object.assign(new Error('Connect Timeout Error (attempted address: api.exemplo.test:443, timeout: 3000ms)'), {
          code: 'UND_ERR_CONNECT_TIMEOUT',
        }),
      });
    }
    if (p.status != null && demora < prazo) return { ok: p.status >= 200 && p.status < 300, status: p.status };
    // O prazo da tentativa venceu (o undici rejeita com o AbortError cuja causa é o TimeoutError).
    throw Object.assign(new Error('This operation was aborted'), {
      name: 'AbortError',
      cause: Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }),
    });
  };
  const nomes = [
    'fetchDoUndici', 'AbortSignal', 'setTimeout', 'performance', 'process', 'opcoesDoAgente', 'conectorDoUndici', 'AgenteDoUndici',
    'FETCH_TENTATIVAS', 'FETCH_TIMEOUT_MS', 'ehFalhaDeAbertura', 'pausaAntesDeTentarDeNovo', 'ehTempoEsgotado',
  ];
  class AgenteFalso {
    constructor(readonly opcoes: unknown) {}
  }
  const r = new Function(...nomes, `${trecho}\nreturn { fetchT, contagemNuvem };`)(
    fetchDoUndici, AbortSignal, setTimeout, performance, { env: {} }, rede.opcoesDoAgente, () => () => undefined, AgenteFalso,
    tentativas, 45000, rede.ehFalhaDeAbertura, rede.pausaAntesDeTentarDeNovo, ritmo.ehTempoEsgotado,
  );
  return { fetchT: r.fetchT, contagem: r.contagemNuvem, chamadas, pausas, agora: () => relogio };
}

const URL_LISTA = 'http://nuvem.falsa/api/v1/sync/pedidos-pendentes';
const PRAZO_DA_CONFERENCIA = 20000; // CONFERENCIA_TIMEOUT_MS do daemon

describe('EDGE-R1-100: o prazo da chamada à nuvem é TOTAL (a conferência rápida não passa dos 20 s)', () => {
  it('o cenário do auditor — cada tentativa recebe todo o prazo que tem e vence: 20 s no total, não 61,8 s', async () => {
    const t = transporteDoDaemon([{ demora: 'tudo' }, { demora: 'tudo' }, { demora: 'tudo' }]);
    await expect(t.fetchT(URL_LISTA, { headers: {} }, PRAZO_DA_CONFERENCIA)).rejects.toThrow(/aborted/);
    // antes: 3 tentativas de 20.000 ms e as pausas de 600 e 1.200 ms — 61.800 ms de relógio
    expect(t.agora()).toBeLessThanOrEqual(PRAZO_DA_CONFERENCIA);
    expect(t.chamadas[0].prazo).toBe(PRAZO_DA_CONFERENCIA); // a primeira tentativa recebe o prazo inteiro, como antes
    for (const c of t.chamadas) expect(c.inicio + c.prazo).toBeLessThanOrEqual(PRAZO_DA_CONFERENCIA);
  });

  it('a falha rápida tenta de novo com o que SOBROU: 20.000 − 100 (a falha) − 600 (a pausa) = 19.300 ms', async () => {
    const t = transporteDoDaemon([{ demora: 100, erro: 'reset' }, { demora: 250, status: 200 }]);
    const res = await t.fetchT(URL_LISTA, { headers: {} }, PRAZO_DA_CONFERENCIA);
    expect(res.status).toBe(200);
    expect(t.chamadas.map((c) => c.prazo)).toEqual([20000, 19300]); // antes: [20000, 20000]
    expect(t.pausas).toEqual([600]);
    expect(t.agora()).toBe(100 + 600 + 250);
  });

  it('a pausa que não cabe no que sobrou não acontece: a falha aos 19,6 s termina ali, com o motivo', async () => {
    const t = transporteDoDaemon([{ demora: 19600, erro: 'reset' }, { demora: 50, status: 200 }]);
    await expect(t.fetchT(URL_LISTA, { headers: {} }, PRAZO_DA_CONFERENCIA)).rejects.toThrow(/ECONNRESET.*prazo total de 20 s esgotado/);
    expect(t.chamadas).toHaveLength(1); // antes: dormia 600 ms e tentava de novo com 20 s inteiros
    expect(t.pausas).toEqual([]);
    expect(t.agora()).toBe(19600);
  });

  it('o 503 aos 19,5 s: sem tempo para a pausa e outra tentativa, fica a resposta do gateway (quem chama vê o 503)', async () => {
    const t = transporteDoDaemon([{ demora: 19500, status: 503 }, { demora: 50, status: 200 }]);
    const res = await t.fetchT(URL_LISTA, { headers: {} }, PRAZO_DA_CONFERENCIA);
    expect(res.status).toBe(503); // antes: dormia 600 ms e perguntava de novo — 20,15 s
    expect(t.chamadas).toHaveLength(1);
    expect(t.agora()).toBe(19500);
  });

  it('a falha de ABERTURA ainda tenta de novo na hora, com o que sobrou (o pedido nem saiu — 1.30.16)', async () => {
    const t = transporteDoDaemon([{ demora: 3000, erro: 'abertura' }, { demora: 80, status: 201 }]);
    const res = await t.fetchT(URL_LISTA, { method: 'POST', headers: {}, body: '{}' }, PRAZO_DA_CONFERENCIA);
    expect(res.status).toBe(201);
    expect(t.chamadas.map((c) => c.prazo)).toEqual([20000, 17000]);
    expect(t.pausas).toEqual([]);
  });

  it('controle: a resposta rápida sai na primeira tentativa, com o prazo inteiro', async () => {
    const t = transporteDoDaemon([{ demora: 120, status: 200 }]);
    const res = await t.fetchT(URL_LISTA, { headers: {} }, PRAZO_DA_CONFERENCIA);
    expect(res.status).toBe(200);
    expect(t.chamadas.map((c) => c.prazo)).toEqual([20000]);
    expect(t.agora()).toBe(120);
  });
});

describe('EDGE-R1-115: a nova tentativa pelo gateway (502/503/504) entra na medida da batida', () => {
  it('o cenário do auditor — 503, 502 e enfim 200: três chamadas, duas pausas e DUAS novas tentativas (antes: zero)', async () => {
    const t = transporteDoDaemon([{ demora: 80, status: 503 }, { demora: 80, status: 502 }, { demora: 80, status: 200 }]);
    const res = await t.fetchT(URL_LISTA, { headers: {} });
    expect(res.status).toBe(200);
    expect(t.chamadas).toHaveLength(3);
    expect(t.pausas).toEqual([600, 1200]);
    expect(t.contagem.novasTentativas).toBe(2);
    // separado das falhas de ABERTURA (quem conta é o conector): a conexão abriu e a resposta veio
    expect(t.contagem.falhas).toBe(0);
    expect(t.contagem.aberturas).toBe(0);
  });

  it('controle — duas falhas de transporte e enfim 200: duas novas tentativas (como antes)', async () => {
    const t = transporteDoDaemon([{ demora: 50, erro: 'reset' }, { demora: 50, erro: 'reset' }, { demora: 50, status: 200 }]);
    const res = await t.fetchT(URL_LISTA, { headers: {} });
    expect(res.status).toBe(200);
    expect(t.contagem.novasTentativas).toBe(2);
    expect(t.contagem.falhas).toBe(0);
  });

  it('o 503 na ÚLTIMA tentativa volta a quem chamou e não conta uma nova tentativa que não houve', async () => {
    const t = transporteDoDaemon([{ demora: 80, status: 504 }, { demora: 80, status: 503 }, { demora: 80, status: 503 }]);
    const res = await t.fetchT(URL_LISTA, { headers: {} });
    expect(res.status).toBe(503);
    expect(t.chamadas).toHaveLength(3);
    expect(t.contagem.novasTentativas).toBe(2);
  });

  it('o envio (POST) com 503 não se repete (a nuvem deduplica pelo lote no próximo ciclo) — e não conta', async () => {
    const t = transporteDoDaemon([{ demora: 80, status: 503 }, { demora: 80, status: 201 }]);
    const res = await t.fetchT(URL_LISTA, { method: 'POST', headers: {}, body: '{}' });
    expect(res.status).toBe(503);
    expect(t.chamadas).toHaveLength(1);
    expect(t.contagem.novasTentativas).toBe(0);
  });
});

describe('o daemon usa o prazo total (texto)', () => {
  it('o fim é fixado ao entrar, pelo relógio monotônico, e cada tentativa recebe o que sobrou', () => {
    const corpo = FONTE.slice(FONTE.indexOf('async function fetchT('), FONTE.indexOf('\n}\n', FONTE.indexOf('async function fetchT(')));
    expect(corpo).toMatch(/const fim = performance\.now\(\) \+ /);
    expect(corpo).toMatch(/signal: AbortSignal\.timeout\(prazo\)/);
    expect(corpo).not.toMatch(/AbortSignal\.timeout\(ms\)/);
  });
});
