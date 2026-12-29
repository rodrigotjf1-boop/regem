import type { NotaNoMister } from '../../common/nota-por-foto';
import { destiladoParaAIa, lerDeixarFora, oQueEntraria, passoDaEntrada, respostaDoDestilado } from './mister-nota-destilado';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A BEBIDA DESTILADA NA NOTA POR FOTO (CF-12 de "Compras e fornecedores"), a parte pura: o que a nota poria no estoque, em que passo o Mister para
// e o que ele diz no lugar do "Lançar". O caminho inteiro está em `mister-nota-destilado-pg.spec.ts`. Tudo inventado.

const ID = '7d9b2c1e-3f54-4a86-9c20-51be0a7d6f38';
const linha = (insumoId: string | null, estado = 'ligado') => ({ descricao: 'ITEM', quantidade: 6, unidade: 'UN', insumoId, estado }) as any;
const nota = (o: Partial<NotaNoMister> = {}): NotaNoMister => ({
  chave: null, numero: '77', emitenteNome: 'Adega Exemplo', emitenteCnpj: null, valorTotalCentavos: 41_000, duplicatas: [], especie: 'nota',
  itens: [linha('gin'), linha('limão', 'fator'), linha('tônica', 'fora'), linha('azeitona', 'item'), linha(null)],
  ...o,
});
const pedido = (resposta: 'receber' | 'nao' | null, faltas: Record<string, string> = {}): any => ({
  listaId: ID, nome: 'Adega de sexta', fornecedor: null, criado: '07/01', itens: 2, batem: 1, resposta,
  decisoes: { faltas: Object.fromEntries(Object.entries(faltas).map(([id, decisao]) => [id, { decisao, para: null }])), aMais: {} },
});

describe('o que a nota poria no estoque', () => {
  it('as linhas ligadas a um produto, também a que espera a conta; a deixada fora e a sem produto, não', () => {
    expect(oQueEntraria(nota())).toEqual(['gin', 'limão']);
  });

  it('só a despesa não mexe no estoque; o cupom só entra quando a pessoa pediu', () => {
    expect(oQueEntraria(nota({ comoLancar: 'despesa' }))).toEqual([]);
    expect(oQueEntraria(nota({ especie: 'cupom' }))).toEqual([]);
    expect(oQueEntraria(nota({ especie: 'cupom', comoLancar: 'estoque' }))).toEqual(['gin', 'limão']);
  });

  it('com o pedido, também o que veio de outro lugar; o cancelado e o que ainda chega, não', () => {
    const faltas = { cachaça: 'outro_lugar', vodca: 'cancelado', rum: 'chega_depois' };
    expect(oQueEntraria(nota({ itens: [linha('limão')], pedido: pedido('receber', faltas) }))).toEqual(['limão', 'cachaça']);
    // "Não é deste pedido": a nota segue sozinha, e as decisões dele não valem.
    expect(oQueEntraria(nota({ itens: [linha('limão')], pedido: pedido('nao', faltas) }))).toEqual(['limão']);
    expect(oQueEntraria(nota({ itens: [linha('limão')], pedido: pedido('receber', faltas), comoLancar: 'despesa' }))).toEqual([]);
  });
});

it('o Mister só para no passo da entrada: antes dele, a pessoa ainda pode querer só a despesa', () => {
  const [antes, daEntrada] = [
    ['total', 'soma', 'duvida:0', 'pedido', 'pedido_estoque', 'como_lancar', 'so_despesa', ''],
    ['item:0', 'fator:12', 'diferencas', 'loja', 'itens_ligados'],
  ];
  expect(antes.filter(passoDaEntrada)).toEqual([]);
  expect(daEntrada.filter(passoDaEntrada)).toEqual(daEntrada);
});

