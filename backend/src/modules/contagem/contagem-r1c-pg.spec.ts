import { randomUUID } from 'node:crypto';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ContagemService } from './contagem.service';
import { AtualizarContagemListaDto } from './dto/create-contagem-lista.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DO ESTOQUE, RODADA 1 (3º PDF, "Regem_Estoque_R1_c5dbae1", 06/12/2026) — a contagem, contra o Postgres (TEST_PG_URL),
// com os números do auditor:
//  · decisão "Reenvio após exclusão de lista" (a recomendada): a chave de uma lista criada e depois excluída devolvia a lista
//    excluída como "criada" — agora 409 `LISTA_EXCLUIDA`, e nada é recriado;
//  · EST-R1-75: o produto excluído do estoque fica fora da contagem nova, e a leitura dele numa contagem aberta antes é recusada;
//  · EST-R1-92: o histórico compara a leitura com o saldo esperado NO INSTANTE dela (a base do fechamento), não com o da abertura;
//  · EST-R1-93: editar a lista manda só o que mudou, e trocar os produtos a partir de um conjunto velho é 409 `LISTA_MUDOU`;
//  · EST-R1-94: a tela e o lembrete "Hora de contar" atribuem a contagem ao MESMO dia — o que ela atende (o da loja na abertura).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('contagem-r1c-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(120_000);

