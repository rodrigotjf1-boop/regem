import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { periodoDaListaDoEstoque } from '../../common/dia-do-estoque';
import { VistoriaService } from './vistoria.service';
import { VistoriaController } from './vistoria.controller';
import { DesperdicioController } from '../desperdicio/desperdicio.controller';
import { RecebimentoController } from '../recebimento/recebimento.controller';
import { ComprasController } from '../compras/compras.controller';
import { OrdemProducaoController } from '../ordem-producao/ordem-producao.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "ÚLTIMOS 7 DIAS" NO DIA DA LOJA (EST-R1-97, rodada 2 da auditoria do Estoque, PDF 5c7029a2) — contra Postgres (TEST_PG_URL).
// A tela calculava o período no navegador, sempre no fuso de São Paulo: às 03h30 UTC de 01/01/2027 (23h30 de 31/12 em Manaus)
// Vistorias e Ordens pediam 26/12–01/01 — a vistoria de 25/12 da loja de Manaus sumia da lista e o dia 01/01, ainda futuro na
// loja, entrava. Agora a tela manda `?dias=7` e o SERVIDOR resolve pelo fuso gravado da loja (`periodoDaListaDoEstoque`), nas
// cinco listas: Vistorias, Desperdício, Recebimento, Pedidos e o relatório de Ordens. As datas (`inicio`/`fim`) seguem valendo.
// Só o relógio (`Date`) é simulado: os temporizadores do pg seguem os de verdade.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('periodo-da-lista-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const SO_O_RELOGIO: any[] = [
  'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
  'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
];
const ENTRE = new Date('2027-01-01T03:30:00Z'); // Manaus 23h30 de 31/12 · São Paulo 00h30 de 01/01 (o caso do auditor)

descrever('"últimos N dias" pelo dia da loja nas listas do Estoque (EST-R1-97 R2)', () => {
  let pool: Pool;
  let db: any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  let manaus: string;
  let sp: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
    await q(`insert into empresa (id, nome) values ($1, 'teste periodo da lista')`, [T]);
    [{ id: manaus }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja Manaus', 'America/Manaus') returning id`, [T]);
    [{ id: sp }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja SP', 'America/Sao_Paulo') returning id`, [T]);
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
  const user = (unidadeId: string | null = null): any => ({ tenantId: T, colaboradorId: randomUUID(), categoria: 'presidente', unidadeId, permissoes: { ver_financeiro: true } });

  it('a função: Manaus às 23h30 de 31/12 → 25/12 a 31/12; São Paulo no mesmo instante → 26/12 a 01/01', async () => {
    as(ENTRE);
    expect(await periodoDaListaDoEstoque(db, T, manaus, { dias: '7' })).toEqual({ inicio: '2026-12-25', fim: '2026-12-31' });
    expect(await periodoDaListaDoEstoque(db, T, sp, { dias: '7' })).toEqual({ inicio: '2026-12-26', fim: '2027-01-01' });
    expect(await periodoDaListaDoEstoque(db, T, manaus, { dias: '1' })).toEqual({ inicio: '2026-12-31', fim: '2026-12-31' });
    // as datas continuam como eram; nada de período = sem limite
    expect(await periodoDaListaDoEstoque(db, T, manaus, { inicio: '2026-12-01', fim: '2026-12-10' })).toEqual({ inicio: '2026-12-01', fim: '2026-12-10' });
    expect(await periodoDaListaDoEstoque(db, T, manaus, {})).toEqual({ inicio: null, fim: null });
  });

  it('recusa (400, antes de ler) os dias fora de 1 a 366, não inteiros, e as duas formas juntas', async () => {
    as(ENTRE);
    for (const dias of ['0', '367', '-1', '7.5', 'sete', ' ', '1e2']) {
      await expect(periodoDaListaDoEstoque(db, T, manaus, { dias })).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(periodoDaListaDoEstoque(db, T, manaus, { dias: '7', inicio: '2026-12-01' })).rejects.toThrow(/não os dois/);
    await expect(periodoDaListaDoEstoque(db, T, manaus, { dias: '7', fim: '2026-12-31' })).rejects.toThrow(/não os dois/);
    await expect(periodoDaListaDoEstoque(db, T, manaus, { dias: 7 as any })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a rota das Vistorias com ?dias=7: a de 25/12 de Manaus aparece; a de 01/01 (ainda futura na loja) não', async () => {
    as(ENTRE);
    const svc = new VistoriaService(db);
    const ctrl = new VistoriaController(svc);
    const em = async (data: string) => (await svc.create(T, { tipo: 'fechamento', data } as any, manaus)).id;
    const v24 = await em('2026-12-24');
    const v25 = await em('2026-12-25');
    const v31 = await em('2026-12-31');
    const v01 = await em('2027-01-01');
    const ids = (await ctrl.findAll(user(manaus), manaus, undefined, undefined, '7')).map((v: any) => v.id);
    expect(ids).toEqual(expect.arrayContaining([v25, v31]));
    expect(ids).not.toContain(v24);
    expect(ids).not.toContain(v01);
    await expect(ctrl.findAll(user(manaus), manaus, '2026-12-01', undefined, '7')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('as outras quatro rotas passam o período do dia da loja ao serviço (Desperdício, Recebimento, Pedidos e Ordens)', async () => {
    as(ENTRE);
    const pedido: any[] = [];
    const servico = (nome: string): any => ({
      periodoDaLista: (t: string, a: string | null, c: any) => periodoDaListaDoEstoque(db, t, a, c),
      periodoDoRelatorio: (t: string, a: string | null, c: any) => periodoDaListaDoEstoque(db, t, a, c),
      findAll: async (_u: any, _a: any, periodo: any) => (pedido.push([nome, periodo]), []),
      listListas: async (_t: any, _a: any, periodo: any) => (pedido.push([nome, periodo]), []),
      relatorio: async (_t: any, de: any, ate: any) => (pedido.push([nome, { inicio: de, fim: ate }]), { itens: [] }),
    });
    await new DesperdicioController(servico('desperdicio')).findAll(user(manaus), manaus, undefined, undefined, '7');
    await new RecebimentoController(servico('recebimento')).findAll(user(manaus), manaus, undefined, undefined, '7');
    await new ComprasController(servico('compras')).listListas(user(manaus), manaus, undefined, undefined, '7');
    await new OrdemProducaoController(servico('ordens')).relatorio(user(manaus), undefined, undefined, '7');
    await new OrdemProducaoController(servico('ordens-sp')).relatorio(user(sp), undefined, undefined, '7');
    // sem `dias`, o relatório de Ordens segue com as datas como vieram
    await new OrdemProducaoController(servico('ordens-datas')).relatorio(user(manaus), '2026-12-01', '2026-12-10');
    const manaus7 = { inicio: '2026-12-25', fim: '2026-12-31' };
    expect(pedido).toEqual([
      ['desperdicio', manaus7],
      ['recebimento', manaus7],
      ['compras', manaus7],
      ['ordens', manaus7],
      ['ordens-sp', { inicio: '2026-12-26', fim: '2027-01-01' }],
      ['ordens-datas', { inicio: '2026-12-01', fim: '2026-12-10' }],
    ]);
    await expect(new OrdemProducaoController(servico('x')).relatorio(user(manaus), '2026-12-01', undefined, '7')).rejects.toBeInstanceOf(BadRequestException);
  });
});
