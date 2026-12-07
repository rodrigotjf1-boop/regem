import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { DesperdicioService } from '../desperdicio/desperdicio.service';
import { EtiquetaValidadeService } from './etiqueta-validade.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ETIQUETAS DE VALIDADE — auditoria do Estoque, 2º PDF da rodada 1 (EST-R1-51..71, 04/12/2026), contra Postgres (TEST_PG_URL), com os
// números do auditor:
//  • EST-R1-54 — fabricação em 30/11, 5 dias fechado e 3 depois de aberto. Em 04/12, gerar FECHADA e abrir dava 05/12; gerar direto
//    como "Usado" dava 07/12 (hoje + 3, sem olhar a validade de fechado). Agora a aberta nunca passa da fechada, nos dois caminhos.
//  • EST-R1-55 — às 23h59min50s de 04/12 em São Paulo, o aparelho 20 s adiantado mandava 05/12 e a etiqueta de 5 dias vencia em 10/12.
//    A gaveta agora mostra o dia do servidor e só manda a data escolhida (`check:estoque-telas`); aqui, a metade do servidor: sem a
//    data, o dia da loja na hora de gravar (09/12), e o reenvio depois da meia-noite é o mesmo conjunto.
//  • EST-R1-56 — a gaveta aberta antes da exclusão gerava etiqueta do produto excluído. Agora a geração confere, dentro da transação
//    e com a fonte travada, a MESMA régua da lista: o que a lista tira, a geração recusa (409 `FONTE_INDISPONIVEL` com o motivo).
// Só o relógio (`Date`) é simulado: os temporizadores do pg seguem os de verdade.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('etiquetas-est1b-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const SO_A_DATA = {
  doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'] as any,
};
const DIA_4_TARDE = new Date('2026-12-04T18:00:00Z'); // 15h de 04/12 em São Paulo

