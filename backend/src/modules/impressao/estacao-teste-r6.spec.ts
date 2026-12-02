import { spawn, spawnSync, ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as http from 'node:http';
import * as net from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// IMP-R6-06 (auditoria da Impressão, rodada 6, 02/12/2026): na bandeja da estação, o "Testar" numa impressora ZPL ou EPL montava um
// cupom de texto — a etiquetadora recebia ~190 bytes de ESC/POS e a estação respondia sucesso, enquanto o painel e o Mister já
// mandavam a etiqueta. O serviço da estação de verdade (edge/estacao-impressao.mjs, um processo), falando com uma API falsa (a da
// nuvem, em HTTP) e com impressoras de rede falsas que guardam os bytes recebidos — o "transporte de bancada" do auditor.
jest.setTimeout(120_000);

const EDGE = join(__dirname, '..', '..', '..', 'edge');
// ESTACAO_DO_TESTE: outra cópia do serviço NA MESMA pasta (a versão antiga, para provar que o teste reprova nela).
const ESTACAO = process.env.ESTACAO_DO_TESTE || join(EDGE, 'estacao-impressao.mjs');
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function esperar<T>(oQue: string, f: () => Promise<T | null | false | undefined> | T | null | false | undefined, ms = 30_000): Promise<T> {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    const v = await f();
    if (v) return v as T;
    await espera(150);
  }
  throw new Error(`não aconteceu em ${ms / 1000} s: ${oQue}`);
}

// A impressora de rede falsa: não responde o estado (a estação imprime como a impressora que não informa) e guarda os bytes de cada
// conexão, sem as perguntas de estado (DLE EOT n).
function impressoraFalsa() {
  const recebidos: Buffer[] = [];
  const srv = net.createServer((s) => {
    const partes: Buffer[] = [];
    s.on('data', (b) => partes.push(b));
    s.on('error', () => undefined);
    s.on('close', () => {
      let b = Buffer.concat(partes);
      while (b.length >= 3 && b[0] === 0x10 && b[1] === 0x04 && b[2] >= 1 && b[2] <= 4) b = b.subarray(3);
      if (b.length) recebidos.push(b);
    });
  });
  return { srv, recebidos };
}
const ouvir = (srv: net.Server) => new Promise<number>((ok) => srv.listen(0, '127.0.0.1', () => ok((srv.address() as net.AddressInfo).port)));

// O que a impressora DEVERIA receber: o texto da API (`etiquetaDeTeste` de `fila-impressao-regras.ts`) pelo renderizador do edge.
function esperado(template: any, imp: any, linguagem: string) {
  const p = spawnSync(process.execPath, [join(__dirname, 'estacao-teste-r6.cenarios.mjs'), JSON.stringify({ template, imp, linguagem })], { encoding: 'utf8' });
  if (p.status !== 0) throw new Error(p.stderr);
  return Buffer.from(p.stdout.trim().split('\n').pop()!, 'base64');
}

