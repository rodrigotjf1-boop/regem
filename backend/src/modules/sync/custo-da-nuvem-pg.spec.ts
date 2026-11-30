import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { SyncService } from './sync.service';
import { ComprasService } from '../compras/compras.service';
import { UnidadeService } from '../unidade/unidade.service';
import { custoMedioDaSaida, custoMedioNaLoja, ponderarCustoDaEntrada } from '../../common/custo-loja';
import * as notasDoMister from '../mister/mister-notas.service';
// Pelo módulo (não pelo nome): a prova contra o código de antes compila sem a função nova.
const { MisterNotasService } = notasDoMister;
const custoDaLinhaDaNota = (...a: any[]) => (notasDoMister as any).custoDaLinhaDaNota(...a);
import { hojeISO } from '../../common/data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CUSTO MÉDIO NA AUDITORIA DO ESTOQUE, RODADA 2 (29/11/2026) — contra Postgres (TEST_PG_URL).
//
// EST-R2-01: duas entradas sem internet entre a loja e a nuvem. A mesma unidade com 10 un a R$ 10; a loja recebe 10 a R$ 20 (pela
// conta dela, R$ 15) e a nuvem 10 a R$ 40 (R$ 25). O sync escolhia UM custo pela data — R$ 15 nas duas cópias —, quando os três
// movimentos dão R$ 23,33. Agora o custo é da nuvem: a cópia da loja não o troca e a entrada que sobe pondera aqui, uma vez só; a
// loja recebe o custo da nuvem no pull (`edge/custo-da-nuvem.mjs`).
// EST-R2-02: ao ficar UMA loja, a entrada gravava o custo no cadastro (sobre a base antiga) e a tela da loja lia a linha dela.
// EST-R2-03: a nota com a bonificação (R$ 0) do mesmo insumo agrupava a linha SEM custo.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('custo-da-nuvem-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const EDGE = join(__dirname, '..', '..', '..', 'edge');
function carregarMjs(arquivo: string): Record<string, any> {
  const fonte = readFileSync(join(EDGE, arquivo), 'utf8');
  const nomes = [...fonte.matchAll(/^export (?:const|async function|function) (\w+)/gm)].map((m) => m[1]);
  const corpo = fonte.replace(/^export (const|async function|function) /gm, '$1 ') + `\nreturn { ${nomes.join(', ')} };`;
  return new Function(corpo)();
}

