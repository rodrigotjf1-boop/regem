import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { AppError } from '../../../common/errors/app-error';
import { AnotaAiService } from './anotaai.service';
import { AnotaAiPoller } from './anotaai.poller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// INT-R4-10 (auditoria de Integrações, rodada 4, 02/12/2026) — o Anota Aí passava seis minutos sem leitura válida e sem
// alerta. O cenário do auditor: 12 ciclos de 30 s por cenário recebendo 503, tempo esgotado ou 200 sem a lista. A `listar`
// fazia só um aviso e um `break`, a volta "dava certo" com a lista vazia, gravava a "última consulta" e o poller chamava
// `funcionou` — zero falhas contadas, nenhum erro. Agora a página que falha fica registrada, as páginas válidas antes dela
// são tratadas e a volta LANÇA no fim: o poller conta na sequência e dá o erro dos 5 min. Outra loja saudável no mesmo
// ciclo não entra em falha.

const resposta = (status: number, corpo?: unknown) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof corpo === 'string' ? corpo : JSON.stringify(corpo ?? '')),
    json: async () => (typeof corpo === 'string' ? JSON.parse(corpo) : corpo),
  }) as any;

type Transporte = (tenant: string, pagina: number) => Promise<any>;

/** O AnotaAiService de verdade (`listar` e `sincronizar`), com o transporte de mentira por loja e o config em memória. */
function servico(transporte: Transporte, delivery: any = {}) {
  const s: any = new AnotaAiService({} as any, delivery, { emit: () => undefined } as any);
  const lojas: Record<string, any> = {
    'loja-a': { id: 'ig-a', tenantId: 'loja-a', unidadeId: 'u-a', token: 'tk-a', config: { seen: [] } },
    'loja-b': { id: 'ig-b', tenantId: 'loja-b', unidadeId: 'u-b', token: 'tk-b', config: { seen: [] } },
  };
  s.integracoesAtivas = async () => Object.values(lojas);
  s.integracaoDoTenant = async (t: string) => lojas[t];
  s.unidadeDestino = async (t: string) => lojas[t].unidadeId;
  s.req = (ig: any, path: string) => transporte(ig.tenantId, Number(new URL(`https://x${path}`).searchParams.get('currentpage')));
  s.gravacoes = [] as Array<{ id: string; parcial: any }>;
  s.gravarNoConfig = async (id: string, parcial: any) => void s.gravacoes.push({ id, parcial });
  s.aceitar = async () => true;
  s.medirAtrasoDoStatus = async () => undefined;
  return s;
}

