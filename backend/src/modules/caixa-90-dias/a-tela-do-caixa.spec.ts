import { randomUUID } from 'node:crypto';
import { BASE, compra, HOJE, LOJA, SALDO, SALDO_EM, SEMANAS, TAXAS } from './desenho.teste-spec';
import { noNomeDaEmpresa, oQueSaiSemVer, porCento, pronampeNaTela, propostasNaTela, proximoRegistrato, quantoSaiDoBolso, type LinhaDoBanco } from './dinheiro.textos';
import { oQueResolve, prever, type BaseDoCaixa } from './e-se';
import { enderecoDoJuro, lerJuroDaSemana, LINHAS_POR_LEITURA, taxasDe, type JuroGuardado } from './juros-do-banco-central';
import { reservaDeDezembro } from './socios';
import { reservaNaTela, sociosNaTela, type RetiradaGuardada } from './socios-e-reserva.textos';
import { combinadaNaTela, contaNaTela, saldoNaTela, seMuda } from './tela-do-caixa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A TELA RECEBE — as frases e os valores do desenho (`mockups/regem-caixa-e-contratos.html`), prontos, sem banco e sem rede.

describe('o caixa como a tela mostra', () => {
  const t = contaNaTela(BASE, TAXAS);
  const opcao = (chave: string) => t.opcoes.find((o) => o.chave === chave)!;

  it('a faixa, as 14 semanas e o motivo, no centavo do desenho', () => {
    expect(t).toMatchObject({ se: '', seMudou: null, faixa: { tom: 'critico', titulo: 'Na terça, 09/02, vão faltar R$ 5.181,00' } });
    expect(t.semanas.map((s) => [s.id, s.menor.centavos, s.situacao])).toEqual(SEMANAS);
    expect(t.semanas[2]).toMatchObject({ nome: 'De 08/02 a 14/02', marca: 'Carnaval', menor: { quando: 'Terça, 09/02', naSemana: 'na terça, 09/02', centavos: -518_100 } });
    expect(t.porque).toHaveLength(3);
  });
  it('o dia a dia fecha com a semana; o banco fechado aparece, e o que é previsão vem dito, com de onde veio', () => {
    for (const s of t.semanas) {
      expect(s.dias.reduce((x, d) => x + d.entraCentavos, 0)).toBe(s.entraCentavos);
      expect(s.saem.reduce((x, d) => x + d.centavos, 0)).toBe(s.saiCentavos);
      expect(s.deOnde.reduce((x, d) => x + d.centavos, 0)).toBe(s.saiCentavos);
    }
    expect(t.semanas[2].dias.map((d) => d.fechado)).toEqual(['Banco fechado, Carnaval', 'Banco fechado, Carnaval', null, null, null, 'Banco fechado', 'Banco fechado']);
    const saem = t.semanas[1].saem;
    expect(saem.find((s) => s.nome === 'Carne')).toMatchObject({ quando: 'Terça, 02/02', previsao: true, deOnde: 'Compra de costume', mudouDe: null });
    expect(saem.find((s) => s.nome === 'Salários')).toMatchObject({ quando: 'Sexta, 05/02', previsao: false, deOnde: 'Em Contas a pagar' });
    // Cada linha da lista tem a chave dela, mesmo com duas contas de mesmo nome no mesmo dia.
    const chaves = t.semanas.flatMap((s) => s.saem.map((x) => `${s.id}:${x.chave}`));
    expect(new Set(chaves).size).toBe(chaves.length);
  });
  it('o que resolve, na ordem do desenho; "As duas coisas" só no seletor, porque uma saída de graça já basta; o limite só na lista', () => {
    expect(t.opcoes.map((o) => [o.chave, o.frase, o.resolve, o.naLista, o.noESe])).toEqual([
      ['compra-1', 'Peça a entrega para quinta, 11/02. Não custa nada', true, true, true],
      ['retirada', 'R$ 4.000,00 ficam para sexta, 19/02. Não custa nada. Sozinho não basta', false, true, true],
      ['juntas', 'Carne na quinta, 11/02 e Retirada dos sócios na sexta, 19/02. Não custa nada', true, false, true],
      ['cartao', 'Na sexta, 05/02, só para passar o Carnaval. Custa R$ 12,92', true, true, true],
      ['limite', 'O que falta sai do limite do banco. Custa R$ 16,40', false, true, false],
    ]);
    // Sem uma que baste sozinha, as duas juntas entram na lista.
    const pior = contaNaTela({ ...BASE, saldos: [{ ...BASE.saldos[0], centavos: SALDO - 350_000 }] }, TAXAS);
    expect(pior.opcoes.filter((o) => ['compra-1', 'juntas'].includes(o.chave)).map((o) => [o.chave, o.resolve, o.naLista])).toEqual([['compra-1', false, true], ['juntas', true, true]]);
  });
  it('mudar a data: os dois dias e os dois valores; o cartão, o limite e "as duas coisas" não têm data para mudar', () => {
    expect(opcao('compra-1').mudanca).toMatchObject({ para: '2027-02-11', centavos: 820_000, nome: 'Carne', ficaNoDia: null, vaiPara: { quando: 'Quinta, 11/02', centavos: 820_000 } });
    expect(opcao('retirada').mudanca).toMatchObject({ para: '2027-02-19', centavos: 400_000, ficaNoDia: { quando: 'Sexta, 05/02', centavos: 400_000 }, vaiPara: { quando: 'Sexta, 19/02', centavos: 400_000 } });
    expect(['juntas', 'cartao', 'limite'].map((c) => opcao(c).mudanca)).toEqual([null, null, null]);
  });
  it('o que a lei marca não muda de dia: o imposto e a folha da agenda, o conserto e o gasto do caixa nunca viram uma data combinada', () => {
    const r = oQueResolve(BASE, prever(BASE), TAXAS)!;
    const o = r.opcoes.find((x) => x.chave === 'compra-1')!;
    const de = (deOnde: any) => seMuda({ ...o, mudancas: [{ ...o.mudancas[0], alvo: { ...o.mudancas[0].alvo, deOnde } }] });
    expect(['lancada', 'recorrente', 'todo_mes', 'costume', 'pedido'].map(de)).toEqual([true, true, true, true, true]);
    expect(['agenda', 'orcamento', 'caixa'].map(de)).toEqual([false, false, false]);
  });
  it('com o "E se…", a conta é outra e as saídas continuam as mesmas; a que não vale mais volta ao caixa de agora, e a tela diz', () => {
    const se = contaNaTela(BASE, TAXAS, 'compra-1');
    expect(se).toMatchObject({ se: 'compra-1', seMudou: null, faixa: { tom: 'ok', titulo: 'Assim, o caixa não fica negativo' } });
    expect(se.semanas[2].menor.centavos).toBeGreaterThanOrEqual(0);
    expect(se.semanas[2].saem.find((s) => s.nome === 'Carne')).toMatchObject({ quando: 'Quinta, 11/02', mudouDe: 'Era terça, 09/02' });
    expect(se.opcoes).toEqual(t.opcoes);
    const folga: BaseDoCaixa = { ...BASE, saldos: [{ ...BASE.saldos[0], centavos: 9_000_000 }] };
    expect(contaNaTela(folga, TAXAS, 'compra-1')).toMatchObject({ se: '', seMudou: expect.stringContaining('não vale mais'), opcoes: [], porque: [], faixa: { tom: 'ok' } });
  });
  it('a já paga que o extrato não mostra é dita assim, e não é previsão', () => {
    const paga = { ...compra('2027-02-02', 'Carne', 100), paga: true };
    const s = contaNaTela({ ...BASE, saidas: [paga] }, TAXAS).semanas[1];
    expect(s.saem[0]).toMatchObject({ previsao: false, deOnde: 'Já paga, e o extrato ainda não mostra' });
    expect(s.deOnde).toEqual([{ titulo: 'Já pagas, depois do dia do extrato', centavos: 100 }]);
  });
  it('o saldo diz de quando é: o extrato nunca passa por "agora"', () => {
    const saldo = (mais: any) => saldoNaTela({ saldos: [{ lojas: null, centavos: SALDO, em: SALDO_EM }], de: 'extrato', centavos: SALDO, em: SALDO_EM, digitado: null, faltam: [], avisos: [], ...mais }, HOJE);
    expect(saldo({})).toEqual({ centavos: SALDO, de: 'extrato', texto: 'Extrato de quinta, 28/01' });
    expect(saldo({ em: HOJE })?.texto).toBe('Extrato de hoje');
    expect(saldo({ de: 'digitado', em: HOJE, digitado: { centavos: 1, dia: HOJE, quando: new Date(), quem: 'Paulo' } })?.texto).toBe('Dito por Paulo, hoje');
    expect(saldo({ de: null, em: null })).toBeNull();
  });
  it('a data combinada diz de quanto, de quando e para quando', () => {
    const c = { id: 'x', chave: 'a', deOnde: 'lancada' as const, de: '2027-02-05', para: '2027-02-19', centavos: 400_000, totalCentavos: 800_000, nome: 'Retirada dos sócios', lojaId: LOJA, fornecedorId: null };
    expect(combinadaNaTela(c)).toEqual({ id: 'x', nome: 'Retirada dos sócios', texto: 'R$ 4.000,00 de R$ 8.000,00, de sexta, 05/02 para sexta, 19/02' });
    expect(combinadaNaTela({ ...c, centavos: 800_000 }).texto).toBe('R$ 8.000,00, de sexta, 05/02 para sexta, 19/02');
  });
});

