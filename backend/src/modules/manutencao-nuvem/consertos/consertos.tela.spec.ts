import { relogioDaLoja } from '../../cozinha/cozinha-contas';
import type { LojaNaNuvem } from '../manutencao-nuvem.comum';
import { doPrototipo, HOJE_DO_DESENHO as HOJE } from '../prototipo.teste-spec';
import { type AparelhoNaConta, decisaoResponde } from './aparelhos-na-conta';
import type { ConsertoNaHistoria, HistoriaDoAparelho } from './consertos.leitura';
import { contaPassou, gastoNaLista, linhasDaConta, SEM_VALORES, telaDosConsertos, topoDoRepete, valorDito } from './consertos.tela';
import { contaDaTroca } from './conta-da-troca';

/* eslint-disable @typescript-eslint/no-explicit-any */

const loja = { id: 'loja', nome: 'Loja Centro', fuso: 'America/Sao_Paulo', hoje: HOJE, relogio: relogioDaLoja('America/Sao_Paulo') } as unknown as LojaNaNuvem;
const lido = (v: string | null | undefined) => v?.replace(/\u00a0/g, ' ');
const conserto = (dia: string, valorCentavos: number | null, peca: string, em = 0): ConsertoNaHistoria =>
  ({ anotacaoId: `${dia}-${peca}`, pedidoId: null, dia, em, peca, valorCentavos, por: 'marina', porNome: 'Marina Lopes', pedido: null }) as unknown as ConsertoNaHistoria;

/** A geladeira dos molhos do desenho, com a conta feita. */
function molhos(p: { novo?: number | null; agora?: number | null; decisao?: any; consertos?: ConsertoNaHistoria[]; fora?: number } = {}): AparelhoNaConta {
  const doDesenho = doPrototipo().AP.find((a: any) => a.id === 'molhos');
  const consertos = p.consertos ?? doDesenho.cons.map(([dia, valor, peca]: [string, number, string]) => conserto(dia, valor, peca));
  const novo = p.novo === null ? null : { valorCentavos: p.novo ?? 520_000, dia: '2027-01-20', porNome: 'Ana Prado' };
  const agora = p.agora === null ? null : { empresaId: 'e', nome: 'Frio Total', valorCentavos: p.agora ?? 148_000, dia: '2027-01-27', escolhida: false };
  const conta = contaDaTroca(consertos, agora, novo, 50, HOJE);
  return {
    aparelho: { id: 'molhos', nome: 'Geladeira dos molhos', emUso: true },
    loja,
    dito: { situacao: 'bom' },
    historia: { consertos, novo, decisao: p.decisao ?? null, semAnotar: [], versao: '0-0' },
    orcamento: { empresas: [{ precoCentavos: 148_000 }, { precoCentavos: 160_000 }] },
    agora,
    conta,
    fora: p.fora ?? 3,
    repete: conta.quantos >= 3 ? 'faixa' : null,
    situacao: 'defeito',
    pergunta: conta.chegou,
    casoId: null,
  } as unknown as AparelhoNaConta;
}

