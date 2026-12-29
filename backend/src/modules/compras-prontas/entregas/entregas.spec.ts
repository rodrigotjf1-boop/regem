import { DIVERGENCIAS, lerDivergencia } from '../../../common/divergencia';
import { FORNECEDORES, HOJE, insumo } from '../compras-prontas.teste-spec';
import type { Embalagem } from '../quanto-pedir';
import { diasEntre } from '../../perfil-cliente/calendario-regra';
import {
  aberta,
  esperaDesde,
  oQueCobrar,
  porOrdem,
  respostaQueVale,
  situacaoDaDiferenca,
  sobraAteVencer,
  vaoNaCobranca,
  type Fatos,
  type Situacao,
} from './diferenca';
import {
  FALTA,
  assuntoDaCobranca,
  colunasDaDiferenca,
  faixaDasDiferencas,
  naMedida,
  produtoPorExtenso,
  sobraPorExtenso,
  subDaDiferenca,
  textoDaCobranca,
  tituloDaDiferenca,
  topoDaDiferenca,
  vaiJunto,
  type Historia,
  type Medida,
  type ParaCobrar,
} from './diferenca.textos';
import {
  atrasadas, mediaDoAtraso, medirAsEntregas, medirEntrega, situacaoDaLicenca, situacoesDoFornecedor, umaHoraAntes, veioErrada, vendeAlimento, type EntregaLancada, type EntregaMedida,
} from './fornecedor';
import {
  comoEntrega,
  combinado,
  duracao,
  entregaPorExtenso,
  faixaDasLicencas,
  oQueVende,
  licencaPorExtenso,
  textoDaHora,
  textoDaLicenca,
  textoDoContatoMudado,
  topoDoFornecedor,
} from './fornecedor.textos';

// AS CONTAS DO QUE CHEGOU DIFERENTE, com os números do script do protótipo (`mockups/regem-compras-e-fornecedores.html`) no HOJE do desenho.

const medida = (chave: string): Medida => {
  const i = insumo(chave);
  return { unidade: i.un, embalagem: { unidade: i.emb, fator: i.por, origem: 'cadastro' } };
};
const SOLTO = (unidade: string): Medida => ({ unidade, embalagem: { unidade, fator: 1, origem: 'sem' } as Embalagem });
/** O preço da nota por unidade do estoque, como a coluna guarda. */
const custo = (porEmbalagem: number, fator: number): string => (porEmbalagem / 100 / fator).toFixed(6);
/** Os textos do Regem usam o espaço que não quebra dentro do dinheiro em alguns lugares: aqui é o comum. */
const reais = (c: number): string => `R$ ${(c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`;

