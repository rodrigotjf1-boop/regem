import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Logger } from '@nestjs/common';
import { configuracaoDoRecorte, FarolRecorteCliente } from './farol-recorte.cliente';
import { CONTRATO, FAROL_DO_TESTE } from './o-farol.teste-spec';
import { BYTES_DO_CORPO } from './recorte-do-caixa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PORTA DO FAROL (fase OL3), contra um servidor de verdade dentro do processo do teste: o que sai daqui é o do contrato, e nada do que volta (lento,
// torto, gigante, de outro lugar) derruba quem chama nem escreve a credencial no registro.

const LOJA = CONTRATO.porta.pedir.corpo.loja_regem_id as string;
const ID = CONTRATO.porta.respostas.pedido.recorte.id as string;

describe('a porta do Farol para o recorte', () => {
  const antes = { url: process.env.FAROL_ALERTAS_URL, token: process.env.FAROL_RECORTE_TOKEN };
  let servidor: Server;
  let responde: (q: IncomingMessage, s: ServerResponse) => void;
  let vistos: { metodo: string; url: string; cabecas: IncomingMessage['headers']; corpo: string }[];
  let escrito: string[];
  const cliente = new FarolRecorteCliente();

  beforeAll(async () => {
    servidor = createServer((q, s) => {
      let corpo = '';
      q.on('data', (d) => (corpo += d)).on('end', () => {
        vistos.push({ metodo: q.method!, url: q.url!, cabecas: q.headers, corpo });
        responde(q, s);
      });
    });
    await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
  });
  afterAll(async () => {
    servidor.closeAllConnections();
    await new Promise((ok) => servidor.close(ok));
    for (const [nome, v] of [['FAROL_ALERTAS_URL', antes.url], ['FAROL_RECORTE_TOKEN', antes.token]] as const) {
      if (v === undefined) delete process.env[nome];
      else process.env[nome] = v;
    }
  });
  beforeEach(() => {
    vistos = [];
    escrito = [];
    process.env.FAROL_ALERTAS_URL = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/`;
    process.env.FAROL_RECORTE_TOKEN = FAROL_DO_TESTE.FAROL_RECORTE_TOKEN;
    cliente.prazo = 5000;
    jest.spyOn(Logger.prototype, 'warn').mockImplementation((m: any) => void escrito.push(String(m)));
  });
  afterEach(() => {
    jest.restoreAllMocks();
    // O registro diz o que deu errado, e nunca a credencial, o endereço, a loja nem o caixa.
    for (const segredo of [FAROL_DO_TESTE.FAROL_RECORTE_TOKEN, 'fart_', '127.0.0.1', LOJA, ID, 'Caixa 1']) expect(escrito.join('\n')).not.toContain(segredo);
  });
  const devolve = (status: number, corpo: unknown, tipo = 'application/json') => (_: IncomingMessage, s: ServerResponse) => {
    s.writeHead(status, { 'Content-Type': tipo });
    s.end(typeof corpo === 'string' ? corpo : JSON.stringify(corpo));
  };
  const pedir = () => cliente.pedir({ lojaId: LOJA, caixa: 'Caixa 1', hora: CONTRATO.porta.pedir.corpo.hora }, 'regem:x:1');

  it('as quatro chamadas saem como o contrato manda', async () => {
    responde = devolve(200, { ok: true });
    await pedir();
    await cliente.buscar(LOJA, ID);
    await cliente.apagar(LOJA, ID);
    await cliente.cameras(LOJA);
    const noLugar = (c: string) => c.replace('{id}', ID).replace('{loja}', LOJA);
    const P = CONTRATO.porta;
    expect(vistos.map((v) => [v.metodo, v.url])).toEqual([P.pedir, P.buscar, P.apagar, P.cameras].map((p: any) => [p.metodo, noLugar(p.caminho)]));
    expect(JSON.parse(vistos[0].corpo)).toEqual(P.pedir.corpo);
    expect(vistos[0].cabecas).toMatchObject({ 'idempotency-key': 'regem:x:1', authorization: `Bearer ${FAROL_DO_TESTE.FAROL_RECORTE_TOKEN}`, 'content-type': 'application/json' });
    for (const v of vistos.slice(1)) expect([v.corpo, v.cabecas['idempotency-key'], v.cabecas['content-type']]).toEqual(['', undefined, undefined]);
  });

  it('sem o endereço ou sem a credencial certa, nenhuma chamada sai', async () => {
    responde = devolve(200, {});
    for (const [url, token] of [['', 'fart_x'], ['http://farol.teste', ''], ['http://farol.teste', 'rgm_it_de_outro_lugar'], ['farol.teste', 'fart_x']]) {
      expect(configuracaoDoRecorte({ FAROL_ALERTAS_URL: url, FAROL_RECORTE_TOKEN: token } as any)).toBeNull();
      Object.assign(process.env, { FAROL_ALERTAS_URL: url, FAROL_RECORTE_TOKEN: token });
      expect(await pedir()).toEqual({ ok: false, falha: 'farol_fora' });
    }
    expect(vistos).toEqual([]);
  });

  it('cada recusa do contrato vira o que a tela sabe dizer', async () => {
    const esperado: Record<string, string> = {
      credencial_invalida: 'farol_recusou', credencial_sem_recorte: 'farol_recusou', loja_nao_ligada: 'loja_fora_do_farol', nao_encontrado: 'nao_encontrado', chave_reutilizada: 'chave_usada', limite: 'limite',
    };
    expect(CONTRATO.porta.recusas.map((r: any) => r.erro).sort()).toEqual(Object.keys(esperado).sort());
    for (const { status, erro } of CONTRATO.porta.recusas) {
      responde = devolve(status, { type: 'about:blank', status, erro, mensagem: 'x' }, 'application/problem+json');
      expect([erro, await pedir()]).toEqual([erro, { ok: false, falha: esperado[erro] }]);
    }
  });

  it('o Farol de antes não tem a rota: o "não achei" dele não é o nosso', async () => {
    for (const corpo of [{ erro: 'rota_nao_encontrada' }, { message: 'Route not found', statusCode: 404 }, '<html>404</html>', null]) {
      responde = devolve(404, corpo);
      expect(await pedir()).toEqual({ ok: false, falha: 'farol_velho' });
    }
  });

  it('fora do ar, caindo no meio, lento ou mandando para outro endereço: não respondeu', async () => {
    responde = devolve(500, 'erro');
    expect(await pedir()).toEqual({ ok: false, falha: 'farol_fora' });
    responde = (q) => q.socket.destroy();
    expect(await pedir()).toEqual({ ok: false, falha: 'farol_fora' });
    // Não segue o desvio: a credencial iria junto para o outro endereço.
    responde = (_, s) => void s.writeHead(302, { Location: '/v1/outro' }).end();
    expect(await pedir()).toEqual({ ok: false, falha: 'farol_fora' });
    expect(vistos.filter((v) => v.url === '/v1/outro')).toEqual([]);
    // O prazo é da chamada inteira: a resposta que começa e não termina também vence.
    cliente.prazo = 150;
    responde = (_, s) => void s.writeHead(200, { 'Content-Type': 'application/json' }).write('{"recorte":');
    expect(await pedir()).toEqual({ ok: false, falha: 'farol_fora' });
    responde = () => undefined;
    expect(await pedir()).toEqual({ ok: false, falha: 'farol_fora' });
  });

  it('a resposta gigante para de ser lida no limite; a que não é JSON não vale', async () => {
    let mandou = 0;
    let acabou = false;
    responde = (_, s) => {
      s.writeHead(200, { 'Content-Type': 'application/json' });
      const pedaco = Buffer.alloc(256 * 1024, 0x20);
      const manda = () => {
        if (s.destroyed) return;
        if (mandou > 40 * 1024 * 1024) return void ((acabou = true), s.end());
        mandou += pedaco.length;
        if (s.write(pedaco)) setImmediate(manda);
        else s.once('drain', manda);
      };
      manda();
    };
    expect(await pedir()).toEqual({ ok: false, falha: 'resposta_torta' });
    expect(acabou).toBe(false);
    expect(mandou).toBeGreaterThan(BYTES_DO_CORPO);
    responde = devolve(200, '<html>entre com a senha</html>', 'text/html');
    expect(await pedir()).toEqual({ ok: false, falha: 'resposta_torta' });
  });
});
