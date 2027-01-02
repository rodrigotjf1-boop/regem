import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { comecoDoExpediente, diaDeTrabalho, expedienteDeHoje, INICIO_DO_EXPEDIENTE_SQL, inicioDoExpedienteSql, VIRADA_DO_DIA } from './expediente';

// O dia de trabalho da loja vai das 6h às 6h (pedido do dono, 02/01/2027: a senha do delivery não zera à meia-noite).
describe('o expediente', () => {
  it('até as 05:59 é a noite do dia anterior; às 6h começa o dia', () => {
    expect(VIRADA_DO_DIA).toBe(6);
    expect(diaDeTrabalho('2027-01-02', 0)).toBe('2027-01-01');
    expect(diaDeTrabalho('2027-01-02', 5)).toBe('2027-01-01');
    expect(diaDeTrabalho('2027-01-02', 6)).toBe('2027-01-02');
    expect(diaDeTrabalho('2027-01-01', 2)).toBe('2026-12-31'); // a virada do ano também
  });

  it('o de agora sai no relógio da operação (São Paulo), não no da máquina', () => {
    expect(expedienteDeHoje(new Date('2027-01-02T00:10:00-03:00'))).toBe('2027-01-01');
    expect(expedienteDeHoje(new Date('2027-01-02T05:59:59-03:00'))).toBe('2027-01-01');
    expect(expedienteDeHoje(new Date('2027-01-02T06:00:00-03:00'))).toBe('2027-01-02');
    expect(expedienteDeHoje(new Date('2027-01-02T23:59:59-03:00'))).toBe('2027-01-02'); // já é 3 de janeiro em UTC
  });

  it('o começo do expediente, no relógio da loja', () => {
    expect(comecoDoExpediente('2027-01-02')).toBe('2027-01-02 06:00:00');
  });
});

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('expediente.spec: sem TEST_PG_URL — parte do Postgres PULADA');

descrever('o começo do expediente pelo relógio do banco', () => {
  const pools = ['UTC', 'America/Sao_Paulo'].map((fuso) => new Pool({ connectionString: URL_PG, options: `-c timezone=${fuso}`, max: 1 }));
  afterAll(async () => {
    for (const p of pools) await p.end();
  });

  it('é o mesmo instante com a sessão em UTC e em São Paulo, no máximo 24 h atrás, às 6h de São Paulo', async () => {
    for (const p of pools) {
      const r: any = await drizzle(p).execute(sql`
        select to_char(${INICIO_DO_EXPEDIENTE_SQL} at time zone 'America/Sao_Paulo', 'HH24:MI:SS') as hora,
               to_char(${INICIO_DO_EXPEDIENTE_SQL} at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') as dia,
               ${INICIO_DO_EXPEDIENTE_SQL} <= now() and now() - ${INICIO_DO_EXPEDIENTE_SQL} < interval '24 hours' as de_agora`);
      expect(r.rows[0]).toEqual({ hora: '06:00:00', dia: expedienteDeHoje(), de_agora: true });
    }
  });

  it('a meia-noite não vira o expediente: às 23:50, às 00:10 e às 05:59 é o mesmo começo; às 06:00 começa outro', async () => {
    const em = async (instante: string) => {
      const r: any = await drizzle(pools[0]).execute(sql`select ${inicioDoExpedienteSql(sql`${instante}::timestamptz`)} as c`);
      return new Date(r.rows[0].c).toISOString();
    };
    const noite = new Date('2026-12-31T06:00:00-03:00').toISOString();
    expect(await em('2026-12-31T23:50:00-03:00')).toBe(noite);
    expect(await em('2027-01-01T00:10:00-03:00')).toBe(noite);
    expect(await em('2027-01-01T05:59:00-03:00')).toBe(noite);
    expect(await em('2027-01-01T06:00:00-03:00')).toBe(new Date('2027-01-01T06:00:00-03:00').toISOString());
  });
});
