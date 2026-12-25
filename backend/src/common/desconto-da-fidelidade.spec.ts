import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';
import { DESCONTO_DA_FIDELIDADE, ehDescontoDaFidelidade, linhasDeDesconto } from './desconto-da-fidelidade';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O NOME DO DESCONTO DO PLANO (pedido do dono, 25/12/2026: "o desconto entra com o desconto 'Plano fidelidade desconto'"). A via, o
// painel, o resumo do WhatsApp, a conta do cliente e o checkout mostram estas linhas.
const premio = (valor: unknown = 42.9, mais: any = {}) => ({ origem: 'fidelidade', quemBanca: 'loja', rotulo: 'Resgate', valor, ...mais });
const cupom = (valor: unknown = 10) => ({ origem: 'cupom', quemBanca: 'loja', rotulo: 'BEMVINDO', valor });
const doPlano = (valor: number) => ({ rotulo: 'Desconto plano fidelidade', valor });
const resto = (valor: number) => ({ rotulo: 'Desconto', valor });

describe('ehDescontoDaFidelidade', () => {
  it.each(['cardapio', 'anotaai', 'cardapio_web', 'manual', 'totem', '', null])('no canal %s, o prêmio bancado pela loja é do plano', (canal) => {
    expect(ehDescontoDaFidelidade(premio(), canal)).toBe(true);
  });

  // "Clube 99food" é o clube DELES: chamar de plano da loja seria dizer o que a loja não deu.
  it.each(['ifood', '99food', 'keeta', 'IFOOD'])('no %s, a mesma origem é o clube do aplicativo', (canal) => {
    expect(ehDescontoDaFidelidade(premio(), canal)).toBe(false);
  });

  it('o que a plataforma banca, o cupom e a parte vazia não são do plano', () => {
    expect(ehDescontoDaFidelidade(premio(5, { quemBanca: 'marketplace' }), 'cardapio')).toBe(false);
    expect(ehDescontoDaFidelidade(cupom(), 'cardapio')).toBe(false);
    for (const nada of [null, undefined, {}, 'fidelidade']) expect(ehDescontoDaFidelidade(nada, 'cardapio')).toBe(false);
  });
});

describe('linhasDeDesconto', () => {
  it('só o prêmio: uma linha, com o nome do plano (também no pedido antigo, gravado como "Resgate")', () => {
    expect(linhasDeDesconto({ canal: 'cardapio', desconto: '42.90', descontos: [premio()] })).toEqual([doPlano(42.9)]);
  });

  it('o prêmio e o cupom: cada um na sua linha, e a soma é a coluna do pedido', () => {
    const linhas = linhasDeDesconto({ canal: 'cardapio', desconto: '52.90', descontos: [cupom(), premio()] });
    expect(linhas).toEqual([doPlano(42.9), resto(10)]);
    expect(linhas.reduce((s, l) => s + Math.round(l.valor * 100), 0)).toBe(5290);
  });

  it('só o cupom, ou o desconto sem detalhe: "Desconto", como sempre', () => {
    expect(linhasDeDesconto({ canal: 'cardapio', desconto: '10', descontos: [cupom()] })).toEqual([resto(10)]);
    expect(linhasDeDesconto({ canal: 'manual', desconto: 7.5, descontos: null })).toEqual([resto(7.5)]);
  });

  // A Anota AI só grava o detalhe: sem o prêmio na conta, o resumo pulava de "Subtotal R$ 30,00" para "Total R$ 0,00".
  it('a Anota AI, com a coluna zerada: o prêmio sai do detalhe', () => {
    expect(linhasDeDesconto({ canal: 'anotaai', desconto: '0.00', descontos: [premio(30)] })).toEqual([doPlano(30)]);
  });

  it('o canal com a coluna zerada e outro desconto no detalhe segue sem linha (a via tem a conta própria dela)', () => {
    expect(linhasDeDesconto({ canal: 'anotaai', desconto: '0', descontos: [cupom(8)] })).toEqual([]);
    expect(linhasDeDesconto({ canal: 'ifood', desconto: '0', descontos: [premio(5), { origem: 'canal', quemBanca: 'marketplace', valor: 6 }] })).toEqual([]);
  });

  it('o prêmio nunca passa do que entrou na conta do total', () => {
    expect(linhasDeDesconto({ canal: 'cardapio', desconto: '40', descontos: [premio(42.9)] })).toEqual([doPlano(40)]);
  });

  it('no 99 e no iFood, o clube deles fica em "Desconto"', () => {
    expect(linhasDeDesconto({ canal: '99food', desconto: '5', descontos: [premio(5)] })).toEqual([resto(5)]);
  });

  it('o detalhe em texto JSON vale; o que não dá para ler não derruba nem inventa', () => {
    expect(linhasDeDesconto({ canal: 'cardapio', desconto: '42.90', descontos: JSON.stringify([premio('42.90')]) })).toEqual([doPlano(42.9)]);
    expect(linhasDeDesconto({ canal: 'cardapio', desconto: '10', descontos: '{quebrado' })).toEqual([resto(10)]);
    expect(linhasDeDesconto({ canal: 'cardapio', desconto: '0', descontos: [premio('abc'), premio(-3), premio(null), null] })).toEqual([]);
    for (const nada of [null, undefined, {}]) expect(linhasDeDesconto(nada)).toEqual([]);
  });

  it('o nome é um só: "Desconto plano fidelidade"', () => {
    expect(DESCONTO_DA_FIDELIDADE).toBe('Desconto plano fidelidade');
  });
});

// A TELA mostra as linhas que o servidor manda (`frontend/src/lib/descontos-do-pedido.ts`), carregada aqui sozinha, como texto.
describe('descontoEmLinhas (a tela)', () => {
  const { descontoEmLinhas } = (() => {
    const fonte = readFileSync(join(__dirname, '..', '..', '..', 'frontend', 'src', 'lib', 'descontos-do-pedido.ts'), 'utf8');
    const js = ts.transpileModule(fonte, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
    const m: any = { exports: {} };
    new Function('module', 'exports', js)(m, m.exports);
    return m.exports as { descontoEmLinhas: (p: any) => { rotulo: string; valor: number }[] };
  })();

  it('mostra as linhas do servidor como vieram, também quando não há nenhuma', () => {
    const pedido = { canal: 'cardapio', desconto: '52.90', descontos: [cupom(), premio()] };
    expect(descontoEmLinhas({ ...pedido, descontoLinhas: linhasDeDesconto(pedido) })).toEqual([doPlano(42.9), resto(10)]);
    // O canal com a coluna preenchida e nenhuma linha: quem decide é o servidor.
    expect(descontoEmLinhas({ desconto: '5', descontoLinhas: [] })).toEqual([]);
  });

  it('com o servidor da loja ainda na versão de antes (sem o campo), a linha única de sempre', () => {
    expect(descontoEmLinhas({ desconto: '42.90' })).toEqual([resto(42.9)]);
    expect(descontoEmLinhas({ desconto: '0.00' })).toEqual([]);
    expect(descontoEmLinhas({ desconto: null })).toEqual([]);
    expect(descontoEmLinhas(null)).toEqual([]);
  });
});
