import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { FichasService } from '../fichas/fichas.service';
import { ProducaoService } from '../producao/producao.service';
import { OrdemProducaoService } from './ordem-producao.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE R1b (2º PDF) — EST-R1-52, contra o Postgres real (TEST_PG_URL), com os serviços de verdade (fichas, produção
// e ordem). O cenário do auditor: na gaveta Nova ordem, a ficha do pesto (com o "Pesto pronto" em kg ligado a ela no cadastro do
// estoque) e depois a ficha do molho de tomate (sem produto ligado, também em kg) — a tela mandava a ficha do tomate com o id do
// pesto, a validação das unidades aceitava e a ordem de 3 kg dava ENTRADA de 3 kg de "Pesto pronto". Agora o produto feito por
// OUTRA ficha é recusado (400 SAIDA_DE_OUTRA_FICHA) na criação (avulsa e recorrente), na produção direta e na conclusão da ordem
// gravada antes; o produto sem ficha ligada (escolha do gestor) e o da própria ficha seguem valendo.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('saida-da-ficha-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('ordem de produção — o produto de saída tem de servir para a ficha (EST-R1-52)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const auditoria = { registrar: async () => undefined } as any;
  const fichas = new FichasService(db, auditoria);
  const producao = new ProducaoService(db, auditoria);
  const ordens = new OrdemProducaoService(db, producao, auditoria);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const PIN = '2468';

  afterAll(async () => {
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  }, 120_000);

  async function cenario(nome: string) {
    const t = (await q(`insert into empresa (nome) values ($1) returning id`, [`teste est1b-52 ${nome}`]))[0].id as string;
    empresas.push(t);
    const loja = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja') returning id`, [t]))[0].id as string;
    await q(`insert into colaborador (tenant_id, nome, pin_hash) values ($1, 'Cozinheira', $2)`, [t, await bcrypt.hash(PIN, 4)]);
    const item = async (n: string, un = 'kg') =>
      (await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, $2, $3) returning id`, [t, n, un]))[0].id as string;
    const manjericao = await item('Manjericão');
    const tomate = await item('Tomate');
    const pestoPronto = await item('Pesto pronto');
    const molhoPronto = await item('Molho pronto'); // sem ficha ligada: o gestor pode escolhê-lo para qualquer ficha em kg
    const ficha = async (n: string, insumo: string, insumoId: string) =>
      ((await fichas.create(t, {
        nome: n,
        rendimento: 1,
        rendimentoUnidade: 'kg',
        ingredientes: [{ insumoNome: insumo, itemId: insumoId, quantidade: 1, unidade: 'kg', fatorCorrecao: 1, custoUnitario: 4 } as any],
      } as any)) as any).id as string;
    const pesto = await ficha('Pesto', 'Manjericão', manjericao);
    const molho = await ficha('Molho de tomate', 'Tomate', tomate);
    // O cadastro do produto no estoque: o "Pesto pronto" é feito pela ficha do pesto (mig 314).
    await q(`update item_estoque set ficha_id = $2 where id = $1`, [pestoPronto, pesto]);
    const movimentos = async () =>
      (await q(
        `select i.nome, m.tipo, m.quantidade::float8 as q from movimento_estoque m join item_estoque i on i.id = m.item_id
          where m.tenant_id = $1 order by i.nome, m.tipo`,
        [t],
      )) as { nome: string; tipo: string; q: number }[];
    const nOrdens = async () => Number((await q(`select count(*)::int as n from ordem_producao where tenant_id = $1`, [t]))[0].n);
    return { t, loja, pesto, molho, pestoPronto, molhoPronto, movimentos, nOrdens };
  }

  const corpo = (c: Awaited<ReturnType<typeof cenario>>, extra: Record<string, unknown>) => ({
    quantidadePlanejada: 3, unidade: 'kg', dataProducao: '2026-12-05', unidadeId: c.loja, liberar: true, canais: [], ...extra,
  });

  it('o cenário do auditor: ficha do molho de tomate com o "Pesto pronto" — 400 com o motivo, nenhuma ordem e nenhum movimento', async () => {
    const c = await cenario('tomate com pesto');
    const erro: any = await ordens.criar(c.t, null as any, corpo(c, { fichaId: c.molho, itemSaidaId: c.pestoPronto })).catch((x) => x);
    expect(erro?.status).toBe(400); // antes: a ordem nascia e a conclusão dava entrada de 3 kg de "Pesto pronto"
    expect(erro?.response?.code).toBe('SAIDA_DE_OUTRA_FICHA');
    expect(erro?.message).toMatch(/"Pesto pronto" é feito pela ficha "Pesto".*não pela ficha "Molho de tomate"/);
    expect(await c.nOrdens()).toBe(0);
    // A recorrência passa pela mesma conferência.
    const rec: any = await ordens.criarRecorrencia(c.t, null as any, corpo(c, { fichaId: c.molho, itemSaidaId: c.pestoPronto, titulo: 'Molho' }), c.loja).catch((x) => x);
    expect(rec?.status).toBe(400);
    expect(rec?.response?.code).toBe('SAIDA_DE_OUTRA_FICHA');
    expect(Number((await q(`select count(*)::int as n from tarefa_def where tenant_id = $1`, [c.t]))[0].n)).toBe(0);
    expect(await c.movimentos()).toEqual([]);
  });

  it('a produção direta (POST /producao) também recusa e não baixa nem dá entrada em nada', async () => {
    const c = await cenario('producao direta');
    const erro: any = await producao
      .produzir(c.t, null as any, 'gerente', { fichaId: c.molho, quantidade: 3, itemSaidaId: c.pestoPronto } as any, undefined, c.loja)
      .catch((x) => x);
    expect(erro?.status).toBe(400);
    expect(erro?.response?.code).toBe('SAIDA_DE_OUTRA_FICHA');
    expect(await c.movimentos()).toEqual([]);
  });

  it('a ordem gravada ANTES da correção (molho com "Pesto pronto"): a conclusão recusa, diz como sair dela e nada se movimenta', async () => {
    const c = await cenario('ordem antiga');
    const ordem = (await q(
      `insert into ordem_producao (tenant_id, unidade_id, ficha_id, item_saida_id, quantidade_planejada, unidade, data_producao, status)
       values ($1, $2, $3, $4, 3, 'kg', '2026-12-05', 'liberada') returning id`,
      [c.t, c.loja, c.molho, c.pestoPronto],
    ))[0].id as string;
    const erro: any = await ordens.concluir(c.t, ordem, { tipo: 'total', pin: PIN }).catch((x) => x);
    expect(erro?.status).toBe(400);
    expect(erro?.message).toMatch(/cancele-a e crie outra com o produto certo/);
    expect((await q(`select status from ordem_producao where id = $1`, [ordem]))[0].status).toBe('liberada');
    expect(await c.movimentos()).toEqual([]);
  });

  it('o controle: a escolha explícita de um produto sem ficha ligada vale (3 kg de "Molho pronto"); o pesto com o "Pesto pronto" também', async () => {
    const c = await cenario('controle');
    const molho: any = await ordens.criar(c.t, null as any, corpo(c, { fichaId: c.molho, itemSaidaId: c.molhoPronto }));
    await ordens.concluir(c.t, molho.id, { tipo: 'total', pin: PIN });
    const pesto: any = await ordens.criar(c.t, null as any, corpo(c, { fichaId: c.pesto, itemSaidaId: c.pestoPronto, quantidadePlanejada: 2 }));
    await ordens.concluir(c.t, pesto.id, { tipo: 'total', pin: PIN });
    expect(await c.movimentos()).toEqual([
      { nome: 'Manjericão', tipo: 'saida', q: 2 },
      { nome: 'Molho pronto', tipo: 'entrada', q: 3 },
      { nome: 'Pesto pronto', tipo: 'entrada', q: 2 },
      { nome: 'Tomate', tipo: 'saida', q: 3 },
    ]);
    // Sem produto de saída: só baixa os insumos.
    const so: any = await ordens.criar(c.t, null as any, corpo(c, { fichaId: c.molho, quantidadePlanejada: 1 }));
    expect(so.itemSaidaId).toBeNull();
  });

  it('o produto ligado a uma ficha EXCLUÍDA não tem ligação ("ficha excluída = sem ligação", mig 314): serve para outra ficha', async () => {
    const c = await cenario('ficha excluida');
    await fichas.remove(c.t, c.pesto);
    const ordem: any = await ordens.criar(c.t, null as any, corpo(c, { fichaId: c.molho, itemSaidaId: c.pestoPronto }));
    expect(ordem.itemSaidaId).toBe(c.pestoPronto);
  });
});