describe('a conta, em palavras', () => {
  it('é a do protótipo, linha por linha', () => {
    const linhas = linhasDaConta(molhos()).map((l) => [l.rotulo, lido(l.valor), l.nota]);
    expect(linhas).toEqual([
      ['Consertos em 2 anos', '3 consertos, R$ 1.290,00', null],
      ['O de agora', 'R$ 1.480,00', 'Frio Total, orçamento de quarta, 27/01, o menor de 2'],
      ['Somando', 'R$ 2.770,00', null],
      ['Um novo igual', 'R$ 5.200,00', 'Ana P. informou em quarta, 20/01'],
      ['É do preço de um novo', '53%', null],
    ]);
    expect(contaPassou(molhos())).toBe('Com o conserto de agora, chega a 53% do preço de um novo');
    expect(contaPassou(molhos({ agora: null, novo: 200_000 }))).toBe('Com os consertos de 2 anos, chega a 64% do preço de um novo');
    expect(topoDoRepete(molhos())).toMatchObject({ titulo: 'Repete defeito', texto: 'Fora da faixa 3 vezes em janeiro. 3 consertos em 2 anos.' });
  });
  it('o que ninguém disse aparece como falta, e nunca como zero', () => {
    const semPreco = linhasDaConta(molhos({ novo: null, agora: null }));
    expect(semPreco.map((l) => [l.rotulo, lido(l.valor), l.falta])).toEqual([
      ['Consertos em 2 anos', '3 consertos, R$ 1.290,00', false],
      ['O de agora', 'Sem orçamento', false],
      ['Somando', 'R$ 1.290,00', false],
      ['Um novo igual', 'Falta', true],
    ]);
    const um = molhos({ consertos: [conserto('2026-10-14', null, 'Borracha'), conserto('2026-03-09', 62_000, 'Ventilador')] });
    expect(linhasDaConta(um)[0]).toMatchObject({ nota: 'De um, ninguém disse o preço: a soma é de pelo menos isso' });
    expect([valorDito(null), valorDito(0), lido(valorDito(100))]).toEqual([null, 'Não cobraram', 'R$ 1,00']);
  });
  it('a coluna da lista: o valor para quem vê, e só quantos para quem não vê', () => {
    const casos: [ConsertoNaHistoria[], string, string][] = [
      [[], 'Nenhum', 'Nenhum'],
      [[conserto('2026-10-14', 29_000, 'a')], 'R$ 290,00', '1 conserto'],
      [[conserto('2026-10-14', 29_000, 'a'), conserto('2026-10-15', null, 'b')], 'R$ 290,00 ou mais', '2 consertos'],
      [[conserto('2026-10-14', null, 'a')], '1 conserto, sem o preço', '1 conserto'],
      [[conserto('2026-10-14', 0, 'a')], '1 conserto, sem custo', '1 conserto'],
    ];
    for (const [consertos, ve, naoVe] of casos) {
      const a = molhos({ consertos });
      expect([lido(gastoNaLista(a, true)), gastoNaLista(a, false)]).toEqual([ve, naoVe]);
    }
  });
});

describe('a lista e a pergunta', () => {
  it('a conta aparece ao lado para quem vê; quem não vê lê o porquê, sem número nenhum', () => {
    const lista = [molhos(), { ...molhos(), aparelho: { id: 'forno', nome: 'Forno', emUso: true } } as unknown as AparelhoNaConta];
    expect(telaDosConsertos([loja], lista, () => true)).toMatchObject({ conta: { aparelhoId: 'molhos', nome: 'Geladeira dos molhos' }, outros: 1, semValores: null });
    const naoVe = telaDosConsertos([loja], lista, () => false);
    expect(naoVe).toMatchObject({ conta: null, outros: 0, semValores: SEM_VALORES });
    expect(JSON.stringify(naoVe)).not.toMatch(/R\$|%/);
  });

  it('"Vou consertar" vale até a conta passar do que era; "Vou trocar", até alguém anotar outro conserto', () => {
    const h = (decisao: string, pct: number, consertos: ConsertoNaHistoria[] = []): HistoriaDoAparelho => ({ decisao: { decisao, pct, em: 100 }, consertos }) as unknown as HistoriaDoAparelho;
    expect(decisaoResponde({ decisao: null, consertos: [] } as any, { pct: 53 })).toBe(false);
    expect(decisaoResponde(h('consertar', 53), { pct: 53 })).toBe(true);
    expect(decisaoResponde(h('consertar', 53), { pct: 54 })).toBe(false);
    expect(decisaoResponde(h('trocar', 53), { pct: 80 })).toBe(true);
    expect(decisaoResponde(h('trocar', 53, [conserto('2027-02-01', 1, 'x', 200)]), { pct: 80 })).toBe(false);
    expect(decisaoResponde(h('trocar', 53, [conserto('2026-02-01', 1, 'x', 50)]), { pct: 80 })).toBe(true);
    // Sem o preço de um novo não há porcentagem: a decisão de antes continua respondendo.
    expect(decisaoResponde(h('consertar', 53), { pct: null })).toBe(true);
  });
});
