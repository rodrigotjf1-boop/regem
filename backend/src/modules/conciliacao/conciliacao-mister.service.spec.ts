import { EMPRESAS_POR_VOLTA, ConciliacaoMisterService } from './conciliacao-mister.service';

// A FILA das empresas que a volta dos avisos calcula, sem o banco: quem falha não segura as outras nem é refeita a cada minuto (V84). O
// cálculo de verdade está na `conciliacao-pg.spec.ts`.

const BOA = 'boa';
const INICIO = Date.parse('2026-12-23T13:00:00Z');
const MINUTO = 60_000;

/** O serviço com as empresas de agora e as que falham; `lidas` conta quantas vezes cada uma foi calculada. */
function montar(ids: string[], falham: (id: string) => boolean) {
  const impressoes = new Map(ids.map((id) => [id, 'a']));
  const lidas = new Map<string, number>();
  const s = new ConciliacaoMisterService({} as any, {} as any, {} as any, {} as any);
  (s as any).logger = { warn: jest.fn() };
  jest.spyOn(s as any, 'impressoes').mockImplementation(async () => [...impressoes].map(([id, impressao]) => ({ id, impressao })));
  jest.spyOn(s as any, 'ler').mockImplementation(async (id: any) => {
    lidas.set(id, (lidas.get(id) ?? 0) + 1);
    if (falham(id)) throw new Error('não calculei');
    return { tenantId: id };
  });
  const volta = async (minutos: number) => {
    const r = await s.paraOMister(undefined, new Date(INICIO + minutos * MINUTO));
    return { prontas: r.retratos.map((x) => x.tenantId), naoLidas: r.naoLidas };
  };
  return { volta, lidas, impressoes };
}

describe('a fila das empresas para os avisos', () => {
  const antes = process.env.CONCILIACAO;
  beforeAll(() => void (process.env.CONCILIACAO = '1'));
  afterAll(() => {
    if (antes === undefined) delete process.env.CONCILIACAO;
    else process.env.CONCILIACAO = antes;
  });

  it('as que falham, mesmo mais do que cabem numa volta, não impedem a boa de sair na volta seguinte', async () => {
    const ruins = Array.from({ length: EMPRESAS_POR_VOLTA + 1 }, (_, i) => `ruim-${i}`);
    const { volta } = montar([...ruins, BOA], (id) => id !== BOA);
    expect(await volta(0)).toEqual({ prontas: [], naoLidas: [...ruins, BOA] });
    // A boa sai, e as outras seguem como "não li": o aviso aberto delas fica como está.
    expect(await volta(1)).toEqual({ prontas: [BOA], naoLidas: ruins });
  });

  it('a que falhou só é calculada de novo depois da espera, mesmo que algo nela mude no meio', async () => {
    let falha = true;
    const { volta, lidas, impressoes } = montar(['ruim', BOA], (id) => id === 'ruim' && falha);
    await volta(0);
    impressoes.set('ruim', 'b');
    for (const minuto of [1, 5, 9]) expect(await volta(minuto)).toEqual({ prontas: [BOA], naoLidas: ['ruim'] });
    expect([lidas.get('ruim'), lidas.get(BOA)]).toEqual([1, 1]);
    falha = false;
    expect(await volta(10)).toEqual({ prontas: ['ruim', BOA], naoLidas: [] });
    expect(lidas.get('ruim')).toBe(2);
  });

  it('a que falha depois de ter dado certo não mostra o retrato velho; e a que sai da lista sai da memória', async () => {
    let falha = false;
    const { volta, lidas, impressoes } = montar([BOA], () => falha);
    expect((await volta(0)).prontas).toEqual([BOA]);
    falha = true;
    impressoes.set(BOA, 'b');
    expect(await volta(1)).toEqual({ prontas: [], naoLidas: [BOA] });
    impressoes.delete(BOA);
    expect(await volta(2)).toEqual({ prontas: [], naoLidas: [] });
    falha = false;
    impressoes.set(BOA, 'b');
    // Voltou à lista: é como a que nunca foi tentada, sem espera.
    expect((await volta(3)).prontas).toEqual([BOA]);
    expect(lidas.get(BOA)).toBe(3);
  });
});
