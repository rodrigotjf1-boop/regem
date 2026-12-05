import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R1-65 (auditoria do edge, rodada 1 do prompt único, 04/12/2026) — o proxy HTTPS do servidor da loja (edge-web.mjs) deixava
// o aparelho esperando quando a resposta do Next interno parava no meio: o navegador recebia o começo da página, a conexão ficava
// ABERTA e nada ia ao log. O cenário do auditor: encaminhador HTTP real; o Next responde 200 com o começo da página e o fluxo cai;
// e o controle, com a página inteira. O miolo (encaminhar-ao-app.mjs) é avaliado como texto — o mesmo código do edge-web.
const EDGE = join(__dirname, '..', '..', '..', 'edge');
jest.setTimeout(30_000);

function carregarMjs(arquivo: string): Record<string, any> {
  const fonte = readFileSync(join(EDGE, arquivo), 'utf8');
  const nomes = [...fonte.matchAll(/^export (?:const|async function|function) (\w+)/gm)].map((m) => m[1]);
  const corpo = fonte.replace(/^export (const|async function|function) /gm, '$1 ') + `\nreturn { ${nomes.join(', ')} };`;
  return new Function(corpo)();
}
const { encaminharAoApp } = carregarMjs('encaminhar-ao-app.mjs');

type Servidor = { porta: number; fechar: () => Promise<void> };
/** Servidor HTTP em 127.0.0.1 numa porta livre; `fechar` derruba os soquetes abertos (V71: servidor falso em teste). */
async function subir(tratar: http.RequestListener): Promise<Servidor> {
  const s = http.createServer(tratar);
  const soquetes = new Set<any>();
  s.on('connection', (c) => {
    soquetes.add(c);
    c.on('close', () => soquetes.delete(c));
  });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', () => ok()));
  return {
    porta: (s.address() as AddressInfo).port,
    fechar: () =>
      new Promise<void>((ok) => {
        for (const c of soquetes) c.destroy();
        s.close(() => ok());
      }),
  };
}

/** O proxy como o edge-web o monta, sobre HTTP (o TLS da frente não muda o encaminhamento). */
function proxyPara(portaDoApp: number, linhas: Array<[string, string]>) {
  return subir((req, res) => encaminharAoApp(req, res, { http, host: '127.0.0.1', porta: portaDoApp, registrarFalha: (t: string, m: string) => linhas.push([t, m]) }));
}

/** O aparelho: o que chegou, se a resposta terminou ("fim"), caiu ("queda") ou ficou aberta até o prazo ("aberta"). */
function pedir(porta: number, caminho: string, prazoMs = 2_000, aoReceber?: (req: http.ClientRequest) => void) {
  return new Promise<{ status: number | null; corpo: string; desfecho: 'fim' | 'queda' | 'aberta' }>((ok) => {
    let corpo = '';
    let status: number | null = null;
    let feito = false;
    const fim = (desfecho: 'fim' | 'queda' | 'aberta') => {
      if (feito) return;
      feito = true;
      clearTimeout(t);
      req.destroy();
      ok({ status, corpo, desfecho });
    };
    const req = http.get({ host: '127.0.0.1', port: porta, path: caminho, agent: false }, (res) => {
      status = res.statusCode ?? null;
      res.setEncoding('utf8');
      res.on('data', (d) => {
        corpo += d;
        aoReceber?.(req);
      });
      res.on('end', () => fim('fim'));
      res.on('aborted', () => fim('queda'));
      res.on('error', () => fim('queda'));
      res.on('close', () => fim(res.complete ? 'fim' : 'queda'));
    });
    req.on('error', () => fim('queda'));
    const t = setTimeout(() => fim('aberta'), prazoMs);
  });
}

