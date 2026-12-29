import { acharPeloNome, deOndeVeioAMedida, disseODestino, grausDitos } from './mister-cozinha-fala';
import { perguntasDeAgora } from './mister-laco';
import { fotosDaPessoa, perguntaComAudio, perguntaComFoto, perguntaEncaminhada, veioEncaminhada } from './mister-midia.regras';
import { origemDe } from './mister-imagem-numeros';

// De onde saem o número, o destino da comida e o nome que o Mister grava: da pessoa, nunca da IA.

/* eslint-disable @typescript-eslint/no-explicit-any */

const visor = (descricao: string, legenda = '', encaminhada = false) =>
  perguntaComFoto({ resumo: 'O visor de um freezer', descricao, tipo: 'outro' } as any, legenda, 'ia', null, encaminhada);

test.each<[string, number[]]>([
  ['deu 3,8', [3.8]],
  ['3.8 °C', [3.8]],
  ['tá em 4 graus', [4]],
  ['−18,4', [-18.4]],
  ['deu -18', [-18]],
  ['menos 18,4 no freezer da batata', [-18.4]],
  ['menos dezoito vírgula quatro', [-18.4]],
  // As duas leituras: 3,8, ou duas medidas.
  ['menos dezoito e quatro', [-18.4, -18, 4]],
  ['três e oito', [3.8, 3, 8]],
  ['3 e 8', [3.8, 3, 8]],
  ['deu 3 e 8 nas duas', [3.8, 3, 8]],
  ['cinco graus e dois', [5.2, 5, 2]],
  ['a primeira deu 3 e a segunda 8', [3, 8]],
  ['3 e 8,5', [3, 8.5]],
  ['deu 4 e 2 pessoas viram', [4]],
  ['três vírgula oito', [3.8]],
  ['três ponto oito', [3.8]],
  ['quatro e meio', [4.5]],
  ['vinte e dois', [22]],
  ['vinte e dois e meio', [22.5]],
  ['sessenta e quatro graus', [64]],
  ['cento e cinco', [105]],
  ['um grau', [1]],
  ['um vírgula dois', [1.2]],
  ['zero', [0]],
  // O que não é grau.
  ['agora às 10:48', []],
  ['às 10h deu 3,8', [3.8]],
  ['às dez e meia deu três e oito', [3.8, 3, 8]],
  ['medi agora às 10 e meia, deu 3,2', [3.2]],
  ['medi às dez e quinze', []],
  ['à uma e meia', []],
  ['ontem, 18/01, estava boa', []],
  ['as 3 geladeiras estão ligadas', []],
  ['uma geladeira só', []],
  ['faz 20 minutos que fechei', []],
  ['dia 19 mediram', []],
  ['joguei fora 2 kg', []],
  ['R$ 1.250,00 de carne', []],
  ['a porta tava aberta', []],
  ['', []],
])('os graus ditos em "%s"', (dito, graus) => {
  expect(grausDitos(dito)).toEqual(graus);
});

