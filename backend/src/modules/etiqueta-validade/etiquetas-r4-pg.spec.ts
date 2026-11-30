import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { DesperdicioService } from '../desperdicio/desperdicio.service';
import { EtiquetaValidadeService } from './etiqueta-validade.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ETIQUETAS DE VALIDADE — auditoria do Estoque, RODADA 4 (30/11/2026), contra Postgres (TEST_PG_URL), com os números do auditor:
//  • EST-R3-04 — perdida a resposta da 1ª leitura e RECARREGADA a página, o leitor mandava outra chave e o pote aberto virava
//    consumido. A tela guarda a tentativa (check:estoque-telas); aqui, a proteção do servidor: a mesma pessoa lendo de novo logo
//    depois de abrir não baixa.
//  • EST-R2-11 — a mesma chave trocando a fabricação de 25/11 para 26/11 dava "sucesso" com 25/11 e validade 27/11.
//  • EST-R1-09 — às 23h30 de 31/12 em Manaus a gaveta mandava a fabricação de São Paulo (01/01) e a lista dava −1 dia e "vencida"
//    à etiqueta ainda no último dia local.
//  • EST-R4-06 — a lista das vivas parava em 1.000 e a busca (no navegador) não achava a 1.001ª.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('etiquetas-r4-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const SO_A_DATA = {
  doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'] as any,
};

