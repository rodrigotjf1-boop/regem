import { alertasDoTexto } from '../envio/alertas';
import { FORNECEDORES } from '../compras-prontas.teste-spec';
import { comparar, contaDaProposta, medidaDeDentro, medidasParaAnotar, quandoDaProposta, quantasCobrem, type Concorrente, type Medida, type Proposta } from './cotacao';
import { atrasoPorExtenso, faixaDaCotacao, fretePorExtenso, oQueOlhar, oQueSeCota, pagaPorExtenso, porQueFechou, quantoSeCota, relacao, type QuemFalta } from './cotacao.textos';

// A COTAÇÃO SEM BANCO: a conta, a comparação e o que a pessoa lê, com os números do protótipo (40 kg de muçarela, que acaba na quinta, 14/01).

const KG: Medida = { unidade: 'kg', fator: 1 };
const FARDO: Medida = { unidade: 'fardo', fator: 12 };
const ACABA = '2027-01-14';
const disse = (precoCentavos: number, freteCentavos: number | null, chegaEm: string | null, pagaDias: number | null, medida: Medida = KG): Proposta => ({
  ...medida, precoCentavos, freteCentavos, chegaEm, pagaDias,
});
const MESA: Concorrente = { id: 'a', nome: FORNECEDORES.mesa.nome, deCostume: true, novo: false, proposta: disse(3990, 0, '2027-01-14', 28) };
const IRMAOS: Concorrente = { id: 'b', nome: FORNECEDORES.irmaos.nome, deCostume: false, novo: true, proposta: disse(3680, 3500, '2027-01-15', 14) };
const QUEIJOS: Concorrente = { id: 'c', nome: FORNECEDORES.queijos.nome, deCostume: false, novo: false, proposta: disse(3750, 0, '2027-01-20', 21) };
const com = (c: Concorrente, mudou: Partial<Proposta>): Concorrente => ({ ...c, proposta: { ...(c.proposta as Proposta), ...mudou } });

const NINGUEM: QuemFalta = { frase: null, esperando: [], semPreco: [] };
const faixa = (quem: readonly Concorrente[], acaba: string | null = ACABA) => faixaDaCotacao(NINGUEM, comparar(40, acaba, quem), 'Muçarela', acaba);

