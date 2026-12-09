import { EdgeService } from './edge.service';
import { enderecosDoAnuncio } from './anuncio-mdns';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R1-90 (auditoria do edge, PDF 345cb252, 07/12/2026) — o anúncio mDNS montava os registros de endereço com os IPs de QUANDO
// publicava: a API subiu com 192.168.1.40, o roteador deu 192.168.1.73 ao servidor e, no mesmo processo e 10 min depois, o nome
// `regem.local` ainda respondia só .40; a API que subiu com a placa desligada nunca anunciou endereço — religada em .73, nada em
// 10 min. O teste sobe o anúncio pelo MESMO caminho da API (EdgeService.onApplicationBootstrap) numa rede de mentira: o socket do
// multicast-dns é trocado por um que guarda o que sai e entrega o que "chega", as interfaces vêm do `os.networkInterfaces`
// controlado e o relógio é o do jest. A consulta pelo nome entra como um pacote de verdade e a resposta é a que iria à rede.

const mockSockets: any[] = [];
jest.mock('bonjour-service', () => {
  const real = jest.requireActual('bonjour-service');
  const { EventEmitter } = jest.requireActual('node:events');
  const pacote = jest.requireActual('dns-packet');
  class SocketFalso extends EventEmitter {
    enviados: any[] = [];
    bind(_porta: unknown, _endereco: unknown, cb?: () => void) {
      // depois do construtor do multicast-dns (a biblioteca só define o `update` no fim dele), como o dgram de verdade
      void Promise.resolve().then(() => {
        this.emit('listening');
        cb?.();
      });
    }
    send(msg: Buffer, _o: number, _t: number, _p: number, _e: string, cb?: (err?: unknown) => void) {
      this.enviados.push(pacote.decode(msg));
      cb?.();
    }
    address() {
      return { address: '0.0.0.0', port: 5353, family: 'IPv4' };
    }
    addMembership() {}
    dropMembership() {}
    setMulticastTTL() {}
    setMulticastLoopback() {}
    setMulticastInterface() {}
    close(cb?: () => void) {
      cb?.();
    }
  }
  class BonjourDoTeste extends real.Bonjour {
    constructor(opts: any = {}, aviso?: any) {
      const socket = new SocketFalso();
      mockSockets.push(socket);
      super({ ...opts, socket }, aviso);
    }
  }
  return { __esModule: true, Bonjour: BonjourDoTeste, default: BonjourDoTeste };
});

// eslint-disable-next-line @typescript-eslint/no-require-imports
const pacote = require('dns-packet');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const os = require('node:os');

/** As interfaces da máquina: o loopback sempre; a placa da loja com `ip`, ou desligada (`null`). */
const interfaces = (ip: string | null): any => ({
  'Loopback Pseudo-Interface 1': [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: true, cidr: '127.0.0.1/8' }],
  ...(ip ? { Ethernet: [{ address: ip, netmask: '255.255.255.0', family: 'IPv4', mac: '3c:52:82:4a:19:7e', internal: false, cidr: `${ip}/24` }] } : {}),
});

/** Deixa rodar o que a biblioteca agendou para o próximo giro (o bind e o envio vão pelo process.nextTick). */
const girar = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
};
/** Avança o relógio de meio em meio segundo, deixando cada envio acontecer no caminho. */
const avancar = async (ms: number) => {
  for (let t = 0; t < ms; t += 500) {
    jest.advanceTimersByTime(500);
    await girar();
  }
};
/** Consulta `regem.local` (tipo A) como um PC da loja: a lista de IPs da resposta; null = ninguém respondeu. */
const perguntar = async (socket: any, nome = 'regem.local'): Promise<string[] | null> => {
  const antes = socket.enviados.length;
  const consulta = pacote.encode({ type: 'query', id: 0, flags: 0, questions: [{ name: nome, type: 'A', class: 'IN' }] });
  socket.emit('message', consulta, { address: '192.168.1.50', port: 5353, family: 'IPv4', size: consulta.length });
  await girar();
  const respostas = socket.enviados.slice(antes).filter((p: any) => p.type === 'response');
  if (!respostas.length) return null;
  return respostas.flatMap((p: any) => p.answers).filter((a: any) => a.type === 'A' && a.name === nome).map((a: any) => a.data);
};
/** Os registros A de `ip` que saíram depois da posição `desde` (anúncio ou "adeus"). */
const anunciosDe = (socket: any, ip: string, desde: number) =>
  socket.enviados
    .slice(desde)
    .filter((p: any) => p.type === 'response')
    .flatMap((p: any) => [...(p.answers ?? []), ...(p.additionals ?? [])])
    .filter((a: any) => a.type === 'A' && a.data === ip);

