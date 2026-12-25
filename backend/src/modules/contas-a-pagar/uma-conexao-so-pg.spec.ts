import * as bcrypt from 'bcryptjs';
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ComprasService } from '../compras/compras.service';
import { MovimentacoesService } from '../estoque/movimentacoes.service';
import { RecebimentoService } from '../recebimento/recebimento.service';
import { boletoDeTeste, cnpjDeTeste, codigo, DIA, emDias, montarContas, PIN, PIN_DO_GERENTE, URL_PG, type ContasDeTeste, type EmpresaDeTeste } from './contas-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// UMA CONEXÃO SÓ (V136) — com a transação aberta, o que consultar ou auditar por fora dela não acha conexão livre e falha em 3 segundos. Em
// produção isso só aparece com o pool cheio: cada transação segura a sua conexão e espera a do vizinho. Cada caminho que grava nas contas a
// pagar passa por aqui, com os serviços de verdade: a tela, o Mister, os cadastros, a rotina, o Financeiro de sempre (com a conferência
// desligada também), o recebimento, o pedido e o desfazer do estoque. Sem TEST_PG_URL fica pulada. Dados inventados.

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('⚠️  TEST_PG_URL ausente — uma-conexao-so-pg.spec PULADO');
jest.setTimeout(180_000);

