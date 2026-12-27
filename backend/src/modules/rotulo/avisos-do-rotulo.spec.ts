import { avisosDoRotulo, type AvisosDoRotulo, propostaRecebida, temAviso, textosDaFoto } from './avisos-do-rotulo';

// O QUE O RÓTULO DIZ: as frases como elas vêm escritas nas embalagens, com o texto quebrado em linhas e a letra que a leitura troca. O que
// não está escrito fica em branco.

const ler = (...textos: string[]) => avisosDoRotulo(textos);
const so = (a: AvisosDoRotulo) => ({ contem: a.contem, pode: a.podeConter, gluten: a.gluten, lactose: a.lactose, alcool: a.alcool });
const nada = { contem: [], pode: [], gluten: null, lactose: null, alcool: null };

describe('a frase do aviso', () => {
  it('contém, pode conter, glúten e lactose, com o texto quebrado em linhas', () => {
    const a = ler('ALÉRGICOS: CONTÉM DERIVADOS DE TRIGO, LEITE\nE SOJA. PODE CONTER AMENDOIM, CASTANHA-DE-\nCAJU E OVOS. CONTÉM GLÚTEN. CONTÉM LACTOSE.');
    expect(so(a)).toEqual({ contem: ['Trigo', 'Soja', 'Leite'], pode: ['Ovos', 'Amendoim', 'Castanha-de-caju'], gluten: 'sim', lactose: 'sim', alcool: null });
    expect(a.frases).toEqual(['CONTÉM DERIVADOS DE TRIGO, LEITE E SOJA', 'PODE CONTER AMENDOIM, CASTANHA-DE-CAJU E OVOS', 'CONTÉM GLÚTEN', 'CONTÉM LACTOSE']);
  });

  it('o "não" do rótulo só responde o glúten e a lactose', () => {
    expect(so(ler('ALÉRGICOS: CONTÉM LEITE. NÃO CONTÉM GLÚTEN. ZERO LACTOSE'))).toEqual({ ...nada, contem: ['Leite'], gluten: 'nao', lactose: 'nao' });
    expect(so(ler('Não contém glúten e lactose'))).toEqual({ ...nada, gluten: 'nao', lactose: 'nao' });
    expect(so(ler('SEM LACTOSE'))).toEqual({ ...nada, lactose: 'nao' });
    expect(so(ler('Baixo teor de lactose'))).toEqual({ ...nada, lactose: 'sim' });
    // "Não contém ovos" não vira marca nenhuma: o que não está no "contém" a pessoa responde quando diz que conferiu.
    expect(so(ler('NÃO CONTÉM OVOS NEM CONSERVANTES'))).toEqual(nada);
    expect(so(ler('Sem conservantes. Contém 4 unidades.'))).toEqual(nada);
  });

  it('sem ponto e sem acento, cada frase acaba onde começa a outra', () => {
    expect(so(ler('ALERGICOS CONTEM LEITE E DERIVADOS CONTEM LACTOSE NAO CONTEM GLUTEN VALIDADE 12/02/2027 LOTE 0801 INDUSTRIA DE TRIGO SA'))).toEqual({
      ...nada,
      contem: ['Leite'],
      gluten: 'nao',
      lactose: 'sim',
    });
  });

  it('o que não é o alérgeno fica de fora', () => {
    const casos: [string, string[]][] = [
      ['Contém leite de coco', []],
      ['Contém manteiga de cacau', []],
      ['Contém 10 peças', []],
      ['Contém noz-moscada', []],
      ['Contém nozes e noz-pecã', ['Nozes', 'Pecã']],
      ['Contém castanhas', ['Castanhas (outras)']],
      ['Contém castanha-do-pará', ['Castanha-do-pará']],
      ['Contém castanha de caju, castanha do brasil e avelãs', ['Avelã', 'Castanha-de-caju', 'Castanha-do-pará']],
      ['Contém camarão', ['Crustáceos']],
      ['Contém extrato de malte', ['Cevada']],
      ['Contém amêndoas e macadâmias', ['Amêndoa', 'Macadâmia']],
    ];
    for (const [t, esperado] of casos) expect([t, ler(t).contem]).toEqual([t, esperado]);
  });

  it('o que contém vence o que pode conter, e as duas respostas ao mesmo tempo ficam em branco', () => {
    expect(so(ler('CONTÉM LEITE. PODE CONTER LEITE E SOJA.'))).toEqual({ ...nada, contem: ['Leite'], pode: ['Soja'] });
    expect(ler('CONTÉM GLÚTEN. NÃO CONTÉM GLÚTEN.').gluten).toBeNull();
    const a = ler('CONTÉM TRIGO. NÃO CONTÉM GLÚTEN.');
    expect([a.gluten, a.frases]).toEqual([null, ['CONTÉM TRIGO', 'NÃO CONTÉM GLÚTEN']]);
  });
});

