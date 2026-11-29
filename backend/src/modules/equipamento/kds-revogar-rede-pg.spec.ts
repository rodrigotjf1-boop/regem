import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { EquipamentoService } from './equipamento.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria do KDS, rodada 2 (29/11/2026) — achado de passagem do KDS-B (ERR-810): revogar um KDS da REDE levava os
// cartões em andamento ao "vai para" GERAL do cadastro, e não ao destino de cada filial (`kds_cor_config.rota`, chave
// `vai:<loja>`, que o avanço no "Pronto" já usa). O cartão da filial B parava no KDS que só a filial A segue.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-revogar-rede-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

descrever('revogar o KDS da rede: cada filial segue o destino DELA (Postgres)', () => {
  let pool: Pool;
  let equip: EquipamentoService;
  const T = randomUUID();
  const [A, B] = [randomUUID(), randomUUID()];
  const [REDE, GERAL, DESP_B] = [randomUUID(), randomUUID(), randomUUID()];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    equip = new EquipamentoService(drizzle(pool) as any, { registrar: async () => undefined } as any);
    await q(`insert into empresa (id, nome) values ($1, 'kds revogar rede')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1, $3, 'Filial A'), ($2, $3, 'Filial B')`, [A, B, T]);
    const kds = (id: string, nome: string, unidade: string | null, proximo: string | null) =>
      q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, proximo_kds_id) values ($1,$2,$3,$4,$5,'kds',true,$6)`, [
        id, T, unidade, nome, 'tok-' + id, proximo,
      ]);
    await kds(GERAL, 'Montagem da rede', null, null);
    await kds(DESP_B, 'Despacho da filial B', B, null);
    await kds(REDE, 'Chapa da rede', null, GERAL); // o cadastro: a Chapa vai para a Montagem
    // A filial B manda a Chapa da rede para o despacho DELA (a rota da loja, linha da empresa).
    await q(`insert into kds_cor_config (tenant_id, unidade_id, rota) values ($1, null, $2::jsonb)`, [T, JSON.stringify({ [`vai:${B}`]: { [REDE]: DESP_B } })]);
  });

  afterAll(async () => {
    if (!pool) return;
    for (const t of ['producao_pedido', 'comanda', 'kds_cor_config', 'equipamento', 'unidade'])
      await pool.query(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await pool.query('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  const cartaoNaChapa = async (loja: string) => {
    const cmd = randomUUID();
    await q(`insert into comanda (id, tenant_id, unidade_id, status, total) values ($1, $2, $3, 'fechada', 10)`, [cmd, T, loja]);
    const [c] = await q(
      `insert into producao_pedido (tenant_id, unidade_id, comanda_id, destino_tipo, destino_equipamento_id, status, senha, senha_prefixo)
       values ($1, $2, $3, 'kds', $4, 'preparo', 7, 'B') returning id`,
      [T, loja, cmd, REDE],
    );
    return c.id as string;
  };
  const destino = async (id: string) => (await q(`select destino_equipamento_id as d, status from producao_pedido where id = $1`, [id]))[0];

  it('o cartão da filial A vai à Montagem (o cadastro); o da filial B, ao despacho DELA', async () => {
    const daA = await cartaoNaChapa(A);
    const daB = await cartaoNaChapa(B);
    await equip.revogar(T, REDE, null, 'presidente');
    expect(await destino(daA)).toEqual({ d: GERAL, status: 'preparo' });
    expect(await destino(daB)).toEqual({ d: DESP_B, status: 'preparo' });
  });
});