describe('a comparação', () => {
  it('o total com o frete, quem é o mais barato e quem chega a tempo', () => {
    const c = comparar(40, ACABA, [MESA, IRMAOS, QUEIJOS]);
    expect(c.comPreco.map((p) => [p.nome, p.conta.totalCentavos, p.atraso])).toEqual([
      ['Queijos da Serra', 150000, 6], ['Laticínios Dois Irmãos', 150700, 1], ['Distribuidora Boa Mesa', 159600, 0],
    ]);
    expect([c.barato?.id, c.aTempo.map((p) => p.id), c.melhorATempo?.id]).toEqual(['c', ['a'], 'a']);
    expect(faixa([MESA, IRMAOS, QUEIJOS])).toEqual({
      tom: 'info', titulo: 'Para chegar a tempo, o de sempre',
      texto: 'Só Distribuidora Boa Mesa entrega a tempo: Muçarela acaba em quinta, 14/01. Se der para esperar, Queijos da Serra sai R$ 96,00 mais barato.',
    });
    expect(oQueOlhar(c, 40, 'kg')).toEqual([
      { nome: 'Queijos da Serra', texto: 'é o mais barato: R$ 96,00 a menos que Distribuidora Boa Mesa. Só chega em quarta, 20/01, 6 dias depois de acabar. Pede o dinheiro 7 dias antes que Distribuidora Boa Mesa.' },
      { nome: 'Laticínios Dois Irmãos', texto: 'custa R$ 7,00 a mais que Queijos da Serra. Só chega em sexta, 15/01, 1 dia depois de acabar. Pede o dinheiro 14 dias antes que Distribuidora Boa Mesa. Nunca vendeu para você.' },
      { nome: 'Distribuidora Boa Mesa', texto: 'custa R$ 96,00 a mais que Queijos da Serra. Chega a tempo.' },
    ]);
  });

  it('o mais barato que chega a tempo, e o melhor entre os que chegam', () => {
    expect(faixa([MESA, com(QUEIJOS, { chegaEm: '2027-01-13' })])).toEqual({
      tom: 'info', titulo: 'Mais barato: Queijos da Serra', texto: 'Sai R$ 96,00 a menos que Distribuidora Boa Mesa, e chega a tempo.',
    });
    // Dois a tempo, e o mais barato de todos chega tarde.
    expect(faixa([MESA, com(IRMAOS, { chegaEm: ACABA }), QUEIJOS])).toEqual({
      tom: 'info', titulo: 'Para chegar a tempo, Laticínios Dois Irmãos',
      texto: 'Laticínios Dois Irmãos é o mais barato dos que entregam a tempo: Muçarela acaba em quinta, 14/01. Se der para esperar, Queijos da Serra sai R$ 7,00 mais barato.',
    });
    // Não se sabe quando acaba: só o preço decide, e a frase não fala de prazo.
    expect(faixa([MESA, QUEIJOS], null)).toEqual({ tom: 'info', titulo: 'Mais barato: Queijos da Serra', texto: 'Sai R$ 96,00 a menos que Distribuidora Boa Mesa.' });
  });

  it('ninguém chega a tempo, ou não dá para dizer', () => {
    expect(faixa([com(MESA, { chegaEm: '2027-01-21' }), IRMAOS])).toEqual({
      tom: 'info', titulo: 'Ninguém chega a tempo', texto: 'Muçarela acaba em quinta, 14/01. Quem entrega antes é Laticínios Dois Irmãos, em sexta, 15/01.',
    });
    // Um dos dois não disse o dia: ele pode ser o que chega a tempo, e o Regem não supõe.
    expect(faixa([com(MESA, { chegaEm: null }), IRMAOS])).toBeNull();
    expect(faixa([MESA])).toBeNull();
    expect(oQueOlhar(comparar(40, ACABA, [MESA]), 40, 'kg')).toEqual([]);
  });

  it('o frete que ele não disse só pode subir: não se chama de mais barato quem não o disse', () => {
    const semFrete = comparar(40, ACABA, [MESA, com(QUEIJOS, { freteCentavos: null })]);
    expect([semFrete.barato, semFrete.melhorATempo?.id]).toEqual([null, 'a']);
    expect(oQueOlhar(semFrete, 40, 'kg')[0]).toEqual({
      nome: 'Queijos da Serra', texto: 'só chega em quarta, 20/01, 6 dias depois de acabar. Não disse o frete, e o total pode subir. Pede o dinheiro 7 dias antes que Distribuidora Boa Mesa.',
    });
    // O mais caro sem o frete continua mais caro: o outro segue o mais barato.
    expect(comparar(40, ACABA, [com(MESA, { freteCentavos: null }), QUEIJOS]).barato?.id).toBe('c');
    // Empate: os dois saem igual.
    expect(comparar(40, ACABA, [MESA, com(QUEIJOS, { precoCentavos: 3990 })]).barato).toBeNull();
    // Dois iguais em tudo, sem nada a olhar além do preço: a linha vazia não aparece.
    expect(oQueOlhar(comparar(40, null, [MESA, com({ ...QUEIJOS }, { precoCentavos: 3990, pagaDias: 28 })]), 40, 'kg')).toEqual([]);
  });

  it('quem ainda falta vem antes de qualquer comparação', () => {
    const c = comparar(40, ACABA, [MESA, IRMAOS, QUEIJOS]);
    const diz = (q: Partial<QuemFalta>) => faixaDaCotacao({ ...NINGUEM, ...q }, c, 'Muçarela', ACABA);
    expect(diz({ frase: 'enviar 7, 8 e 9' })).toEqual({ tom: 'falta', titulo: 'Falta mandar', texto: 'O texto está pronto. Para mandar, digite "enviar 7, 8 e 9".' });
    expect(diz({ esperando: [{ nome: 'Laticínios Dois Irmãos', dia: '2027-01-08' }] })).toEqual({
      tom: 'falta', titulo: 'Falta 1 resposta', texto: 'Laticínios Dois Irmãos ainda não respondeu à mensagem de sexta, 08/01.',
    });
    expect(diz({ esperando: [{ nome: 'A', dia: ACABA }, { nome: 'B', dia: ACABA }], semPreco: ['C'] })).toEqual({ tom: 'falta', titulo: 'Faltam 2 respostas', texto: 'A e B ainda não responderam.' });
    expect(diz({ semPreco: ['A'] })).toEqual({ tom: 'falta', titulo: 'Falta anotar 1 preço', texto: 'A respondeu. Anote o preço para comparar.' });
    expect(diz({ semPreco: ['A', 'B'] })).toEqual({ tom: 'falta', titulo: 'Falta anotar 2 preços', texto: 'A e B responderam. Anote o preço para comparar.' });
  });
});