describe('a lista de ingredientes', () => {
  it('os nomes somam ao que o aviso diz, e as duas fotos contam juntas', () => {
    const a = ler(
      'INGREDIENTES: Farinha de trigo enriquecida com ferro e ácido fólico (vit. B9), açúcar, leite em pó, ovo em pó, emulsificante lecitina de soja (INS 322). INFORMAÇÃO NUTRICIONAL porção de 50 g',
      'ALÉRGICOS: CONTÉM TRIGO, LEITE, OVOS E SOJA. PODE CONTER GERGELIM E AMENDOIM. CONTÉM GLÚTEN',
    );
    expect(so(a)).toEqual({ contem: ['Trigo', 'Ovos', 'Soja', 'Leite'], pode: ['Amendoim'], gluten: 'sim', lactose: null, alcool: null });
    expect(a.frases[0]).toBe('Na lista de ingredientes: Farinha de trigo enriquecida com ferro, leite em pó, ovo em pó, emulsificante lecitina de soja');
  });

  it('o álcool: só o "sim", pelo ingrediente ou pelo teor; o vinagre e o "sem álcool" não contam', () => {
    expect(ler('Ingredientes: tomate, açúcar, bourbon, alho').alcool).toBe('sim');
    expect(ler('Ingredientes: água, álcool etílico potável, aroma').alcool).toBe('sim');
    expect(ler('Cerveja puro malte. Teor alcoólico 4,7% vol').alcool).toBe('sim');
    expect(ler('40% vol').alcool).toBe('sim');
    for (const t of ['Ingredientes: água, vinagre de álcool, sal', 'Ingredientes: fermentado acético de álcool', 'Cerveja sem álcool 0,0% vol', 'Teor alcoólico: 0,5% vol', 'Ingredientes: água e sal'])
      expect([t, ler(t).alcool]).toEqual([t, null]);
  });
});

it('a foto sem o aviso não propõe nada, e nunca diz "não contém"', () => {
  for (const t of ['', 'Pão brioche 500 g', 'Ingredientes: água, sal', '🍞 Feito com carinho']) {
    expect([t, so(ler(t))]).toEqual([t, nada]);
    expect(temAviso(ler(t))).toBe(false);
  }
});

it('os textos da leitura: só o que estava escrito, sem o que ela descreveu', () => {
  const dados = { resultados: [{ titulo: 'Pão com trigo', contexto: 'contém trigo', transcricao: 'CONTÉM OVOS', secoes: [{ texto: 'CONTÉM LEITE' }, { texto: 'CONTÉM OVOS' }, null, { texto: 3 }] }, null] };
  expect(textosDaFoto(dados)).toEqual({ textos: ['CONTÉM OVOS', 'CONTÉM LEITE'] });
  expect(textosDaFoto({ resultados: [] })).toEqual({ textos: [] });
  for (const torto of [null, {}, { resultados: 'x' }, 'x']) expect(textosDaFoto(torto)).toBeNull();
});

it('a proposta que volta da nuvem só entra com a forma certa', () => {
  const boa = ler('CONTÉM LEITE. NÃO CONTÉM GLÚTEN.');
  expect(propostaRecebida(JSON.parse(JSON.stringify(boa)))).toEqual(boa);
  expect(propostaRecebida({ ...boa, contem: ['Leite', 'Veneno'], gluten: 'talvez', alcool: 'nao', outro: 1 })).toEqual({ ...boa, gluten: null });
  for (const torta of [null, 'x', {}, { contem: 'Leite', podeConter: [], frases: [] }]) expect(propostaRecebida(torta)).toBeNull();
});
