import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { CardapioService } from './cardapio.service';
import { EstoqueService } from '../estoque/estoque.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, RODADA 4 (30/11/2026) — a pausa por estoque no cardápio, contra o Postgres (TEST_PG_URL):
//  · EST-R3-03: o cardápio da REDE com uma loja de servidor ligado desistia da conta inteira e aceitava o produto que tinha
//    acabado de esgotar na outra loja (sem servidor) até o recálculo da pausa;
//  · EST-R4-05: religar a pausa automática deixava a pausa antiga gravada no produto reposto enquanto ela estava desligada.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cardapio-pausa-r4-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('cardápio, rodada 4: a pausa por estoque na rede e ao religar (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const empresas: string[] = [];
  const auditoria = { registrar: async () => undefined } as any;
  const flash = { flashProdutos: async () => undefined, flashPausas: async () => undefined, flashPedidos: () => undefined } as any;
  const ator = { colaboradorId: undefined, categoria: 'gerente' } as any;
  const log = { warn: () => undefined, log: () => undefined, error: () => undefined, debug: () => undefined };
  const u = undefined as any;
  const edgeAntes = process.env.EDGE_MODE;

  /** O batimento do servidor da loja agora: no banco de loja do CI a tabela é a da nuvem (com `equipamento_id`) ou a mínima. */
  let edgeTemEquipamento = false;
  const batida = (t: string, loja: string) =>
    edgeTemEquipamento
      ? q(`insert into edge_status (equipamento_id, tenant_id, unidade_id, recebido_em) values (gen_random_uuid(), $1, $2, now())`, [t, loja])
      : q(`insert into edge_status (tenant_id, unidade_id, recebido_em) values ($1, $2, now())`, [t, loja]);

  async function inserir(tabela: string, valores: Record<string, unknown>): Promise<string> {
    const ks = Object.keys(valores);
    const r = await q(`insert into ${tabela} (${ks.join(',')}) values (${ks.map((_, i) => `$${i + 1}`).join(',')}) returning id::text as id`, ks.map((k) => valores[k]));
    return r[0].id;
  }

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // a nuvem
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
    edgeTemEquipamento =
      (await q(`select 1 from information_schema.columns where table_schema = current_schema() and table_name = 'edge_status' and column_name = 'equipamento_id'`))
        .length > 0;
  });
  afterAll(async () => {
    if (edgeAntes !== undefined) process.env.EDGE_MODE = edgeAntes;
    if (empresas.length) {
      await pool.query('delete from edge_status where tenant_id = any($1::uuid[])', [empresas]).catch(() => undefined);
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    }
    await pool.end();
  }, 120_000);

  /** Empresa com as lojas A e B, a lata e o refri dela (controla o estoque). */
  async function rede(nome: string) {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, nome]);
    empresas.push(t);
    const a = await inserir('unidade', { tenant_id: t, nome: 'Loja A' });
    const b = await inserir('unidade', { tenant_id: t, nome: 'Loja B' });
    const eventos = new EventEmitter2(); // sem ouvinte: nenhum recálculo automático — o teste decide quando
    const estoque = new (EstoqueService as any)(db, auditoria, eventos) as EstoqueService;
    const lata = ((await estoque.createItem(t, { nome: `Lata ${nome}`, unidadeMedida: 'unidade' } as any, null, ator)) as any).id as string;
    const cat = await inserir('categoria_produto', { tenant_id: t, nome: 'Bebidas' });
    const prod = await inserir('produto', { tenant_id: t, nome: `Refri ${nome}`, categoria_id: cat, preco_venda: '6', item_id: lata, item_fator: '1', controla_estoque: true });
    const cardapio = new CardapioService(db, u, u, u, u, u, eventos, flash);
    (cardapio as any).logger = log;
    const mover = (loja: string, tipo: 'entrada' | 'saida', quantidade: number) =>
      estoque.createMovimento(t, { itemId: lata, tipo, quantidade } as any, loja, ator);
    const pausadoEm = async (loja: string) =>
      (await q(`select pausado from produto_pausa_estoque where produto_id = $1 and unidade_id = $2 and deleted_at is null`, [prod, loja]))[0]?.pausado === true;
    const fechar = (loja: string | null) => cardapio.conferirProdutosDoPedido({ tenantId: t, unidadeId: loja }, [{ produtoId: prod }]);
    return { t, a, b, lata, cat, prod, cardapio, mover, pausadoEm, fechar };
  }

  it('EST-R3-03: rede híbrida — A (servidor ligado) já pausada e B (sem servidor) acabou de vender as últimas 9: a REDE recusa antes do recálculo', async () => {
    const { t, a, b, prod, mover, fechar } = await rede('rede hibrida');
    // A: o servidor da loja está vivo e publicou a pausa; o ledger da NUVEM de A ainda tem 5 (atrasado) — quem vale é a pausa.
    await batida(t, a);
    await mover(a, 'entrada', 5);
    await q(
      `insert into produto_pausa_estoque (id, tenant_id, produto_id, unidade_id, pausado, motivo)
       values (md5($2::uuid::text || $3::uuid::text)::uuid, $1, $2::uuid, $3::uuid, true, 'Estoque do insumo esgotado')`,
      [t, prod, a],
    );
    // B: 9 latas, e a venda das 9 acabou de sair — a pausa de B ainda não foi gravada (o recálculo espera).
    await mover(b, 'entrada', 9);
    await expect(fechar(null)).resolves.toBeTruthy(); // B ainda tinha: a rede fecha
    await mover(b, 'saida', 9);
    await expect(fechar(null)).rejects.toThrow(/sem estoque/); // antes: aceitava até o recálculo da pausa de B
    await expect(fechar(b)).rejects.toThrow(/sem estoque/); // o checkout da própria B já recusava
    // A despausada pelo servidor dela: a rede volta a fechar (vai para A), mesmo com B em zero.
    await q(`update produto_pausa_estoque set pausado = false where produto_id = $1 and unidade_id = $2`, [prod, a]);
    await expect(fechar(null)).resolves.toBeTruthy();
  });

  it('EST-R3-03: rede híbrida — B reposta (1) e A pausada pelo servidor: a rede fecha (B tem)', async () => {
    const { t, a, b, prod, mover, fechar } = await rede('rede hibrida b tem');
    await batida(t, a);
    await q(
      `insert into produto_pausa_estoque (id, tenant_id, produto_id, unidade_id, pausado, motivo)
       values (md5($2::uuid::text || $3::uuid::text)::uuid, $1, $2::uuid, $3::uuid, true, 'Estoque do insumo esgotado')`,
      [t, prod, a],
    );
    await mover(b, 'entrada', 1);
    await expect(fechar(null)).resolves.toBeTruthy();
  });

  it('EST-R4-05: esgota em B, desliga a pausa automática, repõe 4, religa — B volta a vender (a pausa antiga sai)', async () => {
    const { t, b, prod, cardapio, mover, pausadoEm, fechar } = await rede('religar reposto');
    await mover(b, 'entrada', 1);
    await mover(b, 'saida', 1);
    await cardapio.sincronizarEsgotados(t);
    expect(await pausadoEm(b)).toBe(true);
    await cardapio.setAutoPausa(t, false);
    expect(await pausadoEm(b)).toBe(false); // V122: desligar desfaz a pausa automática na mesma gravação
    await mover(b, 'entrada', 4);
    await cardapio.setAutoPausa(t, true);
    expect(await pausadoEm(b)).toBe(false); // antes: seguia pausado (nenhum recálculo com a pausa desligada)
    await expect(fechar(b)).resolves.toBeTruthy(); // antes: "sem estoque"
    void prod;
  });

  it('EST-R4-05: religar SEM repor pausa de novo o que está em zero; a pausa MANUAL nunca é mexida', async () => {
    const { t, b, cat, cardapio, mover, pausadoEm } = await rede('religar sem repor');
    const manual = await inserir('produto', { tenant_id: t, nome: 'Suco pausado à mão', categoria_id: cat, preco_venda: '7', disponivel_cardapio: false });
    await mover(b, 'entrada', 1);
    await mover(b, 'saida', 1);
    await cardapio.sincronizarEsgotados(t);
    await cardapio.setAutoPausa(t, false);
    expect(await pausadoEm(b)).toBe(false);
    await cardapio.setAutoPausa(t, true);
    expect(await pausadoEm(b)).toBe(true); // em zero: a pausa volta ao religar
    const [m] = await q(`select disponivel_cardapio from produto where id = $1`, [manual]);
    expect(m.disponivel_cardapio).toBe(false);
  });

  it('EST-R4-05: ligada do OUTRO lado (o ajuste chega pelo sync) — a volta de reconciliação recalcula a empresa', async () => {
    const { t, b, cardapio, mover, pausadoEm, fechar } = await rede('religar pelo sync');
    await mover(b, 'entrada', 1);
    await mover(b, 'saida', 1);
    await cardapio.sincronizarEsgotados(t);
    // Desligada lá, com a pausa velha ainda aqui (o desfazer não chegou), e a reposição feita aqui enquanto estava desligada.
    await q(`insert into entitlement (tenant_id, modulo, ativo) values ($1, 'cardapio_auto_pausa', false)
             on conflict (tenant_id, modulo) do update set ativo = false, updated_at = now()`, [t]);
    await mover(b, 'entrada', 4);
    expect(await cardapio.reconciliarAutoPausaMudada([t])).toBe(0); // desligada: nada a recalcular
    // O "ligar" chega pelo sync (sem passar pelo `setAutoPausa` deste lado).
    await q(`update entitlement set ativo = true, updated_at = now() where tenant_id = $1 and modulo = 'cardapio_auto_pausa'`, [t]);
    expect(await pausadoEm(b)).toBe(true);
    expect(await cardapio.reconciliarAutoPausaMudada([t])).toBe(1);
    expect(await pausadoEm(b)).toBe(false);
    await expect(fechar(b)).resolves.toBeTruthy();
    expect(await cardapio.reconciliarAutoPausaMudada([t])).toBe(0); // a mesma versão não recalcula de novo
  });
});