describe('INT-R4-10 — Anota Aí: a volta sem leitura válida conta na sequência e dá o erro dos 5 min', () => {
  const edge = process.env.EDGE_MODE;
  beforeEach(() => delete process.env.EDGE_MODE);
  afterEach(() => {
    jest.restoreAllMocks();
    if (edge === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edge;
  });

  async function rodar(falhaDaLojaA: () => Promise<any>, ciclos = 12) {
    let ciclo = 0;
    const s = servico(async (tenant) => (tenant === 'loja-a' ? falhaDaLojaA() : resposta(200, { info: { docs: [] } })));
    const linhas: Array<{ ciclo: number; nivel: string; texto: string }> = [];
    for (const nivel of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, nivel).mockImplementation((m: any) => void linhas.push({ ciclo, nivel, texto: String(m) }));
    const poller = new AnotaAiPoller(s);
    const T0 = Date.parse('2026-12-02T19:00:00Z');
    const relogio = jest.spyOn(Date, 'now');
    for (ciclo = 1; ciclo <= ciclos; ciclo++) {
      relogio.mockReturnValue(T0 + (ciclo - 1) * 30_000);
      await poller.tick();
    }
    const doPoller = (t: string) => linhas.filter((l) => l.texto.startsWith(`poller Anota Aí tenant ${t}`));
    return { s, daLojaA: doPoller('loja-a'), daLojaB: doPoller('loja-b') };
  }

  const cenarios: Array<[string, () => Promise<any>]> = [
    ['503', async () => resposta(503, 'indisponível')],
    ['tempo esgotado', async () => { throw AppError.externalTimeout(); }],
    ['200 sem a lista', async () => resposta(200, { success: true, message: 'ok' })],
  ];

  it.each(cenarios)('%s em 12 ciclos: o erro sai aos 5 min (11º ciclo), uma vez; a "última consulta" não anda; a outra loja segue saudável', async (_nome, falha) => {
    const { s, daLojaA, daLojaB } = await rodar(falha);
    const erros = daLojaA.filter((l) => l.nivel === 'error');
    // Antes: nenhum erro (a volta com a lista vazia contava "funcionou").
    expect(erros.map((l) => l.ciclo)).toEqual([11]);
    expect(erros[0].texto).toMatch(/sem resposta há 5 min \(11 tentativas seguidas\)/);
    expect(daLojaA.filter((l) => l.nivel === 'warn')).toHaveLength(11); // as outras 11 falhas passageiras, contadas
    // Sem página válida nenhuma: nada a gravar — nem a "última consulta" (antes, 12 vezes).
    expect(s.gravacoes.filter((g: any) => g.id === 'ig-a')).toEqual([]);
    // A loja B, no mesmo ciclo: lida a cada 30 s, a "última consulta" anda, nenhuma linha de falha.
    expect(s.gravacoes.filter((g: any) => g.id === 'ig-b' && g.parcial.lastPollAt)).toHaveLength(12);
    expect(daLojaB).toEqual([]);
  });

  it('a recuperação: depois de 3 falhas, a lista válida dá "voltou a responder depois de 3 falha(s)"', async () => {
    let n = 0;
    const { daLojaA } = await rodar(async () => (++n <= 3 ? resposta(503) : resposta(200, { info: { docs: [] } })), 4);
    expect(daLojaA.filter((l) => /voltou a responder depois de 3 falha/.test(l.texto)).map((l) => l.ciclo)).toEqual([4]);
  });

  it('as páginas válidas antes da falha são tratadas (o pedido novo da página 1 entra) e a volta conta como falha; a "última consulta" não anda', async () => {
    const pagina1 = Array.from({ length: 25 }, (_, i) => ({ _id: `ord-${i}`, check: 1 }));
    // Como o real: o ingest devolve a linha gravada, com o id do pedido (INT-R1-65).
    const delivery = { ingest: jest.fn(async (_t: any, _u: any, _c: any, raw: any) => ({ externalId: String(raw?._id) })), materializarSeNovoExterno: jest.fn(async () => 'aceito'), refletirStatusExterno: jest.fn() };
    const s = servico(async (_t, pagina) => (pagina === 1 ? resposta(200, { info: { docs: pagina1 } }) : resposta(503)), delivery);
    s.pedido = async (_ig: any, id: string) => ({ _id: id });
    s.materializarSeNovo = async () => 'aceito';
    await expect(s.sincronizar('loja-a')).rejects.toMatchObject({ name: 'RespostaRecusadaDoCanal', status: 503 });
    expect(delivery.ingest).toHaveBeenCalledTimes(25); // a página 1 inteira foi gravada
    const g = s.gravacoes.filter((x: any) => x.id === 'ig-a');
    expect(g).toHaveLength(1);
    expect(g[0].parcial.seen).toHaveLength(25); // os vistos ficam (o ciclo seguinte não regrava)
    expect(g[0].parcial.lastPollAt).toBeUndefined();
    // Controle: a lista inteira válida (página 2 vazia) grava a "última consulta" e não lança.
    const ok = servico(async (_t, pagina) => resposta(200, { info: { docs: pagina === 1 ? [] : [] } }));
    await expect(ok.sincronizar('loja-a')).resolves.toBe(0);
    expect(ok.gravacoes[0].parcial.lastPollAt).toEqual(expect.any(String));
  });

  it('o "puxar agora" com a lista falhando diz que o Anota Aí não respondeu (503 na tela, não "0 pedidos" nem 500)', async () => {
    const s = servico(async () => resposta(503));
    await expect(s.puxarAgora('loja-a')).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(s.puxarAgora('loja-a')).rejects.toThrow('não respondeu');
  });
});