descrever('Contas a pagar — com uma conexão só (Postgres)', () => {
  let b: ContasDeTeste;
  beforeAll(async () => {
    b = montarContas('umaconexao', { conexoes: 1 });
    await b.subir();
  });
  afterAll(() => b?.descer());
  beforeEach(() => {
    delete process.env.EDGE_MODE;
    process.env.CONTAS_CONFERIDAS = '1';
  });

  /** Um fornecedor com três boletos de R$ 100 pagos no banco 001: acima de R$ 200 passa do dobro da média dele. */
  const conhecido = async (e: EmpresaDeTeste, nome: string, n: number): Promise<{ id: string; cnpj: string }> => {
    const cnpj = cnpjDeTeste(n);
    const id = await b.fornecedor(e, { nome, cnpj, telefone: '(11) 3000-0000' });
    await b.pagou(e, id, { banco: '001', centavos: 10_000, vezes: 3 });
    return { id, cnpj };
  };
  const foto = async (e: EmpresaDeTeste, nome: string, cnpj: string, centavos: number) => {
    const documento = await b.documento(e, { beneficiario: nome, cnpj, boleto: boletoDeTeste({ banco: '001', centavos, vencimento: emDias(5) }) });
    const { como } = await b.peloMister.conferirODocumento(e.paulo, documento, randomUUID());
    return { documento, como, conta: await b.contaDoDocumento(documento) };
  };
  const situacao = async (id: string): Promise<string> => (await b.conta(id)).situacao;

  it('a prova enxerga: quem consulta por fora da transação aberta não acha conexão', async () => {
    const porFora = b.db.transaction(async (tx: any) => {
      await tx.execute(sql`select 1`);
      await b.db.execute(sql`select 1`);
    });
    await expect(porFora).rejects.toThrow();
    await expect(b.db.transaction((tx: any) => tx.execute(sql`select 1`))).resolves.toBeTruthy();
  });

  it('pela tela: lançar, segurar, liberar, descartar, desfazer, "Já paguei" e a baixa pelo extrato e pelo PIN', async () => {
    const e = await b.novaEmpresa();
    const f = await conhecido(e, 'Verduras do Vale', 240);
    const vista = async (id: string) => ({ versao: await b.versao(e.paulo, id) });

    const cara = await b.lancar(e.paulo, null, { lojaId: e.centro, valor: 900, vencimento: emDias(5), fornecedorId: f.id });
    expect(cara.situacao).toBe('segurada');
    await b.contas.liberar(e.paulo, null, cara.id, { liguei: true, motivo: 'Foi a compra da festa.', pin: PIN, ...(await vista(cara.id)) });
    expect(await situacao(cara.id)).toBe('lancada');
    await b.contas.desfazerLancamento(e.paulo, null, cara.id, await vista(cara.id));
    expect(await situacao(cara.id)).toBe('desfeita');

    const { id } = (await foto(e, 'Gelo Norte', cnpjDeTeste(241), 7_000)).conta;
    await b.contas.lancar(e.paulo, null, id, { categoria: 'fornecedor', cadastrarFornecedor: true, pin: PIN, ...(await vista(id)) });
    await b.contas.jaPaguei(e.paulo, null, id, await vista(id));
    await b.contas.desfazerJaPaguei(e.paulo, null, id, await vista(id));
    const [linhaId] = await b.extrato(e, e.centro, [{ centavos: 7_000, data: DIA, descricao: 'PAGAMENTO DE BOLETO GELO NORTE' }]);
    await b.contas.baixaPeloExtrato(e.paulo, null, id, { linhaId, ...(await vista(id)) });
    await b.contas.desfazerBaixa(e.paulo, null, id, await vista(id));
    await b.contas.baixaComPin(e.paulo, null, id, { chave: `baixa-${randomUUID()}`, pagoEm: DIA, pin: PIN, ...(await vista(id)) });
    expect((await b.baixas(id)).filter((x) => x.situacao === 'feita')).toEqual([expect.objectContaining({ prova: 'pin', centavos: 7_000 })]);

    const golpe = await foto(e, 'Verduras do Vale', cnpjDeTeste(242), 9_000);
    expect(golpe.como).toBe('segurada');
    await b.contas.descartar(e.paulo, null, golpe.conta.id, { motivo: 'golpe', ...(await vista(golpe.conta.id)) });
    expect(await situacao(golpe.conta.id)).toBe('descartada');

    // Na hora do "Lançar" ela deixou de conferir: fica segurada, dentro da mesma transação.
    const mudou = (await foto(e, 'Padaria do Porto', cnpjDeTeste(243), 5_000)).conta;
    await b.fornecedor(e, { nome: 'Padaria do Porto', cnpj: cnpjDeTeste(244) });
    await expect(b.contas.lancar(e.paulo, null, mudou.id, { categoria: 'fornecedor', pin: PIN, ...(await vista(mudou.id)) })).rejects.toMatchObject(codigo('CONTA_SEGURADA'));
    expect(await situacao(mudou.id)).toBe('segurada');
  });

  it('pelo Mister: a foto que entra sozinha, "Já paguei", desfazer, outra foto, as parcelas, a compra de outro lugar e o cupom', async () => {
    const e = await b.novaEmpresa();
    const f = await conhecido(e, 'Quitanda da Esquina', 245);
    const paulo = e.paulo;
    const boleto = await foto(e, 'Quitanda da Esquina', f.cnpj, 9_000);
    expect(boleto.como).toBe('lancada');
    const titulo = boleto.conta.titulo_id;
    expect(await b.peloMister.jaPaguei(paulo, titulo)).toMatchObject({ esperando: true });
    await b.peloMister.desfazerJaPaguei(paulo, titulo);
    expect(await b.peloMister.desfazerLancamento(paulo, titulo, 'pela_conversa')).toBe('feito');
    expect(await b.peloMister.outraFoto(paulo, (await foto(e, 'Gelo Norte', cnpjDeTeste(246), 7_000)).documento)).toBe('saiu');

    const dela = { lojaId: e.centro, fornecedorId: f.id, categoria: 'fornecedor' };
    const parcelas = [10_000, 90_000].map((valorCentavos, i) => ({ descricao: `NF 1 (${i + 1}/2)`, valorCentavos, vencimento: emDias(7 * (i + 1)) }));
    expect(await b.peloMister.lancarAsParcelas(paulo, { ...dela, fotoRef: null, origem: 'recebimento', origemId: randomUUID() }, parcelas)).toEqual({ titulos: [expect.any(String)], seguradas: 1 });
    expect(await b.peloMister.lancarDeOutroLugar(paulo, { ...dela, pedidoId: randomUUID() }, { descricao: 'Cebola · Quitanda', valorCentavos: 6_000, vencimento: DIA })).toBe('esperando');
    const cupom = randomUUID();
    const despesa = await b.peloMister.lancarOCupom(paulo, { ...dela, fornecedorId: null, fotoRef: null, origemId: cupom }, { descricao: 'Compra no mercado', valorCentavos: 4_790, vencimento: DIA });
    await b.peloMister.pagarOCupom(paulo, despesa, { documentoId: cupom, dia: DIA, forma: 'pix', fotoRef: null });
    expect(await b.peloMister.desfazerOCupom(paulo, despesa, 'pela_tela')).toBe('feito');
  });

  it('os cadastros: como ele recebe (com a conta aberta que volta), o contato, "Quem cobra de verdade" e as contas de todo mês', async () => {
    const e = await b.novaEmpresa();
    const f = await conhecido(e, 'Frigorífico Sul', 247);
    const aberta = await foto(e, 'Frigorífico Sul', f.cnpj, 9_000);
    expect(aberta.como).toBe('lancada');
    const versao = async () => (await b.recebe.ver(e.paulo, f.id)).versao;
    const comoRecebe = { cnpj: cnpjDeTeste(248), banco: '341', agencia: '4321', conta: '9988776-5', pixTipo: 'nao_tem', liguei: true, falouCom: 'Marina', pin: PIN };
    expect(await b.recebe.mudar(e.paulo, f.id, { ...comoRecebe, versao: await versao() })).toMatchObject({ voltaram: 1 });
    expect(await situacao(aberta.conta.id)).toBe('segurada');
    expect(await b.recebe.mudarContato(e.gerson, f.id, { telefone: '(11) 3000-0001', email: '', versao: await versao(), pin: PIN_DO_GERENTE })).toMatchObject({ contato: { telefone: '(11) 3000-0001' } });

    const linha = { nome: 'Associação do Bairro', banco: '341', canal: 'boleto_papel', pin: PIN };
    const { id } = await b.quemCobra.incluir(e.paulo, linha);
    const daLoja = (await b.quemCobra.listar(e.paulo)).linhas.find((l) => l.id === id);
    expect(await b.quemCobra.mudar(e.paulo, id, { ...linha, banco: '001', versao: daLoja?.versao })).toEqual({ ok: true, id });
    const mensal = await b.deTodoMes.incluir(e.paulo, null, { nome: 'Dedetização', corta: false, lojaId: e.centro, dia: 10 });
    expect(await b.deTodoMes.naoVemMais(e.paulo, null, mensal.id)).toEqual({ ok: true, id: mensal.id });
  });

  it('a volta da rotina, e o Financeiro de sempre com a conferência desligada: pagar, regularizar e estornar', async () => {
    const e = await b.novaEmpresa();
    const quem = [e.t, e.paulo.colaboradorId, 'presidente'] as const;
    const conta = (descricao: string, valor: number, mais = {}) => b.financeiro.criar(...quem, { tipo: 'pagar', descricao, valor, vencimento: emDias(5), ...mais } as any, e.centro) as Promise<any>;
    process.env.CONTAS_CONFERIDAS = '0';
    const gelo = await conta('Gelo da semana', 100, { recorrencia: 'mensal' });
    expect(await b.financeiro.pagar(...quem, gelo.id, { forma: 'pix' } as any, e.centro)).toMatchObject({ ok: true, quitado: true });
    await b.financeiro.estornar(...quem, gelo.id, e.centro);
    // Como versões antigas deixavam: coberta pela baixa, e ainda "aberta".
    const coberta = await conta('Conta de antes', 90);
    await b.q(`insert into lancamento_caixa (tenant_id, unidade_id, titulo_id, tipo, valor, data, forma, descricao) values ($1, $2, $3, 'saida', 90, $4, 'pix', 'baixa de antes')`, [e.t, e.centro, coberta.id, DIA]);
    expect(await b.financeiro.pagar(...quem, coberta.id, { forma: 'pix' } as any, e.centro)).toMatchObject({ ok: true, jaCoberta: true });
    expect(b.auditados.filter((a) => a.tenantId === e.t).map((a) => a.acao)).toEqual(expect.arrayContaining(['pagou_titulo', 'estornou_titulo', 'regularizou_titulo']));

    // O que a loja lançou sem o PIN, o fornecedor novo e a linha do extrato: tudo numa volta, sem nenhuma falha.
    const daLoja = await conta('Lançada na loja', 45);
    process.env.CONTAS_CONFERIDAS = '1';
    const f = await b.fornecedor(e, { nome: 'Gelo Norte', cnpj: cnpjDeTeste(249) });
    const paga = await b.lancar(e.paulo, null, { lojaId: e.centro, valor: 77.7, vencimento: emDias(1), descricao: 'Gás de cozinha' });
    await b.contas.baixaComPin(e.paulo, null, paga.id, { chave: `baixa-${randomUUID()}`, pagoEm: DIA, versao: await b.versao(e.paulo, paga.id), pin: PIN });
    await b.extrato(e, e.centro, [{ centavos: 7_770, data: DIA, descricao: 'PIX ENVIADO GAS' }]);
    expect(await b.volta.volta(e.t)).toMatchObject({ noExtrato: 1, falhas: 0 });
    expect(await b.contaDoTitulo(daLoja.id)).toMatchObject({ situacao: 'conferir', porque: 'sem_pin' });
    expect(await b.q(`select cnpj from fornecedor_recebe where fornecedor_id = $1`, [f])).toEqual([{ cnpj: cnpjDeTeste(249) }]);
  });

  it('a mercadoria: a nota e o pedido com a conta segurada, e o desfazer do recebimento', async () => {
    const e = await b.novaEmpresa();
    const f = await conhecido(e, 'Verduras do Vale', 250);
    const eventos = { emit: () => true } as any;
    const recebimentos = new RecebimentoService(b.db, b.auditoria, eventos, b.quemRecebe);
    const compras = new ComprasService(b.db, eventos, b.auditoria, b.quemRecebe);
    const movimentacoes = new MovimentacoesService(b.db, new AuditoriaService(b.db), eventos);
    const [item] = await b.q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, 'Tomate', 'un', 0) returning id::text as id`, [e.t]);

    const nota: any = await recebimentos.create(e.t, { fornecedorId: f.id, notaRef: '909', vencimento: emDias(10), itens: [{ itemId: item.id, qtdEsperada: 1, qtdRecebida: 1, custoUnitario: 900 }] } as any, e.centro);
    expect(await recebimentos.confirmar(e.t, e.gerson.colaboradorId, 'gerente', nota.id, e.centro)).toMatchObject({ ok: true, contaSegurada: true });

    const [pedido] = await b.q(`insert into compra_lista (tenant_id, unidade_id, nome) values ($1, $2, 'Compras da semana') returning id::text as id`, [e.t, e.centro]);
    const [linha] = await b.q(`insert into compra_item (tenant_id, lista_id, item_id, quantidade, custo_unitario, fornecedor_id) values ($1, $2, $3, 1, 900, $4) returning id::text as id`, [e.t, pedido.id, item.id, f.id]);
    expect(await compras.receber(e.t, pedido.id, e.gerson.colaboradorId, { itens: [{ compraItemId: linha.id, qtdRecebida: 1, fornecedorId: f.id }] } as any, e.centro)).toMatchObject({ ok: true, contasSeguradas: 1 });

    await b.q(`update colaborador set senha_hash = $2 where id = $1`, [e.gerson.colaboradorId, await bcrypt.hash('senha-do-gerente', 4)]);
    const desfeito: any = await movimentacoes.desfazerRecebimento(e.t, { tipo: 'nota', id: nota.id }, { motivo: 'nota errada', senha: 'senha-do-gerente', chave: `chave-${randomUUID()}` }, e.centro, e.gerson as any);
    expect(desfeito).toMatchObject({ ok: true, previa: false, itens: [expect.anything()] });
  });
});
