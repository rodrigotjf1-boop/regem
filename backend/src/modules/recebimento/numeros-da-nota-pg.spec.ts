import { randomUUID } from 'node:crypto';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { RecebimentoService } from './recebimento.service';
import { ComprasService } from '../compras/compras.service';
import { CreateRecebimentoDto } from './dto/create-recebimento.dto';
import { CreateCompraListaDto } from '../compras/dto/create-compra-lista.dto';
import { custoMedioNaLoja } from '../../common/custo-loja';

/* eslint-disable @typescript-eslint/no-explicit-any */

// CUSTO E QUANTIDADE NEGATIVOS NA NOTA (EST-R1-41, auditoria do Estoque, prompt único) — contra Postgres (TEST_PG_URL).
// O cenário do auditor: saldo 10 a R$ 10; receber 10 com custo −R$ 30 → o custo médio ficava −R$ 10 (o certo: recusar); com
// R$ 30 → R$ 20; com a bonificação R$ 0 → R$ 5 (o zero continua valendo); a quantidade −10 passava e a nota fechava sem movimento.
// Agora: o DTO recusa pela API (V100, pelo mesmo ValidationPipe do main.ts), o serviço recusa na criação e, na CONFIRMAÇÃO, o
// rascunho já gravado com número negativo — nada entra no estoque. O pedido de compra (o custo do pedido vira o da linha quando a
// nota vem em branco) também.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('numeros-da-nota-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const pipe = new ValidationPipe({ whitelist: true, transform: true });
const pelaApi = (metatype: any, corpo: any) => pipe.transform(corpo, { type: 'body', metatype, data: '' });

