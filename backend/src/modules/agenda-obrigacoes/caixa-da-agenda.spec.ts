import { somarDias } from '../../common/data';
import type { LeituraDoCaixa } from '../mister/mister-caixa-banco';
import { EMPRESA, idDaObrigacao, regimeDaEmpresa } from './agenda.regras';
import { janelaDaAgenda } from './base-da-agenda.service';
import type { Cadastro, EmpresaDaAgenda, LojaDaAgenda } from './cadastro-da-agenda';
import { comoSeFazOCaixa, oQueOExtratoDiz, pareceSer, saidasDoCaixa, type ContaNoCaixa, type Titulo } from './caixa-da-agenda';
import type { Obrigacao } from './obrigacao-da-agenda';
import type { Tipo } from './obrigacoes';

// De onde sai cada número do caixa: o que falta no extrato, o que uma conta digitada à mão parece ser e cada coisa uma vez só.
const HOJE = '2026-12-23';
const ATE = '2027-01-20';
const ONTEM = '2026-12-22';
const [CENTRO, NORTE, SERRA] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];

const loja = (id: string, nome: string, empresa = EMPRESA): LojaDaAgenda =>
  ({ id, nome, fuso: null, hoje: HOJE, empresa, cnpj: null, pessoas: 7, empregados: 7, folhaDasAdmissoes: null, feriados: [], taxa: { datas: [], papel: null, falta: null } });
const empresa = (lojas: LojaDaAgenda[], mais: Partial<EmpresaDaAgenda> = {}): EmpresaDaAgenda =>
  ({ lugar: EMPRESA, escopo: 'Empresa toda', cnpj: null, regime: regimeDaEmpresa([1]), fuso: null, hoje: HOJE, empregados: 7, lojas, matriz: lojas[0].id, ...mais });
const UMA: Cadastro = { lojas: [loja(CENTRO, 'Loja Centro')], empresas: [empresa([loja(CENTRO, 'Loja Centro')])] };
const LOJAS = [loja(CENTRO, 'Loja Centro'), loja(NORTE, 'Loja Norte')];
const DUAS: Cadastro = { lojas: LOJAS, empresas: [empresa(LOJAS)] };

describe('o que os extratos dizem', () => {
  /** Oito semanas de extrato, com R$ 800,00 em cada terça. */
  const extrato = (o: { loja?: string; saldo?: number | null; saldoEm?: string | null; de?: string; ate?: string } = {}): LeituraDoCaixa => {
    const [id, ate] = [`conta-${o.loja ?? CENTRO}`, o.ate ?? ONTEM];
    return {
      lojas: [], contas: [{ id, unidadeId: o.loja ?? CENTRO, final: '1234', saldoCentavos: o.saldo === undefined ? 500_000 : o.saldo, saldoEm: o.saldoEm === undefined ? ONTEM : o.saldoEm }],
      periodos: [{ contaId: id, de: o.de ?? '2026-10-01', ate }],
      dias: Array.from({ length: 8 }, (_, i) => ({ contaId: id, dia: somarDias('2026-12-22', -7 * i), entrouCentavos: 80_000, saiuCentavos: 0 })), vendas: [],
    } as LeituraDoCaixa;
  };
  const VAZIO = { lojas: [], contas: [], periodos: [], dias: [], vendas: [] } as LeituraDoCaixa;

  it('o saldo, o dia dele e a média de cada dia da semana', () => {
    expect(oQueOExtratoDiz(extrato(), UMA.empresas, HOJE)).toEqual({
      contas: [{ lojaId: CENTRO, loja: 'Loja Centro', saldoCentavos: 500_000, saldoEm: ONTEM, entradas: [0, 0, 80_000, 0, 0, 0, 0], semanas: 8 }], faltam: [], avisos: [],
    });
  });

  it.each([
    ['nenhum extrato', VAZIO, 'Falta o extrato do banco. Baixe em OFX, no site ou no app do banco, e importe.'],
    ['sem o saldo', extrato({ saldo: null }), 'O último extrato da Loja Centro não trouxe o saldo da conta. Importe outro, em OFX.'],
    ['o saldo de mais de uma semana', extrato({ saldoEm: '2026-12-15' }), 'O saldo do extrato da Loja Centro é de 15/12, e já passou de uma semana. Importe o de hoje.'],
    ['menos de 4 semanas', extrato({ de: '2026-12-01' }), 'O extrato da Loja Centro não cobre as últimas 4 semanas por inteiro. Importe um arquivo com os últimos 60 dias.'],
    ['o saldo de hoje num arquivo que para antes', extrato({ ate: '2026-12-10' }), 'O extrato da Loja Centro não cobre as últimas 4 semanas por inteiro. Importe um arquivo com os últimos 60 dias.'],
  ])('%s: não há conta, e a tela diz o que fazer e onde', (_, l, texto) => {
    expect(oQueOExtratoDiz(l, UMA.empresas, HOJE)).toEqual({ contas: [], faltam: [{ oQue: 'extrato', texto, onde: { texto: 'Financeiro › Banco e repasses', rota: '/financeiro/banco' } }], avisos: [] });
  });

  it('a loja sem conta própria só avisa, se a empresa tem outra; a outra empresa sem extrato impede', () => {
    const r = oQueOExtratoDiz(extrato(), [empresa(LOJAS, { escopo: 'Empresa de Loja Centro e Loja Norte' }), empresa([loja(SERRA, 'Loja Serra')], { lugar: '11222333', escopo: 'Empresa de Loja Serra' })], HOJE);
    expect(r.contas.map((c) => c.loja)).toEqual(['Loja Centro']);
    expect(r.avisos).toEqual(['Não há extrato de Loja Norte: se ela tem conta própria no banco, o dinheiro que está lá não entrou na conta.']);
    expect(r.faltam.map((f) => f.texto)).toEqual(['Falta o extrato do banco da Empresa de Loja Serra. Baixe em OFX, no site ou no app do banco, e importe.']);
  });
});

