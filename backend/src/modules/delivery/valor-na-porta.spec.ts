import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';
import { centavosDeDesconto, nadaAReceberNaPorta, pagoOuSemCusto, pedidoSemCusto, sqlPagoOuSemCusto, sqlPedidoSemCusto } from './valor-na-porta';
import { CASOS_NA_PORTA, comNomeDeColuna } from './valor-na-porta.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO SEM CUSTO (pedido do dono, 25/12/2026): "se escolher retirada é só selecionar o resgate, a nota sai zerada, sem custo… e como
// não tem custo, não tem forma de pagamento, só se ele adicionar algo à parte". A mesma tabela passa pela conta do servidor e pela da
// tela (`frontend/src/lib/valor-na-porta.ts`, carregada como texto): as duas dizem a mesma coisa em cada caso (V74).
describe('o pedido sem custo: a mesma resposta no servidor e na tela', () => {
  const tela = (() => {
    const fonte = readFileSync(join(__dirname, '..', '..', '..', '..', 'frontend', 'src', 'lib', 'valor-na-porta.ts'), 'utf8');
    const js = ts.transpileModule(fonte, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
    const m: any = { exports: {} };
    new Function('module', 'exports', js)(m, m.exports);
    return m.exports as Record<'pedidoSemCusto' | 'nadaAReceberNaPorta', (p: any) => boolean> & { centavosDeDesconto: (p: any) => number };
  })();

  it.each(CASOS_NA_PORTA.map((c) => [c.nome, c] as const))('%s', (_nome, c) => {
    for (const p of [c.pedido, comNomeDeColuna(c.pedido)]) {
      expect({ semCusto: pedidoSemCusto(p), nadaAReceber: nadaAReceberNaPorta(p), finalizaSozinho: pagoOuSemCusto(p) }).toEqual({
        semCusto: c.semCusto,
        nadaAReceber: c.nadaAReceber,
        finalizaSozinho: c.finalizaSozinho,
      });
      expect({ semCusto: tela.pedidoSemCusto(p), nadaAReceber: tela.nadaAReceberNaPorta(p) }).toEqual({ semCusto: c.semCusto, nadaAReceber: c.nadaAReceber });
      expect(tela.centavosDeDesconto(p)).toBe(centavosDeDesconto(p));
    }
  });

  // A coluna e o detalhe contam o MESMO desconto: somados, um cupom de R$ 10 num pedido de R$ 20 viraria R$ 20 de desconto.
  it('o desconto é o maior entre a coluna e o detalhe, nunca a soma', () => {
    const detalhe = [
      { origem: 'fidelidade', valor: 42.9 },
      { origem: 'cupom', valor: '5.10' },
    ];
    for (const conta of [centavosDeDesconto, tela.centavosDeDesconto]) {
      expect(conta({ desconto: '48.00', descontos: detalhe })).toBe(4800);
      expect(conta({ desconto: '0.00', descontos: detalhe })).toBe(4800);
      expect(conta({ desconto: '60', descontos: detalhe })).toBe(6000);
      expect(conta({ desconto: 12.5, descontos: null })).toBe(1250);
      expect(conta({})).toBe(0);
      expect(conta(null)).toBe(0);
    }
  });

  it('o apelido da tabela na consulta é só texto fixo do código: qualquer outra coisa é recusada', () => {
    for (const consulta of [sqlPedidoSemCusto, sqlPagoOuSemCusto]) {
      expect(() => consulta('p')).not.toThrow();
      expect(() => consulta('pedido_externo')).not.toThrow();
      for (const ruim of ['p; drop table x', 'p.total', '"p"', '', 'P']) expect(() => consulta(ruim)).toThrow('apelido de tabela inválido');
    }
  });
});
