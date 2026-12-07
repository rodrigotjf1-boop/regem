import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FichasService } from '../fichas/fichas.service';
import { ProducaoService } from '../producao/producao.service';
import { OrdemProducaoService } from './ordem-producao.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE (PDF "Regem_Estoque_R1_c5dbae1", frente E — ordens de produção), contra o Postgres real (TEST_PG_URL), com os
// serviços de verdade (fichas, produção e ordem). Os números são os do auditor: a ficha da massa rende 1 kg, consome 1 kg de farinha
// e tem porção de 100 g; a ordem de 2 porções movimenta 0,2 kg. Cada teste cria a SUA empresa (o CI divide o banco entre as specs).
// Só o relógio (`Date`) é simulado: os temporizadores do pg seguem os de verdade.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('ordem-producao-r1e-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const SO_O_RELOGIO: any[] = [
  'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
  'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
];
/** 07/12/2026 03h30 UTC = 23h30 de 06/12 em Manaus e 00h30 de 07/12 em São Paulo — o instante do auditor. */
const NOITE_EM_MANAUS = new Date('2026-12-07T03:30:00Z');

descrever('ordens de produção — auditoria do Estoque R1, frente E (78, 82, 98, 99, 100, 101)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const registros: any[] = [];
  const auditoria = { registrar: async (r: any) => void registros.push(r) } as any;
  const fichas = new FichasService(db, auditoria);
  const producao = new ProducaoService(db, auditoria);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const PIN = '4321';

  afterEach(() => jest.useRealTimers());
  afterAll(async () => {
    jest.useRealTimers();
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  }, 120_000);

  const as = (instante: Date) => jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: instante });

  /** Uma empresa com uma loja no fuso `fuso`, a cozinheira com PIN, a farinha e a massa (kg). */
  async function empresa(nome: string, fuso = 'America/Sao_Paulo', opcoes: { massaObrigatoria?: boolean } = {}) {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`teste r1e ${nome}`]))[0].id as string;
    empresas.push(t);
    const loja = (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja', $2) returning id`, [t, fuso]))[0].id as string;
    await q(`insert into colaborador (tenant_id, nome, pin_hash) values ($1, 'Cozinheira', $2)`, [t, await bcrypt.hash(PIN, 4)]);
    const farinha = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Farinha', 'kg') returning id`, [t]))[0].id as string;
    const massa = (
      await q(`insert into item_estoque (tenant_id, nome, unidade_medida, validade_obrigatoria) values ($1, 'Massa', 'kg', $2) returning id`, [
        t,
        opcoes.massaObrigatoria === true,
      ])
    )[0].id as string;
    const eventos: any[] = [];
    const svc = new (OrdemProducaoService as any)(db, producao, auditoria, { emit: (nome: string, p: any) => eventos.push({ nome, ...p }) }) as OrdemProducaoService;
    const movimentos = async () =>
      (await q(
        `select i.nome, m.tipo, m.quantidade::float8 as q, m.data::text as data from movimento_estoque m join item_estoque i on i.id = m.item_id
          where m.tenant_id = $1 order by i.nome, m.tipo`,
        [t],
      )) as { nome: string; tipo: string; q: number; data: string }[];
    const lotes = async () =>
      (await q(
        `select i.nome, l.quantidade::float8 as q, l.validade::text as validade, l.validade_pendente as pendente, l.entrada::text as entrada,
                l.unidade_id as loja
           from lote l join item_estoque i on i.id = l.item_id where l.tenant_id = $1 order by i.nome`,
        [t],
      )) as any[];
    return { t, loja, farinha, massa, svc, movimentos, lotes, eventos };
  }

  /** A ficha do auditor, pelo serviço: rende 1 kg, consome 1 kg de farinha, porção de 100 g. */
  async function fichaDaMassa(e: Awaited<ReturnType<typeof empresa>>) {
    const f: any = await fichas.create(e.t, {
      nome: 'Massa de pão',
      rendimento: 1,
      rendimentoUnidade: 'kg',
      porcaoTamanho: 100,
      porcaoUnidade: 'g',
      ingredientes: [{ insumoNome: 'Farinha', itemId: e.farinha, quantidade: 1, unidade: 'kg', fatorCorrecao: 1, custoUnitario: 5 } as any],
    } as any);
    return f.id as string;
  }

  /** Cria a ordem do auditor (liberada, na loja, com a massa de saída) e devolve o id. */
  async function ordem(e: Awaited<ReturnType<typeof empresa>>, ficha: string, extra: Record<string, unknown> = {}) {
    const o: any = await e.svc.criar(e.t, null as any, {
      fichaId: ficha, itemSaidaId: e.massa, quantidadePlanejada: 2, unidade: 'porção', dataProducao: '2026-12-06', unidadeId: e.loja, liberar: true, ...extra,
    });
    return o.id as string;
  }

  describe('EST-R1-101 — a produção entra no razão no dia da LOJA', () => {
    it('concluída em Manaus às 23h30 de 06/12 (03h30 UTC de 07/12): as duas movimentações de 0,2 kg ficam em 06/12 (antes: 07/12)', async () => {
      const e = await empresa('dia manaus', 'America/Manaus');
      const ficha = await fichaDaMassa(e);
      const id = await ordem(e, ficha);
      as(NOITE_EM_MANAUS);
      await e.svc.concluir(e.t, id, { tipo: 'total', pin: PIN });
      expect(await e.movimentos()).toEqual([
        { nome: 'Farinha', tipo: 'saida', q: 0.2, data: '2026-12-06' },
        { nome: 'Massa', tipo: 'entrada', q: 0.2, data: '2026-12-06' },
      ]);
    });

    it('o controle: a mesma conclusão na loja de São Paulo (00h30 de 07/12) entra em 07/12', async () => {
      const e = await empresa('dia sao paulo', 'America/Sao_Paulo');
      const ficha = await fichaDaMassa(e);
      const id = await ordem(e, ficha);
      as(NOITE_EM_MANAUS);
      await e.svc.concluir(e.t, id, { tipo: 'total', pin: PIN });
      expect((await e.movimentos()).map((m) => m.data)).toEqual(['2026-12-07', '2026-12-07']);
    });
  });
});
