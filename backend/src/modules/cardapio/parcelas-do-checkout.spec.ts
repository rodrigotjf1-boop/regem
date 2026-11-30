import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';
import { centavosDevidosNaPorta, centavosPrePagos, parcelasReconciliadas } from '../delivery/valor-na-porta';
import { parcelasDoCheckout, sinalCobreOTotal, valorDoSinal } from './parcelas-do-checkout';

// FIN-R1-01 (auditoria do Financeiro, 28/11/2026): a encomenda de R$ 100 com 30% de sinal gravava R$ 100 como pré-pago — na entrega,
// a conta do recebimento ("total − pré-pago", a MESMA da tela) dava R$ 0 a receber e a gaveta recebia o total, sem a entrada online
// do sinal. As parcelas do checkout agora separam o sinal (pré-pago) do resto (na porta).
// FIN-R1-01, retestado na rodada 4: o pedido do checkout ANTIGO (uma parcela pré-paga do total inteiro) com R$ 30 de sinal pago
// mostrava R$ 0 na porta e fechava com R$ 100 online. A conta da porta — no servidor e na tela, a mesma tabela — reconcilia o
// formato antigo com o sinal gravado no próprio pedido.
describe('o formato antigo do checkout com sinal (FIN-R1-01, rodada 4)', () => {
  const legado = [{ rotulo: 'dinheiro', valor: 100, prepago: true, troco: 100 }];
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const CASOS: [string, any, number][] = [
    ['sinal de R$ 30 pago: R$ 70 na porta', { sinalValor: '30.00', sinalStatus: 'pago' }, 7000],
    ['sinal ainda não pago: o total na porta', { sinalValor: '30.00', sinalStatus: 'pendente' }, 10000],
    ['sinal de 100% pago: nada na porta', { sinalValor: '100.00', sinalStatus: 'pago' }, 0],
    ['nome de coluna do banco (snake): igual', { sinal_valor: '30', sinal_status: 'pago' }, 7000],
    ['sem sinal no pedido: as parcelas valem como estão', { sinalValor: null, sinalStatus: null }, 0],
  ];
  // A cópia da tela (`frontend/src/lib/valor-na-porta.ts`) é carregada como texto e avaliada aqui — a MESMA tabela (V74).
  const tela = (() => {
    const fonte = readFileSync(join(__dirname, '..', '..', '..', '..', 'frontend', 'src', 'lib', 'valor-na-porta.ts'), 'utf8');
    const js = ts.transpileModule(fonte, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
    const m: any = { exports: {} };
    new Function('module', 'exports', js)(m, m.exports);
    return m.exports as { centavosAReceber: (p: any) => number };
  })();

  it.each(CASOS)('%s (servidor e tela)', (_n, sinal, esperado) => {
    expect(centavosDevidosNaPorta(100, legado, sinal)).toBe(esperado);
    expect(tela.centavosAReceber({ total: 100, pagamentos: legado, ...sinal })).toBe(esperado);
  });

  it('as parcelas reconciliadas são as do formato novo (o sinal pago + o resto na porta), para gravar na transação do recebimento', () => {
    expect(parcelasReconciliadas(100, legado, { sinalValor: '30', sinalStatus: 'pago' })).toEqual([
      { rotulo: 'pix', valor: 30, prepago: true, troco: null, sinal: true },
      { rotulo: 'dinheiro', valor: 70, prepago: false, troco: null },
    ]);
    // O formato novo (com a parcela do sinal marcada) não muda.
    const novo = parcelasDoCheckout({ forma: 'dinheiro', total: 100, online: true, sinal: 30 });
    expect(parcelasReconciliadas(100, novo, { sinalValor: '30', sinalStatus: 'pago' })).toBeNull();
    expect(centavosDevidosNaPorta(100, novo, { sinalValor: '30', sinalStatus: 'pago' })).toBe(7000);
  });
});

describe('as parcelas do pedido do cardápio (FIN-R1-01)', () => {
  it('encomenda de R$ 100 com 30% de sinal: R$ 30 pré-pagos (o Pix do sinal) e R$ 70 a receber na porta', () => {
    const sinal = valorDoSinal(100, 30);
    const p = parcelasDoCheckout({ forma: 'dinheiro', total: 100, online: true, troco: 100, sinal });
    expect(p).toEqual([
      { rotulo: 'pix', valor: 30, prepago: true, troco: null, sinal: true },
      { rotulo: 'dinheiro', valor: 70, prepago: false, troco: 100 },
    ]);
    expect(centavosPrePagos(p)).toBe(3000);
    expect(centavosDevidosNaPorta(100, p)).toBe(7000);
    // O que se gravava antes: o total inteiro como pré-pago — nada a receber na porta.
    expect(centavosDevidosNaPorta(100, [{ rotulo: 'dinheiro', valor: 100, prepago: true }])).toBe(0);
  });

  it('centavos: o sinal e o resto somam o total, sem sobra de ponto flutuante', () => {
    const total = 87.35;
    const sinal = valorDoSinal(total, 33);
    const p = parcelasDoCheckout({ forma: 'pix', total, online: true, sinal });
    expect(Math.round(p[0].valor * 100) + Math.round(p[1].valor * 100)).toBe(8735);
    expect(centavosDevidosNaPorta(total, p)).toBe(8735 - Math.round(sinal * 100));
  });

  it('sem sinal: o Pix do pedido inteiro é pré-pago; o "na entrega" é todo da porta', () => {
    expect(centavosDevidosNaPorta(50, parcelasDoCheckout({ forma: 'pix', total: 50, online: true }))).toBe(0);
    expect(centavosDevidosNaPorta(50, parcelasDoCheckout({ forma: 'dinheiro', total: 50, online: false }))).toBe(5000);
  });

  // FIN-R2-03 (auditoria do Financeiro, 29/11/2026): o sinal de 100% ia como UMA parcela na forma escolhida para o "resto"
  // (dinheiro), e a entrega punha o total na gaveta como dinheiro. O sinal de 100% é o Pix do sinal, pré-pago.
  it('sinal de 100%: uma parcela só — o Pix do sinal, pré-pago; nada na porta', () => {
    const sinal = valorDoSinal(50, 100);
    expect(sinal).toBe(50);
    expect(sinalCobreOTotal(50, sinal)).toBe(true);
    const p = parcelasDoCheckout({ forma: 'dinheiro', total: 50, online: true, troco: 100, sinal });
    expect(p).toEqual([{ rotulo: 'pix', valor: 50, prepago: true, troco: null, sinal: true }]);
    expect(centavosDevidosNaPorta(50, p)).toBe(0);
    expect(sinalCobreOTotal(50, valorDoSinal(50, 30))).toBe(false);
    expect(sinalCobreOTotal(50, null)).toBe(false);
  });

  // FIN-R2-33: em ponto flutuante, o meio centavo caía para baixo — 30% de R$ 40,05 (R$ 12,015) dava R$ 12,01 e 50% de
  // R$ 16,15 (R$ 8,075) dava R$ 8,07. A conta decimal (a do banco) arredonda o meio centavo para cima.
  it('o sinal em centavos, com o meio centavo para cima', () => {
    expect(valorDoSinal(40.05, 30)).toBe(12.02);
    expect(valorDoSinal(16.15, 50)).toBe(8.08);
    expect(valorDoSinal(100, 30)).toBe(30);
    expect(valorDoSinal(87.35, 33)).toBe(28.83); // 28,8255
    expect(valorDoSinal(99.99, 33.33)).toBe(33.33); // 33,326667
    expect(valorDoSinal(10, 0)).toBe(0);
    // e o resto fecha o total, sem sobra
    const p = parcelasDoCheckout({ forma: 'dinheiro', total: 40.05, online: true, sinal: valorDoSinal(40.05, 30) });
    expect(p.map((x) => x.valor)).toEqual([12.02, 28.03]);
  });
});
