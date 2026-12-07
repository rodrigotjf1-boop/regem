import { randomUUID } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { CreateVistoriaDto } from './dto/create-vistoria.dto';
import { VistoriaService } from './vistoria.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A VISTORIA REENVIADA (EST-R1-57, auditoria do Estoque, 2º PDF da rodada 1 — V149) — contra Postgres (TEST_PG_URL). O auditor
// registrou uma vistoria, simulou a perda da resposta e repetiu a MESMA intenção (loja, data, responsável e observação iguais): o
// serviço devolveu dois ids e ficaram duas vistorias. Agora a gaveta manda a chave da intenção e a vistoria nasce com o id dela
// (`uuidDeChave`): o reenvio devolve a 1ª; a mesma chave com outro conteúdo → 409 com o gravado; duas vistorias de verdade e iguais
// (chaves diferentes) continuam possíveis. O corpo passa pelo MESMO `ValidationPipe` da API (V100: `whitelist` descarta o campo sem
// decorador — a chave sumiria calada).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('vistoria-intencao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const pipe = new ValidationPipe({ whitelist: true, transform: true });
const pelaApi = (corpo: unknown) => pipe.transform(corpo, { type: 'body', metatype: CreateVistoriaDto }) as Promise<CreateVistoriaDto>;

descrever('a vistoria reenviada com a mesma chave não grava outra (EST-R1-57)', () => {
  let pool: Pool;
  let vistorias: VistoriaService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  let loja: string;
  let outra: string;
  let ana: string;
  const contar = async () => Number((await q(`select count(*)::int n from vistoria where tenant_id = $1`, [T]))[0].n);

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, max: 4 });
    vistorias = new VistoriaService(drizzle(pool, { schema }) as any);
    await q(`insert into empresa (id, nome) values ($1, 'teste vistoria intencao')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja A', 'America/Sao_Paulo') returning id`, [T]);
    [{ id: outra }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja B', 'America/Sao_Paulo') returning id`, [T]);
    [{ id: ana }] = await q(`insert into colaborador (tenant_id, nome) values ($1, 'Ana de teste') returning id`, [T]);
  });
  afterEach(async () => {
    await q(`delete from vistoria where tenant_id = $1`, [T]).catch(() => undefined);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of ['vistoria', 'colaborador', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  const corpoDoAuditor = (chave: string) => ({ tipo: 'abertura', observacao: 'Câmara fria a 3 °C', data: '2026-12-04', chave });

  it('a resposta se perdeu e a MESMA intenção voltou: um id, uma vistoria (antes: dois ids, duas vistorias)', async () => {
    const chave = randomUUID();
    const a: any = await vistorias.create(T, await pelaApi(corpoDoAuditor(chave)), loja, ana);
    const b: any = await vistorias.create(T, await pelaApi(corpoDoAuditor(chave)), loja, ana);
    expect(b.id).toBe(a.id);
    expect(b.repetida).toBe(true);
    expect(await contar()).toBe(1);
  });

  it('as duas tentativas chegando juntas (a 1ª ainda gravando): as duas recebem a mesma vistoria', async () => {
    const chave = randomUUID();
    const [a, b]: any[] = await Promise.all([
      vistorias.create(T, await pelaApi(corpoDoAuditor(chave)), loja, ana),
      vistorias.create(T, await pelaApi(corpoDoAuditor(chave)), loja, ana),
    ]);
    expect(b.id).toBe(a.id);
    expect(await contar()).toBe(1);
  });

  it('a mesma chave com outra observação, outro tipo ou outra loja → 409 com o gravado, nada novo', async () => {
    const chave = randomUUID();
    const a: any = await vistorias.create(T, await pelaApi(corpoDoAuditor(chave)), loja, ana);
    let erro: any = null;
    await vistorias.create(T, await pelaApi({ ...corpoDoAuditor(chave), observacao: 'Porta da câmara com defeito' }), loja, ana).catch((e) => (erro = e));
    expect(erro?.status).toBe(409);
    expect(erro.getResponse()).toMatchObject({
      code: 'VISTORIA_JA_REGISTRADA',
      details: { vistoria: { id: a.id, tipo: 'abertura', data: '2026-12-04', observacao: 'Câmara fria a 3 °C' } },
    });
    await expect(vistorias.create(T, await pelaApi({ ...corpoDoAuditor(chave), tipo: 'fechamento' }), loja, ana)).rejects.toMatchObject({ status: 409 });
    await expect(vistorias.create(T, await pelaApi(corpoDoAuditor(chave)), outra, ana)).rejects.toMatchObject({ status: 409 });
    await expect(vistorias.create(T, await pelaApi({ ...corpoDoAuditor(chave), data: '2026-12-03' }), loja, ana)).rejects.toMatchObject({ status: 409 });
    expect(await contar()).toBe(1);
  });

  it('sem a data escolhida, o reenvio (mesmo depois da meia-noite) é a mesma vistoria; observação vazia = ausente', async () => {
    const chave = randomUUID();
    const a: any = await vistorias.create(T, await pelaApi({ tipo: 'fechamento', observacao: '', chave }), loja, ana);
    // O dia gravado pelo servidor fica de lado: a tela não escolheu data, então ela não é a intenção de ninguém.
    await q(`update vistoria set data = data - 1 where id = $1`, [a.id]);
    const b: any = await vistorias.create(T, await pelaApi({ tipo: 'fechamento', chave }), loja, ana);
    expect(b.id).toBe(a.id);
    expect(await contar()).toBe(1);
  });

  it('duas vistorias de verdade com os mesmos campos (chaves diferentes) — e sem chave, como antes — gravam as duas', async () => {
    const a: any = await vistorias.create(T, await pelaApi(corpoDoAuditor(randomUUID())), loja, ana);
    const b: any = await vistorias.create(T, await pelaApi(corpoDoAuditor(randomUUID())), loja, ana);
    expect(b.id).not.toBe(a.id);
    const semChave = { tipo: 'padrao', observacao: 'ok' };
    await vistorias.create(T, await pelaApi(semChave), loja, ana);
    await vistorias.create(T, await pelaApi(semChave), loja, ana);
    expect(await contar()).toBe(4);
  });

  it('a chave passa pelo ValidationPipe da API; fora do formato → 400 antes de gravar', async () => {
    expect((await pelaApi(corpoDoAuditor('gaveta-1234'))).chave).toBe('gaveta-1234');
    for (const chave of ['curta', 'tem espaço dentro', 'x'.repeat(101), 42])
      await expect(pelaApi({ tipo: 'abertura', chave })).rejects.toMatchObject({ status: 400 });
    expect(await contar()).toBe(0);
  });
});
