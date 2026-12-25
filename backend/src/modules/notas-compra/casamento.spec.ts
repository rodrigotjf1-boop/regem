import {
  casarNotas,
  fraseDaDiferenca,
  fraseDasDiferencas,
  numeroDaChave,
  referenciaDoPedido,
  type LinhaDoPedido,
  type MemoriaDoFornecedor,
  type NotaParaCasar,
  type PedidoParaCasar,
  type ProdutoDoEstoque,
} from './casamento';
import type { ItemDaNota } from './conferencia-da-nota';
import { chaveDoDePara } from '../../common/nota-por-foto';

// O casamento da nota de compra com o pedido e com o que chegou (fase N2). Função pura: sem banco, sem SEFAZ.

const FORNECEDOR = 'f-1';
const EMITENTE = '11222333000181';
const LOJA = 'loja-1';
/** cUF 35, AAMM 2612, o CNPJ do emitente, modelo 55, série 001, número 1234, emissão 1, código 12345678, dígito 0. */
const CHAVE = `352612${EMITENTE}55001000001234112345678` + '0';

let seq = 0;
function item(descricao: string, unidade: string, quantidade: number, valorUnitario: number, codigo: string | null = null): ItemDaNota {
  seq += 1;
  return { numero: seq, codigo, ean: null, descricao, ncm: null, cfop: null, unidade, quantidade, valorUnitario, valorTotal: Math.round(quantidade * valorUnitario * 100) / 100 };
}

function produto(id: string, nome: string, unidade: string, extra: Partial<ProdutoDoEstoque> = {}): ProdutoDoEstoque {
  return { id, nome, nomeComercial: null, unidade, conversoes: [], ...extra };
}

function linha(id: string, p: ProdutoDoEstoque, pedida: number, preco: number | null, chegou: number | null): LinhaDoPedido {
  return { id, produto: p, pedida, precoPedido: preco, precoConferido: preco, chegou };
}

function nota(itens: ItemDaNota[], extra: Partial<NotaParaCasar> = {}): NotaParaCasar {
  const valor = Math.round(itens.reduce((s, i) => s + (i.valorTotal ?? 0), 0) * 100) / 100;
  return {
    id: 'n-1',
    unidadeId: LOJA,
    chave: CHAVE,
    emitente: EMITENTE,
    valor,
    emitidaEm: '2026-12-20T10:00:00-03:00',
    fornecedores: [FORNECEDOR],
    conhecido: true,
    completa: true,
    itens,
    ...extra,
  };
}

function pedido(linhas: LinhaDoPedido[], extra: Partial<PedidoParaCasar> = {}): PedidoParaCasar {
  return {
    id: 'p-1',
    nome: 'Pedido de segunda',
    unidadeId: LOJA,
    fornecedorId: FORNECEDOR,
    criadoEm: '2026-12-18T09:00:00-03:00',
    recebido: linhas.every((l) => l.chegou != null),
    recebidoEm: linhas.every((l) => l.chegou != null) ? '2026-12-20T15:00:00-03:00' : null,
    notaRef: null,
    linhas,
    ...extra,
  };
}

/** O Intl separa o "R$" do número com o espaço que não quebra. */
const semNbsp = (s: string) => s.replace(/\u00a0/g, ' ');

const casar = (notas: NotaParaCasar[], pedidos: PedidoParaCasar[], memorias = new Map<string, MemoriaDoFornecedor>()) => casarNotas(notas, pedidos, memorias);

const BATATA = produto('batata', 'Batata palito', 'kg', { conversoes: [{ unidadeDe: 'caixa', fator: 10, unidadePara: 'kg' }] });

describe('o número e a referência da nota', () => {
  it('o número sai da chave, sem os zeros da frente', () => {
    expect(numeroDaChave(CHAVE)).toBe('1234');
    expect(numeroDaChave('123')).toBeNull();
  });

  it('o pedido que traz o número (ou a chave) desta nota aponta para ela; o de outra nota, não', () => {
    expect(referenciaDoPedido('NF 1234', CHAVE)).toBe('esta');
    expect(referenciaDoPedido('001234', CHAVE)).toBe('esta');
    expect(referenciaDoPedido(CHAVE, CHAVE)).toBe('esta');
    expect(referenciaDoPedido('NF 999', CHAVE)).toBe('outra');
    expect(referenciaDoPedido(CHAVE.slice(0, 43) + '9', CHAVE)).toBe('outra');
    expect(referenciaDoPedido(null, CHAVE)).toBeNull();
    expect(referenciaDoPedido('sem número', CHAVE)).toBeNull();
    // Dez a 43 dígitos não é número de nota nem chave: não decide.
    expect(referenciaDoPedido('12345678901', CHAVE)).toBeNull();
  });
});