/** Os jeitos de falar que o coordenador provou, com o número que a pessoa quis dizer. */
test.each<[string, number]>([
  ['deu três graus e meio na geladeira dos molhos', 3.5], ['3 graus e meio', 3.5], ['deu 3 e meio', 3.5], ['três e meio', 3.5], ['a geladeira 2 tá com 4 graus e meio', 4.5],
  ['três vírgula oito', 3.8], ['3 vírgula 8', 3.8], ['3 ponto 8', 3.8], ['três e oito', 3.8], ['3 e 8', 3.8], ['deu 3,8', 3.8], ['3.8°C', 3.8], ['3,8 ºC', 3.8],
  ['menos dezoito e meio', -18.5], ['menos dezoito graus e meio', -18.5], ['dezoito negativos', -18], ['18 negativo', -18], ['tá dezoito abaixo de zero', -18], ['-18ºC no freezer', -18],
  ['menos 18,4', -18.4], ['menos dezoito vírgula quatro', -18.4], ['tá em zero grau', 0], ['deu um grau', 1], ['um e meio', 1.5], ['um grau e meio', 1.5], ['meio grau', 0.5],
  ['cinco graus e dois', 5.2], ['quatro graus e dois décimos', 4.2], ['óleo a cento e oitenta', 180], ['cento e setenta e cinco graus', 175], ['o balcão tá sessenta e cinco', 65],
  ['sessenta e dois vírgula três', 62.3], ['63 graus', 63], ['deu 180 no óleo da fritadeira', 180], ['medi agora às 10 e meia, deu 3,2', 3.2], ['medi 8h30 e deu quatro', 4],
  ['os 2 freezers deram -18', -18], ['a de 2 portas deu 4', 4], ['geladeira das bebidas: 5', 5], ['a primeira deu 3 e a segunda 8', 8], ['deu 3 e 8 nas duas', 3],
])('"%s" prova a medida %s, com o sinal quando ela o disse', (dito, valor) => {
  expect(deOndeVeioAMedida(valor, [dito])).toBe('fala');
  if (valor < 0) expect(grausDitos(dito)).toContain(valor);
});
test.each<[string, number]>([
  ['medi às 10 e meia', 10.5], ['medi às 10 e meia', 10], ['são 3 geladeiras', 3], ['medi 2 vezes', 2], ['dia 15 eu anotei', 15], ['faz 20 minutos', 20], ['subiu dois décimos', 2],
  ['deu 3 e meio', 3], ['quatro graus e dois décimos', 2],
])('"%s" não prova a medida %s', (dito, valor) => {
  expect(deOndeVeioAMedida(valor, [dito])).toBeNull();
});

describe('de onde veio a medida', () => {
  it('da fala, escrita ou por áudio, com ou sem o sinal', () => {
    expect(deOndeVeioAMedida(3.8, ['a geladeira dos molhos deu 3,8'])).toBe('fala');
    expect(deOndeVeioAMedida(-18, ['freezer deu 18'])).toBe('fala');
    expect(deOndeVeioAMedida(-18.4, [perguntaComAudio('menos dezoito vírgula quatro no freezer da batata')])).toBe('fala');
  });

  it('da foto que ela tirou; a legenda conta como fala', () => {
    expect(deOndeVeioAMedida(-18.4, [visor('Visor digital marcando -18.4')])).toBe('foto');
    expect(deOndeVeioAMedida(-18.4, ['é do freezer da batata', visor('Visor digital marcando -18.4')])).toBe('foto');
    expect(deOndeVeioAMedida(-17, [visor('Visor apagado', 'aqui diz -17')])).toBe('fala');
  });

  it('número que ninguém disse nem mostrou não tem origem', () => {
    expect(deOndeVeioAMedida(-18, ['anota aí a do freezer'])).toBeNull();
    expect(deOndeVeioAMedida(4, ['a geladeira dos molhos deu 3,8'])).toBeNull();
    expect(deOndeVeioAMedida(10, ['anota a das 10:00'])).toBeNull();
    expect(deOndeVeioAMedida(3.8, [])).toBeNull();
  });

  it('a foto, o texto e o áudio encaminhados não valem como medida dela', () => {
    expect(deOndeVeioAMedida(-18.4, [visor('Visor digital marcando -18.4', '', true)])).toBe('encaminhada');
    expect(deOndeVeioAMedida(-18.4, [visor('Visor apagado', 'deu -18,4', true)])).toBe('encaminhada');
    expect(deOndeVeioAMedida(3.8, [perguntaEncaminhada('a geladeira deu 3,8')])).toBe('encaminhada');
    expect(deOndeVeioAMedida(3.8, [perguntaComAudio('a geladeira deu três e oito', true)])).toBe('encaminhada');
    // Encaminhou, e disse o número que ela mesma leu.
    expect(deOndeVeioAMedida(3.8, [`${visor('Visor marcando 9,1', '', true)}\na minha deu 3,8`])).toBe('fala');
  });

  it('as fotos da pessoa, uma a uma; a encaminhada fica de fora', () => {
    const lote = `chegou\n${visor('Visor marcando 3,8', 'esta é a dos molhos')}\n${visor('Visor marcando 9,1', '', true)}\n${visor('Visor marcando -18')}`;
    const fotos = fotosDaPessoa(lote);
    expect(fotos).toHaveLength(2);
    expect(fotos[0]).toContain('3,8');
    expect(fotos[1]).toContain('-18');
    expect([fotosDaPessoa('sem foto'), fotosDaPessoa(null)]).toEqual([[], []]);
    expect([lote, visor('x'), perguntaEncaminhada('x'), 'encaminhada', null].map(veioEncaminhada)).toEqual([true, false, true, false, false]);
  });
});

