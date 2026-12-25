import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ContasAPagarRotina } from './contas-a-pagar.rotina';
import { boletoDeTeste, cnpjDeTeste, DIA, emDias, montarContas, PIN, URL_PG, type ContasDeTeste, type EmpresaDeTeste } from './contas-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A VOLTA DAS CONTAS A PAGAR contra o Postgres: a empresa que começa, a conta que o servidor da loja lançou, corrigiu ou pagou sem o PIN, e o
// pagamento que aparece no extrato depois da baixa. O servidor da loja é o próprio Financeiro com a conferência desligada: é assim que ele
// grava lá, e o título chega aqui pelo sync. Sem TEST_PG_URL fica pulada. Dados inventados.

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('⚠️  TEST_PG_URL ausente — volta-das-contas-pg.spec PULADO');
jest.setTimeout(180_000);

const NADA = { empresas: 0, daLoja: 0, noExtrato: 0, falhas: 0 };
const tipos = (conta: any): string[] => conta.motivos.map((m: any) => m.tipo);

describe('a rotina das contas a pagar', () => {
  it('é desligada de fábrica: só com CONTAS_CONFERIDAS=1, nunca no servidor da loja, uma volta por vez; sem a 613 não derruba', async () => {
    const antes = { c: process.env.CONTAS_CONFERIDAS, e: process.env.EDGE_MODE };
    const contas = { volta: jest.fn(async () => ({ ...NADA })) };
    const rotina = new ContasAPagarRotina(contas as any);
    const erro = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      delete process.env.EDGE_MODE;
      for (const valor of [undefined, '', '0', 'true', 'sim']) {
        if (valor === undefined) delete process.env.CONTAS_CONFERIDAS;
        else process.env.CONTAS_CONFERIDAS = valor;
        await rotina.rodar();
      }
      process.env.CONTAS_CONFERIDAS = '1';
      process.env.EDGE_MODE = 'true';
      await rotina.rodar();
      expect(contas.volta).not.toHaveBeenCalled();

      delete process.env.EDGE_MODE;
      let soltar!: () => void;
      contas.volta.mockImplementationOnce(() => new Promise((r) => (soltar = () => r({ ...NADA }))));
      const primeira = rotina.rodar();
      await rotina.rodar(); // a anterior ainda não terminou
      expect(contas.volta).toHaveBeenCalledTimes(1);
      soltar();
      await primeira;

      contas.volta.mockRejectedValueOnce(Object.assign(new Error('relation "conta_pagar_ajuste" does not exist'), { code: '42P01' }));
      await expect(rotina.rodar()).resolves.toBeUndefined();
      expect(erro).not.toHaveBeenCalled();
      // Qualquer outra falha vai para o log, sem derrubar: a volta seguinte roda.
      contas.volta.mockRejectedValueOnce(Object.assign(new Error('deadlock detected'), { code: '40P01' }));
      await expect(rotina.rodar()).resolves.toBeUndefined();
      expect(erro).toHaveBeenCalledWith(expect.stringContaining('[40P01] deadlock detected'));
      await rotina.rodar();
      expect(contas.volta).toHaveBeenCalledTimes(4);
    } finally {
      erro.mockRestore();
      for (const [k, v] of [['CONTAS_CONFERIDAS', antes.c], ['EDGE_MODE', antes.e]] as const)
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
  });
});

