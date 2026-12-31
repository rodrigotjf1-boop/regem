import type { Reajuste } from './contratos.banco';
import { oQuePede } from './contratos.textos';
import { type Contrato, montarContrato, type LinhaDoContrato } from './data-que-vale';
import { type ContaPaga, folhaDaConta, folhaDoBoleto, folhaDosPagamentos, itensDaPasta, type MaterialDaPasta, osDoContrato, PAPEL_QUE_VAI, PECAS_DA_PASTA, resolverAte, textoDaPasta, trechosDaPasta } from './pasta.itens';

// A PASTA DO ADVOGADO sem banco: o que entra em cada contrato, de quem é cada pagamento, o que ela pergunta e o que cada folha diz. No HOJE do desenho.
const HOJE = '2027-01-29';
const contrato = (o: Partial<LinhaDoContrato>, loja = 'Loja Norte'): Contrato =>
  montarContrato(
    {
      id: 'k', lojaId: 'n', tipo: 'aluguel', ramo: null, nome: 'Aluguel da Loja Norte', comQuem: null, papelId: null, fornecedorId: null, valorCentavos: null, diaDoMes: null, comecaEm: null, acabaEm: null,
      conferidoEm: o.acabaEm ? '2027-01-02T12:00:00Z' : null, conferidoPorNome: null, papelFim: null, certificadoAte: null, dados: {}, versao: 1, encerradoEm: null, ...o,
    },
    null, { loja, hoje: HOJE },
  );
const VENCIDO = contrato({ comQuem: 'Imobiliária Vila Nova', valorCentavos: 1_100_000, comecaEm: '2021-11-01', acabaEm: '2026-10-31', dados: { garantias: ['fianca'], naMatricula: true } });
const LONGE = contrato({ id: 'c', lojaId: 'c', nome: 'Aluguel da Loja Centro', comQuem: 'Monte Azul Imóveis', valorCentavos: 974_000, acabaEm: '2028-06-30', dados: { garantias: ['fianca', 'caucao'], naMatricula: false } }, 'Loja Centro');
const REAJUSTE: Reajuste = {
  id: 'r', mes: '2027-01-01', baseCentavos: 1_100_000, veioCentavos: 1_240_000, certoCentavos: 1_168_860, indice: 'IGP-M', indiceCentesimos: 626, indiceMes: '2026-11-01', fonte: 'Site da FGV',
};
const PAPEL = { id: 'p', nome: 'Contrato de aluguel', temArquivo: true, marca: 'm' };
const pago = (id: string, dia: string, o: Partial<ContaPaga> = {}): ContaPaga => ({
  id, dia, centavos: 1_100_000, nome: 'Aluguel de janeiro', prova: 'pin', foto: null, lojaId: 'n', fornecedorId: null, textos: ['Aluguel', 'Aluguel de janeiro', 'Imobiliária Vila Nova'], ...o,
});
const m = (c: Contrato, o: Partial<MaterialDaPasta> = {}): MaterialDaPasta => ({ c, papeis: [PAPEL], pagamentos: [], reajuste: null, fotoDoBoleto: null, seguro: null, ...o });
const limpo = <T>(v: T): T => JSON.parse(JSON.stringify(v).replace(/\u00a0/g, ' ')) as T;
const comoSeLe = (x: MaterialDaPasta) => limpo(itensDaPasta(x)).map((i) => [i.chave, i.nome, i.sub, i.porque === null]);

