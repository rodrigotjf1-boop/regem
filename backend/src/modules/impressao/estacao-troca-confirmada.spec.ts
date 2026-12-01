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

// O servidor da loja falso; `lento.ms` atrasa a resposta do /ping (o endereço antigo que demora a responder). `versao`: a que o
// /ping devolve (EDGE-R5-10 separa a versão do antigo da do novo).
function servidorDaLoja(tls: { key: string; cert: string }, versao = 'teste') {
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
      return json(200, { regem: true, edge: true, versao, banco: true });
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

// EDGE-R5-10 (auditoria do edge, rodada 5, 01/12/2026): o "Testar conexão" do ícone começa no servidor .10 (lento); no meio,
// quem está no PC confirma .12; a resposta do teste de .10 chega DEPOIS. O endereço em uso ficava .12, mas o painel passava a
// mostrar o IP .10, a versão do .10 e a latência dele (sobrescrevendo a do .12) — e o ícone preenche o próximo "Trocar
// endereço" com esse IP. Agora toda medição (teste do ícone, batida, fila, vigia) leva a GERAÇÃO da conexão em que saiu; a que
// volta depois de uma troca confirmada é descartada antes de pintar IP, versão ou latência.
describe('estação de impressão: o teste atrasado do endereço antigo não pinta o painel (EDGE-R5-10, processo real)', () => {
  const caLoja = autoridade('Regem Edge CA');
  const tls = certificadoDoServidor(caLoja);
  let antigo: ReturnType<typeof servidorDaLoja>; // .10 da auditoria
  let novo: ReturnType<typeof servidorDaLoja>; // .12 da auditoria
  let P = 0;
  const processos: ChildProcess[] = [];
  const pastas: string[] = [];

  beforeAll(async () => {
    antigo = servidorDaLoja(tls, 'versao-do-10');
    await ouvir(antigo.srv, 0, '127.0.0.10');
    P = (antigo.srv.address() as net.AddressInfo).port;
    novo = servidorDaLoja(tls, 'versao-do-12');
    await ouvir(novo.srv, P, '127.0.0.12');
  });

  afterAll(async () => {
    for (const p of processos) p.kill();
    await espera(300);
    for (const s of [antigo?.srv, novo?.srv]) if (s?.listening) await fechar(s);
    for (const d of pastas) rmSync(d, { recursive: true, force: true });
  });

  it('o IP, a versão e a latência do painel ficam os do .12 confirmado; a resposta do teste diz que foi descartada', async () => {
    const raiz = mkdtempSync(join(tmpdir(), 'regem-estacao-r510-'));
    pastas.push(raiz);
    mkdirSync(join(raiz, 'certs'));
    const caArq = join(raiz, 'certs', 'servidor-ca.pem');
    writeFileSync(caArq, caLoja.pem);
    writeFileSync(
      join(raiz, '.env.local'),
      [`REGEM_API=https://127.0.0.10:${P}/api/v1`, `REGEM_CA=${caArq}`, `ESTACAO_ID=${randomUUID()}`, 'ESTACAO_SEGREDO=segredo-1', 'ESTACAO_NOME=estacao r5-10', ''].join('\r\n'),
    );
    writeFileSync(join(raiz, 'hosts'), '10.1.1.1 intranet.empresa\r\n', 'latin1');
    const painel = await portaLivre();
    const nuvemMorta = await portaLivre();
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const k of Object.keys(env)) if (/^(REGEM_|ESTACAO_|EDGE_)/.test(k)) delete env[k];
    Object.assign(env, {
      ESTACAO_RAIZ: raiz,
      ESTACAO_PAINEL_PORTA: String(painel),
      ESTACAO_HOSTS_ARQ: join(raiz, 'hosts'),
      ESTACAO_API_NUVEM: `http://127.0.0.1:${nuvemMorta}/api/v1`,
      ESTACAO_REDE_TESTE: '127.0.0.10,127.0.0.12',
      ESTACAO_SEM_CIFRA: '1',
      ESTACAO_BATIDA_MS: '600000', // só a batida da partida: a latência do painel vem do teste (como na auditoria)
      REGEM_PORTA_API: String(P),
      REGEM_PORTA_WEB: String(P),
      APP_VERSION: 'teste-r5-10',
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
      await esperar('a fila chegar ao .10', async () => antigo.pedidos.includes('/api/v1/impressao/pendentes'));
      // "Testar conexão" no .10, que agora demora (a auditoria: 350 ms; aqui 1,5 s para a troca caber no meio com folga).
      antigo.lento.ms = 1500;
      const pingsAntes = antigo.pedidos.filter((x) => x === '/api/v1/ping').length;
      const teste = pedir('POST', '/testar');
      await esperar('o teste chegar ao .10', async () => antigo.pedidos.filter((x) => x === '/api/v1/ping').length > pingsAntes);
      // No meio, quem está no PC confirma o .12 (rápido).
      const troca = await pedir('POST', '/servidor', { endereco: '127.0.0.12', usar: true });
      expect(troca).toMatchObject({ ok: true, usado: true, endereco: '127.0.0.12', versao: 'versao-do-12' });
      // A resposta do teste do .10 chega depois da troca.
      const r = await teste;
      const s = await pedir('GET', '/estado');
      // antes: alvo .12, mas ip .10, versaoServidor "versao-do-10" e latenciaMs ~1500 (a do teste antigo)
      expect(s.conexao).toMatchObject({ alvo: '127.0.0.12', configurado: '127.0.0.12', ip: '127.0.0.12', versaoServidor: 'versao-do-12' });
      expect(s.conexao.latenciaMs).toBeLessThan(1000);
      expect(s.conexao.ultimoIp).toBe('127.0.0.12');
      // O ícone recebe a medição do .10 marcada como descartada (e o endereço em uso agora), não um "ligado ao .10".
      expect(r).toMatchObject({ ok: true, alvo: '127.0.0.10', descartado: true, agora: '127.0.0.12' });
      expect(log).toMatch(/medição de 127\.0\.0\.10 chegou depois de uma troca confirmada — descartada/);
    } catch (err) {
      console.error(log);
      throw err;
    }
  });
});
