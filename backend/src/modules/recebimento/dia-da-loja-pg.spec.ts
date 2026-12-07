import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { RecebimentoService } from './recebimento.service';
import { ComprasService } from '../compras/compras.service';
import { DesperdicioService } from '../desperdicio/desperdicio.service';
import { EstoqueService } from '../estoque/estoque.service';
import { ProdutosPlanilhaService } from '../estoque/produtos-planilha.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O DIA DA LOJA NAS ENTRADAS E NAS PERDAS (EST-R4-10, auditoria do Estoque, rodada 4) — contra Postgres (TEST_PG_URL).
// Manaus às 23h30 de 31/12 (o Rio já em 01/01): a nota avulsa e o recebimento do pedido gravavam a entrada em 01/01, o
// desperdício (a perda e a saída) em janeiro e a planilha (saldo inicial) em 01/01 — o `hojeISO()` é o dia de São Paulo. Agora,
// sem a data escolhida, vale o dia do fuso GRAVADO da loja (`unidade.timezone`, `dataDaLoja`); a data escolhida fica.
// Só o relógio (`Date`) é simulado: os temporizadores do pg seguem os de verdade.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('dia-da-loja-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const SO_O_RELOGIO: any[] = [
  'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
  'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
];
// Os três instantes: antes da meia-noite nas duas cidades, entre as duas meias-noites e depois das duas.
const ANTES = new Date('2027-01-01T02:30:00Z'); // Manaus 22h30 de 31/12 · Rio 23h30 de 31/12
const ENTRE = new Date('2027-01-01T03:30:00Z'); // Manaus 23h30 de 31/12 · Rio 00h30 de 01/01 (o caso do auditor)
const DEPOIS = new Date('2027-01-01T04:30:00Z'); // Manaus 00h30 de 01/01 · Rio 01h30 de 01/01

