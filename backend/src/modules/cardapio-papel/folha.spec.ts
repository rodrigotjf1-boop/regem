import { ASTERISCO, avisosDoPrato } from '../../common/avisos-do-prato';
import {
  avisoNaFolha,
  avisosDoCadastro,
  cadastroDasLinhas,
  chaveDaFolha,
  horarioDaCategoria,
  lerOpcoesDaFolha,
  montarFolha,
  mudancasDaFolha,
  oQueMudou,
  OUTROS,
  peDoAsterisco,
  peDosAlergenos,
  precosGravados,
  textoParaBraile,
  type AvisoNaFolha,
  type LinhasDoCadastro,
  type OpcoesDaFolha,
} from './folha';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O cardápio de papel (PA-1 a PA-12): o que entra na folha, o que fica de fora com aviso, e o que mudou desde a última.

const C1 = '11111111-1111-4111-8111-111111111111';
const C2 = '22222222-2222-4222-8222-222222222222';
const TUDO: OpcoesDaFolha = { tipo: 'mesa', letra: 'normal', descricao: true, adicionais: true, alergenos: false, taxaServico: false, pausados: false, categorias: null };

type LinhaProduto = LinhasDoCadastro['produtos'][number];
type LinhaOpcao = LinhasDoCadastro['opcoes'][number];
const produto = (id: string, nome: string, preco: unknown, mais: Partial<LinhaProduto> = {}): LinhaProduto => ({
  id,
  nome,
  descricao: null,
  preco_venda: preco,
  disponivel_balcao: true,
  categoria_id: C1,
  extras: null,
  ...mais,
});
const opcao = (produtoId: string, nome: string, preco: unknown, mais: Partial<LinhaOpcao> = {}): LinhaOpcao => ({
  produto_id: produtoId,
  grupo_id: `g-${produtoId}`,
  grupo: 'Adicionais',
  min: 0,
  obrigatorio: false,
  nome,
  preco_delta: preco,
  codigo_pdv: 'A1',
  origem_id: null,
  origem_ativo: null,
  origem_esgotado: null,
  origem_apagada: null,
  origem_pausas: null,
  ...mais,
});
const cadastro = (l: Partial<LinhasDoCadastro>) =>
  cadastroDasLinhas({
    categorias: [
      { id: C1, nome: 'Lanches', disponibilidade: null },
      { id: C2, nome: 'Bebidas', disponibilidade: null },
    ],
    produtos: [],
    variacoes: [],
    opcoes: [],
    ...l,
  });
const nomes = (f: ReturnType<typeof montarFolha>) => f.secoes.map((s) => [s.nome, s.itens.map((i) => i.nome)]);

describe('lerOpcoesDaFolha', () => {
  const corpo = { tipo: 'mesa', letra: 'grande', descricao: true, adicionais: true, alergenos: true, taxaServico: true, pausados: false, categorias: null };

  it('aceita o que a tela manda e guarda as categorias em ordem, sem repetir', () => {
    expect(lerOpcoesDaFolha(corpo)).toEqual(corpo);
    expect(lerOpcoesDaFolha({ ...corpo, categorias: [C2.toUpperCase(), C1, C2, OUTROS] }).categorias).toEqual([C1, C2, OUTROS]);
    const semCategorias: any = { ...corpo };
    delete semCategorias.categorias;
    expect(lerOpcoesDaFolha(semCategorias).categorias).toBeNull();
  });

  it('a lista da porta só leva o nome e o preço; o texto da gráfica não tem tamanho de letra', () => {
    expect(lerOpcoesDaFolha({ ...corpo, tipo: 'porta', pausados: true })).toEqual({
      tipo: 'porta',
      letra: 'grande',
      descricao: false,
      adicionais: false,
      alergenos: false,
      taxaServico: false,
      pausados: true,
      categorias: null,
    });
    expect(lerOpcoesDaFolha({ ...corpo, tipo: 'braile' }).letra).toBe('normal');
  });

  it.each([
    ['nada', undefined, 'Diga qual folha'],
    ['uma lista', [], 'Diga qual folha'],
    ['campo que não conhece', { ...corpo, loja: 'x' }, 'não conhece o campo "loja"'],
    ['folha que não existe', { ...corpo, tipo: 'parede' }, 'Escolha a folha'],
    ['letra que não existe', { ...corpo, letra: 'enorme' }, 'Escolha o tamanho da letra'],
    ['liga/desliga com outro valor', { ...corpo, descricao: 'sim' }, 'descricao'],
    ['liga/desliga ausente', { ...corpo, pausados: undefined }, 'pausados'],
    ['nenhuma categoria marcada', { ...corpo, categorias: [] }, 'Marque ao menos uma categoria'],
    ['categoria que não é id', { ...corpo, categorias: ['Lanches'] }, 'Categoria inválida'],
    ['categorias em texto', { ...corpo, categorias: C1 }, 'Categoria inválida'],
  ])('recusa %s, com o motivo', (_o, dto, motivo) => {
    expect(() => lerOpcoesDaFolha(dto)).toThrow(motivo);
  });

  it('a chave é o tipo e as categorias: a letra não faz outra folha', () => {
    expect(chaveDaFolha({ tipo: 'mesa', categorias: null })).toBe('mesa|todas');
    expect(chaveDaFolha({ tipo: 'porta', categorias: [C1, C2] })).toBe(`porta|${C1},${C2}`);
  });
});