describe('quanto cobrar', () => {
  it('as cinco diferenças do desenho, no centavo', () => {
    // Tomate: 10 caixas de 6 kg na nota, 8 chegaram.
    const tomate = oQueCobrar({ motivo: 'parcial', nota: 60, chegou: 48, naoServe: null, custo: custo(4800, 6) });
    expect(tomate).toEqual({ quantidade: 12, valorCentavos: 9600, falta: null });
    // Refrigerante: vieram os 20 fardos de 12, e 2 não servem.
    const refri = oQueCobrar({ motivo: 'danificado', nota: 240, chegou: 240, naoServe: 24, custo: custo(3780, 12) });
    expect(refri).toEqual({ quantidade: 24, valorCentavos: 7560, falta: null });
    // Blend: 40 kg na nota, 38,2 na balança. Em ponto flutuante a falta seria 1,7999999999999972.
    const blend = oQueCobrar({ motivo: 'parcial', nota: 40, chegou: 38.2, naoServe: null, custo: '33.70' });
    expect(blend).toEqual({ quantidade: 1.8, valorCentavos: 6066, falta: null });
    // Cheddar: 5 caixas de 4 kg até 15/01, e a loja usa 2,1 kg por dia.
    const c = insumo('cheddar');
    const sobra = sobraAteVencer({ chegou: 20, usaPorDia: c.usa, dias: diasEntre('2027-01-07', '2027-01-15'), fator: c.por });
    expect(sobra).toEqual({ usa: 16.8, embalagens: 1, sobra: 4 });
    const cheddar = oQueCobrar({ motivo: 'validade_curta', nota: 20, chegou: 20, naoServe: sobra.sobra, custo: custo(c.preco, c.por) });
    expect(cheddar).toEqual({ quantidade: 4, valorCentavos: 14800, falta: null });
    // Caixa de hambúrguer: o pacote veio de outro tamanho.
    const caixa = oQueCobrar({ motivo: 'item_trocado', nota: 1, chegou: 1, naoServe: null, custo: '132.00' });
    expect(caixa).toEqual({ quantidade: 1, valorCentavos: 13200, falta: null });

    const abertas = [tomate, refri, blend, cheddar].reduce((s, d) => s + (d.valorCentavos as number), 0);
    expect(abertas).toBe(38026);
    // A conta do Frigorífico Serra Azul com o crédito.
    expect(200500 - (blend.valorCentavos as number)).toBe(194434);
  });

  it('sem saber quanto a nota cobrou, não inventa: o pedido não serve no lugar', () => {
    expect(oQueCobrar({ motivo: 'parcial', nota: null, chegou: 48, naoServe: null, custo: '8' })).toEqual({ quantidade: null, valorCentavos: null, falta: 'nota' });
  });
  it('a nota que cobrou só o que chegou não tem o que pedir', () => {
    expect(oQueCobrar({ motivo: 'parcial', nota: 48, chegou: 48, naoServe: null, custo: '8' })).toEqual({ quantidade: 0, valorCentavos: 0, falta: null });
    expect(oQueCobrar({ motivo: 'excedente', nota: 48, chegou: 60, naoServe: null, custo: '8' })).toEqual({ quantidade: 0, valorCentavos: 0, falta: null });
  });
  it('estragado e validade curta sem o número perguntam quantas; com parte a menos, a parte já é cobrável', () => {
    for (const motivo of ['danificado', 'validade_curta'] as const) {
      expect(oQueCobrar({ motivo, nota: 20, chegou: 20, naoServe: null, custo: '8' })).toEqual({ quantidade: null, valorCentavos: null, falta: 'quantas' });
      expect(oQueCobrar({ motivo, nota: 20, chegou: 18, naoServe: null, custo: '8' })).toEqual({ quantidade: 2, valorCentavos: 1600, falta: null });
      // Quem conferiu disse que nenhuma: não há o que cobrar.
      expect(oQueCobrar({ motivo, nota: 20, chegou: 20, naoServe: 0, custo: '8' })).toEqual({ quantidade: 0, valorCentavos: 0, falta: null });
    }
  });
  it('sem o preço da nota diz o que falta, e o "não serve" nunca passa do que entrou', () => {
    for (const semPreco of [null, '0', 0]) {
      expect(oQueCobrar({ motivo: 'parcial', nota: 10, chegou: 8, naoServe: null, custo: semPreco })).toEqual({ quantidade: 2, valorCentavos: null, falta: 'preco' });
    }
    expect(oQueCobrar({ motivo: 'danificado', nota: 10, chegou: 4, naoServe: 99, custo: '1' })).toEqual({ quantidade: 10, valorCentavos: 1000, falta: null });
  });
  it('a validade que dá para usar toda não sobra; a já vencida sobra inteira', () => {
    expect(sobraAteVencer({ chegou: 20, usaPorDia: 2.5, dias: 8, fator: 4 })).toEqual({ usa: 20, embalagens: 0, sobra: 0 });
    expect(sobraAteVencer({ chegou: 20, usaPorDia: 2.1, dias: -3, fator: 4 })).toEqual({ usa: 0, embalagens: 5, sobra: 20 });
    // 0,3 ÷ 0,1 dá 2,999… e 0,7 ÷ 0,1 dá 6,999…: a divisão não pode criar uma caixa a mais.
    expect(sobraAteVencer({ chegou: 0.3, usaPorDia: 0, dias: 1, fator: 0.1 })).toEqual({ usa: 0, embalagens: 3, sobra: 0.3 });
  });
});

describe('a situação', () => {
  const nada: Fatos = { acertadaEm: null, cobradaEm: null, falouEm: null, resposta: null, entregouDepois: null };
  const em = (dia: string) => `${dia}T12:00:00.000Z`;

  it('as cinco do desenho', () => {
    const casos: [Partial<Fatos>, Situacao][] = [
      [{}, 'cobrar'],
      [{ cobradaEm: em('2026-12-23'), resposta: { diz: 'proxima', lidaEm: em('2026-12-24') }, entregouDepois: '2027-01-06' }, 'nao_veio'],
      [{ cobradaEm: em('2027-01-08'), resposta: { diz: 'desconto', lidaEm: em('2027-01-11') } }, 'abater'],
      [{ cobradaEm: em('2027-01-08') }, 'cobrada'],
      [{ cobradaEm: em('2027-01-04'), acertadaEm: em('2027-01-05') }, 'acertada'],
    ];
    for (const [fatos, esperada] of casos) expect(situacaoDaDiferenca({ ...nada, ...fatos })).toBe(esperada);
  });
  it('a promessa espera a entrega seguinte, e só depois dela vira pergunta', () => {
    const prometida = { ...nada, cobradaEm: em('2026-12-23'), resposta: { diz: 'proxima' as const, lidaEm: em('2026-12-24') } };
    expect(situacaoDaDiferenca(prometida)).toBe('cobrada');
    expect(esperaDesde(prometida)).toBe(em('2026-12-24'));
    expect(situacaoDaDiferenca({ ...prometida, entregouDepois: '2027-01-06' })).toBe('nao_veio');
  });
  it('cobrada de novo, a resposta velha deixa de valer; a entrega seguinte não a traz de volta', () => {
    const deNovo = { ...nada, cobradaEm: em('2027-01-07'), resposta: { diz: 'proxima' as const, lidaEm: em('2026-12-24') }, entregouDepois: '2027-01-06' };
    expect(respostaQueVale(deNovo)).toBeNull();
    expect(esperaDesde(deNovo)).toBeNull();
    expect(situacaoDaDiferenca(deNovo)).toBe('cobrada');
    // Nem a promessa de desconto antiga abate a conta depois de uma cobrança nova.
    expect(situacaoDaDiferenca({ ...deNovo, resposta: { diz: 'desconto', lidaEm: em('2026-12-24') } })).toBe('cobrada');
  });
  it('"Eu falo com ele" espera a próxima entrega, sem dizer que foi cobrada', () => {
    const falo = { ...nada, falouEm: em('2027-01-11') };
    expect(situacaoDaDiferenca(falo)).toBe('cobrada');
    expect(esperaDesde(falo)).toBe(em('2027-01-11'));
    expect(situacaoDaDiferenca({ ...falo, entregouDepois: '2027-01-13' })).toBe('nao_veio');
    // Depois da conversa, a loja mandou a cobrança escrita: a espera agora é pela resposta.
    expect(situacaoDaDiferenca({ ...falo, cobradaEm: em('2027-01-14'), entregouDepois: '2027-01-13' })).toBe('cobrada');
  });
  it('a ordem da lista: a que não veio, as a cobrar da mais antiga, e a acertada mais nova no fim', () => {
    const d = (id: string, situacao: Situacao, dia: string) => ({ id, situacao, dia });
    const lista = [d('1', 'acertada', '2027-01-04'), d('2', 'cobrada', '2027-01-07'), d('3', 'cobrar', '2027-01-11'), d('4', 'nao_veio', '2026-12-23'), d('5', 'acertada', '2027-01-08'), d('6', 'cobrar', '2027-01-09'), d('7', 'abater', '2027-01-08')];
    expect([...lista].sort(porOrdem).map((x) => x.id)).toEqual(['4', '6', '3', '7', '2', '5', '1']);
    expect(lista.filter((x) => aberta(x.situacao))).toHaveLength(5);
  });
  it('a de valor pequeno espera a próxima e vai junto; sem o valor, não vai', () => {
    const x = (id: string, valorCentavos: number | null, situacao: Situacao = 'cobrar') => ({ id, valorCentavos, situacao });
    expect(vaoNaCobranca([x('a', 1500)], 2000)).toEqual([]);
    expect(vaoNaCobranca([x('a', 1500), x('b', 1999)], 2000)).toEqual([]);
    expect(vaoNaCobranca([x('a', 1500), x('b', 9600), x('c', null), x('d', 5000, 'cobrada'), x('e', 7560, 'nao_veio')], 2000).map((d) => d.id)).toEqual(['a', 'b', 'e']);
    expect(vaoNaCobranca([x('a', 1)], 0).map((d) => d.id)).toEqual(['a']);
    expect(vaoNaCobranca([x('a', 2000)], 2000).map((d) => d.id)).toEqual(['a']);
  });
  it('o motivo que esta versão não conhece vale "chegou certo"', () => {
    expect(DIVERGENCIAS).toHaveLength(7);
    expect([lerDivergencia('parcial'), lerDivergencia(null), lerDivergencia('outro_nome')]).toEqual(['parcial', 'ok', 'ok']);
  });
});