describe('o que é de agora', () => {
  const m = (hora: string, pergunta: string) => ({ hora, pergunta, resposta: '', consultas: [] });
  it('até 15 minutos atrás, da mais nova à mais velha, também na virada da meia-noite', () => {
    const memoria = [m('10:20', 'velha'), m('10:33', 'a da foto'), m('10:41', 'é do freezer')];
    expect(perguntasDeAgora(memoria, '10:48')).toEqual(['é do freezer', 'a da foto']);
    expect(perguntasDeAgora([m('23:55', 'antes da meia-noite')], '00:05')).toEqual(['antes da meia-noite']);
    expect(perguntasDeAgora([m('10:32', 'dezesseis minutos')], '10:48')).toEqual([]);
    expect(perguntasDeAgora([], '10:48')).toEqual([]);
  });

  it('a origem só leva o campo quando o laço o mandou', () => {
    expect(origemDe({ resultados: [], falas: [], deAgora: ['x', 1] })).toEqual({ resultados: [], falas: [], deAgora: ['x'] });
    expect(origemDe({ resultados: [], falas: [] })).toEqual({ resultados: [], falas: [] });
  });
});

test.each<[string, 'segue' | 'separei' | 'descartei', boolean]>([
  ['segue em uso', 'segue', true],
  ['deixei lá dentro mesmo', 'segue', true],
  ['segue em uso?', 'segue', false],
  ['separei a carne', 'separei', true],
  ['passei tudo pra outra geladeira', 'separei', true],
  ['descartei', 'descartei', true],
  ['joguei a maionese fora', 'descartei', true],
  ['a porta tava aberta, fechei', 'segue', false],
  ['a porta tava aberta, fechei', 'separei', false],
  ['a porta tava aberta, fechei', 'descartei', false],
  ['jogo fora?', 'descartei', false],
])('"%s" diz %s? %s', (fala, destino, disse) => {
  expect(disseODestino(destino, [fala])).toBe(disse);
});

describe('o nome que a pessoa disse', () => {
  const lista = ['Geladeira dos molhos', 'Geladeira das carnes', 'Freezer da batata', 'Freezer', 'Balcão quente'].map((nome) => ({ nome }));
  const achar = (dito: string) => acharPeloNome(lista, dito).map((x) => x.nome);
  it.each<[string, string[]]>([
    ['freezer da batata', ['Freezer da batata']],
    ['o freezer das batatas', ['Freezer da batata']],
    ['geladeira do molho', ['Geladeira dos molhos']],
    ['FREEZER', ['Freezer']],
    ['balcao', ['Balcão quente']],
    ['geladeira', ['Geladeira dos molhos', 'Geladeira das carnes']],
    ['a geladeira dos molhos lá do fundo', ['Geladeira dos molhos']],
    ['câmara fria', []],
    ['', []],
    ['a de', []],
  ])('"%s"', (dito, nomes) => {
    expect(achar(dito)).toEqual(nomes);
  });
});