describe('item a item, com a unidade na conta', () => {
  it('a caixa da nota vira kg pela conversão do cadastro e bate com o que chegou: a nota casa e fica pronta', () => {
    const r = casar([nota([item('BATATA PALITO CONGELADA CX', 'CX', 3, 150)])], [pedido([linha('l-1', BATATA, 30, 15, 30)])]).get('n-1')!;
    expect(r.situacao).toBe('casou');
    expect(r.pelo).toBe('itens');
    expect(r.pedido?.id).toBe('p-1');
    expect(r.itens[0]).toMatchObject({ situacao: 'bate', fator: 10, naNota: 30, chegou: 30, precoNaNota: 15, produto: 'Batata palito', unidade: 'kg' });
    expect(r.diferencas).toEqual([]);
    expect(r.pronta).toBe(true);
  });

  it('liga pelo nome comercial também (V119) e mostra o comercial', () => {
    const pao = produto('pao', 'Pão de hambúrguer', 'unidade', { nomeComercial: 'Pão brioche 50g' });
    const r = casar([nota([item('PAO BRIOCHE 50G', 'UN', 40, 1.2)])], [pedido([linha('l-1', pao, 40, 1.2, 40)])]).get('n-1')!;
    expect(r.itens[0]).toMatchObject({ situacao: 'bate', produto: 'Pão brioche 50g', produtoId: 'pao' });
    expect(r.situacao).toBe('casou');
  });

  it('a medida da descrição contra a caixa do cadastro vira DÚVIDA, nunca um palpite (ERR-1300)', () => {
    const maionese = produto('maionese', 'Maionese', 'caixa', { conversoes: [{ unidadeDe: 'caixa', fator: 6, unidadePara: 'kg' }] });
    const r = casar([nota([item('MAIONESE TRADICIONAL VIGOR 1KG', 'UN', 6, 18)])], [pedido([linha('l-1', maionese, 1, 108, 1)])]).get('n-1')!;
    expect(r.itens[0].situacao).toBe('duvida');
    expect(r.itens[0].fator).toBeNull();
    expect(r.itens[0].duvida).toContain('Confira a conta de Maionese');
    expect(r.itens[0].duvida).toContain('1 kg');
    expect(r.situacao).toBe('diferenca');
    expect(r.pronta).toBe(false);
  });

  it('a unidade que o cadastro não alcança vira dúvida com a frase do que falta', () => {
    const guardanapo = produto('guard', 'Guardanapo', 'unidade');
    const r = casar([nota([item('GUARDANAPO PAPEL FOLHA', 'PCT', 5, 4)])], [pedido([linha('l-1', guardanapo, 5, 4, 5)])]).get('n-1')!;
    expect(r.itens[0]).toMatchObject({ situacao: 'duvida', fator: null });
    expect(r.itens[0].duvida).toBe('A nota está em PCT, e o estoque de Guardanapo em unidade: o cadastro não diz quanto vale 1 PCT.');
    expect(r.situacao).toBe('diferenca');
  });

  it('dois produtos do pedido igualmente parecidos: dúvida, sem ligar a nenhum', () => {
    const prato = produto('prato', 'Queijo prato', 'kg');
    const mussarela = produto('mus', 'Queijo mussarela', 'kg');
    const r = casar(
      [nota([item('QUEIJO FATIADO', 'KG', 5, 40)])],
      [pedido([linha('l-1', prato, 5, 40, 5), linha('l-2', mussarela, 5, 40, 5)])],
    ).get('n-1');
    // Sem nenhum item ligado, o pedido não casa pelos itens: a nota fica sem pedido.
    expect(r?.situacao).toBe('sem_pedido');
  });

  it('o empate dentro de um pedido que casa pelos outros itens vira dúvida no item', () => {
    const prato = produto('prato', 'Queijo prato', 'kg');
    const mussarela = produto('mus', 'Queijo mussarela', 'kg');
    const r = casar(
      [nota([item('QUEIJO FATIADO', 'KG', 5, 40), item('BATATA PALITO CX', 'CX', 1, 150)])],
      [pedido([linha('l-1', prato, 5, 40, 5), linha('l-2', mussarela, 5, 40, 5), linha('l-3', BATATA, 10, 15, 10)])],
    ).get('n-1')!;
    expect(r.situacao).toBe('diferenca');
    expect(r.itens[0].situacao).toBe('duvida');
    expect(r.itens[0].duvida).toContain('parece tanto');
    expect(r.itens[0].produtoId).toBeNull();
    expect(r.itens[1].situacao).toBe('bate');
  });

  it('a memória do fornecedor liga pelo código e usa a conta lembrada só na MESMA unidade impressa', () => {
    const ovo = produto('ovo', 'Ovo branco', 'unidade');
    const it1 = item('XPTO 123', 'CX', 2, 24, '777');
    const memoria: MemoriaDoFornecedor = new Map([[chaveDoDePara({ codigo: '777', descricao: 'XPTO 123' }), { itemId: 'ovo', fator: 12, unidadeNota: 'CX' }]]);
    const r = casar([nota([it1])], [pedido([linha('l-1', ovo, 24, 2, 24)])], new Map([[EMITENTE, memoria]])).get('n-1')!;
    expect(r.itens[0]).toMatchObject({ situacao: 'bate', fator: 12, naNota: 24 });

    // A conta lembrada era para "UN": na caixa ela não vale, e o cadastro não alcança a caixa.
    const outra: MemoriaDoFornecedor = new Map([[chaveDoDePara({ codigo: '777', descricao: 'XPTO 123' }), { itemId: 'ovo', fator: 12, unidadeNota: 'UN' }]]);
    const r2 = casar([nota([item('XPTO 123', 'CX', 2, 24, '777')])], [pedido([linha('l-1', ovo, 24, 2, 24)])], new Map([[EMITENTE, outra]])).get('n-1')!;
    expect(r2.itens[0].situacao).toBe('duvida');
  });

  it('a linha que a memória diz que não entra no estoque (o frete) não atrapalha o casamento', () => {
    const frete = item('FRETE', 'UN', 1, 20, 'FRT');
    const memoria: MemoriaDoFornecedor = new Map([[chaveDoDePara({ codigo: 'FRT', descricao: 'FRETE' }), { itemId: null, fator: null, unidadeNota: null }]]);
    const r = casar([nota([item('BATATA PALITO CX', 'CX', 3, 150), frete])], [pedido([linha('l-1', BATATA, 30, 15, 30)])], new Map([[EMITENTE, memoria]])).get('n-1')!;
    expect(r.itens.map((i) => i.situacao)).toEqual(['bate', 'fora_do_estoque']);
    expect(r.situacao).toBe('casou');
    expect(r.pronta).toBe(true);
  });
});

