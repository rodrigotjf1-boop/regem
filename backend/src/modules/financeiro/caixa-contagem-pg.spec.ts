import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { hojeISO } from '../../common/data';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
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
    expect(semSorteio(anterior)).not.toMatch(/574|1478|2052/);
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

  // ── Revisão do ramo (22/12/2026) ──────────────────────────────────────────────────────────────────────────────────────

  it('o turno anterior com o zero DIGITADO no dinheiro e o resto em branco: só o cartão e o Pix ficaram sem contar', async () => {
    // O fechamento NOVO grava o branco como `null`: o zero que sobra foi digitado. Antes, "nada contado acima de zero" punha
    // também o dinheiro na lista — a tela de abrir pedia para conferir uma gaveta que foi contada (e deu zero).
    const terminal = await novoTerminal('Caixa do zero digitado');
    const s: any = await financeiro.abrirSessao(T, operador, { terminalId: terminal, valorAbertura: 0 });
    await lancar(s.id, 'Dinheiro', 800);
    await lancar(s.id, 'Pix', 30);
    const r: any = await financeiro.fecharSessao(T, operador, 'execucao', {
      valoresInformados: { dinheiro: 0, cartao: null, pix: null },
      fecharSemContar: ['cartao', 'pix'],
      terminalId: terminal,
      sessaoId: s.id,
    });
    expect(r).toMatchObject({ esperadoContado: 800, informado: 0, diferenca: -800 });
    const anterior: any = await financeiro.caixaAnterior(T, 'pdv', terminal);
    expect(anterior.naoConferidas.map((f: any) => f.chave)).toEqual(['cartao', 'pix']); // antes: ['cartao', 'dinheiro', 'pix']
    const s2: any = await financeiro.abrirSessao(T, operador, { terminalId: terminal, valorAbertura: 0 });
    expect(auditadosDe('abriu_caixa', s2.id)[0].detalhe).toMatchObject({ anteriorNaoConferidas: ['cartao', 'pix'], anteriorId: s.id });
    await financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: { dinheiro: 0 }, terminalId: terminal, sessaoId: s2.id });
  });

  it('"fechar sem contar": a forma do cadastro com nome longo fecha; a forma que não é do turno é recusada ANTES de gravar', async () => {
    // O teto de 60 letras recusava a forma de nome longo do cadastro (a chave é o nome); agora cada chave é conferida contra
    // as formas do turno — as que a contagem pede e as do contado.
    const terminal = await novoTerminal('Caixa do convênio');
    const nome = `Convênio ${'da associação dos comerciantes do bairro '.repeat(2)}`.trim();
    const chave = nome.toLowerCase();
    expect(chave.length).toBeGreaterThan(60);
    await q(`insert into forma_pagamento (tenant_id, nome, tipo, ativo) values ($1, $2, 'outro', true)`, [T, nome]);
    const s: any = await financeiro.abrirSessao(T, operador, { terminalId: terminal, valorAbertura: 0 });
    await lancar(s.id, nome, 25);
    const contado = { dinheiro: 0, cartao: null, pix: null, [chave]: null };
    const e: any = await erroDe(
      financeiro.fecharSessao(T, operador, 'execucao', { valoresInformados: contado, fecharSemContar: ['pix', 'inventada'], terminalId: terminal, sessaoId: s.id }),
    );
    expect(e?.getStatus?.()).toBe(400);
    expect(String(e.message)).toContain('"inventada"');
    expect((await q(`select status from caixa_sessao where id = $1`, [s.id]))[0].status).toBe('aberta');
    const r: any = await financeiro.fecharSessao(T, operador, 'execucao', {
      valoresInformados: contado,
      fecharSemContar: ['cartao', 'pix', chave],
      terminalId: terminal,
      sessaoId: s.id,
    });
    expect(r.naoConferidas).toEqual(expect.arrayContaining([expect.objectContaining({ chave, esperado: 25 })]));
    const sem = auditadosDe('fechou_caixa_sem_contar', s.id);
    expect(sem).toHaveLength(1);
    expect(sem[0].detalhe).toMatchObject({ escolhaExplicita: true });
    expect((sem[0].detalhe.formas as any[]).map((f) => f.chave)).toContain(chave);
  });

  it('mig 611: o turno aberto lê os recebimentos de outro dia e as formas do turno pelo índice do TURNO, não pelo histórico da empresa', async () => {
    // O `caixaAtual` é lido a cada 15 s por aparelho. Sem o índice (tenant_id, sessao_id), as duas leituras do turno desciam
    // pelo (tenant_id, data) e liam TODOS os lançamentos da empresa (na nuvem: 17.284 descartados para achar 32). A prova
    // (V166): o NOME do índice no plano, a condição pelo turno e as linhas tocadas — mais a equivalência com o banco sem índice.
    const terminal = await novoTerminal('Caixa com histórico');
    await q(
      `insert into caixa_sessao (tenant_id, unidade_id, terminal_id, origem, status, turno_numero, valor_abertura, aberta_em, fechada_em)
       select $1, $2, $3, 'pdv', 'fechada', 1, 0, now() - g * interval '1 day' - interval '8 hours', now() - g * interval '1 day'
         from generate_series(1, 80) g`,
      [T, loja, terminal],
    );
    // Cada lançamento antigo é a venda de uma comanda, como na loja (quase todo lançamento tem a comanda): com o histórico sem
    // comanda, o `comanda_id is not null` da leitura ficava seletivo e o banco descia pelo índice da comanda — um plano que só
    // existe no teste.
    await q(
      `insert into lancamento_caixa (tenant_id, unidade_id, sessao_id, tipo, valor, categoria, forma, comanda_id, data)
       select s.tenant_id, s.unidade_id, s.id, 'entrada', 10 + k % 7, 'venda', case when k % 3 = 0 then 'Pix' else 'Dinheiro' end,
              gen_random_uuid(), (s.aberta_em at time zone 'America/Sao_Paulo')::date
         from caixa_sessao s cross join generate_series(1, 50) k
        where s.tenant_id = $1 and s.terminal_id = $2 and s.status = 'fechada'`,
      [T, terminal],
    );
    const s: any = await financeiro.abrirSessao(T, operador, { terminalId: terminal, valorAbertura: 0 });
    const pedido = async (criadoSql: string, valor: number) => {
      const [{ id: comanda }] = await q(`insert into comanda (tenant_id, status, total, forma) values ($1, 'fechada', $2, 'dinheiro') returning id`, [T, valor]);
      await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, comanda_id, pago, criado_em) values ($1, $2, 'cardapio', 'retirada', 'concluido', $3, $4, true, ${criadoSql})`,
        [T, loja, valor, comanda],
      );
      await lancar(s.id, 'Dinheiro', valor, comanda);
    };
    // O turno aberto: 5 lançamentos — 2 de pedidos de outros dias, 1 de hoje, a venda do balcão e um Pix.
    await pedido(`now() - interval '3 days'`, 30);
    await pedido(`now() - interval '4 days'`, 12.5);
    await pedido('now()', 40);
    await lancar(s.id, 'Dinheiro', 99);
    await lancar(s.id, 'Pix', 18);
    await q(`analyze lancamento_caixa`);
    await q(`analyze caixa_sessao`);

    type Leitura = { qual: string; linhas: number; indices: string[]; condicoes: string[] };
    const leituraDa = (qual: string, plano: any): Leitura => {
      // `condicoes`: só as do índice do turno (o par índice → condição; a do `caixa_sessao` também cita `sessao_id`).
      const l: Leitura = { qual, linhas: 0, indices: [], condicoes: [] };
      const andar = (n: any) => {
        if (!n) return;
        // Só os nós que leem a TABELA contam linhas; o "Bitmap Index Scan" filho traz o nome do índice e a condição.
        if (n['Relation Name'] === 'lancamento_caixa') {
          const voltas = Number(n['Actual Loops'] ?? 1);
          l.linhas += (Number(n['Actual Rows'] ?? 0) + Number(n['Rows Removed by Filter'] ?? 0) + Number(n['Rows Removed by Index Recheck'] ?? 0)) * voltas;
        }
        if ((n['Relation Name'] === 'lancamento_caixa' || n['Node Type'] === 'Bitmap Index Scan') && n['Index Name']) {
          l.indices.push(String(n['Index Name']));
          if (n['Index Name'] === 'idx_lancamento_caixa_sessao' && n['Index Cond']) l.condicoes.push(String(n['Index Cond']));
        }
        for (const filho of n.Plans ?? []) andar(filho);
      };
      andar(plano[0]?.Plan ?? plano?.Plan);
      return l;
    };
    // O paralelo desligado: as linhas de um plano paralelo se dividem entre os processos e a contagem deixaria de ser exata.
    const OPCOES = '-c max_parallel_workers_per_gather=0';
    const poolMedido = new Pool({ connectionString: URL_PG, max: 2, options: OPCOES });
    const poolSemIndice = new Pool({
      connectionString: URL_PG,
      max: 2,
      options: `${OPCOES} -c enable_indexscan=off -c enable_bitmapscan=off -c enable_indexonlyscan=off`,
    });
    const leituras: Leitura[] = [];
    const medido = new Proxy(poolMedido, {
      get(alvo, prop) {
        if (prop !== 'query') {
          const v = Reflect.get(alvo, prop, alvo);
          return typeof v === 'function' ? v.bind(alvo) : v;
        }
        return async (a: any, b?: any) => {
          const texto: string = typeof a === 'string' ? a : a?.text;
          const valores: any[] = (typeof a === 'string' ? undefined : a?.values) ?? b ?? [];
          const qual = !texto
            ? null
            : /from lancamento_caixa l\s+join caixa_sessao s/i.test(texto)
              ? 'outroDia'
              : /select distinct forma as nome from lancamento_caixa/i.test(texto)
                ? 'formas'
                : null;
          if (qual) {
            const r = await alvo.query(`explain (analyze, format json) ${texto}`, valores);
            const bruto = r.rows[0]['QUERY PLAN'];
            leituras.push(leituraDa(qual, typeof bruto === 'string' ? JSON.parse(bruto) : bruto));
          }
          return (alvo as any).query(a, b);
        };
      },
    });
    try {
      const comIndice: any = await new FinanceiroService(drizzle(medido as any, { schema }) as any, auditoria, producaoFalsa).caixaAtual(T, 'pdv', terminal, true);
      const semIndice: any = await new FinanceiroService(drizzle(poolSemIndice, { schema }) as any, auditoria, producaoFalsa).caixaAtual(T, 'pdv', terminal, true);
      expect(comIndice.id).toBe(s.id);
      expect(comIndice.recebidosOutroDia).toEqual({ pedidos: 2, valor: 42.5 });
      // A equivalência: o mesmo resultado lendo a tabela inteira, sem índice nenhum.
      expect(semIndice.recebidosOutroDia).toEqual(comIndice.recebidosOutroDia);
      expect(semIndice.formasParaContar).toEqual(comIndice.formasParaContar);
      expect(comIndice.formasParaContar.map((f: any) => f.chave)).toEqual(expect.arrayContaining(['dinheiro', 'cartao', 'pix']));
      expect(leituras.map((l) => l.qual).sort()).toEqual(['formas', 'outroDia']);
      for (const l of leituras) {
        expect({ qual: l.qual, indices: l.indices }).toEqual({ qual: l.qual, indices: expect.arrayContaining(['idx_lancamento_caixa_sessao']) });
        expect(l.condicoes.join(' ')).toMatch(/sessao_id/);
        // As 5 linhas do turno — antes, os 4.005 lançamentos da empresa (mais os dos outros testes).
        expect(l.linhas).toBeLessThanOrEqual(5);
      }
    } finally {
      await poolMedido.end();
      await poolSemIndice.end();
    }
  });
});
