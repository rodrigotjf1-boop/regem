import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { hojeISO } from '../../common/data';
import * as schema from '../../db/schema';
import { FinanceiroService } from './financeiro.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A FRENTE DO CAIXA (22/12/2026), contra o Postgres (TEST_PG_URL). Na loja-piloto, no terminal "PDV ATENDIMENTO 1":
//  1) o fechamento das 03:24 com o Pix em BRANCO registrou −R$ 574,00 de Pix (o branco lido como zero) e a diferença de −R$ 199
//     escondia +R$ 1.007 no cartão e −R$ 632 no dinheiro; os turnos anteriores, com tudo em branco, viraram falta inteira;
//  2) o troco de abertura (R$ 363) foi digitado num `prompt()` e gravado como viesse, sem ninguém na auditoria;
//  3) o papel do fechamento mostrava só o total;
//  4) 105 retiradas de 11/12 a 20/12 entraram no turno de 21/12 sem que o caixa dissesse que eram de outros dias.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('caixa-contagem-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

descrever('frente do caixa — em branco não é zero, a abertura conferida e os recebimentos de outro dia (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const auditados: any[] = [];
  const auditoria = { registrar: async (e: any) => void auditados.push(e) } as any;
  const impressos: any[][] = [];
  const producaoFalsa = { imprimirCupomCaixa: async (...a: any[]) => (impressos.push(a), { enfileirados: 1, aviso: null }) } as any;
  const financeiro = new FinanceiroService(db, auditoria, producaoFalsa);
  let loja: string;
  let operador: string;
  const novoTerminal = async (nome: string) =>
    (await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token) values ($1, $2, 'pdv', $3, $4) returning id`, [T, loja, nome, randomUUID()]))[0].id as string;
  const lancar = (sessao: string, forma: string, valor: number, comanda: string | null = null) =>
    q(
      `insert into lancamento_caixa (tenant_id, unidade_id, sessao_id, tipo, valor, categoria, forma, comanda_id, data) values ($1, $2, $3, 'entrada', $4, 'venda', $5, $6, $7)`,
      [T, loja, sessao, valor, forma, comanda, hojeISO()],
    );
  const auditadosDe = (acao: string, sessao: string) => auditados.filter((a) => a.acao === acao && a.entidadeId === sessao);
  const erroDe = async (p: Promise<unknown>) => p.then(() => null, (e) => e);

  beforeAll(async () => {
    await q(`insert into empresa (id, nome) values ($1, 'teste frente do caixa')`, [T]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja do caixa') returning id`, [T]);
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Caixa', 'execucao') returning id`, [T]);
    [{ id: operador }] = await q(`insert into colaborador (tenant_id, nome, funcao_id) values ($1, 'Operador de teste', $2) returning id`, [T, funcao]);
  });
  afterAll(async () => {
    for (const t of ['ocorrencia', 'tipo_ocorrencia', 'lancamento_caixa', 'pedido_externo', 'comanda', 'caixa_sessao', 'forma_pagamento', 'equipamento', 'colaborador', 'funcao', 'unidade'])
      await q(`delete from ${t} where tenant_id = $1`, [T]).catch(() => undefined);
    await q(`delete from empresa where id = $1`, [T]).catch(() => undefined);
    await pool.end();
  });

  it('o fechamento da loja-piloto: o Pix em branco fica NÃO CONFERIDO — fora da diferença, no banco, na ocorrência, na auditoria e no papel', async () => {
    const terminal = await novoTerminal('PDV ATENDIMENTO TESTE');
    // O troco de R$ 363 chega como texto (a tela manda o número): conferido e auditado com quem, o perfil e o terminal.
    const s: any = await financeiro.abrirSessao(T, operador, { terminalId: terminal, valorAbertura: '363' }, 'execucao');
    expect(Number(s.valorAbertura)).toBe(363);
    expect(auditadosDe('abriu_caixa', s.id)).toEqual([
      expect.objectContaining({
        tenantId: T,
        atorId: operador,
        atorPerfil: 'execucao',
        unidadeId: loja,
        entidadeTipo: 'caixa_sessao',
        detalhe: { valorAbertura: 363, origem: 'pdv', terminalId: terminal, terminal: 'PDV ATENDIMENTO TESTE', turno: s.turnoNumero, anteriorNaoConferidas: [], anteriorId: null },
      }),
    ]);
    // O esperado do turno: dinheiro 1.405,50 (com a abertura), cartão 72,50 e Pix 574,00 — R$ 2.052,00.
    await lancar(s.id, 'Dinheiro', 1042.5);
    await lancar(s.id, 'Cartão de crédito', 72.5);
    await lancar(s.id, 'Pix', 574);
    const antesImp = impressos.length;
    const r: any = await financeiro.fecharSessao(T, operador, 'execucao', {
      valoresInformados: { dinheiro: 773.5, cartao: 1079.5, pix: null },
      terminalId: terminal,
      sessaoId: s.id,
    });
    expect(r).toMatchObject({
      esperado: 2052,
      esperadoContado: 1478,
      informado: 1853,
      diferenca: 375, // antes: −199, com o Pix inteiro como falta
      informadoPorForma: { dinheiro: 773.5, cartao: 1079.5, pix: null },
      diferencaPorForma: { dinheiro: -632, cartao: 1007, pix: null },
      naoConferidas: [{ chave: 'pix', rotulo: 'Pix', esperado: 574 }],
      recebidosOutroDia: { pedidos: 0, valor: 0 },
      alertou: true,
      ocorrenciaRegistrada: true,
    });
    // No banco: o jsonb com null no Pix; as colunas antigas (o dinheiro) com o contado e a diferença do dinheiro.
    const [g] = await q(
      `select valores_informados as inf, diferenca_por_forma as dif, valor_informado::float8 as vi, valor_esperado::float8 as ve, diferenca::float8 as d from caixa_sessao where id = $1`,
      [s.id],
    );
    expect(g).toEqual({ inf: { dinheiro: 773.5, cartao: 1079.5, pix: null }, dif: { dinheiro: -632, cartao: 1007, pix: null }, vi: 773.5, ve: 1405.5, d: -632 });
    // A ocorrência diz o que ficou sem contar, sem tratar o Pix como falta.
    const [oc] = await q(`select descricao from ocorrencia where tenant_id = $1`, [T]);
    expect(oc.descricao).toContain('esperado R$ 1478.00, contado R$ 1853.00');
    expect(oc.descricao).toContain('Não conferido: Pix.');
    expect(oc.descricao).not.toMatch(/pix: -R\$ 574/i);
    // A auditoria: o fechamento e, à parte, a forma fechada sem contar (sem a escolha explícita: a chamada não a trouxe).
    expect(auditadosDe('fechou_caixa', s.id)[0].detalhe).toMatchObject({ esperadoContado: 1478, naoConferidas: ['pix'] });
    expect(auditadosDe('fechou_caixa_sem_contar', s.id)).toEqual([
      expect.objectContaining({
        atorPerfil: 'execucao',
        detalhe: { formas: [{ chave: 'pix', rotulo: 'Pix', esperado: 574 }], escolhaExplicita: false, origem: 'pdv', terminalId: terminal, turno: s.turnoNumero },
      }),
    ]);
    // O papel: cada forma com o esperado, o contado e a diferença; o Pix sem contado; o total das contadas.
    const papel = impressos.slice(antesImp);
    expect(papel).toHaveLength(1);
    expect(papel[0].slice(0, 4)).toEqual([T, loja, terminal, 'fechamento']);
    expect(papel[0][4]).toMatchObject({
      porForma: [
        { chave: 'cartao', rotulo: 'Cartão', esperado: 72.5, contado: 1079.5, diferenca: 1007 },
        { chave: 'dinheiro', rotulo: 'Dinheiro', esperado: 1405.5, contado: 773.5, diferenca: -632 },
        { chave: 'pix', rotulo: 'Pix', esperado: 574, contado: null, diferenca: null },
      ],
      esperado: 1478,
      informado: 1853,
      diferenca: 375,
      naoConferidoValor: 574,
      recebidosOutroDia: null,
    });

    // O PRÓXIMO TURNO: a tela de abrir lê o turno anterior — quais formas ficaram sem contar, nenhum valor.
    const anterior: any = await financeiro.caixaAnterior(T, 'pdv', terminal);
    expect(anterior).toMatchObject({ id: s.id, turnoNumero: s.turnoNumero, naoConferidas: [{ chave: 'pix', rotulo: 'Pix' }] });
    expect(JSON.stringify(anterior)).not.toMatch(/574|1478|2052/);
    const s2: any = await financeiro.abrirSessao(T, operador, { terminalId: terminal, valorAbertura: 0 }, 'execucao');
    expect(auditadosDe('abriu_caixa', s2.id)[0].detalhe).toMatchObject({ valorAbertura: 0, anteriorNaoConferidas: ['pix'], anteriorId: s.id });
    // Agora com a ESCOLHA na tela ("Fechar sem contar Cartão e Pix"): a auditoria diz que foi explícita.
    await financeiro.fecharSessao(T, operador, 'execucao', {
      valoresInformados: { dinheiro: 0, cartao: null, pix: null },
      fecharSemContar: ['cartao', 'pix'],
      terminalId: terminal,
      sessaoId: s2.id,
    });
    expect(auditadosDe('fechou_caixa_sem_contar', s2.id)[0].detalhe).toMatchObject({ escolhaExplicita: true });
    expect((auditadosDe('fechou_caixa_sem_contar', s2.id)[0].detalhe.formas as any[]).map((f) => f.chave)).toEqual(['cartao', 'pix']);
  });

  it('tudo em branco não é falta (nada conferido, sem ocorrência, colunas antigas sem valor); o zero DIGITADO continua sendo falta', async () => {
    const terminal = await novoTerminal('Caixa em branco');
    const a: any = await financeiro.abrirSessao(T, operador, { terminalId: terminal, valorAbertura: 0 });
    await lancar(a.id, 'Dinheiro', 7341);
    const ocAntes = (await q(`select count(*)::int as n from ocorrencia where tenant_id = $1`, [T]))[0].n;
    const ra: any = await financeiro.fecharSessao(T, operador, 'execucao', {
      valoresInformados: { dinheiro: '', cartao: null, pix: null },
      terminalId: terminal,
      sessaoId: a.id,
    });
    expect(ra).toMatchObject({ esperado: 7341, esperadoContado: 0, informado: 0, diferenca: 0, alertou: false, ocorrenciaRegistrada: null });
    expect(ra.naoConferidas.map((f: any) => f.chave)).toEqual(['cartao', 'dinheiro', 'pix']);
    expect((await q(`select valor_informado as vi, diferenca as d from caixa_sessao where id = $1`, [a.id]))[0]).toEqual({ vi: null, d: null });
    expect((await q(`select count(*)::int as n from ocorrencia where tenant_id = $1`, [T]))[0].n).toBe(ocAntes);

    const b: any = await financeiro.abrirSessao(T, operador, { terminalId: terminal, valorAbertura: 0 });
    await lancar(b.id, 'Dinheiro', 100);
    const rb: any = await financeiro.fecharSessao(T, operador, 'execucao', {
      valoresInformados: { dinheiro: 0, cartao: 0, pix: 0 },
      terminalId: terminal,
      sessaoId: b.id,
    });
    expect(rb).toMatchObject({ esperadoContado: 100, informado: 0, diferenca: -100, naoConferidas: [], alertou: true });
    expect(auditadosDe('fechou_caixa_sem_contar', b.id)).toEqual([]);
  });

  it('o que não é número é recusado ANTES de gravar: o contado, a lista do "fechar sem contar" e o troco de abertura', async () => {
    const terminal = await novoTerminal('Caixa recusas');
    for (const ruim of [-5, '-5', 'abc', '1.200,00', 2_000_000, {}]) {
      const e: any = await erroDe(financeiro.abrirSessao(T, operador, { terminalId: terminal, valorAbertura: ruim }));
      expect(e?.getStatus?.()).toBe(400);
    }
    expect((await q(`select count(*)::int as n from caixa_sessao where terminal_id = $1`, [terminal]))[0].n).toBe(0);
    const s: any = await financeiro.abrirSessao(T, operador, { terminalId: terminal, valorAbertura: 150.5 });
    expect(Number(s.valorAbertura)).toBe(150.5);
    const e1: any = await erroDe(financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: { dinheiro: 150.5, pix: 'abc' }, terminalId: terminal, sessaoId: s.id }));
    expect(e1?.getStatus?.()).toBe(400);
    expect(String(e1.message)).toContain('"pix"');
    const e2: any = await erroDe(
      financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: { dinheiro: 150.5 }, fecharSemContar: 'pix' as any, terminalId: terminal, sessaoId: s.id }),
    );
    expect(e2?.getStatus?.()).toBe(400);
    expect((await q(`select status from caixa_sessao where id = $1`, [s.id]))[0].status).toBe('aberta');
    await financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: { dinheiro: 150.5 }, terminalId: terminal, sessaoId: s.id });
  });

  it('o turno anterior: o do terminal (balcão) e o da empresa (delivery); sem fechamento, nada', async () => {
    const terminal = await novoTerminal('Caixa sem histórico');
    expect(await financeiro.caixaAnterior(T, 'pdv', terminal)).toBeNull();
    expect(await financeiro.caixaAnterior(T, 'pdv', null)).toBeNull(); // balcão sem terminal pareado: nada a mostrar
    const d: any = await financeiro.abrirSessao(T, operador, { origem: 'delivery', valorAbertura: 0 });
    await financeiro.fecharSessao(T, operador, 'gerente', { origem: 'delivery', valoresInformados: { dinheiro: 0 }, sessaoId: d.id });
    const ant: any = await financeiro.caixaAnterior(T, 'delivery', null);
    expect(ant).toMatchObject({ id: d.id, naoConferidas: [] });
  });

  it('os recebimentos de pedidos de DIAS ANTERIORES no turno: contados pelo dia do pedido contra o dia em que o turno abriu', async () => {
    const terminal = await novoTerminal('Caixa da retirada');
    const s: any = await financeiro.abrirSessao(T, operador, { terminalId: terminal, valorAbertura: 0 });
    // O turno que passa da meia-noite: abriu ontem às 22h (no fuso da loja).
    await q(
      `update caixa_sessao set aberta_em = ((date_trunc('day', now() at time zone 'America/Sao_Paulo') - interval '2 hours') at time zone 'America/Sao_Paulo') where id = $1`,
      [s.id],
    );
    const pedido = async (criadoSql: string, valor: number, agendamentoSql = 'null') => {
      const [{ id: comanda }] = await q(`insert into comanda (tenant_id, status, total, forma) values ($1, 'fechada', $2, 'dinheiro') returning id`, [T, valor]);
      await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, comanda_id, pago, criado_em, agendamento) values ($1, $2, 'cardapio', 'retirada', 'concluido', $3, $4, true, ${criadoSql}, ${agendamentoSql})`,
        [T, loja, valor, comanda],
      );
      await lancar(s.id, 'Dinheiro', valor, comanda);
    };
    await pedido(`now() - interval '3 days'`, 30); // de outro dia: conta
    await pedido(`now() - interval '6 days'`, 12.5); // de outro dia: conta
    await pedido(`((date_trunc('day', now() at time zone 'America/Sao_Paulo') - interval '1 hour') at time zone 'America/Sao_Paulo')`, 20); // ontem 23h: o dia do turno
    await pedido('now()', 40); // de hoje: não conta
    await pedido(`now() - interval '5 days'`, 15, 'now()'); // a encomenda feita antes para HOJE: é de hoje
    // A venda sem pedido (balcão) e a sangria não entram.
    await lancar(s.id, 'Dinheiro', 99);
    const comValores: any = await financeiro.caixaAtual(T, 'pdv', terminal, true);
    expect(comValores.recebidosOutroDia).toEqual({ pedidos: 2, valor: 42.5 });
    const semValores: any = await financeiro.caixaAtual(T, 'pdv', terminal, false);
    expect(semValores.recebidosOutroDia).toEqual({ pedidos: 2, valor: null }); // a contagem é cega: o operador não vê o valor
    const antesImp = impressos.length;
    const r: any = await financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: { dinheiro: 216.5 }, terminalId: terminal, sessaoId: s.id });
    expect(r.recebidosOutroDia).toEqual({ pedidos: 2, valor: 42.5 });
    expect(impressos.slice(antesImp)[0][4].recebidosOutroDia).toEqual({ pedidos: 2, valor: 42.5 });
    expect(auditadosDe('fechou_caixa', s.id)[0].detalhe.recebidosOutroDia).toEqual({ pedidos: 2, valor: 42.5 });
  });
});