describe('o que se lê de cada diferença', () => {
  const TOMATE = { motivo: 'parcial' as const, medida: medida('tomate'), pedido: 60, nota: 60, chegou: 48, naoServe: null, validade: null };
  const REFRI = { motivo: 'danificado' as const, medida: medida('refri'), pedido: 240, nota: 240, chegou: 240, naoServe: 24, validade: null };
  const BLEND = { motivo: 'parcial' as const, medida: SOLTO('kg'), pedido: 40, nota: 40, chegou: 38.2, naoServe: null, validade: null };
  const CHEDDAR = { motivo: 'validade_curta' as const, medida: medida('cheddar'), pedido: 20, nota: 20, chegou: 20, naoServe: 4, validade: '2027-01-15' };
  const CAIXA = { motivo: 'item_trocado' as const, medida: SOLTO('pacote'), pedido: 1, nota: 1, chegou: 1, naoServe: null, validade: null };

  it('o título e as três colunas', () => {
    expect([TOMATE, REFRI, BLEND, CHEDDAR, CAIXA].map(tituloDaDiferenca)).toEqual([
      'Vieram 2 caixas a menos',
      '2 fardos não servem',
      'Pesou menos do que a nota',
      'Validade curta demais',
      'Veio outro item',
    ]);
    expect(colunasDaDiferenca(TOMATE)).toEqual({ pedido: '10 caixas', nota: '10 caixas', chegou: '8 caixas' });
    expect(colunasDaDiferenca(REFRI)).toEqual({ pedido: '20 fardos', nota: '20 fardos', chegou: '20 fardos, e 2 fardos não servem' });
    expect(colunasDaDiferenca(BLEND)).toEqual({ pedido: '40 kg', nota: '40 kg', chegou: '38,2 kg' });
    expect(colunasDaDiferenca(CHEDDAR)).toEqual({ pedido: '5 caixas', nota: '5 caixas', chegou: '5 caixas, com validade até 15/01' });
    expect(colunasDaDiferenca(CAIXA)).toEqual({ pedido: '1 pacote', nota: '1 pacote', chegou: '1 pacote, de outro item' });
    expect(produtoPorExtenso('Tomate', TOMATE.medida)).toBe('Tomate, caixa de 6 kg');
    expect(produtoPorExtenso(' Blend  de carne ', BLEND.medida)).toBe('Blend de carne, por kg');
  });
  it('sem a nota, o título compara com o pedido e a coluna diz o que falta', () => {
    expect(tituloDaDiferenca({ ...TOMATE, nota: null })).toBe('Vieram 2 caixas a menos do que o pedido');
    expect(tituloDaDiferenca({ ...BLEND, nota: null })).toBe('Pesou menos do que o pedido');
    expect(colunasDaDiferenca({ ...TOMATE, nota: null }).nota).toBe('Falta dizer');
    expect(tituloDaDiferenca({ ...TOMATE, nota: 48 })).toBe('Chegou o que a nota cobrou');
  });
  it('o singular, o que não veio e o que não fecha embalagem', () => {
    expect(tituloDaDiferenca({ ...TOMATE, chegou: 54 })).toBe('Veio 1 caixa a menos');
    expect(tituloDaDiferenca({ ...TOMATE, motivo: 'nao_veio', chegou: 0 })).toBe('Não vieram 10 caixas');
    expect(tituloDaDiferenca({ ...TOMATE, motivo: 'nao_veio', pedido: 6, nota: 6, chegou: 0 })).toBe('Não veio 1 caixa');
    expect(colunasDaDiferenca({ ...TOMATE, motivo: 'nao_veio', chegou: 0 }).chegou).toBe('Nada');
    expect(tituloDaDiferenca({ ...REFRI, naoServe: 12 })).toBe('1 fardo não serve');
    expect(tituloDaDiferenca({ ...REFRI, naoServe: null })).toBe('Veio estragado ou amassado');
    expect(naMedida(10, medida('tomate'))).toBe('10 kg');
    expect(tituloDaDiferenca({ ...TOMATE, motivo: 'excedente', chegou: 66 })).toBe('Veio a mais');
  });
  it('a conta da validade curta, escrita', () => {
    expect(sobraPorExtenso({ chegou: 20, usa: 16.8, sobra: 4, ate: '2027-01-15', medida: CHEDDAR.medida })).toBe('A loja usa 16,8 dos 20 kg até 15/01. Sobra 1 caixa.');
    expect(sobraPorExtenso({ chegou: 20, usa: 20, sobra: 0, ate: '2027-01-15', medida: CHEDDAR.medida })).toBe('A loja usa tudo até 15/01.');
  });

  const H: Historia = { situacao: 'cobrar', falta: null, rascunho: 3, pequena: false, cobradaEm: null, falouEm: null, escreveuEm: null, respostaEm: null, entregouDepois: null, fim: null, contato: 'Marcos', valorCentavos: 9600 };
  it('a linha de baixo e a faixa da gaveta, por situação', () => {
    const casos: [Partial<Historia>, string, string, string][] = [
      [{}, 'Rascunho 3 pronto', 'Crédito a pedir: R$ 96,00', 'A mensagem está no rascunho 3.'],
      [{ situacao: 'nao_veio', respostaEm: '2026-12-23', entregouDepois: '2027-01-06' }, 'Prometido em 23/12', 'O crédito veio?', 'Prometido em 23/12. A entrega de 06/01 já chegou, e aqui ninguém anotou o desconto.'],
      [{ situacao: 'abater', respostaEm: '2027-01-11', contato: 'Denise' }, 'Confirmado em 11/01', 'Falta abater na conta', 'Denise confirmou por escrito em 11/01.'],
      [{ situacao: 'cobrada', cobradaEm: '2027-01-08', contato: 'Sônia' }, 'Sem resposta há 4 dias', 'Cobrada em 08/01', 'Sônia ainda não respondeu.'],
      [{ situacao: 'acertada', fim: 'Trocaram em 05/01.' }, 'Trocaram em 05/01', 'Acertada', 'Trocaram em 05/01.'],
    ];
    for (const [parte, sub, titulo, texto] of casos) {
      const h = { ...H, ...parte };
      expect(subDaDiferenca(h, HOJE)).toBe(sub);
      expect(topoDaDiferenca(h, true)).toMatchObject({ titulo, texto });
    }
  });
  it('o que falta dizer, a pequena, a conversa e a promessa', () => {
    expect(subDaDiferenca({ ...H, falta: 'nota' }, HOJE)).toBe(FALTA.nota.sub);
    expect(topoDaDiferenca({ ...H, falta: 'quantas' }, true).titulo).toBe('Quantas não servem?');
    expect(subDaDiferenca({ ...H, pequena: true, rascunho: null }, HOJE)).toBe('Valor pequeno: vai junto com a próxima');
    expect(subDaDiferenca({ ...H, situacao: 'cobrada', falouEm: '2027-01-11' }, HOJE)).toBe('Esperando a próxima entrega');
    expect(subDaDiferenca({ ...H, situacao: 'cobrada', cobradaEm: '2027-01-10', respostaEm: '2027-01-11' }, HOJE)).toBe('Prometido em 11/01, para a próxima entrega');
    expect(subDaDiferenca({ ...H, situacao: 'cobrada', cobradaEm: HOJE }, HOJE)).toBe('Cobrada hoje');
    expect(subDaDiferenca({ ...H, situacao: 'cobrada', cobradaEm: '2027-01-11' }, HOJE)).toBe('Sem resposta há 1 dia');
  });
  it('quem não vê valores lê a mesma coisa sem nenhum valor em reais', () => {
    for (const situacao of ['cobrar', 'nao_veio', 'abater', 'cobrada', 'acertada'] as const) {
      const t = topoDaDiferenca({ ...H, situacao, cobradaEm: '2027-01-08', respostaEm: '2027-01-11', entregouDepois: '2027-01-11' }, false);
      expect(`${t.titulo} ${t.texto}`).not.toMatch(/R\$|96/);
    }
    expect(topoDaDiferenca(H, false).titulo).toBe('A cobrança está pronta');
    expect(faixaDasDiferencas({ abertas: 4, somaCentavos: 38026, semValor: 0 }, true)).toEqual({
      titulo: '4 diferenças abertas · R$ 380,26',
      texto: 'É dinheiro que já saiu, ou vai sair, por mercadoria que não veio como devia.',
    });
    expect(faixaDasDiferencas({ abertas: 1, somaCentavos: 38026, semValor: 0 }, false)).toEqual({ titulo: '1 diferença aberta', texto: 'Confira a prova de cada uma: a foto e o número da nota.' });
    expect(faixaDasDiferencas({ abertas: 0, somaCentavos: 0, semValor: 0 }, true)).toBeNull();
  });
});

