import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { sqlEntradaDeCompra, refazerCustoDasCorrecoesQueSubiram } from '../../common/custo-refeito';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ComprasService } from '../compras/compras.service';
import { RecebimentoService } from '../recebimento/recebimento.service';
import { EstoqueService } from './estoque.service';
import { MovimentacoesService } from './movimentacoes.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// MOVIMENTAÇÕES DO ESTOQUE — CORRIGIR E DESFAZER (frente "Movimentações do estoque", M1; protótipo aprovado em 04/12/2026,
// MV-2 a MV-14), contra Postgres (TEST_PG_URL). Cada teste cria a sua empresa (o banco do CI é dividido entre as specs).
//  • o caso do dono (03/12): 10 a R$ 12 e a nota errada de 24 a R$ 2 → corrigida para 4 a R$ 12: saldo 14 e custo médio 12;
//    a prévia não grava; o reenvio igual devolve o gravado; outro conteúdo na mesma chave e a linha velha dão 409;
//  • o custo que veio do cadastro é preservado pela volta (10 a R$ 5 + compra 10 a R$ 7 → custo 9 na compra = custo médio 7);
//  • lotes: a saída devolve e consome; a entrada tira e devolve no lote dela; desfazer zera;
//  • a contagem depois trava a quantidade (MV-6), não o custo; a correção da contagem pelo contado;
//  • a senha: 5 erros em 10 minutos travam a pessoa (MV-4); a origem que não se corrige (MV-5); o corpo conferido (V158);
//  • a lista: a correção dobrada na linha, o saldo e o custo médio depois de cada linha, as vendas por dia, sem R$ sem permissão;
//  • a nuvem refaz o custo quando as linhas da correção sobem (`refazerCustoDasCorrecoesQueSubiram`).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('movimentacoes-pg.spec: sem TEST_PG_URL — PULADA');
jest.setTimeout(120_000);

