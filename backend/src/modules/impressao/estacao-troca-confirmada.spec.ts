import { spawn, ChildProcess } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import * as http from 'node:http';
import * as https from 'node:https';
import * as net from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as forge from 'node-forge';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R3-05 (auditoria do edge, rodada 3, 29/11/2026): a busca automática da estação desfazia uma troca de servidor JÁ
// confirmada. A busca testava o endereço antigo (.10, lento); no meio, quem estava no PC confirmou outro endereço (.11) no
// ícone; a resposta atrasada de .10 voltava a fila, o endereço em uso, o arquivo da conexão e o hosts para .10 — e o
// REGEM_API ficava .11. Agora a troca confirmada sobe a GERAÇÃO da conexão e a busca que começou antes dela é descartada.
// O serviço da estação de verdade (edge/estacao-impressao.mjs, um processo) contra dois servidores da loja falsos.
jest.setTimeout(120_000);

const EDGE = join(__dirname, '..', '..', '..', 'edge');
// ESTACAO_DO_TESTE: outra cópia do serviço NA MESMA pasta (ex.: a versão antiga, para provar que o teste reprova nela).
const ESTACAO = process.env.ESTACAO_DO_TESTE || join(EDGE, 'estacao-impressao.mjs');
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

function chaves() {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  });
  return { publica: forge.pki.publicKeyFromPem(publicKey), privada: forge.pki.privateKeyFromPem(privateKey), privadaPem: privateKey };
}
function autoridade(nome: string) {
  const k = chaves();
  const c = forge.pki.createCertificate();
  c.publicKey = k.publica;
  c.serialNumber = '01';
  c.validity.notBefore = new Date(Date.now() - 86_400_000);
  c.validity.notAfter = new Date(Date.now() + 86_400_000);
  const s = [{ name: 'commonName', value: nome }];
  c.setSubject(s);
  c.setIssuer(s);
  c.setExtensions([{ name: 'basicConstraints', cA: true }, { name: 'keyUsage', keyCertSign: true, cRLSign: true }]);
  c.sign(k.privada, forge.md.sha256.create());
  return { k, c, pem: forge.pki.certificateToPem(c) };
}
function certificadoDoServidor(ca: ReturnType<typeof autoridade>) {
  const k = chaves();
  const c = forge.pki.createCertificate();
  c.publicKey = k.publica;
  c.serialNumber = '02';
  c.validity.notBefore = new Date(Date.now() - 86_400_000);
  c.validity.notAfter = new Date(Date.now() + 86_400_000);
  c.setSubject([{ name: 'commonName', value: 'regem.local' }]);
  c.setIssuer(ca.c.subject.attributes);
  c.setExtensions([{ name: 'subjectAltName', altNames: [{ type: 2, value: 'regem.local' }] }]);
  c.sign(ca.k.privada, forge.md.sha256.create());
  return { key: k.privadaPem, cert: forge.pki.certificateToPem(c) };
}

// O servidor da loja falso; `lento.ms` atrasa a resposta do /ping (o endereço antigo que demora a responder).
function servidorDaLoja(tls: { key: string; cert: string }) {
  const lento = { ms: 0 };
  const pedidos: string[] = [];
  const srv = https.createServer(tls, async (req, res) => {
    const url = new URL(req.url || '/', 'https://x');
    pedidos.push(url.pathname);
    for await (const _ of req) { /* lê o corpo */ }
    const json = (s: number, o: unknown) => {
      if (res.writableEnded || res.destroyed) return;
      res.writeHead(s, { 'content-type': 'application/json' });
      res.end(JSON.stringify(o));
    };
    if (url.pathname === '/api/v1/ping') {
      if (lento.ms) await espera(lento.ms);
      return json(200, { regem: true, edge: true, versao: 'teste', banco: true });
    }
    if (url.pathname === '/api/v1/impressao/pendentes') {
      await espera(300);
      return json(200, []);
    }
    if (url.pathname === '/api/v1/impressao/estacao/batida') return json(200, { impressoras: [] });
    if (url.pathname === '/api/v1/impressao/estacao/retidos') return json(200, []);
    return json(404, {});
  });
  return { srv, lento, pedidos };
}
const soquetes = new WeakMap<net.Server, Set<net.Socket>>();
const ouvir = (srv: net.Server, porta: number, ip: string) =>
  new Promise<void>((ok, erro) => {
    const lista = new Set<net.Socket>();
    soquetes.set(srv, lista);
    srv.on('connection', (s: net.Socket) => {
      lista.add(s);
      s.once('close', () => lista.delete(s));
    });
    srv.once('error', erro);
    srv.listen(porta, ip, () => ok());
  });