describe('estação de impressão: o "Testar" do ícone numa etiquetadora sai como ETIQUETA (IMP-R6-06, processo real)', () => {
  const processos: ChildProcess[] = [];
  const pastas: string[] = [];
  const servidores: net.Server[] = [];

  afterAll(async () => {
    for (const p of processos) p.kill();
    await espera(300);
    for (const s of servidores) s.close();
    for (const d of pastas) rmSync(d, { recursive: true, force: true });
  });

  it('ZPL, EPL e a bobina de etiqueta recebem a etiqueta de teste no modelo da empresa; a de cupom, o teste de texto; a desativada não testa', async () => {
    const zebra = impressoraFalsa();
    const argox = impressoraFalsa();
    const bobinaEtq = impressoraFalsa();
    const caixa = impressoraFalsa();
    const desativada = impressoraFalsa();
    const portas: Record<string, number> = {};
    for (const [nome, f] of Object.entries({ zebra, argox, bobinaEtq, caixa, desativada })) {
      portas[nome] = await ouvir(f.srv);
      servidores.push(f.srv);
    }
    const ids = { zebra: randomUUID(), argox: randomUUID(), bobinaEtq: randomUUID(), caixa: randomUUID(), desativada: randomUUID() };
    const imp = (nome: keyof typeof ids, extra: Record<string, unknown>) => ({
      id: ids[nome], nome: `Impressora ${nome}`, conexao: 'rede', host: '127.0.0.1', porta: portas[nome], dispositivo: null, largura: 80,
      codepage: null, ...extra,
    });
    // A batida da API: as ATIVAS desta estação, com o que cada uma faz, e o modelo da etiqueta da empresa (personalizado: 60x40).
    let modelo: any = { tamanho: '60x40', campos: null, codigoTipo: 'code128', modelo: 'classico' };
    let lista = [
      imp('zebra', { linguagem: 'zpl', fazEtiqueta: true, fazCupom: false, fazProducao: false }),
      imp('argox', { linguagem: 'epl', fazEtiqueta: true, fazCupom: false, fazProducao: false }),
      imp('bobinaEtq', { linguagem: 'escpos', fazEtiqueta: true, fazCupom: false, fazProducao: false }),
      imp('caixa', { linguagem: 'escpos', fazEtiqueta: false, fazCupom: true, fazProducao: false }),
      imp('desativada', { linguagem: 'zpl', fazEtiqueta: true, fazCupom: false, fazProducao: false }),
    ];
    const api = http.createServer(async (req, res) => {
      for await (const _ of req) { /* lê o corpo */ }
      const url = new URL(req.url || '/', 'http://x');
      const json = (s: number, o: unknown) => {
        res.writeHead(s, { 'content-type': 'application/json' });
        res.end(JSON.stringify(o));
      };
      if (url.pathname === '/api/v1/impressao/estacao/batida') return json(200, { ok: true, impressoras: lista, modeloEtiqueta: modelo });
      if (url.pathname === '/api/v1/impressao/pendentes') {
        await espera(500);
        return json(200, []);
      }
      if (url.pathname === '/api/v1/impressao/estacao/retidos') return json(200, []);
      return json(404, {});
    });
    await new Promise<void>((ok) => api.listen(0, '127.0.0.1', () => ok()));
    servidores.push(api as unknown as net.Server);
    const P = (api.address() as net.AddressInfo).port;

    const raiz = mkdtempSync(join(tmpdir(), 'regem-estacao-r606-'));
    pastas.push(raiz);
    writeFileSync(join(raiz, '.env.local'), [`REGEM_API=http://127.0.0.1:${P}/api/v1`, `ESTACAO_ID=${randomUUID()}`, 'ESTACAO_SEGREDO=segredo-1', 'ESTACAO_NOME=Estacao r6-06', ''].join('\r\n'));
    const livre = net.createServer();
    const portaPainel = await ouvir(livre);
    await new Promise((ok) => livre.close(ok));
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const k of Object.keys(env)) if (/^(REGEM_|ESTACAO_|EDGE_)/.test(k)) delete env[k];
    Object.assign(env, {
      ESTACAO_RAIZ: raiz,
      ESTACAO_PAINEL_PORTA: String(portaPainel),
      ESTACAO_HOSTS_ARQ: join(raiz, 'hosts'),
      ESTACAO_API_NUVEM: `http://127.0.0.1:${P}/api/v1`,
      ESTACAO_SEM_CIFRA: '1',
      ESTACAO_BATIDA_MS: '600000',
      APP_VERSION: 'teste-r6-06',
    });
    const p = spawn(process.execPath, [ESTACAO], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    processos.push(p);
    let log = '';
    p.stdout!.on('data', (d) => (log += d));
    p.stderr!.on('data', (d) => (log += d));
    try {
      const chave = await esperar('a chave do painel', () => existsSync(join(raiz, 'painel.key')) && readFileSync(join(raiz, 'painel.key'), 'utf8').trim(), 15_000);
      const pedir = (caminho: string, corpo?: unknown) =>
        new Promise<any>((ok, erro) => {
          const dados = corpo === undefined ? null : Buffer.from(JSON.stringify(corpo));
          const req = http.request(
            {
              host: '127.0.0.1', port: portaPainel, path: caminho, method: dados ? 'POST' : 'GET',
              headers: { 'x-painel-chave': chave, ...(dados ? { 'content-type': 'application/json', 'content-length': dados.length } : {}) },
            },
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
      await esperar('a estação pareada pedir a fila', () => /Estação de impressão Regem/.test(log), 15_000);
      // O painel abre a porta depois da lista de impressoras do Windows (o PowerShell segura o processo alguns segundos).
      // E a 1ª batida trouxe as impressoras (o painel mostra as cinco): o teste da versão antiga também tem o que testar.
      await esperar(
        'o painel local responder com as impressoras da batida',
        () => pedir('/estado').then((x) => x.status === 200 && x.pareada === true && x.impressoras?.length === 5, () => false),
        30_000,
      );
      const testar = async (nome: keyof typeof ids, f: ReturnType<typeof impressoraFalsa>) => {
        const antes = f.recebidos.length;
        const r = await pedir('/teste', { equipamentoId: ids[nome] });
        if (r.status !== 200) return { r, bytes: null as Buffer | null };
        const bytes = await esperar(`os bytes na ${nome}`, () => f.recebidos.length > antes && f.recebidos[f.recebidos.length - 1], 10_000);
        return { r, bytes };
      };

      // ZPL (o achado): a etiqueta de teste no modelo da empresa — antes, ESC @ e o cupom de texto.
      const z = await testar('zebra', zebra);
      expect(z.r).toMatchObject({ status: 200, ok: true });
      expect(z.bytes!.subarray(0, 2)).not.toEqual(Buffer.from([0x1b, 0x40]));
      expect(z.bytes!.toString('latin1')).toMatch(/^\^XA[\s\S]*\^XZ/);
      expect(z.bytes!.equals(esperado(modelo, { nome: 'Impressora zebra', linguagemEtiqueta: 'zpl' }, 'zpl'))).toBe(true);
      // EPL (o achado).
      const e = await testar('argox', argox);
      expect(e.r).toMatchObject({ status: 200, ok: true });
      expect(e.bytes!.subarray(0, 2)).not.toEqual(Buffer.from([0x1b, 0x40]));
      expect(e.bytes!.toString('latin1')).toMatch(/^\r?\nN\r?\n|^N\r?\n/);
      expect(e.bytes!.equals(esperado(modelo, { nome: 'Impressora argox', linguagemEtiqueta: 'epl' }, 'epl'))).toBe(true);
      // A bobina que só faz etiqueta: a etiqueta em ESC/POS (a mesma escolha do painel).
      const b = await testar('bobinaEtq', bobinaEtq);
      expect(b.bytes!.equals(esperado(modelo, { nome: 'Impressora bobinaEtq', linguagemEtiqueta: 'escpos', fazEtiqueta: true, fazCupom: false, fazProducao: false }, 'escpos'))).toBe(true);
      // A de cupom: o teste de texto de sempre, em ESC/POS.
      const cx = await testar('caixa', caixa);
      expect(cx.r).toMatchObject({ status: 200, ok: true });
      expect(cx.bytes!.subarray(0, 2)).toEqual(Buffer.from([0x1b, 0x40]));
      expect(cx.bytes!.toString('latin1')).toContain('TESTE DE IMPRESSAO');
      // Outro modelo da empresa (moderno, 50x30), trocado no Regem: o teste seguinte já sai nele (a estação bate antes de testar).
      modelo = { tamanho: '50x30', campos: null, codigoTipo: 'qr', modelo: 'moderno' };
      const z2 = await testar('zebra', zebra);
      expect(z2.bytes!.equals(esperado(modelo, { nome: 'Impressora zebra', linguagemEtiqueta: 'zpl' }, 'zpl'))).toBe(true);
      // Desativada no Regem (sai da lista da batida): o teste é recusado com o motivo e nada chega a ela.
      lista = lista.filter((i) => i.id !== ids.desativada);
      const d = await testar('desativada', desativada);
      expect(d.r).toMatchObject({ status: 400, erro: expect.stringMatching(/não está mais ligada nesta estação \(ou foi desativada\)/) });
      await espera(1500);
      expect(desativada.recebidos).toHaveLength(0);
    } catch (err) {
      console.error(log);
      throw err;
    }
  });
});