describe('as diferenças', () => {
  it('a nota cobra mais do que chegou: a diferença com o valor', () => {
    const r = casar([nota([item('BATATA PALITO CX', 'CX', 4, 150)])], [pedido([linha('l-1', BATATA, 40, 15, 30)])]).get('n-1')!;
    expect(r.situacao).toBe('diferenca');
    expect(r.itens[0]).toMatchObject({ situacao: 'a_mais', naNota: 40, chegou: 30 });
    expect(r.diferencas[0]).toMatchObject({ tipo: 'a_mais', valor: 150 });
    expect(semNbsp(fraseDaDiferenca(r.diferencas[0], true))).toBe('A nota cobra 40 kg de Batata palito; o recebimento conferiu 30. São R$ 150,00 a mais do que chegou.');
    // Quem não vê valores em R$ não recebe nenhum valor em reais.
    expect(fraseDaDiferenca(r.diferencas[0], false)).not.toMatch(/R\$/);
  });

  it('o preço da nota acima do pedido: a diferença com a conta do que sobe', () => {
    const r = casar([nota([item('BATATA PALITO CX', 'CX', 3, 165)])], [pedido([linha('l-1', BATATA, 30, 15, 30)])]).get('n-1')!;
    expect(r.itens[0]).toMatchObject({ situacao: 'preco', precoNaNota: 16.5, precoNoPedido: 15 });
    expect(semNbsp(fraseDaDiferenca(r.diferencas[0], true))).toBe('Batata palito está na nota a R$ 16,50 por kg; o pedido foi a R$ 15,00. São R$ 45,00 a mais em 30 kg.');
    expect(fraseDaDiferenca(r.diferencas[0], false)).toBe('O preço de Batata palito na nota é diferente do pedido.');
  });

  it('o item que voltou inteiro no recebimento', () => {
    const r = casar([nota([item('BATATA PALITO CX', 'CX', 3, 150)])], [pedido([linha('l-1', BATATA, 30, 15, 0)])]).get('n-1')!;
    expect(r.itens[0].situacao).toBe('voltou_inteiro');
    expect(r.situacao).toBe('diferenca');
  });

  it('o item da nota que não está no pedido', () => {
    const r = casar(
      [nota([item('BATATA PALITO CX', 'CX', 3, 150), item('DETERGENTE NEUTRO 500ML', 'UN', 2, 3)])],
      [pedido([linha('l-1', BATATA, 30, 15, 30)])],
    ).get('n-1')!;
    expect(r.situacao).toBe('diferenca');
    expect(r.itens[1].situacao).toBe('sem_pedido_nem_entrega');
    expect(fraseDasDiferencas(r.diferencas, true)).toBe('A nota cobra "DETERGENTE NEUTRO 500ML", que não está no pedido.');
  });

  it('a frase da faixa diz quantas diferenças mais', () => {
    const r = casar(
      [nota([item('BATATA PALITO CX', 'CX', 4, 150), item('DETERGENTE NEUTRO 500ML', 'UN', 2, 3), item('SACO LIXO 100L', 'UN', 1, 30)])],
      [pedido([linha('l-1', BATATA, 40, 15, 30)])],
    ).get('n-1')!;
    expect(r.diferencas).toHaveLength(3);
    expect(fraseDasDiferencas(r.diferencas, false)).toBe('A nota cobra 40 kg de Batata palito; o recebimento conferiu 30. E mais 2 diferenças nos itens abaixo.');
  });

  it('antes de chegar: casa, mas não fica pronta; e a nota com mais do que o pedido é diferença', () => {
    const r = casar([nota([item('BATATA PALITO CX', 'CX', 3, 150)])], [pedido([linha('l-1', BATATA, 30, 15, null)])]).get('n-1')!;
    expect(r.situacao).toBe('casou');
    expect(r.itens[0].situacao).toBe('ainda_nao_chegou');
    expect(r.pronta).toBe(false);

    const r2 = casar([nota([item('BATATA PALITO CX', 'CX', 4, 150)])], [pedido([linha('l-1', BATATA, 30, 15, null)])]).get('n-1')!;
    expect(r2.itens[0].situacao).toBe('a_mais_que_o_pedido');
    expect(r2.situacao).toBe('diferenca');
  });

  it('a diferença pequena da conta (meio por cento) não é diferença', () => {
    const r = casar([nota([item('BATATA PALITO CX', 'CX', 3, 150)])], [pedido([linha('l-1', BATATA, 30, 15, 29.9)])]).get('n-1')!;
    expect(r.itens[0].situacao).toBe('bate');
  });
});