descrever('a data da entrada e da perda é a do dia da loja (EST-R4-10)', () => {
  let pool: Pool;
  let db: any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  let recebimentos: RecebimentoService;
  let compras: ComprasService;
  let perdas: DesperdicioService;
  let planilha: ProdutosPlanilhaService;
  let manaus: string;
  let rio: string;
  let farinha: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema }) as any;
    recebimentos = new RecebimentoService(db, auditoria, eventos);
    compras = new ComprasService(db, eventos, auditoria);
    perdas = new DesperdicioService(db, eventos);
    planilha = new (ProdutosPlanilhaService as any)(db, new (EstoqueService as any)(db, auditoria), auditoria);
    await q(`insert into empresa (id, nome) values ($1, 'teste dia da loja')`, [T]);
    [{ id: manaus }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja Manaus', 'America/Manaus') returning id`, [T]);
    [{ id: rio }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja Rio', 'America/Sao_Paulo') returning id`, [T]);
    [{ id: farinha }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Farinha de teste', 'kg') returning id`, [T]);
  });
  afterEach(() => jest.useRealTimers());
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['titulo_financeiro', 'movimento_lote', 'lote', 'desperdicio', 'recebimento_item', 'recebimento', 'compra_item', 'compra_lista', 'movimento_estoque', 'item_estoque_unidade', 'item_estoque', 'categoria_item', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  const as = (instante: Date) => jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: instante });
  const diaDoMovimento = async (refTipo: string, refId: string) =>
    (await q(`select data::text as d from movimento_estoque where tenant_id = $1 and ref_tipo = $2 and ref_id = $3`, [T, refTipo, refId]))[0]?.d;

  // A nota avulsa: rascunho + confirmação. Devolve o dia gravado na nota e no movimento.
  async function notaAvulsa(loja: string, data?: string) {
    const rec: any = await recebimentos.create(T, { data, itens: [{ itemId: farinha, qtdRecebida: 2, custoUnitario: 5 }] } as any, loja);
    await recebimentos.confirmar(T, null as any, 'gerente', rec.id, loja);
    const [{ id: linha }] = await q(`select id from recebimento_item where recebimento_id = $1`, [rec.id]);
    return { nota: String(rec.data).slice(0, 10), movimento: await diaDoMovimento('recebimento_item', linha) };
  }
  async function pedido(loja: string, dataRecebimento: string | null = null) {
    const [{ id: lista }] = await q(`insert into compra_lista (tenant_id, unidade_id, nome, data_recebimento) values ($1, $2, 'Pedido', $3) returning id`, [T, loja, dataRecebimento]);
    const [{ id: linha }] = await q(`insert into compra_item (tenant_id, lista_id, item_id, quantidade, custo_unitario) values ($1, $2, $3, 2, 5) returning id`, [T, lista, farinha]);
    await compras.receber(T, lista, null, { itens: [{ compraItemId: linha, qtdRecebida: 2 }] } as any, loja, { semConta: true });
    return diaDoMovimento('compra_item', linha);
  }
  async function perda(loja: string, data?: string) {
    const p: any = await perdas.create(T, { chave: randomUUID(), descricao: 'Farinha molhada', itemId: farinha, quantidade: 1, motivo: 'Outro', data } as any, loja);
    return { perda: String(p.data).slice(0, 10), saida: await diaDoMovimento('desperdicio', p.id) };
  }
  async function saldoInicial(loja: string) {
    const nome = `Cenoura ${randomUUID().slice(0, 8)}`;
    await planilha.importar(T, { itens: [{ nome, unidadeMedida: 'kg', quantidade: 10 }] }, loja, { categoria: 'gerente' });
    return (
      await q(
        `select m.data::text as d from movimento_estoque m join item_estoque i on i.id = m.item_id where m.tenant_id = $1 and i.nome = $2`,
        [T, nome],
      )
    )[0]?.d;
  }

  it('Manaus às 23h30 de 31/12 (Rio já em 01/01): nota, pedido, perda e planilha em 31/12 em Manaus e 01/01 no Rio', async () => {
    as(ENTRE);
    expect(await notaAvulsa(manaus)).toEqual({ nota: '2026-12-31', movimento: '2026-12-31' });
    expect(await pedido(manaus)).toBe('2026-12-31');
    expect(await perda(manaus)).toEqual({ perda: '2026-12-31', saida: '2026-12-31' });
    expect(await saldoInicial(manaus)).toBe('2026-12-31');

    expect(await notaAvulsa(rio)).toEqual({ nota: '2027-01-01', movimento: '2027-01-01' });
    expect(await pedido(rio)).toBe('2027-01-01');
    expect(await perda(rio)).toEqual({ perda: '2027-01-01', saida: '2027-01-01' });
    expect(await saldoInicial(rio)).toBe('2027-01-01');
  });

  it('antes da meia-noite nas duas cidades, 31/12; depois das duas, 01/01', async () => {
    as(ANTES);
    expect([await pedido(manaus), await pedido(rio)]).toEqual(['2026-12-31', '2026-12-31']);
    expect([(await perda(manaus)).saida, (await perda(rio)).saida]).toEqual(['2026-12-31', '2026-12-31']);
    jest.setSystemTime(DEPOIS);
    expect([await pedido(manaus), await pedido(rio)]).toEqual(['2027-01-01', '2027-01-01']);
    expect([(await notaAvulsa(manaus)).movimento, await saldoInicial(manaus)]).toEqual(['2027-01-01', '2027-01-01']);
  });

  it('a data padrão das gavetas (GET recebimentos/hoje e desperdicios/hoje) é o dia de cada loja', async () => {
    as(ENTRE);
    expect([await recebimentos.hoje(T, manaus), await recebimentos.hoje(T, rio)]).toEqual(['2026-12-31', '2027-01-01']);
    expect([await perdas.hoje(T, manaus), await perdas.hoje(T, rio)]).toEqual(['2026-12-31', '2027-01-01']);
    // Empresa de várias lojas sem a loja escolhida: a contingência do projeto (o dia de São Paulo).
    expect(await perdas.hoje(T, null)).toBe('2027-01-01');
  });

  it('empresa de UMA loja só em Manaus — a sessão chega sem loja (UnidadeUnicaInterceptor): o dia é o da única loja', async () => {
    const U = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'teste dia da loja única')`, [U]);
    try {
      await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja única Manaus', 'America/Manaus')`, [U]);
      const [{ id: arroz }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Arroz de teste', 'kg') returning id`, [U]);
      as(ENTRE);
      expect(await recebimentos.hoje(U, null)).toBe('2026-12-31');
      const p: any = await perdas.create(U, { descricao: 'Arroz molhado', itemId: arroz, quantidade: 1 } as any, null);
      expect(String(p.data).slice(0, 10)).toBe('2026-12-31');
      const nome = `Batata ${randomUUID().slice(0, 8)}`;
      await planilha.importar(U, { itens: [{ nome, unidadeMedida: 'kg', quantidade: 5 }] }, null, { categoria: 'gerente' });
      const [{ d }] = await q(`select m.data::text as d from movimento_estoque m join item_estoque i on i.id = m.item_id where m.tenant_id = $1 and i.nome = $2`, [U, nome]);
      expect(d).toBe('2026-12-31');
    } finally {
      for (const t of ['movimento_lote', 'lote', 'desperdicio', 'movimento_estoque', 'item_estoque_unidade', 'item_estoque', 'categoria_item', 'unidade'])
        await q(`delete from ${t} where tenant_id = $1`, [U]).catch(() => undefined);
      await q('delete from empresa where id = $1', [U]).catch(() => undefined);
    }
  });

  it('a data ESCOLHIDA na tela (nota, perda) fica como está; a PREVISÃO do pedido não é a data da entrada (EST-R1-83)', async () => {
    as(ENTRE);
    expect(await notaAvulsa(manaus, '2026-12-30')).toEqual({ nota: '2026-12-30', movimento: '2026-12-30' });
    expect(await perda(rio, '2026-12-30')).toEqual({ perda: '2026-12-30', saida: '2026-12-30' });
    // O pedido previsto para 29/12 e recebido às 23h30 de 31/12 em Manaus entra em 31/12, o dia em que chegou (antes: 29/12).
    expect(await pedido(manaus, '2026-12-29')).toBe('2026-12-31');
  });
});
