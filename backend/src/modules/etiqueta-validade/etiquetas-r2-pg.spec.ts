import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { hojeISO, somarDias } from '../../common/data';
import { DesperdicioService } from '../desperdicio/desperdicio.service';
import { EtiquetaValidadeService } from './etiqueta-validade.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ETIQUETAS DE VALIDADE — auditoria do Estoque, rodada 2 (29/11/2026), contra Postgres (TEST_PG_URL):
//  • EST-R2-09 — "Gerar e imprimir" oferecia o lote já zerado (com a quantidade da ENTRADA) e aceitava uma etiqueta ligada a
//    ele. Agora a lista traz o saldo de agora e esconde o lote sem saldo; a geração relê o saldo e recusa.
//  • EST-R2-11 — falha no meio da geração deixava a 1ª etiqueta ativa, fora do resultado e da auditoria; o operador repetia
//    e ficavam 4 de 3. Agora o conjunto entra junto ou nada entra, e a mesma gaveta (chave) não gera de novo.
//  • EST-R2-18 — sem impressora a etiqueta nascia "impressa" e a tela dizia "enviada à impressão". Agora nasce sem
//    `impressa_em` e a resposta diz quantas vias entraram na fila.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('etiquetas-r2-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('etiquetas de validade: lote com saldo, conjunto inteiro e "impressa" só com a via na fila (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const auditados: any[] = [];
  const aud = { registrar: async (e: any) => { auditados.push(e); } } as any;
  const eventos = { emit: () => true } as any;
  const etiquetas = new EtiquetaValidadeService(db, aud, eventos, new DesperdicioService(db));
  const perdas = new DesperdicioService(db);
  let loja: string;
  const SEQ = `estc_falha_${T.replace(/-/g, '').slice(0, 12)}`;

  async function insumoComLote(qtd: number) {
    const [{ id: item }] = await q(`insert into item_estoque (tenant_id, unidade_id, nome, unidade_medida) values ($1, $2, $3, 'kg') returning id`, [
      T, loja, `Molho ${randomUUID().slice(0, 6)}`,
    ]);
    await q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data) values ($1, $2, $3, 'entrada', $4, 'teste', $5)`, [
      T, loja, item, qtd, hojeISO(),
    ]);
    const [{ id: lote }] = await q(
      `insert into lote (tenant_id, item_id, unidade_id, validade, quantidade, entrada) values ($1, $2, $3, $4, $5, $6) returning id`,
      [T, item, loja, somarDias(hojeISO(), 10), qtd, hojeISO()],
    );
    return { item, lote };
  }
  const contar = async (sqlTxt: string) => Number((await q(sqlTxt, [T]))[0].n);
  const jobs = () => contar(`select count(*)::int as n from impressao_job where tenant_id = $1 and via = 'etiqueta'`);
  const vivas = () => contar(`select count(*)::int as n from etiqueta_validade where tenant_id = $1`);

  beforeAll(async () => {
    // Como NUVEM (V44): a via da etiqueta pergunta se a loja tem servidor local (`edge_status`/`edge_heartbeat`, só da nuvem).
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
    await q(`insert into empresa (id, nome) values ($1, 'teste etiquetas r2')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [T]);
  });
  afterEach(async () => {
    await q(`drop trigger if exists trg_${SEQ} on etiqueta_validade`).catch(() => undefined);
    await q(`drop function if exists fn_${SEQ}()`).catch(() => undefined);
    await q(`drop sequence if exists ${SEQ}`).catch(() => undefined);
    for (const t of ['impressao_job', 'etiqueta_validade', 'equipamento'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    auditados.length = 0;
  });
  afterAll(async () => {
    for (const t of ['movimento_lote', 'desperdicio', 'lote', 'movimento_estoque', 'item_estoque', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });
  const comImpressora = () =>
    q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo, faz_etiqueta) values ($1, $2, 'impressora', 'Etiquetas', $3, true, true)`, [
      T, loja, randomUUID(),
    ]);

  it('EST-R2-09: o lote que a perda zerou some das fontes, e a geração recusa (o de saldo segue com o saldo, não a entrada)', async () => {
    const zerado = await insumoComLote(3);
    const comSaldo = await insumoComLote(5);
    await perdas.create(T, { descricao: 'Perdeu tudo', itemId: zerado.item, quantidade: 3, loteId: zerado.lote } as any, loja);
    await perdas.create(T, { descricao: 'Perdeu um pouco', itemId: comSaldo.item, quantidade: 2, loteId: comSaldo.lote } as any, loja);
    const f: any = await etiquetas.fontes(T, loja);
    const ids = f.lotes.map((l: any) => l.id);
    expect(ids).not.toContain(zerado.lote);
    expect(ids).toContain(comSaldo.lote);
    expect(Number(f.lotes.find((l: any) => l.id === comSaldo.lote).quantidade)).toBe(3);
    await expect(etiquetas.criar(T, null, { loteId: zerado.lote, tipoUso: 'novo' }, loja)).rejects.toThrow(/acabou/);
    expect(await vivas()).toBe(0);
  });

  it('EST-R2-11: a falha na 2ª etiqueta não deixa a 1ª gravada; a repetição gera as 3, e a mesma gaveta não gera de novo', async () => {
    const { lote } = await insumoComLote(6);
    await comImpressora();
    await q(`create sequence ${SEQ}`);
    await q(
      `create function fn_${SEQ}() returns trigger language plpgsql as $f$ begin
         if new.tenant_id = '${T}' and nextval('${SEQ}') = 2 then raise exception 'falha de teste na 2ª etiqueta'; end if;
         return new; end $f$`,
    );
    await q(`create trigger trg_${SEQ} before insert on etiqueta_validade for each row execute function fn_${SEQ}()`);
    const chave = randomUUID();
    await expect(etiquetas.criar(T, null, { loteId: lote, tipoUso: 'novo', quantidade: 3, chave } as any, loja)).rejects.toThrow(/falha de teste/);
    expect(await vivas()).toBe(0); // antes: 1 etiqueta ativa, fora do resultado e da auditoria
    expect(await jobs()).toBe(0);
    await q(`drop trigger trg_${SEQ} on etiqueta_validade`);
    const r: any = await etiquetas.criar(T, null, { loteId: lote, tipoUso: 'novo', quantidade: 3, chave } as any, loja);
    expect([r.criadas, r.vias, await vivas(), await jobs()]).toEqual([3, 3, 3, 3]);
    expect(auditados).toHaveLength(1);
    // A resposta se perdeu e a gaveta manda de novo: nada novo, nada impresso de novo.
    const de_novo: any = await etiquetas.criar(T, null, { loteId: lote, tipoUso: 'novo', quantidade: 3, chave } as any, loja);
    expect([de_novo.repetida, de_novo.criadas, de_novo.vias, await vivas(), await jobs()]).toEqual([true, 3, 0, 3, 3]);
    expect(de_novo.etiquetas.map((e: any) => e.id).sort()).toEqual(r.etiquetas.map((e: any) => e.id).sort());
  });

  // Conferência da R2 (30/11/2026): "preservar a reimpressão de etiquetas antigas" — a substituta do "abrir" não lê o saldo do
  // lote; se alguém puser a conferência de saldo num ponto comum, abrir o pote de um lote que acabou deixaria de reimprimir.
  async function etiquetaDeLoteZerado(impressora: boolean) {
    const { item, lote } = await insumoComLote(3);
    await q(`update item_estoque set validade_aberto_dias = 2 where id = $1`, [item]); // aberto vale 2 dias (o lote, 10)
    if (impressora) await comImpressora();
    const gerada: any = await etiquetas.criar(T, null, { loteId: lote, tipoUso: 'novo', quantidade: 1 }, loja);
    await perdas.create(T, { descricao: 'Perdeu o resto', itemId: item, quantidade: 3, loteId: lote } as any, loja); // o lote zera
    return { item, lote, etiqueta: gerada.etiquetas[0] };
  }

  it('EST-R2-09: abrir o pote de uma etiqueta antiga cujo lote ZEROU ainda reimprime — a substituta com o mesmo lote e uma via nova', async () => {
    const { lote, etiqueta } = await etiquetaDeLoteZerado(true);
    const antes = await jobs();
    const r: any = await etiquetas.abrir(T, null, etiqueta.id);
    expect(r).toMatchObject({ reimpresso: true, impressa: true, substituida: true });
    expect(await jobs()).toBe(antes + 1);
    expect(r.etiqueta.loteId).toBe(lote);
    expect(r.etiqueta.impressaEm).not.toBeNull();
    const f: any = await etiquetas.fontes(T, loja);
    expect(f.lotes.map((l: any) => l.id)).not.toContain(lote); // as fontes continuam sem o lote zerado
  });

  // DP-11: a substituta nascia "impressa" sem impressora (o EST-R2-18 no caminho vizinho).
  it('DP-11: sem impressora, a etiqueta substituta nasce SEM "impressa em" e a resposta diz que não imprimiu', async () => {
    const { etiqueta } = await etiquetaDeLoteZerado(false);
    const r: any = await etiquetas.abrir(T, null, etiqueta.id);
    expect(r).toMatchObject({ reimpresso: true, impressa: false });
    const [{ impressa_em }] = await q(`select impressa_em from etiqueta_validade where id = $1`, [r.etiqueta.id]);
    expect(impressa_em).toBeNull(); // antes: a hora de agora
    expect(r.etiqueta.impressaEm).toBeNull();
  });

  // DP-10: a chave é da gaveta — a repetição com OUTRO lote ou outra quantidade devolvia as etiquetas antigas (ou só as a mais).
  it('DP-10: a mesma chave com outro lote ou outra quantidade é recusada (409); igual, devolve o conjunto', async () => {
    const a = await insumoComLote(5);
    const b = await insumoComLote(5);
    const chave = randomUUID();
    const r: any = await etiquetas.criar(T, null, { loteId: a.lote, tipoUso: 'novo', quantidade: 2, chave } as any, loja);
    expect(r.criadas).toBe(2);
    await expect(etiquetas.criar(T, null, { loteId: b.lote, tipoUso: 'novo', quantidade: 2, chave } as any, loja)).rejects.toMatchObject({ status: 409 });
    await expect(etiquetas.criar(T, null, { loteId: a.lote, tipoUso: 'novo', quantidade: 3, chave } as any, loja)).rejects.toMatchObject({ status: 409 });
    expect(await vivas()).toBe(2); // antes: a 3ª posição nascia
    const igual: any = await etiquetas.criar(T, null, { loteId: a.lote, tipoUso: 'novo', quantidade: 2, chave } as any, loja);
    expect([igual.repetida, igual.criadas]).toEqual([true, 2]);
  });

  it('EST-R2-18: sem impressora a etiqueta nasce SEM "impressa em" e a resposta diz 0 vias; com impressora, uma via por etiqueta', async () => {
    const { lote } = await insumoComLote(4);
    const sem: any = await etiquetas.criar(T, null, { loteId: lote, tipoUso: 'novo', quantidade: 2 }, loja);
    expect([sem.criadas, sem.vias, sem.semImpressora, await jobs()]).toEqual([2, 0, true, 0]);
    expect(sem.etiquetas.every((e: any) => e.impressaEm === null)).toBe(true);
    await comImpressora();
    const com: any = await etiquetas.criar(T, null, { loteId: lote, tipoUso: 'novo', quantidade: 2 }, loja);
    expect([com.criadas, com.vias, com.semImpressora, await jobs()]).toEqual([2, 2, false, 2]);
    expect(com.etiquetas.every((e: any) => e.impressaEm !== null)).toBe(true);
  });
});
