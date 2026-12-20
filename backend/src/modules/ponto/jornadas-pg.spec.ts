import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { PontoService } from './ponto.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O TURNO DA MADRUGADA NO PONTO DO REGEM (ERR-1827), contra o Postgres real. No turno das 19h às 3h com intervalo das 21h às 22h,
// o espelho contava 2 h no dia da entrada, perdia as 5 h da madrugada e marcava "batida incompleta" nos dois dias — também no
// fechamento e no PDF que vai ao contador. Prova-se:
//   • a jornada inteira no dia da entrada, com as horas noturnas, sem pendência;
//   • a virada do mês: a saída do dia 1º é do último dia do mês anterior, e não aparece no mês seguinte;
//   • a marcação da madrugada desconsiderada continua fora da conta; a hora ajustada na escala vale no previsto;
//   • "Ponto de hoje" depois da meia-noite: quem entrou ontem e não saiu continua na lista, até o limite da jornada;
//   • o turno do dia fica igual.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('jornadas-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('o turno da madrugada no espelho do ponto (Postgres real)', () => {
  let pool: Pool;
  let ponto: PontoService;
  let loja: string;
  let setor: string;
  let funcao: string;
  let noite: string;
  let manha: string;
  let n = 0;
  const T = randomUUID();
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const em = (dia: string, hora: string) => `${dia}T${hora}:00-03:00`;

  const pessoa = async (nome: string): Promise<string> =>
    (await q(`insert into colaborador (tenant_id, nome, unidade_id, funcao_id) values ($1, $2, $3, $4) returning id::text as id`, [T, nome, loja, funcao]))[0].id;
  async function escalar(quem: string, turno: string, dia: string, override: [string, string] | null = null) {
    const [{ id: et }] = await q(
      `insert into etiqueta (tenant_id, unidade_id, setor_id, funcao_id, sigla, contador) values ($1, $2, $3, $4, 'JN', $5) returning id`,
      [T, loja, setor, funcao, ++n],
    );
    await q(
      `insert into escala_alocacao (tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id, hora_inicio_override, hora_fim_override)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [T, loja, dia, turno, et, quem, override?.[0] ?? null, override?.[1] ?? null],
    );
  }
  async function marcar(quem: string, dia: string, hora: string, tipo: string): Promise<string> {
    const [{ id }] = await q(
      `insert into ponto_marcacao (tenant_id, unidade_id, colaborador_id, nsr, tipo, marcado_em) values ($1, $2, $3, $4, $5, $6) returning id::text as id`,
      [T, loja, quem, ++n, tipo, em(dia, hora)],
    );
    return id;
  }
  async function noiteInteira(quem: string, d1: string, d2: string) {
    await marcar(quem, d1, '19:00', 'entrada');
    await marcar(quem, d1, '21:00', 'intervalo_inicio');
    await marcar(quem, d1, '22:00', 'intervalo_fim');
    await marcar(quem, d2, '03:00', 'saida');
  }

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    pool = new Pool({ connectionString: URL_PG, max: 4 });
    ponto = new PontoService(drizzle(pool, { schema }) as any, null as any, null as any, null as any, null as any, null as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste do turno da madrugada')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja da noite') returning id`, [T]);
    [{ id: setor }] = await q(`insert into setor (tenant_id, unidade_id, nome) values ($1, $2, 'Cozinha') returning id`, [T, loja]);
    [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Auxiliar JN', 'execucao') returning id`, [T]);
    [{ id: noite }] = await q(`insert into turno (tenant_id, unidade_id, nome, hora_inicio, hora_fim) values ($1, $2, 'Noite JN', '19:00', '03:00') returning id`, [T, loja]);
    [{ id: manha }] = await q(`insert into turno (tenant_id, unidade_id, nome, hora_inicio, hora_fim) values ($1, $2, 'Manhã JN', '08:00', '17:00') returning id`, [T, loja]);
  });
  afterAll(async () => {
    await pool?.end();
  });

  it('19h às 3h com intervalo: 7 h no dia da entrada, 5 h noturnas e nada no dia seguinte', async () => {
    const ana = await pessoa('Ana Noite');
    await escalar(ana, noite, '2026-10-14');
    await noiteInteira(ana, '2026-10-14', '2026-10-15');
    const e = await ponto.espelho(T, ana, '2026-10-01', '2026-10-31');
    expect(e.dias.map((d: any) => [d.data, d.trabalhadoMin, d.noturnoMin, d.esperadoMin])).toEqual([['2026-10-14', 420, 300, 480]]);
    expect(e.dias[0].marcacoes.map((m: any) => [m.tipo, m.diaSeguinte])).toEqual([
      ['entrada', false],
      ['intervalo_inicio', false],
      ['intervalo_fim', false],
      ['saida', true],
    ]);
    const p = await ponto.detectarPendenciasMes(T, '2026-10-01');
    expect(p.pendencias.filter((x) => x.colaboradorId === ana)).toEqual([]);
    // pedir só o dia 14, ou só o dia 15, dá a mesma jornada
    expect((await ponto.espelho(T, ana, '2026-10-14', '2026-10-14')).totalTrabalhadoMin).toBe(420);
    expect((await ponto.espelho(T, ana, '2026-10-15', '2026-10-15')).dias).toEqual([]);
  });

  it('a virada do mês: a saída do dia 1º fecha a jornada do último dia do mês anterior', async () => {
    const bia = await pessoa('Bia Virada');
    await escalar(bia, noite, '2026-11-30');
    await noiteInteira(bia, '2026-11-30', '2026-12-01');
    expect((await ponto.espelho(T, bia, '2026-11-01', '2026-11-30')).totalTrabalhadoMin).toBe(420);
    expect((await ponto.espelho(T, bia, '2026-12-01', '2026-12-31')).dias).toEqual([]);
    expect(await ponto.gerarFechamento(T, '2026-11')).toMatchObject({ status: 'ok', totalColaboradores: 1, totalPendencias: 0 });
    const { buffer } = await ponto.gerarEspelhoMensalPdf(T, '2026-11');
    expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('a saída da madrugada esquecida é pendência de um dia só, e a desconsiderada fica fora da conta', async () => {
    const caio = await pessoa('Caio Esqueceu');
    await escalar(caio, noite, '2026-09-30');
    await marcar(caio, '2026-09-30', '19:00', 'entrada');
    const errada = await marcar(caio, '2026-10-01', '00:10', 'saida');
    await q(`insert into ponto_ajuste (tenant_id, colaborador_id, data, tipo, marcacao_id, justificativa) values ($1, $2, '2026-10-01', 'desconsideracao', $3, 'bateu sem querer')`, [T, caio, errada]);
    const p = await ponto.detectarPendenciasMes(T, '2026-09-01');
    expect(p.pendencias.find((x) => x.colaboradorId === caio)?.dias).toEqual([{ data: '2026-09-30', motivo: 'batida incompleta' }]);
    await marcar(caio, '2026-10-01', '03:00', 'saida');
    const e = await ponto.espelho(T, caio, '2026-09-01', '2026-09-30');
    expect(e.dias.map((d: any) => [d.data, d.trabalhadoMin])).toEqual([['2026-09-30', 480]]);
    expect(e.dias[0].marcacoes.map((m: any) => m.desconsiderada)).toEqual([false, true, false]);
  });

  it('a hora ajustada na escala vale no previsto, e o turno do dia fica igual', async () => {
    const davi = await pessoa('Davi Ajustado');
    await escalar(davi, noite, '2026-08-12', ['20:00', '02:00']);
    await escalar(davi, manha, '2026-08-14');
    await marcar(davi, '2026-08-12', '20:00', 'entrada');
    await marcar(davi, '2026-08-13', '02:00', 'saida');
    for (const [h, t] of [['08:00', 'entrada'], ['12:00', 'intervalo_inicio'], ['13:00', 'intervalo_fim'], ['17:00', 'saida']]) await marcar(davi, '2026-08-14', h, t);
    const e = await ponto.espelho(T, davi, '2026-08-01', '2026-08-31');
    expect(e.dias.map((d: any) => [d.data, d.esperadoMin, d.trabalhadoMin])).toEqual([
      ['2026-08-12', 360, 360],
      ['2026-08-14', 540, 480],
    ]);
  });

  it('"Ponto de hoje" depois da meia-noite: quem entrou ontem e não saiu continua na lista', async () => {
    const eva = await pessoa('Eva Madrugada');
    await escalar(eva, noite, '2026-07-14');
    await marcar(eva, '2026-07-14', '19:00', 'entrada');
    await marcar(eva, '2026-07-14', '21:00', 'intervalo_inicio');
    await marcar(eva, '2026-07-14', '22:00', 'intervalo_fim');
    const hoje = (hora: string) => ponto.pessoas(T, '2026-07-15', null, new Date(em('2026-07-15', hora)));
    expect(await hoje('01:00')).toMatchObject([{ nome: 'Eva Madrugada', status: 'trabalhando', marcacoes: 3 }]);
    // a saída esquecida: depois de 16 h da última entrada, ela não segue "trabalhando" o dia inteiro
    expect(await hoje('15:00')).toEqual([]);
    // visto de outro dia, o dia 15 não tem ninguém
    expect(await ponto.pessoas(T, '2026-07-15', null, new Date(em('2026-07-20', '10:00')))).toEqual([]);
    await marcar(eva, '2026-07-15', '03:00', 'saida');
    expect(await hoje('04:00')).toEqual([]);
    expect(await ponto.pessoas(T, '2026-07-14', null, new Date(em('2026-07-15', '04:00')))).toMatchObject([{ status: 'fora', marcacoes: 4, trabalhadoMin: 420 }]);
  });

  it('outra empresa não aparece', async () => {
    expect(await ponto.pessoas(randomUUID(), '2026-07-14')).toEqual([]);
  });
});