describe('os juros da semana, do Banco Central', () => {
  const linha = (o: any = {}) => ({
    InicioPeriodo: '2026-12-08', FimPeriodo: '2026-12-14', codigoSegmento: '2', Segmento: 'PESSOA JURÍDICA', codigoModalidade: '303101', Modalidade: 'x', Posicao: 1,
    InstituicaoFinanceira: 'BANCO EXEMPLO', TaxaJurosAoMes: 1.3, TaxaJurosAoAno: 16.46, cnpj8: '00000000', ...o,
  });
  const ler = (value: unknown) => lerJuroDaSemana({ value }, '303101');

  it('o do meio da semana mais nova; a das pessoas e a das semanas de antes não entram', () => {
    expect(ler([linha({ TaxaJurosAoAno: 40 }), linha(), linha({ TaxaJurosAoAno: 9.5 }), linha({ InicioPeriodo: '2026-12-01', FimPeriodo: '2026-12-07', TaxaJurosAoAno: 1 }), linha({ codigoSegmento: '1', TaxaJurosAoAno: 90 })]))
      .toEqual({ de: '2026-12-08', ate: '2026-12-14', anoCentesimos: 1646, bancos: 3 });
    // Com dois no meio, a média dos dois.
    expect(ler([linha({ TaxaJurosAoAno: 10 }), linha({ TaxaJurosAoAno: 20.01 })]).anoCentesimos).toBe(1501);
  });
  it('o que não é a lista esperada é recusado: não se adivinha juro', () => {
    expect(() => lerJuroDaSemana('<html>fora do ar</html>', '303101')).toThrow('a resposta não é a lista de juros');
    expect(() => lerJuroDaSemana({ value: null }, '303101')).toThrow('a resposta não é a lista de juros');
    expect(() => ler([])).toThrow('a lista veio sem este tipo de crédito');
    expect(() => ler([linha({ codigoModalidade: '210101' })])).toThrow('a lista veio sem este tipo de crédito');
    expect(() => ler([linha({ TaxaJurosAoAno: '16,46' }), linha({ FimPeriodo: '14/12/2026' })])).toThrow('a lista veio sem este tipo de crédito');
    expect(() => ler(Array.from({ length: LINHAS_POR_LEITURA }, () => linha()))).toThrow('a semana mais nova não veio inteira');
  });
  it('o endereço é o público, e nada da empresa vai nele', () => {
    const url = new URL(enderecoDoJuro('303101'));
    expect(url.hostname).toBe('olinda.bcb.gov.br');
    expect([...url.searchParams.keys()]).toEqual(['$filter', '$top', '$format']);
    expect(url.searchParams.get('$filter')).toBe("codigoSegmento eq '2' and codigoModalidade eq '303101'");
  });
});