describe('o que entra na pasta', () => {
  it('o aluguel vencido leva o contrato, os pagamentos e o boleto com a conta do reajuste', () => {
    expect(comoSeLe(m(VENCIDO, { pagamentos: [pago('1', '2026-12-05'), pago('2', '2027-01-05', { foto: 'f' })], reajuste: REAJUSTE }))).toEqual([
      ['papel', 'O contrato vencido', 'O papel que está guardado em Vencimentos', true],
      ['comprovantes', 'Os comprovantes dos últimos 12 meses', '2 pagamentos anotados, 1 com a foto do comprovante', true],
      ['boleto', 'O boleto de janeiro, com a conta do reajuste', 'Veio R$ 711,40 a mais por mês', true],
    ]);
  });

  it('o aluguel longe do fim leva as perguntas das garantias e da matrícula', () => {
    expect(comoSeLe(m(LONGE)).map(([chave, nome]) => [chave, nome])).toEqual([
      ['papel', 'O contrato'], ['comprovantes', 'Os comprovantes dos últimos 12 meses'], ['garantias', 'A pergunta sobre as duas garantias'], ['matricula', 'A pergunta sobre a matrícula do imóvel'],
    ]);
  });

  it('o que falta aparece com o motivo, e não se marca', () => {
    const semNada = itensDaPasta(m(VENCIDO, { papeis: [] }));
    expect(semNada.map((i) => i.porque)).toEqual(['Ainda não está guardado. Fotografe as páginas antes.', 'Nenhum pagamento deste contrato em Contas a pagar nos últimos 12 meses.']);
    expect(itensDaPasta(m(VENCIDO, { papeis: [{ ...PAPEL, temArquivo: false }] }))[0].porque).toBe('Em Vencimentos só há a data dele. Guarde a foto ou o PDF antes.');
    // O aditivo sem a foto não some calado.
    expect(itensDaPasta(m(VENCIDO, { papeis: [PAPEL, { ...PAPEL, id: 'a1' }, { ...PAPEL, id: 'a2', temArquivo: false }] }))[0].sub).toBe('Com 1 aditivo. 1 aditivo está sem a foto, e não vai');
  });

  it('a proposta leva a conta de um mês, quando ela foi feita; o serviço, a marca e o emprestado não têm pasta', () => {
    const proposta = contrato({ tipo: 'proposta', lojaId: null, nome: 'Exclusividade com o iFood', acabaEm: '2027-02-05', dados: { meses: 24, menosComissaoCentesimos: 300 } }, 'Todas as lojas');
    expect(itensDaPasta(m(proposta)).map((i) => [i.nome, i.porque])).toEqual([['A proposta', null], ['A conta de um mês', 'Faça antes a conta de um mês.']]);
    const conta = { ondeFica: 'iFood', vendeOndeFicaCentavos: 4_100_000, ondeSai: '99', vendeOndeSaiCentavos: 1_860_000, sobraCentesimos: 2200, em: '2027-01-28' };
    const com = { ...proposta, dados: { ...proposta.dados, conta } };
    expect(itensDaPasta(m(com))[1]).toMatchObject({ nome: 'A conta de um mês, com e sem: 99', porque: null });
    expect(limpo(folhaDaConta(com))[0].blocos[0].campos).toEqual([
      ['Vende: iFood', 'R$ 41.000,00'], ['Economiza na comissão', 'R$ 1.230,00'], ['Vende: 99', 'R$ 18.600,00'], ['Sobra dessas vendas', 'R$ 4.092,00, 22% do que vende'], ['A diferença, por mês', '-R$ 2.862,00'],
    ]);
    for (const tipo of ['servico', 'marca', 'emprestado'] as const) expect(itensDaPasta(m(contrato({ tipo, ramo: tipo === 'servico' ? 'internet' : null })))).toEqual([]);
  });

  it('a lista é fechada: exame, atestado e papel de sócio não têm como entrar', () => {
    expect(PECAS_DA_PASTA).toEqual(['papel', 'comprovantes', 'boleto', 'garantias', 'matricula', 'conta']);
    expect(PAPEL_QUE_VAI).toEqual({ aluguel: 'aluguel', seguro: 'seguro', proposta: 'outro' });
  });
});

describe('de qual contrato é cada pagamento', () => {
  const deposito = contrato({ id: 'd', nome: 'Aluguel do depósito', comQuem: 'Depósitos Exemplo', valorCentavos: 180_000 });
  it('o nome de quem recebe decide antes da categoria, e o valor, entre os que empatam', () => {
    const contas = [
      pago('do-ponto', '2027-01-05'),
      pago('do-deposito', '2027-01-06', { centavos: 180_000, textos: ['Aluguel', 'Depósito', 'Depósitos Exemplo'] }),
      pago('sem-nome', '2027-01-07', { centavos: 1_080_000, textos: ['Aluguel', 'Boleto 7', null] }),
      pago('outra-loja', '2027-01-08', { lojaId: 'c' }),
      pago('energia', '2027-01-09', { textos: ['Energia', 'Conta de luz', 'Energia Exemplo'] }),
    ];
    expect(osDoContrato(VENCIDO, [VENCIDO, deposito], contas).map((x) => x.id)).toEqual(['do-ponto', 'sem-nome']);
    expect(osDoContrato(deposito, [VENCIDO, deposito], contas).map((x) => x.id)).toEqual(['do-deposito']);
  });

  it('nenhum pagamento vai na pasta de dois contratos', () => {
    const [a, b] = [contrato({ id: 'a', comQuem: null, valorCentavos: 500_000 }), contrato({ id: 'b', comQuem: null, valorCentavos: 500_000 })];
    const contas = [pago('1', '2027-01-05', { centavos: 500_000, textos: ['Aluguel', 'Boleto', null] })];
    expect([osDoContrato(a, [a, b], contas).length, osDoContrato(b, [a, b], contas).length]).toEqual([1, 0]);
  });
});

