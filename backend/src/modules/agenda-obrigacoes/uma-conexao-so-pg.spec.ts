import { sql } from 'drizzle-orm';
import { contaDeConsumo, PIN, URL_PG } from '../contas-a-pagar/contas-pg.teste-spec';
import { CNPJ, montarAgenda } from './agenda-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// UMA CONEXÃO SÓ (V136), como a de Contas a pagar: com a transação aberta, o que consultar ou auditar por fora dela não acha conexão livre e
// falha em 3 segundos. Em produção isso só aparece com o pool cheio. Cada caminho que grava na agenda passa por aqui.

jest.setTimeout(60_000);

(URL_PG ? describe : describe.skip)('a agenda com uma conexão só (Postgres)', () => {
  const m = montarAgenda('agendaumaconexao', { conexoes: 1 });
  const { leitura, obrigacoes, guias, contador, caixa, perguntas } = m.agenda;

  beforeAll(() => m.subir(), 120_000);
  afterAll(() => m.descer(), 60_000);
  afterEach(() => {
    process.env.CONTAS_CONFERIDAS = '1';
  });

  it('a prova enxerga: quem consulta por fora da transação aberta não acha conexão', async () => {
    const porFora = m.db.transaction(async (tx: any) => {
      await tx.execute(sql`select 1`);
      await m.db.execute(sql`select 1`);
    });
    await expect(porFora).rejects.toThrow();
    await expect(m.db.transaction((tx: any) => tx.execute(sql`select 1`))).resolves.toBeTruthy();
  });

  it('a primeira abertura, a folha, a baixa, o recibo, a pergunta, e o dinheiro', async () => {
    const e = await m.empresaDaAgenda({ umaLojaSo: true });
    const nova = await m.empresaDaAgenda({ umaLojaSo: true, comecouEm: null });
    expect(await leitura.listar(nova.paulo, null, {})).toMatchObject({ ligada: true });

    const salario = `salario.2026-11.${e.centro}`;
    const versao = async (id: string) => ({ versao: ((await leitura.abrir(e.paulo, null, id)) as any).versao });
    await obrigacoes.informarFolha(e.paulo, null, salario, { ...(await versao(salario)), liquidaCentavos: 320_000, brutaCentavos: 400_000 });
    await obrigacoes.darBaixa(e.paulo, null, salario, { ...(await versao(salario)), pagoEm: '2026-12-04', pin: PIN });
    await obrigacoes.desfazerBaixa(e.paulo, null, salario, await versao(salario));
    const esocial = 'esocial.2026-11.empresa';
    await obrigacoes.juntarRecibo(e.paulo, null, esocial, { ...(await versao(esocial)), entregueEm: '2026-12-15', recibo: '1.2.3' });
    await obrigacoes.desfazerRecibo(e.paulo, null, esocial, await versao(esocial));
    await obrigacoes.perguntar(e.paulo, null, esocial, { texto: 'O eSocial de novembro já foi?' });
    expect(await m.eventos(e.t)).toEqual(['folha', 'baixa', 'baixa_desfeita', 'recibo', 'recibo_desfeito', 'perguntou']);
    expect([await caixa.caixa(e.paulo), await caixa.decimoTerceiro(e.paulo, null)]).toEqual([expect.objectContaining({ conta: null }), expect.objectContaining({ ano: 2027 })]);
  });

  it.each([['1', 'conferidas'], ['0', 'de sempre']])('a guia: chega, sai, volta e vira conta a pagar (CONTAS_CONFERIDAS=%s, as contas %s)', async (chave) => {
    process.env.CONTAS_CONFERIDAS = chave;
    const e = await m.empresaDaAgenda({ umaLojaSo: true });
    const doDas = {
      obrigacaoId: 'das.2026-11.empresa', mes: '2026-11', documento: CNPJ, quemRecebe: 'Receita Federal', vencimento: '2026-12-20',
      linhaDigitavel: contaDeConsumo({ segmento: 5, empresa: '0328', centavos: 1_486_235 }).linhaDigitavel,
    };
    const { guia }: any = await guias.registrar(e.paulo, null, doDas);
    await guias.descartar(e.paulo, null, guia.id, { versao: guia.versao });
    const volta: any = await guias.registrar(e.paulo, null, doDas);
    await guias.lancar(e.paulo, null, guia.id, { versao: volta.guia.versao, pin: PIN });
    expect([await m.eventos(e.t), await m.titulos(e.t)]).toEqual([['guia_chegou', 'guia_descartada', 'guia_voltou', 'guia_lancada'], [expect.objectContaining({ valor: '14862.35', status: 'aberto' })]]);
  });

  it('os ajustes, o contato com o PIN, a pergunta mandada pelo Regem, a resposta e o mês com o contador', async () => {
    const e = await m.empresaDaAgenda({ umaLojaSo: true });
    const ajustes = async (): Promise<any> => contador.ajustes(e.paulo);
    await contador.mudarAjustes(e.paulo, { versao: (await ajustes()).versao, diaDaGuia: 18 });
    await contador.mudarContador(e.paulo, { nome: 'Contábil de Teste', whatsapp: '(11) 90000-0001', versao: (await ajustes()).contador.versao, pin: PIN });
    expect(await perguntas.mandar(e.paulo, null, 'das.2026-11.empresa')).toMatchObject({ contato: 'confirmado', anotada: true });
    await contador.responder(e.paulo, { lugar: 'empresa', pergunta: 'parcelamento', resposta: 'sim', contadorConfirmou: true });
    await contador.mandei(e.paulo, '2026-12');
    const mes: any = await contador.mes(e.paulo, '2026-12');
    expect(await contador.conferir(e.paulo, '2026-12', { versao: mes.versao, itens: mes.itens.map((i: any) => ({ id: i.id, disse: 'confere' })) })).toMatchObject({ concluida: true });
    expect((await m.eventos(e.t)).filter((a) => a !== 'contador_confere')).toEqual(['ajustes_mudaram', 'contador_mudou', 'perguntou', 'respondeu', 'mes_mandado', 'mes_conferido']);
  });
});
