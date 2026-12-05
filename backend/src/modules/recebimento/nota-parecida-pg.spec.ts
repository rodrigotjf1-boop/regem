import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { RecebimentoService } from './recebimento.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O AVISO DE NOTA REPETIDA (EST-R1-42, auditoria do Estoque, prompt único) — contra Postgres (TEST_PG_URL).
// O cenário do auditor: a nota 000702 do fornecedor A conferida em 30/11 e o rascunho 702 de A em 01/12; com o filtro de dezembro o
// aviso sumia (a tela procurava só na lista do período); com fornecedores DIFERENTES de mesmo nome e a nota 101, o aviso aparecia à
// toa (a tela comparava pelo nome). Agora a lista traz, na nota que falta conferir, a `parecida` que o SERVIDOR achou: em qualquer
// data, pelo ID do fornecedor e pelo número normalizado. É aviso, não trava: a confirmação continua.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('nota-parecida-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const DEZEMBRO = { inicio: '2026-12-01', fim: '2026-12-31' };

descrever('o aviso de nota repetida não depende do período nem do nome do fornecedor (EST-R1-42)', () => {
  let pool: Pool;
  let db: any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const auditoria = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  let rec: RecebimentoService;
  let loja: string;
  let outraLoja: string;
  let item: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema }) as any;
    rec = new RecebimentoService(db, auditoria, eventos);
    await q(`insert into empresa (id, nome) values ($1, 'teste nota parecida')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [T]);
    [{ id: outraLoja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [T]);
    [{ id: item }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Arroz de teste', 'kg') returning id`, [T]);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['titulo_financeiro', 'movimento_lote', 'lote', 'recebimento_item', 'recebimento', 'movimento_estoque', 'item_estoque_unidade', 'item_estoque', 'fornecedor', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  const fornecedor = async (nome: string) => (await q(`insert into fornecedor (tenant_id, nome) values ($1, $2) returning id`, [T, nome]))[0].id as string;
  async function nota(fornecedorId: string, notaRef: string, data: string, conferir: boolean, unidade = loja): Promise<string> {
    const r: any = await rec.create(T, { fornecedorId, notaRef, data, itens: [{ itemId: item, qtdRecebida: 1, custoUnitario: 2 }] } as any, unidade);
    if (conferir) await rec.confirmar(T, null as any, 'gerente', r.id, unidade);
    return r.id;
  }
  const linha = (lista: any[], id: string) => lista.find((x) => x.id === id);

  it('a nota 000702 de A conferida em 30/11 aparece no rascunho 702 de A de 01/12 — com o filtro de dezembro e sem filtro', async () => {
    const a = await fornecedor('Fornecedor A');
    const novembro = await nota(a, '000702', '2026-11-30', true);
    const rascunho = await nota(a, '702', '2026-12-01', false);

    const dezembro = await rec.findAll(T, loja, DEZEMBRO);
    // A nota de novembro, já conferida, está FORA da lista de dezembro (é o período) — e mesmo assim o rascunho a aponta.
    expect(linha(dezembro, novembro)).toBeUndefined();
    expect(linha(dezembro, rascunho)?.parecida).toEqual({ id: novembro, notaRef: '000702', data: '2026-11-30', status: 'conferido' });
    expect(linha(dezembro, rascunho)?.fornecedorId).toBe(a);

    const tudo = await rec.findAll(T, loja);
    expect(linha(tudo, rascunho)?.parecida?.id).toBe(novembro);
    // A nota já conferida não tem "Confirmar": não leva aviso.
    expect(linha(tudo, novembro)?.parecida).toBeNull();
    // "NF 702" também é a mesma nota; a confirmação segue (aviso, não trava).
    const comTexto = await nota(a, 'NF 702', '2026-12-02', false);
    expect(linha(await rec.findAll(T, loja, DEZEMBRO), comTexto)?.parecida?.id).toBe(novembro);
    await expect(rec.confirmar(T, null as any, 'gerente', rascunho, loja)).resolves.toMatchObject({ ok: true, entradas: 1 });
  });

  it('fornecedores DIFERENTES de mesmo nome com a nota 101: nenhum aviso; outro número ou sem número: nenhum aviso', async () => {
    const igual1 = await fornecedor('Distribuidora Igual');
    const igual2 = await fornecedor('Distribuidora Igual');
    const primeira = await nota(igual1, '101', '2026-12-01', false);
    const segunda = await nota(igual2, '101', '2026-12-02', false);
    const outroNumero = await nota(igual1, '1010', '2026-12-03', false);
    const semNumero = await nota(igual1, '', '2026-12-03', false);
    const semNumero2 = await nota(igual1, '  ', '2026-12-04', false);
    const lista = await rec.findAll(T, loja, DEZEMBRO);
    for (const id of [primeira, segunda, outroNumero, semNumero, semNumero2]) expect(linha(lista, id)?.parecida).toBeNull();
    // O mesmo fornecedor com a mesma 101: aí sim.
    const repetida = await nota(igual2, '0101', '2026-12-05', false);
    expect(linha(await rec.findAll(T, loja, DEZEMBRO), repetida)?.parecida?.id).toBe(segunda);
  });

  it('a nota de OUTRA loja não aparece para quem está numa loja (a régua da lista); a rede vê todas', async () => {
    const b = await fornecedor('Fornecedor B');
    const naOutra = await nota(b, '555', '2026-11-20', true, outraLoja);
    const aqui = await nota(b, '555', '2026-12-01', false);
    expect(linha(await rec.findAll(T, loja, DEZEMBRO), aqui)?.parecida).toBeNull();
    expect(linha(await rec.findAll(T, null, DEZEMBRO), aqui)?.parecida?.id).toBe(naOutra);
  });
});