descrever('estoque: movimentações, corrigir e desfazer (Postgres real)', () => {
  const empresas: string[] = [];
  let pool: Pool;
  let db: any;
  const eventos = { emit: jest.fn() };
  const q = (s: string, p: any[] = []) =>
    repetirNoImpasse(async () => (await pool.query(s, p)).rows, {
      aoRepetir: (n, e: any) => console.warn(`movimentacoes-pg: impasse no banco (tentativa ${n}): ${e?.detail ?? e?.message}`),
    });
  const svc = () => new MovimentacoesService(db, new AuditoriaService(db), eventos as any);

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, max: 6 });
    db = drizzle(pool, { schema });
  });
  afterAll(async () => {
    if (empresas.length) await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  });

  async function empresa(nome = 'Movimentações') {
    const t = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `${nome} ${t.slice(0, 6)}`]);
    empresas.push(t);
    const loja = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja 1') returning id`, [t]))[0].id as string;
    const funcao = (await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Gerente', 'gerente') returning id`, [t]))[0].id;
    const gerente = (
      await q(`insert into colaborador (tenant_id, nome, funcao_id, senha_hash) values ($1, 'Ana gerente', $2, $3) returning id`, [
        t,
        funcao,
        await bcrypt.hash('senha-gerente', 4),
      ])
    )[0].id as string;
    const caixa = (
      await q(`insert into colaborador (tenant_id, nome) values ($1, 'Beto do estoque') returning id`, [t])
    )[0].id as string;
    return { t, loja, gerente, caixa };
  }
  const insumo = async (t: string, nome: string, custo: number | null = null) =>
    (await q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, $2, 'un', coalesce($3, 0)) returning id`, [t, nome, custo]))[0]
      .id as string;
  /** Um lançamento direto no razão, `min` minutos atrás (`data`: a data operacional; sem ela, a de hoje do banco). */
  const mov = async (
    t: string,
    loja: string,
    item: string,
    o: { tipo: string; q: number; custo?: number | null; ref?: string | null; refId?: string | null; motivo?: string | null; min: number; data?: string },
  ) =>
    (
      await q(
        `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, ref_tipo, ref_id, created_at, data)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() - make_interval(mins => $10), coalesce($11::date, current_date)) returning id`,
        [t, loja, item, o.tipo, o.q, o.custo ?? null, o.motivo ?? null, o.ref ?? null, o.ref === undefined || o.ref === null ? null : (o.refId ?? randomUUID()), o.min, o.data ?? null],
      )
    )[0].id as string;
  const saldo = async (item: string) =>
    Number(
      (
        await q(
          `select coalesce(sum(case tipo when 'entrada' then quantidade when 'saida' then -quantidade else quantidade end), 0)::float8 as s
             from movimento_estoque where item_id = $1`,
          [item],
        )
      )[0].s,
    );
  const custo = async (item: string) => Number((await q(`select custo_medio::float8 as c from item_estoque where id = $1`, [item]))[0].c);
  const linhas = async (item: string) =>
    q(`select id, tipo::text as tipo, quantidade::float8 as q, custo_unitario::float8 as c, ref_tipo, corrige_id, autorizado_por from movimento_estoque where item_id = $1 order by created_at, id`, [item]);
  const saldoDoLote = async (lote: string) =>
    Number(
      (await q(`select (l.quantidade - coalesce((select sum(ml.quantidade) from movimento_lote ml where ml.lote_id = l.id), 0))::float8 as s from lote l where l.id = $1`, [lote]))[0].s,
    );
  const ator = (gerente: string, ver = true) => ({ colaboradorId: gerente, categoria: 'gerente', permissoes: { ver_financeiro: ver } });
  const chave = () => `chave-${randomUUID()}`;

  it('o banco derruba a correção num impasse: ela é refeita e grava uma vez só (ERR-2082)', async () => {
    const { t, loja, gerente } = await empresa('Impasse na correção');
    const s: any = svc();
    const mai = await insumo(t, 'Maionese', 12);
    const errada = await mov(t, loja, mai, { tipo: 'entrada', q: 24, custo: 2, ref: 'compra_item', motivo: 'compra', min: 30 });
    const real = s.db;
    let correcoes = 0;
    // A 1ª tentativa da CORREÇÃO (a senha tem a transação dela, antes) grava tudo e cai no fim, como a que o Postgres derruba.
    s.db = new Proxy(real, {
      get(alvo: any, p) {
        if (p !== 'transaction') return typeof alvo[p] === 'function' ? alvo[p].bind(alvo) : alvo[p];
        return (fn: any) =>
          alvo.transaction(async (tx: any) => {
            const r = await fn(tx);
            const doCorrigir = !!r && typeof r === 'object' && 'estornoId' in (r as object);
            if (doCorrigir && ++correcoes === 1) throw Object.assign(new Error('deadlock detected'), { code: '40P01' });
            return r;
          });
      },
    });
    const corpo = { quantidade: 4, custoUnitario: 12, motivo: 'embalagem da nota', linhaVista: errada, senha: 'senha-gerente', chave: chave() };
    expect(await s.corrigir(t, errada, corpo, null, ator(gerente))).toMatchObject({ ok: true, saldo: { depois: 4 } });
    expect(correcoes).toBe(2);
    expect(await linhas(mai)).toHaveLength(3); // a errada, o estorno e a nova: nada da tentativa que caiu
    expect(await saldo(mai)).toBe(4);
  });

  it('o caso do dono: 10 a R$ 12 e 24 a R$ 2 (errado) → corrigido para 4 a R$ 12: saldo 14, custo médio 12; prévia, reenvio e 409', async () => {
    const { t, loja, gerente } = await empresa('Caso do dono');
    const s = svc();
    const mai = await insumo(t, 'Maionese', 12);
    await mov(t, loja, mai, { tipo: 'entrada', q: 10, custo: 12, ref: 'compra_item', motivo: 'compra', min: 60 });
    const errada = await mov(t, loja, mai, { tipo: 'entrada', q: 24, custo: 2, ref: 'compra_item', motivo: 'compra', min: 30 });
    await q(`update item_estoque set custo_medio = $2 where id = $1`, [mai, (10 * 12 + 24 * 2) / 34]);

    // A PRÉVIA: a mesma conta, desfeita no fim — nada gravado.
    const previa = await s.corrigir(t, errada, { quantidade: 4, custoUnitario: 12, motivo: 'embalagem da nota', linhaVista: errada, previa: true }, null, ator(gerente));
    expect(previa).toMatchObject({ previa: true, saldo: { antes: 34, depois: 14 } });
    expect(previa.custoMedio.depois).toBeCloseTo(12, 6);
    // 24 × R$ 2 = 4 × R$ 12: o total do item na nota é o mesmo, a conta a pagar não muda — nenhum aviso (MV-8).
    expect(previa.avisos).toEqual([]);
    expect(await linhas(mai)).toHaveLength(2);
    expect(await custo(mai)).toBeCloseTo((10 * 12 + 24 * 2) / 34, 6);

    // A CORREÇÃO, com a senha e a chave.
    const k = chave();
    const corpo = { quantidade: 4, custoUnitario: 12, motivo: 'embalagem da nota', linhaVista: errada, senha: 'senha-gerente', chave: k };
    const r = await s.corrigir(t, errada, corpo, null, ator(gerente));
    expect(r).toMatchObject({ ok: true, previa: false, liberadoPor: 'Ana gerente', saldo: { depois: 14 } });
    expect(await saldo(mai)).toBe(14);
    expect(await custo(mai)).toBeCloseTo(12, 6);
    const ls = await linhas(mai);
    expect(ls).toHaveLength(4);
    expect(ls[2]).toMatchObject({ tipo: 'entrada', q: -24, c: 2, ref_tipo: 'correcao_estorno', corrige_id: errada, autorizado_por: gerente });
    expect(ls[3]).toMatchObject({ tipo: 'entrada', q: 4, c: 12, ref_tipo: 'correcao', corrige_id: errada, autorizado_por: gerente });
    expect(eventos.emit).toHaveBeenCalledWith('estoque.baixado', { tenantId: t });
    const aud = await q(`select acao, entidade_id from audit_log where tenant_id = $1 and acao = 'corrigiu_movimento'`, [t]);
    expect(aud).toEqual([{ acao: 'corrigiu_movimento', entidade_id: errada }]);

    // O valor comprado conta a correção (o estorno e o novo pela raiz): 10 × 12 + 4 × 12 = 168.
    const [compras] = (await db.execute(sql`select sum(m.quantidade * m.custo_unitario)::float8 as v from movimento_estoque m where m.item_id = ${mai} and ${sqlEntradaDeCompra('m')}`)).rows;
    expect(compras.v).toBeCloseTo(168, 6);
    // E a inteligência do estoque (a soma única da DES-R1-01, `sqlSaldoEGiroDaLoja`) conta a correção do mesmo jeito. A janela
    // larga tira o fuso da conta (o `data` do razão é o dia de cada lado).
    const intel: any = await new EstoqueService(db, new AuditoriaService(db)).inteligencia(t, '2000-01-01', '2100-01-01', true, null);
    expect(intel.itens.find((x: any) => x.id === mai)?.comprasValor).toBeCloseTo(168, 6);

    // O REENVIO igual devolve o gravado (nada novo); outro conteúdo na mesma chave é 409; a linha velha também.
    await expect(s.corrigir(t, errada, corpo, null, ator(gerente))).resolves.toMatchObject({ repetido: true, estornoId: r.estornoId, novoId: r.novoId });
    expect(await linhas(mai)).toHaveLength(4);
    await expect(s.corrigir(t, errada, { ...corpo, quantidade: 5 }, null, ator(gerente))).rejects.toMatchObject({ response: { code: 'CORRECAO_JA_LANCADA' } });
    await expect(s.corrigir(t, errada, { ...corpo, quantidade: 5, chave: chave() }, null, ator(gerente))).rejects.toMatchObject({ response: { code: 'LANCAMENTO_MUDOU' } });

    // CORRIGIR DE NOVO aponta a linha viva (o novo) e DESFAZER tira tudo: o saldo volta a 10 e o custo a 12.
    const r2 = await s.corrigir(t, errada, { ...corpo, quantidade: 6, linhaVista: r.novoId, chave: chave() }, null, ator(gerente));
    expect(await saldo(mai)).toBe(16);
    expect(await custo(mai)).toBeCloseTo(12, 6);
    await s.desfazer(t, errada, { motivo: 'nota em dobro', linhaVista: r2.novoId, senha: 'senha-gerente', chave: chave() }, null, ator(gerente));
    expect(await saldo(mai)).toBe(10);
    expect(await custo(mai)).toBeCloseTo(12, 6);
    await expect(
      s.desfazer(t, errada, { motivo: 'de novo', linhaVista: r2.novoId, senha: 'senha-gerente', chave: chave() }, null, ator(gerente)),
    ).rejects.toMatchObject({ response: { code: 'JA_DESFEITO' } });
  });

  it('MV-12: o selo "Entrada fora do custo" na lista de produtos e na linha da gaveta, contra a entrada anterior; some com a correção', async () => {
    const { t, loja, gerente } = await empresa('Selo do custo');
    const outra = await empresa('Selo de outra empresa');
    const s = svc();
    const est = new (EstoqueService as any)(db, { registrar: jest.fn() }, eventos) as EstoqueService;
    const mai = await insumo(t, 'Maionese do selo', 12);
    const ok = await insumo(t, 'Ketchup do selo', 12);
    // A entrada anterior ficou ANTES do período da gaveta (40 dias, registrada e datada): a 1ª do período se compara com ela
    // mesmo assim. O período é pela data operacional (EST-R1-102).
    const quarentaDias = new Date(Date.now() - 40 * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    await mov(t, loja, mai, { tipo: 'entrada', q: 10, custo: 12, ref: 'compra_item', motivo: 'compra', min: 40 * 24 * 60, data: quarentaDias });
    const errada = await mov(t, loja, mai, { tipo: 'entrada', q: 24, custo: 2, ref: 'compra_item', motivo: 'compra', min: 30 });
    await mov(t, loja, ok, { tipo: 'entrada', q: 10, custo: 12, ref: 'compra_item', motivo: 'compra', min: 60 });
    await mov(t, loja, ok, { tipo: 'entrada', q: 10, custo: 13, ref: 'compra_item', motivo: 'compra', min: 30 });
    // Na outra empresa, a mesma entrada fora da faixa: nunca aparece na lista desta.
    const deFora = await insumo(outra.t, 'Maionese de fora', 12);
    await mov(outra.t, outra.loja, deFora, { tipo: 'entrada', q: 10, custo: 12, ref: 'compra_item', motivo: 'compra', min: 60 });
    await mov(outra.t, outra.loja, deFora, { tipo: 'entrada', q: 10, custo: 50, ref: 'compra_item', motivo: 'compra', min: 30 });

    const selo = async (ver = true) =>
      Object.fromEntries(((await est.listItens(t, ver, loja)) as any[]).map((i) => [i.nome, i.custoForaDaFaixa === true]));
    expect(await selo()).toEqual({ 'Ketchup do selo': false, 'Maionese do selo': true });
    expect(await selo(false)).toEqual({ 'Ketchup do selo': false, 'Maionese do selo': false }); // vem do custo: só com valores
    const naGaveta = async () =>
      ((await s.listar(t, { itemId: mai, dias: '7' }, loja, true)).linhas as any[]).find((l) => l.id === errada);
    expect((await naGaveta()).custoForaDaFaixa).toBe(true);
    const semValores = (await s.listar(t, { itemId: mai, dias: '7' }, loja, false)).linhas as any[];
    expect(semValores.find((l) => l.id === errada).custoForaDaFaixa).toBeUndefined();

    // Corrigida a embalagem (4 a R$ 12), a linha viva está na faixa: o selo sai da lista e da gaveta.
    await s.corrigir(t, errada, { quantidade: 4, custoUnitario: 12, motivo: 'embalagem da nota', linhaVista: errada, senha: 'senha-gerente', chave: chave() }, null, ator(gerente));
    expect(await selo()).toEqual({ 'Ketchup do selo': false, 'Maionese do selo': false });
    expect((await naGaveta()).custoForaDaFaixa).toBeUndefined();
  });

  it('o custo do cadastro é preservado: 10 a R$ 5 (planilha) + compra 10 a R$ 7 (custo 6) → custo 9 na compra = custo médio 7', async () => {
    const { t, loja, gerente } = await empresa('Custo do cadastro');
    const s = svc();
    const it = await insumo(t, 'Queijo', 5);
    await mov(t, loja, it, { tipo: 'ajuste', q: 10, ref: 'ajuste', min: 90 }); // a importação por planilha (não pondera)
    const compra = await mov(t, loja, it, { tipo: 'entrada', q: 10, custo: 7, ref: 'compra_item', motivo: 'compra', min: 60 });
    await q(`update item_estoque set custo_medio = 6 where id = $1`, [it]);
    // Sem correção nenhuma, a conta dá o custo de hoje (a prova da MV-7): só a quantidade igual e o custo igual é "nada mudou".
    await expect(s.corrigir(t, compra, { custoUnitario: 7, motivo: 'conferir', linhaVista: compra, previa: true }, null, ator(gerente))).rejects.toThrow(/Nada mudou/);
    const r = await s.corrigir(t, compra, { custoUnitario: 9, motivo: 'preço da nota', linhaVista: compra, senha: 'senha-gerente', chave: chave() }, null, ator(gerente));
    expect(await custo(it)).toBeCloseTo(7, 6);
    // O total do item muda (10 × R$ 7 → 10 × R$ 9): o aviso aponta a conta, que não muda sozinha (MV-8).
    expect(r.avisos).toEqual([expect.stringMatching(/R\$\s?70,00 para R\$\s?90,00.*Financeiro › Contas a pagar/)]);
    // Sem "Ver valores em R$" o aviso não diz valor (a quantidade da mesma compra, 10 → 12).
    const semValores = await s.corrigir(t, compra, { quantidade: 12, motivo: 'xyz', linhaVista: r.novoId, previa: true }, null, ator(gerente, false));
    expect(semValores.avisos.join(' ')).not.toMatch(/R\$/);
    expect(semValores.avisos.join(' ')).toMatch(/Financeiro › Contas a pagar/);
    expect(semValores.custoMedio).toBeUndefined();
    expect(await saldo(it)).toBe(20);
  });

  it('lotes: a saída corrigida devolve ao lote e consome de novo; a entrada tira e devolve no lote dela; desfazer zera', async () => {
    const { t, loja, gerente } = await empresa('Lotes');
    const s = svc();
    const est = new (EstoqueService as any)(db, { registrar: jest.fn() }, eventos) as EstoqueService;
    const it = await insumo(t, 'Presunto', 10);
    const ci = randomUUID();
    const entrada = await mov(t, loja, it, { tipo: 'entrada', q: 24, custo: 10, ref: 'compra_item', refId: ci, motivo: 'compra', min: 60 });
    const lote = (
      await q(`insert into lote (tenant_id, item_id, unidade_id, compra_item_id, quantidade, validade) values ($1, $2, $3, $4, 24, current_date + 30) returning id`, [t, it, loja, ci])
    )[0].id as string;
    // A saída à mão de 4 consome 4 do lote (FEFO).
    const saida = (await est.createMovimento(t, { itemId: it, tipo: 'saida', quantidade: 4 } as any, loja, { colaboradorId: gerente })) as any;
    expect(await saldoDoLote(lote)).toBe(20);
    // Corrigida para 1: os 4 voltam ao lote e 1 sai de novo.
    await s.corrigir(t, saida.id, { quantidade: 1, motivo: 'digitei errado', linhaVista: saida.id, senha: 'senha-gerente', chave: chave() }, null, ator(gerente));
    expect(await saldoDoLote(lote)).toBe(23);
    expect(await saldo(it)).toBe(23);
    // A entrada corrigida de 24 para 4: tira 20 do lote dela (23 → 3); depois para 6: devolve 2 (→ 5); desfeita: zera.
    const r1 = await s.corrigir(t, entrada, { quantidade: 4, motivo: 'eram 4 caixas', linhaVista: entrada, senha: 'senha-gerente', chave: chave() }, null, ator(gerente));
    expect(await saldoDoLote(lote)).toBe(3);
    expect(r1.lote).toMatchObject({ id: lote, diferenca: -20 });
    const r2 = await s.corrigir(t, entrada, { quantidade: 6, motivo: 'eram 6', linhaVista: r1.novoId, senha: 'senha-gerente', chave: chave() }, null, ator(gerente));
    expect(await saldoDoLote(lote)).toBe(5);
    await s.desfazer(t, entrada, { motivo: 'nota de outra loja', linhaVista: r2.novoId, senha: 'senha-gerente', chave: chave() }, null, ator(gerente));
    expect(await saldoDoLote(lote)).toBe(0);
    expect(await saldo(it)).toBe(-1); // a saída de 1 continua: o saldo fica negativo (MV-10), a próxima contagem acerta
  });

  it('a contagem DEPOIS trava a quantidade (MV-6), não o custo; a contagem se corrige pelo contado', async () => {
    const { t, loja, gerente } = await empresa('Contagem depois');
    const s = svc();
    const it = await insumo(t, 'Farinha', 3);
    const entrada = await mov(t, loja, it, { tipo: 'entrada', q: 10, custo: 3, ref: 'compra_item', motivo: 'compra', min: 60 });
    // A contagem: a lista, a execução e o item contado há 20 minutos (8 contra 10 no sistema) com o ajuste de −2.
    const lista = (await q(`insert into contagem_lista (tenant_id, unidade_id, nome) values ($1, $2, 'Semanal') returning id`, [t, loja]))[0].id;
    const exe = (await q(`insert into contagem_execucao (tenant_id, lista_id, status) values ($1, $2, 'concluida') returning id`, [t, lista]))[0].id;
    const ci = (
      await q(`insert into contagem_item (tenant_id, execucao_id, item_id, saldo_sistema, contado, contado_em) values ($1, $2, $3, 10, 8, now() - interval '20 minutes') returning id`, [t, exe, it])
    )[0].id as string;
    const ajuste = await mov(t, loja, it, { tipo: 'ajuste', q: -2, ref: 'contagem_item', refId: ci, motivo: 'contagem', min: 19 });
    // A entrada ANTES da contagem: a quantidade não se corrige (409); o custo sim; desfazer também não.
    await expect(
      s.corrigir(t, entrada, { quantidade: 12, motivo: 'xyz', linhaVista: entrada, previa: true }, null, ator(gerente)),
    ).rejects.toMatchObject({ response: { code: 'CONTAGEM_DEPOIS' } });
    await expect(
      s.desfazer(t, entrada, { motivo: 'xyz', linhaVista: entrada, previa: true }, null, ator(gerente)),
    ).rejects.toMatchObject({ response: { code: 'CONTAGEM_DEPOIS' } });
    await s.corrigir(t, entrada, { custoUnitario: 4, motivo: 'preço da nota', linhaVista: entrada, senha: 'senha-gerente', chave: chave() }, null, ator(gerente));
    expect(await saldo(it)).toBe(8);
    // A ÚLTIMA contagem se corrige pelo contado: 9 no lugar de 8 → o ajuste vira −1 e a linha da contagem guarda 9.
    const r = await s.corrigir(t, ajuste, { contado: 9, motivo: 'contei errado', linhaVista: ajuste, senha: 'senha-gerente', chave: chave() }, null, ator(gerente));
    expect(r).toMatchObject({ antes: { quantidade: -2, contado: 8 }, agora: { quantidade: -1, contado: 9 } });
    expect(await saldo(it)).toBe(9);
    expect(Number((await q(`select contado::float8 as c from contagem_item where id = $1`, [ci]))[0].c)).toBe(9);
    // A contagem pela diferença é 400 (o campo que não cabe nesta espécie nunca é ignorado).
    await expect(
      s.corrigir(t, ajuste, { quantidade: 3, motivo: 'xyz', linhaVista: r.novoId, previa: true }, null, ator(gerente)),
    ).rejects.toMatchObject({ response: { code: 'CAMPO_NAO_CABE' } });
  });

  it('a senha: errada 4 vezes avisa as que restam, a 5ª trava por 10 minutos (MV-4) e nem a certa passa; nada é gravado', async () => {
    const { t, loja, gerente, caixa } = await empresa('Senha');
    const s = svc();
    const it = await insumo(t, 'Óleo');
    const e = await mov(t, loja, it, { tipo: 'entrada', q: 5, min: 10 });
    const corpo = (senha: string) => ({ quantidade: 6, motivo: 'conferência', linhaVista: e, senha, chave: chave() });
    for (const restam of [4, 3, 2, 1])
      await expect(s.corrigir(t, e, corpo('errada'), null, ator(caixa))).rejects.toMatchObject({ response: { code: 'SENHA_ERRADA', details: { restam } } });
    await expect(s.corrigir(t, e, corpo('errada'), null, ator(caixa))).rejects.toMatchObject({ response: { code: 'SENHA_TRAVADA' } });
    await expect(s.corrigir(t, e, corpo('senha-gerente'), null, ator(caixa))).rejects.toMatchObject({ response: { code: 'SENHA_TRAVADA' } });
    // A trava é da PESSOA logada: o gerente segue liberando.
    await s.corrigir(t, e, corpo('senha-gerente'), null, ator(gerente));
    expect(await saldo(it)).toBe(6);
    const erros = await q(`select count(*)::int as n from audit_log where tenant_id = $1 and actor_id = $2 and acao = 'senha_de_correcao_errada'`, [t, caixa]);
    expect(erros[0].n).toBe(5);
  });

  it('a origem que não se corrige (venda), o corpo conferido e a loja do topo', async () => {
    const { t, loja, gerente } = await empresa('Recusas');
    const s = svc();
    const it = await insumo(t, 'Pão');
    const venda = await mov(t, loja, it, { tipo: 'saida', q: 1, ref: 'venda', motivo: 'venda', min: 10 });
    await expect(s.corrigir(t, venda, { quantidade: 2, motivo: 'xyz', linhaVista: venda, previa: true }, null, ator(gerente))).rejects.toMatchObject({
      response: { code: 'ORIGEM_NAO_CORRIGE' },
    });
    await expect(s.corrigir(t, venda, { quantidade: 2, motivo: 'xyz', linhaVista: venda, previa: true, desconto: 1 }, null, ator(gerente))).rejects.toMatchObject({
      response: { code: 'CORPO_INVALIDO' },
    });
    // Sem "Ver valores em R$", o custo não se corrige.
    const e = await mov(t, loja, it, { tipo: 'entrada', q: 5, custo: 2, ref: 'compra_item', motivo: 'compra', min: 5 });
    await expect(s.corrigir(t, e, { custoUnitario: 3, motivo: 'xyz', linhaVista: e, previa: true }, null, ator(gerente, false))).rejects.toThrow(/Ver valores em R\$/);
    // Duas lojas: sem a loja do topo, 400; o lançamento de outra loja não é achado.
    const loja2 = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja 2') returning id`, [t]))[0].id as string;
    await expect(s.corrigir(t, e, { quantidade: 6, motivo: 'xyz', linhaVista: e, previa: true }, null, ator(gerente))).rejects.toMatchObject({
      response: { code: 'LOJA_OBRIGATORIA' },
    });
    await expect(s.corrigir(t, e, { quantidade: 6, motivo: 'xyz', linhaVista: e, previa: true }, loja2, ator(gerente))).rejects.toThrow(/nesta loja/);
    await expect(s.corrigir(t, e, { quantidade: 6, motivo: 'xyz', linhaVista: e, previa: true }, loja, ator(gerente))).resolves.toMatchObject({ previa: true });
  });

  it('a lista: a correção dobrada na linha, o saldo e o custo médio depois de cada linha, as vendas por dia e nada de R$ sem permissão', async () => {
    const { t, loja, gerente } = await empresa('Lista');
    const s = svc();
    const it = await insumo(t, 'Molho', 12);
    const primeira = await mov(t, loja, it, { tipo: 'entrada', q: 10, custo: 12, ref: 'compra_item', motivo: 'compra', min: 120 });
    const errada = await mov(t, loja, it, { tipo: 'entrada', q: 24, custo: 2, ref: 'compra_item', motivo: 'compra', min: 90 });
    await q(`update item_estoque set custo_medio = $2 where id = $1`, [it, (10 * 12 + 24 * 2) / 34]);
    await mov(t, loja, it, { tipo: 'saida', q: 1, ref: 'venda', motivo: 'venda', min: 30 });
    await mov(t, loja, it, { tipo: 'saida', q: 2, ref: 'venda', motivo: 'venda', min: 20 });
    await s.corrigir(t, errada, { quantidade: 4, custoUnitario: 12, motivo: 'embalagem', linhaVista: errada, senha: 'senha-gerente', chave: chave() }, null, ator(gerente));

    const l = await s.listar(t, { itemId: it }, null, true);
    expect(l.saldoAtual).toBe(11);
    expect(l.custoMedioAtual).toBeCloseTo(12, 6);
    expect(l.contagens).toMatchObject({ todas: 3, entradas: 2, saidas: 1, corrigidas: 1 });
    const [vendas, corrigida, antiga] = l.linhas;
    expect(vendas).toMatchObject({ tipo: 'vendas', quantidade: -3, vendas: 2, saldoDepois: 11 });
    expect(corrigida).toMatchObject({
      id: errada,
      quantidade: 4,
      custoUnitario: 12,
      saldoDepois: 14,
      correcao: { estado: 'corrigida', vezes: 1, antes: { quantidade: 24, custoUnitario: 2 }, motivo: 'embalagem', liberadoPor: 'Ana gerente' },
      acoes: { corrigir: true, desfazer: true },
    });
    expect(corrigida.custoMedioDepois).toBeCloseTo(12, 6);
    expect(antiga).toMatchObject({ id: primeira, saldoDepois: 10, correcao: null });
    expect(antiga.custoMedioDepois).toBeCloseTo(12, 6);
    // Só as entradas, e a página de 1 com o cursor.
    const p1 = await s.listar(t, { itemId: it, tipo: 'entradas', limite: '1' }, null, true);
    expect(p1.linhas.map((x: any) => x.id)).toEqual([errada]);
    const p2 = await s.listar(t, { itemId: it, tipo: 'entradas', limite: '1', antesDe: p1.proximo! }, null, true);
    expect(p2.linhas.map((x: any) => x.id)).toEqual([primeira]);
    expect(p2.proximo).toBeNull();
    // Sem "Ver valores em R$": nenhum custo em lugar nenhum da resposta.
    const sem = await s.listar(t, { itemId: it }, null, false);
    expect(JSON.stringify(sem)).not.toMatch(/"custo/);
  });

  it('a nuvem refaz o custo quando as linhas da correção SOBEM da loja', async () => {
    const { t, loja } = await empresa('Sync');
    const it = await insumo(t, 'Bacon', 12);
    await mov(t, loja, it, { tipo: 'entrada', q: 10, custo: 12, ref: 'compra_item', motivo: 'compra', min: 60 });
    const errada = await mov(t, loja, it, { tipo: 'entrada', q: 24, custo: 2, ref: 'compra_item', motivo: 'compra', min: 30 });
    await q(`update item_estoque set custo_medio = $2 where id = $1`, [it, (10 * 12 + 24 * 2) / 34]);
    // As duas linhas como o push as grava (a loja corrigiu; o custo da nuvem ainda é o velho).
    const e = randomUUID();
    const n = randomUUID();
    await q(
      `insert into movimento_estoque (id, tenant_id, unidade_id, item_id, tipo, quantidade, custo_unitario, motivo, ref_tipo, ref_id, corrige_id, created_at)
       values ($1, $3, $4, $5, 'entrada', -24, 2, 'embalagem', 'correcao_estorno', $6, $6, clock_timestamp()),
              ($2, $3, $4, $5, 'entrada', 4, 12, 'embalagem', 'correcao', $6, $6, clock_timestamp() + interval '1 microsecond')`,
      [e, n, t, loja, it, errada],
    );
    const c = await pool.connect();
    try {
      await c.query('begin');
      const tx = drizzle(c as any, { schema });
      const grupos = await refazerCustoDasCorrecoesQueSubiram(tx, t, [
        { id: e, item_id: it, unidade_id: loja, corrige_id: errada },
        { id: n, item_id: it, unidade_id: loja, corrige_id: errada },
      ]);
      await c.query('commit');
      expect(grupos).toBe(1);
    } finally {
      c.release();
    }
    expect(await custo(it)).toBeCloseTo(12, 6);
  });

  // ------------------------------------------------------------- M1b: o recebimento inteiro e a contagem que bateu ----------

  const titulos = async (t: string, origemId: string) =>
    Number((await q(`select count(*)::int as n from titulo_financeiro where tenant_id = $1 and origem_id = $2 and status <> 'cancelado'`, [t, origemId]))[0].n);
  const lotesDo = async (item: string) =>
    q(
      `select l.id, (l.quantidade - coalesce((select sum(ml.quantidade) from movimento_lote ml where ml.lote_id = l.id), 0))::float8 as s
         from lote l where l.item_id = $1 order by l.created_at, l.id`,
      [item],
    );

  it('MV-9: desfazer o pedido recebido inteiro (prévia, senha, reenvio) e receber de novo NA CADEIA, sem conta nova', async () => {
    const { t, loja, gerente } = await empresa('Pedido inteiro');
    const s = svc();
    const compras = new ComprasService(db, eventos as any, new AuditoriaService(db));
    const forn = (await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Atacado de teste') returning id`, [t]))[0].id as string;
    const mai = await insumo(t, 'Maionese', 12);
    const fanta = await insumo(t, 'Fanta');
    await mov(t, loja, mai, { tipo: 'entrada', q: 10, custo: 12, min: 120 });
    const lista = (await q(`insert into compra_lista (tenant_id, unidade_id, nome, fornecedor_id) values ($1, $2, 'Compras da semana', $3) returning id`, [t, loja, forn]))[0]
      .id as string;
    const linha = async (item: string, qtd: number, c: number) =>
      (await q(`insert into compra_item (tenant_id, lista_id, item_id, quantidade, custo_unitario) values ($1, $2, $3, $4, $5) returning id`, [t, lista, item, qtd, c]))[0]
        .id as string;
    const lm = await linha(mai, 24, 2);
    const lf = await linha(fanta, 5, 3);
    await compras.receber(
      t,
      lista,
      gerente,
      { itens: [{ compraItemId: lm, qtdRecebida: 24, validade: '2027-01-31' }, { compraItemId: lf, qtdRecebida: 5 }] } as any,
      loja,
    );
    expect(await saldo(mai)).toBe(34);
    expect(await titulos(t, lista)).toBe(1);
    const [loteVelho] = await lotesDo(mai);
    expect(loteVelho.s).toBe(24);

    // A PRÉVIA: cada item com o saldo de antes e de depois; a conta não muda; nada gravado.
    const doc = { tipo: 'pedido' as const, id: lista };
    const previa = await s.desfazerRecebimento(t, doc, { motivo: 'embalagem errada', previa: true }, null, ator(gerente));
    expect(previa).toMatchObject({ ok: true, previa: true, documento: { tipo: 'pedido', id: lista, nome: 'Compras da semana' } });
    expect(previa.itens).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: mai, nome: 'Maionese', quantidade: 24, saldo: { antes: 34, depois: 10 } }),
        expect.objectContaining({ id: fanta, quantidade: 5, saldo: { antes: 5, depois: 0 } }),
      ]),
    );
    expect(previa.avisos.join(' ')).toMatch(/Contas a pagar/);
    expect((await q(`select status from compra_lista where id = $1`, [lista]))[0].status).toBe('recebida');
    expect(await saldo(mai)).toBe(34);

    // Sem senha: recusa (MV-3). Com a senha e a chave: desfaz.
    await expect(s.desfazerRecebimento(t, doc, { motivo: 'embalagem errada', chave: chave() }, null, ator(gerente))).rejects.toMatchObject({ status: 400 });
    const k = chave();
    const corpo = { motivo: 'embalagem errada', senha: 'senha-gerente', chave: k };
    const r = await s.desfazerRecebimento(t, doc, corpo, null, ator(gerente));
    expect(r).toMatchObject({ ok: true, previa: false, liberadoPor: 'Ana gerente' });
    expect(await saldo(mai)).toBe(10);
    expect(await saldo(fanta)).toBe(0);
    expect(await custo(mai)).toBeCloseTo(12, 6);
    expect((await lotesDo(mai))[0].s).toBe(0); // o lote desta nota zera
    const [l] = await q(`select status, recebida_em from compra_lista where id = $1`, [lista]);
    expect(l).toMatchObject({ status: 'aberta', recebida_em: null });
    expect((await q(`select qtd_recebida, validade, custo_unitario::float8 as c from compra_item where id = $1`, [lm]))[0]).toMatchObject({ qtd_recebida: null, validade: null, c: 2 });
    expect(await titulos(t, lista)).toBe(1); // a conta não muda (MV-9)
    expect((await q(`select acao from audit_log where tenant_id = $1 and acao = 'desfez_recebimento'`, [t])).length).toBe(1);

    // O reenvio igual devolve "repetido"; outra chave: o pedido não está mais recebido.
    await expect(s.desfazerRecebimento(t, doc, corpo, null, ator(gerente))).resolves.toMatchObject({ repetido: true });
    await expect(s.desfazerRecebimento(t, doc, { ...corpo, chave: chave() }, null, ator(gerente))).rejects.toMatchObject({ response: { code: 'NAO_RECEBIDO' } });
    expect(await saldo(mai)).toBe(10);

    // RECEBER DE NOVO, conferindo item a item: 4 caixas a R$ 12. Entra na cadeia da raiz (estorno → novo), sem bater no índice
    // único, com o custo refeito e SEM conta nova.
    const r2: any = await compras.receber(
      t,
      lista,
      gerente,
      { itens: [{ compraItemId: lm, qtdRecebida: 4, custoUnitario: 12, validade: '2027-02-28' }, { compraItemId: lf, qtdRecebida: 5 }] } as any,
      loja,
    );
    expect(r2).toMatchObject({ ok: true, contaMantida: true, contasAPagar: 0 });
    expect(await saldo(mai)).toBe(14);
    expect(await custo(mai)).toBeCloseTo(12, 6);
    expect(await titulos(t, lista)).toBe(1);
    const ls = await linhas(mai);
    expect(ls.map((x: any) => [x.ref_tipo, x.q])).toEqual([
      [null, 10],
      ['compra_item', 24],
      ['correcao_estorno', -24],
      ['correcao', 4],
    ]);
    // O lote novo é o da nova leitura; o velho fica zerado.
    const lotes = await lotesDo(mai);
    expect(lotes.map((x: any) => x.s)).toEqual([0, 4]);

    // A correção seguinte cai no lote NOVO (a linha viva é o novo da cadeia).
    const raiz = ls[1].id;
    await s.corrigir(t, raiz, { quantidade: 5, motivo: 'uma caixa a mais', linhaVista: ls[3].id, senha: 'senha-gerente', chave: chave() }, null, ator(gerente));
    expect(await saldo(mai)).toBe(15);
    expect((await lotesDo(mai)).map((x: any) => x.s)).toEqual([0, 5]);
  });

  it('MV-9 na nota avulsa: desfazer volta ao rascunho e confirmar de novo entra na cadeia; a contagem depois recusa o desfazer inteiro', async () => {
    const { t, loja, gerente } = await empresa('Nota avulsa');
    const s = svc();
    const auditoria = new AuditoriaService(db);
    const notas = new RecebimentoService(db, auditoria, eventos as any);
    const forn = (await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Laticínio de teste') returning id`, [t]))[0].id as string;
    const queijo = await insumo(t, 'Queijo');
    const presunto = await insumo(t, 'Presunto');
    const nota = async (item: string, qtd: number, c: number) => {
      const rec: any = await notas.create(t, { fornecedorId: forn, notaRef: '1832', itens: [{ itemId: item, qtdRecebida: qtd, custoUnitario: c }] } as any, loja);
      await notas.confirmar(t, gerente, 'gerente', rec.id, loja);
      return rec.id as string;
    };
    const n1 = await nota(queijo, 6, 5);
    expect(await saldo(queijo)).toBe(6);
    const doc = { tipo: 'nota' as const, id: n1 };
    const r = await s.desfazerRecebimento(t, doc, { motivo: 'nota lançada em dobro', senha: 'senha-gerente', chave: chave() }, null, ator(gerente));
    expect(r.documento).toMatchObject({ tipo: 'nota', nome: 'NF 1832' });
    expect(await saldo(queijo)).toBe(0);
    expect((await q(`select status from recebimento where id = $1`, [n1]))[0].status).toBe('aberto');
    expect(await titulos(t, n1)).toBe(1);
    await notas.confirmar(t, gerente, 'gerente', n1, loja);
    expect(await saldo(queijo)).toBe(6);
    expect(await titulos(t, n1)).toBe(1);
    expect((await linhas(queijo)).map((x: any) => x.ref_tipo)).toEqual(['recebimento_item', 'correcao_estorno', 'correcao']);

    // CONTADO DEPOIS (MV-6): o recebimento inteiro não se desfaz; nada é gravado.
    const n2 = await nota(presunto, 3, 9);
    await mov(t, loja, presunto, { tipo: 'ajuste', q: -1, ref: 'saldo_contado', min: -1 });
    await expect(
      s.desfazerRecebimento(t, { tipo: 'nota', id: n2 }, { motivo: 'nota errada', senha: 'senha-gerente', chave: chave() }, null, ator(gerente)),
    ).rejects.toMatchObject({ response: { code: 'CONTAGEM_DEPOIS' } });
    expect(await saldo(presunto)).toBe(2);
    expect((await q(`select status from recebimento where id = $1`, [n2]))[0].status).toBe('conferido');
  });

  it('contagem: o item que BATEU (sem lançamento) se corrige pelo contado; o que teve ajuste vai pela cadeia', async () => {
    const { t, loja, gerente } = await empresa('Contagem por item');
    const s = svc();
    const cebola = await insumo(t, 'Cebola');
    const tomate = await insumo(t, 'Tomate');
    await mov(t, loja, cebola, { tipo: 'entrada', q: 8, min: 90 });
    await mov(t, loja, tomate, { tipo: 'entrada', q: 5, min: 90 });
    const lista = (await q(`insert into contagem_lista (tenant_id, unidade_id, nome) values ($1, $2, 'Semanal') returning id`, [t, loja]))[0].id;
    const exec = (await q(`insert into contagem_execucao (tenant_id, lista_id, status) values ($1, $2, 'concluida') returning id`, [t, lista]))[0].id;
    const itemDaContagem = async (item: string, contado: number) =>
      (
        await q(
          `insert into contagem_item (tenant_id, execucao_id, item_id, saldo_sistema, contado, contado_em) values ($1, $2, $3, $4, $4, now() - interval '30 minutes') returning id`,
          [t, exec, item, contado],
        )
      )[0].id as string;
    const ciCebola = await itemDaContagem(cebola, 8); // bateu: nenhum lançamento
    const ciTomate = await itemDaContagem(tomate, 5);

    // A cebola contada era 7 (não 8): o ajuste de −1 nasce agora, ligado ao item da contagem.
    const corpo = { contado: 7, motivo: 'contei errado', linhaVista: ciCebola, senha: 'senha-gerente', chave: chave() };
    const previa = await s.corrigirItemDaContagem(t, ciCebola, { ...corpo, previa: true, senha: undefined, chave: undefined }, null, ator(gerente));
    expect(previa).toMatchObject({ previa: true, antes: { quantidade: 0, contado: 8 }, agora: { quantidade: -1, contado: 7 }, saldo: { antes: 8, depois: 7 } });
    expect(await saldo(cebola)).toBe(8);
    const r = await s.corrigirItemDaContagem(t, ciCebola, corpo, null, ator(gerente));
    expect(r).toMatchObject({ ok: true, liberadoPor: 'Ana gerente', saldo: { depois: 7 } });
    expect(await saldo(cebola)).toBe(7);
    expect((await q(`select contado::float8 as c from contagem_item where id = $1`, [ciCebola]))[0].c).toBe(7);
    await expect(s.corrigirItemDaContagem(t, ciCebola, corpo, null, ator(gerente))).resolves.toMatchObject({ repetido: true });
    expect(await saldo(cebola)).toBe(7);
    // Depois disso o item TEM lançamento: a próxima correção vai pela cadeia dele (linha viva = o ajuste).
    await expect(s.corrigirItemDaContagem(t, ciCebola, { ...corpo, contado: 6, chave: chave() }, null, ator(gerente))).rejects.toMatchObject({
      response: { code: 'LANCAMENTO_MUDOU' },
    });
    await s.corrigirItemDaContagem(t, ciCebola, { ...corpo, contado: 6, linhaVista: r.novoId, chave: chave() }, null, ator(gerente));
    expect(await saldo(cebola)).toBe(6);

    // O tomate: contado depois (MV-6) trava.
    await mov(t, loja, tomate, { tipo: 'ajuste', q: 0, ref: 'saldo_contado', min: 1 });
    await expect(
      s.corrigirItemDaContagem(t, ciTomate, { contado: 4, motivo: 'contei errado', linhaVista: ciTomate, senha: 'senha-gerente', chave: chave() }, null, ator(gerente)),
    ).rejects.toMatchObject({ response: { code: 'CONTAGEM_DEPOIS' } });
    expect(await saldo(tomate)).toBe(5);
  });

  it('M3 · o documento (pedido): cada item com a linha da gaveta, o selo MV-12, a correção, a contagem depois e o recebimento inteiro', async () => {
    const { t, loja, gerente } = await empresa('Documento pedido');
    const s = svc();
    const compras = new ComprasService(db, eventos as any, new AuditoriaService(db));
    const forn = (await q(`insert into fornecedor (tenant_id, nome) values ($1, 'Atacado do documento') returning id`, [t]))[0].id as string;
    const mai = await insumo(t, 'Maionese', 12);
    const fanta = await insumo(t, 'Fanta');
    await q(`insert into item_conversao (tenant_id, item_id, unidade_de, fator, unidade_para) values ($1, $2, 'caixa', 6, 'un')`, [t, mai]);
    await mov(t, loja, mai, { tipo: 'entrada', q: 10, custo: 12, min: 120 });
    const lista = (await q(`insert into compra_lista (tenant_id, unidade_id, nome, fornecedor_id) values ($1, $2, 'Compras de sexta', $3) returning id`, [t, loja, forn]))[0]
      .id as string;
    const linha = async (item: string, qtd: number, c: number) =>
      (await q(`insert into compra_item (tenant_id, lista_id, item_id, quantidade, custo_unitario) values ($1, $2, $3, $4, $5) returning id`, [t, lista, item, qtd, c]))[0]
        .id as string;
    const lm = await linha(mai, 24, 2);
    const lf = await linha(fanta, 5, 3);
    await compras.receber(t, lista, gerente, { itens: [{ compraItemId: lm, qtdRecebida: 24, validade: '2027-01-31' }, { compraItemId: lf, qtdRecebida: 5 }] } as any, loja);

    const doc: any = await s.lancamentosDoDocumento(t, { tipo: 'pedido', id: lista }, null, true);
    expect(doc.documento).toMatchObject({ tipo: 'pedido', id: lista, nome: 'Compras de sexta', situacao: 'recebido', fornecedor: 'Atacado do documento' });
    expect(doc.desfazerTudo).toEqual({ corrigir: false, desfazer: true, soCusto: false });
    const im = doc.itens.find((i: any) => i.id === lm);
    const ifa = doc.itens.find((i: any) => i.id === lf);
    expect(im.produto).toMatchObject({ id: mai, nome: 'Maionese', unidade: 'unidade', conversoes: [{ unidadeDe: 'caixa', fator: 6, unidadePara: 'unidade' }] }); // a unidade da LISTA, como a lista de produtos (`unidadeLista`)
    expect(im).toMatchObject({ esperado: 24, recebido: 24 });
    expect(im.linha).toMatchObject({
      tipo: 'entrada',
      origem: 'compra_item',
      quantidade: 24,
      custoUnitario: 2,
      custoForaDaFaixa: true, // R$ 2 contra a entrada anterior de R$ 12 (MV-12)
      documento: 'Pedido "Compras de sexta" · Atacado do documento',
      correcao: null,
      acoes: { corrigir: true, desfazer: true, soCusto: false },
    });
    expect(im.linha.linhaViva).toBe(im.linha.id);
    expect(ifa.linha.custoForaDaFaixa).toBeUndefined(); // a 1ª entrada da Fanta não tem com o que comparar

    // Sem "Ver valores em R$": nenhum valor em R$ e nenhum selo.
    const semR$: any = await s.lancamentosDoDocumento(t, { tipo: 'pedido', id: lista }, null, false);
    const imSem = semR$.itens.find((i: any) => i.id === lm).linha;
    expect(imSem.custoUnitario).toBeUndefined();
    expect(imSem.custoForaDaFaixa).toBeUndefined();

    // A correção pela linha vista: 4 caixas a R$ 12 → a linha vem corrigida, sem o selo.
    await s.corrigir(t, im.linha.id, { quantidade: 4, custoUnitario: 12, motivo: 'A nota veio em outra embalagem', linhaVista: im.linha.linhaViva, senha: 'senha-gerente', chave: chave() }, null, ator(gerente));
    const depoisDaCorrecao: any = await s.lancamentosDoDocumento(t, { tipo: 'pedido', id: lista }, null, true);
    const imC = depoisDaCorrecao.itens.find((i: any) => i.id === lm).linha;
    expect(imC).toMatchObject({ quantidade: 4, custoUnitario: 12, correcao: { estado: 'corrigida', vezes: 1, antes: { quantidade: 24, custoUnitario: 2 }, liberadoPor: 'Ana gerente' } });
    expect(imC.custoForaDaFaixa).toBeUndefined();
    expect(imC.linhaViva).not.toBe(imC.id);

    // CONTAGEM DEPOIS (MV-6): a quantidade trava (o custo da nota ainda se corrige) e o recebimento inteiro não se desfaz.
    await mov(t, loja, fanta, { tipo: 'ajuste', q: 0, ref: 'saldo_contado', min: -1 });
    const comContagem: any = await s.lancamentosDoDocumento(t, { tipo: 'pedido', id: lista }, null, true);
    expect(comContagem.itens.find((i: any) => i.id === lf).linha.acoes).toMatchObject({ corrigir: true, desfazer: false, soCusto: true });
    expect(comContagem.itens.find((i: any) => i.id === lm).linha.acoes).toMatchObject({ corrigir: true, desfazer: true });
    expect(comContagem.desfazerTudo).toMatchObject({ desfazer: false, bloqueio: expect.stringMatching(/Houve contagem de "Fanta"/) });

    // O tipo e o id conferidos; o documento de outra empresa não existe.
    await expect(s.lancamentosDoDocumento(t, { tipo: 'venda', id: lista }, null, true)).rejects.toMatchObject({ status: 400 });
    await expect(s.lancamentosDoDocumento(t, { tipo: 'pedido', id: 'x' }, null, true)).rejects.toMatchObject({ status: 404 });
    const outra = await empresa('Outra empresa');
    await expect(s.lancamentosDoDocumento(outra.t, { tipo: 'pedido', id: lista }, null, true)).rejects.toMatchObject({ status: 404 });

    // Duas lojas: sem a loja do topo, 400; com a outra loja, o pedido desta não existe.
    const loja2 = (await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja 2') returning id`, [t]))[0].id as string;
    await expect(s.lancamentosDoDocumento(t, { tipo: 'pedido', id: lista }, null, true)).rejects.toMatchObject({ response: { code: 'LOJA_OBRIGATORIA' } });
    await expect(s.lancamentosDoDocumento(t, { tipo: 'pedido', id: lista }, loja2, true)).rejects.toMatchObject({ status: 404 });
    await expect(s.lancamentosDoDocumento(t, { tipo: 'pedido', id: lista }, loja, true)).resolves.toMatchObject({ documento: { id: lista } });
  });

  it('M3 · o documento (contagem): o item que bateu, o ajustado, o não contado, o sem ajuste, a recontagem, a aberta e a contagem depois', async () => {
    const { t, loja, gerente } = await empresa('Documento contagem');
    const s = svc();
    const cebola = await insumo(t, 'Cebola');
    const tomate = await insumo(t, 'Tomate');
    const alface = await insumo(t, 'Alface');
    const batata = await insumo(t, 'Batata');
    const limao = await insumo(t, 'Limão');
    for (const [i, n] of [[cebola, 8], [tomate, 5], [alface, 2], [batata, 5], [limao, 4]] as [string, number][]) await mov(t, loja, i, { tipo: 'entrada', q: n, min: 90 });
    const lista = (await q(`insert into contagem_lista (tenant_id, unidade_id, nome) values ($1, $2, 'Hortifrúti') returning id`, [t, loja]))[0].id;
    const exec = (await q(`insert into contagem_execucao (tenant_id, lista_id, status) values ($1, $2, 'concluida') returning id`, [t, lista]))[0].id as string;
    const item = async (i: string, saldoSistema: number, contado: number | null, recontar: string | null = null) =>
      (
        await q(
          `insert into contagem_item (tenant_id, execucao_id, item_id, saldo_sistema, contado, contado_em, recontar_motivo)
           values ($1, $2, $3, $4, $5, case when $5::numeric is null then null else now() - interval '30 minutes' end, $6) returning id`,
          [t, exec, i, saldoSistema, contado, recontar],
        )
      )[0].id as string;
    const ciCebola = await item(cebola, 8, 8); // bateu
    const ciTomate = await item(tomate, 5, 4); // ajustou −1
    const raizTomate = await mov(t, loja, tomate, { tipo: 'ajuste', q: -1, ref: 'contagem_item', refId: ciTomate, min: 30 });
    const ciAlface = await item(alface, 2, null); // não contado
    const ciBatata = await item(batata, 5, 3); // registrado sem ajustar o estoque (sem lançamento, razão 5 ≠ 3)
    const ciLimao = await item(limao, 4, 1, 'contado muito abaixo'); // pediu recontagem

    const doc: any = await s.lancamentosDoDocumento(t, { tipo: 'contagem', id: exec }, null, true);
    expect(doc.documento).toMatchObject({ tipo: 'contagem', nome: 'Hortifrúti', situacao: 'concluida' });
    expect(doc.desfazerTudo).toBeUndefined();
    const de = (ci: string) => doc.itens.find((i: any) => i.id === ci);
    expect(de(ciCebola)).toMatchObject({ esperado: 8, contado: 8 });
    expect(de(ciCebola).linha).toMatchObject({
      id: ciCebola,
      semLancamento: true,
      linhaViva: ciCebola,
      quantidade: 0,
      contado: 8,
      documento: 'Contagem "Hortifrúti"',
      acoes: { corrigir: true, desfazer: false, soCusto: false },
    });
    expect(de(ciTomate).linha).toMatchObject({ id: raizTomate, linhaViva: raizTomate, quantidade: -1, contado: 4, origem: 'contagem_item', acoes: { corrigir: true, desfazer: true } });
    expect(de(ciTomate).linha.semLancamento).toBeUndefined();
    expect(de(ciAlface).linha).toBeNull();
    expect(de(ciBatata).linha.acoes).toMatchObject({ corrigir: false, bloqueio: expect.stringMatching(/sem ajustar o estoque/) });
    expect(de(ciLimao).linha.acoes).toMatchObject({ corrigir: false, bloqueio: expect.stringMatching(/recontagem/) });

    // A leitura promete o que o envio aceita: o item que bateu se corrige pela rota da contagem com a linha vista da leitura.
    await s.corrigirItemDaContagem(t, ciCebola, { contado: 7, motivo: 'contei errado', linhaVista: de(ciCebola).linha.linhaViva, senha: 'senha-gerente', chave: chave() }, null, ator(gerente));
    expect(await saldo(cebola)).toBe(7);
    const depois: any = await s.lancamentosDoDocumento(t, { tipo: 'contagem', id: exec }, null, true);
    const cebolaDepois = depois.itens.find((i: any) => i.id === ciCebola).linha;
    expect(cebolaDepois).toMatchObject({ quantidade: -1, contado: 7, acoes: { corrigir: true, desfazer: true } });
    expect(cebolaDepois.semLancamento).toBeUndefined();

    // CONTAGEM DEPOIS (MV-6): trava a cebola (agora com ajuste) e o tomate.
    await mov(t, loja, cebola, { tipo: 'ajuste', q: 0, ref: 'saldo_contado', min: -1 });
    await mov(t, loja, tomate, { tipo: 'ajuste', q: 0, ref: 'saldo_contado', min: -1 });
    const travada: any = await s.lancamentosDoDocumento(t, { tipo: 'contagem', id: exec }, null, true);
    for (const ci of [ciCebola, ciTomate])
      expect(travada.itens.find((i: any) => i.id === ci).linha.acoes).toMatchObject({ corrigir: false, desfazer: false, bloqueio: expect.stringMatching(/Houve contagem/) });

    // A contagem ABERTA: o item que bateu se corrige na própria contagem (a recusa de `corrigirContagemQueBateu`).
    const exec2 = (await q(`insert into contagem_execucao (tenant_id, lista_id, status) values ($1, $2, 'aberta') returning id`, [t, lista]))[0].id as string;
    const ciAberta = (
      await q(`insert into contagem_item (tenant_id, execucao_id, item_id, saldo_sistema, contado, contado_em) values ($1, $2, $3, 2, 2, now()) returning id`, [t, exec2, alface])
    )[0].id as string;
    const aberta: any = await s.lancamentosDoDocumento(t, { tipo: 'contagem', id: exec2 }, null, true);
    expect(aberta.documento.situacao).toBe('aberta');
    expect(aberta.itens.find((i: any) => i.id === ciAberta).linha.acoes).toMatchObject({ corrigir: false, bloqueio: expect.stringMatching(/ainda está aberta/) });
  });
});
