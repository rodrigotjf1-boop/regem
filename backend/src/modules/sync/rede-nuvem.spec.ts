import { readFileSync } from 'node:fs';
import { createServer, Server } from 'node:http';
import { createSecureServer, Http2SecureServer } from 'node:http2';
import { AddressInfo, Socket, createServer as servidorTcp } from 'node:net';
import { join } from 'node:path';
import { certificadoDeTeste } from '../../common/certificado-de-teste.teste-spec';
import { causaDoErro, ehFalhaDeAbertura as ehFalhaDeAberturaDoPainel, ehTransitorio, opcoesDoAgente as opcoesDoPainel } from '../edge/chamada-a-nuvem';

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */

// A CONEXÃO DO SERVIDOR DA LOJA COM A NUVEM (edge/rede-regras.mjs, 1.30.16 — análise de rede de 25–26/11/2026). Na loja,
// 35–50% das conexões novas ficavam sem resposta e o undici guardava a conexão só 4 s, com 10 s para abrir outra: quase
// toda chamada do ciclo pagava (e às vezes perdia) uma abertura. O arquivo é ESM puro sem import: avaliado como texto —
// é exatamente o código que o daemon usa.
const EDGE = join(__dirname, '..', '..', '..', 'edge');
function carregar(arquivo = 'rede-regras.mjs'): Record<string, any> {
  const fonte = readFileSync(join(EDGE, arquivo), 'utf8');
  const nomes = [...fonte.matchAll(/^export (?:const|async function|function) (\w+)/gm)].map((m) => m[1]);
  const corpo = fonte.replace(/^export (const|async function|function) /gm, '$1 ') + `\nreturn { ${nomes.join(', ')} };`;
  return new Function(corpo)();
}
const r = carregar();

// Como o `causaErro` do daemon escreve a falha (código + mensagem, com as causas aninhadas do undici).
const ABERTURA = 'fetch failed <- UND_ERR_CONNECT_TIMEOUT Connect Timeout Error (attempted address: api.exemplo.test:443, timeout: 10000ms)';
const TEMPO_DA_CHAMADA = 'This operation was aborted <- TimeoutError The operation was aborted due to timeout';