describe('a medida e a conta', () => {
  it('a caixa vem inteira, e o quilo não', () => {
    expect(contaDaProposta(40, disse(45000, 2500, null, null, { unidade: 'caixa', fator: 12 }))).toEqual({ embalagens: 4, quantidade: 48, totalCentavos: 182500 });
    expect(contaDaProposta(36.8, disse(3990, null, null, null))).toEqual({ embalagens: 36.8, quantidade: 36.8, totalCentavos: 146832 });
    const c = comparar(40, null, [MESA, com(QUEIJOS, { unidade: 'caixa', fator: 12, precoCentavos: 40000 })]);
    expect(oQueOlhar(c, 40, 'kg')).toEqual([
      { nome: 'Distribuidora Boa Mesa', texto: 'é o mais barato: R$ 4,00 a menos que Queijos da Serra.' },
      { nome: 'Queijos da Serra', texto: 'custa R$ 4,00 a mais que Distribuidora Boa Mesa. Só vende inteiro: vêm 48 kg. Pede o dinheiro 7 dias antes que Distribuidora Boa Mesa.' },
    ]);
  });

  it('quantas cobrem: a embalagem e o quilo inteiros, e o que é menos de um, em gramas', () => {
    expect([quantasCobrem(296, FARDO), quantasCobrem(36.8, KG), quantasCobrem(0.35, KG), quantasCobrem(40, KG)]).toEqual([25, 37, 0.35, 40]);
  });

  it('o preço se anota na medida da pergunta e nas do cadastro, nunca em gramas', () => {
    const cadastro = { unidade: 'grama', conversoes: [{ unidadeDe: 'caixa', fator: 4000, unidadePara: 'grama' }] as any[] };
    const quilo: Medida = { unidade: 'kg', fator: 1000 };
    const nomes = (c: { unidade: string; medida: Medida }, d: typeof cadastro | null) => medidasParaAnotar(c, d).map((m) => m.unidade);
    expect(medidasParaAnotar({ unidade: 'grama', medida: quilo }, cadastro)[0]).toEqual(quilo);
    expect(nomes({ unidade: 'grama', medida: quilo }, cadastro)).toEqual(['kg', 'caixa']);
    // O estoque passou a ser contado em outra unidade, ou o insumo saiu do cadastro: vale só a da pergunta.
    expect(nomes({ unidade: 'kg', medida: KG }, cadastro)).toEqual(['kg']);
    expect(nomes({ unidade: 'kg', medida: KG }, null)).toEqual(['kg']);
    // Dentro de uma embalagem nova se conta o que a pessoa conhece: quilos, ou as latas do estoque.
    expect(medidaDeDentro({ unidade: 'grama', medida: quilo })).toEqual(quilo);
    expect(medidaDeDentro({ unidade: 'lata', medida: FARDO })).toEqual({ unidade: 'lata', fator: 1 });
  });

  it('a entrega que ele prometeu, e até quando pedir', () => {
    const agora = { dia: '2027-01-12', hora: '15:30' };
    const queijos = { dias: [3], pedeAte: '18:00' };
    // Entrega às quartas, e pede até as 18h da véspera. A entrega seguinte é a do cadastro.
    expect(quandoDaProposta('2027-01-20', queijos, agora)).toEqual({ chega: '2027-01-20', volta: '2027-01-27', limiteDia: '2027-01-19', limiteHora: '18:00' });
    // Prometeu para hoje ou para amanhã depois da hora: o pedido ainda pode ir hoje, e sem a hora que já passou.
    expect(quandoDaProposta('2027-01-12', queijos, agora)).toEqual({ chega: '2027-01-12', volta: '2027-01-13', limiteDia: '2027-01-12', limiteHora: null });
    expect(quandoDaProposta('2027-01-13', { dias: [3], pedeAte: '12:00' }, agora)).toMatchObject({ limiteDia: '2027-01-12', limiteHora: null });
    expect(quandoDaProposta('2027-01-13', queijos, agora)).toMatchObject({ limiteDia: '2027-01-12', limiteHora: '18:00' });
    // Ninguém disse os dias dele: a seguinte é uma semana depois.
    expect(quandoDaProposta('2027-01-20', null, agora)).toEqual({ chega: '2027-01-20', volta: '2027-01-27', limiteDia: '2027-01-19', limiteHora: null });
  });
});

