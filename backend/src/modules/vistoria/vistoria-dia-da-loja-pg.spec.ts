import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { VistoriaService } from './vistoria.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O DIA DA LOJA NA VISTORIA (EST-R1-34, auditoria do Estoque, prompt único — "Rodada 1", 04/12/2026) — contra Postgres
// (TEST_PG_URL). Virada de ano, vistoria da filial de Manaus SEM data: às 23h30 locais de 31/12 (o Rio já em 01/01) o serviço
// gravava 01/01 — o `hojeISO()` é o dia de São Paulo. Com 31/12 escolhido, ficava certo. Agora, sem a data escolhida, vale o dia
// do fuso GRAVADO da loja (`diaDaLojaDoEstoque`, a régua da perda e da nota), e a rota `hoje` dá à gaveta o mesmo dia.
// Só o relógio (`Date`) é simulado: os temporizadores do pg seguem os de verdade.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('vistoria-dia-da-loja-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const SO_O_RELOGIO: any[] = [
  'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
  'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
];
const ENTRE = new Date('2027-01-01T03:30:00Z'); // Manaus 23h30 de 31/12 · Rio 00h30 de 01/01 (o caso do auditor)
const DEPOIS = new Date('2027-01-01T04:30:00Z'); // Manaus 00h30 de 01/01

descrever('a vistoria sem data entra no dia da loja (EST-R1-34)', () => {
  let pool: Pool;
  let vistorias: VistoriaService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  let manaus: string;
  let rio: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    vistorias = new VistoriaService(drizzle(pool, { schema }) as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste vistoria dia da loja')`, [T]);
    [{ id: manaus }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja Manaus', 'America/Manaus') returning id`, [T]);
    [{ id: rio }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja Rio', 'America/Sao_Paulo') returning id`, [T]);
  });
  afterEach(() => jest.useRealTimers());
  afterAll(async () => {
    if (!pool) return;
    await q(`delete from vistoria where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from unidade where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  const as = (instante: Date) => jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: instante });
  const gravada = async (v: any) => (await q(`select data::text as d from vistoria where id = $1`, [v.id]))[0].d;

  it('Manaus às 23h30 de 31/12, sem data: a vistoria entra em 31/12 (antes: 01/01); a rota "hoje" diz 31/12', async () => {
    as(ENTRE);
    const v: any = await vistorias.create(T, { tipo: 'fechamento' } as any, manaus);
    expect(await gravada(v)).toBe('2026-12-31');
    expect(await vistorias.hoje(T, manaus)).toBe('2026-12-31');
  });

  it('no mesmo instante, o Rio (já 01/01) grava 01/01; a data escolhida fica como está', async () => {
    as(ENTRE);
    expect(await gravada(await vistorias.create(T, { tipo: 'abertura' } as any, rio))).toBe('2027-01-01');
    expect(await vistorias.hoje(T, rio)).toBe('2027-01-01');
    expect(await gravada(await vistorias.create(T, { tipo: 'fechamento', data: '2026-12-31' } as any, manaus))).toBe('2026-12-31');
  });

  it('depois da meia-noite de Manaus, 01/01; sem a loja no topo, a do corpo decide o dia', async () => {
    as(DEPOIS);
    expect(await gravada(await vistorias.create(T, { tipo: 'abertura' } as any, manaus))).toBe('2027-01-01');
    as(ENTRE);
    expect(await gravada(await vistorias.create(T, { tipo: 'padrao', unidadeId: manaus } as any, null))).toBe('2026-12-31');
  });
});