describe('o que a pasta pergunta', () => {
  const texto = (x: MaterialDaPasta, marcados = itensDaPasta(x).map((i) => i.chave)) => limpo(textoDaPasta(trechosDaPasta(x), marcados));

  it('pergunta, e nunca dá o parecer: o direito de renovar é o advogado quem diz', () => {
    const t = texto(m(VENCIDO, { reajuste: REAJUSTE }));
    expect(t).toContain('Acabou em 31/10/2026.');
    expect(t).toContain('O contrato acabou há 90 dias, e o aluguel continua. O prazo para pedir a renovação na Justiça ia até 30/04/2026. Ainda há o que fazer? E o que pedir num contrato novo?');
    expect(t).toContain('O boleto de janeiro veio com R$ 711,40 a mais por mês do que o IGP-M do contrato. Como pedir a correção?');
    for (const c of [VENCIDO, LONGE, { ...LONGE, acabaEm: '2027-10-31' }, { ...LONGE, acabaEm: '2027-05-31' }, { ...LONGE, conferido: false }])
      expect(texto(m(c))).not.toMatch(/(a loja|você) (tem|não tem|já não tem) (o |esse |este )?direito|direito passou|pode ficar tranquil/i);
  });

  it('a pergunta da linha desmarcada não vai; a do prazo vai sempre', () => {
    const x = m(LONGE);
    expect(texto(x)).toMatch(/duas garantias: .+ A lei só aceita uma/);
    const so = texto(x, ['papel']);
    expect(so).not.toMatch(/garantias:|matrícula/);
    expect(so).toContain('abre em 30/06/2027 e fecha em 30/12/2027');
  });

  it('a data que ninguém conferiu vai dita como não conferida, e o link não promete prazo por ela', () => {
    const c = { ...LONGE, conferido: false };
    expect(texto(m(c))).toContain('Acaba em 30/06/2028, e ninguém da loja conferiu esta data com o papel.');
    expect(resolverAte({ ...c, acabaEm: '2027-02-10' })).toBeNull();
  });

  it('até quando resolver: só o que está perto', () => {
    expect([VENCIDO, LONGE, { ...LONGE, acabaEm: '2027-08-20' }].map(resolverAte)).toEqual([null, null, '2027-02-20']);
  });
});

describe('as folhas que o Regem escreve', () => {
  it('os pagamentos com a prova de cada um, a soma e o que não está ali', () => {
    const [s] = limpo(folhaDosPagamentos(m(VENCIDO, { pagamentos: [pago('1', '2026-12-05', { prova: 'extrato' }), pago('2', '2027-01-05', { foto: 'f', prova: 'cupom' }), pago('3', '2027-01-20', { prova: null })] })));
    expect(s.blocos[0].campos).toEqual([
      ['05/12/2026', 'R$ 11.000,00, Aluguel de janeiro, visto no extrato do banco'], ['05/01/2027', 'R$ 11.000,00, Aluguel de janeiro, com o comprovante. A foto vai nesta pasta'],
      ['20/01/2027', 'R$ 11.000,00, Aluguel de janeiro'], ['A soma', 'R$ 33.000,00'],
    ]);
    expect(s.blocos[0].nota).toContain('O que ela pagou e não anotou não está aqui');
  });

  it('a conta do reajuste com o índice, o mês dele e de onde veio', () => {
    expect(limpo(folhaDoBoleto(REAJUSTE, HOJE))[0].blocos[0].campos).toEqual([
      ['O aluguel era', 'R$ 11.000,00'], ['IGP-M em 12 meses', '6,26%, até novembro de 2026'], ['De onde veio o índice', 'Site da FGV'], ['Pelo contrato', 'R$ 11.688,60'], ['O boleto veio com', 'R$ 12.400,00'],
      ['A mais, por mês', 'R$ 711,40'],
    ]);
  });
});

it('depois que a pasta foi, a lista continua pedindo, e diz se o advogado abriu', () => {
  expect(oQuePede(VENCIDO, true, { pasta: { dia: HOJE, abriu: false } })!.detalhe).toBe('Venceu em 31/10/2026. A pasta foi hoje, e o advogado ainda não abriu');
  expect(oQuePede(VENCIDO, true, { pasta: { dia: '2027-01-25', abriu: true } })!.detalhe).toBe('Venceu em 31/10/2026. A pasta foi na segunda, 25/01, e o advogado já abriu');
});
