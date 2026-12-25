import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ComprasService } from '../compras/compras.service';
import { MovimentacoesService } from '../estoque/movimentacoes.service';
import { RecebimentoService } from '../recebimento/recebimento.service';
import { cnpjDeTeste, codigo, DIA, emDias, montarContas, PIN, URL_PG, type ContasDeTeste, type EmpresaDeTeste } from './contas-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS PORTAS DE ANTES com a conferência ligada: o Financeiro e o cadastro de fornecedor recusam o que agora pede o PIN, e a conta que nasce
// da mercadoria (Estoque › Recebimento e Estoque › Pedidos) passa pela conferência na mesma transação. Contra o Postgres, com os serviços de
// verdade. Desligada, tudo segue como hoje: as specs de cada módulo provam, sem mudança. Sem TEST_PG_URL fica pulada. Dados inventados.

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('⚠️  TEST_PG_URL ausente — contas-portas-antigas-pg.spec PULADO');
jest.setTimeout(180_000);

descrever('Contas a pagar — as portas de antes com a conferência ligada (Postgres)', () => {
  let b: ContasDeTeste;
  const eventos = { emit: () => true } as any;
  beforeAll(async () => {
    b = montarContas('portas');
    await b.subir();
  });
  afterAll(() => b?.descer());
  beforeEach(() => {
    delete process.env.EDGE_MODE;
    process.env.CONTAS_CONFERIDAS = '1';
  });

  /** Um fornecedor com três contas pagas de R$ 100: acima de R$ 200 passa do dobro da média dele. */
  const deSempre = async (e: EmpresaDeTeste, n: number, nome = 'Verduras do Vale') => {
    const id = await b.fornecedor(e, { nome, cnpj: cnpjDeTeste(n), telefone: '(11) 3000-0000', email: 'vendas@vale.test' });
    await b.pagou(e, id, { centavos: 10_000, vezes: 3 });
    return id;
  };

  // ── o Financeiro e o cadastro do fornecedor ──

  it('lançar, mudar o valor, pagar, estornar e cancelar uma conta a pagar pela porta de antes: 409 com o motivo e o caminho, sem gravar', async () => {
    const e = await b.novaEmpresa();
    const quem = [e.t, e.paulo.colaboradorId, 'presidente'] as const;
    const { id, tituloId } = await b.lancar(e.paulo, null, { lojaId: e.centro, valor: 100, vencimento: emDias(5), descricao: 'Conserto da porta' });
    const [antes, caixa] = [await b.titulos(e.t), await b.caixa(e.t)];
    const nova = { tipo: 'pagar', descricao: 'Outra', valor: 50 } as any;
    await expect(b.financeiro.criar(...quem, nova, e.centro)).rejects.toMatchObject({ status: 409, ...codigo('CONTA_PEDE_CONFERENCIA') });
    const outroFornecedor = await b.fornecedor(e, { nome: 'Gelo Norte' });
    for (const mudanca of [{ valor: 101 }, { valor: 100, fornecedorId: outroFornecedor }, { valor: 100, fotoRef: 'https://exemplo.test/x.jpg' }, { valor: 100, tipo: 'receber' }])
      await expect(b.financeiro.atualizar(...quem, tituloId as string, { descricao: 'Conserto da porta', ...mudanca } as any, e.centro)).rejects.toMatchObject({ status: 409, ...codigo('CONTA_CONFERIDA_NAO_MUDA') });
    await expect(b.financeiro.pagar(...quem, tituloId as string, { forma: 'pix' } as any, e.centro)).rejects.toMatchObject({ status: 409, ...codigo('BAIXA_PEDE_PROVA') });
    await expect(b.financeiro.cancelar(...quem, tituloId as string, e.centro)).rejects.toMatchObject({ status: 409, ...codigo('CONTA_PEDE_O_PRESIDENTE') });
    expect(await b.titulos(e.t)).toEqual(antes);
    expect(await b.caixa(e.t)).toEqual(caixa);

    // O que não foi conferido segue mudando por lá: o vencimento, a descrição, a categoria e a repetição.
    await b.financeiro.atualizar(...quem, tituloId as string, { descricao: 'Conserto da porta da cozinha', valor: 100, vencimento: emDias(9), categoria: 'manutencao', recorrencia: 'mensal' } as any, e.centro);
    expect(await b.titulos(e.t)).toEqual([expect.objectContaining({ id: tituloId, valor: '100.00', vencimento: emDias(9), descricao: 'Conserto da porta da cozinha' })]);
    expect((await b.leitura.ver(e.paulo, null, id)).vencimento).toBe(emDias(9));

    // Paga com a prova, a baixa também só se desfaz por aqui.
    await b.contas.baixaComPin(e.paulo, null, id, { chave: `baixa-${randomUUID()}`, pagoEm: DIA, versao: await b.versao(e.paulo, id), pin: PIN });
    await expect(b.financeiro.estornar(...quem, tituloId as string, e.centro)).rejects.toMatchObject({ status: 409, ...codigo('CONTA_PEDE_O_PRESIDENTE') });
    expect((await b.titulos(e.t)).find((t) => t.id === tituloId)?.status).toBe('pago');
  });

  it('a conta a receber segue como sempre: lança, muda, recebe, estorna e cancela', async () => {
    const e = await b.novaEmpresa();
    const quem = [e.t, e.gerson.colaboradorId, 'gerente'] as const;
    const t: any = await b.financeiro.criar(...quem, { tipo: 'receber', descricao: 'Evento', valor: 300, vencimento: emDias(3) } as any, e.centro);
    await b.financeiro.atualizar(...quem, t.id, { descricao: 'Evento de sábado', valor: 350, vencimento: emDias(3) } as any, e.centro);
    expect(await b.financeiro.pagar(...quem, t.id, { forma: 'pix' } as any, e.centro)).toMatchObject({ ok: true, quitado: true });
    await b.financeiro.estornar(...quem, t.id, e.centro);
    await b.financeiro.cancelar(...quem, t.id, e.centro);
    expect(await b.q(`select status, valor::numeric(14, 2)::text as valor from titulo_financeiro where id = $1`, [t.id])).toEqual([{ status: 'cancelado', valor: '350.00' }]);
    // E virar "a pagar" por aqui seria um lançamento sem conferência.
    const outra: any = await b.financeiro.criar(...quem, { tipo: 'receber', descricao: 'Outro evento', valor: 80 } as any, e.centro);
    await expect(b.financeiro.atualizar(...quem, outra.id, { tipo: 'pagar', descricao: 'Outro evento', valor: 80 } as any, e.centro)).rejects.toMatchObject(codigo('CONTA_CONFERIDA_NAO_MUDA'));
    // A volta da rotina também não olha a conta a receber.
    expect(await b.volta.volta(e.t)).toEqual({ empresas: 0, daLoja: 0, noExtrato: 0, falhas: 0 });
  });

  it('o CNPJ, o telefone e o e-mail do fornecedor não mudam pelo cadastro de sempre; o resto, sim', async () => {
    const e = await b.novaEmpresa();
    const cnpj = cnpjDeTeste(70);
    const f = await b.fornecedor(e, { nome: 'Verduras do Vale', cnpj, telefone: '(11) 3000-0000', email: 'vendas@vale.test' });
    for (const mudanca of [{ cnpj: cnpjDeTeste(71) }, { telefone: '(11) 3000-0001' }, { email: 'outro@vale.test' }])
      await expect(b.fornecedores.update(e.t, f, { nome: 'Verduras do Vale', ...mudanca } as any)).rejects.toMatchObject({ status: 409, ...codigo('FORNECEDOR_PEDE_PIN') });
    // Os mesmos dados, escritos com a máscara, não são mudança.
    await b.fornecedores.update(e.t, f, { nome: 'Verduras do Vale Ltda', cnpj: `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`, telefone: '(11) 3000-0000', email: 'vendas@vale.test' } as any);
    expect(await b.q(`select nome, cnpj, telefone, email from fornecedor where id = $1`, [f])).toEqual([{ nome: 'Verduras do Vale Ltda', cnpj, telefone: '(11) 3000-0000', email: 'vendas@vale.test' }]);
    // Cadastrar um novo continua livre: é o retrato dele que passa a valer.
    const novo: any = await b.fornecedores.create(e.t, { nome: 'Gelo Norte', cnpj: cnpjDeTeste(72) } as any);
    expect(novo.id).toBeTruthy();
    process.env.CONTAS_CONFERIDAS = '0';
    await b.fornecedores.update(e.t, f, { nome: 'Verduras do Vale Ltda', telefone: '(11) 3000-0001' } as any);
    expect((await b.q(`select telefone from fornecedor where id = $1`, [f]))[0].telefone).toBe('(11) 3000-0001');
  });

  // ── a conta que nasce da mercadoria ──

  describe('a mercadoria recebida', () => {
    const servicos = () => ({
      recebimentos: new RecebimentoService(b.db, b.auditoria, eventos, b.quemRecebe),
      compras: new ComprasService(b.db, eventos, b.auditoria, b.quemRecebe),
      movimentacoes: new MovimentacoesService(b.db, new AuditoriaService(b.db), eventos),
    });
    const insumo = async (e: EmpresaDeTeste, nome: string): Promise<string> =>
      (await b.q(`insert into item_estoque (tenant_id, nome, unidade_medida, custo_medio) values ($1, $2, 'un', 0) returning id::text as id`, [e.t, nome]))[0].id;
    const saldo = async (item: string) =>
      Number((await b.q(`select coalesce(sum(case tipo when 'entrada' then quantidade when 'saida' then -quantidade else quantidade end), 0)::float8 as s from movimento_estoque where item_id = $1`, [item]))[0].s);
    const nota = async (e: EmpresaDeTeste, fornecedorId: string, item: string, custo: number): Promise<string> =>
      ((await servicos().recebimentos.create(e.t, { fornecedorId, notaRef: '909', vencimento: emDias(10), itens: [{ itemId: item, qtdEsperada: 1, qtdRecebida: 1, custoUnitario: custo }] } as any, e.centro)) as any).id;
    const contasDe = (origemId: string) => b.q(`select id::text as id, situacao, origem, titulo_id::text as titulo_id, valor_centavos::int as centavos, mandada_por_nome from conta_pagar where origem_id = $1 order by criado_em, id`, [origemId]);
    const titulosDe = (origemId: string) => b.q(`select id::text as id, valor::numeric(14, 2)::text as valor, status, origem from titulo_financeiro where origem_id = $1 order by created_at, id`, [origemId]);

    it('a nota avulsa acima do dobro da média: a mercadoria entra no estoque, e a conta fica segurada até o presidente liberar', async () => {
      const e = await b.novaEmpresa();
      const f = await deSempre(e, 73);
      const tomate = await insumo(e, 'Tomate');
      const { recebimentos } = servicos();
      const normal = await nota(e, f, tomate, 150);
      expect(await recebimentos.confirmar(e.t, e.gerson.colaboradorId, 'gerente', normal, e.centro)).toEqual({ ok: true, entradas: 1 });
      expect(await titulosDe(normal)).toEqual([expect.objectContaining({ valor: '150.00', status: 'aberto', origem: 'recebimento' })]);
      expect(await contasDe(normal)).toEqual([]);

      const cara = await nota(e, f, tomate, 900);
      expect(await recebimentos.confirmar(e.t, e.gerson.colaboradorId, 'gerente', cara, e.centro)).toEqual({ ok: true, entradas: 1, contaSegurada: true });
      expect(await saldo(tomate)).toBe(2);
      expect(await titulosDe(cara)).toEqual([]);
      const [conta] = await contasDe(cara);
      expect(conta).toMatchObject({ situacao: 'segurada', origem: 'recebimento', titulo_id: null, centavos: 90_000, mandada_por_nome: 'Gerson' });
      expect(await b.trilha(conta.id)).toEqual(['chegou', 'segurada']);

      const r = await b.contas.liberar(e.paulo, null, conta.id, { liguei: true, motivo: 'Foi a compra da festa.', versao: await b.versao(e.paulo, conta.id), pin: PIN });
      expect(await titulosDe(cara)).toEqual([expect.objectContaining({ id: r.tituloId, valor: '900.00', status: 'aberto', origem: 'recebimento' })]);
      // A que entrou direto a rotina adota, sem pedir nada a ninguém.
      expect((await b.volta.volta(e.t)).daLoja).toBe(1);
      expect(await contasDe(normal)).toEqual([expect.objectContaining({ situacao: 'lancada' })]);
    });

    it('o pedido com dois fornecedores: só a conta que passou do dobro fica segurada; sem a chave ligada, as duas entram', async () => {
      const e = await b.novaEmpresa();
      const [vale, gelo] = [await deSempre(e, 74), await deSempre(e, 75, 'Gelo Norte')];
      const [tomate, saco] = [await insumo(e, 'Tomate'), await insumo(e, 'Saco de gelo')];
      const receber = async () => {
        const [{ id }] = await b.q(`insert into compra_lista (tenant_id, unidade_id, nome) values ($1, $2, 'Compras da semana') returning id::text as id`, [e.t, e.centro]);
        const linha = async (item: string, custo: number, fornecedorId: string) =>
          (await b.q(`insert into compra_item (tenant_id, lista_id, item_id, quantidade, custo_unitario, fornecedor_id) values ($1, $2, $3, 1, $4, $5) returning id::text as id`, [e.t, id, item, custo, fornecedorId]))[0].id;
        // De onde veio cada item, como a pessoa diz ao receber.
        const itens = [{ compraItemId: await linha(tomate, 900, vale), qtdRecebida: 1, fornecedorId: vale }, { compraItemId: await linha(saco, 120, gelo), qtdRecebida: 1, fornecedorId: gelo }];
        return { id, r: (await servicos().compras.receber(e.t, id, e.gerson.colaboradorId, { itens } as any, e.centro)) as any };
      };
      const ligada = await receber();
      expect(ligada.r).toMatchObject({ ok: true, contasAPagar: 1, contasSeguradas: 1 });
      expect(await titulosDe(ligada.id)).toEqual([expect.objectContaining({ valor: '120.00', origem: 'compra' })]);
      expect(await contasDe(ligada.id)).toEqual([expect.objectContaining({ situacao: 'segurada', origem: 'compra', centavos: 90_000 })]);

      process.env.CONTAS_CONFERIDAS = '0';
      const desligada = await receber();
      expect(desligada.r).toMatchObject({ ok: true, contasAPagar: 2 });
      expect(desligada.r.contasSeguradas).toBeUndefined();
      expect((await titulosDe(desligada.id)).map((t) => t.valor).sort()).toEqual(['120.00', '900.00']);
      expect(await contasDe(desligada.id)).toEqual([]);
    });

    it('se a conferência falhar, o recebimento inteiro volta: nem estoque sem conta, nem conta sem estoque', async () => {
      const e = await b.novaEmpresa();
      const f = await deSempre(e, 76);
      const tomate = await insumo(e, 'Tomate');
      const id = await nota(e, f, tomate, 900);
      const caiu = new RecebimentoService(b.db, b.auditoria, eventos, { segurarAContaDaMercadoria: async () => { throw new Error('o banco caiu no meio'); } });
      await expect(caiu.confirmar(e.t, e.gerson.colaboradorId, 'gerente', id, e.centro)).rejects.toThrow('o banco caiu no meio');
      expect(await saldo(tomate)).toBe(0);
      expect([await titulosDe(id), await contasDe(id)]).toEqual([[], []]);
      expect(await servicos().recebimentos.confirmar(e.t, e.gerson.colaboradorId, 'gerente', id, e.centro)).toMatchObject({ contaSegurada: true });
    });

    it('desfazer o recebimento inteiro diz que a conta está segurada, e receber de novo não cria outra', async () => {
      const e = await b.novaEmpresa();
      const f = await deSempre(e, 77);
      const tomate = await insumo(e, 'Tomate');
      await b.q(`update colaborador set senha_hash = $2 where id = $1`, [e.gerson.colaboradorId, await bcrypt.hash('senha-do-gerente', 4)]);
      const { recebimentos, movimentacoes } = servicos();
      const id = await nota(e, f, tomate, 900);
      await recebimentos.confirmar(e.t, e.gerson.colaboradorId, 'gerente', id, e.centro);
      const [conta] = await contasDe(id);

      const doc = { tipo: 'nota' as const, id };
      const avisos = async (): Promise<string> => ((await movimentacoes.desfazerRecebimento(e.t, doc, { motivo: 'nota errada', previa: true }, e.centro, e.gerson as any)) as any).avisos.join(' ');
      const comAConferencia = await avisos();
      expect(comAConferencia).toContain('A conta a pagar desta nota está segurada em Financeiro › Contas a pagar.');
      expect(comAConferencia).toContain('o presidente pode descartá-la lá');
      expect(comAConferencia).not.toContain('não tem conta a pagar ligada');
      // No servidor da loja a tabela não existe: a frase é a de sempre, sem perguntar por ela.
      process.env.EDGE_MODE = 'true';
      expect(await avisos()).toContain('Esta nota não tem conta a pagar ligada');
      delete process.env.EDGE_MODE;

      await movimentacoes.desfazerRecebimento(e.t, doc, { motivo: 'nota errada', senha: 'senha-do-gerente', chave: `chave-${randomUUID()}` }, e.centro, e.gerson as any);
      expect(await saldo(tomate)).toBe(0);
      expect(await recebimentos.confirmar(e.t, e.gerson.colaboradorId, 'gerente', id, e.centro)).toMatchObject({ ok: true, contaMantida: true });
      expect(await contasDe(id)).toEqual([conta]);
      expect(await titulosDe(id)).toEqual([]);

      // Descartada pelo presidente, ela deixa de ser conta: o aviso volta a ser o de quem não tem nenhuma.
      await b.contas.descartar(e.paulo, null, conta.id, { motivo: 'nao_e_desta_empresa', versao: await b.versao(e.paulo, conta.id) });
      expect(await avisos()).toContain('Esta nota não tem conta a pagar ligada');
    });
  });
});