describe('EDGE-R1-65 — o proxy do app com a resposta do Next interrompida', () => {
  const abertos: Servidor[] = [];
  afterEach(async () => {
    while (abertos.length) await abertos.pop()!.fechar();
  });

  it('controle: a página inteira chega ao aparelho e nada vai ao log', async () => {
    const app = await subir((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.write('<html>inicio-');
      setTimeout(() => res.end('resto</html>'), 30);
    });
    abertos.push(app);
    const linhas: Array<[string, string]> = [];
    const proxy = await proxyPara(app.porta, linhas);
    abertos.push(proxy);
    const r = await pedir(proxy.porta, '/pdv?x=1');
    expect(r).toEqual({ status: 200, corpo: '<html>inicio-resto</html>', desfecho: 'fim' });
    expect(linhas).toEqual([]);
  });

  it('o fluxo do Next cai depois do 200 e do começo da página: a resposta do aparelho é encerrada e a falha vai ao log', async () => {
    const app = await subir((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.write('<html>inicio-');
      setTimeout(() => res.socket?.destroy(), 30); // o Next interno caiu no meio da página
    });
    abertos.push(app);
    const linhas: Array<[string, string]> = [];
    const proxy = await proxyPara(app.porta, linhas);
    abertos.push(proxy);
    const r = await pedir(proxy.porta, '/pdv?token=segredo');
    // Antes: o aparelho recebia o começo e a conexão ficava ABERTA (o prazo vencia) — e o log vazio.
    expect(r.desfecho).toBe('queda');
    expect(r.status).toBe(200);
    expect(r.corpo).toBe('<html>inicio-');
    expect(linhas).toHaveLength(1);
    expect(linhas[0][0]).toBe('proxy ECONNRESET');
    expect(linhas[0][1]).toMatch(/^no meio da resposta de GET \/pdv \(\d+ ms; Next interno em 127\.0\.0\.1:\d+\): /);
    expect(linhas[0][1]).not.toContain('segredo'); // só o caminho, sem a consulta
  });

  it('o Next fora (porta fechada): 502 "App iniciando" com a causa no log (EDGE-R1-08 continua)', async () => {
    const livre = await subir(() => undefined);
    const porta = livre.porta;
    await livre.fechar();
    const linhas: Array<[string, string]> = [];
    const proxy = await proxyPara(porta, linhas);
    abertos.push(proxy);
    const r = await pedir(proxy.porta, '/balcao');
    expect(r).toEqual({ status: 502, corpo: 'App iniciando, tente de novo em instantes.', desfecho: 'fim' });
    expect(linhas).toHaveLength(1);
    expect(linhas[0][0]).toBe('proxy ECONNREFUSED');
    expect(linhas[0][1]).toMatch(/^antes da resposta de GET \/balcao /);
  });

  it('o aparelho sai no meio (trocou de tela): a conexão interna é solta e nada vai ao log', async () => {
    let internaFechou!: () => void;
    const fechou = new Promise<void>((ok) => (internaFechou = ok));
    const app = await subir((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.write('<html>inicio-'); // e não termina: o app ainda está montando a página
      req.socket.on('close', () => internaFechou());
    });
    abertos.push(app);
    const linhas: Array<[string, string]> = [];
    const proxy = await proxyPara(app.porta, linhas);
    abertos.push(proxy);
    const r = await pedir(proxy.porta, '/kds', 2_000, (req) => req.destroy());
    expect(r.corpo).toBe('<html>inicio-');
    await expect(Promise.race([fechou.then(() => 'solta'), new Promise((ok) => setTimeout(() => ok('presa'), 2_000))])).resolves.toBe('solta');
    await new Promise((ok) => setTimeout(ok, 50));
    expect(linhas).toEqual([]);
  });

  it('o edge-web encaminha a página por este miolo (o mesmo código testado aqui)', () => {
    const s = readFileSync(join(EDGE, 'edge-web.mjs'), 'utf8');
    expect(s).toContain("import { encaminharAoApp } from './encaminhar-ao-app.mjs';");
    expect(s).toMatch(/encaminharAoApp\(req, res, \{ http, host: '127\.0\.0\.1', porta: INNER, registrarFalha \}\)/);
    expect(s).not.toMatch(/upRes\.pipe\(res\)/); // nenhum encaminhamento paralelo fora do miolo
  });
});