descrever('o custo médio entre a loja e a nuvem (EST-R2-01, 02, 03)', () => {
  let pool: Pool;
  let db: any;
  let svc: SyncService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const SERVIDOR = randomUUID();
  const ctx = () => ({ tenantId: T, unidadeId: null, equipamentoId: SERVIDOR, token: 'tok-servidor' });
  const custo = async (item: string, loja: string | null = null) => Number(await custoMedioNaLoja(db, T, item, loja));
  const hora = (minAtras: number) => new Date(Date.now() - minAtras * 60_000).toISOString();

  // Um insumo com 10 un a R$ 10 (o saldo inicial sem custo, como a contagem; o custo vem do cadastro).
  async function insumo(loja: string) {
    const [{ id }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, $2, 'un', 10) returning id`, [T, `Insumo ${randomUUID().slice(0, 6)}`]);
    await q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data) values ($1, $2, $3, 'ajuste', 10, 'contagem', $4)`, [T, loja, id, hojeISO()]);
    return id as string;
  }
  // Uma entrada de nota com o custo ponderado AQUI (a nuvem), como o recebimento faz.
  async function entradaDaNuvem(item: string, loja: string, qtd: number, cu: number) {
    await db.transaction(async (tx: any) => {
      const [m] = await tx.execute(sql.raw(
        `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, ref_tipo, ref_id, data)
         values ('${T}', '${loja}', '${item}', 'entrada', ${qtd}, ${cu}, 'recebimento', 'recebimento_item', '${randomUUID()}', '${hojeISO()}') returning id`),
      ).then((r: any) => r.rows ?? r);
      await ponderarCustoDaEntrada(tx, T, m.id, item, qtd, cu);
    });
  }
  // O movimento da loja como ele sobe (a linha inteira).
  const movimentoDaLoja = (item: string, loja: string, qtd: number, cu: number, ref = 'compra_item') => ({
    id: randomUUID(), tenant_id: T, unidade_id: loja, item_id: item, tipo: 'entrada', quantidade: String(qtd), custo_unitario: String(cu),
    motivo: 'compra', ref_tipo: ref, ref_id: randomUUID(), data: hojeISO(), created_at: hora(2),
  });

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema }) as any;
    svc = new SyncService(db);
    await q(`insert into empresa (id, nome) values ($1, 'teste custo da nuvem')`, [T]);
    await q(`insert into equipamento (id, tenant_id, tipo, nome, token) values ($1,$2,'servidor_local','Servidor',$3)`, [SERVIDOR, T, 'tok-' + SERVIDOR]);
  });
  afterAll(async () => {
    if (!pool) return;
    await q('delete from sync_push_lock where equipamento_id = $1', [SERVIDOR]).catch(() => undefined);
    for (const t of ['movimento_lote', 'lote', 'compra_item', 'compra_lista', 'movimento_estoque', 'item_estoque_unidade', 'item_estoque', 'equipamento', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  describe('EST-R2-01 — empresa de uma loja (o custo no cadastro)', () => {
    let loja: string;
    beforeAll(async () => {
      [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja única') returning id`, [T]);
    });
    afterAll(async () => {
      await q(`update unidade set deleted_at = now() where id = $1`, [loja]);
    });

    it('a entrada da loja e a da nuvem, sem internet entre elas: R$ 23,33 (não R$ 15 pela data)', async () => {
      const item = await insumo(loja);
      await entradaDaNuvem(item, loja, 10, 40); // a nuvem: (10×10 + 10×40) / 20 = 25
      expect(await custo(item)).toBeCloseTo(25, 4);
      // A loja recebeu 10 a R$ 20 sem internet (pela conta dela, R$ 15) e a cópia dela sobe "mais nova".
      const [cad] = await q(`select * from item_estoque where id = $1`, [item]);
      const daLoja = { ...JSON.parse(JSON.stringify(cad)), custo_medio: '15', updated_at: new Date().toISOString() };
      const mov = movimentoDaLoja(item, loja, 10, 20);
      await svc.push(ctx() as any, [{ tabela: 'item_estoque', linhas: [daLoja] } as any, { tabela: 'movimento_estoque', linhas: [mov] } as any]);
      expect(await custo(item)).toBeCloseTo(70 / 3, 4); // (10×10 + 10×20 + 10×40) / 30
      // O reenvio do mesmo envio (a resposta se perdeu) não pondera de novo.
      await svc.push(ctx() as any, [{ tabela: 'item_estoque', linhas: [daLoja] } as any, { tabela: 'movimento_estoque', linhas: [mov] } as any]);
      expect(await custo(item)).toBeCloseTo(70 / 3, 4);
    });

    // Conferência da R2 (30/11/2026): o push grava a página inteira e depois pondera — a 1ª entrada lia no saldo "antes" a 2ª, já
    // gravada, e o custo daqui ficava R$ 22,22 (a loja, R$ 23,33), que descia para a loja no pull.
    it('duas entradas do MESMO insumo no mesmo envio (10 a R$ 20 e 10 a R$ 40 sobre 10 a R$ 10): R$ 23,33, como na loja', async () => {
      const item = await insumo(loja);
      const e1 = { ...movimentoDaLoja(item, loja, 10, 20), created_at: hora(3) };
      const e2 = { ...movimentoDaLoja(item, loja, 10, 40), created_at: hora(2) };
      // A ordem na página não importa: vale a hora de cada uma.
      await svc.push(ctx() as any, [{ tabela: 'movimento_estoque', linhas: [e2, e1] } as any]);
      expect(await custo(item)).toBeCloseTo(70 / 3, 4);
    });

    it('com uma SAÍDA entre as duas entradas do envio: o mesmo custo que a loja calculou (R$ 15, depois R$ 25)', async () => {
      const item = await insumo(loja);
      // Na loja: 10 a R$ 10 + 10 a R$ 20 = R$ 15 com 20 un; vende 5 (15 un); + 10 a R$ 40 = (15×15 + 10×40) / 25 = R$ 25.
      const e1 = { ...movimentoDaLoja(item, loja, 10, 20), created_at: hora(4) };
      const venda = { ...movimentoDaLoja(item, loja, 5, 15), tipo: 'saida', motivo: 'venda', ref_tipo: 'comanda', created_at: hora(3) };
      const e2 = { ...movimentoDaLoja(item, loja, 10, 40), created_at: hora(2) };
      await svc.push(ctx() as any, [{ tabela: 'movimento_estoque', linhas: [e1, venda, e2] } as any]);
      expect(await custo(item)).toBeCloseTo(25, 4);
    });

    // Reteste da rodada 3 (30/11/2026): o mesmo lote em VÁRIAS PÁGINAS (o daemon manda uma página por requisição), com a saída
    // intercalada, e o reenvio da 1ª página depois da 2ª — o custo é o da loja (R$ 25) e nada pondera duas vezes.
    it('as entradas em DUAS páginas com a saída intercalada e o reenvio da 1ª: R$ 25, como na loja', async () => {
      const item = await insumo(loja);
      const e1 = { ...movimentoDaLoja(item, loja, 10, 20), created_at: hora(4) };
      const venda = { ...movimentoDaLoja(item, loja, 5, 15), tipo: 'saida', motivo: 'venda', ref_tipo: 'comanda', created_at: hora(3) };
      const e2 = { ...movimentoDaLoja(item, loja, 10, 40), created_at: hora(2) };
      await svc.push(ctx() as any, [{ tabela: 'movimento_estoque', linhas: [e1] } as any]); // página 1
      expect(await custo(item)).toBeCloseTo(15, 4);
      await svc.push(ctx() as any, [{ tabela: 'movimento_estoque', linhas: [venda, e2] } as any]); // página 2
      expect(await custo(item)).toBeCloseTo(25, 4); // (15×15 + 10×40) / 25
      await svc.push(ctx() as any, [{ tabela: 'movimento_estoque', linhas: [e1, venda] } as any]); // a 1ª de novo (resposta perdida)
      expect(await custo(item)).toBeCloseTo(25, 4);
    });

    it('a devolução e o ajuste que sobem não mexem no custo (só a compra, a nota e a produção ponderam)', async () => {
      const item = await insumo(loja);
      await svc.push(ctx() as any, [
        { tabela: 'movimento_estoque', linhas: [movimentoDaLoja(item, loja, 5, 99, 'estorno'), { ...movimentoDaLoja(item, loja, 3, 77), tipo: 'ajuste', ref_tipo: null }] } as any,
      ]);
      expect(await custo(item)).toBeCloseTo(10, 4);
    });

    it('o insumo que NASCEU na loja sobe com o custo dela e as entradas do mesmo envio não contam de novo', async () => {
      const item = randomUUID();
      const cad = { id: item, tenant_id: T, nome: `Novo ${item.slice(0, 6)}`, unidade_medida: 'un', custo_medio: '15', updated_at: new Date().toISOString() };
      const ajuste = { ...movimentoDaLoja(item, loja, 10, 0), tipo: 'ajuste', custo_unitario: null, ref_tipo: null, created_at: hora(5) };
      const mov = movimentoDaLoja(item, loja, 10, 20); // na loja: (10×10 + 10×20) / 20 = 15
      await svc.push(ctx() as any, [{ tabela: 'item_estoque', linhas: [cad] } as any, { tabela: 'movimento_estoque', linhas: [ajuste, mov] } as any]);
      expect(await custo(item)).toBeCloseTo(15, 4);
    });

    // Conferência da R2 (30/11/2026): o daemon manda UMA tabela por requisição — o cadastro numa, os movimentos noutra —, e a
    // proteção acima nunca disparava (R$ 17,50 aqui). O daemon novo lê a página do cadastro e as entradas dos insumos que ainda não
    // subiram na MESMA fotografia (`abrirFotografia`) e manda as duas juntas; o resto sobe pelo cursor normal, depois.
    it('o insumo que nasceu na loja, como o DAEMON manda: cadastro + entradas na mesma requisição, o resto depois — R$ 15, e a entrada seguinte R$ 23,33', async () => {
      const edge = carregarMjs('custo-da-nuvem.mjs');
      const cursorDoCadastro = hora(30); // o cadastro novo nasceu depois do cursor: ainda não subiu
      // O estado da LOJA (este mesmo banco faz de loja e, depois, de nuvem): o insumo criado com R$ 10, contado em 10 un e com
      // uma nota de 10 a R$ 20 ponderada lá — R$ 15.
      const [{ id: item }] = await q(
        `insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, $2, 'un', 15) returning id`,
        [T, `Nasceu na loja ${randomUUID().slice(0, 6)}`],
      );
      const [ajuste] = await q(
        `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data, created_at)
         values ($1, $2, $3, 'ajuste', 10, 'contagem', $4, $5) returning *`,
        [T, loja, item, hojeISO(), hora(5)],
      );
      const [nota] = await q(
        `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, ref_tipo, ref_id, data, created_at)
         values ($1, $2, $3, 'entrada', 10, 20, 'compra', 'compra_item', $4, $5, $6) returning *`,
        [T, loja, item, randomUUID(), hojeISO(), hora(2)],
      );
      const foto = await edge.abrirFotografia(pool);
      const pagina = await foto.query(`select *, updated_at::text as __kc_push from item_estoque where id = $1`, [item]);
      // Uma nota gravada DEPOIS da leitura da página (10 a R$ 40): fica fora das duas leituras, e sobe depois.
      const [depois] = await q(
        `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, ref_tipo, ref_id, data)
         values ($1, $2, $3, 'entrada', 10, 40, 'compra', 'compra_item', $4, $5) returning *`,
        [T, loja, item, randomUUID(), hojeISO()],
      );
      const entradas = await foto.entradasDosNovos(pagina.rows, cursorDoCadastro);
      expect(entradas.map((m: any) => m.id)).toEqual([nota.id]); // só a entrada da fotografia (o ajuste sobe pelo cursor)
      expect(edge.entradasNoModo(entradas, 'esperar')).toEqual([]);
      const comoSobe = (linhas: any[]) => JSON.parse(JSON.stringify(linhas.map(({ __kc_push, ...l }: any) => l)));
      const [cadDaLoja] = comoSobe(pagina.rows);
      // A NUVEM ainda não tem nada disso (e nunca teve: sem o registro de exclusão, que faria o push descartar a linha).
      await q(`delete from movimento_estoque where item_id = $1`, [item]);
      await q(`delete from item_estoque where id = $1`, [item]);
      await q(`delete from sync_exclusao where tenant_id = $1 and registro_id = any($2::uuid[])`, [T, [item, ajuste.id, nota.id, depois.id]]);

      // 1ª requisição (a do cadastro): o cadastro e as entradas da fotografia.
      await svc.push(ctx() as any, [{ tabela: 'item_estoque', linhas: [cadDaLoja] } as any, { tabela: 'movimento_estoque', linhas: comoSobe(entradas) } as any]);
      expect(await custo(item)).toBeCloseTo(15, 4);
      // 2ª requisição (a dos movimentos, pelo cursor): o ajuste e a mesma nota de novo — a nota já existe e não pondera.
      await svc.push(ctx() as any, [{ tabela: 'movimento_estoque', linhas: comoSobe([ajuste, nota]) } as any]);
      expect(await custo(item)).toBeCloseTo(15, 4);
      // A nota gravada depois da fotografia pondera aqui, uma vez: (20×15 + 10×40) / 30 = 23,33 — o mesmo da loja.
      await svc.push(ctx() as any, [{ tabela: 'movimento_estoque', linhas: comoSobe([depois]) } as any]);
      expect(await custo(item)).toBeCloseTo(70 / 3, 4);
    });

    it('o daemon pega a fotografia do cadastro na mesma leitura das entradas e solta a conexão (inclusive na falha)', async () => {
      const edge = carregarMjs('custo-da-nuvem.mjs');
      const livresAntes = pool.totalCount - pool.idleCount;
      const foto = await edge.abrirFotografia(pool);
      await expect(foto.query('select * from tabela_que_nao_existe_r2')).rejects.toThrow();
      expect(pool.totalCount - pool.idleCount).toBe(livresAntes); // a falha devolveu a conexão
      const foto2 = await edge.abrirFotografia(pool);
      expect(await foto2.entradasDosNovos([], hora(1))).toEqual([]);
      expect(pool.totalCount - pool.idleCount).toBe(livresAntes);
    });
  });

  describe('EST-R2-01 — empresa de duas lojas (o custo na linha da loja) e o pull da loja', () => {
    let a: string;
    let b: string;
    beforeAll(async () => {
      [{ id: a }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [T]);
      [{ id: b }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [T]);
    });
    afterAll(async () => {
      await q(`update unidade set deleted_at = now() where id = any($1::uuid[])`, [[a, b]]);
    });

    it('a linha da loja A que sobe "mais nova" não troca o custo daqui; a entrada dela pondera: R$ 23,33', async () => {
      const item = await insumo(a);
      await entradaDaNuvem(item, a, 10, 40);
      expect(await custo(item, a)).toBeCloseTo(25, 4);
      const [iu] = await q(`select * from item_estoque_unidade where item_id = $1 and unidade_id = $2`, [item, a]);
      const daLoja = { ...JSON.parse(JSON.stringify(iu)), custo_medio: '15', updated_at: new Date().toISOString() };
      await svc.push(ctx() as any, [{ tabela: 'item_estoque_unidade', linhas: [daLoja] } as any, { tabela: 'movimento_estoque', linhas: [movimentoDaLoja(item, a, 10, 20)] } as any]);
      expect(await custo(item, a)).toBeCloseTo(70 / 3, 4);
      expect(await custo(item, b)).toBeCloseTo(10, 4); // a B não muda
    });

    it('a linha da loja que NASCE aqui pelo push não traz o custo dela (a entrada pondera sobre o cadastro): R$ 15', async () => {
      const item = await insumo(a);
      // O id da linha por loja é o mesmo nos dois lados (o par insumo × loja, mig 258).
      const [{ id: idDoPar }] = await q(`select md5($1::text || $2::text)::uuid as id`, [item, a]);
      const iuDaLoja = { id: idDoPar, tenant_id: T, item_id: item, unidade_id: a, custo_medio: '15', updated_at: new Date().toISOString() };
      await svc.push(ctx() as any, [{ tabela: 'item_estoque_unidade', linhas: [iuDaLoja] } as any, { tabela: 'movimento_estoque', linhas: [movimentoDaLoja(item, a, 10, 20)] } as any]);
      expect(await custo(item, a)).toBeCloseTo(15, 4); // e não (20×15 + 10×20)/30 = 16,67 (a entrada contada duas vezes)
    });

    it('no pull, o custo da nuvem vale mesmo com a linha da loja mais nova, sem mudar a data dela', async () => {
      const { sqlCustoDaNuvem } = carregarMjs('custo-da-nuvem.mjs');
      const item = await insumo(a);
      const id = randomUUID();
      await q(`insert into item_estoque_unidade (id, tenant_id, item_id, unidade_id, custo_medio, estoque_minimo) values ($1, $2, $3, $4, 15, 7)`, [id, T, item, a]);
      const [antes] = await q(`select updated_at from item_estoque_unidade where id = $1`, [id]);
      const daNuvem = { id, custo_medio: '23.3333', estoque_minimo: '2', updated_at: hora(60) }; // "mais velha" pela data
      const c = await pool.connect();
      try {
        await c.query('begin');
        await c.query(`select set_config('regem.sync', 'on', true)`); // a conexão do daemon abre assim
        const s = sqlCustoDaNuvem('item_estoque_unidade', [daNuvem]);
        await c.query(s.text, s.values);
        await c.query('commit');
      } finally {
        c.release();
      }
      const [r] = await q(`select custo_medio, estoque_minimo, updated_at from item_estoque_unidade where id = $1`, [id]);
      expect(Number(r.custo_medio)).toBeCloseTo(23.3333, 4); // o custo é o da nuvem
      expect(Number(r.estoque_minimo)).toBe(7); // o resto segue a regra da mais nova (aqui, a local)
      expect(new Date(r.updated_at).getTime()).toBe(new Date(antes.updated_at).getTime()); // não volta a subir
      expect(sqlCustoDaNuvem('produto', [daNuvem])).toBeNull();
      expect(sqlCustoDaNuvem('item_estoque', [{ id, custo_medio: null }])).toBeNull(); // o cadastro não aceita vazio
    });

    it('o daemon aplica o custo da nuvem nos dois caminhos do pull (linha a linha e em lote)', () => {
      const fonte = readFileSync(join(EDGE, 'sync-daemon.mjs'), 'utf8');
      const corpo = (nome: string) => fonte.slice(fonte.indexOf(`async function ${nome}(`), fonte.indexOf('\n}\n', fonte.indexOf(`async function ${nome}(`)));
      expect(corpo('upsertLocal')).toMatch(/sqlCustoDaNuvem\(tabela, \[row\]\)/);
      expect(corpo('upsertLote')).toMatch(/sqlCustoDaNuvem\(tabela, rows\)/);
    });
  });

  describe('EST-R2-02 — de duas lojas para uma (e de volta)', () => {
    it('desativar B: a entrada de A pondera sobre a média de A e a leitura mostra o mesmo valor (R$ 30)', async () => {
      const T2 = randomUUID();
      await q(`insert into empresa (id, nome) values ($1, 'teste custo duas lojas')`, [T2]);
      try {
        const [{ id: a }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'A') returning id`, [T2]);
        const [{ id: b }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'B') returning id`, [T2]);
        const [{ id: item }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, 'Farinha', 'un', 10) returning id`, [T2]);
        const entrada = async (loja: string, qtd: number, cu: number) =>
          db.transaction(async (tx: any) => {
            const r: any = await tx.execute(sql.raw(
              `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, ref_tipo, ref_id, data)
               values ('${T2}', '${loja}', '${item}', 'entrada', ${qtd}, ${cu}, 'recebimento', 'recebimento_item', '${randomUUID()}', '${hojeISO()}') returning id`),
            );
            await ponderarCustoDaEntrada(tx, T2, (r.rows ?? r)[0].id, item, qtd, cu);
          });
        await entrada(a, 10, 10);
        await entrada(a, 10, 30);
        expect(Number(await custoMedioNaLoja(db, T2, item, a))).toBeCloseTo(20, 4);
        const unidades = new UnidadeService(db, { registrar: async () => undefined } as any);
        await unidades.remove(T2, b);
        await entrada(a, 10, 50); // A sozinha: (20×20 + 10×50) / 30 = 30
        expect(Number(await custoMedioNaLoja(db, T2, item, a))).toBeCloseTo(30, 4); // a tela da loja
        expect(Number(await custoMedioNaLoja(db, T2, item, null))).toBeCloseTo(30, 4); // o cadastro
        // A SAÍDA de A (venda, perda) grava o mesmo custo que a tela mostra (conferência da R2: faltava o teste da saída).
        expect(Number(await custoMedioDaSaida(db, T2, item, a))).toBeCloseTo(30, 4);
        expect(Number(await custoMedioDaSaida(db, T2, item, null, 'venda', randomUUID()))).toBeCloseTo(30, 4);
        // Volta a ter duas lojas: A segue com o custo de quando era a única; a próxima entrada de A pondera sobre ele.
        const c = await unidades.create(T2, { nome: 'C' } as any);
        expect(Number(await custoMedioNaLoja(db, T2, item, a))).toBeCloseTo(30, 4);
        await entrada(a, 10, 70); // (30×30 + 10×70) / 40 = 40
        expect(Number(await custoMedioNaLoja(db, T2, item, a))).toBeCloseTo(40, 4);
        expect(Number(await custoMedioNaLoja(db, T2, item, c.id))).toBeCloseTo(30, 4); // a C parte do cadastro
      } finally {
        for (const t of ['movimento_estoque', 'item_estoque_unidade', 'item_estoque', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [T2]).catch(() => undefined);
        await q(`delete from auditoria where tenant_id = $1`, [T2]).catch(() => undefined);
        await q('delete from empresa where id = $1', [T2]).catch(() => undefined);
      }
    });
  });

  // DP-04 e DP-05 da conferência da R2 (30/11/2026), vizinhos do EST-R2-02.
  describe('a loja desativada e a corrida de duas remoções', () => {
    async function empresaDeLojas(nomes: string[]) {
      const T3 = randomUUID();
      await q(`insert into empresa (id, nome) values ($1, 'teste custo lojas DP')`, [T3]);
      const lojas: Record<string, string> = {};
      for (const n of nomes) lojas[n] = (await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [T3, n]))[0].id;
      const [{ id: item }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, 'Farinha DP', 'un', 10) returning id`, [T3]);
      const entrada = async (loja: string, qtd: number, cu: number) =>
        db.transaction(async (tx: any) => {
          const r: any = await tx.execute(sql.raw(
            `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, ref_tipo, ref_id, data)
             values ('${T3}', '${loja}', '${item}', 'entrada', ${qtd}, ${cu}, 'recebimento', 'recebimento_item', '${randomUUID()}', '${hojeISO()}') returning id`),
          );
          await ponderarCustoDaEntrada(tx, T3, (r.rows ?? r)[0].id, item, qtd, cu);
        });
      const limpar = async () => {
        for (const t of ['movimento_estoque', 'item_estoque_unidade', 'item_estoque', 'unidade']) await q(`delete from ${t} where tenant_id = $1`, [T3]).catch(() => undefined);
        await q(`delete from auditoria where tenant_id = $1`, [T3]).catch(() => undefined);
        await q('delete from empresa where id = $1', [T3]).catch(() => undefined);
      };
      return { T3, lojas, item, entrada, limpar, unidades: new UnidadeService(db, { registrar: async () => undefined } as any) };
    }

    it('DP-04: o saldo da loja DESATIVADA não entra na média da que ficou — A com 20 a R$ 20, B (sai) com 10; 10 a R$ 50 em A = R$ 30', async () => {
      const { T3, lojas, item, entrada, limpar, unidades } = await empresaDeLojas(['A', 'B']);
      try {
        await entrada(lojas.A, 20, 20);
        await q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data) values ($1, $2, $3, 'ajuste', 10, 'contagem', $4)`, [T3, lojas.B, item, hojeISO()]);
        expect(Number(await custoMedioNaLoja(db, T3, item, lojas.A))).toBeCloseTo(20, 4);
        await unidades.remove(T3, lojas.B);
        await entrada(lojas.A, 10, 50);
        expect(Number(await custoMedioNaLoja(db, T3, item, lojas.A))).toBeCloseTo(30, 4); // antes: R$ 27,50
      } finally {
        await limpar();
      }
    });

    // Quatro tentativas: o gatilho do marcador do sync (mig 264) escolhe um "balde" ao acaso e, quando as duas remoções caem no
    // mesmo, a 2ª espera a 1ª confirmar — e o defeito não aparece. Em 4 tentativas o código sem a trava passa por sorte ~0,4%.
    it('EST-R2-02 (o caso do auditor, rodada 3): A com 20 a R$ 20 e B, desativada, com 20 no histórico; 10 a R$ 50 em A = R$ 30 (não 26)', async () => {
      const { T3, lojas, item, entrada, limpar, unidades } = await empresaDeLojas(['A', 'B']);
      try {
        await entrada(lojas.A, 20, 20);
        await q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data) values ($1, $2, $3, 'ajuste', 20, 'contagem', $4)`, [T3, lojas.B, item, hojeISO()]);
        await unidades.remove(T3, lojas.B);
        await entrada(lojas.A, 10, 50);
        expect(Number(await custoMedioNaLoja(db, T3, item, lojas.A))).toBeCloseTo(30, 4); // antes: R$ 26
        expect(Number(await custoMedioDaSaida(db, T3, item, lojas.A))).toBeCloseTo(30, 4);
      } finally {
        await limpar();
      }
    });

    it('DP-05: duas remoções de loja AO MESMO TEMPO ({A, B, C} → {A}) alinham o custo: o de A vai ao cadastro e a linha dela fica sem custo', async () => {
      const nome = `teste_dp05_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
      // A confirmação de cada remoção demora (gatilho ADIADO para o commit, só das lojas deste teste): as duas leem as lojas antes
      // de a outra confirmar — sem a trava, cada uma via "ainda há duas" e nenhuma alinhava.
      await q(`create or replace function ${nome}() returns trigger language plpgsql as $f$
                 begin if new.nome like '% ${nome}' and new.deleted_at is not null then perform pg_sleep(1.2); end if; return null; end $f$`);
      await q(`create constraint trigger ${nome} after update on unidade deferrable initially deferred for each row execute function ${nome}()`);
      try {
        for (let tentativa = 1; tentativa <= 4; tentativa++) {
          const { T3, lojas, item, entrada, limpar, unidades } = await empresaDeLojas(['A', `B ${nome}`, `C ${nome}`]);
          try {
            await entrada(lojas.A, 10, 10);
            await entrada(lojas.A, 10, 30); // A: R$ 20 na linha dela; o cadastro segue R$ 10
            const b = unidades.remove(T3, lojas[`B ${nome}`]);
            await new Promise((r) => setTimeout(r, 300));
            const c = unidades.remove(T3, lojas[`C ${nome}`]);
            await Promise.all([b, c]);
            const cadastro = Number(await custoMedioNaLoja(db, T3, item, null));
            const [linha] = await q(`select custo_medio from item_estoque_unidade where item_id = $1 and unidade_id = $2`, [item, lojas.A]);
            expect({ tentativa, cadastro, linhaDeA: linha?.custo_medio ?? null }).toEqual({ tentativa, cadastro: 20, linhaDeA: null }); // antes: 10 e 20
            // A próxima entrada de A pondera sobre a média de A e a tela mostra o mesmo valor.
            await entrada(lojas.A, 20, 50); // (20×20 + 20×50) / 40 = 35
            expect(Number(await custoMedioNaLoja(db, T3, item, lojas.A))).toBeCloseTo(35, 4);
          } finally {
            await limpar();
          }
        }
      } finally {
        await q(`drop trigger if exists ${nome} on unidade`).catch(() => undefined);
        await q(`drop function if exists ${nome}()`).catch(() => undefined);
      }
    }, 120_000);
  });

  describe('EST-R2-03 — a bonificação na nota do Mister', () => {
    it('1 un a R$ 10 + 1 un grátis do mesmo insumo, com 2 un a R$ 10: custo R$ 7,50 (não fica R$ 10)', async () => {
      const [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja da nota') returning id`, [T]);
      try {
        const item = await insumo(loja);
        await q(`update movimento_estoque set quantidade = 2 where item_id = $1`, [item]); // 2 un a R$ 10
        const lojasAtivas = Number((await q(`select count(*)::int n from unidade where tenant_id = $1 and deleted_at is null`, [T]))[0].n);
        const controle = lojasAtivas > 1 ? loja : null;
        const compras = new ComprasService(db, { emit: () => true } as any, { registrar: async () => undefined } as any);
        await compras.registrarPedidoRecebido(
          T,
          { nome: 'NF 1 · fornecedor', fornecedorId: null, dataRecebimento: hojeISO(), notaRef: '1', itens: [{ itemId: item, quantidade: 1, custoUnitario: 10 }, { itemId: item, quantidade: 1, custoUnitario: 0 }] },
          loja,
        );
        expect(Number(await custoMedioNaLoja(db, T, item, controle))).toBeCloseTo(7.5, 4); // (2×10 + 2×5) / 4
      } finally {
        await q(`update unidade set deleted_at = now() where id = $1`, [loja]);
      }
    });

    it('SÓ grátis (2 un a R$ 0) sobre 2 un a R$ 10: custo R$ 5 — a bonificação é custo conhecido', async () => {
      const [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja da nota grátis') returning id`, [T]);
      try {
        const item = await insumo(loja);
        await q(`update movimento_estoque set quantidade = 2 where item_id = $1`, [item]);
        const lojasAtivas = Number((await q(`select count(*)::int n from unidade where tenant_id = $1 and deleted_at is null`, [T]))[0].n);
        const compras = new ComprasService(db, { emit: () => true } as any, { registrar: async () => undefined } as any);
        await compras.registrarPedidoRecebido(T, { nome: 'NF grátis', fornecedorId: null, dataRecebimento: hojeISO(), notaRef: 'g', itens: [{ itemId: item, quantidade: 2, custoUnitario: 0 }] }, loja);
        expect(Number(await custoMedioNaLoja(db, T, item, lojasAtivas > 1 ? loja : null))).toBeCloseTo(5, 4);
      } finally {
        await q(`update unidade set deleted_at = now() where id = $1`, [loja]);
      }
    });

    // Conferência da R2 (30/11/2026): a nota que BATE com um pedido aberto (P4, "Lançar no estoque") ainda tratava a bonificação
    // como "sem valor" — o insumo inteiro entrava pelo preço do pedido.
    describe('a nota que bate com um pedido aberto (receberOPedido)', () => {
      async function comPedido(nome: string, daNota: { qtdRecebida: number; custoUnitario?: number }[]) {
        const [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [T, nome]);
        try {
          const item = await insumo(loja);
          await q(`update movimento_estoque set quantidade = 2 where item_id = $1`, [item]); // 2 un a R$ 10
          const lojasAtivas = Number((await q(`select count(*)::int n from unidade where tenant_id = $1 and deleted_at is null`, [T]))[0].n);
          const [{ id: lista }] = await q(`insert into compra_lista (tenant_id, unidade_id, nome, data_recebimento) values ($1, $2, 'Pedido', $3) returning id`, [T, loja, hojeISO()]);
          await q(`insert into compra_item (tenant_id, lista_id, item_id, quantidade, custo_unitario) values ($1, $2, $3, 2, 10)`, [T, lista, item]);
          const compras = new ComprasService(db, { emit: () => true } as any, { registrar: async () => undefined } as any);
          const u = undefined as any;
          const notas = new MisterNotasService(db, u, u, u, u, u, u, u, u, u, compras);
          await (notas as any).receberOPedido(T, null, loja, { listaId: lista }, daNota.map((l) => ({ itemId: item, ...l })), 'NF-P4');
          return Number(await custoMedioNaLoja(db, T, item, lojasAtivas > 1 ? loja : null));
        } finally {
          await q(`update unidade set deleted_at = now() where id = $1`, [loja]);
        }
      }
      it('pedido de 2 a R$ 10; a nota traz 1 a R$ 10 e 1 grátis; havia 2 a R$ 10: R$ 7,50 (não R$ 10 pelo pedido)', async () => {
        expect(await comPedido('Loja P4 paga+grátis', [{ qtdRecebida: 1, custoUnitario: 10 }, { qtdRecebida: 1, custoUnitario: 0 }])).toBeCloseTo(7.5, 4);
      });
      it('só grátis: R$ 5', async () => {
        expect(await comPedido('Loja P4 só grátis', [{ qtdRecebida: 2, custoUnitario: 0 }])).toBeCloseTo(5, 4);
      });
      it('sem preço lido: vale o preço do pedido (R$ 10)', async () => {
        expect(await comPedido('Loja P4 sem preço', [{ qtdRecebida: 2 }])).toBeCloseTo(10, 4);
      });
    });

    // DP-06 da conferência da R2: com o custo médio em 0 o saldo era de custo DESCONHECIDO — também a unidade que entrou de graça.
    it('DP-06: insumo sem custo, 10 un grátis e depois 10 a R$ 20: R$ 10 (antes R$ 20); o saldo contado sem custo segue desconhecido', async () => {
      const [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja DP-06') returning id`, [T]);
      try {
        const lojasAtivas = Number((await q(`select count(*)::int n from unidade where tenant_id = $1 and deleted_at is null`, [T]))[0].n);
        const controle = lojasAtivas > 1 ? loja : null;
        const compras = new ComprasService(db, { emit: () => true } as any, { registrar: async () => undefined } as any);
        const nota = (item: string, quantidade: number, custoUnitario: number, ref: string) =>
          compras.registrarPedidoRecebido(T, { nome: `NF ${ref}`, fornecedorId: null, dataRecebimento: hojeISO(), notaRef: ref, itens: [{ itemId: item, quantidade, custoUnitario }] }, loja);
        const [{ id: gratis }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, 'Brinde DP-06', 'un', 0) returning id`, [T]);
        await nota(gratis, 10, 0, 'g1');
        expect(Number(await custoMedioNaLoja(db, T, gratis, controle))).toBeCloseTo(0, 4);
        await nota(gratis, 10, 20, 'g2');
        expect(Number(await custoMedioNaLoja(db, T, gratis, controle))).toBeCloseTo(10, 4);
        // O controle (ERR-630): o saldo CONTADO sem custo não pesa como R$ 0 — a 1ª compra leva o custo dela.
        const [{ id: contado }] = await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, 'Contado DP-06', 'un', 0) returning id`, [T]);
        await q(`insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data) values ($1, $2, $3, 'ajuste', 10, 'contagem', $4)`, [T, loja, contado, hojeISO()]);
        await nota(contado, 10, 20, 'c1');
        expect(Number(await custoMedioNaLoja(db, T, contado, controle))).toBeCloseTo(20, 4);
      } finally {
        await q(`update unidade set deleted_at = now() where id = $1`, [loja]);
      }
    });

    it('custoDaLinhaDaNota: total 0 = R$ 0; sem total e sem unitário = sem custo; só o unitário = unitário × quantidade da nota', () => {
      expect(custoDaLinhaDaNota({ quantidade: 2, valorTotalCentavos: 0 }, 2)).toBe(0);
      expect(custoDaLinhaDaNota({ quantidade: 2, valorTotalCentavos: null, valorUnitarioCentavos: null }, 2)).toBeUndefined();
      expect(custoDaLinhaDaNota({ quantidade: 2 }, 2)).toBeUndefined();
      expect(custoDaLinhaDaNota({ quantidade: 2, valorUnitarioCentavos: 1250 }, 2)).toBe(12.5); // R$ 12,50 × 2 / 2
      expect(custoDaLinhaDaNota({ quantidade: 1, valorUnitarioCentavos: 6000 }, 12)).toBe(5); // 1 caixa de 12 a R$ 60
      expect(custoDaLinhaDaNota({ quantidade: 1, valorTotalCentavos: 1000 }, 0)).toBeUndefined();
    });

    it('a linha sem preço nenhum continua SEM custo (não vira zero): o custo não muda', async () => {
      const [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja da nota 2') returning id`, [T]);
      try {
        const item = await insumo(loja);
        const lojasAtivas = Number((await q(`select count(*)::int n from unidade where tenant_id = $1 and deleted_at is null`, [T]))[0].n);
        const compras = new ComprasService(db, { emit: () => true } as any, { registrar: async () => undefined } as any);
        await compras.registrarPedidoRecebido(T, { nome: 'NF 2', fornecedorId: null, dataRecebimento: hojeISO(), notaRef: '2', itens: [{ itemId: item, quantidade: 5 }] }, loja);
        expect(Number(await custoMedioNaLoja(db, T, item, lojasAtivas > 1 ? loja : null))).toBeCloseTo(10, 4);
      } finally {
        await q(`update unidade set deleted_at = now() where id = $1`, [loja]);
      }
    });
  });
});
