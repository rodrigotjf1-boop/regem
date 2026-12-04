import { AnotaAiService } from './anotaai.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// INT-R1-65 (auditoria de Integrações R1 do prompt único, 04/12/2026) — o Anota Aí podia ACEITAR o pedido A depois de receber o
// detalhe do pedido B. A lista traz A; a consulta de A devolve 200 com o id e os itens de B: o adaptador entregava B à gravação,
// o ciclo aceitava A na Anota Aí e marcava A como visto — e A nunca mais era processado. Com 200 e o corpo vazio, A também virava
// visto. Agora o detalhe só vale com o id IGUAL ao da lista (o mesmo que o adaptador grava), e só o pedido que a gravação
// confirmou é aceito e marcado como visto; a divergência é leitura incompleta deste pedido e volta no próximo ciclo.

const resposta = (status: number, corpo?: unknown) =>
  ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(corpo ?? ''), json: async () => corpo }) as any;

/** O serviço de verdade (`listar`, `pedido`, `sincronizar`) com o transporte de mentira e o config em memória. */
function servico(detalhe: (id: string, ciclo: number) => any, docs: any[], gravar?: (raw: any) => any) {
  const ingeridos: string[] = [];
  const aceitos: string[] = [];
  const delivery: any = {
    ingest: async (_t: string, _u: any, _c: string, raw: any) => {
      ingeridos.push(String(raw?.info?._id ?? raw?._id ?? '(sem id)'));
      return gravar ? gravar(raw) : { externalId: String(raw?.info?._id ?? raw?._id ?? '') || null };
    },
    materializarSeNovoExterno: async () => 'aceito',
    refletirStatusExterno: async () => 'ignorado',
  };
  const s: any = new AnotaAiService({} as any, delivery, { emit: () => undefined } as any);
  s.logger = { log() {}, warn() {}, error() {} };
  const ig = { id: 'ig-a', tenantId: 'loja-a', unidadeId: 'u-a', token: 'tk', config: { seen: [] as string[] } };
  let ciclo = 0;
  s.integracaoDoTenant = async () => ig;
  s.unidadeDestino = async () => 'u-a';
  s.req = async (_ig: any, path: string, init: any = {}) => {
    const get = path.match(/^\/ping\/get\/(.+)$/);
    if (get) return detalhe(get[1], ciclo);
    const aceite = path.match(/^\/order\/accept\/(.+)$/);
    if (aceite && init.method === 'POST') return aceitos.push(aceite[1]), resposta(200, { success: true });
    return resposta(200, { info: { docs } });
  };
  s.gravarNoConfig = async (_id: string, parcial: any) => Object.assign(ig.config, parcial);
  s.medirAtrasoDoStatus = async () => undefined;
  const rodar = async () => {
    ciclo++;
    return s.sincronizar('loja-a').then(
      (n: number) => ({ n, erro: null as any }),
      (erro: any) => ({ n: null, erro }),
    );
  };
  return { s, ig, ingeridos, aceitos, rodar };
}

describe('INT-R1-65 — Anota Aí: o detalhe de outro pedido não grava, não aceita e não marca como visto', () => {
  const detalheDe = (id: string, itens = [{ name: 'X-Burger', quantity: 1, total: 30 }]) => resposta(200, { info: { _id: id, check: 0, items: itens } });

  it('o cenário do auditor: a consulta de A devolve o pedido B — nada gravado, A não é aceito nem vira visto; no ciclo seguinte, com o detalhe certo, A entra UMA vez', async () => {
    const t = servico((id, ciclo) => (ciclo === 1 ? detalheDe('pedido-B') : detalheDe(id)), [{ _id: 'pedido-A', check: 0 }]);
    const c1 = await t.rodar();
    expect(t.ingeridos).toEqual([]); // antes: ['pedido-B']
    expect(t.aceitos).toEqual([]); // antes: ['pedido-A']
    expect(t.ig.config.seen).not.toContain('pedido-A'); // antes: visto — nunca mais processado
    expect(c1.erro).toMatchObject({ name: 'RespostaRecusadaDoCanal' }); // leitura incompleta: conta na sequência do poller
    expect(String(c1.erro.message)).toContain('o detalhe veio de outro pedido');
    expect(t.ig.config).not.toHaveProperty('lastPollAt');
    const c2 = await t.rodar();
    expect(c2).toEqual({ n: 1, erro: null });
    expect(t.ingeridos).toEqual(['pedido-A']);
    expect(t.aceitos).toEqual(['pedido-A']);
    expect(t.ig.config.seen).toContain('pedido-A');
  });

  it('200 com o corpo sem o pedido (`info` vazio): nada gravado, A não vira visto (antes: visto)', async () => {
    const t = servico(() => resposta(200, { info: {} }), [{ _id: 'pedido-A', check: 0 }]);
    const c = await t.rodar();
    expect(t.ingeridos).toEqual([]);
    expect(t.aceitos).toEqual([]);
    expect(t.ig.config.seen).not.toContain('pedido-A');
    expect(String(c.erro?.message)).toContain('o detalhe veio sem o id do pedido');
  });

  it('a gravação que não confirma o pedido (devolve outra linha): A não é aceito nem vira visto, e a volta diz que não gravou', async () => {
    const t = servico((id) => detalheDe(id), [{ _id: 'pedido-A', check: 0 }], () => ({ externalId: 'pedido-B' }));
    const c = await t.rodar();
    expect(t.ingeridos).toEqual(['pedido-A']);
    expect(t.aceitos).toEqual([]);
    expect(t.ig.config.seen).not.toContain('pedido-A');
    expect(String(c.erro?.message)).toContain('não foram gravados');
  });

  it('controle: o detalhe de A com o id de A — gravado, aceito e visto, as três identidades iguais', async () => {
    const t = servico((id) => detalheDe(id), [{ _id: 'pedido-A', check: 0 }]);
    expect(await t.rodar()).toEqual({ n: 1, erro: null });
    expect(t.ingeridos).toEqual(['pedido-A']);
    expect(t.aceitos).toEqual(['pedido-A']);
    expect(t.ig.config.seen).toEqual(['pedido-A']);
  });
});