describe('quanto custa o dinheiro, na tela', () => {
  const juros: JuroGuardado[] = Object.entries(TAXAS).map(([tipo, porAno]) => ({ tipo: tipo as any, porAno: porAno!, de: '2027-01-15', ate: '2027-01-21' }));
  it('R$ 10 mil por 30 dias em cada tipo, com a semana da taxa', () => {
    const b = quantoSaiDoBolso(juros);
    expect(taxasDe(juros)).toEqual(TAXAS);
    expect(b.topo).toBe('Taxas da semana de 15 a 21/01/2027, do Banco Central');
    expect(b.tipos.map((x) => [x.nome, x.porAno])).toEqual([['Antecipar o cartão', '17%'], ['Capital de giro, até 1 ano', '34%'], ['Limite com garantia', '56%'], ['Cheque especial', '217%']]);
    expect(b.contas).toHaveLength(9);
    expect(b.contas.find((c) => c.valorCentavos === 1_000_000 && c.dias === 30)!.custos).toEqual([12_988, 24_347, 37_226, 99_469]);
  });
  it('a taxa que falta aparece como falta, e a de outra semana diz de quando é', () => {
    const b = quantoSaiDoBolso([juros[0], { ...juros[1], de: '2026-12-28', ate: '2027-01-03' }]);
    expect(b.tipos.map((x) => [x.porAno, x.semana])).toEqual([['17%', null], ['34%', 'Da semana de 28/12 a 03/01/2027'], [null, null], [null, null]]);
    expect(b.contas[0].custos.map((c) => c === null)).toEqual([false, false, true, true]);
    expect(quantoSaiDoBolso([])).toMatchObject({ topo: 'Faltam as taxas da semana, do Banco Central', dica: expect.stringContaining('uma vez por dia') });
  });

  const proposta = (o: any) => ({ id: randomUUID(), deQuem: 'Banco Exemplo', valorCentavos: 3_000_000, vezes: 12, juroMesMilesimos: 2300, seguroCentavos: 0, tarifaCentavos: 0, impostoCentavos: 0, ...o });
  const cooperativa = { deQuem: 'Cooperativa Exemplo', juroMesMilesimos: 1850, seguroCentavos: 78_000, tarifaCentavos: 45_000 };
  it('as propostas pelo total pago: a de juro menor sai mais cara', () => {
    const p = propostasNaTela([proposta(cooperativa), proposta({})]);
    expect(p.frase).toBe('As duas emprestam R$ 30.000,00 em 12 vezes. A de juro menor sai mais cara.');
    expect(p.linhas.map((l) => [l.nome, l.etiqueta, l.juroMes, l.parcelaCentavos, l.alemDoJuroCentavos, l.totalCentavos, l.porAno, l.falta])).toEqual([
      ['Banco Exemplo', 'A mais barata', '2,30%', 288_931, 0, 3_467_172, '31,4%', null],
      ['Cooperativa Exemplo', null, '1,85%', 281_072, 123_000, 3_495_864, '35%', null],
    ]);
  });
  it('o que a proposta não disse aparece como falta, e ela não ganha o "mais barata" sem ressalva', () => {
    const p = propostasNaTela([proposta({ seguroCentavos: null, impostoCentavos: null }), proposta(cooperativa)]);
    expect(p.linhas[0]).toMatchObject({ etiqueta: 'A mais barata, pelo que ela diz', falta: 'Falta o seguro e o imposto na proposta: o total é maior do que este.' });
    expect(propostasNaTela([])).toEqual({ frase: null, linhas: [] });
    expect(propostasNaTela([proposta({})])).toMatchObject({ frase: expect.stringContaining('Ponha a outra proposta'), linhas: [{ etiqueta: null }] });
    expect(propostasNaTela([proposta({}), proposta({ vezes: 24 })]).frase).toContain('valores ou prazos diferentes');
  });
  it('o Pronampe só com o ano inteiro de venda no Regem', () => {
    expect(pronampeNaTela({ ano: 2026, faturamentoCentavos: 218_000_000 }).linhas).toEqual([
      { titulo: 'Vendas de 2026 no Regem', centavos: 218_000_000 }, { titulo: '30% delas', centavos: 65_400_000 }, { titulo: 'O teto nos bancos públicos', centavos: 25_000_000 }, { titulo: 'Até quanto dá para pedir', centavos: 25_000_000 },
    ]);
    expect(pronampeNaTela({ ano: 2026, faturamentoCentavos: null })).toMatchObject({ linhas: [], falta: expect.stringContaining('Falta o ano de 2026 inteiro') });
  });
  it('o Registrato, a cada 3 meses: antes de olhar, quando olhou e na hora de olhar de novo', () => {
    const noNome = (o: Partial<Parameters<typeof noNomeDaEmpresa>[0]>) => noNomeDaEmpresa({ hoje: HOJE, registratoEm: null, protegeEm: null, lembrar: true, noGoverno: null, ...o });
    const [r] = noNome({ registratoEm: '2026-11-14' });
    expect(r).toMatchObject({ qual: 'registrato', estaNaHora: false, onde: null, texto: 'Mostra os empréstimos e as contas no nome da empresa. Olhado em 14/11/2026. O próximo é domingo, 14/02.' });
    expect(noNome({ hoje: '2027-02-14', registratoEm: '2026-11-14', protegeEm: '2026-11-14', lembrar: false })).toMatchObject([{ estaNaHora: true, texto: expect.stringContaining('Está na hora') }, { texto: expect.stringContaining('Ligado em 14/11/2026') }]);
    expect(noNome({})[0]).toMatchObject({ feitoEm: null, estaNaHora: true });
    expect(['2026-11-30', '2026-12-31', '2027-01-14'].map(proximoRegistrato)).toEqual(['2027-02-28', '2027-03-31', '2027-04-14']);
    // Com as caixas do governo ligadas, vale o que está lá, e é lá que se marca: um registro, um lembrete.
    const la = { rotulo: 'Ver em Vencimentos', rota: '/vencimentos?parte=caixas&abrir=banco_central' };
    expect(noNome({ registratoEm: '2026-11-14', lembrar: false, noGoverno: { registratoEm: '2026-10-20', proximo: '2027-04-20', protegeEm: '2026-10-21' } })).toMatchObject([
      { feitoEm: '2026-10-20', estaNaHora: false, onde: la, texto: expect.stringContaining('Olhado em 20/10/2026. O próximo é terça, 20/04.') }, { feitoEm: '2026-10-21', onde: la },
    ]);
    expect(noNome({ registratoEm: '2026-11-14', noGoverno: { registratoEm: null, proximo: null, protegeEm: null } })[0]).toMatchObject({ feitoEm: null, estaNaHora: true, onde: la });
    expect([porCento(17), porCento(31.44), porCento(2.3, 2, true)]).toEqual(['17%', '31,4%', '2,30%']);
  });
  it('o que sai sem ninguém ver: a venda antecipada e o juro do limite, e nada do que é de outra coisa', () => {
    const outra = randomUUID();
    const linha = (dia: string, centavos: number, descricao: string, mais: Partial<LinhaDoBanco> = {}): LinhaDoBanco => ({ lojaId: LOJA, dia, centavos, descricao, doAplicativo: false, ...mais });
    const lojas = [{ id: LOJA, nome: 'Loja Centro' }, { id: outra, nome: 'Loja Norte' }];
    const L = [
      linha('2026-12-10', 200_000, 'ANTECIPACAO RECEBIVEIS'), linha('2026-12-17', 100_000, 'CRED ANTECIP VENDAS'), linha('2026-12-11', -3_100, 'JUROS LIMITE'), linha('2026-12-12', -900, 'ENCARGOS LIMITE'),
      linha('2026-12-11', -50_000, 'PARCELA EMPRESTIMO JUROS'), linha('2026-12-20', -700, 'JUROS BOLETO'), linha('2026-12-21', 800, 'JUROS RENDIMENTO CDB'),
      linha('2027-01-05', -400, 'JUROS LIMITE'), linha('2027-01-06', 50_000, 'ANTECIPACAO', { lojaId: outra, doAplicativo: true }),
    ];
    expect(oQueSaiSemVer(L, { hoje: HOJE, lojas })).toEqual([
      { oQue: 'antecipacao', titulo: 'Venda antecipada, Loja Centro', mes: '2026-12', lojaId: LOJA, centavos: 300_000,
        texto: '2 depósitos antecipados em dezembro, R$ 3.000,00. Se ninguém pediu, peça para desligar: a maquininha tem 4 dias úteis.' },
      { oQue: 'juro', titulo: 'Juro do limite da conta, Loja Centro', mes: '2026-12', lojaId: LOJA, centavos: 4_000, texto: 'R$ 40,00 em dezembro, em 2 dias.' },
      { oQue: 'antecipacao', titulo: 'Venda antecipada, Loja Norte', mes: '2027-01', lojaId: outra, centavos: 50_000,
        texto: '1 depósito antecipado em janeiro, R$ 500,00. Se ninguém pediu, confira no aplicativo quem deixou ligado.' },
    ]);
    expect(oQueSaiSemVer(L.slice(4, 7), { hoje: HOJE, lojas })).toEqual([]);
  });
});