descrever('etiquetas de validade, 2º PDF da rodada 1 do Estoque (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const aud = { registrar: async () => undefined } as any;
  const eventos = { emit: () => true } as any;
  const etiquetas = new EtiquetaValidadeService(db, aud, eventos, new DesperdicioService(db)) as any;
  let loja: string;

  async function produtoDeDias(fechado: number | null, aberto: number | null) {
    const [{ id: cat }] = await q(`insert into categoria_produto (tenant_id, nome) values ($1, $2) returning id`, [T, `Preparos ${randomUUID().slice(0, 4)}`]);
    const [{ id }] = await q(
      `insert into produto (tenant_id, nome, categoria_id, preco_venda, controla_validade, validade_fechado_dias, validade_aberto_dias)
       values ($1, $2, $3, 10, true, $4, $5) returning id`,
      [T, `Pesto ${randomUUID().slice(0, 6)}`, cat, fechado, aberto],
    );
    return id as string;
  }
  async function fichaDeDias(fechado: number | null, aberto: number | null) {
    const [{ id }] = await q(
      `insert into ficha_tecnica (tenant_id, nome, validade_dias, validade_aberto_dias) values ($1, $2, $3, $4) returning id`,
      [T, `Molho ${randomUUID().slice(0, 6)}`, fechado, aberto],
    );
    return id as string;
  }
  const naHora = (d: Date) => jest.useFakeTimers({ now: d, ...SO_A_DATA });

  beforeAll(async () => {
    // Como NUVEM (V44): a via da etiqueta pergunta se a loja tem servidor local (`edge_status`/`edge_heartbeat`, só da nuvem).
    for (const t of ['edge_status', 'edge_heartbeat'])
      await pool
        .query(`create table if not exists ${t} (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now())`)
        .catch((e: any) => {
          if (!['23505', '42P07'].includes(e?.code)) throw e;
        });
    await q(`insert into empresa (id, nome) values ($1, 'teste etiquetas est1b')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja SP', 'America/Sao_Paulo') returning id`, [T]);
  });
  afterEach(async () => {
    jest.useRealTimers();
    for (const t of ['impressao_job', 'etiqueta_validade', 'movimento_lote', 'lote', 'item_estoque'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
  });
  afterAll(async () => {
    for (const t of ['impressao_job', 'etiqueta_validade', 'movimento_lote', 'lote', 'item_estoque', 'ficha_tecnica', 'produto', 'categoria_produto', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  // ─── EST-R1-54 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  it('EST-R1-54: o pote de 30/11 (5 dias fechado, 3 aberto) em 04/12 — fechado e aberto dá 05/12; direto como "Usado" também (antes: 07/12)', async () => {
    const pesto = await produtoDeDias(5, 3);
    naHora(DIA_4_TARDE);
    // Caminho 1: gerar fechada e abrir. A aberta (04/12 + 3 = 07/12) não passa da fechada (05/12): a mesma etiqueta, 05/12.
    const fechada: any = await etiquetas.criar(T, null, { produtoId: pesto, tipoUso: 'novo', quantidade: 1, fabricacao: '2026-11-30' }, loja);
    expect(fechada.etiquetas[0].validade).toBe('2026-12-05');
    const aberta: any = await etiquetas.abrir(T, null, fechada.etiquetas[0].id);
    expect([aberta.substituida, String(aberta.etiqueta.validade).slice(0, 10)]).toEqual([false, '2026-12-05']);
    // Caminho 2: direto como "Usado", com a mesma fabricação — a MESMA validade (antes: 07/12, dois dias a mais para o mesmo pote).
    const direta: any = await etiquetas.criar(T, null, { produtoId: pesto, tipoUso: 'usado', quantidade: 1, fabricacao: '2026-11-30' }, loja);
    expect([direta.etiquetas[0].status, direta.etiquetas[0].fabricacao, direta.etiquetas[0].validade]).toEqual(['em_uso', '2026-11-30', '2026-12-05']);
  });

  it('EST-R1-54: fabricado hoje, a aberta é hoje + os dias de aberto (07/12); a ficha segue a mesma régua; sem dias de fechado, a regra de uso', async () => {
    naHora(DIA_4_TARDE);
    const pesto = await produtoDeDias(5, 3);
    // Sem fabricação no corpo (fabricado hoje): min(04/12 + 3, 04/12 + 5) = 07/12 — nada muda para o caso comum.
    const hoje: any = await etiquetas.criar(T, null, { produtoId: pesto, tipoUso: 'usado', quantidade: 1 }, loja);
    expect([hoje.etiquetas[0].fabricacao, hoje.etiquetas[0].validade]).toEqual(['2026-12-04', '2026-12-07']);
    // A ficha técnica (validade_dias = fechado): a mesma régua.
    const molho = await fichaDeDias(5, 3);
    const daFicha: any = await etiquetas.criar(T, null, { fichaId: molho, tipoUso: 'usado', quantidade: 1, fabricacao: '2026-11-30' }, loja);
    expect(daFicha.etiquetas[0].validade).toBe('2026-12-05');
    // Sem a validade de fechado cadastrada, não há o que limitar: hoje + os dias de aberto (a regra de uso, preservada).
    const soAberto = await produtoDeDias(null, 3);
    const semFechado: any = await etiquetas.criar(T, null, { produtoId: soAberto, tipoUso: 'usado', quantidade: 1, fabricacao: '2026-11-30' }, loja);
    expect(semFechado.etiquetas[0].validade).toBe('2026-12-07');
  });

  it('EST-R1-54: fabricação que não existe no calendário → 400 antes de gravar (antes: erro 500 no cálculo)', async () => {
    naHora(DIA_4_TARDE);
    const pesto = await produtoDeDias(5, 3);
    for (const fabricacao of ['2026-02-30', '30/11/2026', 'ontem'])
      await expect(etiquetas.criar(T, null, { produtoId: pesto, tipoUso: 'novo', quantidade: 1, fabricacao }, loja)).rejects.toMatchObject({ status: 400 });
    expect(Number((await q(`select count(*)::int n from etiqueta_validade where tenant_id = $1`, [T]))[0].n)).toBe(0);
  });

  // ─── EST-R1-55 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const gravadas = async () => Number((await q(`select count(*)::int n from etiqueta_validade where tenant_id = $1`, [T]))[0].n);

  it('EST-R1-55: às 23h59min50s de 04/12 em SP, sem a data escolhida, grava 04/12 e vence em 09/12; o reenvio já em 05/12 é o mesmo conjunto', async () => {
    const pesto = await produtoDeDias(5, 3);
    naHora(new Date('2026-12-05T02:59:50Z')); // 23h59min50s de 04/12 em São Paulo
    // O dia que a gaveta MOSTRA é o do servidor, no fuso da loja (o aparelho 20 s adiantado já estaria em 05/12).
    expect((await etiquetas.fontes(T, loja)).hoje).toBe('2026-12-04');
    // A gaveta não manda a data que ninguém escolheu: o servidor grava o dia da loja na hora de gravar.
    const corpo = { produtoId: pesto, tipoUso: 'novo', quantidade: 2, chave: `est1bc-55-${randomUUID()}` };
    const r: any = await etiquetas.criar(T, null, corpo, loja);
    expect(r.etiquetas.map((e: any) => [e.fabricacao, e.validade])).toEqual([['2026-12-04', '2026-12-09'], ['2026-12-04', '2026-12-09']]);
    // A resposta se perdeu e o "Gerar" de novo chegou 15 s depois, já em 05/12: o MESMO conjunto, nada novo.
    naHora(new Date('2026-12-05T03:00:05Z'));
    const deNovo: any = await etiquetas.criar(T, null, corpo, loja);
    const ids = (x: any) => x.etiquetas.map((e: any) => e.id).sort(); // o conjunto (a repetição devolve pela ordem do código)
    expect([deNovo.repetida, ids(deNovo)]).toEqual([true, ids(r)]);
    // A data ESCOLHIDA vale e é intenção: a mesma chave com 05/12 escolhido é outra geração → 409, nada gravado.
    await expect(etiquetas.criar(T, null, { ...corpo, fabricacao: '2026-12-05' }, loja)).rejects.toMatchObject({ status: 409 });
    expect(await gravadas()).toBe(2);
  });

  // ─── EST-R1-56 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  async function insumoComValidade() {
    const [{ id }] = await q(
      `insert into item_estoque (tenant_id, unidade_id, nome, unidade_medida, validade) values ($1, $2, $3, 'kg', '2026-12-20') returning id`,
      [T, loja, `Queijo ${randomUUID().slice(0, 6)}`],
    );
    return id as string;
  }
  async function loteDe(item: string) {
    const [{ id }] = await q(
      `insert into lote (tenant_id, item_id, unidade_id, validade, quantidade, entrada) values ($1, $2, $3, '2026-12-15', 3, '2026-12-01') returning id`,
      [T, item, loja],
    );
    return id as string;
  }
  const naLista = async (lista: string, id: string) => ((await etiquetas.fontes(T, loja))[lista] as any[]).some((x) => x.id === id);
  /** A recusa como a API a devolve: o status e o corpo (code, message, details). */
  const recusa = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e: any) {
      const corpo = typeof e?.getResponse === 'function' ? e.getResponse() : {};
      return { status: e?.status, ...(typeof corpo === 'object' ? corpo : { message: corpo }) };
    }
    return { status: 200 };
  };

  it('EST-R1-56: a gaveta aberta antes da fonte sair — a lista tira, a geração recusa com o motivo e nada é gravado (cada fonte)', async () => {
    naHora(DIA_4_TARDE);
    type Caso = { nome: string; lista: string; montar: () => Promise<{ id: string; dto: any; sair: () => Promise<unknown> }>; motivo: string };
    const casos: Caso[] = [
      { nome: 'produto excluído', lista: 'produtos', motivo: 'excluido', montar: async () => {
        const id = await produtoDeDias(5, 3);
        return { id, dto: { produtoId: id }, sair: () => q(`update produto set deleted_at = now() where id = $1`, [id]) };
      } },
      { nome: 'produto sem controle de validade', lista: 'produtos', motivo: 'sem_controle_de_validade', montar: async () => {
        const id = await produtoDeDias(5, 3);
        return { id, dto: { produtoId: id }, sair: () => q(`update produto set controla_validade = false where id = $1`, [id]) };
      } },
      { nome: 'ficha excluída', lista: 'fichas', motivo: 'excluida', montar: async () => {
        const id = await fichaDeDias(5, 3);
        return { id, dto: { fichaId: id }, sair: () => q(`update ficha_tecnica set deleted_at = now() where id = $1`, [id]) };
      } },
      { nome: 'ficha desativada', lista: 'fichas', motivo: 'desativada', montar: async () => {
        const id = await fichaDeDias(5, 3);
        return { id, dto: { fichaId: id }, sair: () => q(`update ficha_tecnica set ativo = false where id = $1`, [id]) };
      } },
      { nome: 'insumo excluído', lista: 'itens', motivo: 'excluido', montar: async () => {
        const id = await insumoComValidade();
        return { id, dto: { itemId: id }, sair: () => q(`update item_estoque set deleted_at = now() where id = $1`, [id]) };
      } },
      { nome: 'lote excluído', lista: 'lotes', motivo: 'excluido', montar: async () => {
        const id = await loteDe(await insumoComValidade());
        return { id, dto: { loteId: id }, sair: () => q(`update lote set deleted_at = now() where id = $1`, [id]) };
      } },
      { nome: 'lote do insumo excluído', lista: 'lotes', motivo: 'insumo_excluido', montar: async () => {
        const item = await insumoComValidade();
        const id = await loteDe(item);
        return { id, dto: { loteId: id }, sair: () => q(`update item_estoque set deleted_at = now() where id = $1`, [item]) };
      } },
      { nome: 'lote dado como esgotado', lista: 'lotes', motivo: 'esgotado', montar: async () => {
        const id = await loteDe(await insumoComValidade());
        return { id, dto: { loteId: id }, sair: () => q(`update lote set esgotado = true where id = $1`, [id]) };
      } },
    ];
    const vistos: any[] = [];
    for (const c of casos) {
      const { id, dto, sair } = await c.montar();
      const antes = await naLista(c.lista, id); // a gaveta leu a lista com a fonte
      await sair(); // em outro terminal, a fonte sai
      const depois = await naLista(c.lista, id); // a lista relida já não a tem…
      const r = await recusa(etiquetas.criar(T, null, { ...dto, tipoUso: 'novo', quantidade: 1 }, loja)); // …e a gaveta antiga gera
      vistos.push([c.nome, antes, depois, r.status, (r as any).code, (r as any).details?.motivo]);
    }
    expect(vistos).toEqual(casos.map((c) => [c.nome, true, false, 409, 'FONTE_INDISPONIVEL', c.motivo]));
    expect(await gravadas()).toBe(0);
  });

  it('EST-R1-56: a mensagem diz o que aconteceu e pede a escolha de novo', async () => {
    naHora(DIA_4_TARDE);
    const id = await produtoDeDias(5, 3);
    const [{ nome }] = await q(`select nome from produto where id = $1`, [id]);
    await q(`update produto set deleted_at = now() where id = $1`, [id]);
    const r: any = await recusa(etiquetas.criar(T, null, { produtoId: id, tipoUso: 'novo', quantidade: 1 }, loja));
    expect(r.message).toBe(`O produto "${nome}" foi excluído do cadastro — não dá mais para gerar etiqueta. Escolha de novo na lista atualizada.`);
  });

  it('EST-R1-56: a exclusão que chega DURANTE a geração — a geração espera e lê a exclusão (409), sem etiqueta', async () => {
    naHora(DIA_4_TARDE);
    const id = await produtoDeDias(5, 3);
    const outro = await pool.connect(); // o outro terminal: a exclusão aberta, ainda sem commit
    try {
      await outro.query('begin');
      await outro.query(`update produto set deleted_at = now() where id = $1`, [id]);
      const [{ pid }] = (await outro.query('select pg_backend_pid() as pid')).rows;
      const gerando = recusa(etiquetas.criar(T, null, { produtoId: id, tipoUso: 'novo', quantidade: 1 }, loja));
      // A geração tem de ficar presa ATRÁS da exclusão (V72: pela sessão bloqueada por esta conexão, não por "qualquer espera").
      let presa = false;
      for (let i = 0; i < 100 && !presa; i++) {
        const [{ n }] = await q(`select count(*)::int n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [pid]);
        presa = n > 0;
        if (!presa) await new Promise((ok) => setTimeout(ok, 50));
      }
      await outro.query('commit');
      const r: any = await gerando;
      expect([presa, r.status, r.code, r.details?.motivo]).toEqual([true, 409, 'FONTE_INDISPONIVEL', 'excluido']);
    } finally {
      await outro.query('rollback').catch(() => undefined);
      outro.release();
    }
    expect(await gravadas()).toBe(0);
  });

  it('EST-R1-56: o reenvio IDÊNTICO de uma geração que deu certo devolve o conjunto mesmo com a fonte excluída depois (V149)', async () => {
    naHora(DIA_4_TARDE);
    const pesto = await produtoDeDias(5, 3);
    const doLote = await loteDe(await insumoComValidade());
    for (const [dto, sair] of [
      [{ produtoId: pesto }, `update produto set deleted_at = now() where id = '${pesto}'`],
      [{ loteId: doLote }, `update lote set deleted_at = now() where id = '${doLote}'`],
    ] as [any, string][]) {
      const corpo = { ...dto, tipoUso: 'novo', quantidade: 1, chave: `est1bc-56-${randomUUID()}` };
      const r: any = await etiquetas.criar(T, null, corpo, loja);
      await q(sair); // a fonte sai depois do 1º sucesso (a resposta se perdeu)
      const deNovo: any = await etiquetas.criar(T, null, corpo, loja);
      expect([deNovo.repetida, deNovo.etiquetas.map((e: any) => e.id)]).toEqual([true, r.etiquetas.map((e: any) => e.id)]);
      // A mesma fonte com OUTRA chave (outra intenção) é recusada.
      expect((await recusa(etiquetas.criar(T, null, { ...corpo, chave: `est1bc-56-${randomUUID()}` }, loja))).status).toBe(409);
    }
    expect(await gravadas()).toBe(2);
  });
});
