import { RedeLocalService } from './rede-local.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R1-112 (auditoria do edge, PDF 345cb252, 07/12/2026) — loja de Manaus, navegador em UTC: a medição de 03:20 UTC de
// 06/12/2026 aparecia no cartão "Endereço na rede" como "06/12 às 03h20" (o fuso do navegador); na loja eram 23:20 de 05/12.
// A tela passa a usar o fuso da LOJA que a resposta traz: na nuvem, `minha-loja/servidor` já mandava; no servidor da loja,
// `GET /edge/rede` não mandava nenhum. Aqui: o `/edge/rede` devolve o fuso da loja (a mesma régua da nuvem), e o fuso da
// operação quando não dá para saber.
describe('EDGE-R1-112: GET /edge/rede devolve o fuso da loja deste servidor', () => {
  const antes = { EDGE_MODE: process.env.EDGE_MODE, EDGE_UNIDADE_ID: process.env.EDGE_UNIDADE_ID };
  beforeEach(() => {
    process.env.EDGE_MODE = 'true';
    delete process.env.EDGE_UNIDADE_ID;
  });
  afterAll(() => {
    for (const [k, v] of Object.entries(antes)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });

  /** O banco de mentira: toda leitura devolve uma linha com o fuso dado (o `sync_state` sem valor guardado). */
  const banco = (timezone: string | null, consultas: string[] = []) =>
    ({
      execute: async (q: any) => {
        try {
          consultas.push(JSON.stringify(q?.queryChunks ?? q));
        } catch {
          consultas.push(String(q));
        }
        return { rows: timezone === null ? [] : [{ timezone, valor: null }] };
      },
    }) as any;
  /** A resposta lida sem o tipo do serviço: no código antigo (sem o campo) o teste RODA e reprova pela conferência. */
  const ler = async (db: any): Promise<any> => new RedeLocalService(db).ler('t1');

  it('o cenário do auditor: a loja de Manaus → fuso "America/Manaus" na resposta (antes: nenhum fuso)', async () => {
    const r = await ler(banco('America/Manaus'));
    expect(r.fuso).toBe('America/Manaus');
    expect(r.nome).toBe('regem.local'); // o resto da resposta continua
  });

  it('com a loja do servidor definida, a consulta é a dela (na empresa da sessão)', async () => {
    process.env.EDGE_UNIDADE_ID = '11111111-1111-4111-8111-111111111111';
    const consultas: string[] = [];
    const r = await ler(banco('America/Cuiaba', consultas));
    expect(r.fuso).toBe('America/Cuiaba');
    expect(consultas.some((c) => c.includes('11111111-1111-4111-8111-111111111111') && c.includes('t1'))).toBe(true);
  });

  it('sem saber (empresa sem loja única, fuso inválido ou o banco fora) → o fuso da operação, e a rede vem do mesmo jeito', async () => {
    expect((await ler(banco(null))).fuso).toBe('America/Sao_Paulo');
    expect((await ler(banco('Lua/Base_Alfa'))).fuso).toBe('America/Sao_Paulo');
    const fora = { execute: async () => { throw new Error('conexão recusada'); } } as any;
    const r = await ler(fora);
    expect(r.fuso).toBe('America/Sao_Paulo');
    expect(r.nome).toBe('regem.local');
  });
});
