import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { PontoService } from './ponto.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O MEI PRESTADOR NÃO MARCA PONTO (contratação, frente 5, CI-10), contra o Postgres real (a mig 593 desce à loja). Prova-se:
//   • o terminal e o "Meu ponto" recusam com o código da PESSOA, sem gravar e sem mexer no equipamento;
//   • a marcação que a gestão inclui também, a não ser a do tempo em que ela era empregada;
//   • os outros vínculos marcam como antes.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('prestador-fora-do-ponto-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('o MEI prestador fora do ponto (Postgres real)', () => {
  let pool: Pool;
  let ponto: PontoService;
  let loja = '';
  let equipamento = '';
  let paula = '';
  let equipamentosLidos = 0;
  const T = randomUUID();
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const pessoa = async (nome: string, vinculo: string): Promise<string> =>
    (await q(`insert into colaborador (tenant_id, nome, unidade_id, vinculo) values ($1, $2, $3, $4) returning id::text as id`, [T, nome, loja, vinculo]))[0].id;
  const marcacoes = async (id: string) => Number((await q(`select count(*)::int as n from ponto_marcacao where colaborador_id = $1`, [id]))[0].n);
  const marcar = (id: string, origem = 'web') => ponto.marcar(T, id, 'execucao', { tipo: 'entrada' } as any, origem, undefined, loja);
  const incluir = (id: string, quando: Date) =>
    ponto.incluirMarcacao(T, paula, 'gerente', { colaboradorId: id, tipo: 'saida', marcadoEm: quando.toISOString(), justificativa: 'esqueceu' } as any, loja);
  const recusa = async (p: Promise<any>) =>
    p.then(
      () => {
        throw new Error('não recusou');
      },
      (e: any) => e.getResponse?.() ?? e,
    );
  const RECUSA = { statusCode: 409, code: 'PRESTADOR_FORA_DO_PONTO', message: 'O MEI prestador não marca ponto: ele recebe por entrega, com a nota de serviço.' };

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    pool = new Pool({ connectionString: URL_PG, max: 4 });
    const equipamentos = { resolverPadrao: async () => (equipamentosLidos++, { id: equipamento }) };
    const nada = { registrar: async () => undefined, emit: () => true, ativo: async () => true };
    ponto = new PontoService(drizzle(pool, { schema }) as any, nada as any, equipamentos as any, nada as any, nada as any, null as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste do prestador fora do ponto')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Centro') returning id::text as id`, [T]);
    [{ id: equipamento }] = await q(`insert into equipamento (tenant_id, unidade_id, nome, tipo, token) values ($1, $2, 'REP do teste', 'ponto', $3) returning id::text as id`, [T, loja, `teste-${randomUUID()}`]);
    paula = await pessoa('Paula Gerente', 'clt');
  });
  afterAll(async () => {
    if (!pool) return;
    for (const tab of ['ponto_marcacao', 'equipamento', 'colaborador', 'unidade']) await q(`delete from ${tab} where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from empresa where id = $1`, [T]).catch(() => {});
    await pool.end();
  });

  it('o terminal, o "Meu ponto" e a marcação incluída pela gestão recusam, sem gravar nada nem mexer no equipamento', async () => {
    const elias = await pessoa('Elias Prestador', 'mei');
    const antes = equipamentosLidos;
    for (const p of [marcar(elias, 'terminal'), marcar(elias), incluir(elias, new Date())]) expect(await recusa(p)).toEqual(RECUSA);
    expect(await marcacoes(elias)).toBe(0);
    expect(equipamentosLidos).toBe(antes);
  });

  it('quem era empregado e virou MEI: o ponto antigo ainda se corrige, até um dia depois da última marcação dele; daí em diante, não', async () => {
    const davi = await pessoa('Davi Que Virou MEI', 'clt');
    const dia = 86_400_000;
    const ultima = new Date(Date.now() - 10 * dia);
    await q(`insert into ponto_marcacao (tenant_id, unidade_id, colaborador_id, nsr, tipo, marcado_em, origem) values ($1, $2, $3, 900, 'entrada', $4, 'terminal')`, [T, loja, davi, ultima]);
    await q(`update colaborador set vinculo = 'mei' where id = $1`, [davi]);
    await incluir(davi, new Date(ultima.getTime() + dia / 3));
    expect(await marcacoes(davi)).toBe(2);
    // A incluída não empurra o limite (senão uma puxaria a outra, dia a dia).
    expect(await recusa(incluir(davi, new Date(ultima.getTime() + 1.2 * dia)))).toEqual(RECUSA);
    expect(await recusa(marcar(davi))).toEqual(RECUSA);
    expect(await marcacoes(davi)).toBe(2);
  });

  it('os outros vínculos marcam como antes', async () => {
    for (const v of ['clt', 'intermitente', 'horista', 'pj', 'autonomo']) {
      const id = await pessoa(`Pessoa ${v}`, v);
      await marcar(id, 'terminal');
      expect(await marcacoes(id)).toBe(1);
    }
  });
});
