import { contaDoCustoRefeito, passoDoCusto, voltaDoCusto, type LinhaDoCusto } from './custo-refeito';
import { ERROS_ATE_TRAVAR, tentativasQueRestam, travadoAte } from './senha-com-tentativas';
import { especieDaRaiz, estadoDaCadeia, comSinal } from '../modules/estoque/movimentacoes.service';

// A CONTA DO CUSTO REFEITO, A TRAVA DA SENHA E A CADEIA DA CORREÇÃO (frente "Movimentações do estoque", M1; MV-2, MV-4, MV-5, MV-7),
// sem banco. A prova da MV-7: refazer sem correção nenhuma dá EXATAMENTE o custo de hoje.

const linha = (o: Partial<LinhaDoCusto> & { q: number; custo: number | null; sAntes: number }): LinhaDoCusto => ({
  id: Math.random().toString(36).slice(2),
  nova: false,
  sAntesSemNovas: o.sAntes,
  ...o,
});

describe('custo refeito (MV-7)', () => {
  it('a volta desfaz o passo: ponderar e voltar dá o custo de antes', () => {
    const depois = passoDoCusto(10, 12, 24, 2);
    expect(depois).toBeCloseTo((10 * 12 + 24 * 2) / 34, 9);
    expect(voltaDoCusto(10, depois, 24, 2)).toBeCloseTo(12, 9);
  });

  it('sem correção nenhuma, a conta devolve o custo de hoje (inclusive o que veio do cadastro)', () => {
    const hoje = 6.3;
    const linhas = [linha({ q: 10, custo: 7, sAntes: 10 }), linha({ q: 5, custo: 9, sAntes: 18 })];
    expect(contaDoCustoRefeito(hoje, linhas).custo).toBeCloseTo(hoje, 9);
  });

  it('o caso do dono: 10 a R$ 12, 24 a R$ 2 errado → estorno e 4 a R$ 12 dão 12', () => {
    const hoje = (10 * 12 + 24 * 2) / 34;
    const r = contaDoCustoRefeito(hoje, [
      linha({ q: 24, custo: 2, sAntes: 10 }),
      { id: 'e', q: -24, custo: 2, nova: true, sAntes: 34, sAntesSemNovas: 34 },
      { id: 'n', q: 4, custo: 12, nova: true, sAntes: 10, sAntesSemNovas: 34 },
    ]);
    expect(r.voltaCompleta).toBe(true);
    expect(r.custo).toBeCloseTo(12, 9);
  });

  it('o custo desconhecido (zero) segue desconhecido; a volta que não chega (estoque zerado) não inventa', () => {
    expect(contaDoCustoRefeito(0, [linha({ q: 5, custo: 3, sAntes: 0 })]).custo).toBe(0);
    expect(voltaDoCusto(0, 3, 5, 3)).toBeNull();
    // A entrada que recomeçou o custo e a correção que não mexe no saldo dela: diferença zero, o custo fica o de hoje.
    const r = contaDoCustoRefeito(3, [linha({ q: 5, custo: 3, sAntes: 0 })]);
    expect(r).toEqual({ custo: 3, voltaCompleta: false });
  });
});

describe('senha com teto de tentativas (MV-4)', () => {
  const min = 60_000;
  it('5 erros em 10 minutos travam por 10 minutos desde o 5º', () => {
    const erros = [0, 1, 2, 3, 9].map((m) => m * min);
    expect(travadoAte(erros, 9 * min)).toBe(19 * min);
    expect(travadoAte(erros, 19 * min)).toBeNull();
    expect(ERROS_ATE_TRAVAR).toBe(5);
  });
  it('erros espalhados por mais de 10 minutos não travam; as tentativas que restam contam só os recentes', () => {
    const erros = [0, 3, 6, 9, 12].map((m) => m * min);
    expect(travadoAte(erros, 12 * min)).toBeNull();
    expect(tentativasQueRestam(erros, 12 * min)).toBe(1); // os de 3, 6, 9 e 12 contam (o de 0 saiu da janela)
  });
});

describe('a cadeia da correção (MV-2) e o que se corrige (MV-5)', () => {
  const l = (id: string, o: any = {}) => ({
    id,
    tipo: 'entrada' as const,
    quantidade: 1,
    custo: null,
    ref_tipo: null,
    ref_id: null,
    corrige_id: null,
    unidade_id: null,
    item_id: 'i',
    data: '2026-12-04',
    criado: '',
    motivo: null,
    autorizado_por: null,
    ...o,
  });
  it('a viva é a raiz, depois o último novo sem estorno; só o estorno = desfeita', () => {
    const r = l('r', { ref_tipo: 'compra_item', ref_id: 'x' });
    expect(estadoDaCadeia('r', [r]).viva?.id).toBe('r');
    const e1 = l('e1', { ref_tipo: 'correcao_estorno', ref_id: 'r', corrige_id: 'r' });
    const n1 = l('n1', { ref_tipo: 'correcao', ref_id: 'r', corrige_id: 'r' });
    expect(estadoDaCadeia('r', [r, e1, n1])).toMatchObject({ vezes: 1, corrigida: true, viva: { id: 'n1' } });
    const e2 = l('e2', { ref_tipo: 'correcao_estorno', ref_id: 'n1', corrige_id: 'r' });
    expect(estadoDaCadeia('r', [r, e1, n1, e2]).viva).toBeNull();
    expect(estadoDaCadeia('r', [r, e1]).viva).toBeNull();
  });
  it('venda, produção, desperdício e planilha não se corrigem; nota, à mão e contagem sim', () => {
    expect(especieDaRaiz({ tipo: 'entrada', ref_tipo: 'compra_item' })).toEqual({ especie: 'nota' });
    expect(especieDaRaiz({ tipo: 'entrada', ref_tipo: 'recebimento_item' })).toEqual({ especie: 'nota' });
    expect(especieDaRaiz({ tipo: 'saida', ref_tipo: null })).toEqual({ especie: 'manual' });
    expect(especieDaRaiz({ tipo: 'ajuste', ref_tipo: 'saldo_contado' })).toEqual({ especie: 'contado' });
    expect(especieDaRaiz({ tipo: 'ajuste', ref_tipo: 'contagem_item' })).toEqual({ especie: 'contagem' });
    for (const ref of ['venda', 'estorno', 'producao', 'desperdicio', 'ajuste', 'correcao_nota', 'outra'])
      expect(especieDaRaiz({ tipo: 'saida', ref_tipo: ref }).recusa).toBeTruthy();
    expect(comSinal('saida', 3)).toBe(-3);
    expect(comSinal('ajuste', -2)).toBe(-2);
  });
});