describe('qual pedido casa com qual nota', () => {
  it('sem o fornecedor no cadastro: desconhecido, sem procurar pedido', () => {
    const r = casar([nota([item('BATATA PALITO CX', 'CX', 3, 150)], { conhecido: false, fornecedores: [] })], [pedido([linha('l-1', BATATA, 30, 15, 30)])]).get('n-1')!;
    expect(r.situacao).toBe('desconhecido');
    expect(r.pedido).toBeNull();
    expect(r.itens).toHaveLength(1);
  });

  it('o pedido de outra loja não serve; o feito em "Todas as lojas" serve (V4)', () => {
    const it1 = item('BATATA PALITO CX', 'CX', 3, 150);
    expect(casar([nota([it1])], [pedido([linha('l-1', BATATA, 30, 15, 30)], { unidadeId: 'outra-loja' })]).get('n-1')!.situacao).toBe('sem_pedido');
    expect(casar([nota([it1])], [pedido([linha('l-1', BATATA, 30, 15, 30)], { unidadeId: null })]).get('n-1')!.situacao).toBe('casou');
  });

  it('o pedido de outro fornecedor não serve', () => {
    const r = casar([nota([item('BATATA PALITO CX', 'CX', 3, 150)])], [pedido([linha('l-1', BATATA, 30, 15, 30)], { fornecedorId: 'f-2' })]).get('n-1')!;
    expect(r.situacao).toBe('sem_pedido');
  });

  it('fora da janela (45 dias antes) só casa pelo número da nota no pedido', () => {
    const velho = { criadoEm: '2026-10-01T09:00:00-03:00' };
    const it1 = item('BATATA PALITO CX', 'CX', 3, 150);
    expect(casar([nota([it1])], [pedido([linha('l-1', BATATA, 30, 15, 30)], velho)]).get('n-1')!.situacao).toBe('sem_pedido');
    const r = casar([nota([it1])], [pedido([linha('l-1', BATATA, 30, 15, 30)], { ...velho, notaRef: '1234' })]).get('n-1')!;
    expect(r.situacao).toBe('casou');
    expect(r.pelo).toBe('referencia');
  });

  it('o pedido com o número de OUTRA nota não serve', () => {
    const r = casar([nota([item('BATATA PALITO CX', 'CX', 3, 150)])], [pedido([linha('l-1', BATATA, 30, 15, 30)], { notaRef: '999' })]).get('n-1')!;
    expect(r.situacao).toBe('sem_pedido');
  });

  it('um pedido casa com UMA nota: a que bate melhor; a outra fica sem pedido', () => {
    const n1 = nota([item('BATATA PALITO CX', 'CX', 3, 150)], { id: 'n-1' });
    const n2 = nota([item('BATATA PALITO CX', 'CX', 5, 150)], { id: 'n-2', chave: CHAVE.slice(0, 25) + '000001235' + CHAVE.slice(34) });
    const r = casar([n2, n1], [pedido([linha('l-1', BATATA, 30, 15, 30)])]);
    expect(r.get('n-1')!.situacao).toBe('casou');
    expect(r.get('n-2')!.situacao).toBe('sem_pedido');
  });

  it('dois pedidos do mesmo fornecedor: cada nota fica com o seu, e o empate sai pela data mais perto', () => {
    const n1 = nota([item('BATATA PALITO CX', 'CX', 3, 150)]);
    const antigo = pedido([linha('l-1', BATATA, 30, 15, 30)], { id: 'p-antigo', criadoEm: '2026-12-01T09:00:00-03:00' });
    const recente = pedido([linha('l-2', BATATA, 30, 15, 30)], { id: 'p-recente', criadoEm: '2026-12-19T09:00:00-03:00' });
    expect(casar([n1], [antigo, recente]).get('n-1')!.pedido?.id).toBe('p-recente');
    expect(casar([n1], [recente, antigo]).get('n-1')!.pedido?.id).toBe('p-recente');
  });

  it('só com o resumo (antes da Ciência): casa pelo fornecedor e pelo valor, nunca fica pronta', () => {
    const resumo = nota([], { completa: false, valor: 450 });
    const r = casar([resumo], [pedido([linha('l-1', BATATA, 30, 15, 30)])]).get('n-1')!;
    expect(r).toMatchObject({ situacao: 'casou', pelo: 'valor', pronta: false, itens: [] });

    // Com a folga de 1% (o frete e o imposto que a nota soma).
    expect(casar([nota([], { completa: false, valor: 453 })], [pedido([linha('l-1', BATATA, 30, 15, 30)])]).get('n-1')!.situacao).toBe('casou');
    // Valor longe do pedido: sem pedido.
    expect(casar([nota([], { completa: false, valor: 600 })], [pedido([linha('l-1', BATATA, 30, 15, 30)])]).get('n-1')!.situacao).toBe('sem_pedido');
  });

  it('o pedido ainda não recebido casa, mas a nota não entra na confirmação em lote', () => {
    const r = casar([nota([item('BATATA PALITO CX', 'CX', 3, 150)])], [pedido([linha('l-1', BATATA, 30, 15, 30)], { recebido: false })]).get('n-1')!;
    expect(r.situacao).toBe('casou');
    expect(r.pronta).toBe(false);
  });
});