descrever('Contas a pagar — a volta da rotina (Postgres)', () => {
  let b: ContasDeTeste;
  beforeAll(async () => {
    b = montarContas('volta');
    await b.subir();
  });
  afterAll(() => b?.descer());
  beforeEach(() => {
    delete process.env.EDGE_MODE;
    process.env.CONTAS_CONFERIDAS = '1';
  });

  /** No servidor da loja não há esta conferência: o Financeiro de lá grava como sempre gravou. */
  const naLoja = async <T>(fazer: () => Promise<T>): Promise<T> => {
    delete process.env.CONTAS_CONFERIDAS;
    try {
      return await fazer();
    } finally {
      process.env.CONTAS_CONFERIDAS = '1';
    }
  };
  /** O gerente lança no computador da loja. Devolve o id do título. */
  const lancouNaLoja = async (e: EmpresaDeTeste, o: { centavos: number; descricao?: string; vencimento?: string; fornecedorId?: string; loja?: string; origem?: string }): Promise<string> => {
    const t: any = await naLoja(() =>
      b.financeiro.criar(
        e.t, e.gerson.colaboradorId, 'gerente', { tipo: 'pagar', descricao: o.descricao ?? 'Gelo da semana', valor: o.centavos / 100, vencimento: o.vencimento ?? emDias(5), fornecedorId: o.fornecedorId } as any,
        o.loja ?? e.centro, o.origem ? ({ origem: o.origem, origemId: randomUUID() } as any) : {},
      ));
    return String(t.id);
  };
  const pagouNaLoja = (e: EmpresaDeTeste, tituloId: string) => naLoja(() => b.financeiro.pagar(e.t, e.gerson.colaboradorId, 'gerente', tituloId, { data: DIA, forma: 'pix' } as any, e.centro));
  const naLista = async (e: EmpresaDeTeste, id: string): Promise<any> => ((await b.leitura.listar(e.paulo, null, {})) as any).itens.find((i: any) => i.id === id);

  it('a empresa começa uma vez só: desde quando vale, o retrato de cada fornecedor e as contas de todo mês; o que é de antes não é julgado', async () => {
    const e = await b.novaEmpresa({ comecada: false });
    const cnpj = cnpjDeTeste(60);
    const f = await b.fornecedor(e, { nome: 'Verduras do Vale', cnpj, telefone: '(11) 3000-0000' });
    const deAntes = await lancouNaLoja(e, { centavos: 5_000, fornecedorId: f });
    // Duas voltas ao mesmo tempo (dois processos da API no ar durante um deploy).
    const [uma, outra] = await Promise.all([b.volta.volta(e.t), b.volta.volta(e.t)]);
    expect(uma.empresas + outra.empresas).toBe(1);
    expect([uma.falhas, outra.falhas, uma.daLoja, outra.daLoja]).toEqual([0, 0, 0, 0]);
    const ligada = await b.q(`select ligada_em from conta_pagar_ajuste where tenant_id = $1`, [e.t]);
    expect(ligada).toHaveLength(1);
    expect(await b.q(`select cnpj, telefone, confirmado_em from fornecedor_recebe where fornecedor_id = $1`, [f])).toEqual([{ cnpj, telefone: '(11) 3000-0000', confirmado_em: null }]);
    expect((await b.q(`select count(*)::int as n from conta_todo_mes where tenant_id = $1`, [e.t]))[0].n).toBe(8);

    expect(await b.volta.volta(e.t)).toEqual(NADA);
    expect(await b.q(`select ligada_em from conta_pagar_ajuste where tenant_id = $1`, [e.t])).toEqual(ligada);
    // A conta de antes segue na lista, como estava, e só o presidente dá a baixa dela agora.
    expect(await b.contaDoTitulo(deAntes)).toBeUndefined();
    expect(await naLista(e, deAntes)).toMatchObject({ situacao: 'vencelogo', chips: [] });
    // O retrato é o de quando começou: a mudança de depois, sem o PIN, não entra nele.
    await b.q(`update fornecedor set cnpj = $2 where id = $1`, [f, cnpjDeTeste(61)]);
    await b.volta.volta(e.t);
    expect((await b.q(`select cnpj from fornecedor_recebe where fornecedor_id = $1`, [f]))[0].cnpj).toBe(cnpj);
  });

  it('o fornecedor cadastrado depois ganha o retrato na volta seguinte: a troca feita na loja, sem o PIN, não vira o que vale', async () => {
    const [e, outra] = [await b.novaEmpresa(), await b.novaEmpresa()];
    const cnpj = cnpjDeTeste(66);
    const f = await b.fornecedor(e, { nome: 'Gelo Norte', cnpj, telefone: '(11) 3000-0000' });
    const daOutra = await b.fornecedor(outra, { nome: 'Gelo Norte', cnpj });
    const retrato = (id: string) => b.q(`select cnpj, telefone, confirmado_em from fornecedor_recebe where fornecedor_id = $1`, [id]);
    expect(await retrato(f)).toEqual([]);
    expect(await b.volta.volta(e.t)).toEqual(NADA);
    const deQuandoChegou = [{ cnpj, telefone: '(11) 3000-0000', confirmado_em: null }];
    expect(await retrato(f)).toEqual(deQuandoChegou);
    expect(await retrato(daOutra)).toEqual([]);

    await b.q(`update fornecedor set cnpj = $2, telefone = $3 where id = $1`, [f, cnpjDeTeste(67), '(11) 3000-0001']);
    await b.volta.volta(e.t);
    expect(await retrato(f)).toEqual(deQuandoChegou);
    expect((await b.recebe.ver(e.paulo, f)).mudouSemPin.map((m) => m.campo)).toEqual(['cnpj', 'telefone']);
  });

  it('a conta lançada no computador da loja sem o PIN aparece em "A conferir", e o PIN lança a mesma', async () => {
    const e = await b.novaEmpresa();
    const titulo = await lancouNaLoja(e, { centavos: 10_000 });
    expect(await b.volta.volta(e.t)).toEqual({ ...NADA, daLoja: 1 });
    const conta = await b.contaDoTitulo(titulo);
    expect(conta).toMatchObject({ situacao: 'conferir', porque: 'sem_pin', origem: 'servidor_da_loja', mandada_por_nome: 'Gerson', unidade_id: e.centro });
    expect(await b.trilha(conta.id)).toEqual(['chegou', 'conferida']);
    expect(await naLista(e, conta.id)).toMatchObject({ situacao: 'conferir', origemNome: expect.stringMatching(/loja/i) });
    expect(await b.volta.volta(e.t)).toEqual(NADA);

    const r = await b.contas.lancar(e.paulo, null, conta.id, { categoria: 'outra', versao: await b.versao(e.paulo, conta.id), pin: PIN });
    expect(r).toMatchObject({ tituloId: titulo });
    expect((await b.titulos(e.t)).map((t) => [t.id, t.status])).toEqual([[titulo, 'aberto']]);
    expect(await b.volta.volta(e.t)).toEqual(NADA);
  });

  it('a que passa do dobro da média fica segurada com o título que a loja criou; liberar não cria outro, e descartar o cancela', async () => {
    const e = await b.novaEmpresa();
    const f = await b.fornecedor(e, { nome: 'Verduras do Vale', cnpj: cnpjDeTeste(62) });
    await b.pagou(e, f, { centavos: 10_000, vezes: 3 });
    const [cara, outra] = [await lancouNaLoja(e, { centavos: 50_000, fornecedorId: f }), await lancouNaLoja(e, { centavos: 60_000, fornecedorId: f })];
    expect(await b.volta.volta(e.t)).toEqual({ ...NADA, daLoja: 2 });
    const [conta, segunda] = [await b.contaDoTitulo(cara), await b.contaDoTitulo(outra)];
    expect([conta.situacao, segunda.situacao]).toEqual(['segurada', 'segurada']);
    expect(tipos(conta)).toEqual(['valor_acima']);
    // Segurada, ela não pede para ser paga.
    expect(((await b.leitura.primeiro(e.paulo, null)) as any).contas).toEqual([]);

    await b.contas.liberar(e.paulo, null, conta.id, { liguei: true, motivo: 'Foi a compra da festa.', versao: await b.versao(e.paulo, conta.id), pin: PIN });
    await b.contas.descartar(e.paulo, null, segunda.id, { motivo: 'repetida', versao: await b.versao(e.paulo, segunda.id) });
    const titulos = await b.titulos(e.t);
    expect(titulos).toHaveLength(5);
    expect(titulos.find((t) => t.id === cara)?.status).toBe('aberto');
    expect(titulos.find((t) => t.id === outra)?.status).toBe('cancelado');
    expect(await b.volta.volta(e.t)).toEqual(NADA);
  });

  it('a conta da mercadoria recebida na loja entra lançada; a do dobro da média, segurada', async () => {
    const e = await b.novaEmpresa();
    const f = await b.fornecedor(e, { nome: 'Verduras do Vale', cnpj: cnpjDeTeste(63) });
    await b.pagou(e, f, { centavos: 10_000, vezes: 3 });
    const normal = await lancouNaLoja(e, { centavos: 12_000, fornecedorId: f, origem: 'recebimento' });
    const cara = await lancouNaLoja(e, { centavos: 90_000, fornecedorId: f, origem: 'recebimento' });
    const semFornecedor = await lancouNaLoja(e, { centavos: 7_000, origem: 'compra' });
    expect((await b.volta.volta(e.t)).daLoja).toBe(3);
    const lancada = await b.contaDoTitulo(normal);
    expect(lancada).toMatchObject({ situacao: 'lancada', origem: 'recebimento' });
    expect(await b.trilha(lancada.id)).toEqual(['lancada_do_recebimento']);
    expect(await b.contaDoTitulo(cara)).toMatchObject({ situacao: 'segurada', origem: 'recebimento', titulo_id: cara });
    expect(await b.contaDoTitulo(semFornecedor)).toMatchObject({ situacao: 'lancada', origem: 'compra' });
  });

  it('a que a loja pagou sem a prova não some: aparece paga e sem o comprovante, e a suspeita não ensina a média nem o banco', async () => {
    const e = await b.novaEmpresa();
    const f = await b.fornecedor(e, { nome: 'Verduras do Vale', cnpj: cnpjDeTeste(64) });
    await b.pagou(e, f, { banco: '001', centavos: 10_000, vezes: 3 });
    const titulo = await lancouNaLoja(e, { centavos: 50_000, fornecedorId: f });
    await b.volta.volta(e.t);
    const { id } = await b.contaDoTitulo(titulo);
    await pagouNaLoja(e, titulo);
    expect(await b.volta.volta(e.t)).toEqual({ ...NADA, daLoja: 1 });
    const paga = await b.conta(id);
    expect(paga.situacao).toBe('lancada');
    expect(tipos(paga)).toEqual(['valor_acima']);
    expect((await b.trilha(id)).at(-1)).toBe('paga_na_loja');
    expect(await naLista(e, id)).toMatchObject({ situacao: 'paga', chips: [{ tipo: 'sem_comprovante', nome: 'Sem o comprovante' }] });
    const gaveta: any = await b.leitura.ver(e.paulo, null, id);
    expect(JSON.stringify(gaveta.oQueAconteceu)).toContain('sem o PIN e sem o comprovante');
    expect(await b.volta.volta(e.t)).toEqual(NADA);
    // Se os R$ 500 tivessem entrado na média, R$ 250 passariam.
    const r = await b.lancar(e.paulo, null, { lojaId: e.centro, valor: 250, vencimento: emDias(6), fornecedorId: f, descricao: 'Outra compra' });
    expect(r.situacao).toBe('segurada');

    // A lançada com o PIN e paga na loja também fica sem o comprovante; a de antes de a conferência ligar, não.
    const lancada = await b.lancar(e.paulo, null, { lojaId: e.centro, valor: 110, vencimento: emDias(6), fornecedorId: f, descricao: 'Mais uma compra' });
    await pagouNaLoja(e, lancada.tituloId as string);
    expect(await naLista(e, lancada.id)).toMatchObject({ situacao: 'paga', chips: [{ tipo: 'sem_comprovante' }] });
    expect(await b.volta.volta(e.t)).toEqual(NADA);
  });

  it('a que mudou de valor no computador da loja volta para "A conferir", com o de antes e o de agora', async () => {
    const e = await b.novaEmpresa();
    const { id, tituloId } = await b.lancar(e.paulo, null, { lojaId: e.centro, valor: 100, vencimento: emDias(6), descricao: 'Conserto da porta' });
    await naLoja(() => b.financeiro.atualizar(e.t, e.gerson.colaboradorId, 'gerente', tituloId as string, { valor: 180 } as any, e.centro));
    expect(await b.volta.volta(e.t)).toEqual({ ...NADA, daLoja: 1 });
    expect(await b.conta(id)).toMatchObject({ situacao: 'conferir', porque: 'mudou_na_loja', titulo_id: tituloId });
    const [ultima] = await b.q(`select acao, detalhe from conta_pagar_evento where conta_id = $1 order by criado_em desc, id limit 1`, [id]);
    expect(ultima).toEqual({ acao: 'mudou_na_loja', detalhe: { deCentavos: 10_000, paraCentavos: 18_000 } });
    // Quem não vê valores não recebe os dois números.
    expect(JSON.stringify(((await b.leitura.ver(e.gerson, e.centro, id)) as any).oQueAconteceu)).not.toContain('180,00');
    expect(await b.volta.volta(e.t)).toEqual(NADA);
    await b.contas.lancar(e.paulo, null, id, { categoria: 'outra', versao: await b.versao(e.paulo, id), pin: PIN });
    expect((await b.titulos(e.t)).map((t) => [t.id, t.valor])).toEqual([[tituloId, '180.00']]);
    expect(await b.volta.volta(e.t)).toEqual(NADA);
  });

  it('o que não tem o que fazer não ocupa a vez: a conta "aberta" já coberta pelas baixas não volta a cada rodada', async () => {
    const e = await b.novaEmpresa();
    const { id, tituloId } = await b.lancar(e.paulo, null, { lojaId: e.centro, valor: 100, vencimento: emDias(6), descricao: 'Conta de versão antiga' });
    // Como versões antigas deixavam: o valor corrigido para baixo, coberto pela baixa, e o título ainda "aberto".
    await b.q(`update titulo_financeiro set valor = 90 where id = $1`, [tituloId]);
    await b.q(`insert into lancamento_caixa (tenant_id, unidade_id, titulo_id, tipo, valor, data, forma, descricao) values ($1, $2, $3, 'saida', 90, $4, 'pix', 'baixa de antes')`, [e.t, e.centro, tituloId, DIA]);
    const espiao = jest.spyOn(b.gravacao, 'acompanhar');
    try {
      expect(await b.volta.volta(e.t)).toEqual(NADA);
      expect(espiao).not.toHaveBeenCalled();
    } finally {
      espiao.mockRestore();
    }
    expect(await naLista(e, id)).toMatchObject({ situacao: 'paga' });
  });

  it('a conta que se repete: a próxima nasce da baixa e entra sozinha, sem outro PIN', async () => {
    const e = await b.novaEmpresa();
    const { id, tituloId } = await b.lancar(e.paulo, null, { lojaId: e.centro, valor: 99.9, vencimento: emDias(1), descricao: 'Internet', categoria: 'internet', recorrencia: 'mensal' });
    await b.contas.baixaComPin(e.paulo, null, id, { chave: `baixa-${randomUUID()}`, pagoEm: DIA, versao: await b.versao(e.paulo, id), pin: PIN });
    const proxima = (await b.titulos(e.t)).find((t) => t.id !== tituloId)!;
    expect(proxima).toMatchObject({ status: 'aberto', origem: 'recorrencia', valor: '99.90' });
    expect(await b.volta.volta(e.t)).toEqual({ ...NADA, daLoja: 1 });
    const conta = await b.contaDoTitulo(proxima.id);
    expect(conta).toMatchObject({ situacao: 'lancada', categoria: 'internet' });
    expect(await b.trilha(conta.id)).toEqual(['repetiu']);
    expect((await naLista(e, conta.id)).chips.map((c: any) => c.tipo)).toEqual(['corta']);
  });

  it('o pagamento da baixa com o PIN aparece no extrato depois: a prova ganha a linha do banco, uma vez só; em dinheiro não há linha', async () => {
    const e = await b.novaEmpresa();
    const pagar = async (valor: number, descricao: string) => {
      const { id } = await b.lancar(e.paulo, null, { lojaId: e.centro, valor, vencimento: emDias(1), descricao });
      await b.contas.baixaComPin(e.paulo, null, id, { chave: `baixa-${randomUUID()}`, pagoEm: DIA, versao: await b.versao(e.paulo, id), pin: PIN });
      return id;
    };
    const [um, dois, emDinheiro] = [await pagar(77.7, 'Gás de cozinha'), await pagar(77.7, 'Gás de cozinha, outra vez'), await pagar(55, 'Chaveiro')];
    await b.q(`update lancamento_caixa x set forma = 'dinheiro' from conta_pagar_baixa p where p.conta_id = $1 and x.id = p.lancamento_id`, [emDinheiro]);
    expect(await b.volta.volta(e.t)).toEqual(NADA);

    // Uma linha do mesmo valor para duas baixas, uma do valor em dinheiro, uma de outra loja e uma antiga demais.
    const [linha] = await b.extrato(e, e.centro, [
      { centavos: 7_770, data: DIA, descricao: 'PIX ENVIADO GAS' }, { centavos: 5_500, data: DIA, descricao: 'PIX ENVIADO CHAVEIRO' }, { centavos: 7_770, data: emDias(-20), descricao: 'PIX ENVIADO GAS' },
    ]);
    await b.extrato(e, e.praia, [{ centavos: 7_770, data: DIA, descricao: 'PIX ENVIADO GAS' }]);
    expect(await b.volta.volta(e.t)).toEqual({ ...NADA, noExtrato: 1 });
    const linhas = [...(await b.baixas(um)), ...(await b.baixas(dois))].map((x) => x.linha).filter(Boolean);
    expect(linhas).toEqual([linha]);
    expect((await b.baixas(emDinheiro))[0].linha).toBeNull();
    const comLinha = (await b.baixas(um))[0].linha ? um : dois;
    expect((await b.trilha(comLinha)).at(-1)).toBe('apareceu_no_extrato');
    // A baixa já valia: nada foi lançado de novo no caixa.
    expect(await b.caixa(e.t)).toHaveLength(3);
    expect(await b.volta.volta(e.t)).toEqual(NADA);
  });

  it('o que falha sai da frente dos outros por meia hora, e o log não leva o que estava na consulta', async () => {
    const e = await b.novaEmpresa();
    const [ruim, boa] = [await lancouNaLoja(e, { centavos: 1_100, descricao: 'A que falha' }), await lancouNaLoja(e, { centavos: 1_200, descricao: 'A que passa' })];
    const deVerdade = b.gravacao.acompanhar.bind(b.gravacao);
    const espiao = jest.spyOn(b.gravacao, 'acompanhar').mockImplementation(async (t, id, lugar) => {
      if (id !== ruim) return deVerdade(t, id, lugar);
      throw Object.assign(new Error(`Failed query: insert into conta_pagar …\nparams: chave-pix-de-alguem`), { cause: Object.assign(new Error('deadlock detected'), { code: '40P01' }) });
    });
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const relogio = jest.spyOn(Date, 'now');
    try {
      expect(await b.volta.volta(e.t)).toEqual({ ...NADA, daLoja: 1, falhas: 1 });
      expect(await b.contaDoTitulo(boa)).toMatchObject({ situacao: 'conferir' });
      expect(log.mock.calls).toEqual([[expect.stringContaining(`${ruim}: [40P01] deadlock detected`)]]);
      expect(JSON.stringify(log.mock.calls)).not.toContain('chave-pix-de-alguem');
      // Descansando: não é tentada de novo a cada 3 minutos.
      expect(await b.volta.volta(e.t)).toEqual(NADA);
      espiao.mockImplementation(deVerdade);
      relogio.mockReturnValue(new Date().getTime() + 31 * 60_000);
      expect(await b.volta.volta(e.t)).toEqual({ ...NADA, daLoja: 1 });
    } finally {
      relogio.mockRestore();
      log.mockRestore();
      espiao.mockRestore();
    }
    expect(await b.contaDoTitulo(ruim)).toMatchObject({ situacao: 'conferir' });
  });

  it('o boleto que chega depois da mercadoria recebida na loja entra na conta que ela criou', async () => {
    const e = await b.novaEmpresa();
    const cnpj = cnpjDeTeste(65);
    const f = await b.fornecedor(e, { nome: 'Verduras do Vale', cnpj });
    await b.pagou(e, f, { banco: '001', centavos: 20_000 });
    const titulo = await lancouNaLoja(e, { centavos: 21_000, fornecedorId: f, origem: 'recebimento' });
    await b.volta.volta(e.t);
    const documento = await b.documento(e, { beneficiario: 'Verduras do Vale', cnpj, boleto: boletoDeTeste({ banco: '001', centavos: 21_000, vencimento: emDias(7) }) });
    const r = await b.peloMister.conferirODocumento(e.paulo, documento, randomUUID());
    expect(r).toMatchObject({ como: 'lancada', tituloId: titulo });
    expect((await b.titulos(e.t)).map((t) => t.id)).toContain(titulo);
    expect(await b.titulos(e.t)).toHaveLength(2);
  });
});