describe('horarioDaCategoria', () => {
  it.each([
    [null, null],
    [[], null],
    [[{ dias: [0, 1, 2, 3, 4, 5, 6], inicio: '00:00', fim: '23:59' }], null],
    [[{ dias: [1, 2, 3, 4, 5], inicio: '11:00', fim: '15:00' }], 'segunda a sexta, das 11:00 às 15:00'],
    [[{ dias: [0, 6], inicio: '18:00', fim: '23:00' }], 'sábado e domingo, das 18:00 às 23:00'],
    [[{ dias: [5, 6, 0], inicio: '18:00', fim: '23:00' }], 'sexta a domingo, das 18:00 às 23:00'],
    [[{ dias: [1, 3, 5], inicio: '11:00', fim: '15:00' }], 'segunda, quarta e sexta, das 11:00 às 15:00'],
    [[{ dias: [6], inicio: '00:00', fim: '23:59' }], 'sábado'],
    [[{ dias: [0, 1, 2, 3, 4, 5, 6], inicio: '18:00', fim: '23:00' }], 'todos os dias, das 18:00 às 23:00'],
    [
      [
        { dias: [1, 2, 3], inicio: '11:00', fim: '15:00' },
        { dias: [6], inicio: '12:00', fim: '16:00' },
      ],
      'segunda a quarta, das 11:00 às 15:00; sábado, das 12:00 às 16:00',
    ],
    [[{ dias: ['x', 9], inicio: '11:00', fim: '15:00' }, { dias: [1], inicio: '11h', fim: '15:00' }], null],
  ])('%j → %s', (janelas, texto) => {
    expect(horarioDaCategoria(janelas)).toBe(texto);
  });
});