describe('o que ele diz no lugar do "Lançar"', () => {
  it('a nota com uma bebida: a regra, a tela que pede cada coisa e a saída de deixar fora', () => {
    expect(respostaDoDestilado(ID, nota(), ['Gin nacional'])).toEqual({
      texto:
        '🧾 Nota 77 · Adega Exemplo · R$ 410,00\n\n' +
        '*Gin nacional* é bebida destilada, e só entra no estoque com a chave da nota, a foto do lacre, a do rótulo com o lote e as duas pessoas que abriram a caixa. ' +
        'É a regra contra o metanol, e a tela do Regem pede cada coisa.\n\n' +
        'Dê a entrada desta nota inteira em *Estoque › Recebimento*. Se ela não vai para o estoque da loja, toque em *Deixar fora*, e eu lanço o resto por aqui.',
      botoes: [{ id: `doc:sd:${ID}`, titulo: 'Deixar fora' }, { id: `doc:outra:${ID}`, titulo: 'Cancelar' }],
    });
  });

  it('o cupom com duas: no plural', () => {
    const { texto } = respostaDoDestilado(ID, nota({ especie: 'cupom', comoLancar: 'estoque', dataEmissao: '2027-01-11', formaPagamento: 'pix' }), ['Gin nacional', 'Cachaça de alambique']);
    expect(texto).toMatch(/^🧾 Cupom · Adega Exemplo · .+ · R\$ 410,00, pago no Pix\n\n\*Gin nacional\* e \*Cachaça de alambique\* são bebidas destiladas, e só entram no estoque /);
    expect(texto).toContain('Dê a entrada deste cupom inteiro em *Estoque › Recebimento*. Se elas não vão para o estoque da loja, toque em *Deixar fora*');
  });

  it('com o pedido, quem recebe é a tela dele, e não há o que deixar fora: a falta da bebida viraria outro pedido', () => {
    const { texto, botoes } = respostaDoDestilado(ID, nota({ pedido: pedido('receber') }), ['Gin nacional']);
    expect(texto).toMatch(/\n\nReceba este pedido em \*Estoque › Pedidos\*\. Por aqui, eu não lancei nada\.$/);
    expect(texto).not.toContain('Deixar fora');
    expect(botoes).toEqual([{ id: `doc:outra:${ID}`, titulo: 'Cancelar' }]);
  });

  it('cabe no WhatsApp com qualquer cadastro: diz três nomes e quantos mais', () => {
    const comprido = 'Cachaça artesanal envelhecida em barril de amburana, garrafa de 750 ml, safra especial da casa';
    const cinco = respostaDoDestilado(ID, nota({ emitenteNome: 'Distribuidora de Bebidas Exemplo de Nome Comprido Comércio e Importação Ltda' }), Array(5).fill(comprido));
    expect(cinco.texto).toContain('…* e mais 2 são bebidas destiladas, e só entram');
    expect(cinco.texto.length).toBeLessThanOrEqual(1024);
    for (const b of cinco.botoes ?? []) expect(b.titulo.length).toBeLessThanOrEqual(20);
    expect(respostaDoDestilado(ID, nota(), ['A', 'B', 'C']).texto).toContain('*A*, *B* e *C* são bebidas destiladas');
  });
});

it('a IA recebe o motivo e a única saída que ela tem', () => {
  expect(destiladoParaAIa(nota(), ['Gin nacional'])).toBe(
    'Tem bebida destilada (Gin nacional), que não entra no estoque por foto: precisa da chave da nota, das fotos do lacre e do rótulo, do lote e das duas pessoas que abriram a caixa. ' +
      'A nota inteira se lança na tela Estoque › Recebimento. Só se a pessoa disser que a bebida não vai para o estoque, use documento_em_andamento, acao alterar, com a linha dela como ' +
      'fora: o resto segue por aqui.',
  );
  const comPedido = destiladoParaAIa({ pedido: pedido('receber') }, ['Gin nacional', 'Rum']);
  expect(comPedido).toMatch(/^Tem bebida destilada \(Gin nacional e Rum\).* O pedido se recebe na tela Estoque › Pedidos\.$/);
  expect(comPedido).not.toContain('acao alterar');
});

it('o toque em "Deixar fora" diz o documento; outro botão, não', () => {
  expect(lerDeixarFora(`doc:sd:${ID}`)).toBe(ID);
  expect(lerDeixarFora(`doc:sd:${ID.toUpperCase()}`)).toBe(ID);
  for (const outro of [`doc:ns:${ID}`, `doc:sd:${ID}:1`, 'doc:sd:', null, undefined, 7]) expect(lerDeixarFora(outro)).toBeNull();
});