// A nota CONFIRMADA segura a quantidade que cobrou de cada linha (`jaCobrado`, lido do `cobrado` das confirmadas): a mesma compra
// cobrada de novo não casa "pronta", a entrega em duas notas continua casando, e a nota que cobra menos do que chegou é diferença.
describe('a nota em dobro e a nota a menos', () => {
  const MUCARELA = produto('mus', 'Muçarela', 'caixa');
  const comJa = (l: LinhaDoPedido, quantidade: number, notas = ['48213']): LinhaDoPedido => ({ ...l, jaCobrado: { quantidade, notas } });

  it('a segunda nota igual depois da confirmada: "Já cobrado em outra nota", com o número, fora do lote', () => {
    const r = casar([nota([item('MUCARELA', 'CX', 10, 280)])], [pedido([comJa(linha('l-1', MUCARELA, 10, 280, 10), 10)])]).get('n-1')!;
    expect(r.itens[0]).toMatchObject({ situacao: 'ja_cobrado', naNota: 10, chegou: 10, jaCobrado: { quantidade: 10, notas: ['48213'] } });
    expect(r.situacao).toBe('diferenca');
    expect(r.pronta).toBe(false);
    expect(fraseDasDiferencas(r.diferencas, true)).toBe(
      'A nota 48.213, já confirmada, cobrou 10 caixas de Muçarela; esta cobra mais 10, e chegaram 10. Confira se não é a mesma compra cobrada de novo.',
    );
    // A mesma nota SEM a confirmada antes: bate e fica pronta (a regra está no que já foi cobrado, não no pedido).
    expect(casar([nota([item('MUCARELA', 'CX', 10, 280)])], [pedido([linha('l-1', MUCARELA, 10, 280, 10)])]).get('n-1')!.pronta).toBe(true);
  });

  it('antes de chegar, a conta com o já cobrado é contra o pedido; duas notas confirmadas aparecem pelos números', () => {
    const r = casar([nota([item('MUCARELA', 'CX', 10, 280)])], [pedido([comJa(linha('l-1', MUCARELA, 10, 280, null), 10, ['48213', '48300'])])]).get('n-1')!;
    expect(r.itens[0].situacao).toBe('ja_cobrado');
    expect(fraseDaDiferenca(r.diferencas[0], false)).toBe(
      'As notas 48.213 e 48.300, já confirmadas, cobraram 10 caixas de Muçarela; esta cobra mais 10, e o pedido foi de 10. Confira se não é a mesma compra cobrada de novo.',
    );
  });

  it('esta nota sozinha já passaria do que chegou, e outra já cobrou: a pergunta é a da compra cobrada de novo', () => {
    const r = casar([nota([item('MUCARELA', 'CX', 12, 280)])], [pedido([comJa(linha('l-1', MUCARELA, 10, 280, 10), 1)])]).get('n-1')!;
    expect(r.itens[0].situacao).toBe('ja_cobrado');
    expect(fraseDaDiferenca(r.diferencas[0], true)).toBe(
      'A nota 48.213, já confirmada, cobrou 1 caixa de Muçarela; esta cobra mais 12, e chegaram 10. Confira se não é a mesma compra cobrada de novo.',
    );
  });

  it('a entrega em duas notas (6 + 4 de 10): a primeira cobra menos do que chegou; a segunda, depois da primeira confirmada, casa e fica pronta', () => {
    const primeira = casar([nota([item('MUCARELA', 'CX', 6, 280)])], [pedido([linha('l-1', MUCARELA, 10, 280, 10)])]).get('n-1')!;
    expect(primeira.itens[0].situacao).toBe('a_menos');
    expect(primeira.situacao).toBe('diferenca');
    expect(primeira.pronta).toBe(false);
    expect(fraseDaDiferenca(primeira.diferencas[0], true)).toBe('A nota cobra 6 caixas de Muçarela; o recebimento conferiu 10.');
    expect(primeira.cobra).toEqual([{ linha: 'l-1', q: 6 }]);

    const segunda = casar([nota([item('MUCARELA', 'CX', 4, 280)])], [pedido([comJa(linha('l-1', MUCARELA, 10, 280, 10), 6)])]).get('n-1')!;
    expect(segunda.itens[0]).toMatchObject({ situacao: 'bate', naNota: 4, jaCobrado: { quantidade: 6 } });
    expect(segunda.situacao).toBe('casou');
    expect(segunda.pronta).toBe(true);
    expect(segunda.cobra).toEqual([{ linha: 'l-1', q: 4 }]);
  });

  it('a nota a menos com o já cobrado diz a soma; antes de chegar, menos do que o pedido é a entrega em partes', () => {
    const r = casar([nota([item('MUCARELA', 'CX', 3, 280)])], [pedido([comJa(linha('l-1', MUCARELA, 10, 280, 10), 3)])]).get('n-1')!;
    expect(r.itens[0].situacao).toBe('a_menos');
    expect(fraseDaDiferenca(r.diferencas[0], true)).toBe('A nota cobra 3 caixas de Muçarela, e a nota 48.213, já confirmada, cobrou 3: são 6; o recebimento conferiu 10.');

    const partes = casar([nota([item('MUCARELA', 'CX', 6, 280)])], [pedido([linha('l-1', MUCARELA, 10, 280, null)])]).get('n-1')!;
    expect(partes.itens[0].situacao).toBe('ainda_nao_chegou');
    expect(partes.situacao).toBe('casou');
  });

  it('a nota prefere o pedido que ainda espera a nota ao já cobrado inteiro, mesmo mais longe na data', () => {
    const it1 = item('BATATA PALITO CX', 'CX', 3, 150);
    const jaCobrado = pedido([comJa(linha('l-1', BATATA, 30, 15, 30), 30)], { id: 'p-cobrado', criadoEm: '2026-12-19T09:00:00-03:00' });
    const esperando = pedido([linha('l-2', BATATA, 30, 15, 30)], { id: 'p-esperando', criadoEm: '2026-12-05T09:00:00-03:00' });
    const r = casar([nota([it1])], [jaCobrado, esperando]).get('n-1')!;
    expect(r.pedido?.id).toBe('p-esperando');
    expect(r.pronta).toBe(true);
  });

  it('só o resumo: o pedido já cobrado inteiro não casa pelo valor (a nota fica "Sem pedido"); o número da nota no pedido continua valendo', () => {
    const cobradoInteiro = () => pedido([comJa(linha('l-1', BATATA, 30, 15, 30), 30)]);
    expect(casar([nota([], { completa: false, valor: 450 })], [cobradoInteiro()]).get('n-1')!.situacao).toBe('sem_pedido');
    // Cobrado pela metade: o valor ainda casa (o resto do pedido pode ser desta nota).
    expect(casar([nota([], { completa: false, valor: 450 })], [pedido([comJa(linha('l-1', BATATA, 30, 15, 30), 15)])]).get('n-1')!.situacao).toBe('casou');
    // O número desta nota escrito no pedido: casa pela referência.
    const r = casar([nota([], { completa: false, valor: 450 })], [{ ...cobradoInteiro(), notaRef: '1234' }]).get('n-1')!;
    expect(r).toMatchObject({ situacao: 'casou', pelo: 'referencia' });
  });

  it('o que a confirmação grava (`cobra`): a nota inteira pelos itens ligados; o resumo pelo pedido inteiro; sem pedido, nada', () => {
    const inteira = casar([nota([item('BATATA PALITO CX', 'CX', 3, 150), item('DETERGENTE NEUTRO 500ML', 'UN', 2, 3)])], [pedido([linha('l-1', BATATA, 30, 15, 30)])]).get('n-1')!;
    expect(inteira.cobra).toEqual([{ linha: 'l-1', q: 30 }]);
    // O item em dúvida (sem a conta) não entra: não se sabe quanto ele cobra.
    const guardanapo = produto('guard', 'Guardanapo', 'unidade');
    const duvida = casar([nota([item('GUARDANAPO PAPEL FOLHA', 'PCT', 5, 4), item('BATATA PALITO CX', 'CX', 3, 150)])], [pedido([linha('l-9', guardanapo, 5, 4, 5), linha('l-1', BATATA, 30, 15, 30)])]).get('n-1')!;
    expect(duvida.cobra).toEqual([{ linha: 'l-1', q: 30 }]);
    // Só o resumo que bateu a soma do QUE CHEGOU: as linhas pelo que chegou; a soma do PEDIDO: pelo pedido.
    const pelaChegada = casar([nota([], { completa: false, valor: 300 })], [pedido([linha('l-1', BATATA, 30, 15, 20)])]).get('n-1')!;
    expect(pelaChegada.cobra).toEqual([{ linha: 'l-1', q: 20 }]);
    const peloPedido = casar([nota([], { completa: false, valor: 450 })], [pedido([linha('l-1', BATATA, 30, 15, 20)])]).get('n-1')!;
    expect(peloPedido.cobra).toEqual([{ linha: 'l-1', q: 30 }]);
    expect(casar([nota([item('BATATA PALITO CX', 'CX', 3, 150)])], []).get('n-1')!.cobra).toEqual([]);
  });
});