describe('EDGE-R1-90: o anúncio de regem.local acompanha a rede do servidor', () => {
  const antes = process.env.EDGE_MODE;
  let svc: EdgeService | undefined;
  let ifaces: any = interfaces(null);
  let espiao: jest.SpyInstance;
  const avisos: string[] = [];
  const logs: string[] = [];

  beforeEach(() => {
    process.env.EDGE_MODE = 'true';
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate'] });
    espiao = jest.spyOn(os, 'networkInterfaces').mockImplementation(() => ifaces);
    mockSockets.length = 0;
    avisos.length = 0;
    logs.length = 0;
  });
  afterEach(() => {
    svc?.onModuleDestroy();
    svc = undefined;
    espiao.mockRestore();
    jest.useRealTimers();
  });
  afterAll(() => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
  });

  const subir = () => {
    svc = new EdgeService({} as any);
    (svc as any).logger = { warn: (m: string) => avisos.push(m), log: (m: string) => logs.push(m) };
    svc.onApplicationBootstrap();
    expect(mockSockets).toHaveLength(1);
    return mockSockets[0];
  };

  it('cenário do auditor: subiu com .40 e o roteador deu .73 no mesmo processo → 10 min depois o nome responde .73 (antes: .40)', async () => {
    ifaces = interfaces('192.168.1.40');
    const socket = subir();
    await avancar(5_000);
    expect(await perguntar(socket)).toEqual(['192.168.1.40']);

    ifaces = interfaces('192.168.1.73');
    const marca = socket.enviados.length;
    await avancar(10 * 60_000);
    expect(await perguntar(socket)).toEqual(['192.168.1.73']);
    // o IP velho saiu com o "adeus" (TTL 0) e nada depois da troca o anunciou de novo (antes: o pacote de quando publicou era
    // reenviado com o .40 por até 1 h)
    const velhos = anunciosDe(socket, '192.168.1.40', marca);
    expect(velhos.length).toBeGreaterThan(0);
    expect(velhos.every((a: any) => a.ttl === 0)).toBe(true);
    // o anúncio novo saiu com o IP de agora, e a resposta ao nome foi conferida depois da troca
    expect(anunciosDe(socket, '192.168.1.73', marca).some((a: any) => a.ttl > 0)).toBe(true);
    expect(logs.join('\n')).toMatch(/regem\.local agora responde 192\.168\.1\.73/);
    expect(avisos.join('\n')).toMatch(/a rede deste servidor mudou \(192\.168\.1\.40 → 192\.168\.1\.73\)/);
  });

  it('cenário do auditor: subiu com a placa desligada; religada em .73 → o nome passa a responder .73 (antes: nada em 10 min)', async () => {
    ifaces = interfaces(null);
    const socket = subir();
    await avancar(5_000);
    expect(await perguntar(socket)).toBeNull();

    ifaces = interfaces('192.168.1.73');
    await avancar(10 * 60_000);
    expect(await perguntar(socket)).toEqual(['192.168.1.73']);
  });

  it('a rede cai: o nome deixa de responder o IP que saiu (com o "adeus"); a rede volta: responde de novo', async () => {
    ifaces = interfaces('192.168.1.73');
    const socket = subir();
    await avancar(5_000);
    expect(await perguntar(socket)).toEqual(['192.168.1.73']);

    ifaces = interfaces(null);
    const marca = socket.enviados.length;
    await avancar(30_000);
    expect(await perguntar(socket)).toBeNull();
    expect(anunciosDe(socket, '192.168.1.73', marca).some((a: any) => a.ttl === 0)).toBe(true);

    ifaces = interfaces('192.168.1.73');
    await avancar(30_000);
    expect(await perguntar(socket)).toEqual(['192.168.1.73']);
  });

  // EDGE-R2-26 (auditoria do Edge R2, PDF cdf7a7e3): o `Registry.publish` do bonjour-service 1.4.3 sonda o nome e, com o anúncio
  // antigo da MESMA máquina (mesmo IP) ainda respondendo por ele, para o serviço novo e nunca tenta de novo — liberado o nome, ninguém
  // anunciava `regem.local`. Aqui o "antigo" é quem responde às sondagens pelo nome do serviço enquanto está no ar.
  it('cenário do auditor: o nome ocupado pelo anúncio antigo → sonda de novo com espera progressiva e, liberado, anuncia', async () => {
    ifaces = interfaces('192.168.1.40');
    const socket = subir();
    let antigoNoAr = true;
    const sondagens: number[] = []; // o relógio (falso) de cada consulta da sondagem pelo nome do serviço
    const enviar = socket.send.bind(socket);
    socket.send = (msg: Buffer, ...resto: any[]) => {
      enviar(msg, ...resto);
      const p = pacote.decode(msg);
      const q = p.type === 'query' ? (p.questions ?? []).find((x: any) => /\._regem\._tcp\.local$/.test(x.name)) : null;
      if (!q) return;
      sondagens.push(Date.now());
      if (!antigoNoAr) return;
      // O anúncio antigo responde pelo nome (como o processo anterior da API, na mesma máquina e no mesmo IP).
      const r = pacote.encode({
        type: 'response',
        id: 0,
        flags: pacote.AUTHORITATIVE_ANSWER,
        answers: [{ name: q.name, type: 'SRV', ttl: 120, data: { port: 3001, target: 'regem.local' } }],
      });
      setImmediate(() => socket.emit('message', r, { address: '192.168.1.40', port: 5353, family: 'IPv4', size: r.length }));
    };
    const inicio = Date.now();
    await avancar(3 * 60_000);
    // Nome ocupado: nada anunciado, o aviso uma vez (não a cada sondagem) — e a sondagem é refeita, cada vez mais espaçada.
    expect(await perguntar(socket)).toBeNull();
    expect(avisos.filter((a) => /está em uso na rede/.test(a))).toHaveLength(1);
    const rodadas = sondagens.reduce<number[]>((acc, t) => (acc.length && t - acc[acc.length - 1] < 2_000 ? acc : [...acc, t]), []);
    expect(rodadas.length).toBeGreaterThanOrEqual(3); // antes: 1 — a biblioteca desistia na 1ª
    expect(rodadas.length).toBeLessThanOrEqual(6); // espera progressiva, não uma sondagem a cada conferência de 10 s
    const intervalos = rodadas.slice(1).map((t, i) => t - rodadas[i]);
    expect(intervalos.every((d, i) => i === 0 || d > intervalos[i - 1])).toBe(true);
    expect(rodadas[0] - inicio).toBeLessThan(2_000);

    // O processo antigo sai e libera o nome: na próxima sondagem o servidor anuncia.
    antigoNoAr = false;
    await avancar(10 * 60_000);
    expect(await perguntar(socket)).toEqual(['192.168.1.40']); // antes: null — ninguém mais anunciava regem.local
    expect(logs.join('\n')).toMatch(/mDNS publicado: .* \(192\.168\.1\.40\) — o nome ficou livre/);
    // Publicado, as sondagens param.
    const depois = sondagens.length;
    await avancar(10 * 60_000);
    expect(sondagens.length).toBe(depois);
  });

  it('o nome ocupado e a rede que muda no meio: o pedido recusado não conta como no ar — a troca SONDA, e não anuncia por cima do outro', async () => {
    ifaces = interfaces('192.168.1.40');
    const socket = subir();
    let antigoNoAr = true;
    const enviar = socket.send.bind(socket);
    socket.send = (msg: Buffer, ...resto: any[]) => {
      enviar(msg, ...resto);
      const p = pacote.decode(msg);
      const q = p.type === 'query' ? (p.questions ?? []).find((x: any) => /\._regem\._tcp\.local$/.test(x.name)) : null;
      if (!q || !antigoNoAr) return;
      const r = pacote.encode({ type: 'response', id: 0, flags: pacote.AUTHORITATIVE_ANSWER, answers: [{ name: q.name, type: 'SRV', ttl: 120, data: { port: 3001, target: 'regem.local' } }] });
      setImmediate(() => socket.emit('message', r, { address: '192.168.1.40', port: 5353, family: 'IPv4', size: r.length }));
    };
    await avancar(30_000);
    expect(await perguntar(socket)).toBeNull();
    // A rede muda com o nome AINDA ocupado: o anúncio de antes nunca esteve no ar (o 'up' não veio), então a troca sonda — e, com o
    // outro respondendo, não anuncia. Antes: os endereços pedidos contavam como publicados, a troca pulava a sondagem e o .73 ia ao
    // ar por cima do anúncio que ocupava o nome.
    ifaces = interfaces('192.168.1.73');
    const marca = socket.enviados.length;
    await avancar(30_000);
    expect(await perguntar(socket)).toBeNull();
    expect(anunciosDe(socket, '192.168.1.73', marca).some((a: any) => a.ttl > 0)).toBe(false);
    // O antigo sai: a próxima sondagem acha o nome livre e o .73 entra no ar.
    antigoNoAr = false;
    await avancar(10 * 60_000);
    expect(await perguntar(socket)).toEqual(['192.168.1.73']);
  });

  it('controle: a rede não muda → o nome segue no mesmo IP, sem "adeus" e sem aviso de troca', async () => {
    ifaces = interfaces('192.168.1.40');
    const socket = subir();
    await avancar(5_000);
    const marca = socket.enviados.length;
    await avancar(2 * 60_000);
    expect(await perguntar(socket)).toEqual(['192.168.1.40']);
    expect(anunciosDe(socket, '192.168.1.40', marca).some((a: any) => a.ttl === 0)).toBe(false);
    expect(avisos.join('\n')).not.toMatch(/mudou/);
  });
});

