import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria do KDS, rodada 2 (29/11/2026), KDS-R1-04 e KDS-R1-21 — a migration 524: o cartão da cozinha de um pedido que
// já saiu da loja fecha em qualquer ordem (o cartão que nasce depois, o pedido que chega já concluído, o pedido ligado à
// venda depois de sair), e o totem com o canal 'gogem' fica de fora como o 'totem' (a senha segue em "pronto").
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-cartao-pedido-saiu-524-pg.spec: sem TEST_PG_URL — PULADO');

const ARQUIVO = join(__dirname, '..', '..', '..', '..', 'database', 'migrations', '524_kds_cartao_de_pedido_que_ja_saiu.sql');

describe('migration 524 (arquivo)', () => {
  const texto = readFileSync(ARQUIVO, 'utf8');
  it('vale nos dois lados, sem drop (V9/LIC-171), e o totem pelos dois nomes', () => {
    expect(texto).not.toMatch(/^\s*--\s*@cloud-only\b/im);
    expect(texto).not.toMatch(/\bdrop\b|\btruncate\b|^\s*delete\b/im);
    expect(texto).toMatch(/create or replace trigger trg_producao_nasce_fechado/);
    expect(texto).toMatch(/create or replace trigger trg_pedido_externo_fecha_producao_ao_inserir/);
    expect((texto.match(/is distinct from 'gogem'/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
});

descrever('migration 524 — o cartão de pedido que já saiu (Postgres)', () => {
  jest.setTimeout(60_000);
  let pool: Pool;
  const T = randomUUID();
  const U = randomUUID();
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const comanda = async () =>
    (await q(`insert into comanda (tenant_id, unidade_id, status, total, fechada_em, senha_prefixo) values ($1,$2,'fechada',20, now(),'D') returning id`, [T, U]))[0]
      .id as string;
  const cartao = async (cmd: string, status = 'recebido') =>
    (await q(
      `insert into producao_pedido (tenant_id, unidade_id, comanda_id, destino_tipo, origem, status) values ($1,$2,$3,'kds','delivery',$4) returning id`,
      [T, U, cmd, status],
    ))[0].id as string;
  const pedido = async (cmd: string | null, status: string, canal = 'anotaai') =>
    (await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, display_id, cliente_nome, tipo, status, itens, total, comanda_id)
       values ($1,$2,$3,$4,'1','Cliente de teste','entrega',$5,'[]'::jsonb,20,$6) returning id`,
      [T, U, canal, randomUUID(), status, cmd],
    ))[0].id as string;
  const situacao = async (id: string) => (await q(`select status, entregue_em is not null as com_entrega from producao_pedido where id = $1`, [id]))[0];

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    await q(`insert into empresa (id, nome) values ($1,'teste migration 524')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja')`, [U, T]);
  });

  afterAll(async () => {
    for (const t of ['producao_pedido', 'pedido_externo', 'comanda', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('o cartão que nasce DEPOIS do despacho nasce entregue (o despacho repetido não muda mais nada)', async () => {
    const cmd = await comanda();
    const pe = await pedido(cmd, 'despachado');
    await q(`update pedido_externo set status = 'despachado' where id = $1`, [pe]); // o despacho repetido
    const id = await cartao(cmd);
    expect(await situacao(id)).toEqual({ status: 'entregue', com_entrega: true });
  });

  it('o pedido que CHEGA já concluído fecha o cartão em preparo', async () => {
    const cmd = await comanda();
    const id = await cartao(cmd, 'preparo');
    await pedido(cmd, 'concluido');
    expect(await situacao(id)).toEqual({ status: 'entregue', com_entrega: true });
  });

  it('o pedido que já saiu e é ligado à venda depois fecha o cartão', async () => {
    const cmd = await comanda();
    const id = await cartao(cmd);
    const pe = await pedido(null, 'entregue');
    await q(`update pedido_externo set comanda_id = $2 where id = $1`, [pe, cmd]);
    expect((await situacao(id)).status).toBe('entregue');
  });

  it("o totem pelos dois nomes ('totem' e 'gogem') fica de fora: a senha segue em pronto", async () => {
    for (const canal of ['totem', 'gogem']) {
      const cmd = await comanda();
      const id = await cartao(cmd, 'pronto');
      const pe = await pedido(cmd, 'pronto', canal);
      await q(`update pedido_externo set status = 'concluido' where id = $1`, [pe]);
      expect({ canal, ...(await situacao(id)) }).toEqual({ canal, status: 'pronto', com_entrega: false });
    }
  });

  it('o pedido ainda na cozinha não fecha nada', async () => {
    const cmd = await comanda();
    await pedido(cmd, 'confirmado');
    const id = await cartao(cmd);
    expect((await situacao(id)).status).toBe('recebido');
  });
});
