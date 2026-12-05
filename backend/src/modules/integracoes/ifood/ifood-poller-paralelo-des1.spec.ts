import { Logger } from '@nestjs/common';
import { RespostaRecusadaDoCanal } from '../../../common/falhas-do-poller';
import * as moduloDoPoller from './ifood.poller';

/* eslint-disable @typescript-eslint/no-explicit-any */

const { IfoodPoller } = moduloDoPoller;
// `as any`: a prova "falha no antigo" roda esta spec contra o poller de antes, que não tinha o limite nem a função.
const { EMPRESAS_EM_PARALELO, porEmpresaComLimite } = moduloDoPoller as any;

// DES-R1-14 (auditoria de Desempenho, rodada 1, 04/12/2026): o poller do iFood atendia UMA integração por vez — a consulta
// lenta de uma empresa segurava o início de todas as outras (13 integrações de 12 empresas: mediana 233 → 78 ms por volta
// no ensaio do auditor). Agora até 3 empresas ao mesmo tempo (as cotas do aplicativo são compartilhadas) e, DENTRO de cada
// empresa, uma integração por vez, na ordem de sempre. A prova é determinística: relógio falso do jest (nada de tempo real),
// o máximo de consultas em andamento e nunca duas da mesma empresa juntas.

const T0 = Date.parse('2026-12-05T18:00:00Z');

/** Até a promessa acabar, andando o relógio falso de 1 em 1 ms; devolve quantos ms do relógio falso ela levou. */
async function rodarAteAcabar(p: Promise<unknown>): Promise<number> {
  const ini = Date.now();
  let fim = false;
  let erro: unknown = null;
  p.then(
    () => void (fim = true),
    (e) => {
      fim = true;
      erro = e;
    },
  );
  for (let passos = 0; !fim; passos++) {
    if (passos > 100_000) throw new Error('a volta não acabou');
    await jest.advanceTimersByTimeAsync(1);
  }
  if (erro) throw erro;
  return Date.now() - ini;
}

const integracao = (tenant: string, sufixo = '') => ({ id: `ig-${tenant}${sufixo}`, tenantId: tenant, unidadeId: null, merchantId: `m-${tenant}${sufixo}`, config: {} });

/**
 * O IfoodService de mentira: cada consulta ao iFood (o polling e o reenvio dos cancelamentos) entra e sai do "em andamento";
 * o polling espera o atraso pedido no relógio falso. Anota a sequência de chamadas de cada integração.
 */
function servico(integs: any[], opcoes: { atraso?: (n: number, ig: any) => number; eventos?: (ig: any) => any[]; recusa?: (ig: any) => Error | null } = {}) {
  const andamento = { agora: 0, max: 0, porEmpresa: new Map<string, number>(), maxPorEmpresa: 0, empresasJuntas: 0 };
  const chamadas: string[] = [];
  const doIg = new Map<string, string[]>();
  const anotar = (ig: any, o: string) => {
    chamadas.push(`${ig.id}:${o}`);
    doIg.set(ig.id, [...(doIg.get(ig.id) ?? []), o]);
  };
  const entrar = (ig: any) => {
    andamento.agora++;
    andamento.max = Math.max(andamento.max, andamento.agora);
    const n = (andamento.porEmpresa.get(ig.tenantId) ?? 0) + 1;
    andamento.porEmpresa.set(ig.tenantId, n);
    andamento.maxPorEmpresa = Math.max(andamento.maxPorEmpresa, n);
    andamento.empresasJuntas = Math.max(andamento.empresasJuntas, [...andamento.porEmpresa.values()].filter((x) => x > 0).length);
  };
  const sair = (ig: any) => {
    andamento.agora--;
    andamento.porEmpresa.set(ig.tenantId, (andamento.porEmpresa.get(ig.tenantId) ?? 1) - 1);
  };
  let consultas = 0;
  const s: any = {
    integracoesAtivas: async () => integs,
    polling: async (ig: any) => {
      const n = consultas++;
      entrar(ig);
      anotar(ig, 'polling');
      try {
        await new Promise((r) => setTimeout(r, opcoes.atraso ? opcoes.atraso(n, ig) : 10));
        const recusa = opcoes.recusa?.(ig);
        if (recusa) throw recusa;
        return opcoes.eventos ? opcoes.eventos(ig) : [];
      } finally {
        sair(ig);
      }
    },
    acknowledge: async (ig: any, evs: any[]) => {
      anotar(ig, `ack:${evs.map((e) => e.id).join(',')}`);
      return { confirmados: evs.length, pendentes: 0, falhas: [] };
    },
    reconciliarCancels: async (ig: any) => {
      entrar(ig);
      anotar(ig, 'reconciliar');
      try {
        await Promise.resolve();
        return 0;
      } finally {
        sair(ig);
      }
    },
  };
  return { s, andamento, chamadas, doIg };
}