describe('o cadastro que a folha lê', () => {
  it('com variação vale o preço de cada uma; a sem preço sai, e o do produto não se anuncia', () => {
    const c = cadastro({
      produtos: [produto('p1', 'Açaí', '9.99'), produto('p2', 'Suco', '8')],
      variacoes: [
        { id: 'v1', produto_id: 'p1', nome: '300 ml', preco_venda: '15' },
        { id: 'v2', produto_id: 'p1', nome: '500 ml', preco_venda: '0' },
        { id: 'v3', produto_id: 'p2', nome: 'Grande', preco_venda: null },
      ],
    });
    expect(c.produtos[0]).toMatchObject({ centavos: 0, variacoes: [{ id: 'v1', nome: '300 ml', centavos: 1500 }] });
    // Todas as variações sem preço: o balcão cobraria a variação, então a folha não anuncia os R$ 8 do produto.
    expect(c.produtos[1]).toMatchObject({ centavos: 0, variacoes: [] });
    expect(avisosDoCadastro(c).semPreco).toEqual(['Suco']);
  });

  it('"Monte o seu": o produto de preço zero sai "a partir de", só com o que o balcão cobra', () => {
    const c = cadastro({
      produtos: [produto('p1', 'Monte o seu', '0')],
      opcoes: [
        opcao('p1', 'Pequeno', '12', { obrigatorio: true, min: 1 }),
        opcao('p1', 'Grande', '20', { obrigatorio: true, min: 1 }),
        opcao('p1', 'Sem gelo', '1', { obrigatorio: true, min: 1, codigo_pdv: null }),
      ],
    });
    expect(c.produtos[0]).toMatchObject({ centavos: 1200, aPartirDe: true });
  });

  it('o adicional sem código PDV não cobra e não vai ao papel; o apagado ou desligado na origem também não; o esgotado fica marcado', () => {
    const c = cadastro({
      produtos: [produto('p1', 'X-Burger', '20')],
      opcoes: [
        opcao('p1', 'Bacon', '5'),
        opcao('p1', 'Bem passado', '0'),
        opcao('p1', 'Molho da casa', '2', { codigo_pdv: ' ' }),
        opcao('p1', 'Cheddar', '4', { origem_id: 'o1', origem_ativo: true, origem_esgotado: true, origem_apagada: false }),
        opcao('p1', 'Ovo', '3', { origem_id: 'o2', origem_ativo: false, origem_esgotado: false, origem_apagada: false }),
        opcao('p1', 'Salada', '3', { origem_id: 'o3', origem_ativo: true, origem_esgotado: false, origem_apagada: true }),
      ],
    });
    expect(c.produtos[0].grupos).toEqual([
      {
        nome: 'Adicionais',
        opcoes: [
          { nome: 'Bacon', centavos: 500, pausada: false },
          { nome: 'Cheddar', centavos: 400, pausada: true },
        ],
      },
    ]);
  });

  it('o emoji e os espaços sobrando saem do texto que se imprime; o acento e o símbolo de preço ficam', () => {
    const c = cadastro({ produtos: [produto('p1', '🔥 X-Tudo  da   Casa ❤️', '30', { descricao: 'Pão, carne 180 g & queijo — R$ 2 a mais™ 👌🏽' })] });
    expect(c.produtos[0].nome).toBe('X-Tudo da Casa');
    expect(c.produtos[0].descricao).toBe('Pão, carne 180 g & queijo — R$ 2 a mais');
  });

  it('categoria desligada não é seção: o produto dela aparece pela outra, ou em "Outros"', () => {
    const c = cadastro({
      produtos: [
        produto('p1', 'Pudim', '9', { categoria_id: 'desligada', extras: [C2] }),
        produto('p2', 'Bala', '1', { categoria_id: 'desligada' }),
        produto('p3', 'X-Burger', '20', { extras: [C2, C1] }),
      ],
    });
    expect(nomes(montarFolha(c, TUDO))).toEqual([
      ['Lanches', ['X-Burger']],
      ['Bebidas', ['Pudim', 'X-Burger']],
      ['Outros', ['Bala']],
    ]);
  });
});