describe('a conexão com a nuvem (edge/rede-regras.mjs)', () => {
  it('padrão: conexão aberta 60 s sem uso, 3 s para abrir e HTTP/1.1 (allowH2: false nos dois níveis); as variáveis mudam dentro dos limites', () => {
    expect(r.opcoesDoAgente({})).toEqual({
      allowH2: false, keepAliveTimeout: 60000, keepAliveMaxTimeout: 60000, connect: { timeout: 3000, allowH2: false },
    });
    expect(r.opcoesDoAgente({ SYNC_KEEPALIVE_MS: '30000', SYNC_CONEXAO_MS: '5000' })).toEqual({
      allowH2: false, keepAliveTimeout: 30000, keepAliveMaxTimeout: 30000, connect: { timeout: 5000, allowH2: false },
    });
    // fora dos limites: keep-alive até 90 s (abaixo do ocioso da Cloudflare), abertura entre 1 e 30 s; lixo = padrão
    expect(r.opcoesDoAgente({ SYNC_KEEPALIVE_MS: '900000', SYNC_CONEXAO_MS: '10' })).toEqual({
      allowH2: false, keepAliveTimeout: 90000, keepAliveMaxTimeout: 90000, connect: { timeout: 1000, allowH2: false },
    });
    expect(r.opcoesDoAgente({ SYNC_KEEPALIVE_MS: 'abc', SYNC_CONEXAO_MS: '-3' }).connect.timeout).toBe(3000);
  });

  it('falha de ABERTURA (o pedido nem saiu) tenta de novo na hora; o resto mantém a pausa de 0,6 s × n', () => {
    for (const c of [ABERTURA, 'fetch failed <- ECONNREFUSED connect ECONNREFUSED 104.21.0.1:443', 'getaddrinfo EAI_AGAIN api.exemplo.test', 'ENETUNREACH']) {
      expect([c, r.ehFalhaDeAbertura(c), r.pausaAntesDeTentarDeNovo(c, 2)]).toEqual([c, true, 0]);
    }
    // a chamada que passou do tempo (já saiu) e a conexão derrubada no meio NÃO são abertura
    for (const c of [TEMPO_DA_CHAMADA, 'fetch failed <- ECONNRESET read ECONNRESET', 'other side closed', '']) {
      expect([c, r.ehFalhaDeAbertura(c)]).toEqual([c, false]);
    }
    expect(r.pausaAntesDeTentarDeNovo('ECONNRESET', 1)).toBe(600);
    expect(r.pausaAntesDeTentarDeNovo('ECONNRESET', 2)).toBe(1200);
  });

  it('o daemon usa UM agente para todas as chamadas, que CONTA as aberturas e as falhas; nenhum fetch solto', () => {
    const daemon = readFileSync(join(EDGE, 'sync-daemon.mjs'), 'utf8').replace(/\/\/.*$/gm, '');
    expect(daemon).toMatch(/const OPCOES_NUVEM = opcoesDoAgente\(process\.env\);/);
    expect(daemon).toMatch(/const conectarNaNuvem = conectorDoUndici\(OPCOES_NUVEM\.connect\);/);
    expect(daemon).toMatch(/contagemNuvem\.aberturas \+= 1;\s*conectarNaNuvem\(opcoes, \(erro, socket\) => \{\s*if \(erro\) contagemNuvem\.falhas \+= 1;/);
    expect(daemon).toMatch(/contagemNuvem\.novasTentativas \+= 1;/);
    // EDGE-R1-100: cada tentativa recebe só o que sobrou do prazo TOTAL (o comportamento está em `edge-r1-transporte.spec.ts`).
    expect(daemon).toMatch(/fetchDoUndici\(url, \{ \.\.\.opts, dispatcher: AGENTE_NUVEM, signal: AbortSignal\.timeout\(prazo\) \}\)/);
    // EDGE-R5-12: a batida anota a contagem pelo relógio MONOTÔNICO (nunca pelo relógio do Windows)
    expect(daemon).toMatch(/saude\.conexoesNuvem = anotarBatidaDaRede\(historicoNuvem, contagemNuvem, relogioDaMedida\(\)\);/);
    expect(daemon).not.toMatch(/historicoNuvem\.push\(/);
    expect(daemon.match(/(?<![\w.$])fetch\(/g) ?? []).toEqual([]);
  });

  // EDGE-R5-12 (auditoria do edge, rodada 5, 01/12/2026): duas batidas separadas por 1 min real; entre elas o relógio do Windows
  // avança ou recua 1 h. Na primeira, 100 aberturas com 40 falhas. Sem salto: 101 aberturas e 40 falhas — o aviso de 40%. Com o
  // salto, a idade pelo relógio civil jogava a primeira para fora da janela: restava 1 abertura com 0 falhas e o aviso sumia.
  it.each([
    ['sem salto', 0],
    ['o relógio avança 1 h', 3_600_000],
    ['o relógio recua 1 h', -3_600_000],
  ])('EDGE-R5-12 — %s entre duas batidas: 101 aberturas com 40 falhas (o aviso de 40%% continua)', (_nome, salto) => {
    const historico: any[] = [];
    const contagem = { aberturas: 100, falhas: 40, novasTentativas: 40 };
    let civil = Date.parse('2026-12-01T08:00:00Z');
    const espiao = jest.spyOn(Date, 'now').mockImplementation(() => civil);
    try {
      const m0 = r.relogioDaMedida();
      const primeira = r.anotarBatidaDaRede(historico, contagem, m0);
      expect(primeira).toMatchObject({ aberturas: 100, falhas: 40, falhasPct: 40 });
      expect(contagem).toEqual({ aberturas: 0, falhas: 0, novasTentativas: 0 }); // zerada para a próxima batida
      civil += 60_000 + (salto as number); // 1 min real e o acerto do relógio
      contagem.aberturas = 1;
      const m1 = r.relogioDaMedida();
      // o relógio da medida não segue o salto do relógio do Windows
      expect(Math.abs(m1 - m0)).toBeLessThan(5_000);
      const segunda = r.anotarBatidaDaRede(historico, contagem, m0 + 60_000);
      expect(segunda).toMatchObject({ aberturas: 101, falhas: 40, falhasPct: 39.6 });
      // a mesma régua do console (`distribuicao/page.tsx`) e do vigia: 20 aberturas ou mais e mais de 5%
      expect(segunda.aberturas >= 20 && segunda.falhasPct > 5).toBe(true);
      // o que a batida antiga fazia (a idade pelo relógio civil) — o defeito: com o salto, só a segunda batida
      const pelaHoraCivil = r.resumoDaJanela(
        [{ em: Date.parse('2026-12-01T08:00:00Z'), aberturas: 100, falhas: 40, novasTentativas: 40 }, { em: civil, aberturas: 1, falhas: 0, novasTentativas: 0 }],
        civil,
      );
      expect(pelaHoraCivil).toMatchObject(salto ? { aberturas: 1, falhas: 0 } : { aberturas: 101, falhas: 40 });
    } finally {
      espiao.mockRestore();
    }
  });

  it('EDGE-R5-12: o histórico guarda no máximo 120 batidas e a contagem ausente vale zero', () => {
    const historico: any[] = [];
    for (let i = 0; i < 130; i++) r.anotarBatidaDaRede(historico, { aberturas: 1, falhas: 0, novasTentativas: 0 }, i * 1000);
    expect(historico).toHaveLength(120);
    expect(historico[0].em).toBe(10_000);
    expect(r.anotarBatidaDaRede([], {}, 0)).toEqual({ aberturas: 0, falhas: 0, falhasPct: 0, novasTentativas: 0, janelaMin: 1 });
  });

  it('a janela de 30 min: soma as batidas dentro dela; a rede ruim (25/11) e a sã; sem batida, null', () => {
    const agora = 10 * 60 * 60 * 1000;
    const min = (m: number) => agora - m * 60_000;
    const ruim = [
      { em: min(40), aberturas: 99, falhas: 99, novasTentativas: 99 }, // fora da janela
      { em: min(25), aberturas: 20, falhas: 9, novasTentativas: 12 },
      { em: min(10), aberturas: 15, falhas: 6, novasTentativas: 8 },
      { em: min(1), aberturas: 5, falhas: 2, novasTentativas: 3 },
    ];
    expect(r.resumoDaJanela(ruim, agora)).toEqual({ aberturas: 40, falhas: 17, falhasPct: 42.5, novasTentativas: 23, janelaMin: 25 });
    expect(r.resumoDaJanela([{ em: min(5), aberturas: 3, falhas: 0, novasTentativas: 0 }], agora)).toMatchObject({ falhasPct: 0 });
    expect(r.resumoDaJanela([{ em: min(5), aberturas: 0, falhas: 0, novasTentativas: 0 }], agora)).toMatchObject({ aberturas: 0, falhasPct: 0 });
    expect(r.resumoDaJanela([], agora)).toBeNull();
    expect(r.resumoDaJanela([{ em: min(31), aberturas: 9, falhas: 9 }], agora)).toBeNull();
  });
});

describe('a conexão aberta de verdade (undici contra um servidor HTTP local)', () => {
  jest.setTimeout(30000);
  const { Agent, fetch: fetchDoUndici } = require('undici');
  let servidor: Server;
  let conexoes = 0;
  let base = '';
  beforeAll(async () => {
    servidor = createServer((_req, res) => res.end('ok'));
    // 0 = o servidor não fecha a conexão ociosa e NÃO manda a dica `Keep-Alive: timeout=…` (a nuvem não manda: o que se
    // mediu na loja foi o padrão de 4 s do undici) — quem decide quanto tempo a conexão fica aberta é o cliente.
    servidor.keepAliveTimeout = 0;
    servidor.on('connection', () => (conexoes += 1));
    await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', () => ok()));
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/`;
  });
  afterAll(async () => {
    servidor.closeAllConnections();
    await new Promise((ok) => servidor.close(ok));
  });

  async function duasChamadasComIntervalo(agente: any): Promise<number> {
    conexoes = 0;
    await (await fetchDoUndici(base, { dispatcher: agente })).text();
    await new Promise((ok) => setTimeout(ok, 4600)); // mais que os 4 s do padrão antigo
    await (await fetchDoUndici(base, { dispatcher: agente })).text();
    await agente.close();
    return conexoes;
  }

  it('com 4,6 s entre as chamadas: o padrão antigo abre 2 conexões; o agente novo reaproveita a mesma', async () => {
    expect(await duasChamadasComIntervalo(new Agent())).toBe(2);
    expect(await duasChamadasComIntervalo(new Agent(r.opcoesDoAgente({})))).toBe(1);
  });

  it('o conector que conta (como o do daemon): a conexão mantida conta 1 abertura; a porta fechada conta 1 falha', async () => {
    const { buildConnector } = require('undici');
    const conta = { aberturas: 0, falhas: 0 };
    const opc = r.opcoesDoAgente({});
    const conectar = buildConnector(opc.connect);
    const agente = new Agent({
      ...opc,
      connect: (o: any, pronto: any) => {
        conta.aberturas += 1;
        conectar(o, (erro: any, s: any) => {
          if (erro) conta.falhas += 1;
          pronto(erro, s);
        });
      },
    });
    // um instante entre as duas: a chamada colada na anterior acha o cliente ainda ocupado e o pool abre outra conexão
    // (normal, e contada também) — aqui o que se prova é que a contagem bate com as conexões que o servidor recebeu
    conexoes = 0;
    await (await fetchDoUndici(base, { dispatcher: agente })).text();
    await new Promise((ok) => setTimeout(ok, 200));
    await (await fetchDoUndici(base, { dispatcher: agente })).text();
    expect([conta, conexoes]).toEqual([{ aberturas: 1, falhas: 0 }, 1]);
    // uma porta sem ninguém: a abertura falha (ECONNREFUSED) e conta
    const fechado = createServer();
    await new Promise<void>((ok) => fechado.listen(0, '127.0.0.1', () => ok()));
    const porta = (fechado.address() as AddressInfo).port;
    await new Promise((ok) => fechado.close(ok));
    await expect(fetchDoUndici(`http://127.0.0.1:${porta}/`, { dispatcher: agente })).rejects.toThrow();
    expect(conta).toEqual({ aberturas: 2, falhas: 1 });
    await agente.close();
  });
});

describe('o protocolo com a nuvem: HTTP/1.1, mesmo com o undici 8 oferecendo o HTTP/2 (TLS de verdade)', () => {
  // O undici 8 passou a oferecer o HTTP/2 (ALPN) por padrão, e a nuvem aceita os dois: sem a opção, a loja trocaria de
  // protocolo calada no `.zip`. O servidor daqui aceita os dois, como a nuvem — quem escolhe é o cliente.
  jest.setTimeout(30000);
  const { Agent, fetch: fetchDoUndici, buildConnector } = require('undici');
  const NOME = 'nuvem.exemplo';
  const { cert, chave } = certificadoDeTeste([NOME]);
  // o certificado de teste se confere pelo NOME (o SNI vai com ele, como na nuvem); o `ca` só existe no teste
  const confianca = { ca: cert, servername: NOME };
  let servidor: Http2SecureServer;
  const soquetes: Socket[] = [];
  let versoes: string[] = [];
  let base = '';
  beforeAll(async () => {
    servidor = createSecureServer({ key: chave, cert, allowHTTP1: true }, (req, res) => {
      versoes.push(req.httpVersion);
      res.end('ok');
    });
    servidor.on('secureConnection', (s: Socket) => soquetes.push(s));
    await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', () => ok()));
    base = `https://127.0.0.1:${(servidor.address() as AddressInfo).port}/`;
  });
  afterAll(async () => {
    for (const s of soquetes) s.destroy();
    await new Promise((ok) => servidor.close(ok));
  });

  async function versoesDaChamada(agente: any): Promise<string[]> {
    versoes = [];
    await (await fetchDoUndici(base, { dispatcher: agente })).text();
    await agente.close();
    return versoes;
  }
  /** O agente como o daemon monta: o conector à parte, pelo `connect` das opções (`sync-daemon.mjs`). */
  function comoODaemon(opcoes: any, connect: any): any {
    const conectar = buildConnector({ ...connect, ...confianca });
    return new Agent({ ...opcoes, connect: (o: any, pronto: any) => conectar(o, pronto) });
  }

  it('sem a opção, o undici 8 fala HTTP/2 com quem aceita — é isto que o allowH2: false desliga', async () => {
    expect(await versoesDaChamada(new Agent({ connect: confianca }))).toEqual(['2.0']);
  });

  it('o agente do painel (`chamada-a-nuvem.ts`: as opções direto no Agent) fala HTTP/1.1', async () => {
    const opcoes = opcoesDoPainel({});
    expect(await versoesDaChamada(new Agent({ ...opcoes, connect: { ...opcoes.connect, ...confianca } }))).toEqual(['1.1']);
  });

  it('o conector do daemon fala HTTP/1.1 — e sem o allowH2 do `connect` voltaria ao HTTP/2 (o do agente não chega a ele)', async () => {
    const opcoes = r.opcoesDoAgente({});
    expect(await versoesDaChamada(comoODaemon(opcoes, opcoes.connect))).toEqual(['1.1']);
    const semOAllowH2DoConnect = { ...opcoes.connect };
    delete semOAllowH2DoConnect.allowH2;
    expect(await versoesDaChamada(comoODaemon(opcoes, semOAllowH2DoConnect))).toEqual(['2.0']);
  });
});

describe('as falhas do undici de verdade caem na regra certa (as regras leem o texto que o undici escreve)', () => {
  // As novas tentativas decidem pelo TEXTO da falha (código + mensagem, como o `causaErro` do daemon a escreve). Uma versão
  // do undici que mudasse esse texto mudaria calada o que se tenta de novo: aqui cada falha sai do undici de verdade. Na
  // troca do 7 para o 8 o texto destas falhas (e o do nome que não resolve) ficou igual — medido em 17/12/2026.
  jest.setTimeout(30000);
  const { Agent, fetch: fetchDoUndici } = require('undici');
  const ritmo = carregar('sync-push-ritmo.mjs');
  const soltos: Socket[] = [];
  const abertos: Array<{ close(pronto: () => void): unknown }> = [];
  async function ouvir(s: any, guardar = true): Promise<number> {
    if (guardar) abertos.push(s);
    await new Promise<void>((ok) => s.listen(0, '127.0.0.1', () => ok()));
    return (s.address() as AddressInfo).port;
  }
  afterAll(async () => {
    for (const s of soltos) s.destroy();
    for (const s of abertos) await new Promise<void>((ok) => s.close(() => ok()));
  });

  /** Uma chamada pelo agente do daemon (abertura de 1 s, o mínimo); devolve a falha como o daemon a escreve. */
  async function falha(url: string, extra: Record<string, unknown> = {}): Promise<string> {
    const agente = new Agent(r.opcoesDoAgente({ SYNC_CONEXAO_MS: '1000' }));
    try {
      await (await fetchDoUndici(url, { dispatcher: agente, ...extra })).text();
      return 'SEM ERRO';
    } catch (e) {
      return causaDoErro(e);
    } finally {
      await agente.destroy().catch(() => undefined);
    }
  }

  it('a abertura que não completa (o TLS que não responde) e a porta recusada: falha de ABERTURA, tenta de novo na hora', async () => {
    const mudo = servidorTcp((s) => {
      soltos.push(s);
      s.on('error', () => undefined);
    });
    const abertura = await falha(`https://127.0.0.1:${await ouvir(mudo)}/`);
    expect(abertura).toMatch(/UND_ERR_CONNECT_TIMEOUT Connect Timeout Error/);
    const fechado = servidorTcp();
    const porta = await ouvir(fechado, false);
    await new Promise<void>((ok) => fechado.close(() => ok()));
    const recusa = await falha(`http://127.0.0.1:${porta}/`);
    expect(recusa).toMatch(/ECONNREFUSED/);
    for (const c of [abertura, recusa]) {
      expect([c, r.ehFalhaDeAbertura(c), ehFalhaDeAberturaDoPainel(c), r.pausaAntesDeTentarDeNovo(c, 2)]).toEqual([c, true, true, 0]);
      expect([c, ehTransitorio(c), ritmo.ehFalhaPassageiraDoCiclo(c), ritmo.ehTempoEsgotado(c)]).toEqual([c, true, true, false]);
    }
  });

  it('o prazo TOTAL da chamada (AbortSignal.timeout, como o fetchT): tempo esgotado, nunca abertura', async () => {
    const lento = createServer((req) => soltos.push(req.socket));
    const prazo = await falha(`http://127.0.0.1:${await ouvir(lento)}/`, { signal: AbortSignal.timeout(300) });
    expect(prazo).toMatch(/aborted due to timeout/);
    expect([prazo, r.ehFalhaDeAbertura(prazo), ritmo.ehTempoEsgotado(prazo), ritmo.ehFalhaPassageiraDoCiclo(prazo), ehTransitorio(prazo)]).toEqual([
      prazo,
      false,
      true,
      true,
      true,
    ]);
  });

  it('a conexão derrubada antes e no meio da resposta: passageira (o pedido saiu), nunca abertura', async () => {
    const antes = createServer((req) => req.socket.destroy());
    const derrubadaAntes = await falha(`http://127.0.0.1:${await ouvir(antes)}/`);
    const meio = createServer((req, res) => {
      res.writeHead(200, { 'content-length': '100' });
      res.write('meio');
      setTimeout(() => req.socket.destroy(), 50);
    });
    const derrubadaNoMeio = await falha(`http://127.0.0.1:${await ouvir(meio)}/`);
    for (const c of [derrubadaAntes, derrubadaNoMeio]) {
      expect(c).toMatch(/UND_ERR_SOCKET other side closed/);
      expect([c, r.ehFalhaDeAbertura(c), ritmo.ehTempoEsgotado(c), ritmo.ehFalhaPassageiraDoCiclo(c), ehTransitorio(c)]).toEqual([c, false, false, true, true]);
    }
  });
});
