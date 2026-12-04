import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { AnotaAiService } from './anotaai.service';
import { AnotaAiPoller } from './anotaai.poller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// INT-R1-52 (auditoria de Integrações R1 refeita, 03/12/2026) — o Anota Aí registrava ciclos SAUDÁVEIS quando todos os detalhes
// falhavam. O cenário do auditor: 12 ciclos com a lista HTTP 200 e o detalhe do único pedido HTTP 503 — zero entradas e zero
// aceites, mas 12 "ciclo bem-sucedido" e 12 `lastPollAt` atualizados; a consulta manual devolvia "0 pedidos". Agora a falha do
// detalhe é anotada por pedido, a "última consulta" não anda e a volta LANÇA no fim (depois de tratar o que veio): o poller conta
// na sequência e dá o erro dos 5 min, e o "puxar agora" diz que a leitura veio incompleta. Na recuperação o pedido entra uma vez.

const resposta = (status: number, corpo?: unknown) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof corpo === 'string' ? corpo : JSON.stringify(corpo ?? '')),
    json: async () => (typeof corpo === 'string' ? JSON.parse(corpo) : corpo),
  }) as any;

/** O AnotaAiService de verdade (`listar`, `pedido`, `sincronizar`), com o transporte de mentira por loja e o config em memória. */
function servico(detalhe: (tenant: string, id: string) => Promise<any>, docsDe: (tenant: string) => any[]) {
  const ingeridos: string[] = [];
  const delivery: any = {
    // Como o real: devolve a linha gravada (o ciclo só marca como visto o pedido que a gravação confirmou — INT-R1-65).
    ingest: async (_t: string, _u: any, _c: string, raw: any) => (ingeridos.push(String(raw._id)), { externalId: String(raw._id) }),
    materializarSeNovoExterno: async () => 'aceito',
    refletirStatusExterno: async () => 'ignorado',
  };
  const s: any = new AnotaAiService({} as any, delivery, { emit: () => undefined } as any);
  const lojas: Record<string, any> = {
    'loja-a': { id: 'ig-a', tenantId: 'loja-a', unidadeId: 'u-a', token: 'tk-a', config: { seen: [] } },
    'loja-b': { id: 'ig-b', tenantId: 'loja-b', unidadeId: 'u-b', token: 'tk-b', config: { seen: [] } },
  };
  s.integracoesAtivas = async () => Object.values(lojas);
  s.integracaoDoTenant = async (t: string) => lojas[t];
  s.unidadeDestino = async (t: string) => lojas[t].unidadeId;
  s.req = (ig: any, path: string) => {
    const get = path.match(/^\/ping\/get\/(.+)$/);
    if (get) return detalhe(ig.tenantId, get[1]);
    return Promise.resolve(resposta(200, { info: { docs: docsDe(ig.tenantId) } }));
  };
  s.gravacoes = [] as Array<{ id: string; parcial: any }>;
  // A gravação vai para a cópia em memória da loja (como o banco), para o ciclo seguinte ler os vistos.
  s.gravarNoConfig = async (id: string, parcial: any) => {
    s.gravacoes.push({ id, parcial });
    const loja = Object.values(lojas).find((l: any) => l.id === id);
    Object.assign(loja.config, parcial);
  };
  s.aceitar = async () => true;
  s.medirAtrasoDoStatus = async () => undefined;
  return { s, ingeridos };
}

