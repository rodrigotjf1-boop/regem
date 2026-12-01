import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { DesperdicioService } from '../desperdicio/desperdicio.service';
import { EtiquetaValidadeService } from './etiqueta-validade.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ETIQUETAS DE VALIDADE — auditoria do Estoque, RODADA 5 (01/12/2026), contra Postgres (TEST_PG_URL):
//  • EST-R5-04 — a leitura da via SUBSTITUÍDA (a validade encurtou ao abrir e saiu uma via nova) volta `acao: 'informativo'` e
//    não muda nada — e a tela dizia "Etiqueta baixada.". Aqui: o servidor diz qual é a via que vale (`substituta`), a baixa
//    confirmada só vem com `acao: 'baixado'` e o reenvio da abertura (mesma chave) devolve "aberto". A frase é do
//    `check:estoque-telas` (`avisoDaLeitura`).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('etiquetas-r5-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

descrever('etiquetas de validade, rodada 5: a leitura da via substituída (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 4 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const aud = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const etiquetas = new EtiquetaValidadeService(db, aud, eventos, new DesperdicioService(db)) as any;
  let loja: string;
  let ana: string;
  let bia: string;

  async function produtoDeDias(fechado: number, aberto: number | null = null) {
    const [{ id: cat }] = await q(`insert into categoria_produto (tenant_id, nome) values ($1, $2) returning id`, [T, `Preparos ${randomUUID().slice(0, 4)}`]);
    const [{ id }] = await q(
      `insert into produto (tenant_id, nome, categoria_id, preco_venda, controla_validade, validade_fechado_dias, validade_aberto_dias)
       values ($1, $2, $3, 10, true, $4, $5) returning id`,
      [T, `Molho ${randomUUID().slice(0, 6)}`, cat, fechado, aberto],
    );
    return id as string;
  }
  const situacao = async (codigo: string) => (await q(`select status from etiqueta_validade where codigo = $1 and tenant_id = $2`, [codigo, T]))[0].status;

  beforeAll(async () => {
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
    await q(`insert into empresa (id, nome) values ($1, 'teste etiquetas r5')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Rio') returning id`, [T]);
    [{ id: ana }] = await q(`insert into colaborador (tenant_id, nome) values ($1, 'Ana de teste') returning id`, [T]);
    [{ id: bia }] = await q(`insert into colaborador (tenant_id, nome) values ($1, 'Bia de teste') returning id`, [T]);
  });
  afterAll(async () => {
    for (const t of ['impressao_job', 'etiqueta_validade', 'produto', 'categoria_produto', 'colaborador', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('EST-R5-04: a via SUBSTITUÍDA lida de novo não baixa e diz qual via vale; a baixa só com `baixado`; o reenvio da abertura devolve "aberto"', async () => {
    const prod = await produtoDeDias(5, 1); // fechado 5 dias, aberto 1: abrir encurta a validade e troca a via
    const g: any = await etiquetas.criar(T, ana, { produtoId: prod, tipoUso: 'novo', quantidade: 1 }, loja);
    const velha = g.etiquetas[0].codigo as string;
    const chaveDaAbertura = randomUUID();
    const aberta: any = await etiquetas.lerCodigo(T, ana, velha, chaveDaAbertura);
    expect(aberta).toMatchObject({ acao: 'aberto', reimpresso: true });
    const nova = aberta.etiqueta.codigo as string;
    expect(nova).not.toBe(velha);
    expect([await situacao(velha), await situacao(nova)]).toEqual(['substituida', 'em_uso']);

    // O reenvio da abertura (a resposta se perdeu; a MESMA chave): devolve o "aberto" com a via nova, sem mudar nada.
    const reenvio: any = await etiquetas.lerCodigo(T, ana, velha, chaveDaAbertura);
    expect(reenvio).toMatchObject({ acao: 'aberto', reimpresso: true, repetida: true });
    expect(reenvio.etiqueta.codigo).toBe(nova);

    // A via VELHA lida de novo por outra pessoa (outra chave): nada muda e a resposta diz qual via vale.
    const deNovo: any = await etiquetas.lerCodigo(T, bia, velha, randomUUID());
    expect(deNovo).toMatchObject({ acao: 'informativo', status: 'substituida', substituta: { codigo: nova, status: 'em_uso' } });
    expect([await situacao(velha), await situacao(nova)]).toEqual(['substituida', 'em_uso']);

    // A baixa confirmada: a via nova lida por outra pessoa baixa (consumido) — só aqui a ação é `baixado`.
    const baixa: any = await etiquetas.lerCodigo(T, bia, nova, randomUUID());
    expect(baixa.acao).toBe('baixado');
    expect(await situacao(nova)).toBe('baixado');
    // A via velha depois da baixa da nova: continua informativa, apontando a via nova (já baixada).
    const depois: any = await etiquetas.lerCodigo(T, bia, velha, randomUUID());
    expect(depois).toMatchObject({ acao: 'informativo', status: 'substituida', substituta: { codigo: nova, status: 'baixado' } });
    // A já baixada lida de novo: informativa, sem `substituta`.
    const jaBaixada: any = await etiquetas.lerCodigo(T, bia, nova, randomUUID());
    expect(jaBaixada).toMatchObject({ acao: 'informativo', status: 'baixado' });
    expect(jaBaixada.substituta).toBeUndefined();
  });
});