describe('EDGE-R1-90: os endereços do anúncio são os da regra da biblioteca', () => {
  it('fora as internas e as de MAC zerado; IPv4 antes de IPv6, em ordem, sem repetir', () => {
    const lista: any = {
      lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true, mac: '00:00:00:00:00:00' }],
      tunel: [{ address: '10.9.9.9', family: 'IPv4', internal: false, mac: '00:00:00:00:00:00' }],
      Ethernet: [
        { address: 'fe80::1', family: 'IPv6', internal: false, mac: '3c:52:82:4a:19:7e' },
        { address: '192.168.1.73', family: 'IPv4', internal: false, mac: '3c:52:82:4a:19:7e' },
      ],
      'Wi-Fi': [
        { address: '192.168.0.10', family: 'IPv4', internal: false, mac: 'aa:bb:cc:dd:ee:ff' },
        { address: '192.168.1.73', family: 'IPv4', internal: false, mac: 'aa:bb:cc:dd:ee:ff' },
      ],
    };
    expect(enderecosDoAnuncio(lista)).toEqual([
      { familia: 'IPv4', ip: '192.168.0.10' },
      { familia: 'IPv4', ip: '192.168.1.73' },
      { familia: 'IPv6', ip: 'fe80::1' },
    ]);
    expect(enderecosDoAnuncio({} as any)).toEqual([]);
  });
});
