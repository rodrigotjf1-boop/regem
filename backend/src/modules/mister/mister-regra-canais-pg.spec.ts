import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import {
  LOJA_ABERTA_DE_NOVO_NA_99,
  PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD,
  PAUSA_COM_A_LOJA_FECHADA_NA_99,
  PAUSA_SAIU_DA_99,
  PAUSA_SAIU_DO_IFOOD,
} from '../../common/pausa-do-canal';
import { MisterRegrasService } from './mister-regras.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ERR-1939 — contra Postgres (TEST_PG_URL): a fonte "canais pausados" das regras de cada pessoa ("me avisa se um canal ficar
// pausado mais de 30 minutos"). A pausa que a equipe desfez no Gestor de Pedidos do iFood, ou abrindo a loja no app da 99, continua
// com o `ate` na linha (o Regem não pausa de novo nem apaga o que foi feito), mas o canal não está mais pausado: a regra não avisa
// por ela. A que só não pegou lá continua sendo pausa da loja.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-regra-canais-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

descrever('as regras do Mister: os canais pausados (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const regras = new MisterRegrasService(drizzle(pool, { schema }) as any, {} as any);
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const lojas: string[] = [];

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste regra dos canais')`, [T]);
    for (const nome of ['Loja 1', 'Loja 2', 'Loja 3', 'Loja 4']) lojas.push((await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [T, nome]))[0].id);
  });
  afterAll(async () => {
    for (const t of ['pausa_canal', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => {});
    await q(`delete from empresa where id = $1`, [T]).catch(() => {});
    await pool.end();
  });

  const pausar = (loja: string, canal: string, situacao: string | null, erro: string | null, minutos = 30) =>
    q(
      `insert into pausa_canal (id, tenant_id, unidade_id, canal, ate, motivo, pausado_em, externo_situacao, externo_erro)
       values (gen_random_uuid(), $1, $2, $3, now() + ($4 || ' minutes')::interval, 'pedidos', now() - interval '40 minutes', $5, $6)`,
      [T, loja, canal, String(minutos), situacao, erro],
    );

  it('a loja que reabriu no iFood ou na 99 não é canal pausado; a que não pegou lá, a que ainda vai, a já fechada no app e a do cardápio são', async () => {
    await pausar(lojas[0], 'cardapio', null, null);
    await pausar(lojas[0], 'ifood', 'aplicada', null);
    await pausar(lojas[0], 'food99', null, null);
    await pausar(lojas[1], 'ifood', 'aplicada', PAUSA_COM_A_LOJA_ABERTA_NO_IFOOD);
    await pausar(lojas[2], 'ifood', 'aplicada', PAUSA_SAIU_DO_IFOOD);
    await pausar(lojas[2], 'food99', 'aplicada', null, -1); // já acabou
    await pausar(lojas[1], 'food99', 'aplicada', PAUSA_SAIU_DA_99);
    await pausar(lojas[3], 'food99', 'erro', LOJA_ABERTA_DE_NOVO_NA_99);
    await pausar(lojas[3], 'ifood', 'erro', PAUSA_COM_A_LOJA_FECHADA_NA_99); // o texto não importa: não é o da loja reaberta

    const lidas: any[] = await (regras as any).leitura('canais')([T], new Date());
    const achadas = lidas.map((l) => `${lojas.indexOf(l.unidadeId) + 1}:${l.campos.canal}`).sort();
    expect(achadas).toEqual(['1:99', '1:cardapio', '1:ifood', '2:ifood', '4:ifood']);
    expect(lidas[0].campos.pausado_ha_min).toBe(40);
  });
});
