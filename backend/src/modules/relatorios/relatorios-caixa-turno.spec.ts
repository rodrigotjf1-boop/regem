import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { somarPorFormaDoCaixa } from '../../common/forma-do-caixa';
import { paraCentavos, paraReais, somarCentavos } from '../../util/dinheiro';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { RelatoriosService } from './relatorios.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DE RELATÓRIOS, RODADA 1 (07/12/2026), frente B — caixa e turno, contra Postgres (TEST_PG_URL):
//  · REL-R1-02: o cupom do turno (por forma e a composição) e a lista de turnos davam R$ 100 para o Pix vendido e estornado no
//    mesmo turno; o fechamento dava R$ 0. Agora os dois leem a MESMA apuração (`common/apuracao-do-caixa.ts`).
//  · REL-R1-08: Operações de caixa contava o cancelamento no dia em que a comanda foi CRIADA; Vendas, no dia do cancelamento.
//  · REL-R1-09: a faixa de horário de Operações de caixa comparava a DATA do lançamento — a sangria das 08h30 entrava na faixa
//    das 19h às 20h.
//  · D1 (decisão do dono): o turno que vira a meia-noite é do dia em que ABRIU — na lista de turnos e no cupom.
// Tudo com a sessão do banco em três fusos: a nuvem é UTC, a loja usa o fuso da máquina.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe.each(['UTC', 'America/Sao_Paulo', 'Asia/Tokyo']) : describe.skip.each(['UTC']);
if (!URL_PG) console.warn('relatorios-caixa-turno.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const br = (relogio: string) => `${relogio}-03`; // horário de Brasília (sem horário de verão em 2026)
const diaInteiro = (dia: string): [string, string] => [`${dia} 00:00:00`, `${dia} 23:59:59`]; // o que a tela manda sem faixa

descrever('relatórios do caixa e do turno (sessão do banco em %s)', (fusoDaSessao) => {
  const pool = new Pool({ connectionString: URL_PG, options: `-c timezone=${fusoDaSessao}`, max: 4 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const relatorios = new RelatoriosService(db, { custoEfetivoMapa: async () => ({}) } as any);
  const auditoria = { registrar: async () => undefined } as any;
  const producao = { imprimirCupomCaixa: async () => ({ enfileirados: 0, aviso: null }) } as any;
  const financeiro = new FinanceiroService(db, auditoria, producao);
  const empresas: string[] = [];

  async function empresa(nome: string) {
    const [{ id }] = await q(`insert into empresa (nome) values ($1) returning id`, [`${nome} (${fusoDaSessao})`]);
    empresas.push(id);
    const [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja do caixa') returning id`, [id]);
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Caixa', 'execucao') returning id`, [id]);
    const [{ id: operador }] = await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, 'Operadora do caixa', $2) returning id`, [id, funcao]);
    return { t: id as string, loja: loja as string, operador: operador as string };
  }
  const sessao = async (t: string, loja: string, operador: string, o: { status?: string; abertura?: number; abertaEm?: string; fechadaEm?: string | null }) =>
    (
      await q(
        `insert into caixa_sessao (tenant_id, unidade_id, origem, status, valor_abertura, aberta_em, aberta_por_id, fechada_em)
         values ($1, $2, 'pdv', $3, $4, coalesce($5::timestamptz, now() - interval '1 hour'), $6, $7::timestamptz) returning id`,
        [t, loja, o.status ?? 'aberta', o.abertura ?? 0, o.abertaEm ?? null, operador, o.fechadaEm ?? null],
      )
    )[0].id as string;
  const comanda = async (t: string, loja: string, total: number, o: { taxa?: number; status?: string; forma?: string; criadaEm?: string; canceladaEm?: string } = {}) =>
    (
      await q(
        `insert into comanda (tenant_id, unidade_id, status, total, forma, taxa_servico_pct, aberta_em, created_at, fechada_em, cancelada_em)
         values ($1, $2, $3, $4, $5, $6, coalesce($7::timestamptz, now()), coalesce($7::timestamptz, now()),
                 case when $3 = 'fechada' then coalesce($7::timestamptz, now()) end, $8::timestamptz) returning id`,
        [t, loja, o.status ?? 'fechada', total, o.forma ?? 'dinheiro', o.taxa ?? 0, o.criadaEm ?? null, o.canceladaEm ?? null],
      )
    )[0].id as string;
  /** Um lançamento de caixa como os serviços gravam (o estorno: a saída com a MESMA forma e `estorno_de`, como `estornarLancamentos`). */
  const lancar = async (
    t: string,
    loja: string,
    l: { sessao: string | null; tipo: 'entrada' | 'saida'; valor: number; forma: string; categoria: string; comanda?: string | null; estornoDe?: string; em?: string; data?: string },
  ) =>
    (
      await q(
        `insert into lancamento_caixa (tenant_id, unidade_id, sessao_id, tipo, valor, forma, categoria, comanda_id, estorno_de, created_at, data)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, coalesce($10::timestamptz, now()), coalesce($11::date, current_date)) returning id`,
        [t, loja, l.sessao, l.tipo, l.valor, l.forma, l.categoria, l.comanda ?? null, l.estornoDe ?? null, l.em ?? null, l.data ?? null],
      )
    )[0].id as string;
  /** A conta do fechamento ANTES desta mudança, copiada literalmente — a prova de que o fechamento não mudou de resultado. */
  async function esperadoComoAntes(sessaoId: string, abertura: number) {
    const rf = await q(
      `select coalesce(forma,'dinheiro') as forma, coalesce(sum(case when tipo='entrada' then valor else -valor end),0) as mov
         from lancamento_caixa where sessao_id = $1 group by coalesce(forma,'dinheiro')`,
      [sessaoId],
    );
    const crus: Record<string, number> = {};
    for (const x of rf) crus[x.forma] = paraCentavos(x.mov);
    const esp = somarPorFormaDoCaixa(crus);
    esp['dinheiro'] = somarCentavos(esp['dinheiro'] ?? 0, paraCentavos(abertura));
    return Object.fromEntries(Object.entries(esp).map(([f, c]) => [f, paraReais(c)]));
  }
  const formasDoCupom = (cupom: any) =>
    Object.fromEntries((cupom.porForma as any[]).map((f) => [f.chave, { vendas: f.vendas, estornos: f.estornos, outrasSaidas: f.outrasSaidas, total: f.total, qtd: f.qtd, qtdEstornos: f.qtdEstornos }]));

  afterAll(async () => {
    for (const id of empresas) {
      for (const tabela of ['ocorrencia', 'tipo_ocorrencia', 'lancamento_caixa', 'caixa_sessao', 'comanda', 'colaborador', 'funcao', 'unidade'])
        await q(`delete from ${tabela} where tenant_id = $1`, [id]).catch(() => undefined);
      await q(`delete from empresa where id = $1`, [id]).catch(() => undefined);
    }
    await pool.end();
  });

  it('a sessão do banco está no fuso pedido', async () => {
    expect((await q(`show timezone`))[0].TimeZone).toBe(fusoDaSessao);
  });

  it('REL-R1-02: Pix de R$ 100 estornado no mesmo turno dá R$ 0,00 por forma e na composição — o mesmo líquido do fechamento', async () => {
    const { t, loja, operador } = await empresa('REL-R1-02 cupom do turno');
    const s = await sessao(t, loja, operador, { abertura: 50 });
    // O Pix de R$ 100 e o estorno dele, no mesmo turno (o cancelamento da venda grava a saída com a mesma forma).
    const c1 = await comanda(t, loja, 100, { status: 'cancelada', forma: 'Pix' });
    const venda = await lancar(t, loja, { sessao: s, tipo: 'entrada', valor: 100, forma: 'Pix', categoria: 'venda', comanda: c1 });
    await lancar(t, loja, { sessao: s, tipo: 'saida', valor: 100, forma: 'Pix', categoria: 'estorno', comanda: c1, estornoDe: venda });
    // Uma venda com 10% de serviço (R$ 30 de venda + R$ 3 de gorjeta), em "Dinheiro" como o balcão grava.
    const c2 = await comanda(t, loja, 33, { taxa: 10, forma: 'Dinheiro' });
    await lancar(t, loja, { sessao: s, tipo: 'entrada', valor: 33, forma: 'Dinheiro', categoria: 'venda', comanda: c2 });
    // Crédito e débito: no caixa são a mesma forma (cartão), como o fechamento conta.
    await lancar(t, loja, { sessao: s, tipo: 'entrada', valor: 20, forma: 'Cartão de crédito', categoria: 'venda' });
    await lancar(t, loja, { sessao: s, tipo: 'entrada', valor: 10, forma: 'Cartão de débito', categoria: 'venda' });
    // Sangria, suprimento e uma saída que não é sangria (o pagamento ao entregador).
    await lancar(t, loja, { sessao: s, tipo: 'saida', valor: 40, forma: 'dinheiro', categoria: 'sangria' });
    await lancar(t, loja, { sessao: s, tipo: 'entrada', valor: 10, forma: 'dinheiro', categoria: 'suprimento' });
    await lancar(t, loja, { sessao: s, tipo: 'saida', valor: 5, forma: 'dinheiro', categoria: 'pagamento_entregador' });

    // O cupom com o turno ABERTO e depois de fechado dá o mesmo.
    const aberto: any = await relatorios.turnoDetalhe(t, s, true, loja);
    const comoAntes = await esperadoComoAntes(s, 50);
    const fechou: any = await financeiro.fecharSessao(t, operador, 'execucao', { valoresInformados: { dinheiro: 48, pix: 0, cartao: 30 }, sessaoId: s });
    // O fechamento não mudou de resultado: o mesmo esperado da conta antiga, copiada acima.
    expect(fechou.esperadoPorForma).toEqual(comoAntes);
    expect(fechou.esperadoPorForma).toEqual({ dinheiro: 48, pix: 0, cartao: 30 });
    expect(fechou.diferenca).toBe(0);

    const cupom: any = await relatorios.turnoDetalhe(t, s, true, loja);
    expect(cupom.porForma).toEqual(aberto.porForma);
    expect(cupom.porForma.map((f: any) => [f.forma, f.total])).toEqual([['Cartão', 30], ['Dinheiro', 28], ['Pix', 0]]);
    expect(formasDoCupom(cupom)).toEqual({
      pix: { vendas: 100, estornos: -100, outrasSaidas: 0, total: 0, qtd: 1, qtdEstornos: 1 },
      dinheiro: { vendas: 33, estornos: 0, outrasSaidas: -5, total: 28, qtd: 1, qtdEstornos: 0 },
      cartao: { vendas: 30, estornos: 0, outrasSaidas: 0, total: 30, qtd: 2, qtdEstornos: 0 },
    });
    // O líquido da forma + sangria e suprimento + a abertura (no dinheiro) é o esperado do fechamento, forma a forma.
    const movimentosDoDinheiro = (cupom.movimentos as any[]).reduce((soma, x) => soma + (x.tipo === 'entrada' ? 1 : -1) * paraCentavos(x.valor), 0);
    for (const [f, esperado] of Object.entries(fechou.esperadoPorForma as Record<string, number>)) {
      const liquido = paraCentavos(cupom.porForma.find((x: any) => x.chave === f)?.total ?? 0);
      const extra = f === 'dinheiro' ? movimentosDoDinheiro + paraCentavos(50) : 0;
      expect([f, paraReais(liquido + extra)]).toEqual([f, esperado]);
    }
    // A composição: só a venda de R$ 33 ficou no turno (R$ 30 + R$ 3 de serviço); a de R$ 100 foi estornada aqui.
    expect(cupom.composicao).toEqual({ faturamento: 30, gorjeta: 3 });

    // A lista de turnos: a venda, o estorno e o líquido do mesmo turno. O esperado é o de TODAS as formas (27/12/2026, FT-7), não só o
    // dinheiro da gaveta: 58 de líquido + 50 de abertura + 10 de suprimento − 40 de sangria.
    const lista: any = await relatorios.turnos(t, undefined, undefined, true, loja);
    expect(lista.turnos).toHaveLength(1);
    expect(lista.turnos[0]).toMatchObject({ id: s, vendas: 163, estornos: -100, outrasSaidas: -5, liquido: 58, sangrias: 40, suprimentos: 10, esperado: 78 });
    // Quem não vê valores recebe as partes anuladas.
    const semValores: any = await relatorios.turnoDetalhe(t, s, false, loja);
    expect(semValores.porForma.find((f: any) => f.chave === 'pix')).toMatchObject({ vendas: null, estornos: null, total: null, qtd: 1, qtdEstornos: 1 });
    expect(((await relatorios.turnos(t, undefined, undefined, false, loja)) as any).turnos[0]).toMatchObject({ vendas: null, estornos: null, liquido: null });
    // A reconciliação refaz a MESMA conta: bate com o gravado.
    expect(((await financeiro.reconciliarSessao(t, s, operador)) as any).ok).toBe(true);
  });

  it('REL-R1-02: a composição e as formas de cada turno são só o que é DELE (venda paga em dois turnos, estorno no turno seguinte)', async () => {
    const { t, loja, operador } = await empresa('REL-R1-02 o que é da sessão');
    const a = await sessao(t, loja, operador, { status: 'fechada', abertaEm: br('2026-12-04 08:00:00'), fechadaEm: br('2026-12-04 15:00:00') });
    const b = await sessao(t, loja, operador, {});
    // Comanda de R$ 110 com 10% de serviço, paga metade em cada turno.
    const c3 = await comanda(t, loja, 110, { taxa: 10, forma: 'Pix' });
    await lancar(t, loja, { sessao: a, tipo: 'entrada', valor: 55, forma: 'Pix', categoria: 'venda', comanda: c3 });
    await lancar(t, loja, { sessao: b, tipo: 'entrada', valor: 55, forma: 'pix', categoria: 'venda', comanda: c3 });
    // Venda de R$ 25 no turno A, estornada quando A já tinha fechado: o estorno entra no turno aberto (B), como `caixaDoEstorno`.
    const c4 = await comanda(t, loja, 25, { status: 'cancelada' });
    const v4 = await lancar(t, loja, { sessao: a, tipo: 'entrada', valor: 25, forma: 'dinheiro', categoria: 'venda', comanda: c4 });
    await lancar(t, loja, { sessao: b, tipo: 'saida', valor: 25, forma: 'dinheiro', categoria: 'estorno', comanda: c4, estornoDe: v4 });

    const cupomA: any = await relatorios.turnoDetalhe(t, a, true, loja);
    expect(formasDoCupom(cupomA)).toEqual({
      pix: { vendas: 55, estornos: 0, outrasSaidas: 0, total: 55, qtd: 1, qtdEstornos: 0 },
      dinheiro: { vendas: 25, estornos: 0, outrasSaidas: 0, total: 25, qtd: 1, qtdEstornos: 0 },
    });
    expect(cupomA.composicao).toEqual({ faturamento: 75, gorjeta: 5 }); // R$ 50 + R$ 5 da metade da c3 e os R$ 25 da c4

    const fechouB: any = await financeiro.fecharSessao(t, operador, 'execucao', { valoresInformados: { dinheiro: -25, pix: 55 }, sessaoId: b });
    expect(fechouB.esperadoPorForma).toEqual({ dinheiro: -25, pix: 55 });
    const cupomB: any = await relatorios.turnoDetalhe(t, b, true, loja);
    expect(formasDoCupom(cupomB)).toEqual({
      pix: { vendas: 55, estornos: 0, outrasSaidas: 0, total: 55, qtd: 1, qtdEstornos: 0 },
      dinheiro: { vendas: 0, estornos: -25, outrasSaidas: 0, total: -25, qtd: 0, qtdEstornos: 1 },
    });
    expect(cupomB.composicao).toEqual({ faturamento: 25, gorjeta: 5 }); // R$ 50 + R$ 5 da outra metade, menos os R$ 25 estornados
  });

  it('REL-R1-08: Operações de caixa conta o cancelamento no dia em que foi CANCELADA, como Vendas', async () => {
    const { t, loja } = await empresa('REL-R1-08 cancelamento');
    await comanda(t, loja, 45, { status: 'cancelada', criadaEm: br('2026-12-01 20:00:00'), canceladaEm: br('2026-12-02 10:00:00') });
    const ops = async (dia: string) => ((await relatorios.operacoesCaixa(t, ...diaInteiro(dia), true, loja)) as any).cancelamentosTotal;
    const vendas = async (dia: string) => ((await relatorios.vendas(t, ...diaInteiro(dia), true, loja)) as any).resumo.canceladas;
    expect(await ops('2026-12-01')).toEqual({ qtd: 0, valor: 0 });
    expect(await ops('2026-12-02')).toEqual({ qtd: 1, valor: 45 });
    expect([await vendas('2026-12-01'), await vendas('2026-12-02')]).toEqual([0, 1]);
    // A comanda cancelada às 23h50 de Brasília (já dia seguinte em UTC) é do dia dela.
    await comanda(t, loja, 9, { status: 'cancelada', criadaEm: br('2026-12-03 23:00:00'), canceladaEm: br('2026-12-03 23:50:00') });
    expect(await ops('2026-12-03')).toEqual({ qtd: 1, valor: 9 });
    expect(await ops('2026-12-04')).toEqual({ qtd: 0, valor: 0 });
  });

  it('REL-R1-09: a faixa das 19h às 20h traz só a sangria das 19h10 (R$ 20), não a das 08h30', async () => {
    const { t, loja, operador } = await empresa('REL-R1-09 faixa de horário');
    const s = await sessao(t, loja, operador, { status: 'fechada', abertaEm: br('2026-12-03 08:00:00'), fechadaEm: br('2026-12-03 23:55:00') });
    await lancar(t, loja, { sessao: s, tipo: 'saida', valor: 40, forma: 'dinheiro', categoria: 'sangria', em: br('2026-12-03 08:30:00'), data: '2026-12-03' });
    await lancar(t, loja, { sessao: s, tipo: 'saida', valor: 20, forma: 'dinheiro', categoria: 'sangria', em: br('2026-12-03 19:10:00'), data: '2026-12-03' });
    // 22h30 de Brasília: em UTC já é dia 4 — continua no dia 3 da operação.
    await lancar(t, loja, { sessao: s, tipo: 'saida', valor: 7, forma: 'dinheiro', categoria: 'sangria', em: br('2026-12-03 22:30:00'), data: '2026-12-03' });
    await lancar(t, loja, { sessao: s, tipo: 'entrada', valor: 15, forma: 'dinheiro', categoria: 'suprimento', em: br('2026-12-03 19:59:30'), data: '2026-12-03' });
    const faixa: any = await relatorios.operacoesCaixa(t, '2026-12-03 19:00:00', '2026-12-03 20:00:59', true, loja);
    expect(faixa.movimentosTotal).toEqual({ sangrias: 20, suprimentos: 15 });
    expect(faixa.movimentos).toEqual([{ operador: '—', sangrias: 20, suprimentos: 15, qtdSangrias: 1, qtdSuprimentos: 1 }]);
    const dia: any = await relatorios.operacoesCaixa(t, ...diaInteiro('2026-12-03'), true, loja);
    expect(dia.movimentosTotal).toEqual({ sangrias: 67, suprimentos: 15 });
    // Só as datas (o Mister pede assim): o dia inteiro da operação.
    expect(((await relatorios.operacoesCaixa(t, '2026-12-03', '2026-12-03', true, loja)) as any).movimentosTotal).toEqual({ sangrias: 67, suprimentos: 15 });
    expect(((await relatorios.operacoesCaixa(t, ...diaInteiro('2026-12-04'), true, loja)) as any).movimentosTotal).toEqual({ sangrias: 0, suprimentos: 0 });
  });

  it('D1: o turno que vira a meia-noite é do dia em que ABRIU, na lista e no cupom; Operações de caixa lista cada operação no instante dela', async () => {
    const { t, loja, operador } = await empresa('D1 turno da meia-noite');
    const s = await sessao(t, loja, operador, { status: 'fechada', abertaEm: br('2026-12-05 22:00:00'), fechadaEm: br('2026-12-06 01:00:00') });
    await lancar(t, loja, { sessao: s, tipo: 'entrada', valor: 12, forma: 'Pix', categoria: 'venda', em: br('2026-12-05 23:00:00'), data: '2026-12-05' });
    await lancar(t, loja, { sessao: s, tipo: 'saida', valor: 15, forma: 'dinheiro', categoria: 'sangria', em: br('2026-12-06 00:30:00'), data: '2026-12-06' });
    const doDia = async (dia: string) => ((await relatorios.turnos(t, ...diaInteiro(dia), true, loja)) as any).turnos;
    expect((await doDia('2026-12-05')).map((x: any) => [x.id, x.vendas, x.sangrias])).toEqual([[s, 12, 15]]);
    expect(await doDia('2026-12-06')).toEqual([]);
    const cupom: any = await relatorios.turnoDetalhe(t, s, true, loja);
    expect(cupom.porForma.map((f: any) => [f.chave, f.total])).toEqual([['pix', 12]]);
    expect(cupom.movimentos.map((m: any) => [m.categoria, m.valor])).toEqual([['sangria', 15]]);
    // Operações de caixa não agrupa por turno: a sangria das 00h30 é do dia 6, como a venda das 00h30 seria em Vendas.
    expect(((await relatorios.operacoesCaixa(t, ...diaInteiro('2026-12-05'), true, loja)) as any).movimentosTotal.sangrias).toBe(0);
    expect(((await relatorios.operacoesCaixa(t, ...diaInteiro('2026-12-06'), true, loja)) as any).movimentosTotal.sangrias).toBe(15);
  });
});