const fechar = (srv: http.Server | https.Server) =>
  new Promise<void>((ok) => {
    srv.close(() => ok());
    srv.closeAllConnections?.();
    for (const s of soquetes.get(srv) ?? []) s.destroy();
  });
async function portaLivre() {
  const s = net.createServer();
  await ouvir(s, 0, '127.0.0.1');
  const p = (s.address() as net.AddressInfo).port;
  await new Promise((r) => s.close(r));
  return p;
}
async function esperar<T>(oQue: string, f: () => Promise<T | null | false | undefined>, ms = 30_000): Promise<T> {
  const fim = Date.now() + ms;
  let ultimo: unknown;
  while (Date.now() < fim) {
    try {
      const v = await f();
      if (v) return v as T;
    } catch (e) {
      ultimo = e;
    }
    await espera(200);
  }
  throw new Error(`não aconteceu em ${ms / 1000} s: ${oQue}${ultimo ? ` (${String((ultimo as any)?.message ?? ultimo)})` : ''}`);
}

describe('estação de impressão: a troca confirmada vence a busca em curso (EDGE-R3-05, processo real)', () => {
  const caLoja = autoridade('Regem Edge CA');
  const tls = certificadoDoServidor(caLoja);
  let antigo: ReturnType<typeof servidorDaLoja>; // .10 da auditoria
  let novo: ReturnType<typeof servidorDaLoja>; // .11 da auditoria
  let P = 0;
  const processos: ChildProcess[] = [];
  const pastas: string[] = [];

  beforeAll(async () => {
    antigo = servidorDaLoja(tls);
    await ouvir(antigo.srv, 0, '127.0.0.10');
    P = (antigo.srv.address() as net.AddressInfo).port;
    novo = servidorDaLoja(tls);
    await ouvir(novo.srv, P, '127.0.0.11');
  });

  afterAll(async () => {
    for (const p of processos) p.kill();
    await espera(300);
    for (const s of [antigo?.srv, novo?.srv]) if (s?.listening) await fechar(s);
    for (const d of pastas) rmSync(d, { recursive: true, force: true });
  });

  it('a resposta atrasada do endereço antigo não desfaz o endereço que o operador confirmou: fila, conexão, hosts e REGEM_API ficam no novo', async () => {
    const raiz = mkdtempSync(join(tmpdir(), 'regem-estacao-r305-'));
    pastas.push(raiz);
    mkdirSync(join(raiz, 'certs'));
    const caArq = join(raiz, 'certs', 'servidor-ca.pem');
    writeFileSync(caArq, caLoja.pem);
    writeFileSync(
      join(raiz, '.env.local'),
      [`REGEM_API=https://127.0.0.10:${P}/api/v1`, `REGEM_CA=${caArq}`, `ESTACAO_ID=${randomUUID()}`, 'ESTACAO_SEGREDO=segredo-1', 'ESTACAO_NOME=estacao r3-05', ''].join('\r\n'),
    );
    writeFileSync(join(raiz, 'hosts'), '10.1.1.1 intranet.empresa\r\n', 'latin1');
    const painel = await portaLivre();
    const nuvemMorta = await portaLivre(); // ninguém responde: a busca não acha nada pela nuvem
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const k of Object.keys(env)) if (/^(REGEM_|ESTACAO_|EDGE_)/.test(k)) delete env[k];
    Object.assign(env, {
      ESTACAO_RAIZ: raiz,
      ESTACAO_PAINEL_PORTA: String(painel),
      ESTACAO_HOSTS_ARQ: join(raiz, 'hosts'),
      ESTACAO_API_NUVEM: `http://127.0.0.1:${nuvemMorta}/api/v1`,
      ESTACAO_REDE_TESTE: '127.0.0.10,127.0.0.11',
      ESTACAO_SEM_CIFRA: '1',
      ESTACAO_BATIDA_MS: '1500',
      REGEM_PORTA_API: String(P),
      REGEM_PORTA_WEB: String(P),
      APP_VERSION: 'teste-r3-05',
      ESTACAO_CONFIAR_CA_ARQ: join(raiz, 'windows-confiou.pem'),
    });
    const p = spawn(process.execPath, [ESTACAO], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    processos.push(p);
    let log = '';
    p.stdout!.on('data', (d) => (log += d));
    p.stderr!.on('data', (d) => (log += d));
    try {
      const chave = await esperar('a chave do painel', async () => existsSync(join(raiz, 'painel.key')) && readFileSync(join(raiz, 'painel.key'), 'utf8').trim(), 15_000);
      const pedir = (metodo: string, caminho: string, corpo?: unknown) =>
        new Promise<any>((ok, erro) => {
          const dados = corpo === undefined ? null : Buffer.from(JSON.stringify(corpo));
          const req = http.request(
            { host: '127.0.0.1', port: painel, path: caminho, method: metodo, headers: { 'x-painel-chave': chave, ...(dados ? { 'content-type': 'application/json', 'content-length': dados.length } : {}) } },
            (res) => {
              let t = '';
              res.on('data', (d) => (t += d));
              res.on('end', () => ok({ status: res.statusCode, ...JSON.parse(t || '{}') }));
            },
          );
          req.on('error', erro);
          if (dados) req.write(dados);
          req.end();
        });
      // A estação começa no endereço configurado (.10), que responde.
      await esperar('a fila chegar ao endereço antigo', async () => antigo.pedidos.includes('/api/v1/impressao/pendentes'));
      // O endereço antigo passa a demorar: a busca (pelo ícone) fica testando ele…
      antigo.lento.ms = 1200;
      const busca = pedir('POST', '/procurar');
      await esperar('a busca testar o endereço antigo', async () => antigo.pedidos.filter((x) => x === '/api/v1/ping').length > 0);
      // …e, no meio, quem está no PC confirma o endereço novo.
      const troca = await pedir('POST', '/servidor', { endereco: '127.0.0.11', usar: true });
      expect(troca).toMatchObject({ ok: true, usado: true, endereco: '127.0.0.11' });
      // A resposta atrasada do antigo chega depois.
      await busca;
      await espera(1500);
      const s = await pedir('GET', '/estado');
      // antes: o endereço em uso, o arquivo da conexão e o hosts voltavam para .10 — e o REGEM_API ficava .11
      expect(s.conexao).toMatchObject({ alvo: '127.0.0.11', configurado: '127.0.0.11', como: 'digitado' });
      expect(readFileSync(join(raiz, '.env.local'), 'utf8')).toContain(`REGEM_API=https://127.0.0.11:${P}/api/v1`);
      expect(JSON.parse(readFileSync(join(raiz, 'conexao.json'), 'utf8')).alvo).toBe('127.0.0.11');
      const hosts = readFileSync(join(raiz, 'hosts'), 'latin1');
      expect(hosts).not.toMatch(/127\.0\.0\.10 regem\.local/);
      // A fila segue pelo endereço novo.
      const antes = novo.pedidos.filter((x) => x === '/api/v1/impressao/pendentes').length;
      await esperar('a fila no endereço novo', async () => novo.pedidos.filter((x) => x === '/api/v1/impressao/pendentes').length > antes);
      expect(log).toMatch(/chegou depois de uma troca confirmada — descartado/);
    } catch (err) {
      console.error(log);
      throw err;
    }
  });
});