describe('a mensagem ao fornecedor', () => {
  const base = { notaRef: '4.812', temFoto: true, prometeu: null, entregouDepois: null, validade: null };
  const TOMATE: ParaCobrar = { ...base, motivo: 'parcial', medida: medida('tomate'), pedido: 60, nota: 60, chegou: 48, naoServe: null, dia: '2027-01-11', produto: 'Tomate', valorCentavos: 9600 };
  const REFRI: ParaCobrar = {
    ...base, motivo: 'danificado', medida: medida('refri'), pedido: 240, nota: 240, chegou: 240, naoServe: 24, dia: '2026-12-23', notaRef: '20.377', produto: 'Refrigerante em lata', valorCentavos: 7560,
    prometeu: 'Pode deixar, abato na próxima.', entregouDepois: '2027-01-06',
  };
  const de = { empresa: 'Burger da Praça', loja: 'Centro' };

  it('uma diferença: o fato, a nota, a foto e o crédito', () => {
    expect(textoDaCobranca({ ...de, contato: 'Marcos', diferencas: [TOMATE] })).toBe(
      'Olá, Marcos. Aqui é Burger da Praça, loja Centro.\nNa entrega de 11/01/2027, a nota 4.812 cobrou 10 caixas de Tomate, e chegaram 8. Segue a foto da conferência.\nPode dar o crédito de R$ 96,00?',
    );
    expect(assuntoDaCobranca(de.empresa, de.loja)).toBe('Diferença na entrega: Burger da Praça, loja Centro');
  });
  it('a prometida leva a frase dele e a entrega que veio sem o crédito', () => {
    expect(textoDaCobranca({ ...de, contato: 'Caio', diferencas: [REFRI] })).toBe(
      'Olá, Caio. Aqui é Burger da Praça, loja Centro.\nNa entrega de 23/12/2026, 2 fardos de Refrigerante em lata chegaram sem condição de uso (nota 20.377). Segue a foto da conferência. Você escreveu: "Pode deixar, abato na próxima.". A entrega de 06/01/2027 veio sem o crédito.\nPode abater R$ 75,60 nesta?',
    );
  });
  it('várias viram uma lista, com o valor de cada uma e a soma', () => {
    const t = textoDaCobranca({ ...de, contato: null, diferencas: [TOMATE, { ...REFRI, prometeu: null, temFoto: false }] });
    expect(t).toBe(
      [
        'Olá. Aqui é Burger da Praça, loja Centro. Conferimos as suas entregas, e falta acertar:',
        '',
        '• Entrega de 11/01/2027: a nota 4.812 cobrou 10 caixas de Tomate, e chegaram 8. Crédito de R$ 96,00.',
        '• Entrega de 23/12/2026: 2 fardos de Refrigerante em lata chegaram sem condição de uso (nota 20.377). Crédito de R$ 75,60.',
        '',
        'São R$ 171,60 no total. Segue a foto da conferência. Pode dar o crédito?',
      ].join('\n'),
    );
  });
  it('a validade curta, o item trocado, o que não veio e a soma de dois motivos', () => {
    const frase = (d: Partial<ParaCobrar>): string => textoDaCobranca({ ...de, contato: 'Ana', diferencas: [{ ...TOMATE, temFoto: false, ...d }] }).split('\n')[1];
    expect(frase({ motivo: 'validade_curta', medida: medida('cheddar'), nota: 20, chegou: 20, naoServe: 4, validade: '2027-01-15', produto: 'Cheddar fatiado', notaRef: '31.550' })).toBe(
      'Na entrega de 11/01/2027, chegaram 5 caixas de Cheddar fatiado (nota 31.550): a validade é 15/01/2027, e até lá a loja não usa 1 caixa.',
    );
    expect(frase({ motivo: 'item_trocado', medida: SOLTO('pacote'), nota: 1, chegou: 1, produto: 'Caixa de hambúrguer', notaRef: null })).toBe('Na entrega de 11/01/2027, a nota cobrou 1 pacote de Caixa de hambúrguer, e veio outro item.');
    expect(frase({ motivo: 'nao_veio', chegou: 0 })).toBe('Na entrega de 11/01/2027, a nota 4.812 cobrou 10 caixas de Tomate, e não chegou nada.');
    expect(frase({ motivo: 'danificado', naoServe: 6 })).toBe('Na entrega de 11/01/2027, a nota 4.812 cobrou 10 caixas de Tomate, e chegaram 8. Além disso, 1 caixa chegou sem condição de uso.');
    expect(frase({ medida: SOLTO('kg'), nota: 40, chegou: 38.2, produto: 'Blend de carne' })).toBe('Na entrega de 11/01/2027, a nota 4.812 cobrou 40 kg de Blend de carne, e chegaram 38,2 kg.');
  });
  it('o que vai junto', () => {
    expect(vaiJunto([TOMATE])).toBe('A foto e o número da nota');
    expect(vaiJunto([TOMATE, REFRI])).toBe('As 2 fotos e os números das notas');
    expect(vaiJunto([{ temFoto: false, notaRef: '1' }])).toBe('O número da nota. Sem foto');
    expect(vaiJunto([{ temFoto: false, notaRef: ' ' }])).toBe('Sem foto e sem o número da nota');
  });
});