describe('montarFolha', () => {
  const linhas = {
    produtos: [
      produto('p1', 'X-Burger', '20'),
      produto('p2', 'X-Salada', '22'),
      produto('p3', 'Suco', '8', { categoria_id: C2, disponivel_balcao: false }),
      produto('p4', 'Água', '4', { categoria_id: C2 }),
      produto('p5', 'Promoção antiga', '0'),
    ],
    opcoes: [opcao('p1', 'Bacon', '5'), opcao('p2', 'Bacon', '5')],
  };

  it('o pausado à mão e o sem preço ficam de fora, com o nome no aviso', () => {
    const c = cadastro(linhas);
    expect(nomes(montarFolha(c, TUDO))).toEqual([
      ['Lanches', ['X-Burger', 'X-Salada']],
      ['Bebidas', ['Água']],
    ]);
    expect(nomes(montarFolha(c, { ...TUDO, pausados: true }))[1]).toEqual(['Bebidas', ['Suco', 'Água']]);
    expect(avisosDoCadastro(c)).toEqual({
      categorias: [
        { id: C1, nome: 'Lanches' },
        { id: C2, nome: 'Bebidas' },
      ],
      pausados: ['Suco'],
      adicionaisPausados: [],
      semPreco: ['Promoção antiga'],
    });
  });

  it('o adicional pausado à mão também fica de fora com o nome, uma vez só', () => {
    const pausado = { origem_id: 'o1', origem_ativo: true, origem_esgotado: true, origem_apagada: false };
    const c = cadastro({ ...linhas, opcoes: [opcao('p1', 'Bacon', '5', pausado), opcao('p2', 'bacon', '5', pausado), opcao('p2', 'Ovo', '3')] });
    expect(avisosDoCadastro(c).adicionaisPausados).toEqual(['bacon']);
    expect(montarFolha(c, TUDO).precos.map((x) => x.n)).not.toContain('Bacon');
    expect(montarFolha(c, { ...TUDO, pausados: true }).precos.map((x) => x.n)).toContain('Bacon');
  });

  it('só as categorias marcadas entram, na ordem do cadastro', () => {
    const c = cadastro(linhas);
    expect(nomes(montarFolha(c, { ...TUDO, categorias: [C2] }))).toEqual([['Bebidas', ['Água']]]);
    expect(montarFolha(c, { ...TUDO, categorias: ['99999999-9999-4999-8999-999999999999'] })).toEqual({ secoes: [], precos: [], produtos: 0 });
  });

  it('PA-11: os mesmos adicionais em todos os produtos da categoria saem uma vez; se um difere, cada um leva os seus', () => {
    const iguais = montarFolha(cadastro(linhas), TUDO).secoes[0];
    expect(iguais.grupos).toEqual([{ nome: 'Adicionais', opcoes: [{ nome: 'Bacon', centavos: 500 }] }]);
    expect(iguais.itens.every((i) => i.grupos.length === 0)).toBe(true);
    const diferentes = montarFolha(cadastro({ ...linhas, opcoes: [opcao('p1', 'Bacon', '5'), opcao('p2', 'Bacon', '6')] }), TUDO).secoes[0];
    expect(diferentes.grupos).toEqual([]);
    expect(diferentes.itens.map((i) => i.grupos[0].opcoes[0].centavos)).toEqual([500, 600]);
    // Com um produto só, o adicional fica no produto: a frase "vale para todos" não teria a que se referir.
    const um = montarFolha(cadastro({ produtos: [produto('p1', 'X-Burger', '20')], opcoes: [opcao('p1', 'Bacon', '5')] }), TUDO).secoes[0];
    expect(um.grupos).toEqual([]);
    expect(um.itens[0].grupos).toHaveLength(1);
  });

  it('guarda cada preço que escreveu: o produto em duas categorias uma vez, a variação com o nome do produto, o adicional pelo nome', () => {
    const c = cadastro({
      produtos: [produto('p1', 'X-Burger', '20', { extras: [C2] }), produto('p2', 'Açaí', '0'), produto('p3', 'Cachorro-quente', '12')],
      variacoes: [{ id: 'v1', produto_id: 'p2', nome: '300 ml', preco_venda: '15' }],
      opcoes: [opcao('p1', 'Bacon', '5'), opcao('p3', 'bacon', '4'), opcao('p3', 'Milho', '2')],
    });
    const f = montarFolha(c, TUDO);
    expect(f.produtos).toBe(3);
    expect(f.precos).toEqual([
      { c: 'p:p1', n: 'X-Burger', p: [2000] },
      { c: 'o:bacon', n: 'Bacon', p: [400, 500] },
      { c: 'v:p2:v1', n: 'Açaí · 300 ml', p: [1500], g: 'Açaí' },
      { c: 'p:p3', n: 'Cachorro-quente', p: [1200] },
      { c: 'o:milho', n: 'Milho', p: [200] },
    ]);
  });

  it('sem descrição e sem adicionais, a folha não escreve nem guarda nenhum dos dois', () => {
    const c = cadastro({ produtos: [produto('p1', 'X-Burger', '20', { descricao: 'Pão e carne' })], opcoes: [opcao('p1', 'Bacon', '5')] });
    const f = montarFolha(c, { ...TUDO, descricao: false, adicionais: false });
    expect(f.secoes[0].itens[0]).toMatchObject({ descricao: null, grupos: [] });
    expect(f.precos.map((x) => x.c)).toEqual(['p:p1']);
  });

  it('a descrição comprida para na palavra, com reticências', () => {
    const c = cadastro({ produtos: [produto('p1', 'X-Burger', '20', { descricao: `${'palavra '.repeat(60)}fim` })] });
    const d = montarFolha(c, TUDO).secoes[0].itens[0].descricao as string;
    expect(d.length).toBeLessThanOrEqual(301);
    expect(d).toMatch(/palavra…$/);
  });

  it('o adicional pausado só entra quando a pessoa pede os pausados', () => {
    const c = cadastro({
      produtos: [produto('p1', 'X-Burger', '20')],
      opcoes: [opcao('p1', 'Cheddar', '4', { origem_id: 'o1', origem_ativo: true, origem_esgotado: true, origem_apagada: false })],
    });
    expect(montarFolha(c, TUDO).secoes[0].itens[0].grupos).toEqual([]);
    expect(montarFolha(c, { ...TUDO, pausados: true }).secoes[0].itens[0].grupos).toHaveLength(1);
  });
});