describe('os sócios e a reserva, na tela', () => {
  const [eu, outro] = [randomUUID(), randomUUID()];
  const pessoas = [{ id: eu, nome: 'Paula' }, { id: outro, nome: 'Renato' }];
  const r = (dia: string, centavos: number, mais: Partial<RetiradaGuardada> = {}): RetiradaGuardada => ({ id: randomUUID(), dia, centavos, quemId: null, quem: null, oQueE: null, versao: 0, ...mais });
  const minha = { quemId: eu, quem: 'Paula', versao: 1 };
  it('as de janeiro, da mais nova à mais velha, com a soma de cada um; a que falta dizer pede a resposta', () => {
    const t = sociosNaTela({ hoje: HOJE, eu, pessoas, retiradas: [
      r('2027-01-05', 400_000, { ...minha, oQueE: 'pro_labore' }), r('2027-01-22', 1_200_000, { ...minha, oQueE: 'lucro' }), r('2027-01-18', 350_000),
      r('2027-01-05', 400_000, { quemId: outro, quem: 'Renato', oQueE: 'pro_labore', versao: 1 }), r('2026-12-22', 900_000, { ...minha, oQueE: 'lucro' }), r('2026-12-10', 100_000),
    ] });
    expect(t.retiradas.map((x) => [x.titulo, x.texto, x.anotada])).toEqual([
      ['Você, R$ 12.000,00', 'Na sexta, 22/01. Lucro', true], ['R$ 3.500,00', 'Na segunda, 18/01. Falta dizer de quem é e o que é', false],
      ['Você, R$ 4.000,00', 'Na terça, 05/01. Salário de sócio', true], ['Renato, R$ 4.000,00', 'Na terça, 05/01. Salário de sócio', true],
      // A do mês passado só fica enquanto é uma pergunta.
      ['R$ 1.000,00', 'Na quinta, 10/12. Falta dizer de quem é e o que é', false],
    ]);
    expect(t).toMatchObject({ resumo: 'Em janeiro: você, R$ 16.000,00; Renato, R$ 4.000,00.', passaram: null, pessoas });
    expect(t.opcoes.map((o) => o.nome)).toEqual(['Salário de sócio', 'Lucro', 'Adiantamento', 'Conta da empresa paga por ele']);
  });
  it('o lucro acima do limite do mês é pergunta ao contador, e o Regem não diz quanto dá para tirar', () => {
    const t = sociosNaTela({ hoje: HOJE, eu, pessoas, retiradas: [r('2027-01-05', 5_000_001, { ...minha, oQueE: 'lucro' })] });
    expect(t.passaram).toBe('Você passou de R$ 50.000,00 de lucro em janeiro: pergunte ao contador sobre o imposto na hora.');
    expect(sociosNaTela({ hoje: HOJE, eu, pessoas, retiradas: [r('2027-01-05', 5_000_000, { ...minha, oQueE: 'lucro' })] }).passaram).toBeNull();
    expect(sociosNaTela({ hoje: '2027-02-01', eu, pessoas, retiradas: [r('2027-01-05', 100, { ...minha, oQueE: 'lucro' })] }).retiradas).toHaveLength(1);
    expect(sociosNaTela({ hoje: HOJE, eu, pessoas, retiradas: [] })).toMatchObject({ retiradas: [], resumo: null });
  });
  it('a reserva do desenho: R$ 6.660,00 por mês, de março a novembro; a parte que não se sabe diz o que falta', () => {
    const ano = (f: (m: number) => number) => new Map(Array.from({ length: 12 }, (_, i) => [`2026-${String(i + 1).padStart(2, '0')}`, f(i + 1)] as const));
    const vendas = ano((m) => (m === 1 ? 9_000_000 : 11_000_000));
    const compras = ano((m) => (m === 1 ? 4_110_000 : m === 12 ? 5_900_000 : 5_000_000));
    const r9 = reservaDeDezembro({ hoje: HOJE, decimoCentavos: 3_980_000, vendas, compras });
    expect(reservaNaTela(r9, { lojas: 2, semDecimo: null })).toEqual({
      linhas: [
        { titulo: 'O 13º das duas lojas', centavos: 3_980_000, falta: null }, { titulo: 'Estoque maior em dezembro', centavos: 900_000, falta: null },
        { titulo: 'Janeiro mais fraco', centavos: 1_110_000, falta: null },
      ],
      porMes: { titulo: 'Guardando de março a novembro', centavos: 666_000 }, dica: 'Feita com os números de 2026. Em setembro, o 13º é refeito com a folha de agosto.',
    });
    const semNada = reservaNaTela(reservaDeDezembro({ hoje: HOJE, decimoCentavos: null, vendas: new Map(), compras: new Map() }), { lojas: 1, semDecimo: 'Falta a folha' });
    expect(semNada).toMatchObject({ porMes: null, dica: 'Ainda não dá para fazer esta conta.', linhas: [{ titulo: 'O 13º da loja', falta: 'Falta a folha' }, { centavos: null }, { centavos: null }] });
  });
});