describe('o que uma conta digitada à mão parece ser', () => {
  it.each<[string, string | null, Tipo[]]>([
    ['DAS de dezembro', null, ['das']],
    ['Simples Nacional 12/2026', null, ['das']],
    ['Parcelamento do Simples 4/60', null, ['parcelamento']],
    ['FGTS do 13º', null, ['fgts']],
    ['DARF INSS 13º salário', null, ['inss_13']],
    ['INSS da equipe', null, ['inss_ir']],
    ['TFF 2027', null, ['taxa_prefeitura']],
    ['13º salário, 2ª parcela', 'Pessoal', ['decimo_1', 'decimo_2', 'decimo_variavel']],
    ['Folha de pagamento', null, ['salario']],
    ['Holerites', null, ['salario']],
    ['Equipe da cozinha', 'Salários', ['salario']],
    // O que se paga à equipe e não é a folha do mês, mesmo na categoria dela.
    ['Vale do João', 'Salários', []],
    ['Diárias do fim de semana', 'Pessoal', []],
    ['Pró-labore', 'Folha', []],
    ['Folhas verdes e legumes', 'Insumos', []],
    ['Aluguel', null, []],
  ])('%s (%s)', (nome, categoria, tipos) => {
    expect(pareceSer({ nome, categoria })).toEqual(tipos);
  });
});

