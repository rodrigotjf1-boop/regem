import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ContagemService } from './contagem.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, RODADA 1 (2º PDF, 04/12/2026) — a contagem, contra o Postgres (TEST_PG_URL), com os números do auditor:
//  · EST-R1-65: em duas filiais, o insumo compartilhado com 10 kg na A e 20 kg na B; a lista aberta em "Todas as lojas" usava 30 kg
//    como saldo da abertura e a contagem de 10 kg gravava −20 kg SEM filial — a A seguia com 10, a B com 20 e a rede caía para 10.
//  · EST-R1-59: a lista com o único produto excluído no meio da criação nascia VAZIA (os produtos eram lidos fora da transação).
//  · EST-R1-58: a chave da intenção da lista não levava a loja — reenviada com a loja B no topo, devolvia a lista da loja A.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('contagem-r1b-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(120_000);

const minutosAtras = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

descrever('contagem, Estoque R1b: a contagem é de UMA loja (Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const eventos = { emit: jest.fn() };

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  });

  /** Empresa com `lojas` lojas e o insumo compartilhado (sem loja no cadastro): 10 kg na 1ª loja e 20 kg na 2ª. */
  async function empresa(nome: string, lojas = 2) {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `Contagem R1b ${nome} ${t.slice(0, 6)}`]);
    empresas.push(t);
    const quem = (await q(`insert into colaborador (tenant_id, nome) values ($1, 'Bia de teste') returning id`, [t]))[0].id as string;
    const ids: string[] = [];
    for (let i = 0; i < lojas; i++)
      ids.push((await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [t, `Loja ${'AB'[i] ?? i}`]))[0].id as string);
    const arroz = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, $2, 'kg') returning id`, [t, `Arroz ${nome}`]))[0].id as string;
    for (const [i, kg] of [[0, 10], [1, 20]] as const)
      if (ids[i])
        await q(
          `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, created_at) values ($1, $2, $3, 'entrada', $4, 'teste', $5::timestamptz)`,
          [t, ids[i], arroz, kg, minutosAtras(120)],
        );
    const contagem = new (ContagemService as any)(db, eventos, auditoria) as ContagemService;
    return { t, quem, a: ids[0], b: ids[1] ?? null, arroz, contagem };
  }
  const saldoNa = async (itemId: string, loja: string | null) =>
    Number(
      (
        await q(
          `select coalesce(sum(case tipo when 'entrada' then quantidade when 'saida' then -quantidade else quantidade end), 0)::float8 as s
             from movimento_estoque where item_id = $1 and ($2::uuid is null or unidade_id = $2::uuid)`,
          [itemId, loja],
        )
      )[0].s,
    );

  it('EST-R1-65: em "Todas as lojas" numa empresa de duas lojas, criar a lista é recusado com "Escolha a loja…" e nada é gravado', async () => {
    const c = await empresa('todas');
    await expect(c.contagem.createLista(c.t, { nome: 'Arroz da rede', recorrencia: 'avulsa', itemIds: [c.arroz] } as any, null)).rejects.toMatchObject({
      response: { code: 'CONTAGEM_ESCOLHA_A_LOJA', message: expect.stringMatching(/^Escolha a loja no topo da tela/) },
    }); // antes: criava a lista sem loja (a abertura somava 30 kg)
    expect(await q(`select id from contagem_lista where tenant_id = $1`, [c.t])).toEqual([]);
  });

  it('EST-R1-65: a lista antiga SEM loja (criada antes da correção) não abre contagem numa empresa de duas lojas', async () => {
    const c = await empresa('antiga abrir');
    const lista = (await q(`insert into contagem_lista (tenant_id, nome, recorrencia) values ($1, 'Arroz da rede', 'avulsa') returning id`, [c.t]))[0].id;
    await q(`insert into contagem_lista_item (tenant_id, lista_id, item_id) values ($1, $2, $3)`, [c.t, lista, c.arroz]);
    await expect(c.contagem.iniciarExecucao(c.t, lista, c.quem, null)).rejects.toMatchObject({
      response: { code: 'CONTAGEM_LISTA_SEM_LOJA', message: expect.stringMatching(/escolha a loja no topo da tela e crie a lista/) },
    }); // antes: abria com 30 kg de saldo
    expect(await q(`select id from contagem_execucao where lista_id = $1`, [lista])).toEqual([]);
  });

  it('EST-R1-65 (o cenário do PDF): a contagem JÁ ABERTA numa lista sem loja não lança −20 kg sem filial — recusa antes de gravar', async () => {
    const c = await empresa('antiga salvar');
    const lista = (await q(`insert into contagem_lista (tenant_id, nome, recorrencia) values ($1, 'Arroz da rede', 'avulsa') returning id`, [c.t]))[0].id;
    await q(`insert into contagem_lista_item (tenant_id, lista_id, item_id) values ($1, $2, $3)`, [c.t, lista, c.arroz]);
    // A contagem aberta pelo código de antes: o saldo da abertura é a soma das filiais (30 kg).
    const exec = (
      await q(`insert into contagem_execucao (tenant_id, lista_id, criada_por_id, data, created_at) values ($1, $2, $3, current_date, $4::timestamptz) returning id`, [
        c.t,
        lista,
        c.quem,
        minutosAtras(60),
      ])
    )[0].id;
    await q(`insert into contagem_item (tenant_id, execucao_id, item_id, saldo_sistema) values ($1, $2, $3, 30)`, [c.t, exec, c.arroz]);
    await expect(
      c.contagem.salvarContagem(c.t, exec, c.quem, { aplicarAjuste: true, itens: [{ itemId: c.arroz, contado: 10, contadoEm: minutosAtras(30) }] } as any),
    ).rejects.toMatchObject({ response: { code: 'CONTAGEM_LISTA_SEM_LOJA' } });
    // Nada gravado: nenhum ajuste, a leitura não ficou na contagem, A segue com 10, B com 20 e a rede com 30 (antes: −20 sem filial, rede 10).
    expect(await q(`select id from movimento_estoque where item_id = $1 and tipo = 'ajuste'`, [c.arroz])).toEqual([]);
    expect((await q(`select contado from contagem_item where execucao_id = $1`, [exec]))[0].contado).toBeNull();
    expect([await saldoNa(c.arroz, c.a), await saldoNa(c.arroz, c.b), await saldoNa(c.arroz, null)]).toEqual([10, 20, 30]);
  });

  it('EST-R1-65: a lista da loja A contada com a sessão em "Todas as lojas" ajusta a A — o ajuste leva a loja A explícita e o lote da B fica', async () => {
    const c = await empresa('lista da A');
    // Um lote em cada loja; o da B vence primeiro (o FEFO sem filtro de loja levaria o dele).
    const loteA = (await q(`insert into lote (tenant_id, item_id, unidade_id, quantidade, validade) values ($1, $2, $3, 10, current_date + 20) returning id`, [c.t, c.arroz, c.a]))[0].id;
    const loteB = (await q(`insert into lote (tenant_id, item_id, unidade_id, quantidade, validade) values ($1, $2, $3, 20, current_date + 5) returning id`, [c.t, c.arroz, c.b]))[0].id;
    const lista: any = await c.contagem.createLista(c.t, { nome: 'Arroz da A', recorrencia: 'avulsa', itemIds: [c.arroz] } as any, c.a);
    expect(lista.unidadeId).toBe(c.a);
    const exec: any = await c.contagem.iniciarExecucao(c.t, lista.id, c.quem, null); // a sessão em "Todas as lojas"
    expect(Number(exec.itens[0].saldoSistema)).toBe(10); // o saldo da A, não a soma da rede
    const r: any = await c.contagem.salvarContagem(c.t, exec.id, c.quem, { aplicarAjuste: true, itens: [{ itemId: c.arroz, contado: 8, contadoEm: new Date().toISOString() }] } as any);
    expect(r).toMatchObject({ ajustados: 1 });
    expect(await q(`select unidade_id::text as u, quantidade::float8 as q from movimento_estoque where item_id = $1 and tipo = 'ajuste'`, [c.arroz])).toEqual([
      { u: c.a, q: -2 },
    ]);
    expect([await saldoNa(c.arroz, c.a), await saldoNa(c.arroz, c.b)]).toEqual([8, 20]);
    const consumo = await q(`select lote_id::text as l, quantidade::float8 as q from movimento_lote where tenant_id = $1`, [c.t]);
    expect(consumo).toEqual([{ l: loteA, q: 2 }]);
    void loteB;
  });

  it('EST-R1-65: a loja do topo de OUTRA empresa não cria lista (400, nada gravado)', async () => {
    const c = await empresa('loja alheia');
    const outra = await empresa('a outra');
    await expect(c.contagem.createLista(c.t, { nome: 'Arroz', recorrencia: 'avulsa', itemIds: [c.arroz] } as any, outra.a)).rejects.toMatchObject({
      response: { code: 'CONTAGEM_ESCOLHA_A_LOJA' },
    });
    expect(await q(`select id from contagem_lista where tenant_id = $1`, [c.t])).toEqual([]);
  });

  it('EST-R1-65 (controle): a empresa de UMA loja segue como antes — a lista sem loja conta e o ajuste vai para a única loja', async () => {
    const c = await empresa('loja única', 1);
    const lista: any = await c.contagem.createLista(c.t, { nome: 'Arroz', recorrencia: 'avulsa', itemIds: [c.arroz] } as any, null);
    expect(lista.unidadeId).toBeNull();
    const exec: any = await c.contagem.iniciarExecucao(c.t, lista.id, c.quem, null);
    expect(Number(exec.itens[0].saldoSistema)).toBe(10);
    await c.contagem.salvarContagem(c.t, exec.id, c.quem, { aplicarAjuste: true, itens: [{ itemId: c.arroz, contado: 7, contadoEm: new Date().toISOString() }] } as any);
    expect(await q(`select unidade_id::text as u, quantidade::float8 as q from movimento_estoque where item_id = $1 and tipo = 'ajuste'`, [c.arroz])).toEqual([
      { u: c.a, q: -3 },
    ]);
  });

  // ── EST-R1-59: a lista nunca nasce vazia ────────────────────────────────────────────────────────────────────────────────────────
  /** A exclusão do produto aberta numa conexão À PARTE (sem commit): devolve o pid dela e o fim (commit). */
  async function exclusaoEmCurso(itemId: string) {
    const ex = await pool.connect();
    await ex.query('begin');
    await ex.query(`update item_estoque set deleted_at = now(), updated_at = now() where id = $1`, [itemId]);
    const pid = (await ex.query('select pg_backend_pid() as p')).rows[0].p as number;
    return {
      pid,
      confirmar: async () => {
        await ex.query('commit');
        ex.release();
      },
    };
  }
  /** Espera a sessão presa ATRÁS da conexão `pid` (V72), ou a promessa terminar sem esperar (o código antigo), até `ms`. */
  async function esperarAtrasDe(pid: number, promessa: Promise<unknown>, ms = 10_000): Promise<boolean> {
    let fim = false;
    promessa.then(
      () => (fim = true),
      () => (fim = true),
    );
    const limite = Date.now() + ms;
    while (!fim && Date.now() < limite) {
      const [r] = await q(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [pid]);
      if (r.n > 0) return true;
      await new Promise((res) => setTimeout(res, 40));
    }
    return false;
  }
  const listasDe = async (t: string) =>
    q(
      `select l.nome, count(li.item_id)::int as itens from contagem_lista l left join contagem_lista_item li on li.lista_id = l.id
        where l.tenant_id = $1 group by l.id, l.nome order by l.nome`,
      [t],
    );

  it('EST-R1-59: a lista NOVA com o único produto já excluído é recusada ("Escolha ao menos um produto desta loja.") e nada é gravado', async () => {
    const c = await empresa('excluido antes');
    await q(`update item_estoque set deleted_at = now() where id = $1`, [c.arroz]);
    await expect(c.contagem.createLista(c.t, { nome: 'Só o arroz', recorrencia: 'avulsa', itemIds: [c.arroz] } as any, c.a)).rejects.toMatchObject({
      response: { statusCode: 400, message: 'Escolha ao menos um produto desta loja.' },
    }); // antes: gravava "Só o arroz" com 0 produtos
    expect(await listasDe(c.t)).toEqual([]);
  });

  it('EST-R1-59 (o cenário do PDF): o único produto excluído NO MEIO da criação — a lista espera a exclusão e é recusada, sem lista vazia', async () => {
    const c = await empresa('excluido no meio');
    const exclusao = await exclusaoEmCurso(c.arroz);
    const criar = c.contagem.createLista(c.t, { nome: 'Só o arroz', recorrencia: 'avulsa', itemIds: [c.arroz], chave: `r1b59-${c.t.slice(0, 8)}` } as any, c.a);
    criar.catch(() => undefined);
    const esperou = await esperarAtrasDe(exclusao.pid, criar);
    await exclusao.confirmar();
    expect(esperou).toBe(true); // antes: lia o produto (ainda sem exclusão confirmada) por fora da transação e não esperava
    await expect(criar).rejects.toMatchObject({ response: { statusCode: 400, message: 'Escolha ao menos um produto desta loja.' } });
    expect(await listasDe(c.t)).toEqual([]); // antes: "Só o arroz" com o produto excluído como o único da lista
  });

  it('EST-R1-59 (controle): com um produto válido e outro excluído, a lista nasce só com o válido', async () => {
    const c = await empresa('um vale');
    const feijao = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Feijão', 'kg') returning id`, [c.t]))[0].id;
    await q(`update item_estoque set deleted_at = now() where id = $1`, [c.arroz]);
    const lista: any = await c.contagem.createLista(c.t, { nome: 'Grãos', recorrencia: 'avulsa', itemIds: [c.arroz, feijao] } as any, c.a);
    expect(lista.itens).toBe(1);
    expect(await q(`select item_id::text as i from contagem_lista_item where lista_id = $1`, [lista.id])).toEqual([{ i: feijao }]);
  });

  it('EST-R1-59: EDITAR a lista para o único produto excluído no meio também espera a exclusão e recusa — os produtos de antes ficam', async () => {
    const c = await empresa('editar no meio');
    const feijao = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Feijão', 'kg') returning id`, [c.t]))[0].id;
    const lista: any = await c.contagem.createLista(c.t, { nome: 'Grãos', recorrencia: 'avulsa', itemIds: [feijao] } as any, c.a);
    const exclusao = await exclusaoEmCurso(c.arroz);
    const editar = c.contagem.updateLista(c.t, lista.id, { nome: 'Grãos', recorrencia: 'avulsa', itemIds: [c.arroz], itemIdsAntes: [feijao] } as any, c.a);
    editar.catch(() => undefined);
    const esperou = await esperarAtrasDe(exclusao.pid, editar);
    await exclusao.confirmar();
    expect(esperou).toBe(true);
    await expect(editar).rejects.toMatchObject({ response: { statusCode: 400, message: 'Escolha ao menos um produto desta loja.' } });
    expect(await q(`select item_id::text as i from contagem_lista_item where lista_id = $1`, [lista.id])).toEqual([{ i: feijao }]);
  });

  // ── EST-R1-58: a chave da intenção reenviada com OUTRA loja no topo ─────────────────────────────────────────────────────────────
  const listaDoArroz = (c: { arroz: string }, chave: string, extra: Record<string, unknown> = {}) =>
    ({ nome: 'Arroz semanal', recorrencia: 'semanal', diaSemana: 1, hora: '08:00', itemIds: [c.arroz], chave, ...extra }) as any;

  it('EST-R1-58 (o cenário do PDF): a mesma chave reenviada na loja B não devolve a lista da A — 409 próprio, sem os dados dela', async () => {
    const c = await empresa('chave em outra loja');
    const chave = `r1b58-${c.t.slice(0, 8)}`;
    const daA: any = await c.contagem.createLista(c.t, listaDoArroz(c, chave), c.a);
    expect(daA.unidadeId).toBe(c.a);
    let recusa: any = null;
    await c.contagem.createLista(c.t, listaDoArroz(c, chave), c.b).then(
      (r: any) => (recusa = { devolveu: r }),
      (e: any) => (recusa = e.response),
    );
    // antes: devolvia { ...lista da A, repetida: true } — a sessão da B recebia a lista (id, nome, agenda) da loja A como "criada"
    expect(recusa).toEqual({
      statusCode: 409,
      code: 'LISTA_DE_OUTRA_LOJA',
      message: 'Esta lista já tinha sido criada em outra loja (a loja do topo mudou com a gaveta aberta). Nada foi gravado nesta loja: clique em "Criar lista" de novo para criá-la aqui.',
    });
    expect(await q(`select unidade_id::text as u from contagem_lista where tenant_id = $1`, [c.t])).toEqual([{ u: c.a }]);
  });

  it('EST-R1-58: com outro conteúdo, o 409 da loja B também não leva os dados da lista da A (antes: `LISTA_JA_CRIADA` com a lista)', async () => {
    const c = await empresa('chave outro conteudo');
    const chave = `r1b58b-${c.t.slice(0, 8)}`;
    await c.contagem.createLista(c.t, listaDoArroz(c, chave), c.a);
    let recusa: any = null;
    await c.contagem.createLista(c.t, listaDoArroz(c, chave, { nome: 'Arroz da B' }), c.b).catch((e: any) => (recusa = e.response));
    expect(recusa).toMatchObject({ statusCode: 409, code: 'LISTA_DE_OUTRA_LOJA' });
    expect(recusa).not.toHaveProperty('details');
  });

  it('EST-R1-58 (controle): na MESMA loja a repetição segue devolvendo a lista gravada; depois da recusa, a chave nova cria na B', async () => {
    const c = await empresa('chave mesma loja');
    const chave = `r1b58c-${c.t.slice(0, 8)}`;
    const primeira: any = await c.contagem.createLista(c.t, listaDoArroz(c, chave), c.a);
    const repetida: any = await c.contagem.createLista(c.t, listaDoArroz(c, chave), c.a);
    expect(repetida).toMatchObject({ id: primeira.id, repetida: true, itens: 1 });
    const naB: any = await c.contagem.createLista(c.t, listaDoArroz(c, `${chave}-nova`), c.b);
    expect(naB.unidadeId).toBe(c.b);
    expect(await q(`select unidade_id::text as u from contagem_lista where tenant_id = $1 order by unidade_id = $2 desc`, [c.t, c.a])).toEqual([{ u: c.a }, { u: c.b }]);
  });
});