describe('como o fornecedor entrega', () => {
  const entregas = (as: string, chegou: readonly [string, number][]): EntregaMedida[] =>
    chegou.map(([dia, depois]) => {
      const [h, m] = as.split(':').map(Number);
      const min = h * 60 + m + depois;
      const hora = `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
      return medirEntrega({ dia, lancada: { dia, hora }, combinadaAs: as }) as EntregaMedida;
    });
  const HORTI = entregas('08:00', [['2026-12-28', 110], ['2026-12-30', 0], ['2027-01-04', 110], ['2027-01-06', 85], ['2027-01-08', 0], ['2027-01-11', 95]]);
  const MESA = entregas('10:00', [['2026-12-03', 0], ['2026-12-10', 0], ['2026-12-17', 20], ['2026-12-24', 0], ['2026-12-31', 0], ['2027-01-07', 0]]);

  it('o atraso do desenho: 4 das 6, em média 1h40', () => {
    expect(atrasadas(HORTI)).toHaveLength(4);
    expect(mediaDoAtraso(HORTI)).toBe(100);
    expect(duracao(mediaDoAtraso(HORTI))).toBe('1h40');
    expect(comoEntrega({ entregou: true, medidas: HORTI })).toBe('Atrasou 4 de 6');
    expect(entregaPorExtenso(HORTI[5])).toEqual({ dia: '11/01', hora: 'Lançada às 09:35', selo: '1h35 depois', atrasou: true });
    // Vinte minutos não é atraso.
    expect(atrasadas(MESA)).toHaveLength(0);
    expect(mediaDoAtraso(MESA)).toBe(0);
    expect(comoEntrega({ entregou: true, medidas: MESA })).toBe('No horário nas últimas 6');
    expect([duracao(40), duracao(60), duracao(125)]).toEqual(['40 min', '1h', '2h05']);
  });
  it('a nota lançada no dia seguinte não conta, nem a sem hora combinada; a que chegou antes é no horário', () => {
    expect(medirEntrega({ dia: '2027-01-11', lancada: { dia: '2027-01-12', hora: '08:05' }, combinadaAs: '08:00' })).toBeNull();
    expect(medirEntrega({ dia: '2027-01-11', lancada: { dia: '2027-01-11', hora: '08:05' }, combinadaAs: null })).toBeNull();
    expect(medirEntrega({ dia: '2027-01-11', lancada: { dia: '2027-01-11', hora: '06:50' }, combinadaAs: '08:00' })?.minutos).toBe(0);
    expect(comoEntrega({ entregou: false, medidas: [] })).toBe('Nunca entregou');
    expect(comoEntrega({ entregou: true, medidas: [] })).toBe('Sem hora para medir');
  });
  describe('quais entregas entram na conta', () => {
    // Segunda, quarta e sexta, às 08:00 (11/01/2027 é segunda).
    const combinado = { dias: [1, 3, 5], entregaAs: '08:00', pedeAte: '16:00' };
    const loja = 'centro';
    const veio = (dia: string, hora: string, o: Partial<{ dia: string | null; lojaId: string }> = {}): EntregaLancada => ({
      lojaId: o.lojaId ?? loja, em: `${dia}T${hora}:00.000Z`, lancada: { dia, hora }, dia: o.dia === undefined ? dia : o.dia,
    });
    const medidas = (entregas: EntregaLancada[], desde: string | null = null, c: typeof combinado | null = combinado) => medirAsEntregas(entregas, c, desde).map((e) => `${e.dia} ${e.minutos}`);

    it('a nota lançada no dia seguinte não conta, mesmo que ele tenha chegado na hora', () => {
      expect(medidas([veio('2027-01-12', '09:30', { dia: '2027-01-11' })])).toEqual([]);
      expect(medidas([veio('2027-01-11', '09:30')])).toEqual(['2027-01-11 90']);
      // Sem o dia no recebimento, vale o do lançamento.
      expect(medidas([veio('2027-01-11', '09:30', { dia: null })])).toEqual(['2027-01-11 90']);
    });
    it('a de um dia que não é o combinado se acertou por fora: não conta como atraso nem como no horário', () => {
      expect(medidas([veio('2027-01-12', '15:00'), veio('2027-01-13', '08:10')])).toEqual(['2027-01-13 10']);
    });
    it('duas notas no mesmo dia são uma viagem, e vale a primeira; em outra loja, é outra', () => {
      expect(medidas([veio('2027-01-11', '08:05'), veio('2027-01-11', '15:40')])).toEqual(['2027-01-11 5']);
      expect(medidas([veio('2027-01-11', '08:05'), veio('2027-01-11', '10:00', { lojaId: 'norte' })])).toEqual(['2027-01-11 5', '2027-01-11 120']);
    });
    it('a hora que mudou não mede as de antes dela', () => {
      const [antes, depois] = [veio('2027-01-08', '09:30'), veio('2027-01-11', '08:10')];
      expect(medidas([antes, depois], '2027-01-09T12:00:00.000Z')).toEqual(['2027-01-11 10']);
      expect(medidas([antes, depois])).toEqual(['2027-01-08 90', '2027-01-11 10']);
    });
    it('só as últimas seis, e sem o combinado não há o que medir', () => {
      const dias = ['2026-12-28', '2026-12-30', '2027-01-01', '2027-01-04', '2027-01-06', '2027-01-08', '2027-01-11'];
      expect(medidas(dias.map((d) => veio(d, '08:00')))).toHaveLength(6);
      expect(medidas(dias.map((d) => veio(d, '08:00')))[0]).toBe('2026-12-30 0');
      expect(medidas([veio('2027-01-11', '09:30')], null, null)).toEqual([]);
      expect(medirAsEntregas([veio('2027-01-11', '09:30')], { ...combinado, entregaAs: null }, null)).toEqual([]);
    });
    it('a hora que o recado sugere é uma antes', () => {
      expect([umaHoraAntes('08:00'), umaHoraAntes('07:30'), umaHoraAntes('00:20')]).toEqual(['07:00', '06:30', '00:00']);
    });
    it('a que veio diferente é a que a nota cobrou e não chegou, ou a que não serve', () => {
      const d = (o: Partial<Parameters<typeof veioErrada>[0]>) => veioErrada({ motivo: 'parcial', quantidade: 2, soOQueChegou: false, ...o });
      expect(d({})).toBe(true);
      // A nota cobrou só o que veio: ninguém errou.
      expect(d({ soOQueChegou: true })).toBe(false);
      // Ainda não se sabe quanto a nota cobrou.
      expect(d({ quantidade: null })).toBe(false);
      expect(d({ quantidade: 0 })).toBe(false);
      for (const motivo of ['danificado', 'validade_curta', 'item_trocado'] as const) expect(d({ motivo, quantidade: null })).toBe(true);
    });
  });
  it('o que ele vende: as categorias, ou os produtos quando falta a categoria de algum', () => {
    const v = (nome: string, categoria: string | null = null) => ({ nome, categoria });
    expect(oQueVende([])).toBeNull();
    expect(oQueVende([v('Tomate', 'Verdura e fruta'), v('Alface', 'verdura e  fruta')])).toBe('Verdura e fruta');
    expect(oQueVende([v('Blend', 'Carne'), v('Peito', 'Frango')])).toBe('Carne e frango');
    expect(oQueVende([v('Muçarela', 'Queijo'), v('Bacon')])).toBe('Muçarela e bacon');
    expect(oQueVende([v('Alface'), v('Limão'), v('Tomate'), v('Batata')])).toBe('Alface, limão e mais 2');
    // A sigla não vira minúscula.
    expect(oQueVende([v('Gelo'), v('GLP P45')])).toBe('Gelo e GLP P45');
  });
  it('a licença do desenho', () => {
    const de = (validade: string | null, vende = true) => {
      const l = situacaoDaLicenca({ vendeAlimento: vende, licenca: validade ? { validade } : null, hoje: HOJE });
      const p = licencaPorExtenso({ ...l, validade });
      return `${p.tom} ${p.nome} ${p.sub}`.trim();
    };
    expect(de('2027-04-30')).toBe('ok Em dia Até 30/04/2027');
    expect(de('2027-01-18')).toBe('warn Vence em 6 dias Em 18/01');
    expect(de(null)).toBe('gold Não mandou');
    expect(de(null, false)).toBe('neutral Não precisa Não é alimento');
    expect(de('2027-01-11')).toBe('crit Venceu Em 11/01/2027');
    expect(de(HOJE)).toBe('warn Vence hoje Em 12/01');
    expect(situacaoDaLicenca({ vendeAlimento: true, licenca: { validade: null }, hoje: HOJE }).situacao).toBe('em_dia');
    // Trinta dias antes ela pede; com trinta e um, ainda não.
    expect(situacaoDaLicenca({ vendeAlimento: true, licenca: { validade: '2027-02-11' }, hoje: HOJE }).situacao).toBe('vence');
    expect(situacaoDaLicenca({ vendeAlimento: true, licenca: { validade: '2027-02-12' }, hoje: HOJE }).situacao).toBe('em_dia');
  });
  it('quem vende alimento: a resposta da pessoa vale; sem ela, só a embalagem e a limpeza ficam de fora', () => {
    const v = (nome: string, categoria: string | null = null) => ({ nome, categoria });
    expect(vendeAlimento(null, [v('Tomate'), v('Alface')])).toBe(true);
    expect(vendeAlimento(null, [v('Caixa de hambúrguer', 'Embalagens'), v('Detergente neutro')])).toBe(false);
    // Um alimento só já basta, e o fornecedor sem produto é pergunta.
    expect(vendeAlimento(null, [v('Guardanapo'), v('Muçarela')])).toBe(true);
    expect(vendeAlimento(null, [])).toBe(true);
    // Palavras parecidas de comida não viram embalagem.
    for (const comida of ['Papelotes de pimenta', 'Farinha de trigo saco 25 kg', 'Palmito pote 1,8 kg', 'Tomate caixa', 'Copo de requeijão', 'Panetone', 'Cachaça de alambique', 'Gelo'])
      expect(vendeAlimento(null, [v(comida)])).toBe(true);
    for (const outro of ['Saco de lixo 100 L', 'Papel toalha', 'Copo descartável 300 ml', 'Pote plástico', 'Luva nitrílica', 'Botijão P45', 'Álcool em gel', 'Marmitex alumínio'])
      expect([outro, vendeAlimento(null, [v(outro)])]).toEqual([outro, false]);
    expect(vendeAlimento(null, [v('Produto 12', 'Material de limpeza')])).toBe(false);
    expect(vendeAlimento('nao', [v('Tomate')])).toBe(false);
    expect(vendeAlimento('sim', [v('Guardanapo')])).toBe(true);
  });
  it('as situações do desenho', () => {
    const s = (o: Partial<Parameters<typeof situacoesDoFornecedor>[0]>) => situacoesDoFornecedor({ atrasos: 0, erradas: 0, licenca: 'em_dia', pedeLicenca: true, ...o });
    expect(s({ atrasos: 4 })).toEqual(['atrasa']); // Hortifrúti Vale Verde
    expect(s({ licenca: 'vence' })).toEqual(['licenca']); // Distribuidora Boa Mesa
    expect(s({ atrasos: 1, licenca: 'nao_mandou' })).toEqual(['licenca']); // Bebidas Litoral
    expect(s({ erradas: 2 })).toEqual(['errado']); // Frigorífico Serra Azul
    expect(s({ atrasos: 1, licenca: 'nao_precisa' })).toEqual(['ok']); // Embalagens Rio Claro
    expect(s({ atrasos: 3, erradas: 2, licenca: 'venceu' })).toEqual(['atrasa', 'errado', 'licenca']);
    expect(s({ licenca: 'nao_mandou', pedeLicenca: false })).toEqual(['ok']);
  });
  it('a faixa e o alto da gaveta', () => {
    const l = (validade: string | null) => ({ ...situacaoDaLicenca({ vendeAlimento: true, licenca: validade ? { validade } : null, hoje: HOJE }), validade });
    expect(faixaDasLicencas([{ nome: 'Distribuidora Boa Mesa', licenca: l('2027-01-18') }, { nome: 'Bebidas Litoral', licenca: l(null) }, { nome: 'Laticínios Dois Irmãos', licenca: l(null) }])).toEqual({
      titulo: '3 licenças pedem você',
      texto: 'A de Distribuidora Boa Mesa vence em 18/01. Não mandaram: Bebidas Litoral e Laticínios Dois Irmãos.',
    });
    expect(faixaDasLicencas([])).toBeNull();
    const topo = (o: Partial<Parameters<typeof topoDoFornecedor>[0]>) => topoDoFornecedor({ situacao: 'ok', medidas: HORTI, erradas: 0, de: 6, licenca: l(null), novo: false, ...o });
    expect(topo({ situacao: 'atrasa' })).toEqual({ tom: 'warn', titulo: 'Atrasou 4 das últimas 6 entregas', texto: 'Em média, 1h40. Só conto o que foi lançado no mesmo dia.' });
    expect(topo({ situacao: 'errado', erradas: 2 }).titulo).toBe('2 das últimas 6 entregas vieram diferentes da nota');
    expect(topo({ situacao: 'licenca', licenca: l('2027-01-18') }).titulo).toBe('A licença vence em 18/01');
    expect(topo({ situacao: 'licenca', novo: true }).texto).toBe('Nunca vendeu para você. O primeiro pedido pede o PIN.');
  });
  it('os recados: a licença, a hora e o aviso ao contato antigo', () => {
    const q = { empresa: 'Burger da Praça', loja: 'Centro', contato: 'Sônia' };
    const e = FORNECEDORES.horti.entrega as NonNullable<typeof FORNECEDORES.horti.entrega>;
    expect(combinado(e)).toBe('segunda, quarta e sexta, às 08:00');
    expect(textoDaLicenca(q, { venceEm: null })).toBe('Olá, Sônia. Aqui é Burger da Praça, loja Centro.\nGuardamos a licença sanitária de quem nos vende alimento. Pode mandar uma foto da sua, com a validade?');
    expect(textoDaLicenca(q, { venceEm: '2027-01-18' })).toContain('A sua que temos vale até 18/01/2027. Pode mandar uma foto da nova, com a validade?');
    expect(textoDaHora(q, { combinado: e, pede: '07:00' })).toContain('O nosso combinado é segunda, quarta e sexta, às 08:00, e a entrega tem chegado depois disso. Dá para vir às 07:00?');
    const mudou = textoDoContatoMudado(q, 'Distribuidora Boa Mesa');
    expect(mudou).toContain('Mudamos o contato para onde vão os nossos pedidos a Distribuidora Boa Mesa.');
    // O aviso não entrega o contato novo a quem pode ter saído da empresa.
    expect(mudou).not.toMatch(/@|\d{4}/);
  });
});

describe('os textos ficam na voz do Regem', () => {
  it('nenhum travessão, e o dinheiro sai de uma função só', () => {
    const tudo = [textoDaLicenca({ empresa: 'A', loja: 'B', contato: null }, { venceEm: null }), ...Object.values(FALTA).flatMap((f) => [f.sub, f.titulo, f.texto])].join(' ');
    expect(tudo).not.toContain('—');
    expect(reais(38026)).toBe('R$ 380,26');
  });
});
