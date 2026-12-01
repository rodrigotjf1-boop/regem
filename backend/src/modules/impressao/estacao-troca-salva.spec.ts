import { spawn, ChildProcess } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import * as http from 'node:http';
import * as https from 'node:https';
import * as net from 'node:net';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as forge from 'node-forge';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R4-05 (auditoria do edge, rodada 4, 30/11/2026): a estação confirmava a troca do servidor mesmo quando o endereço NÃO
// ficava salvo — o teste de rede passava, o Windows recusava gravar a configuração (.env.local), a estação devolvia ok=true e
// usado=true e usava o novo em memória; a configuração de partida seguia a antiga e, depois do reinício, voltava ao antigo; só
// o log avisava e o ícone fechava a janela como sucesso. Agora a resposta diz `salvo: false` com o motivo, o estado do painel
// traz `conexao.naoSalvo` (o ícone avisa "vale só até o serviço reiniciar" e oferece tentar de novo) e a nova tentativa, com
// a gravação aceita, salva de verdade. O serviço da estação de verdade (edge/estacao-impressao.mjs, um processo) contra dois
// servidores da loja falsos, com a gravação recusada seguida de um reinício.
jest.setTimeout(120_000);

const EDGE = join(__dirname, '..', '..', '..', 'edge');
// ESTACAO_DO_TESTE: outra cópia do serviço NA MESMA pasta (ex.: a versão antiga, para provar que o teste reprova nela).
const ESTACAO = process.env.ESTACAO_DO_TESTE || join(EDGE, 'estacao-impressao.mjs');
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const noWindows = process.platform === 'win32' ? it : it.skip; // o atributo "somente leitura" é o que o Windows recusa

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

function servidorDaLoja(tls: { key: string; cert: string }) {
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
    if (url.pathname === '/api/v1/ping') return json(200, { regem: true, edge: true, versao: 'teste', banco: true });
    if (url.pathname === '/api/v1/impressao/pendentes') {
      await espera(300);
      return json(200, []);
    }
    if (url.pathname === '/api/v1/impressao/estacao/batida') return json(200, { impressoras: [] });
    if (url.pathname === '/api/v1/impressao/estacao/retidos') return json(200, []);
    return json(404, {});
  });
  return { srv, pedidos };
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