describe('os avisos do prato na folha (PA-5; SA-8 e SA-9 da segurança dos alimentos)', () => {
  const rotulo = (mais: Record<string, unknown> = {}) => ({ conferido: true, contem: [], podeConter: [], gluten: null, lactose: null, ...mais }) as any;
  const prato = (mais: Partial<Parameters<typeof avisosDoPrato>[0]> = {}) => avisosDoPrato({ folhas: [], ajuste: null, respostasDoAlcool: [], alcool: null, cru: null, ...mais });
  const insumo = (nome: string, marcacao: any, troca: any = null) => ({ nome, itemId: nome, marcacao, troca });

  it('escreve o que contém e o que pode conter; sem informação, "não informado"; nunca "não contém"', () => {
    const texto = (p: Parameters<typeof prato>[0]) => avisoNaFolha(prato(p)).texto;
    expect(texto({ ajuste: rotulo({ contem: ['Trigo', 'Leite'], podeConter: ['Soja'], gluten: 'sim', lactose: 'sim' }) })).toBe('CONTÉM: TRIGO, LEITE. PODE CONTER: SOJA. Contém glúten. Contém lactose.');
    expect(texto({})).toBe('Alérgenos: não informado.');
    expect(texto({ alcool: 'sim' })).toBe('Alérgenos: não informado. Contém álcool.');
    // A resposta "não" nunca vira frase no papel: a folha impressa não muda quando a receita muda.
    expect(texto({ ajuste: rotulo({ gluten: 'nao', lactose: 'nao' }), alcool: 'nao' })).toBe('Nenhum alérgeno da lista, segundo os rótulos.');
    // O rótulo que trocou: o que se sabia continua, com a dúvida escrita.
    const troca = { oQue: 'marca', em: '2027-01-08T14:00:00.000Z' };
    expect(texto({ folhas: [insumo('Pão', rotulo({ contem: ['Trigo'] }), troca)] })).toBe('CONTÉM: TRIGO. Contém glúten. A conferir: um ingrediente trocou de marca ou de fornecedor.');
  });

  const c = cadastro({ produtos: [produto('p1', 'Hambúrguer ao ponto', '30'), produto('p2', 'Suco', '9', { categoria_id: C2 })] });
  const avisos = new Map<string, AvisoNaFolha>([
    ['p1', avisoNaFolha(prato({ ajuste: rotulo({ contem: ['Trigo'] }), cru: true }))],
    ['p2', avisoNaFolha(prato())],
  ]);

  it('o prato cru leva o asterisco também na folha sem os alérgenos, e a lista do que mudou guarda o nome puro', () => {
    for (const alergenos of [true, false]) {
      const f = montarFolha(c, { ...TUDO, alergenos }, avisos);
      expect(f.secoes.flatMap((s) => s.itens.map((i) => i.nome))).toEqual(['Hambúrguer ao ponto *', 'Suco']);
      expect(f.precos.map((p) => p.n)).toEqual(['Hambúrguer ao ponto', 'Suco']);
      expect(f.secoes.flatMap((s) => s.itens.map((i) => i.alergenos))).toEqual(alergenos ? ['CONTÉM: TRIGO. Contém glúten.', 'Alérgenos: não informado.'] : [null, null]);
      expect(peDoAsterisco(f)).toBe(`* ${ASTERISCO}`);
    }
  });

  it('o pé pergunta só onde há dúvida, e fala dos adicionais só quando eles estão na folha', () => {
    const pe = (mais: Partial<OpcoesDaFolha>, cad = c, a = avisos) => peDosAlergenos(montarFolha(cad, { ...TUDO, alergenos: true, ...mais }, a), 'Avise a equipe.');
    expect(pe({})).toBe('Onde está "não informado" ou "a conferir", pergunte à equipe. Avise a equipe.');
    expect(pe({ categorias: [C1] })).toBe('Avise a equipe.');
    const comBacon = cadastro({ produtos: [produto('p1', 'Hambúrguer ao ponto', '30')], opcoes: [opcao('p1', 'Bacon', '5')] });
    expect(pe({}, comBacon)).toBe('Os adicionais podem mudar os alérgenos. Avise a equipe.');
    expect(pe({ adicionais: false }, comBacon)).toBe('Avise a equipe.');
    // Sem os alérgenos na folha, ou na empresa que nunca marcou nada, não há frase nenhuma.
    expect(pe({ alergenos: false })).toBeNull();
    expect(pe({}, c, new Map())).toBeNull();
  });

  it('a empresa que não marcou nada recebe a folha de sempre, sem campo novo', () => {
    const f = montarFolha(c, { ...TUDO, alergenos: true });
    expect(f.secoes.flatMap((s) => s.itens.map((i) => [i.nome, i.alergenos, 'cru' in i]))).toEqual([['Hambúrguer ao ponto', null, false], ['Suco', null, false]]);
    expect(peDoAsterisco(f)).toBeNull();
  });
});