descrever('contagem, Estoque R1 (3º PDF): lista, histórico, abertura e lembrete (Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  });

  /** Empresa de UMA loja (fuso de São Paulo) com o Arroz (10 kg na loja) e o Feijão sem saldo. */
  async function empresa(nome: string) {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `Contagem R1c ${nome} ${t.slice(0, 6)}`]);
    empresas.push(t);
    const quem = (await q(`insert into colaborador (tenant_id, nome) values ($1, 'Bia de teste') returning id`, [t]))[0].id as string;
    const loja = (await q(`insert into unidade (tenant_id, nome, timezone) values ($1, 'Loja A', 'America/Sao_Paulo') returning id`, [t]))[0].id as string;
    const arroz = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Arroz', 'kg') returning id`, [t]))[0].id as string;
    const feijao = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Feijão', 'kg') returning id`, [t]))[0].id as string;
    await q(
      `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, created_at)
       values ($1, $2, $3, 'entrada', 10, 'teste', now() - interval '2 hours')`,
      [t, loja, arroz],
    );
    const eventos = { emit: jest.fn() };
    const contagem = new (ContagemService as any)(db, eventos, auditoria) as ContagemService;
    return { t, quem, loja, arroz, feijao, contagem, eventos };
  }
  const erroDe = async (p: Promise<unknown>) => p.then((r) => ({ devolveu: r }), (e: any) => e.response ?? { erro: String(e?.message ?? e) });

  // ── Decisão do dono "Reenvio após exclusão de lista" (a recomendada) ─────────────────────────────────────────────────────────
  const listaDoArroz = (c: { arroz: string }, chave: string, extra: Record<string, unknown> = {}) =>
    ({ nome: 'Arroz semanal', recorrencia: 'semanal', diaSemana: 1, hora: '08:00', itemIds: [c.arroz], chave, ...extra }) as any;

  it('Reenvio após exclusão (o cenário do PDF): a chave da lista criada e depois excluída devolve 409 LISTA_EXCLUIDA e nada é recriado', async () => {
    const c = await empresa('reenvio excluida');
    const chave = `r1c-exc-${c.t.slice(0, 8)}`;
    const criada: any = await c.contagem.createLista(c.t, listaDoArroz(c, chave), c.loja);
    await c.contagem.removerLista(c.t, criada.id, c.loja);
    // antes: devolvia { ...a lista excluída, repetida: true } — a tela dizia "Lista de contagem criada" e a lista não aparecia
    expect(await erroDe(c.contagem.createLista(c.t, listaDoArroz(c, chave), c.loja))).toEqual({
      statusCode: 409,
      code: 'LISTA_EXCLUIDA',
      message: 'Esta lista foi criada e depois excluída. Para usar de novo, crie outra.',
    });
    expect(await q(`select id from contagem_lista where tenant_id = $1 and deleted_at is null`, [c.t])).toEqual([]);
    // Com OUTRO conteúdo também: nada dos dados da lista excluída volta para a gaveta (antes: `LISTA_JA_CRIADA` com a lista).
    expect(await erroDe(c.contagem.createLista(c.t, listaDoArroz(c, chave, { nome: 'Arroz de segunda' }), c.loja))).toMatchObject({
      code: 'LISTA_EXCLUIDA',
    });
    // A chave nova (a tela esqueceu a pendente) cria outra lista.
    const nova: any = await c.contagem.createLista(c.t, listaDoArroz(c, `${chave}-nova`), c.loja);
    expect(nova).toMatchObject({ itens: 1 });
    expect(nova.repetida).toBeUndefined();
    expect((await q(`select id::text as id from contagem_lista where tenant_id = $1 and deleted_at is null`, [c.t])).map((x) => x.id)).toEqual([nova.id]);
  });

  it('Reenvio após exclusão (controle): a lista que segue viva, repetida com a mesma chave, continua devolvendo a gravada', async () => {
    const c = await empresa('reenvio viva');
    const chave = `r1c-viva-${c.t.slice(0, 8)}`;
    const criada: any = await c.contagem.createLista(c.t, listaDoArroz(c, chave), c.loja);
    expect(await c.contagem.createLista(c.t, listaDoArroz(c, chave), c.loja)).toMatchObject({ id: criada.id, repetida: true, itens: 1 });
  });

  // ── EST-R1-75: a contagem não dá saldo a um produto já excluído ─────────────────────────────────────────────────────────────
  /** A exclusão do produto como a tela faz (`EstoqueService.removerItem`: `deleted_at` e `updated_at`, a lista não muda). */
  const excluirProduto = (itemId: string) => q(`update item_estoque set deleted_at = now(), updated_at = now() where id = $1`, [itemId]);
  /** A mesma exclusão aberta numa conexão À PARTE (sem commit): devolve o pid dela e o fim (commit). */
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
  /** Espera a sessão presa ATRÁS da conexão `pid` (V72), ou a promessa terminar sem esperar, até `ms`. */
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
  const ajustesDe = (itemId: string) =>
    q(`select quantidade::float8 as q from movimento_estoque where item_id = $1 and tipo = 'ajuste' and quantidade <> 0`, [itemId]);
  const listaDosGraos = async (c: Awaited<ReturnType<typeof empresa>>) =>
    (await c.contagem.createLista(c.t, { nome: 'Grãos', recorrencia: 'avulsa', itemIds: [c.arroz, c.feijao] } as any, c.loja)) as any;

  it('EST-R1-75 (o cenário do PDF): o produto sem saldo excluído ANTES de abrir fica fora da contagem e a leitura de 3 kg não ajusta o cadastro excluído', async () => {
    const c = await empresa('excluido antes de abrir');
    const lista = await listaDosGraos(c);
    await excluirProduto(c.feijao);
    const exec: any = await c.contagem.iniciarExecucao(c.t, lista.id, c.quem, c.loja);
    // antes: o Feijão seguia na contagem, para contar
    expect(exec.itens.map((i: any) => i.nome)).toEqual(['Arroz']);
    expect(exec.foraDaContagem).toEqual([{ itemId: c.feijao, nome: 'Feijão' }]); // o item que precisa ser revisto na lista
    expect(await q(`select item_id::text as i from contagem_item where execucao_id = $1`, [exec.id])).toEqual([{ i: c.arroz }]);
    // A tela antiga ainda mandava o Feijão com 3 kg: não há linha dele nesta contagem — nada é lançado no cadastro excluído.
    const r: any = await c.contagem.salvarContagem(c.t, exec.id, c.quem, {
      aplicarAjuste: true,
      itens: [
        { itemId: c.arroz, contado: 10, contadoEm: new Date().toISOString() },
        { itemId: c.feijao, contado: 3, contadoEm: new Date().toISOString() },
      ],
    } as any);
    expect(r).toMatchObject({ concluida: true, faltam: 0 });
    expect(await ajustesDe(c.feijao)).toEqual([]); // antes: +3 kg no cadastro excluído
  });

  it('EST-R1-75: o produto excluído DEPOIS de abrir — a leitura é recusada (409 com o nome) antes de gravar; sem ela a contagem fecha', async () => {
    const c = await empresa('excluido depois de abrir');
    const lista = await listaDosGraos(c);
    const exec: any = await c.contagem.iniciarExecucao(c.t, lista.id, c.quem, c.loja);
    expect(exec.itens.map((i: any) => i.nome).sort()).toEqual(['Arroz', 'Feijão']);
    await excluirProduto(c.feijao);
    const agora = new Date().toISOString();
    expect(
      await erroDe(
        c.contagem.salvarContagem(c.t, exec.id, c.quem, {
          aplicarAjuste: true,
          itens: [
            { itemId: c.arroz, contado: 9, contadoEm: agora },
            { itemId: c.feijao, contado: 3, contadoEm: agora },
          ],
        } as any),
      ),
    ).toEqual({
      statusCode: 409,
      code: 'PRODUTO_EXCLUIDO',
      message: '"Feijão" foi excluído do estoque depois que esta contagem abriu: apague a leitura dele e salve de novo. Nada foi gravado.',
      details: { itemIds: [c.feijao] },
    }); // antes: ajuste de +3 kg no Feijão excluído
    // Nada gravado (nem a leitura do Arroz, que veio no mesmo envio — V86).
    expect(await ajustesDe(c.feijao)).toEqual([]);
    expect(await ajustesDe(c.arroz)).toEqual([]);
    expect(await q(`select contado from contagem_item where execucao_id = $1 and contado is not null`, [exec.id])).toEqual([]);
    // A contagem reaberta não mostra mais o Feijão para contar e diz que ele ficou fora.
    const reaberta: any = await c.contagem.getExecucao(c.t, exec.id);
    expect(reaberta.itens.map((i: any) => i.nome)).toEqual(['Arroz']);
    expect(reaberta.foraDaContagem).toEqual([{ itemId: c.feijao, nome: 'Feijão' }]);
    // Sem a leitura do Feijão, o Arroz ajusta e a contagem FECHA (o produto excluído não fica "faltando" para sempre).
    const r: any = await c.contagem.salvarContagem(c.t, exec.id, c.quem, {
      aplicarAjuste: true,
      itens: [{ itemId: c.arroz, contado: 9, contadoEm: new Date().toISOString() }],
    } as any);
    expect(r).toMatchObject({ ajustados: 1, concluida: true, faltam: 0 });
    expect(await ajustesDe(c.arroz)).toEqual([{ q: -1 }]);
  });

  it('EST-R1-75: a exclusão EM CURSO enquanto a contagem grava — a gravação espera na trava do item e recusa o excluído', async () => {
    const c = await empresa('excluido no meio');
    const lista = await listaDosGraos(c);
    const exec: any = await c.contagem.iniciarExecucao(c.t, lista.id, c.quem, c.loja);
    const exclusao = await exclusaoEmCurso(c.feijao);
    const salvar = c.contagem.salvarContagem(c.t, exec.id, c.quem, {
      aplicarAjuste: true,
      itens: [{ itemId: c.feijao, contado: 3, contadoEm: new Date().toISOString() }],
    } as any);
    salvar.catch(() => undefined);
    const esperou = await esperarAtrasDe(exclusao.pid, salvar);
    await exclusao.confirmar();
    expect(esperou).toBe(true); // a gravação ficou atrás da exclusão (a trava do item, `travarInsumos`)
    await expect(salvar).rejects.toMatchObject({ response: { statusCode: 409, code: 'PRODUTO_EXCLUIDO' } }); // antes: +3 kg depois da exclusão
    expect(await ajustesDe(c.feijao)).toEqual([]);
  });

  it('EST-R1-75: a lista com TODOS os produtos excluídos não abre contagem vazia (400 com o motivo, nada gravado)', async () => {
    const c = await empresa('todos excluidos');
    const lista = await listaDosGraos(c);
    await excluirProduto(c.feijao);
    await excluirProduto(c.arroz);
    expect(await erroDe(c.contagem.iniciarExecucao(c.t, lista.id, c.quem, c.loja))).toEqual({
      statusCode: 400,
      code: 'CONTAGEM_SEM_PRODUTO_ATIVO',
      message: 'Os produtos desta lista foram excluídos do estoque: edite a lista e escolha os produtos a contar.',
    });
    expect(await q(`select id from contagem_execucao where lista_id = $1`, [lista.id])).toEqual([]);
  });

  it('EST-R1-75 (controle): o histórico das contagens ANTERIORES à exclusão fica como estava', async () => {
    const c = await empresa('historico preservado');
    const lista = await listaDosGraos(c);
    const exec: any = await c.contagem.iniciarExecucao(c.t, lista.id, c.quem, c.loja);
    const agora = new Date().toISOString();
    await c.contagem.salvarContagem(c.t, exec.id, c.quem, {
      aplicarAjuste: true,
      itens: [
        { itemId: c.arroz, contado: 10, contadoEm: agora },
        { itemId: c.feijao, contado: 2, contadoEm: agora },
      ],
    } as any);
    const antes = await c.contagem.historico(c.t, lista.id, c.loja);
    await excluirProduto(c.feijao);
    const depois = await c.contagem.historico(c.t, lista.id, c.loja);
    expect(depois).toEqual(antes);
    expect(depois[0]).toMatchObject({ itens: 2, contados: 2, status: 'concluida' });
    expect(await q(`select contado::float8 as c from contagem_item where execucao_id = $1 and item_id = $2`, [exec.id, c.feijao])).toEqual([{ c: 2 }]);
  });

  // ── EST-R1-92: o histórico usa o saldo esperado no instante da leitura ───────────────────────────────────────────────────────
  const minutosAtras = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
  /** A lista só do Arroz (10 kg), a contagem aberta há 10 min e a saída de 2 kg há 5 min — antes da leitura. */
  async function saidaAntesDaLeitura(nome: string) {
    const c = await empresa(nome);
    const lista: any = await c.contagem.createLista(c.t, { nome: 'Arroz', recorrencia: 'avulsa', itemIds: [c.arroz] } as any, c.loja);
    const exec: any = await c.contagem.iniciarExecucao(c.t, lista.id, c.quem, c.loja);
    expect(Number(exec.itens[0].saldoSistema)).toBe(10);
    await q(`update contagem_execucao set created_at = $2::timestamptz where id = $1`, [exec.id, minutosAtras(10)]);
    await q(
      `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, created_at)
       values ($1, $2, $3, 'saida', 2, 'venda de teste', $4::timestamptz)`,
      [c.t, c.loja, c.arroz, minutosAtras(5)],
    );
    // A leitura há 1 min, com o relógio corrigido (margem de 2 s): a saída das 5 min fica fora da margem.
    const leitura = (contado: number, aplicarAjuste = true) =>
      c.contagem.salvarContagem(c.t, exec.id, c.quem, { aplicarAjuste, margemRelogioMs: 2000, itens: [{ itemId: c.arroz, contado, contadoEm: minutosAtras(1) }] } as any);
    return { c, lista, exec, leitura };
  }

  it('EST-R1-92 (o cenário do PDF): 10 kg, saída de 2 kg antes da leitura, 8 contados — o fechamento não ajusta e o histórico não marca diferença', async () => {
    const { c, lista, exec, leitura } = await saidaAntesDaLeitura('bateu');
    const r: any = await leitura(8);
    expect(r).toMatchObject({ ajustados: 0, recontar: [], concluida: true }); // o fechamento: zero ajuste (já era certo)
    const [h] = await c.contagem.historico(c.t, lista.id, c.loja);
    expect(h).toMatchObject({ id: exec.id, itens: 1, contados: 1, comDiferenca: 0 }); // antes: comDiferenca 1 (contra os 10 da abertura)
    // A base do fechamento fica na linha (mig 569): é ela que o histórico compara.
    expect(await q(`select saldo_esperado::float8 as e, saldo_sistema::float8 as s from contagem_item where execucao_id = $1`, [exec.id])).toEqual([{ e: 8, s: 10 }]);
  });

  it('EST-R1-92: sem "Ajustar o estoque" a leitura que bateu também não aparece com diferença (o item que dispensou ajuste)', async () => {
    const { c, lista, leitura } = await saidaAntesDaLeitura('bateu sem ajuste');
    const r: any = await leitura(8, false);
    expect(r).toMatchObject({ ajustados: 0, concluida: true });
    expect((await c.contagem.historico(c.t, lista.id, c.loja))[0]).toMatchObject({ comDiferenca: 0 }); // antes: 1
  });

  it('EST-R1-92 (controle): 7 contados no mesmo cenário — ajuste de −1 kg e 1 produto com diferença no histórico', async () => {
    const { c, lista, leitura } = await saidaAntesDaLeitura('nao bateu');
    const r: any = await leitura(7);
    expect(r).toMatchObject({ ajustados: 1 });
    expect(await ajustesDe(c.arroz)).toEqual([{ q: -1 }]);
    expect((await c.contagem.historico(c.t, lista.id, c.loja))[0]).toMatchObject({ comDiferenca: 1 });
  });

  it('EST-R1-92 (controle): a linha gravada antes da coluna (sem o saldo esperado) segue a régua de antes — o saldo da abertura', async () => {
    const { c, lista, exec, leitura } = await saidaAntesDaLeitura('linha antiga');
    await leitura(8);
    await q(`update contagem_item set saldo_esperado = null where execucao_id = $1`, [exec.id]);
    expect((await c.contagem.historico(c.t, lista.id, c.loja))[0]).toMatchObject({ comDiferenca: 1 });
  });

  // ── EST-R1-93: alterar o horário de uma lista não remove produto ─────────────────────────────────────────────────────────────
  const produtosDa = async (listaId: string) =>
    (await q(`select i.nome from contagem_lista_item li join item_estoque i on i.id = li.item_id where li.lista_id = $1 order by i.nome`, [listaId])).map(
      (x) => x.nome,
    );
  async function comMilho(c: Awaited<ReturnType<typeof empresa>>) {
    const milho = (await q(`insert into item_estoque (tenant_id, nome, unidade_medida) values ($1, 'Milho', 'kg') returning id`, [c.t]))[0].id as string;
    const lista: any = await c.contagem.createLista(
      c.t,
      { nome: 'Grãos', recorrencia: 'diaria', hora: '08:00', itemIds: [c.arroz, c.feijao] } as any,
      c.loja,
    );
    return { milho, lista };
  }

  it('EST-R1-93 (o cenário do PDF): o 1º gestor inclui o Milho; o 2º, no formulário velho, muda só o horário — a lista fica com os 3 e às 09h', async () => {
    const c = await empresa('horario e produto');
    const { milho, lista } = await comMilho(c);
    // Os dois abriram a gaveta com Arroz e Feijão. O 1º inclui o Milho.
    const g1: any = await c.contagem.updateLista(c.t, lista.id, { itemIds: [c.arroz, c.feijao, milho], itemIdsAntes: [c.arroz, c.feijao] } as any, c.loja);
    expect(g1.itens).toBe(3);
    // O 2º só mudou o horário: a gaveta manda só ele (`mudancasDaLista`, check:contagem).
    const g2: any = await c.contagem.updateLista(c.t, lista.id, { hora: '09:00' } as any, c.loja);
    expect(g2).toMatchObject({ itens: 3 }); // antes: o corpo inteiro trazia os 2 produtos de volta (ou, só a hora, 400 "Escolha ao menos um produto")
    expect(await produtosDa(lista.id)).toEqual(['Arroz', 'Feijão', 'Milho']);
    expect((await q(`select hora::text as h, nome, recorrencia from contagem_lista where id = $1`, [lista.id]))[0]).toEqual({
      h: '09:00:00',
      nome: 'Grãos',
      recorrencia: 'diaria',
    });
  });

  it('EST-R1-93: o 2º gestor troca os PRODUTOS a partir do formulário velho — 409 LISTA_MUDOU com o gravado, nada substituído', async () => {
    const c = await empresa('produtos velhos');
    const { milho, lista } = await comMilho(c);
    await c.contagem.updateLista(c.t, lista.id, { itemIds: [c.arroz, c.feijao, milho], itemIdsAntes: [c.arroz, c.feijao] } as any, c.loja);
    const r = await erroDe(c.contagem.updateLista(c.t, lista.id, { itemIds: [c.arroz], itemIdsAntes: [c.arroz, c.feijao] } as any, c.loja));
    expect(r).toMatchObject({
      statusCode: 409,
      code: 'LISTA_MUDOU',
      message: 'Outro gestor mudou os produtos desta lista enquanto você editava. A gaveta mostra os produtos gravados agora: refaça a sua mudança e salve de novo.',
      details: { lista: { id: lista.id, nome: 'Grãos', recorrencia: 'diaria', hora: '08:00' } },
    }); // antes: sucesso — a lista ficava só com o Arroz (o Milho do 1º gestor e o Feijão sumiam)
    expect([...(r as any).details.lista.itemIds].sort()).toEqual([c.arroz, c.feijao, milho].sort());
    expect(await produtosDa(lista.id)).toEqual(['Arroz', 'Feijão', 'Milho']);
  });

  it('EST-R1-93: a tela antiga (o corpo inteiro com os produtos, sem o conjunto aberto) recebe 400 "recarregue" e a lista não muda', async () => {
    const c = await empresa('tela antiga');
    const { milho, lista } = await comMilho(c);
    await c.contagem.updateLista(c.t, lista.id, { itemIds: [c.arroz, c.feijao, milho], itemIdsAntes: [c.arroz, c.feijao] } as any, c.loja);
    const corpoAntigo = { nome: 'Grãos', recorrencia: 'diaria', hora: '09:00', enviarKds: true, enviarDashboard: true, itemIds: [c.arroz, c.feijao] };
    expect(await erroDe(c.contagem.updateLista(c.t, lista.id, corpoAntigo as any, c.loja))).toEqual({
      statusCode: 400,
      code: 'CONTAGEM_LISTA_TELA_ANTIGA',
      message: 'Esta tela está desatualizada: recarregue a página e edite a lista de novo.',
    }); // antes: sucesso com os 2 produtos — o Milho sumia
    expect(await produtosDa(lista.id)).toEqual(['Arroz', 'Feijão', 'Milho']);
    expect((await q(`select hora::text as h from contagem_lista where id = $1`, [lista.id]))[0].h).toBe('08:00:00');
  });

  it('EST-R1-93: a troca de produtos EM CURSO de outro gestor — a 2ª espera na trava da lista e compara com o que a 1ª deixou (409)', async () => {
    const c = await empresa('troca no meio');
    const { milho, lista } = await comMilho(c);
    // O 1º gestor no meio da gravação: a lista travada e o Milho incluído, sem commit.
    const g1 = await pool.connect();
    await g1.query('begin');
    await g1.query(`select id from contagem_lista where id = $1 for update`, [lista.id]);
    await g1.query(`insert into contagem_lista_item (tenant_id, lista_id, item_id) values ($1, $2, $3)`, [c.t, lista.id, milho]);
    const pid = (await g1.query('select pg_backend_pid() as p')).rows[0].p as number;
    const g2 = c.contagem.updateLista(c.t, lista.id, { itemIds: [c.feijao], itemIdsAntes: [c.arroz, c.feijao] } as any, c.loja);
    g2.catch(() => undefined);
    const esperou = await esperarAtrasDe(pid, g2);
    await g1.query('commit');
    g1.release();
    expect(esperou).toBe(true);
    await expect(g2).rejects.toMatchObject({ response: { statusCode: 409, code: 'LISTA_MUDOU' } }); // antes: trocava para só o Feijão
    expect(await produtosDa(lista.id)).toEqual(['Arroz', 'Feijão', 'Milho']);
  });

  it('EST-R1-93: o ausente mantém; `null` limpa o que pode ficar vazio; a agenda refeita só com a recorrência ou o dia (pelo ValidationPipe)', async () => {
    const c = await empresa('parcial');
    const { lista } = await comMilho(c);
    const pipe = new ValidationPipe({ whitelist: true, transform: true });
    const peloPipe = (corpo: Record<string, unknown>) => pipe.transform(corpo, { type: 'body', metatype: AtualizarContagemListaDto });
    await c.contagem.updateLista(c.t, lista.id, (await peloPipe({ delegadoId: c.quem, enviarKds: false })) as any, c.loja);
    await c.contagem.updateLista(c.t, lista.id, (await peloPipe({ recorrencia: 'semanal', diaSemana: 3 })) as any, c.loja);
    let l = (await q(`select nome, recorrencia, dia_semana, dia_mes, hora::text as hora, delegado_id::text as d, enviar_kds, enviar_dashboard from contagem_lista where id = $1`, [lista.id]))[0];
    expect(l).toEqual({ nome: 'Grãos', recorrencia: 'semanal', dia_semana: 3, dia_mes: null, hora: '08:00:00', d: c.quem, enviar_kds: false, enviar_dashboard: true });
    await c.contagem.updateLista(c.t, lista.id, (await peloPipe({ hora: null, delegadoId: null, recorrencia: 'mensal', diaMes: 5, diaSemana: null })) as any, c.loja);
    l = (await q(`select recorrencia, dia_semana, dia_mes, hora, delegado_id from contagem_lista where id = $1`, [lista.id]))[0];
    expect(l).toEqual({ recorrencia: 'mensal', dia_semana: null, dia_mes: 5, hora: null, delegado_id: null });
    expect(await produtosDa(lista.id)).toEqual(['Arroz', 'Feijão']); // os produtos não vieram: ficaram
    // O pipe guarda os campos novos (V100) e recusa o vazio onde não pode.
    expect(await peloPipe({ itemIds: [c.arroz], itemIdsAntes: [c.arroz, c.feijao] })).toMatchObject({ itemIds: [c.arroz], itemIdsAntes: [c.arroz, c.feijao] });
    for (const ruim of [{ nome: null }, { nome: 'x' }, { recorrencia: null }, { enviarKds: null }, { itemIds: [] }, { hora: '9h' }])
      await expect(peloPipe(ruim)).rejects.toBeInstanceOf(BadRequestException);
  });

  // ── EST-R1-94: a tela e o lembrete atribuem a contagem ao MESMO dia ──────────────────────────────────────────────────────────
  describe('EST-R1-94: o dia que a contagem atende', () => {
    afterEach(() => jest.useRealTimers());
    const SO_O_RELOGIO: any[] = [
      'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
      'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
    ];
    const as = (iso: string) => jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: new Date(iso) });
    const sp = (iso: string) => new Date(`${iso}-03:00`);
    const avisosDe = async (c: Awaited<ReturnType<typeof empresa>>, quando: Date) => {
      c.eventos.emit.mockClear();
      await c.contagem.alertasContagem(quando);
      return c.eventos.emit.mock.calls.filter(([n, p]: any[]) => n === 'kds.alerta.sistema' && p?.tenantId === c.t).map(([, p]: any[]) => p.titulo);
    };
    /** A diária das 08h (criada em 01/12) com UMA contagem concluída: aberta em `aberta` e concluída em `concluida` (horário de SP). */
    async function diariaContada(nome: string, data: string, aberta: string, concluida: string) {
      const c = await empresa(nome);
      const lista: any = await c.contagem.createLista(c.t, { nome: 'Diária 08h', recorrencia: 'diaria', hora: '08:00', itemIds: [c.arroz] } as any, c.loja);
      await q(`update contagem_lista set enviar_kds = true, created_at = '2026-12-01T10:00:00-03:00' where id = $1`, [lista.id]);
      // A `data` é a que a abertura grava (`diaDaLojaDoEstoque`: o dia da loja na hora de ABRIR).
      await q(
        `insert into contagem_execucao (tenant_id, lista_id, data, status, criada_por_id, created_at, concluida_em)
         values ($1, $2, $3::date, 'concluida', $4, $5::timestamptz, $6::timestamptz)`,
        [c.t, lista.id, data, c.quem, `${aberta}-03:00`, `${concluida}-03:00`],
      );
      return { c, lista };
    }

    it('EST-R1-94 (o cenário do PDF): aberta 23h50 de 05/12 e concluída 00h10 de 06/12 — a lista e o lembrete das 08h05 de 06/12 dizem "para hoje"', async () => {
      const { c, lista } = await diariaContada('virada', '2026-12-05', '2026-12-05T23:50:00', '2026-12-06T00:10:00');
      // antes: nenhum aviso — o lembrete contava a conclusão das 00h10 como a contagem de 06/12
      expect(await avisosDe(c, sp('2026-12-06T08:05:00'))).toEqual(['Contagem: Diária 08h']);
      // A tela, no mesmo instante, pela mesma régua — e dizendo quando foi concluída.
      as('2026-12-06T08:05:00-03:00');
      const naTela = ((await c.contagem.listListas(c.t, c.loja)) as any[]).find((l) => l.id === lista.id);
      expect(naTela).toMatchObject({ ultimaContagem: '2026-12-05', pendenteHoje: true, ultimaConcluidaNoDia: '2026-12-06' });
    });

    it('EST-R1-94 (controle): aberta e concluída na manhã de 06/12 — a lista "em dia" e nenhum lembrete às 08h05', async () => {
      const { c, lista } = await diariaContada('manha', '2026-12-06', '2026-12-06T07:00:00', '2026-12-06T07:30:00');
      expect(await avisosDe(c, sp('2026-12-06T08:05:00'))).toEqual([]);
      as('2026-12-06T08:05:00-03:00');
      const naTela = ((await c.contagem.listListas(c.t, c.loja)) as any[]).find((l) => l.id === lista.id);
      expect(naTela).toMatchObject({ ultimaContagem: '2026-12-06', pendenteHoje: false });
      expect(naTela.ultimaConcluidaNoDia ?? '2026-12-06').toBe('2026-12-06'); // o campo novo, quando há, é o mesmo dia
    });
  });
});
