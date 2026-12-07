import { randomUUID } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { hojeISO, somarDias } from '../../common/data';
import { CreateDesperdicioDto } from './dto/create-desperdicio.dto';
import { DesperdicioService } from './desperdicio.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PERDA DE UM LOTE SAI DESSE LOTE (EST-R1-03 da auditoria do Estoque, 28/11/2026) — contra Postgres (TEST_PG_URL). A aba
// Validades abre "Registrar perda" na linha de um lote, mas a tela não mandava o lote: o servidor tirava do que vence primeiro
// (FEFO) — 3 kg perdidos do lote B saíam do A, e o B seguia na lista com 3 kg. A tela agora manda `loteId`; aqui o corpo passa
// pelo MESMO pipe da API (V100: campo sem decorador seria descartado calado) e a baixa sai do B. Sem lote, segue o FEFO.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('perda-do-lote-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('a perda aberta na linha do lote sai do lote (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const perdas = new DesperdicioService(db);
  const pipe = new ValidationPipe({ whitelist: true, transform: true });
  const pelaApi = (corpo: any) => pipe.transform(corpo, { type: 'body', metatype: CreateDesperdicioDto, data: '' }) as Promise<CreateDesperdicioDto>;
  let loja: string;

  const novoLote = async (item: string, qtd: number, diasParaVencer: number) =>
    (
      await q(`insert into lote (tenant_id, item_id, unidade_id, validade, quantidade, entrada) values ($1, $2, $3, $4, $5, $6) returning id`, [
        T, item, loja, somarDias(hojeISO(), diasParaVencer), qtd, hojeISO(),
      ])
    )[0].id as string;
  const saldoDoLote = async (lote: string) =>
    Number(
      (
        await q(
          `select l.quantidade - coalesce((select sum(ml.quantidade) from movimento_lote ml where ml.lote_id = l.id), 0) as s from lote l where l.id = $1`,
          [lote],
        )
      )[0].s,
    );
  async function bananaComDoisLotes() {
    const [{ id: item }] = await q(`insert into item_estoque (tenant_id, unidade_id, nome, unidade_medida) values ($1, $2, $3, 'kg') returning id`, [
      T, loja, `Banana ${randomUUID().slice(0, 6)}`,
    ]);
    await q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data) values ($1, $2, $3, 'entrada', 8, 'teste', $4)`, [
      T, loja, item, hojeISO(),
    ]);
    const a = await novoLote(item, 5, -3); // venceu primeiro
    const b = await novoLote(item, 3, -1);
    return { item, a, b };
  }

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste perda do lote')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [T]);
  });
  afterAll(async () => {
    for (const t of ['movimento_lote', 'lote', 'desperdicio', 'movimento_estoque', 'item_estoque', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('o corpo da tela com o lote B: 3 kg saem do B (A = 5, B = 0)', async () => {
    const { item, a, b } = await bananaComDoisLotes();
    const dto = await pelaApi({ descricao: 'Banana vencida', itemId: item, quantidade: 3, motivo: 'Validade', loteId: b });
    expect(dto.loteId).toBe(b); // o pipe da API não descarta o lote
    await perdas.create(T, dto, loja);
    expect([await saldoDoLote(a), await saldoDoLote(b)]).toEqual([5, 0]);
  });

  it('sem lote (a perda lançada pela aba Desperdício): segue o vencimento, A primeiro (A = 2, B = 3)', async () => {
    const { item, a, b } = await bananaComDoisLotes();
    await perdas.create(T, await pelaApi({ descricao: 'Banana vencida', itemId: item, quantidade: 3, motivo: 'Validade' }), loja);
    expect([await saldoDoLote(a), await saldoDoLote(b)]).toEqual([2, 3]);
  });

  // EST-R2-10 (auditoria do Estoque, rodada 2, 29/11/2026): a perda do lote B confirmada no servidor, a resposta se perde e a
  // gaveta manda o MESMO corpo de novo. Antes: dois registros, 6 kg de saída e o A baixado (A = 2, B = 0). Agora a chave da
  // intenção é o id do registro: o reenvio devolve a primeira perda e nada sai de novo.
  it('a mesma perda reenviada (mesma chave) baixa uma vez só: A = 5, B = 0, um registro', async () => {
    const { item, a, b } = await bananaComDoisLotes();
    const chave = randomUUID();
    const corpo = { chave, descricao: 'Banana vencida', itemId: item, quantidade: 3, motivo: 'Validade', loteId: b };
    const primeira = await perdas.create(T, await pelaApi(corpo), loja);
    const segunda = await perdas.create(T, await pelaApi(corpo), loja);
    expect(segunda.id).toBe(primeira.id);
    expect([await saldoDoLote(a), await saldoDoLote(b)]).toEqual([5, 0]);
    const [{ n }] = await q(`select count(*)::int as n from desperdicio where tenant_id = $1 and item_id = $2`, [T, item]);
    const [{ saidas }] = await q(
      `select coalesce(sum(quantidade), 0)::float as saidas from movimento_estoque where tenant_id = $1 and item_id = $2 and tipo = 'saida'`,
      [T, item],
    );
    expect([n, saidas]).toEqual([1, 3]);
  });

  // DP-10 da conferência da R2 (30/11/2026): a chave é da gaveta, não do conteúdo — a pessoa corrige a quantidade (3 → 2) depois
  // de a resposta se perder e manda de novo; o servidor devolvia a perda de 3 e a tela dizia que deu certo.
  it('a MESMA chave com outra quantidade é recusada (409) e nada sai de novo', async () => {
    const { item, a, b } = await bananaComDoisLotes();
    const chave = randomUUID();
    await perdas.create(T, await pelaApi({ chave, descricao: 'Banana vencida', itemId: item, quantidade: 3, motivo: 'Validade', loteId: b }), loja);
    await expect(
      perdas.create(T, await pelaApi({ chave, descricao: 'Banana vencida', itemId: item, quantidade: 2, motivo: 'Validade', loteId: b }), loja),
    ).rejects.toMatchObject({ status: 409 });
    expect([await saldoDoLote(a), await saldoDoLote(b)]).toEqual([5, 0]);
    // A mesma de novo (sem mudar nada) continua devolvendo a primeira.
    const igual = await perdas.create(T, await pelaApi({ chave, descricao: 'Banana vencida', itemId: item, quantidade: 3, motivo: 'Validade', loteId: b }), loja);
    expect(Number(igual.quantidade)).toBe(3);
  });

  // EST-R2-10 (reteste da rodada 4): a mesma chave com SÓ a descrição e o motivo trocados ("Validade" → "Quebra") recebia sucesso
  // com o motivo ANTIGO e sem 2ª baixa — a tela dizia que gravou o que a pessoa corrigiu. Agora os campos que a gaveta edita
  // (descrição, motivo, foto e a data escolhida) também são da intenção: divergiu, 409 com o que já foi salvo.
  it('a MESMA chave com outra descrição e outro motivo é recusada (409, dizendo o que foi salvo) e nada sai de novo', async () => {
    const { item, a, b } = await bananaComDoisLotes();
    const chave = randomUUID();
    const base = { chave, itemId: item, quantidade: 3, loteId: b };
    const primeira = await perdas.create(T, await pelaApi({ ...base, descricao: 'Banana vencida', motivo: 'Validade' }), loja);
    await expect(
      perdas.create(T, await pelaApi({ ...base, descricao: 'Banana amassada', motivo: 'Quebra' }), loja),
    ).rejects.toMatchObject({ status: 409, message: expect.stringContaining('"Validade"') });
    await expect(perdas.create(T, await pelaApi({ ...base, descricao: 'Banana vencida', motivo: 'Quebra' }), loja)).rejects.toMatchObject({ status: 409 });
    await expect(perdas.create(T, await pelaApi({ ...base, descricao: 'Banana amassada', motivo: 'Validade' }), loja)).rejects.toMatchObject({ status: 409 });
    expect([await saldoDoLote(a), await saldoDoLote(b)]).toEqual([5, 0]);
    const [gravada] = await q(`select descricao, motivo from desperdicio where id = $1`, [primeira.id]);
    expect(gravada).toEqual({ descricao: 'Banana vencida', motivo: 'Validade' });
    // O MESMO motivo escrito de outro jeito ("vencido" é "Validade" na lista) e espaços a mais: a mesma perda.
    const igual = await perdas.create(T, await pelaApi({ ...base, descricao: ' Banana vencida ', motivo: 'vencido' }), loja);
    expect(igual.id).toBe(primeira.id);
  });

  it('a MESMA chave com outra DATA escolhida é recusada; sem a data (o servidor decide o dia), é a mesma perda', async () => {
    const { item, b } = await bananaComDoisLotes();
    const chave = randomUUID();
    const base = { chave, descricao: 'Banana vencida', itemId: item, quantidade: 1, motivo: 'Validade', loteId: b };
    const ontem = somarDias(hojeISO(), -1);
    const primeira = await perdas.create(T, await pelaApi({ ...base, data: ontem }), loja);
    expect(String(primeira.data).slice(0, 10)).toBe(ontem);
    await expect(perdas.create(T, await pelaApi({ ...base, data: hojeISO() }), loja)).rejects.toMatchObject({ status: 409 });
    expect((await perdas.create(T, await pelaApi({ ...base, data: ontem }), loja)).id).toBe(primeira.id);
    expect((await perdas.create(T, await pelaApi(base), loja)).id).toBe(primeira.id);
  });

  // EST-R1-95 (auditoria do Estoque, rodada 1 de 06/12/2026): com 1 kg no lote B e 9 kg no A, a perda de 3 kg escolhendo o B baixa
  // B = 1 e A = 2 (o PVPS completa). A conferência da repetição procurava o lote pedido entre os BAIXADOS: o reenvio escolhendo o A
  // achava o A e respondia "sucesso" com a perda antiga, embora a escolha nova tirasse os 3 kg do A. Agora vale o lote ESCOLHIDO.
  it('EST-R1-95: a mesma chave com o lote trocado (B → A) é recusada (409), mesmo com o A entre os que o PVPS baixou; igual (B), a mesma perda', async () => {
    const [{ id: item }] = await q(`insert into item_estoque (tenant_id, unidade_id, nome, unidade_medida) values ($1, $2, $3, 'kg') returning id`, [
      T, loja, `Tomate ${randomUUID().slice(0, 6)}`,
    ]);
    await q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data) values ($1, $2, $3, 'entrada', 10, 'teste', $4)`, [
      T, loja, item, hojeISO(),
    ]);
    const a = await novoLote(item, 9, 2); // 9 kg no A
    const b = await novoLote(item, 1, 5); // 1 kg no B
    const chave = randomUUID();
    const base = { chave, descricao: 'Tomate passado', itemId: item, quantidade: 3, motivo: 'Validade' };
    const primeira = await perdas.create(T, await pelaApi({ ...base, loteId: b }), loja);
    expect([await saldoDoLote(b), await saldoDoLote(a)]).toEqual([0, 7]); // B = 1 e A = 2 baixados
    // O reenvio da MESMA gaveta, agora escolhendo o A: outra intenção (a nova tiraria os 3 kg do A) → 409, nada sai de novo.
    await expect(perdas.create(T, await pelaApi({ ...base, loteId: a }), loja)).rejects.toMatchObject({ status: 409 });
    // Sem lote escolhido (o FEFO decide) também é outra intenção.
    await expect(perdas.create(T, await pelaApi(base), loja)).rejects.toMatchObject({ status: 409 });
    // A repetição idêntica (B) devolve a primeira — uma perda só, 3 kg de saída.
    expect((await perdas.create(T, await pelaApi({ ...base, loteId: b }), loja)).id).toBe(primeira.id);
    expect([await saldoDoLote(b), await saldoDoLote(a)]).toEqual([0, 7]);
    const [{ n, saidas }] = await q(
      `select (select count(*)::int from desperdicio where tenant_id = $1 and item_id = $2) as n,
              (select coalesce(sum(quantidade), 0)::float from movimento_estoque where tenant_id = $1 and item_id = $2 and tipo = 'saida') as saidas`,
      [T, item],
    );
    expect([n, saidas]).toEqual([1, 3]);
    const [gravada] = await q(`select lote_id from desperdicio where id = $1`, [primeira.id]);
    expect(gravada.lote_id).toBe(b);
  });

  it('duas perdas de verdade e iguais (chaves diferentes) baixam as duas', async () => {
    const { item, a, b } = await bananaComDoisLotes();
    const corpo = { descricao: 'Banana vencida', itemId: item, quantidade: 3, motivo: 'Validade', loteId: b };
    await perdas.create(T, await pelaApi({ ...corpo, chave: randomUUID() }), loja);
    await perdas.create(T, await pelaApi({ ...corpo, chave: randomUUID() }), loja);
    expect([await saldoDoLote(a), await saldoDoLote(b)]).toEqual([2, 0]);
  });

  it('a chave passa pelo pipe da API (V100) e a perda sem item também não se repete', async () => {
    const chave = randomUUID();
    const dto = await pelaApi({ chave, descricao: 'Pão do dia caiu no chão' });
    expect((dto as any).chave).toBe(chave);
    const um = await perdas.create(T, dto, loja);
    const dois = await perdas.create(T, dto, loja);
    expect(dois.id).toBe(um.id);
  });
});