/** O delivery de mentira: o "pronto" do iFood (RTP) materializa e reflete; anota na sequência da integração. */
function delivery(chamadas: string[], doIg: Map<string, string[]>, integs: any[]) {
  const igDe = (tenant: string) => integs.filter((i) => i.tenantId === tenant);
  const anotar = (tenant: string, orderId: string, o: string) => {
    const ig = igDe(tenant).find((i) => orderId.startsWith(i.id)) ?? igDe(tenant)[0];
    chamadas.push(`${ig.id}:${o}`);
    doIg.set(ig.id, [...(doIg.get(ig.id) ?? []), o]);
  };
  return {
    materializarSeNovoExterno: async (t: string, _c: string, orderId: string) => {
      anotar(t, orderId, `materializar:${orderId}`);
      return 'ja-existia';
    },
    refletirStatusExterno: async (t: string, _c: string, orderId: string, alvo: string) => {
      anotar(t, orderId, `refletir:${orderId}:${alvo}`);
      return 'ok';
    },
  } as any;
}

describe('DES-R1-14 — o poller do iFood atende até 3 empresas juntas, uma integração por vez em cada empresa', () => {
  const edge = process.env.EDGE_MODE;
  beforeEach(() => {
    delete process.env.EDGE_MODE;
    jest.useFakeTimers({ now: T0 });
    for (const nivel of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, nivel).mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    if (edge === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edge;
  });

  // O cenário do auditor: 13 integrações de 12 empresas (a T01 com duas, na 1ª e na 7ª posição), 45 ms na primeira consulta e
  // 10 ms nas demais. Antes: 1 consulta em andamento por vez e 165 ms do relógio falso; agora: 3 empresas juntas, a mesma
  // empresa nunca em duas, e a volta inteira em 60 ms.
  it('contagem: até 3 consultas em andamento (antes 1), nunca duas da mesma empresa; a volta cabe em menos da metade do tempo', async () => {
    const integs = [integracao('T01', 'a'), ...['T02', 'T03', 'T04', 'T05', 'T06'].map((t) => integracao(t)), integracao('T01', 'b'), ...['T07', 'T08', 'T09', 'T10', 'T11', 'T12'].map((t) => integracao(t))];
    const { s, andamento, chamadas } = servico(integs, { atraso: (n) => (n === 0 ? 45 : 10) });
    const poller = new IfoodPoller(s, {} as any);
    const duracao = await rodarAteAcabar(poller.tick(T0));

    expect(andamento.max).toBe(3); // antes: 1
    expect(andamento.empresasJuntas).toBe(3);
    expect(EMPRESAS_EM_PARALELO).toBe(3);
    expect(andamento.maxPorEmpresa).toBe(1); // a mesma empresa nunca em duas consultas juntas
    // Todas consultadas uma vez só, com o reenvio dos cancelamentos depois do polling de cada uma.
    expect(chamadas.filter((c) => c.endsWith(':polling')).sort()).toEqual(integs.map((i) => `${i.id}:polling`).sort());
    for (const i of integs) expect(chamadas.indexOf(`${i.id}:reconciliar`)).toBeGreaterThan(chamadas.indexOf(`${i.id}:polling`));
    // A T01 em sequência: a 2ª integração só começa depois da 1ª terminar (reenvio incluído).
    expect(chamadas.indexOf('ig-T01b:polling')).toBeGreaterThan(chamadas.indexOf('ig-T01a:reconciliar'));
    // O relógio falso: 45 + 12 × 10 = 165 ms em sequência; com 3 empresas juntas, 60 ms.
    expect(duracao).toBeLessThan(165 / 2);
  });

  it('a proteção contra voltas sobrepostas vale até a ÚLTIMA empresa terminar', async () => {
    const integs = ['T01', 'T02', 'T03', 'T04'].map((t) => integracao(t));
    const { s, chamadas } = servico(integs, { atraso: (_n, ig) => (ig.tenantId === 'T04' ? 100 : 10) });
    const poller = new IfoodPoller(s, {} as any);
    const volta = poller.tick(T0);
    let acabou = false;
    void volta.then(() => (acabou = true));
    await jest.advanceTimersByTimeAsync(50); // T01–T03 terminaram; a T04 ainda está no polling
    expect(acabou).toBe(false);
    await poller.tick(T0 + 50); // a volta seguinte chega no meio: não consulta ninguém
    expect(chamadas.filter((c) => c.endsWith(':polling'))).toHaveLength(4);
    await rodarAteAcabar(volta);
    await rodarAteAcabar(poller.tick(T0 + 30_000)); // terminada, a próxima volta consulta as 4 de novo
    expect(chamadas.filter((c) => c.endsWith(':polling'))).toHaveLength(8);
  });

  // Equivalência (passa no código antigo e no novo): cada integração faz a MESMA sequência — polling, o efeito de cada evento,
  // a confirmação de leitura só dos processados e o reenvio dos cancelamentos —; a espera do 429 fica só na integração que a
  // recebeu; a empresa com duas integrações as atende na ordem da lista.
  it('equivalência: a sequência de cada integração, a confirmação depois do efeito, o 429 por integração e a ordem dentro da empresa', async () => {
    const integs = [integracao('T01', 'a'), integracao('T02'), integracao('T03'), integracao('T01', 'b'), integracao('T04')];
    const eventos = (ig: any) => [
      { id: `${ig.id}-e1`, code: 'RTP', orderId: `${ig.id}-p1` },
      { id: `${ig.id}-e2`, code: 'KEEPALIVE' },
    ];
    let limitada = true;
    const { s, chamadas, doIg } = servico(integs, {
      eventos,
      recusa: (ig) => (ig.tenantId === 'T03' && limitada ? new RespostaRecusadaDoCanal('polling HTTP 429', 429, 60_000) : null),
    });
    const poller = new IfoodPoller(s, delivery(chamadas, doIg, integs));

    await rodarAteAcabar(poller.tick(T0));
    for (const ig of integs.filter((i) => i.tenantId !== 'T03'))
      expect(doIg.get(ig.id)).toEqual(['polling', `materializar:${ig.id}-p1`, `refletir:${ig.id}-p1:pronto`, `ack:${ig.id}-e1,${ig.id}-e2`, 'reconciliar']);
    // O 429: nada processado nem confirmado; o reenvio dos cancelamentos segue.
    expect(doIg.get('ig-T03')).toEqual(['polling', 'reconciliar']);
    // A T01: a 2ª integração só depois de a 1ª confirmar e reenviar.
    expect(chamadas.indexOf('ig-T01b:polling')).toBeGreaterThan(chamadas.indexOf('ig-T01a:reconciliar'));

    // 30 s depois: a T03 ainda espera o Retry-After de 60 s (não é consultada); as outras seguem.
    limitada = false;
    doIg.clear();
    jest.setSystemTime(T0 + 30_000);
    await rodarAteAcabar(poller.tick(T0 + 30_000));
    expect(doIg.get('ig-T03')).toEqual(['reconciliar']);
    for (const id of ['ig-T01a', 'ig-T01b', 'ig-T02', 'ig-T04']) expect(doIg.get(id)?.[0]).toBe('polling');
    // 60 s depois: a T03 volta a ser consultada.
    doIg.clear();
    jest.setSystemTime(T0 + 60_000);
    await rodarAteAcabar(poller.tick(T0 + 60_000));
    expect(doIg.get('ig-T03')).toEqual(['polling', 'materializar:ig-T03-p1', 'refletir:ig-T03-p1:pronto', 'ack:ig-T03-e1,ig-T03-e2', 'reconciliar']);
  });
});

describe('DES-R1-14 — porEmpresaComLimite', () => {
  it('lista vazia não chama nada; limite torto vale 1; empresa repetida em sequência na ordem da lista', async () => {
    const feitos: string[] = [];
    await porEmpresaComLimite([], 3, async () => void feitos.push('x'));
    expect(feitos).toEqual([]);
    const itens = [
      { tenantId: 'A', n: 1 },
      { tenantId: 'B', n: 2 },
      { tenantId: 'A', n: 3 },
    ];
    await porEmpresaComLimite(itens, 0, async (i) => void feitos.push(`${i.tenantId}${i.n}`));
    expect(feitos).toEqual(['A1', 'A3', 'B2']); // um trabalhador só: a empresa A inteira, depois a B
  });

  it('um item que lança não para os outros, e o erro sai só depois de TODOS terminarem', async () => {
    const feitos: string[] = [];
    const itens = ['A', 'B', 'C', 'D'].map((t) => ({ tenantId: t }));
    let terminouAntesDoErro = false;
    await expect(
      porEmpresaComLimite(itens, 2, async (i) => {
        await Promise.resolve();
        if (i.tenantId === 'A') throw new Error('falhou A');
        feitos.push(i.tenantId);
        if (i.tenantId === 'D') terminouAntesDoErro = true;
      }),
    ).rejects.toThrow('falhou A');
    expect(feitos.sort()).toEqual(['B', 'C', 'D']);
    expect(terminouAntesDoErro).toBe(true);
  });
});