descrever('custo e quantidade negativos na nota avulsa e no pedido (EST-R1-41)', () => {
  let pool: Pool;
  let db: any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  let rec: RecebimentoService;
  let compras: ComprasService;
  let loja: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema }) as any;
    rec = new RecebimentoService(db, auditoria, eventos);
    compras = new ComprasService(db, eventos, auditoria);
    await q(`insert into empresa (id, nome) values ($1, 'teste numeros da nota')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja única') returning id`, [T]);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['titulo_financeiro', 'movimento_lote', 'lote', 'recebimento_item', 'recebimento', 'compra_item', 'compra_lista', 'movimento_estoque', 'item_estoque_unidade', 'item_estoque', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  /** Um insumo com saldo 10 a R$ 10 (uma nota confirmada), como no cenário do auditor. */
  async function insumoCom10a10(nome: string): Promise<string> {
    const [{ id }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, $2, 'un') returning id`, [T, nome]);
    const r: any = await rec.create(T, { itens: [{ itemId: id, qtdRecebida: 10, custoUnitario: 10 }] } as any, loja);
    await rec.confirmar(T, null as any, 'gerente', r.id, loja);
    expect(Number(await custoMedioNaLoja(db, T, id, null))).toBeCloseTo(10, 6);
    return id;
  }
  const saldo = async (item: string) =>
    Number((await q(`select coalesce(sum(case tipo when 'saida' then -quantidade else quantidade end), 0) as s from movimento_estoque where tenant_id = $1 and item_id = $2`, [T, item]))[0].s);
  /** O rascunho gravado ANTES da regra (ou por outro caminho): direto no banco. */
  async function rascunhoGravado(item: string, qtd: string, custo: string | null): Promise<string> {
    const [{ id }] = await q(`insert into recebimento (tenant_id, unidade_id, data, status) values ($1, $2, '2026-12-01', 'aberto') returning id`, [T, loja]);
    await q(`insert into recebimento_item (tenant_id, recebimento_id, item_id, qtd_recebida, custo_unitario) values ($1, $2, $3, $4, $5)`, [T, id, item, qtd, custo]);
    return id;
  }
  const recusa = async (p: Promise<unknown>) => {
    const e: any = await p.then(() => null, (x) => x);
    expect(e).toBeInstanceOf(BadRequestException);
    return String(e?.message ?? '');
  };

  it('pela API (o DTO): custo −30 e quantidade −10 recusados; custo 0 (bonificação) e 30 passam', async () => {
    const item = randomUUID();
    await recusa(pelaApi(CreateRecebimentoDto, { itens: [{ itemId: item, qtdRecebida: 10, custoUnitario: -30 }] }));
    await recusa(pelaApi(CreateRecebimentoDto, { itens: [{ itemId: item, qtdRecebida: -10, custoUnitario: 10 }] }));
    await recusa(pelaApi(CreateRecebimentoDto, { itens: [{ itemId: item, qtdEsperada: -1, qtdRecebida: 1 }] }));
    await expect(pelaApi(CreateRecebimentoDto, { itens: [{ itemId: item, qtdRecebida: 10, custoUnitario: 0 }] })).resolves.toBeTruthy();
    await expect(pelaApi(CreateRecebimentoDto, { itens: [{ itemId: item, qtdRecebida: 10, custoUnitario: 30 }] })).resolves.toBeTruthy();
    // O pedido de compra: o mesmo mínimo.
    await recusa(pelaApi(CreateCompraListaDto, { nome: 'Pedido', itens: [{ itemId: item, quantidade: 10, custoUnitario: -30 }] }));
    await recusa(pelaApi(CreateCompraListaDto, { nome: 'Pedido', itens: [{ itemId: item, quantidade: -10 }] }));
    await expect(pelaApi(CreateCompraListaDto, { nome: 'Pedido', itens: [{ itemId: item, quantidade: 10, custoUnitario: 0 }] })).resolves.toBeTruthy();
  });

  it('o cenário do auditor: 10 a R$ 10 + 10 a −R$ 30 é recusado (nada grava); + R$ 30 → R$ 20; + R$ 0 → R$ 5', async () => {
    const negativo = await insumoCom10a10('Queijo negativo');
    const antes = Number((await q(`select count(*) as n from recebimento where tenant_id = $1`, [T]))[0].n);
    expect(await recusa(rec.create(T, { itens: [{ itemId: negativo, qtdRecebida: 10, custoUnitario: -30 }] } as any, loja))).toMatch(/custo unitário/);
    expect(await recusa(rec.create(T, { itens: [{ itemId: negativo, qtdRecebida: -10, custoUnitario: 10 }] } as any, loja))).toMatch(/quantidade recebida/);
    expect(Number((await q(`select count(*) as n from recebimento where tenant_id = $1`, [T]))[0].n)).toBe(antes);
    expect(Number(await custoMedioNaLoja(db, T, negativo, null))).toBeCloseTo(10, 6);
    expect(await saldo(negativo)).toBe(10);

    const positivo = await insumoCom10a10('Queijo positivo');
    const r30: any = await rec.create(T, { itens: [{ itemId: positivo, qtdRecebida: 10, custoUnitario: 30 }] } as any, loja);
    await rec.confirmar(T, null as any, 'gerente', r30.id, loja);
    expect(Number(await custoMedioNaLoja(db, T, positivo, null))).toBeCloseTo(20, 6);

    const bonificado = await insumoCom10a10('Queijo bonificado');
    const r0: any = await rec.create(T, { itens: [{ itemId: bonificado, qtdRecebida: 10, custoUnitario: 0 }] } as any, loja);
    await rec.confirmar(T, null as any, 'gerente', r0.id, loja);
    expect(Number(await custoMedioNaLoja(db, T, bonificado, null))).toBeCloseTo(5, 6);
    expect(await saldo(bonificado)).toBe(20);
  });

  it('o rascunho JÁ GRAVADO com custo −30 ou quantidade −10 não é confirmado: sem movimento, sem custo, segue a conferir', async () => {
    const item = await insumoCom10a10('Presunto do rascunho');
    const comCusto = await rascunhoGravado(item, '10', '-30');
    expect(await recusa(rec.confirmar(T, null as any, 'gerente', comCusto, loja))).toMatch(/rascunho/);
    const comQtd = await rascunhoGravado(item, '-10', '10');
    expect(await recusa(rec.confirmar(T, null as any, 'gerente', comQtd, loja))).toMatch(/quantidade recebida/);
    expect(Number(await custoMedioNaLoja(db, T, item, null))).toBeCloseTo(10, 6);
    expect(await saldo(item)).toBe(10);
    const situacao = await q(`select status from recebimento where id = any($1::uuid[]) order by status`, [[comCusto, comQtd]]);
    expect(situacao.map((x: any) => x.status)).toEqual(['aberto', 'aberto']);
    expect(Number((await q(`select count(*) as n from titulo_financeiro where tenant_id = $1 and origem_id = any($2::uuid[])`, [T, [comCusto, comQtd]]))[0].n)).toBe(0);
  });

  it('o pedido de compra: o serviço recusa o custo −30 e, no recebimento, o custo do pedido gravado negativo não entra no custo médio', async () => {
    const item = await insumoCom10a10('Mussarela do pedido');
    await recusa(compras.createLista(T, { nome: 'Pedido negativo', itens: [{ itemId: item, quantidade: 10, custoUnitario: -30 }] } as any, loja));
    // O pedido gravado antes da regra: a conferência com o valor da nota em branco usava o −30 do pedido.
    const [{ id: lista }] = await q(`insert into compra_lista (tenant_id, unidade_id, nome) values ($1, $2, 'Pedido antigo') returning id`, [T, loja]);
    const [{ id: linha }] = await q(`insert into compra_item (tenant_id, lista_id, item_id, quantidade, custo_unitario) values ($1, $2, $3, 10, -30) returning id`, [T, lista, item]);
    expect(await recusa(compras.receber(T, lista, null, { itens: [{ compraItemId: linha, qtdRecebida: 10 }] } as any, loja))).toMatch(/negativo/);
    expect(Number(await custoMedioNaLoja(db, T, item, null))).toBeCloseTo(10, 6);
    expect(await saldo(item)).toBe(10);
    // Com o valor da nota informado (R$ 30), entra pelo da nota: 10 a R$ 10 + 10 a R$ 30 = R$ 20.
    await compras.receber(T, lista, null, { itens: [{ compraItemId: linha, qtdRecebida: 10, custoUnitario: 30 }] } as any, loja, { semConta: true });
    expect(Number(await custoMedioNaLoja(db, T, item, null))).toBeCloseTo(20, 6);
  });
});