descrever('etiquetas de validade, rodada 4: leitura depois de recarregar, a intenção da geração, o dia da loja e a lista inteira (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const aud = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const etiquetas = new EtiquetaValidadeService(db, aud, eventos, new DesperdicioService(db)) as any;
  let loja: string;
  let manaus: string;
  let ana: string;
  let bia: string;

  async function produtoDeDias(fechado: number, aberto: number | null = null) {
    const [{ id: cat }] = await q(`insert into categoria_produto (tenant_id, nome) values ($1, $2) returning id`, [T, `Preparos ${randomUUID().slice(0, 4)}`]);
    const [{ id }] = await q(
      `insert into produto (tenant_id, nome, categoria_id, preco_venda, controla_validade, validade_fechado_dias, validade_aberto_dias)
       values ($1, $2, $3, 10, true, $4, $5) returning id`,
      [T, `Molho ${randomUUID().slice(0, 6)}`, cat, fechado, aberto],
    );
    return id as string;
  }
  const situacao = async (codigo: string) => (await q(`select status from etiqueta_validade where codigo = $1 and tenant_id = $2`, [codigo, T]))[0].status;

  beforeAll(async () => {
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
    await q(`insert into empresa (id, nome) values ($1, 'teste etiquetas r4')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja Rio') returning id`, [T]);
    [{ id: manaus }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja Manaus', 'America/Manaus') returning id`, [T]);
    [{ id: ana }] = await q(`insert into colaborador (tenant_id, nome) values ($1, 'Ana de teste') returning id`, [T]);
    [{ id: bia }] = await q(`insert into colaborador (tenant_id, nome) values ($1, 'Bia de teste') returning id`, [T]);
  });
  afterEach(async () => {
    jest.useRealTimers();
    for (const t of ['impressao_job', 'etiqueta_validade']) await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
  });
  afterAll(async () => {
    for (const t of ['etiqueta_validade', 'produto', 'categoria_produto', 'colaborador', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('EST-R3-04: a página recarregada (outra chave) lendo o pote que a MESMA pessoa acabou de abrir não baixa — confirma o aberto', async () => {
    const prod = await produtoDeDias(5);
    const g: any = await etiquetas.criar(T, ana, { produtoId: prod, tipoUso: 'novo', quantidade: 2 }, loja);
    const [um, dois] = g.etiquetas.map((e: any) => e.codigo);
    expect((await etiquetas.lerCodigo(T, ana, um, randomUUID())).acao).toBe('aberto');
    // A resposta se perdeu e a página recarregou: o leitor manda o MESMO código com OUTRA chave.
    const depois: any = await etiquetas.lerCodigo(T, ana, um, randomUUID());
    expect([depois.acao, depois.confirmacao]).toEqual(['aberto', true]); // antes: 'baixado'
    expect(await situacao(um)).toBe('em_uso');
    // Outra pessoa lendo o pote aberto: baixa (é o uso de quem pegou).
    expect((await etiquetas.lerCodigo(T, bia, um, randomUUID())).acao).toBe('baixado');
    // A mesma pessoa, passada a janela de 2 min da abertura: a leitura deliberada baixa.
    expect((await etiquetas.lerCodigo(T, ana, dois, randomUUID())).acao).toBe('aberto');
    jest.useFakeTimers({ now: Date.now() + 3 * 60_000, ...SO_A_DATA });
    expect((await etiquetas.lerCodigo(T, ana, dois, randomUUID())).acao).toBe('baixado');
  });

  it('EST-R2-11: a mesma chave com a fabricação trocada (25/11 → 26/11) → 409 com o que foi gravado; a idêntica devolve o comprovante', async () => {
    const prod = await produtoDeDias(2);
    const chave = randomUUID();
    const corpo = { produtoId: prod, tipoUso: 'novo', quantidade: 2, fabricacao: '2026-11-25', chave };
    const a: any = await etiquetas.criar(T, ana, corpo, loja);
    expect([a.etiquetas[0].fabricacao, a.etiquetas[0].validade]).toEqual(['2026-11-25', '2026-11-27']);
    let erro: any = null;
    await etiquetas.criar(T, ana, { ...corpo, fabricacao: '2026-11-26' }, loja).catch((e: any) => (erro = e));
    expect(erro?.status).toBe(409); // antes: "sucesso" com a fabricação 25/11 e a validade 27/11
    expect(erro.getResponse()).toMatchObject({ code: 'ETIQUETAS_JA_GERADAS', details: { fabricacao: '2026-11-25', validade: '2026-11-27', quantidade: 2 } });
    const igual: any = await etiquetas.criar(T, ana, corpo, loja);
    expect([igual.repetida, igual.etiquetas.map((e: any) => e.id).sort()]).toEqual([true, a.etiquetas.map((e: any) => e.id).sort()]);
    // A loja e a data da compra também são a intenção.
    await expect(etiquetas.criar(T, ana, corpo, manaus)).rejects.toMatchObject({ status: 409 });
    await expect(etiquetas.criar(T, ana, { ...corpo, compra: '2026-11-20' }, loja)).rejects.toMatchObject({ status: 409 });
    expect(Number((await q(`select count(*)::int n from etiqueta_validade where tenant_id = $1`, [T]))[0].n)).toBe(2);
  });

  it('EST-R1-09: às 23h30 de 31/12 em Manaus a gaveta abre com 31/12; o último dia da validade não é "vencida" em Manaus (e é no Rio)', async () => {
    const prod = await produtoDeDias(2);
    jest.useFakeTimers({ now: new Date('2027-01-01T03:30:00Z'), ...SO_A_DATA }); // 23h30 de 31/12 em Manaus; 00h30 de 01/01 no Rio
    const f: any = await etiquetas.fontes(T, manaus);
    expect([f.fuso, f.hoje]).toEqual(['America/Manaus', '2026-12-31']); // a gaveta abre com o dia da loja (antes: 01/01 de SP)
    expect((await etiquetas.fontes(T, loja)).hoje).toBe('2027-01-01');
    // O corpo que a TELA manda (a data inicial da gaveta, `hojeNoFusoDaLoja(fontes.fuso)` — conferida no check:estoque-telas).
    const r: any = await etiquetas.criar(T, ana, { produtoId: prod, tipoUso: 'novo', quantidade: 1, fabricacao: f.hoje }, manaus);
    expect([r.etiquetas[0].fabricacao, r.etiquetas[0].validade]).toEqual(['2026-12-31', '2027-01-02']); // antes: 01/01 e 03/01
    // O último dia da validade (31/12) nas duas lojas.
    await q(
      `insert into etiqueta_validade (tenant_id, unidade_id, descricao, status, validade, codigo)
       values ($1, $2, 'Último dia Manaus', 'fechado', '2026-12-31', 'r4m-0001'), ($1, $3, 'Último dia Rio', 'fechado', '2026-12-31', 'r4r-0001')`,
      [T, manaus, loja],
    );
    const lista: any[] = await etiquetas.listar(T, null, true);
    const de = (d: string) => lista.find((e) => e.descricao === d);
    expect(de('Último dia Manaus')).toMatchObject({ diasRestantes: 0, vencida: false }); // antes: −1 e vencida
    expect(de('Último dia Rio')).toMatchObject({ diasRestantes: -1, vencida: true });
    expect(await etiquetas.buscarPorCodigo(T, 'r4m-0001')).toMatchObject({ diasRestantes: 0, vencida: false });
    expect(await etiquetas.buscarPorCodigo(T, 'r4r-0001')).toMatchObject({ diasRestantes: -1, vencida: true });
    // A lista paginada (EST-R4-06) usa a mesma conta: só a do Rio é vencida.
    const p: any = await etiquetas.listar(T, null, true, { filtro: 'vencidas' });
    expect(p.etiquetas.map((e: any) => e.descricao)).toEqual(['Último dia Rio']);
  });

  it('EST-R4-06: 1.001 etiquetas vivas — a contagem é completa, as páginas não pulam nem repetem e a busca acha a 1.001ª', async () => {
    // Validades repetidas de 100 em 100: a ordem precisa do id para ser estável entre as páginas.
    await q(
      `insert into etiqueta_validade (tenant_id, unidade_id, descricao, status, validade, codigo)
       select $1, $2, 'Pote ' || n, case when n % 3 = 0 then 'em_uso' else 'fechado' end, date '2027-03-01' + (n / 100), 'r4p' || lpad(n::text, 6, '0')
         from generate_series(1, 1001) n`,
      [T, loja],
    );
    const antiga: any[] = await etiquetas.listar(T, loja, true);
    expect(antiga).toHaveLength(1000); // sem parâmetros, a resposta de sempre
    const vistos: string[] = [];
    let apos: string | null = null;
    let paginas = 0;
    let total = 0;
    do {
      const r: any = await etiquetas.listar(T, loja, true, { limite: 400, ...(apos ? { apos } : {}) });
      expect(Array.isArray(r)).toBe(false); // antes: a lista de sempre, cortada em 1.000, sem o total
      total = r.total;
      vistos.push(...r.etiquetas.map((e: any) => e.id));
      for (let i = 1; i < r.etiquetas.length; i++) {
        const [x, y] = [r.etiquetas[i - 1], r.etiquetas[i]];
        expect(x.validade < y.validade || (x.validade === y.validade && x.id < y.id)).toBe(true);
      }
      apos = r.proximo;
      paginas++;
    } while (apos && paginas < 10);
    expect([total, paginas, vistos.length, new Set(vistos).size]).toEqual([1001, 3, 1001, 1001]);
    const achada: any = await etiquetas.listar(T, loja, true, { busca: 'pote 1001' });
    expect(achada.etiquetas.map((e: any) => e.descricao)).toEqual(['Pote 1001']);
    expect([achada.total, achada.filtrados]).toEqual([1001, 1]);
    expect((await etiquetas.listar(T, loja, true, { busca: 'r4p001001' })).etiquetas.map((e: any) => e.descricao)).toEqual(['Pote 1001']);
    const emUso: any = await etiquetas.listar(T, loja, true, { filtro: 'em_uso', limite: 1 });
    expect([emUso.filtrados, emUso.contagens.emUso, emUso.contagens.fechadas, emUso.contagens.todas]).toEqual([333, 333, 668, 1001]);
    await expect(etiquetas.listar(T, loja, true, { filtro: 'qualquer' })).rejects.toMatchObject({ status: 400 });
    await expect(etiquetas.listar(T, loja, true, { apos: 'ontem' })).rejects.toMatchObject({ status: 400 });
  });
});
