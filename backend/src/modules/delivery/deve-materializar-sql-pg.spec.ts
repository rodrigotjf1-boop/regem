import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { and, eq, inArray, sql } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { deveMaterializar, sqlEsperaOPagamentoOnline, sqlForaOTotemAPagar } from './deve-materializar';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A REGRA DO TOTEM é uma só nos dois lados (V74; INT-R1-09): o que a leitura dos processadores tira (`sqlForaOTotemAPagar`) é
// exatamente o que `deveMaterializar` recusa — para cada canal, pago, forma e configuração da empresa. Postgres (TEST_PG_URL).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('deve-materializar-sql-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('a regra do totem na leitura é a mesma do deveMaterializar', () => {
  let pool: Pool;
  const q = (s: string, p: any[] = []) => pool.query(s, p);
  const criadas: string[] = [];

  beforeAll(() => {
    pool = new Pool({ connectionString: URL_PG });
  });
  afterAll(async () => {
    for (const t of criadas) {
      await q('delete from pedido_externo where tenant_id = $1', [t]).catch(() => {});
      await q('delete from delivery_config where tenant_id = $1', [t]).catch(() => {});
    }
    await pool.end();
  });

  // undefined = a empresa sem linha de configuração (vale "produz só depois de pagar").
  it.each([[true], [false], [undefined]])('configuração da empresa: produz só depois de pagar = %s', async (apos) => {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1,'teste regra do totem')`, [t]);
    criadas.push(t);
    if (apos !== undefined)
      await q(`insert into delivery_config (tenant_id, unidade_id, totem_producao_apos_pagamento) values ($1, null, $2)`, [t, apos]);
    const casos: { canal: string; pago: boolean | null; forma: string | null }[] = [];
    for (const canal of ['totem', 'TOTEM', 'ifood'])
      for (const pago of [true, false, null])
        for (const forma of ['dinheiro', ' Dinheiro ', 'credito', 'pix', '', null]) casos.push({ canal, pago, forma });
    const ids: string[] = [];
    for (const c of casos)
      ids.push((await q(`insert into pedido_externo (tenant_id, canal, external_id, status, pago, forma_pagamento, itens, total)
                         values ($1,$2,$3,'novo',$4,$5,'[]'::jsonb,10) returning id`, [t, c.canal, randomUUID(), c.pago ?? false, c.forma])).rows[0].id);
    // `pago` é not null no banco: o caso null vira false nos dois lados.
    const db = drizzle(pool, { schema }) as any;
    const passam = new Set(
      (await db.select({ id: schema.pedidoExterno.id }).from(schema.pedidoExterno)
        .where(and(eq(schema.pedidoExterno.tenantId, t), inArray(schema.pedidoExterno.id, ids), sqlForaOTotemAPagar())))
        .map((r: any) => String(r.id)),
    );
    const divergentes = casos
      .map((c, i) => ({ ...c, sql: passam.has(ids[i]), ts: deveMaterializar({ canal: c.canal, pago: c.pago ?? false, formaPagamento: c.forma }, apos ?? true) }))
      .filter((c) => c.sql !== c.ts);
    expect(divergentes).toEqual([]);
  });
});

// O PEDIDO QUE AINDA ESPERA O PAGAMENTO ONLINE não está na loja (pedido do dono, 07/12/2026 — o pedido nº 22 apareceu "Em
// análise" no painel antes de o Pix cair, e o vencido sem pagar entrava nos "Cancelados"): `sqlEsperaOPagamentoOnline` marca o que
// nunca foi aceito e ainda espera o Pix ou o sinal; o que já chegou à loja (aceito, pago, na entrega) nunca entra.
descrever('o pedido que espera o pagamento online fica fora do quadro da loja (Postgres)', () => {
  let pool: Pool;
  const q = (s: string, p: any[] = []) => pool.query(s, p);
  const t = randomUUID();

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    await q(`insert into empresa (id, nome) values ($1,'teste espera o pagamento')`, [t]);
  });
  afterAll(async () => {
    await q('delete from pedido_externo where tenant_id = $1', [t]).catch(() => {});
    await q('delete from empresa where id = $1', [t]).catch(() => {});
    await pool.end();
  });

  // `espera` = fica FORA do quadro da loja. `pagamento` = `status_pagamento` (não aceita nulo; o padrão do banco, `na_entrega`, é
  // o do iFood e da 99).
  const casos: { nome: string; status: string; aceito: boolean; pago: boolean; pagamento: string; sinal: string | null; espera: boolean }[] = [
    { nome: 'Pix gerado e ainda não pago (o nº 22 antes do Pix)', status: 'novo', aceito: false, pago: false, pagamento: 'aguardando', sinal: null, espera: true },
    { nome: 'Pix vencido: cancelado sozinho sem pagar', status: 'cancelado', aceito: false, pago: false, pagamento: 'aguardando', sinal: null, espera: true },
    { nome: 'encomenda com o sinal ainda não pago', status: 'novo', aceito: false, pago: false, pagamento: 'na_entrega', sinal: 'pendente', espera: true },
    { nome: 'Pix pago, esperando o aceite', status: 'novo', aceito: false, pago: true, pagamento: 'aprovado', sinal: null, espera: false },
    { nome: 'aceito e esperando um Pix NOVO (pedido alterado)', status: 'confirmado', aceito: true, pago: false, pagamento: 'aguardando', sinal: null, espera: false },
    { nome: 'aceito por caminho sem a hora do aceite', status: 'confirmado', aceito: false, pago: false, pagamento: 'aguardando', sinal: null, espera: false },
    { nome: 'cancelado depois de chegar à loja', status: 'cancelado', aceito: true, pago: false, pagamento: 'aguardando', sinal: null, espera: false },
    { nome: 'pagamento na entrega', status: 'novo', aceito: false, pago: false, pagamento: 'na_entrega', sinal: null, espera: false },
    { nome: 'iFood ou 99 pago no app (a situação padrão do banco)', status: 'novo', aceito: false, pago: true, pagamento: 'na_entrega', sinal: null, espera: false },
    { nome: 'sinal pago', status: 'novo', aceito: false, pago: false, pagamento: 'na_entrega', sinal: 'pago', espera: false },
    { nome: 'recusado pela loja, na entrega', status: 'cancelado', aceito: false, pago: false, pagamento: 'na_entrega', sinal: null, espera: false },
  ];

  it.each(['pedido_externo', 'pe'])('cada caso, pelo nome da tabela e por apelido (%s)', async (apelido) => {
    const ids: string[] = [];
    for (const c of casos)
      ids.push(
        (
          await q(
            `insert into pedido_externo (tenant_id, canal, external_id, tipo, status, pago, status_pagamento, sinal_status, confirmado_em, itens, total)
             values ($1,'cardapio',$2,'entrega',$3,$4,$5,$6,$7,'[]'::jsonb,30) returning id`,
            [t, randomUUID(), c.status, c.pago, c.pagamento, c.sinal, c.aceito ? new Date() : null],
          )
        ).rows[0].id,
      );
    const db = drizzle(pool, { schema }) as any;
    // A lista como literal de array do Postgres: um array JS no template do Drizzle vira `($1, $2, …)`, não `uuid[]`.
    const lista = `{${ids.join(',')}}`;
    const r: any = await db.execute(
      apelido === 'pe'
        ? sql`select pe.id::text as id, ${sqlEsperaOPagamentoOnline('pe')} as espera from pedido_externo pe where pe.id = any(${lista}::uuid[])`
        : sql`select id::text as id, ${sqlEsperaOPagamentoOnline()} as espera from pedido_externo where id = any(${lista}::uuid[])`,
    );
    const espera = new Map<string, boolean>((r.rows ?? r).map((l: any) => [String(l.id), l.espera === true]));
    expect(casos.map((c, i) => ({ caso: c.nome, espera: espera.get(ids[i]) }))).toEqual(casos.map((c) => ({ caso: c.nome, espera: c.espera })));
  });

  it('recusa o apelido que não é um nome simples (nada de texto cru no SQL)', () => {
    expect(() => sqlEsperaOPagamentoOnline('pe; drop table x')).toThrow(/apelido de tabela inválido/);
    expect(() => sqlEsperaOPagamentoOnline('Pe')).toThrow(/apelido de tabela inválido/);
  });
});