describe('INT-R1-52 — Anota Aí: o detalhe que falha em todos os ciclos não conta como ciclo saudável', () => {
  const edge = process.env.EDGE_MODE;
  beforeEach(() => delete process.env.EDGE_MODE);
  afterEach(() => {
    jest.restoreAllMocks();
    if (edge === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edge;
  });

  /** A loja A tem UM pedido novo em análise; a B, nenhum. `detalheDaA(ciclo)` = a resposta do detalhe naquele ciclo. */
  async function rodar(detalheDaA: (ciclo: number) => any, ciclos = 12) {
    let ciclo = 0;
    const { s, ingeridos } = servico(
      async (tenant, id) => (tenant === 'loja-a' ? detalheDaA(ciclo) : resposta(200, { info: { _id: id, check: 0 } })),
      (tenant) => (tenant === 'loja-a' ? [{ _id: 'ord-1', check: 0 }] : []),
    );
    const linhas: Array<{ ciclo: number; nivel: string; texto: string }> = [];
    for (const nivel of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, nivel).mockImplementation((m: any) => void linhas.push({ ciclo, nivel, texto: String(m) }));
    const poller = new AnotaAiPoller(s);
    const T0 = Date.parse('2026-12-03T19:00:00Z');
    const relogio = jest.spyOn(Date, 'now');
    for (ciclo = 1; ciclo <= ciclos; ciclo++) {
      relogio.mockReturnValue(T0 + (ciclo - 1) * 30_000);
      await poller.tick();
    }
    const doPoller = (t: string) => linhas.filter((l) => l.texto.startsWith(`poller Anota Aí tenant ${t}`));
    return { s, ingeridos, daLojaA: doPoller('loja-a'), daLojaB: doPoller('loja-b') };
  }

  it('o cenário do auditor: 12 ciclos com a lista 200 e o detalhe 503 — zero entradas, o erro sai aos 5 min e a "última consulta" NÃO anda (antes: 12 ciclos "bem-sucedidos")', async () => {
    const { s, ingeridos, daLojaA, daLojaB } = await rodar(() => resposta(503, 'indisponível'));
    expect(ingeridos).toEqual([]);
    const erros = daLojaA.filter((l) => l.nivel === 'error');
    expect(erros.map((l) => l.ciclo)).toEqual([11]); // antes: nenhum erro
    expect(erros[0].texto).toMatch(/leitura incompleta do Anota Aí: o detalhe de 1 pedido\(s\) novo\(s\) não veio \(HTTP 503\)/);
    expect(daLojaA.filter((l) => l.nivel === 'warn')).toHaveLength(11);
    const gravacoesA = s.gravacoes.filter((g: any) => g.id === 'ig-a');
    expect(gravacoesA.filter((g: any) => g.parcial.lastPollAt)).toEqual([]); // antes: 12
    expect(gravacoesA.every((g: any) => !g.parcial.seen.includes('ord-1'))).toBe(true); // não vira "visto": volta no ciclo seguinte
    // A loja B, saudável no mesmo ciclo, segue normal.
    expect(s.gravacoes.filter((g: any) => g.id === 'ig-b' && g.parcial.lastPollAt)).toHaveLength(12);
    expect(daLojaB).toEqual([]);
  });

  it('a falha de transporte do detalhe conta igual (o motivo vai na linha)', async () => {
    const { daLojaA } = await rodar(() => {
      throw new TypeError('fetch failed');
    }, 2);
    expect(daLojaA.map((l) => l.nivel)).toEqual(['warn', 'warn']);
    expect(daLojaA[0].texto).toMatch(/sem resposta \(fetch failed\)/);
  });

  it('a recuperação: depois de 3 ciclos com o detalhe 503, o detalhe volta — o pedido entra UMA vez e a "última consulta" anda', async () => {
    const { s, ingeridos, daLojaA } = await rodar((ciclo) => (ciclo <= 3 ? resposta(503) : resposta(200, { info: { _id: 'ord-1', check: 0 } })), 5);
    expect(ingeridos).toEqual(['ord-1']);
    expect(daLojaA.filter((l) => /voltou a responder depois de 3 falha/.test(l.texto)).map((l) => l.ciclo)).toEqual([4]);
    expect(s.gravacoes.filter((g: any) => g.id === 'ig-a' && g.parcial.lastPollAt)).toHaveLength(2); // ciclos 4 e 5
  });

  it('o "puxar agora" com o detalhe falhando diz quantos pedidos ficaram de fora (503 na tela, não "0 pedidos")', async () => {
    const { s } = servico(async () => resposta(503), () => [{ _id: 'ord-1', check: 0 }]);
    await expect(s.puxarAgora('loja-a')).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(s.puxarAgora('loja-a')).rejects.toThrow('não entregou o detalhe de 1 pedido(s) novo(s)');
  });

  it('controle: a lista vazia é um ciclo saudável (a "última consulta" anda, nada lança)', async () => {
    const { s } = servico(async () => resposta(503), () => []);
    await expect(s.sincronizar('loja-a')).resolves.toBe(0);
    expect(s.gravacoes[0].parcial.lastPollAt).toEqual(expect.any(String));
  });

  it('o que foi tratado no mesmo ciclo é preservado: um pedido entra, o outro sem detalhe volta; a volta lança', async () => {
    const { s, ingeridos } = servico(
      async (_t, id) => (id === 'ord-ok' ? resposta(200, { info: { _id: 'ord-ok', check: 0 } }) : resposta(502)),
      () => [{ _id: 'ord-ok', check: 0 }, { _id: 'ord-falha', check: 0 }],
    );
    await expect(s.sincronizar('loja-a')).rejects.toMatchObject({ name: 'RespostaRecusadaDoCanal', status: 502 });
    expect(ingeridos).toEqual(['ord-ok']);
    expect(s.gravacoes[0].parcial.seen).toEqual(['ord-ok']);
    expect(s.gravacoes[0].parcial.lastPollAt).toBeUndefined();
  });
});