describe('o que mudou desde a folha que saiu (PA-7)', () => {
  const base = {
    produtos: [produto('p1', 'X-Burger', '20'), produto('p2', 'Açaí', '0'), produto('p3', 'Suco', '8', { categoria_id: C2 })],
    variacoes: [
      { id: 'v1', produto_id: 'p2', nome: '300 ml', preco_venda: '15' },
      { id: 'v2', produto_id: 'p2', nome: '500 ml', preco_venda: '20' },
    ],
    opcoes: [opcao('p1', 'Bacon', '5')],
  };
  const antes = montarFolha(cadastro(base), TUDO).precos;

  it('o preço novo do produto, da variação e do adicional, com o de antes ao lado', () => {
    const agora = cadastro({
      ...base,
      produtos: [produto('p1', 'X-Burger', '21.50'), base.produtos[1], base.produtos[2]],
      variacoes: [base.variacoes[0], { ...base.variacoes[1], preco_venda: '22' }],
      opcoes: [opcao('p1', 'Bacon', '6')],
    });
    expect(mudancasDaFolha(antes, agora, TUDO)).toEqual({
      precos: [
        { nome: 'X-Burger', de: [2000], para: [2150] },
        { nome: 'Bacon (adicional)', de: [500], para: [600] },
        { nome: 'Açaí · 500 ml', de: [2000], para: [2200] },
      ],
      sairam: [],
      entraram: [],
    });
  });

  it('o produto que saiu ou entrou conta uma vez, pelo nome dele; a variação, pelo nome completo', () => {
    const semAcai = cadastro({ ...base, produtos: [base.produtos[0], base.produtos[2], produto('p4', 'Batata', '15')], variacoes: [] });
    expect(mudancasDaFolha(antes, semAcai, TUDO)).toEqual({ precos: [], sairam: ['Açaí'], entraram: ['Batata'] });
    const semUmaVariacao = cadastro({ ...base, variacoes: [base.variacoes[0], { id: 'v3', produto_id: 'p2', nome: '1 litro', preco_venda: '35' }] });
    expect(mudancasDaFolha(antes, semUmaVariacao, TUDO)).toEqual({ precos: [], sairam: ['Açaí · 500 ml'], entraram: ['Açaí · 1 litro'] });
  });

  it('o produto pausado à mão agora continua no papel: a pausa é do dia, e o preço dele segue conferido', () => {
    const pausado = (preco: string) => cadastro({ ...base, produtos: [base.produtos[0], base.produtos[1], produto('p3', 'Suco', preco, { categoria_id: C2, disponivel_balcao: false })] });
    expect(mudancasDaFolha(antes, pausado('8'), TUDO)).toEqual({ precos: [], sairam: [], entraram: [] });
    expect(mudancasDaFolha(antes, pausado('9'), TUDO).precos).toEqual([{ nome: 'Suco', de: [800], para: [900] }]);
    // O que nunca esteve na folha e está pausado também não aparece como novidade.
    const comNovoPausado = cadastro({ ...base, produtos: [...base.produtos, produto('p9', 'Vitamina', '12', { disponivel_balcao: false })] });
    expect(mudancasDaFolha(antes, comNovoPausado, TUDO).entraram).toEqual([]);
    expect(mudancasDaFolha(antes, comNovoPausado, { ...TUDO, pausados: true }).entraram).toEqual(['Vitamina']);
  });

  it('o produto apagado ou sem preço saiu; a categoria desmarcada na folha não é cobrada', () => {
    expect(mudancasDaFolha(antes, cadastro({ ...base, produtos: [produto('p1', 'X-Burger', '0'), base.produtos[1], base.produtos[2]] }), TUDO).sairam).toEqual(['X-Burger', 'Bacon (adicional)']);
    const soLanches = { ...TUDO, categorias: [C1] };
    const folha = montarFolha(cadastro(base), soLanches).precos;
    expect(mudancasDaFolha(folha, cadastro({ ...base, produtos: [base.produtos[0], base.produtos[1], produto('p3', 'Suco', '9', { categoria_id: C2 })] }), soLanches)).toEqual({
      precos: [],
      sairam: [],
      entraram: [],
    });
  });

  it('o nome que mudou com o mesmo preço não é preço novo', () => {
    expect(oQueMudou([{ c: 'p:1', n: 'X-Burger', p: [2000] }], [{ c: 'p:1', n: 'X-Búrguer', p: [2000] }])).toEqual({ precos: [], sairam: [], entraram: [] });
  });

  it('a lista gravada com outra forma não derruba a conferência', () => {
    expect(precosGravados(null)).toEqual([]);
    expect(precosGravados([{ c: 'p:1', n: 'X', p: [100] }, { c: 'p:2', n: 'Y', p: [] }, { c: 1 }, 'x', { c: 'p:3', n: 'Z', p: [1.5] }])).toEqual([{ c: 'p:1', n: 'X', p: [100] }]);
  });
});