describe('cada coisa uma vez só', () => {
  const NOME: Partial<Record<Tipo, string>> = { salario: 'Salário de dezembro', das: 'DAS de dezembro', fgts: 'FGTS de dezembro', decimo_2: '2ª parcela do 13º' };
  const VENCE: Partial<Record<Tipo, string>> = { salario: '2027-01-07', das: ATE, fgts: ATE, decimo_2: '2026-12-18' };
  /** Do mês de dezembro, em aberto, com o valor certo. */
  const da = (tipo: Tipo, centavos: number | null, mais: { loja?: LojaDaAgenda; [campo: string]: unknown } = {}): Obrigacao => {
    const { loja: l, ...resto } = mais;
    const o = { tipo, competencia: tipo === 'decimo_2' ? '2026' : '2026-12', lugar: l?.id ?? EMPRESA };
    return {
      ...o, id: idDaObrigacao(o), lojaId: l?.id ?? null, empresa: EMPRESA, nome: NOME[tipo], escopo: l?.nome ?? 'Empresa toda', vence: VENCE[tipo], situacao: 'prevista', valorCentavos: centavos, estimado: false,
      linha: null, guias: [], fora: false, ...resto,
    } as unknown as Obrigacao;
  };
  const salario = (centavos: number | null, mais: { [campo: string]: unknown } = {}): Obrigacao => da('salario', centavos, { loja: LOJAS[0], ...mais });
  let n = 0;
  const titulo = (nome: string, dia: string, centavos: number, mais: Partial<Titulo> = {}): Titulo => ({ id: `t${++n}`, lojaId: CENTRO, nome, categoria: null, dia, centavos, prevista: false, ...mais });
  const conta = (lojaId = CENTRO, saldoEm = ONTEM): ContaNoCaixa => ({ lojaId, loja: 'Loja', saldoCentavos: 0, saldoEm, entradas: Array<number>(7).fill(0), semanas: 8 });
  const contar = (obrigacoes: Obrigacao[], o: { abertos?: Titulo[]; pagos?: Titulo[]; cadastro?: Cadastro; contas?: ContaNoCaixa[] } = {}) => {
    const r = saidasDoCaixa({ hoje: HOJE, ate: ATE, cadastro: o.cadastro ?? UMA, obrigacoes, contas: o.contas ?? [conta()], abertos: o.abertos ?? [], pagos: o.pagos ?? [] });
    return { ...r, linhas: r.saidas.map((s) => [s.dia, s.nome, s.centavos, s.estimado, s.ids.length]) };
  };

  it('a guia lançada sai pela conta dela, com o valor e o dia de lá', () => {
    const naConta = titulo('DAS de dezembro', '2027-01-19', 11_000_00);
    const das = da('das', 12_000_00, { situacao: 'lancada', guias: [{ agora: 'lancada', tituloId: naConta.id }] });
    const r = contar([das], { abertos: [naConta, titulo('Aluguel', '2027-01-10', 5_000_00)] });
    expect(r.linhas).toEqual([['2027-01-19', 'DAS de dezembro', 11_000_00, false, 1], ['2027-01-10', 'Aluguel', 5_000_00, false, 0]]);
    expect(r).toMatchObject({ faltam: [], semValor: [], avisos: [] });
  });

  it('com o valor certo, vale o da agenda; se ela só estima, vale o digitado; e um pedaço não é o todo', () => {
    const digitada = titulo('Salários', '2027-01-05', 29_000_00);
    const certa = contar([salario(30_000_00)], { abertos: [digitada] });
    expect(certa.linhas).toEqual([['2027-01-07', 'Salário de dezembro', 30_000_00, false, 1]]);
    expect(certa.avisos).toEqual(['A conta "Salários" parece ser Salário de dezembro: contei uma vez só, pelo valor desta agenda.']);
    const estimada = contar([salario(31_000_00, { estimado: true })], { abertos: [digitada] });
    expect(estimada.linhas).toEqual([['2027-01-05', 'Salários', 29_000_00, false, 1]]);
    expect(estimada.saidas[0].folha).toBe(true);
    expect(estimada.avisos).toEqual(['A conta "Salários" parece ser Salário de dezembro: contei uma vez só, pelo valor de Contas a pagar.']);
    const pedaco = contar([salario(31_000_00, { estimado: true })], { abertos: [titulo('Salário do João', '2027-01-07', 2_000_00), titulo('Salário da Ana', '2027-01-07', 2_000_00)] });
    expect(pedaco.linhas).toEqual([['2027-01-07', 'Salário de dezembro', 31_000_00, true, 1]]);
    expect(pedaco.avisos).toEqual(['As contas "Salário do João" e "Salário da Ana" parecem ser Salário de dezembro: contei uma vez só, pelo valor desta agenda.']);
  });

  it('o imposto ainda sem valor usa o da conta digitada; a próxima da que se repete é uma estimativa', () => {
    const r = contar([da('das', null)], { abertos: [titulo('DAS', '2027-01-20', 9_000_00, { prevista: true })] });
    expect(r.linhas).toEqual([['2027-01-20', 'DAS', 9_000_00, true, 1]]);
    expect(r.semValor).toEqual([]);
  });

  it('longe do vencimento, de outra loja ou de outra coisa, a conta sai por conta própria', () => {
    const r = contar([salario(30_000_00)], { cadastro: DUAS, abertos: [
      titulo('Salários', '2026-12-28', 1_00), titulo('Salários', '2027-01-07', 2_00, { lojaId: NORTE }), titulo('Vale do João', '2027-01-07', 3_00, { categoria: 'Salários' }),
    ] });
    expect(r.linhas.map((l) => l[2])).toEqual([30_000_00, 1_00, 2_00, 3_00]);
    expect(r.linhas[0][1]).toBe('Salário de dezembro (Loja Centro)');
    expect(r.avisos).toEqual([]);
  });

  it('a conta sem loja é comparada com a soma das lojas', () => {
    const [centro, norte] = LOJAS.map((l, i) => da('salario', [20_000_00, 10_000_00][i], { loja: l, estimado: true }));
    const todas = contar([centro, norte], { cadastro: DUAS, abertos: [titulo('Folha', '2027-01-07', 30_500_00, { lojaId: null })] });
    expect(todas.linhas).toEqual([['2027-01-07', 'Folha', 30_500_00, false, 2]]);
    // Com loja, cada uma com a sua: a do Norte continua estimada.
    const so = contar([centro, norte], { cadastro: DUAS, abertos: [titulo('Folha', '2027-01-07', 19_000_00)] });
    expect(so.linhas).toEqual([['2027-01-07', 'Folha', 19_000_00, false, 1], ['2027-01-07', 'Salário de dezembro (Loja Norte)', 10_000_00, true, 1]]);
  });

  it('o que foi pago depois do dia do extrato ainda não saiu do saldo; o de antes já saiu', () => {
    const paga = (pagaEm: string, pagaCentavos: number | null) => da('decimo_2', pagaCentavos, { loja: LOJAS[0], situacao: 'paga', pagaEm, linha: { pagaEm, pagaCentavos } });
    expect(contar([paga(HOJE, 14_000_00)]).saidas).toEqual([{ dia: HOJE, nome: '2ª parcela do 13º', centavos: 14_000_00, estimado: false, paga: true, ids: [], folha: false }]);
    expect(contar([paga(ONTEM, 14_000_00)]).saidas).toEqual([]);
    expect(contar([paga(HOJE, null)]).avisos).toEqual(['Teve baixa sem o valor, depois do dia do extrato, e ficou fora da conta: 2ª parcela do 13º.']);
    // Pago lá e com a baixa aqui: uma vez, mesmo sem o valor na agenda.
    expect(contar([paga(HOJE, null)], { pagos: [titulo('13º salário', HOJE, 14_000_00)] }).linhas).toEqual([[HOJE, '13º salário', 14_000_00, false, 0]]);
    const pagos = [titulo('Gás', ONTEM, 1_00), titulo('Aluguel', HOJE, 2_00), titulo('Luz', ONTEM, 3_00, { lojaId: NORTE })];
    // Cada loja com o dia do extrato dela.
    expect(contar([], { cadastro: DUAS, contas: [conta(), conta(NORTE, '2026-12-20')], pagos }).linhas.map((l) => l[1])).toEqual(['Aluguel', 'Luz']);
  });

  it('paga de um lado só: não sai duas vezes, e o aviso diz onde falta a baixa', () => {
    const quitada = da('fgts', 3_000_00, { vence: '2026-12-18', situacao: 'paga', linha: { pagaEm: '2026-12-18', pagaCentavos: 3_000_00 } });
    const la = contar([quitada], { abertos: [titulo('FGTS', '2026-12-20', 3_000_00)] });
    expect(la).toMatchObject({ linhas: [], avisos: ['A conta "FGTS" parece ser o que já teve baixa nesta agenda, e não saiu de novo. Se for, dê baixa lá também.'] });
    const vencida = da('decimo_2', 14_000_00, { loja: LOJAS[0], situacao: 'atrasada' });
    const aqui = contar([vencida], { pagos: [titulo('13º salário', HOJE, 13_900_00)] });
    expect(aqui.linhas).toEqual([[HOJE, '13º salário', 13_900_00, false, 0]]);
    expect(aqui.avisos).toEqual(['Parece já pago em Contas a pagar, e não saiu de novo: 2ª parcela do 13º. Se foi, dê baixa aqui também.']);
    // Um pedaço pago não quita o todo.
    expect(contar([vencida], { pagos: [titulo('13º salário do João', HOJE, 1_000_00)] }).linhas.map((l) => l[2])).toEqual([14_000_00, 1_000_00]);
  });

  it('sem o valor da folha não há conta, mesmo com uma conta parecida; o imposto sem valor só avisa', () => {
    const r = contar([salario(null), da('das', null)], { abertos: [titulo('Salário do João', '2027-01-07', 2_000_00)] });
    expect(r.faltam).toEqual([{ oQue: 'folha', texto: 'Falta o valor: Salário de dezembro, para quinta, 07/01. Informe o total da folha que o contador mandou.', onde: null, obrigacaoId: `salario.2026-12.${CENTRO}` }]);
    expect(contar([salario(null)]).faltam).toHaveLength(1);
    expect(contar([salario(1_00), da('das', null)])).toMatchObject({ faltam: [], semValor: [{ nome: 'DAS de dezembro' }], avisos: ['Ainda sem valor, e fora da conta: DAS de dezembro, para quarta, 20/01.'] });
  });

  it('o que o contador disse que não tem, a declaração, a que já acabou e a de depois do fim ficam de fora', () => {
    const r = contar([da('das', 1_00, { fora: true }), da('dctfweb', null), da('fgts', 1_00, { situacao: 'confirmada' }), da('das', 1_00, { competencia: '2027-01', vence: '2027-02-22' })]);
    expect(r).toMatchObject({ saidas: [], faltam: [], semValor: [], avisos: [] });
  });

  it('avisa o que já venceu, o regime que a agenda não cobre e a empresa sem ninguém de carteira assinada', () => {
    const normal = empresa([LOJAS[0]], { regime: regimeDaEmpresa([3]), empregados: 0 });
    expect(contar([salario(30_000_00, { vence: '2026-12-05', situacao: 'atrasada' })], { cadastro: { lojas: [LOJAS[0]], empresas: [normal] } }).avisos).toEqual([
      'Já venceu, e a conta tira hoje: Salário de dezembro. Se já foi pago, dê baixa, e sai daqui.',
      'Os impostos da empresa não estão nesta agenda, e ficam fora da conta.',
      'Ninguém da empresa está de carteira assinada no cadastro: a conta não tem salário.',
    ]);
  });

  it('diz de que conta a pagar veio cada saída, e outra tela chama a agenda pelo nome dela', () => {
    const [folha, aluguel] = [titulo('Salários', '2027-01-07', 29_000_00), titulo('Aluguel', '2027-01-10', 5_000_00)];
    const o = { hoje: HOJE, ate: ATE, cadastro: UMA, obrigacoes: [salario(31_000_00, { estimado: true }), da('das', 9_000_00)], contas: [conta()], abertos: [folha, aluguel], pagos: [titulo('Gás', HOJE, 1_00)] };
    const r = saidasDoCaixa(o);
    expect(r.saidas.map((s) => [s.nome, r.daConta.get(s)?.nome ?? null])).toEqual([['Salários', 'Salários'], ['DAS de dezembro', null], ['Aluguel', 'Aluguel'], ['Gás', 'Gás']]);
    const normal = empresa([LOJAS[0]], { regime: regimeDaEmpresa([3]), empregados: 0 });
    const deFora = saidasDoCaixa({
      ...o, obrigacoes: [salario(30_000_00)], cadastro: { lojas: [LOJAS[0]], empresas: [normal] },
      fala: { de: 'da agenda de impostos', em: 'na agenda de impostos', nasContas: 'em Contas a pagar', naAgenda: 'na agenda', semRegime: () => 'Sem os impostos.', semGente: null },
    });
    expect(deFora.avisos).toEqual(['A conta "Salários" parece ser Salário de dezembro: contei uma vez só, pelo valor da agenda de impostos.', 'Sem os impostos.']);
  });

  it('as de todo mês vão até o fim do mês que vem; o caixa de 90 dias as pede até mais longe', () => {
    expect(janelaDaAgenda('2026-12-10', HOJE)).toEqual({ de: '2026-12-10', ateDoMes: '2027-01-31', ateDoAno: '2027-12-31' });
    expect(janelaDaAgenda('2026-12-10', HOJE, 30)).toEqual(janelaDaAgenda('2026-12-10', HOJE));
    expect(janelaDaAgenda('2026-12-10', HOJE, 90)).toEqual({ de: '2026-12-10', ateDoMes: '2027-03-23', ateDoAno: '2027-12-31' });
  });

  it('a tela diz de onde sai cada número', () => {
    const [a, b] = [conta(), { ...conta(NORTE, '2026-12-20'), semanas: 5 }];
    expect(comoSeFazOCaixa([a])).toMatch(/^A conta usa o saldo do extrato importado até 22\/12, o que costuma entrar em cada dia da semana \(a média das últimas 8 semanas, sem transferência/);
    expect(comoSeFazOCaixa([a, b])).toContain('importado até 20/12, o que costuma entrar em cada dia da semana (a média das últimas 5 a 8 semanas');
    expect(comoSeFazOCaixa([])).toContain('O Regem mostra o dia e quanto falta; o que pagar primeiro é com você.');
  });
});