describe('o que a pessoa lê', () => {
  it('quanto se cota, na medida da pergunta', () => {
    expect(oQueSeCota('Muçarela', { quantidade: 40, unidade: 'kg', medida: KG })).toBe('Muçarela, 40 kg');
    expect(quantoSeCota({ quantidade: 60, unidade: 'lata', medida: FARDO })).toBe('5 fardos de 12 latas');
    expect(quantoSeCota({ quantidade: 40000, unidade: 'grama', medida: { unidade: 'kg', fator: 1000 } })).toBe('40 kg');
  });

  it('de quem se compra, o frete, o prazo e o atraso', () => {
    expect([relacao(true, 9), relacao(false, 0), relacao(false, 1), relacao(false, 2)]).toEqual(['O de sempre', 'Nunca vendeu para você', 'Já vendeu 1 vez', 'Já vendeu 2 vezes']);
    expect([fretePorExtenso(null), fretePorExtenso(0), fretePorExtenso(3500)]).toEqual(['Não disse o frete', 'Sem frete', 'Frete de R$ 35,00']);
    expect([pagaPorExtenso(null), pagaPorExtenso(0), pagaPorExtenso(1), pagaPorExtenso(28)]).toEqual(['Não disse', 'À vista', 'Em 1 dia', 'Em 28 dias']);
    expect([atrasoPorExtenso(null), atrasoPorExtenso(0), atrasoPorExtenso(1), atrasoPorExtenso(-3)]).toEqual([null, 'No dia em que acaba', '1 dia depois de acabar', '3 dias antes de acabar']);
  });

  it('por que não dá mais para mexer nela', () => {
    const fechou = (situacao: string, fechadaPorNome: string | null = null) => porQueFechou({ situacao, fechadaPorNome });
    expect(fechou('aberta')).toBeNull();
    expect(fechou('virou_pedido', 'Renata')).toBe('Já virou pedido: quem escolheu foi Renata. Ele está em Estoque › Pedidos.');
    expect(fechou('encerrada', 'Renata')).toBe('Renata encerrou esta cotação.');
    expect(fechou('encerrada')).toBe('Alguém encerrou esta cotação.');
    expect(fechou('venceu')).toBe('A cotação venceu: o preço de duas semanas atrás não vale mais. Peça outra.');
  });

  it('o aviso ao lado do que ele escreveu: pagamento, link e contato novo', () => {
    const [pagamento, link, contato] = [/^Ele fala de como pagar/, /^Tem um link/, /^Ele fala de contato novo/];
    const casos: [string, RegExp[]][] = [
      ['Fechando hoje no Pix desta chave nova, tiro 5%.', [pagamento]],
      ['A conta nova é a do Banco Tal', [pagamento]],
      ['Segue o boleto novo em http://boleto.exemplo.test/123', [pagamento, link]],
      ['Veja a tabela em tabela-de-precos.com.br', [link]],
      ['Mudei de número, me chame no outro whatsapp', [contato]],
      ['Meu telefone mudou', [contato]],
      ['Mantenho o preço da última nota. Entrego quinta.', []],
      ['Na sua região, só entrego às quartas, com pedido até segunda.', []],
      ['R$ 39,90 o kg, frete de 35,00, prazo 28 dias. Qualquer coisa: vendas@fornecedor.exemplo.com', []],
      ['A caixa vem com 4 kg. O número do pedido eu passo depois', []],
    ];
    for (const [texto, esperados] of casos) {
      const avisos = alertasDoTexto(texto);
      expect([texto, avisos.length]).toEqual([texto, esperados.length]);
      esperados.forEach((r, i) => expect(avisos[i]).toMatch(r));
    }
  });
});
