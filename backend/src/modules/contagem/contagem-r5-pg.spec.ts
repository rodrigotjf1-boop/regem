import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ContagemService } from './contagem.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, RODADA 5 (01/12/2026) — a contagem, contra Postgres (TEST_PG_URL), com os números do auditor:
//  EST-R5-02: saldo 10, saída de 2, leitura de 10 SEM a hora (cliente antigo) com o ajuste ligado → a 1ª gravação manda recontar;
//             a resposta se perde e o reenvio da MESMA leitura dizia "salva e ajustada" com zero ajustes e sem o que recontar.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('contagem-r5-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(120_000);

const minutosAtras = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

descrever('contagem, rodada 5: o reenvio devolve o que recontar (Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const eventos = { emit: jest.fn() };
  const contagem = () => new (ContagemService as any)(db, eventos, auditoria) as ContagemService;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    for (const id of empresas) {
      for (const tabela of ['movimento_estoque', 'contagem_item', 'contagem_execucao', 'contagem_lista_item', 'contagem_lista', 'item_estoque', 'colaborador', 'unidade'])
        await q(`delete from ${tabela} where tenant_id = $1`, [id]).catch(() => {});
      await q(`delete from empresa where id = $1`, [id]).catch(() => {});
    }
    await pool.end();
  });

  async function empresa() {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `Contagem R5 teste ${t.slice(0, 6)}`]);
    empresas.push(t);
    const quem = (await q(`insert into colaborador (tenant_id, nome) values ($1, 'Bia de teste') returning id`, [t]))[0].id as string;
    return { t, quem, s: contagem() };
  }
  const produto = async (t: string, nome: string) =>
    (await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, $2, 'unidade') returning id`, [t, nome]))[0].id as string;
  const movimento = (t: string, itemId: string, tipo: string, qtd: number, quando: string) =>
    q(`insert into movimento_estoque (tenant_id, item_id, tipo, quantidade, motivo, created_at) values ($1, $2, $3, $4, 'teste', $5::timestamptz)`, [t, itemId, tipo, qtd, quando]);
  const saldo = async (itemId: string) =>
    Number((await q(`select coalesce(sum(case tipo when 'entrada' then quantidade when 'saida' then -quantidade else quantidade end), 0)::float8 as s from movimento_estoque where item_id = $1`, [itemId]))[0].s);
  async function abrir(s: ContagemService, t: string, listaId: string, quem: string, minutos = 60) {
    const exec: any = await s.iniciarExecucao(t, listaId, quem);
    await q(`update contagem_execucao set created_at = $2::timestamptz where id = $1`, [exec.id, minutosAtras(minutos)]);
    return exec.id as string;
  }

  it('EST-R5-02: saldo 10, saída de 2, leitura de 10 sem a hora → a 1ª manda recontar; o REENVIO devolve o mesmo produto e motivo; saldo 8', async () => {
    const { t, quem, s } = await empresa();
    const lata = await produto(t, 'Lata R5 reenvio');
    await movimento(t, lata, 'entrada', 10, minutosAtras(120));
    const l: any = await s.createLista(t, { nome: 'Avulsa R5-02', recorrencia: 'avulsa', itemIds: [lata] } as any);
    const e = await abrir(s, t, l.id, quem);
    await movimento(t, lata, 'saida', 2, minutosAtras(20));
    const corpo = { aplicarAjuste: true, itens: [{ itemId: lata, contado: 10 }] } as any;

    const r1: any = await s.salvarContagem(t, e, quem, corpo);
    expect(r1).toMatchObject({ ok: true, ajustados: 0, concluida: true, recontar: [{ itemId: lata, motivo: 'movimento_sem_hora' }] });
    // A resposta se perdeu: o mesmo envio de novo. Antes: `recontar: []` ("Contagem salva e estoque ajustado").
    const r2: any = await s.salvarContagem(t, e, quem, corpo);
    expect(r2).toMatchObject({ ok: true, repetida: true, ajustados: 0, recontar: [{ itemId: lata, motivo: 'movimento_sem_hora' }] });
    expect(await saldo(lata)).toBe(8);
    expect((await q(`select recontar_motivo from contagem_item where execucao_id = $1`, [e]))[0].recontar_motivo).toBe('movimento_sem_hora');
  });

  it('EST-R5-02: duas linhas com resultados diferentes — o reenvio devolve só a que pede recontagem, com o motivo dela (concluída e ainda aberta)', async () => {
    const { t, quem, s } = await empresa();
    const lata = await produto(t, 'Lata R5 duas linhas');
    const sal = await produto(t, 'Sal R5 duas linhas');
    for (const i of [lata, sal]) await movimento(t, i, 'entrada', 10, minutosAtras(120));
    // Concluída: a lata sem a hora (saída de 2 depois da abertura) pede recontagem; o sal, com a hora, ajusta 10 → 9.
    const l: any = await s.createLista(t, { nome: 'Avulsa R5-02 duas', recorrencia: 'avulsa', itemIds: [lata, sal] } as any);
    const e = await abrir(s, t, l.id, quem);
    await movimento(t, lata, 'saida', 2, minutosAtras(20));
    const corpo = { aplicarAjuste: true, itens: [{ itemId: lata, contado: 10 }, { itemId: sal, contado: 9, contadoEm: minutosAtras(5) }] } as any;
    const r1: any = await s.salvarContagem(t, e, quem, corpo);
    expect(r1).toMatchObject({ ajustados: 1, concluida: true, recontar: [{ itemId: lata, motivo: 'movimento_sem_hora' }] });
    const r2: any = await s.salvarContagem(t, e, quem, corpo);
    expect(r2).toMatchObject({ repetida: true, ajustados: 0, recontar: [{ itemId: lata, motivo: 'movimento_sem_hora' }] });
    expect([await saldo(lata), await saldo(sal)]).toEqual([8, 9]);

    // Ainda ABERTA (falta o arroz; outra empresa, sem a contagem acima): o reenvio passa pelo caminho da contagem em andamento.
    const b = await empresa();
    const lata2 = await produto(b.t, 'Lata R5 aberta');
    const sal2 = await produto(b.t, 'Sal R5 aberta');
    const arroz2 = await produto(b.t, 'Arroz R5 aberta');
    for (const i of [lata2, sal2, arroz2]) await movimento(b.t, i, 'entrada', 10, minutosAtras(120));
    const l2: any = await b.s.createLista(b.t, { nome: 'Avulsa R5-02 aberta', recorrencia: 'avulsa', itemIds: [lata2, sal2, arroz2] } as any);
    const e2 = await abrir(b.s, b.t, l2.id, b.quem);
    await movimento(b.t, lata2, 'saida', 2, minutosAtras(20));
    const corpo2 = { aplicarAjuste: true, itens: [{ itemId: lata2, contado: 10 }, { itemId: sal2, contado: 9, contadoEm: minutosAtras(5) }] } as any;
    const a1: any = await b.s.salvarContagem(b.t, e2, b.quem, corpo2);
    expect(a1).toMatchObject({ contados: 2, ajustados: 1, concluida: false, faltam: 1, recontar: [{ itemId: lata2, motivo: 'movimento_sem_hora' }] });
    const a2: any = await b.s.salvarContagem(b.t, e2, b.quem, corpo2);
    expect(a2).toMatchObject({ contados: 0, ajustados: 0, concluida: false, faltam: 1, recontar: [{ itemId: lata2, motivo: 'movimento_sem_hora' }] });
    expect([await saldo(lata2), await saldo(sal2)]).toEqual([8, 9]);
  });
});
