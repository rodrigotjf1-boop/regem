import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Migration 548 — o nome das promoções da 99 nos pedidos já gravados (ERR-1233): o `promo_type` 3 passa de "Frete grátis por
// valor" (tirado da descrição da doc) a "Campanha de entrega grátis" (o nome da doc, "Free Delivery Event"), e o 1000, que a doc
// não lista, de "promo_type 1000" a "Promoção não listada pela 99 (tipo 1000)". Só o texto: o valor e quem paga não mudam.
// Contra o Postgres real (V6). Como a spec da 545: os números aprovados são trocados pelos do cenário, e a migration roda numa
// transação DESFEITA no fim.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('migracao-548-nome-das-promocoes-pg.spec: sem TEST_PG_URL — PULADO');

const TEXTO = readFileSync(join(__dirname, '..', '..', '..', '..', 'database', 'migrations', '548_99_nome_das_promocoes.sql'), 'utf8');
const trocar = (s: string, pares: [string, string][]) => pares.reduce((acc, [de, para]) => acc.split(de).join(para), s);
const TRAVA_ENTREGA = 'c_entrega constant integer := 642;';
const TRAVA_1000 = 'c_nao_listada constant integer := 7;';

describe('migration 548 (arquivo)', () => {
  it('é só da nuvem, não leva id nem apaga nada, e a trava é a aprovada', () => {
    expect(TEXTO.split('\n')[0].trim()).toBe('-- @cloud-only');
    expect(TEXTO).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    expect(TEXTO).not.toMatch(/\bdrop\b|\btruncate\b|\bdelete\b/i);
    expect(TEXTO).toContain(TRAVA_ENTREGA);
    expect(TEXTO).toContain(TRAVA_1000);
    // O nome novo é o mesmo que o adaptador grava hoje.
    const adaptador = readFileSync(join(__dirname, 'adapters.ts'), 'utf8');
    expect(adaptador).toContain("3: { nome: 'Campanha de entrega grátis', origem: 'frete' }");
    expect(adaptador).toContain('`Promoção não listada pela 99 (tipo ${pr.promo_type})`');
    expect(TEXTO).toContain("c_para_entrega constant text := 'Campanha de entrega grátis';");
    expect(TEXTO).toContain("c_para_1000 constant text := 'Promoção não listada pela 99 (tipo 1000)';");
  });
});

