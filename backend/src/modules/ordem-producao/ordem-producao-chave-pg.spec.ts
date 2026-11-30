import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { OrdemProducaoService } from './ordem-producao.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ORDEM DE PRODUÇÃO REENVIADA (EST-R4-04 da auditoria do Estoque, rodada 4), contra o Postgres real (TEST_PG_URL): a resposta
// do "Criar ordem" se perdia, a pessoa tocava de novo e nasciam DUAS ordens (20 planejadas). Agora a gaveta manda a chave da
// intenção e o reenvio devolve a ordem já criada — sem despachar os canais de novo; com outro conteúdo, 409.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('ordem-producao-chave-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('ordem de produção: a mesma intenção reenviada não cria a segunda ordem', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);

  afterAll(async () => {
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  }, 120_000);

  async function cenario(nome: string) {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`teste ${nome}`]))[0].id as string;
    empresas.push(t);
    const ficha = (await q(`insert into ficha_tecnica (tenant_id, nome, rendimento) values ($1, 'Massa de pão', 1) returning id`, [t]))[0].id as string;
    const loja = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [t]))[0].id as string;
    const svc = new OrdemProducaoService(db, null as any, { registrar: async () => undefined } as any);
    let despachos = 0;
    const despachar = (svc as any).despacharCanais.bind(svc);
    (svc as any).despacharCanais = async (...a: any[]) => {
      despachos++;
      return despachar(...a);
    };
    const corpo = (extra: Record<string, unknown> = {}) => ({
      fichaId: ficha,
      quantidadePlanejada: 10,
      unidade: 'unidade',
      dataProducao: '2026-12-05',
      horaInicio: '08:00',
      canais: ['linha_tempo'],
      liberar: true,
      unidadeId: loja,
      ...extra,
    });
    const ordens = async () =>
      (await q(`select id::text as id, quantidade_planejada::float8 as q from ordem_producao where tenant_id = $1 order by created_at`, [t])) as {
        id: string;
        q: number;
      }[];
    const tarefas = async () => Number((await q(`select count(*)::int as n from tarefa_instancia where tenant_id = $1`, [t]))[0].n);
    return { t, svc, corpo, ordens, tarefas, despachos: () => despachos };
  }

  it('EST-R4-04: a resposta perdida e o "Criar ordem" de novo (mesma chave e conteúdo) devolvem a MESMA ordem — 10 planejadas, um despacho', async () => {
    const { t, svc, corpo, ordens, tarefas, despachos } = await cenario('ordem reenviada');
    const chave = randomUUID();
    const a: any = await svc.criar(t, null as any, corpo({ chave }));
    const b: any = await svc.criar(t, null as any, corpo({ chave }));
    expect(b.id).toBe(a.id);
    expect(await ordens()).toEqual([{ id: a.id, q: 10 }]); // antes: duas ordens, 20 planejadas
    expect(despachos()).toBe(1); // a via e a tarefa não saem de novo
    expect(await tarefas()).toBe(1);
  });

  it('EST-R4-04: o reenvio com a mesma chave e OUTRO conteúdo é 409 com o que foi gravado — e não cria a segunda', async () => {
    const { t, svc, corpo, ordens } = await cenario('ordem reenviada diferente');
    const chave = randomUUID();
    await svc.criar(t, null as any, corpo({ chave }));
    const erro: any = await svc.criar(t, null as any, corpo({ chave, quantidadePlanejada: 12 })).catch((e) => e);
    expect(erro?.status).toBe(409);
    expect(erro?.response?.code).toBe('ORDEM_JA_CRIADA');
    expect(erro?.message).toMatch(/10 unidade de Massa de pão para 05\/12\/2026/);
    expect((await ordens()).map((o) => o.q)).toEqual([10]);
  });

  it('EST-R4-04: duas chamadas JUNTAS com a mesma chave criam uma ordem só', async () => {
    const { t, svc, corpo, ordens, despachos } = await cenario('ordem reenviada junta');
    const chave = randomUUID();
    const [a, b]: any[] = await Promise.all([svc.criar(t, null as any, corpo({ chave })), svc.criar(t, null as any, corpo({ chave }))]);
    expect(b.id).toBe(a.id);
    expect((await ordens()).length).toBe(1);
    expect(despachos()).toBe(1);
  });

  it('EST-R4-04: duas ordens IGUAIS de verdade (chaves diferentes, ou sem chave como a encomenda do atacado) continuam duas', async () => {
    const { t, svc, corpo, ordens } = await cenario('ordem igual de verdade');
    await svc.criar(t, null as any, corpo({ chave: randomUUID() }));
    await svc.criar(t, null as any, corpo({ chave: randomUUID() }));
    await svc.criar(t, null as any, corpo());
    await svc.criar(t, null as any, corpo());
    expect((await ordens()).map((o) => o.q)).toEqual([10, 10, 10, 10]);
  });
});