describe('textoParaBraile (PA-3)', () => {
  it('texto corrido, uma linha por produto, que abre certo no Bloco de Notas', () => {
    const c = cadastro({
      categorias: [
        { id: C1, nome: 'Lanches', disponibilidade: [{ dias: [1, 2, 3, 4, 5], inicio: '11:00', fim: '15:00' }] },
        { id: C2, nome: 'Bebidas', disponibilidade: null },
      ],
      produtos: [
        produto('p1', 'X-Burger', '20', { descricao: 'Pão, carne e queijo' }),
        produto('p2', 'X-Salada', '22.5', { descricao: 'Com alface e tomate.' }),
        produto('p3', 'Suco', '0', { categoria_id: C2 }),
      ],
      variacoes: [
        { id: 'v1', produto_id: 'p3', nome: '300 ml', preco_venda: '8' },
        { id: 'v2', produto_id: 'p3', nome: '500 ml', preco_venda: '11' },
      ],
      opcoes: [opcao('p1', 'Bacon', '5'), opcao('p2', 'Bacon', '5')],
    });
    const avisos = new Map<string, AvisoNaFolha>([['p1', { texto: 'CONTÉM: TRIGO. Contém glúten.', cru: true }]]);
    const f = montarFolha(c, { ...TUDO, tipo: 'braile', alergenos: true }, avisos);
    const texto = textoParaBraile(f, { loja: 'Lanchonete Exemplo', data: '24/12/2026', cautela: 'Pergunte à equipe.', asterisco: '* A frase da regra.', taxaServico: true });
    expect(texto.startsWith('\uFEFFLANCHONETE EXEMPLO\r\n')).toBe(true);
    expect(texto.slice(1).split('\r\n')).toEqual([
      'LANCHONETE EXEMPLO',
      'Cardápio com os preços de 24/12/2026',
      '',
      'LANCHES',
      'Horário: segunda a sexta, das 11:00 às 15:00.',
      'Adicionais: Bacon, mais R$ 5,00.',
      'X-Burger *. R$ 20,00. Pão, carne e queijo. CONTÉM: TRIGO. Contém glúten.',
      'X-Salada. R$ 22,50. Com alface e tomate.',
      '',
      'BEBIDAS',
      'Suco. 300 ml: R$ 8,00. 500 ml: R$ 11,00.',
      '',
      '* A frase da regra.',
      'A taxa de serviço de 10% é opcional.',
      'Pergunte à equipe.',
      '',
    ]);
  });
});