descrever('migration 548 — o nome das promoções da 99 (Postgres)', () => {
  jest.setTimeout(120_000);
  const pool = new Pool({ connectionString: URL_PG });
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  let t = '';
  const v: Record<string, string> = {};

  // Os descontos como o adaptador gravava antes (o rótulo "Loja · …" / "99food · …" e a campanha).
  const entregaDaLoja = { origem: 'frete', rotulo: 'Loja · Frete grátis por valor', valor: 7, alvo: 'DELIVERY_FEE', quemBanca: 'loja', campanha: 'Frete grátis por valor' };
  const entregaDa99 = { origem: 'frete', rotulo: '99food · Frete grátis por valor', valor: 5, alvo: 'DELIVERY_FEE', quemBanca: 'marketplace', campanha: 'Frete grátis por valor' };
  const tipo1000 = { origem: 'promocao', rotulo: '99food · promo_type 1000', valor: 3, quemBanca: 'marketplace', campanha: 'promo_type 1000' };
  const cupomItem = { origem: 'cupom', rotulo: '99food · Cupom em item', valor: 10, quemBanca: 'marketplace', campanha: 'Cupom em item' };

  async function pedido(canal: string, descontos: any[]) {
    return (
      await q(
        `insert into pedido_externo (tenant_id, canal, cliente_nome, tipo, itens, total, status, descontos, criado_em)
         values ($1,$2,'Cliente de teste','entrega','[]'::jsonb,30,'concluido',$3::jsonb,'2026-03-05 20:00:00-03') returning id`,
        [t, canal, JSON.stringify(descontos)],
      )
    )[0].id as string;
  }

  beforeAll(async () => {
    // A 548 só roda "como nuvem" (com `edge_status`); o banco do CI é o de uma loja.
    await pool
      .query(`create table if not exists edge_status (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
      .catch((e: any) => {
        if (!['23505', '42P07'].includes(e?.code)) throw e;
      });
    t = (await q(`insert into empresa (nome) values ('teste migration 548') returning id`))[0].id;
    // O cenário: 3 pedidos com a entrega grátis (um com o 1000 junto) e 2 com o 1000; os que não mudam.
    v.a = await pedido('99food', [cupomItem, entregaDaLoja]);
    v.b = await pedido('99food', [entregaDa99]);
    v.c = await pedido('99food', [entregaDaLoja, tipo1000]);
    v.d = await pedido('99food', [tipo1000]);
    v.e = await pedido('99food', [cupomItem]);
    // Outro canal com o mesmo texto: a 548 é só da 99.
    v.f = await pedido('ifood', [{ origem: 'frete', rotulo: 'Frete grátis por valor', valor: 4, quemBanca: 'loja' }]);
  });
  afterAll(async () => {
    if (t) await pool.query(`delete from pedido_externo where tenant_id = $1`, [t]).catch(() => {});
    await pool.end();
  }, 120_000);

  async function naTransacao(fn: (c: any) => Promise<void>) {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await fn(c);
    } finally {
      await c.query('rollback').catch(() => {});
      c.release();
    }
  }
  const ultimo = (r: any) => (Array.isArray(r) ? r[r.length - 1] : r).rows[0];
  const CENARIO = trocar(TEXTO, [
    [TRAVA_ENTREGA, 'c_entrega constant integer := 3;'],
    [TRAVA_1000, 'c_nao_listada constant integer := 2;'],
  ]);
  const descontosDe = async (c: any, id: string) => (await c.query('select descontos from pedido_externo where id = $1', [id])).rows[0].descontos;

  it('a trava: com os números aprovados (não os do cenário), nada é gravado', async () => {
    await naTransacao(async (c) => {
      await expect(c.query(TEXTO)).rejects.toThrow('diferente do aprovado; nada foi gravado');
    });
    expect((await q('select descontos from pedido_externo where id = $1', [v.b]))[0].descontos).toEqual([entregaDa99]);
  });

  it('o nome antigo fora do rótulo e da campanha: nada é gravado', async () => {
    await naTransacao(async (c) => {
      await c.query(`insert into pedido_externo (tenant_id, canal, cliente_nome, tipo, itens, total, status, descontos)
                     values ($1,'99food','Cliente de teste','entrega','[]'::jsonb,30,'concluido',$2::jsonb)`, [
        t,
        JSON.stringify([{ origem: 'frete', valor: 2, quemBanca: 'loja', observacao: 'Frete grátis por valor' }]),
      ]);
      await expect(c.query(trocar(CENARIO, [['c_entrega constant integer := 3;', 'c_entrega constant integer := 4;']]))).rejects.toThrow(
        'ainda com o nome antigo fora do rótulo e da campanha; nada foi gravado',
      );
    });
  });

  it('troca o rótulo e a campanha — o valor, quem paga, a origem e o alvo ficam; a 2ª vez não muda nada', async () => {
    await naTransacao(async (c) => {
      const conf = ultimo(await c.query(CENARIO));
      expect(conf).toMatchObject({ ok: true, nuvem: true });
      expect(Number(conf.nome_antigo_entrega)).toBe(0);
      expect(Number(conf.nome_antigo_1000)).toBe(0);

      const entregaNova = (d: any) => ({ ...d, rotulo: d.rotulo.replace('Frete grátis por valor', 'Campanha de entrega grátis'), campanha: 'Campanha de entrega grátis' });
      const novo1000 = { ...tipo1000, rotulo: '99food · Promoção não listada pela 99 (tipo 1000)', campanha: 'Promoção não listada pela 99 (tipo 1000)' };
      expect(await descontosDe(c, v.a)).toEqual([cupomItem, entregaNova(entregaDaLoja)]); // a ordem fica
      expect(await descontosDe(c, v.b)).toEqual([entregaNova(entregaDa99)]);
      expect(await descontosDe(c, v.c)).toEqual([entregaNova(entregaDaLoja), novo1000]);
      expect(await descontosDe(c, v.d)).toEqual([novo1000]);
      expect(await descontosDe(c, v.e)).toEqual([cupomItem]);
      expect((await descontosDe(c, v.f))[0].rotulo).toBe('Frete grátis por valor'); // outro canal

      // A auditoria: uma linha da empresa, com as contagens; a cadeia confere.
      const aud = (await c.query(`select acao, detalhe from audit_log where tenant_id = $1 order by seq`, [t])).rows;
      expect(aud).toHaveLength(1);
      expect(aud[0].acao).toBe('renomeou_promocao_da_99');
      expect(aud[0].detalhe).toMatchObject({
        migration: '548',
        pedidos: 4,
        trocas: [
          { de: 'Frete grátis por valor', para: 'Campanha de entrega grátis', pedidos: 3 },
          { de: 'promo_type 1000', para: 'Promoção não listada pela 99 (tipo 1000)', pedidos: 2 },
        ],
      });
      expect(await new AuditoriaService(drizzle(c, { schema }) as any).verificarCadeia(t)).toEqual({ ok: true, total: 1, quebras: [] });

      // A 2ª vez: nada a trocar, nenhuma auditoria nova.
      expect(ultimo(await c.query(CENARIO)).ok).toBe(true);
      expect((await c.query(`select count(*)::int as n from audit_log where tenant_id = $1`, [t])).rows[0].n).toBe(1);
      expect(await descontosDe(c, v.d)).toEqual([novo1000]);
    });
  });
});