describe('estação de impressão: a troca de servidor diz se o endereço ficou salvo (EDGE-R4-05, processo real)', () => {
  const caLoja = autoridade('Regem Edge CA');
  const tls = certificadoDoServidor(caLoja);
  let antigo: ReturnType<typeof servidorDaLoja>;
  let novo: ReturnType<typeof servidorDaLoja>;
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
    for (const d of pastas) {
      try { chmodSync(join(d, '.env.local'), 0o644); } catch { /* já saiu */ }
      rmSync(d, { recursive: true, force: true });
    }
  });

  noWindows('o Windows recusa gravar → salvo:false com o motivo e o aviso no painel; depois do reinício, o antigo; a nova tentativa salva', async () => {
    const raiz = mkdtempSync(join(tmpdir(), 'regem-estacao-r405-'));
    pastas.push(raiz);
    mkdirSync(join(raiz, 'certs'));
    const caArq = join(raiz, 'certs', 'servidor-ca.pem');
    writeFileSync(caArq, caLoja.pem);
    const envArq = join(raiz, '.env.local');
    writeFileSync(
      envArq,
      [`REGEM_API=https://127.0.0.10:${P}/api/v1`, `REGEM_CA=${caArq}`, `ESTACAO_ID=${randomUUID()}`, 'ESTACAO_SEGREDO=segredo-1', 'ESTACAO_NOME=estacao r4-05', ''].join('\r\n'),
    );
    writeFileSync(join(raiz, 'hosts'), '10.1.1.1 intranet.empresa\r\n', 'latin1');
    const nuvemMorta = await portaLivre();
    let log = '';
    // Sobe o serviço (uma "partida" da estação) e devolve como falar com o painel dele.
    const subir = async () => {
      const painel = await portaLivre();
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
        APP_VERSION: 'teste-r4-05',
        ESTACAO_CONFIAR_CA_ARQ: join(raiz, 'windows-confiou.pem'),
      });
      const chaveArq = join(raiz, 'painel.key');
      const p = spawn(process.execPath, [ESTACAO], { env, stdio: ['ignore', 'pipe', 'pipe'] });
      processos.push(p);
      p.stdout!.on('data', (d) => (log += d));
      p.stderr!.on('data', (d) => (log += d));
      const chave = await esperar('a chave do painel', async () => existsSync(chaveArq) && readFileSync(chaveArq, 'utf8').trim(), 15_000);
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
      await esperar('o painel responder', async () => (await pedir('GET', '/estado')).status === 200, 15_000);
      const parar = () =>
        new Promise<void>((ok) => {
          p.once('exit', () => ok());
          p.kill();
        });
      return { pedir, parar };
    };
    try {
      let e = await subir();
      await esperar('a fila chegar ao endereço antigo', async () => antigo.pedidos.includes('/api/v1/impressao/pendentes'));
      // O Windows recusa gravar a configuração deste PC (o arquivo somente leitura).
      chmodSync(envArq, 0o444);
      const troca = await e.pedir('POST', '/servidor', { endereco: '127.0.0.11', usar: true });
      // antes: { ok: true, usado: true } e nada mais — o ícone fechava a janela como sucesso
      expect(troca).toMatchObject({ ok: true, usado: true, endereco: '127.0.0.11', salvo: false });
      expect(troca.salvoErro).toMatch(/o Windows não deixou gravar a configuração deste PC/);
      const estado = await e.pedir('GET', '/estado');
      expect(estado.conexao).toMatchObject({ alvo: '127.0.0.11', naoSalvo: { endereco: '127.0.0.11' } });
      expect(estado.conexao.naoSalvo.motivo).toBe(troca.salvoErro);
      expect(readFileSync(envArq, 'utf8')).toContain(`REGEM_API=https://127.0.0.10:${P}/api/v1`);
      // O serviço reinicia: volta ao antigo — exatamente o que a resposta avisou.
      await e.parar();
      e = await subir();
      const depois = await e.pedir('GET', '/estado');
      expect(depois.conexao).toMatchObject({ configurado: '127.0.0.10', naoSalvo: null });
      // Tentar de novo com a gravação aceita: salva de verdade, o aviso some e o reinício fica no novo.
      chmodSync(envArq, 0o644);
      const deNovo = await e.pedir('POST', '/servidor', { endereco: '127.0.0.11', usar: true });
      expect(deNovo).toMatchObject({ ok: true, usado: true, salvo: true });
      expect(deNovo.salvoErro).toBeUndefined();
      expect((await e.pedir('GET', '/estado')).conexao.naoSalvo).toBeNull();
      expect(readFileSync(envArq, 'utf8')).toContain(`REGEM_API=https://127.0.0.11:${P}/api/v1`);
      await e.parar();
      e = await subir();
      expect((await e.pedir('GET', '/estado')).conexao).toMatchObject({ configurado: '127.0.0.11' });
      await e.parar();
    } catch (err) {
      console.error(log);
      throw err;
    }
  });

  it('o ícone não fecha a janela como sucesso sem o endereço salvo, e o painel avisa (roda também no CI)', () => {
    const cs = readFileSync(join(EDGE, 'bandeja', 'RegemEstacao.cs'), 'utf8');
    expect(cs).toMatch(/if \(r != null && r\.ContainsKey\("salvo"\) && !E\.Sim\(r, "salvo"\)\)\s*\{[\s\S]{0,700}Vale so ate o servico do Regem neste PC reiniciar[\s\S]{0,300}return;/);
    expect(cs).toMatch(/E\.Obj\(C\.Conexao\(est\), "naoSalvo"\)/);
    expect([...cs].filter((c) => c.charCodeAt(0) > 127)).toEqual([]); // o csc lê na página de código do Windows
  });
});
