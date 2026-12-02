import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import * as schema from '../../db/schema';
import { ProducaoPedidoService } from './producao-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria do KDS, RODADA 6 (relatório de 01/12/2026) — a cozinha (Postgres real):
//  • KDS-R6-01: o adicional que entra no MESMO cartão (mesma etapa, mesmo destino) entre a leitura e o "Pronto" não sai pronto
//    junto com o hambúrguer — no avanço comum, na ficha preparada antes da gravação, no despacho e na corrida inversa.
// Como servidor da loja (EDGE_MODE): a ficha vai para a fila local (`impressao_job`), como na loja.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('kds-r6-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(120_000);

descrever('KDS — rodada 6 da auditoria (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: ProducaoPedidoService;
  const eventos: { nome: string; dados: any }[] = [];
  const antes = process.env.EDGE_MODE;
  const T = randomUUID();
  const U = randomUUID();
  const COZ = randomUUID();
  const [CHAPA, DESP, MONT, IMP] = Array.from({ length: 4 }, () => randomUUID());
  const ATOR = { id: randomUUID(), perfil: 'execucao' };
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const p: Record<string, any> = {};

  const kds = (id: string, nome: string, o: { escopo?: string; imprimePronto?: boolean } = {}) =>
    q(
      `insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, escopo, imprime_ao_avancar, imprime_no_status, impressora_destino_id)
       values ($1,$2,$3,$4,$5,'kds',true,$6,$7,$8,$9)`,
      [id, T, U, nome, 'tok-' + id, o.escopo ?? 'producao', !!o.imprimePronto, 'pronto', o.imprimePronto ? IMP : null],
    );
  const produto = async (nome: string, kdsId: string) => {
    const id = randomUUID();
    await q(`insert into produto (id, tenant_id, nome, vai_para_producao, setor_producao_id) values ($1,$2,$3,true,$4)`, [id, T, nome, COZ]);
    await q(`insert into produto_destino_producao (tenant_id, produto_id, equipamento_id) values ($1,$2,$3)`, [T, id, kdsId]);
    const [row] = await db.select().from(schema.produto).where(eq(schema.produto.id, id));
    return row;
  };
  let senhaSeq = 600;
  const vender = async (itens: any[], origem = 'delivery') => {
    const senha = ++senhaSeq;
    const prefixo = origem === 'delivery' ? 'D' : 'B';
    const cmd = (await q(`insert into comanda (tenant_id, unidade_id, status, senha, senha_prefixo) values ($1,$2,'fechada',$3,$4) returning id`, [T, U, senha, prefixo]))[0]
      .id as string;
    await db.transaction((tx: any) =>
      svc.criarPedidos(
        tx,
        { tenantId: T, unidadeId: U, comandaId: cmd, origem, senha, senhaPrefixo: prefixo, setorId: null },
        itens.map((prod) => ({ produto: prod, descricao: prod.nome, quantidade: 1, opcaoIds: [] }) as any),
      ),
    );
    const cartoes = await q(`select id, destino_equipamento_id as destino from producao_pedido where comanda_id = $1 order by criado_em`, [cmd]);
    return { cmd, cartoes };
  };
  const cartao = (v: any, destino: string) => v.cartoes.find((c: any) => c.destino === destino).id as string;
  const situacao = async (id: string) => (await q(`select status from producao_pedido where id = $1`, [id]))[0].status as string;
  const itensVivos = async (id: string) =>
    (await q(`select descricao from producao_pedido_item where pedido_id = $1 and status <> 'removido' order by descricao`, [id])).map((x: any) => x.descricao);
  const fichas = async (cmd: string) =>
    (await q(`select conteudo from impressao_job where tenant_id = $1 and comanda_id = $2 and via = 'producao' order by criado_em`, [T, cmd])).map(
      (x: any) => String(x.conteudo),
    );
  const prontos = () => eventos.filter((e) => e.nome === 'producao.pronto').length;
  const naFila = async (kdsId: string, id: string) =>
    ((await svc.filaKds(T, { unidadeId: U, equipamentoId: kdsId, canal: 'todos' })) as any).pedidos.find((c: any) => c.id === id);
  const revisaoDe = (c: any) => (c.alteradoEm ? new Date(c.alteradoEm).toISOString() : null);
  const alterar = (cmd: string, prod: any, dbx: any = db) => {
    const fazer = (tx: any) =>
      svc.aplicarAlteracaoNaCozinha(tx, {
        tenantId: T, unidadeId: U, comandaId: cmd, postos: [{ produto: prod, descricao: prod.nome, quantidade: 1 } as any], tirados: [], agora: new Date(),
      });
    return dbx === db ? db.transaction(fazer) : fazer(dbx);
  };
  /** Espera alguma sessão presa atrás da conexão `c` do teste (V72: pelo pid dela); `parar` encerra sem erro. */
  const presoAtras = async (c: any, parar: () => boolean) => {
    const pid = (await c.query('select pg_backend_pid() as pid')).rows[0].pid;
    for (let i = 0; i < 400 && !parar(); i++) {
      const [{ n }] = await q(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [pid]);
      if (n > 0) return true;
      await new Promise((r) => setTimeout(r, 25));
    }
    return false;
  };

  beforeAll(async () => {
    process.env.EDGE_MODE = 'true';
    pool = new Pool({ connectionString: URL_PG, max: 12 });
    db = drizzle(pool, { schema });
    const auditoria = { registrar: async () => undefined } as any;
    svc = new ProducaoPedidoService(db, auditoria, { emit: (nome: string, dados: any) => (eventos.push({ nome, dados }), true) } as any);
    await q(`insert into empresa (id, nome) values ($1,'kds r6')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1,$2,'Loja')`, [U, T]);
    await q(`insert into setor (id, tenant_id, unidade_id, nome) values ($1,$2,$3,'Cozinha')`, [COZ, T, U]);
    await q(`insert into equipamento (id, tenant_id, unidade_id, nome, token, tipo, ativo, host) values ($1,$2,$3,'Impressora da cozinha',$4,'impressora',true,'10.0.0.9')`, [
      IMP, T, U, 'tok-' + IMP,
    ]);
    await kds(CHAPA, 'Chapa');
    await kds(DESP, 'Despacho', { escopo: 'despacho', imprimePronto: true });
    await kds(MONT, 'Montagem', { imprimePronto: true }); // termina aqui e imprime no Pronto
    await q(`update equipamento set proximo_kds_id = $2 where id = $1`, [CHAPA, DESP]);
    p.burgerM = await produto('Burger', MONT);
    p.batataM = await produto('Batata', MONT);
    p.burgerC = await produto('Burger da chapa', CHAPA);
    p.batataD = await produto('Batata do despacho', DESP);
    p.molhoD = await produto('Molho do despacho', DESP);
  });

  afterEach(() => {
    eventos.length = 0;
  });

  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    if (!pool) return;
    await q(`update equipamento set proximo_kds_id = null where tenant_id = $1`, [T]).catch(() => undefined);
    for (const t of ['impressao_job', 'pedido_alteracao', 'producao_pedido_item', 'producao_pedido', 'pedido_externo', 'comanda_item', 'comanda',
      'produto_destino_producao', 'produto', 'kds_cor_config', 'equipamento', 'setor', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  // ── KDS-R6-01 ──
  it('KDS-R6-01: a tela leu o hambúrguer e a batata entrou no MESMO cartão antes do "Pronto" — 409 e fica em preparo; relida, a ficha leva as duas', async () => {
    const v = await vender([p.burgerM]);
    const id = cartao(v, MONT);
    await svc.avancar(T, ATOR.id, id, undefined, MONT, 'recebido');
    const lido = await naFila(MONT, id); // o que a estação mostra: um hambúrguer, sem alteração
    expect(lido.itens.map((i: any) => i.descricao)).toEqual(['Burger']);
    expect(revisaoDe(lido)).toBeNull();
    await alterar(v.cmd, p.batataM); // etapa e destino iguais: a batata vai ao MESMO cartão
    expect(await itensVivos(id)).toEqual(['Batata', 'Burger']);
    // Antes: { ok: true, status: 'pronto' } — duas linhas prontas sem a cozinha ter visto a batata.
    await expect(svc.avancar(T, ATOR.id, id, undefined, MONT, 'preparo', revisaoDe(lido))).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/alterado depois que a tela leu/),
    });
    expect(await situacao(id)).toBe('preparo');
    expect(await fichas(v.cmd)).toEqual([]);
    expect(prontos()).toBe(0);
    // a repetição do toque com a tela velha também não passa
    await expect(svc.avancar(T, ATOR.id, id, undefined, MONT, 'preparo', revisaoDe(lido))).rejects.toMatchObject({ status: 409 });
    // a tela relê (duas linhas, o aviso de alterado) e a cozinha confirma de novo
    const relido = await naFila(MONT, id);
    expect(relido.itens.map((i: any) => i.descricao).sort()).toEqual(['Batata', 'Burger']);
    await expect(svc.avancar(T, ATOR.id, id, undefined, MONT, 'preparo', revisaoDe(relido))).resolves.toMatchObject({ ok: true, status: 'pronto' });
    const f = await fichas(v.cmd);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatch(/Burger/);
    expect(f[0]).toMatch(/Batata/);
    expect(prontos()).toBe(1);
    // controle: sem alteração, o toque com a revisão lida avança normalmente (uma ficha, um evento)
    const w = await vender([p.burgerM]);
    const idw = cartao(w, MONT);
    await svc.avancar(T, ATOR.id, idw, undefined, MONT, 'recebido', null);
    await expect(svc.avancar(T, ATOR.id, idw, undefined, MONT, 'preparo', null)).resolves.toMatchObject({ status: 'pronto' });
    expect(await fichas(w.cmd)).toHaveLength(1);
  });

  it('KDS-R6-01: a batata entra entre a ficha preparada e a gravação — nada fica pronto com a ficha só do hambúrguer; o toque de novo grava as duas', async () => {
    const v = await vender([p.burgerM]);
    const id = cartao(v, MONT);
    await svc.avancar(T, ATOR.id, id, undefined, MONT, 'recebido');
    const original = (svc as any).fichasDaEtapa.bind(svc);
    (svc as any).fichasDaEtapa = async (...a: any[]) => {
      (svc as any).fichasDaEtapa = original;
      const r = await original(...a); // a ficha preparada com o cartão lido (só o hambúrguer)
      await alterar(v.cmd, p.batataM); // a alteração confirma antes da gravação do "Pronto"
      return r;
    };
    try {
      // Antes: { ok: true, status: 'pronto' } e a única ficha só com o hambúrguer (a tela antiga, sem a revisão).
      await expect(svc.avancar(T, ATOR.id, id, undefined, MONT, 'preparo')).rejects.toMatchObject({
        status: 409,
        message: expect.stringMatching(/alterado depois que a tela leu/),
      });
    } finally {
      (svc as any).fichasDaEtapa = original;
    }
    expect(await situacao(id)).toBe('preparo');
    expect(await fichas(v.cmd)).toEqual([]);
    expect(prontos()).toBe(0);
    await expect(svc.avancar(T, ATOR.id, id, undefined, MONT, 'preparo')).resolves.toMatchObject({ status: 'pronto' });
    const f = await fichas(v.cmd);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatch(/Batata/);
  });

  it('KDS-R6-01: despacho — a batata entra no cartão que espera no despacho; o "Despachar" da leitura velha não confirma e a ficha não sai pela metade', async () => {
    const v = await vender([p.burgerC]);
    const id = cartao(v, CHAPA);
    await svc.avancar(T, ATOR.id, id, undefined, CHAPA, 'recebido');
    await svc.avancar(T, ATOR.id, id, undefined, CHAPA, 'preparo'); // passa ao despacho, "recebido"
    const lido = ((await svc.filaDespacho(T, DESP, { unidadeId: U })) as any).pedidos.find((x: any) => x.comandaId === v.cmd);
    await alterar(v.cmd, p.batataD); // o despacho marcou a batata: vai ao MESMO cartão (o que espera nele)
    expect(await itensVivos(id)).toEqual(['Batata do despacho', 'Burger da chapa']);
    // Antes: { ok: true, situacao: 'pronto' } — a batata confirmada sem o despacho ter visto.
    await expect(svc.acaoDespacho(T, ATOR as any, DESP, { comandaId: v.cmd, acao: 'pronto', revisao: lido.revisao }, U)).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/alterado depois que a tela leu/),
    });
    expect(await situacao(id)).toBe('recebido');
    expect(await fichas(v.cmd)).toEqual([]);
    // a tela antiga (sem a revisão) e o molho que entra entre a ficha preparada e a gravação: nada confirmado
    const original = (svc as any).fichasDaEtapa.bind(svc);
    (svc as any).fichasDaEtapa = async (...a: any[]) => {
      (svc as any).fichasDaEtapa = original;
      const r = await original(...a);
      await alterar(v.cmd, p.molhoD);
      return r;
    };
    try {
      // Antes: confirmava e a ficha não tinha o molho.
      await expect(svc.acaoDespacho(T, ATOR as any, DESP, { comandaId: v.cmd, acao: 'pronto' }, U)).rejects.toMatchObject({ status: 409 });
    } finally {
      (svc as any).fichasDaEtapa = original;
    }
    expect(await situacao(id)).toBe('recebido');
    expect(await fichas(v.cmd)).toEqual([]);
    expect(prontos()).toBe(0);
    // relida: a revisão nova despacha, e a ficha leva as três linhas
    const relido = ((await svc.filaDespacho(T, DESP, { unidadeId: U })) as any).pedidos.find((x: any) => x.comandaId === v.cmd);
    expect(lido.revisao).toMatch(/^[0-9a-f]{16}$/);
    expect(relido.revisao).toMatch(/^[0-9a-f]{16}$/);
    expect(relido.revisao).not.toBe(lido.revisao);
    await expect(svc.acaoDespacho(T, ATOR as any, DESP, { comandaId: v.cmd, acao: 'pronto', revisao: relido.revisao }, U)).resolves.toMatchObject({
      ok: true,
      situacao: 'pronto',
    });
    const f = await fichas(v.cmd);
    expect(f).toHaveLength(1);
    for (const nome of ['Burger da chapa', 'Batata do despacho', 'Molho do despacho']) expect(f[0]).toContain(nome);
    expect(prontos()).toBe(1);
    // a revisão que não é a da fila: 400 (V158)
    await expect(svc.acaoDespacho(T, ATOR as any, DESP, { comandaId: v.cmd, acao: 'entregue', revisao: 'x' }, U)).rejects.toMatchObject({ status: 400 });
  });

  it('KDS-R6-01: a alteração lê o cartão "em preparo" e o "Pronto" chega no meio — a batata não entra no cartão que ficou pronto', async () => {
    const v = await vender([p.burgerM]);
    const id = cartao(v, MONT);
    await svc.avancar(T, ATOR.id, id, undefined, MONT, 'recebido');
    const c = await pool.connect();
    let avanco: Promise<any> | null = null;
    let fim = false;
    try {
      await c.query('begin');
      const original = (svc as any).modoEstacoes.bind(svc);
      (svc as any).modoEstacoes = async (...a: any[]) => {
        (svc as any).modoEstacoes = original;
        // os cartões já foram lidos pela alteração: o "Pronto" da estação sai agora
        avanco = svc.avancar(T, ATOR.id, id, undefined, MONT, 'preparo').then(
          (r) => ({ ok: r }),
          (e) => ({ erro: e }),
        );
        await Promise.race([avanco, presoAtras(c, () => fim)]);
        return original(...a);
      };
      try {
        await alterar(v.cmd, p.batataM, drizzle(c as any, { schema }));
      } finally {
        (svc as any).modoEstacoes = original;
      }
      await c.query('commit');
    } finally {
      fim = true;
      await c.query('rollback').catch(() => undefined);
      c.release();
    }
    const r: any = await avanco;
    // Antes: o "Pronto" gravava no meio e a batata entrava no cartão já pronto (a cozinha nunca a veria).
    expect(r.erro?.status).toBe(409);
    expect(await situacao(id)).toBe('preparo');
    expect(await itensVivos(id)).toEqual(['Batata', 'Burger']);
    expect(await fichas(v.cmd)).toEqual([]);
  });
});
