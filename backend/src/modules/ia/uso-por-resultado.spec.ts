import { acharPalavras } from '../../common/dicionario-do-dono';
import { AGENTE_DO_RECURSO, RECURSOS_SEM_AGENTE } from '../agentes/agentes.regras';
import { enderecoDoDolar, lerDolarDaResposta, ultimaHoraDaCotacao } from './dolar-do-banco-central';
import { custoEstimadoUsd, PRECOS_POR_MILHAO, usoDaSoma } from './ia.regras';
import { emCentavos, type LinhaDoMedidor, mesAteHoje, moedaDoUso, porDia, porResultado, RESULTADOS, resultadoDoRecurso, SO_DA_DMS, total } from './uso-por-resultado';

// O USO DA IA POR RESULTADO (D-AG-79), sem banco: todo recurso do medidor tem um resultado (a varredura cobra o novo), a soma por resultado é a soma de
// antes, o que custou pouco nunca vira zero, o mês comparado com o mesmo período do passado, e a leitura do dólar do Banco Central.

const SEM_CONTAS = { perguntas: null, resumos: {} };
const linha = (recurso: string, modelo: string, origem: string, n: Record<string, unknown> = {}): LinhaDoMedidor => ({ recurso, modelo, origem, dia: '2027-01-10', chamadas: 1, falhas: 0, entrada: 0, cacheEscrita: 0, cacheLeitura: 0, saida: 0, ...n });

describe('de qual resultado é cada recurso da IA', () => {
  it('todo recurso que o código manda à IA está num resultado, ou é só da DMS; e nenhum está em dois', () => {
    // A lista dos recursos é a dos agentes, que a varredura do código confere (`agentes.spec.ts`): recurso novo entra lá, e daqui ele é cobrado.
    const doCodigo = [...Object.keys(AGENTE_DO_RECURSO), ...Object.keys(RECURSOS_SEM_AGENTE)].sort();
    const daqui = [...Object.values(RESULTADOS).flatMap((r) => r.recursos), ...SO_DA_DMS];
    expect([...new Set([...daqui, 'prova'])].sort()).toEqual([...new Set([...doCodigo, 'prova'])].sort());
    expect(daqui.length).toBe(new Set(daqui).size);
  });

  it('o que não está no mapa cai em "Outros usos do Mister"; nome herdado não vira resultado', () => {
    expect(['mister_perguntas', 'mister_escala', 'escala', 'recurso_de_amanha', 'constructor', ''].map(resultadoDoRecurso)).toEqual(['perguntas', 'escala', 'escala', 'outros', 'outros', 'outros']);
    expect(RESULTADOS.outros.nome).toBe('Outros usos do Mister');
  });

  it('nenhum nome nem explicação leva palavra da DMS', () => {
    const textos = Object.values(RESULTADOS).flatMap((r) => [r.nome, r.onde ?? '']);
    expect(textos.flatMap((t) => acharPalavras(t, {}))).toEqual([]);
  });
});

describe('a conta em reais', () => {
  it('os centavos somam o total certo, e a sobra vai para a maior fração', () => {
    expect(emCentavos([0.004, 0.004, 0.004], 1)).toEqual([1, 0, 0]);
    expect(emCentavos([1, 2, 3], 5.6768)).toEqual([568, 1135, 1703]);
    expect(emCentavos([], 5)).toEqual([]);
    expect(emCentavos([0, 0], 5)).toEqual([0, 0]);
  });

  it('a soma por resultado é a soma de antes, no mesmo período: por recurso e modelo, com todos os recursos, todos os modelos e as duas chaves', () => {
    const recursos = [...Object.keys(AGENTE_DO_RECURSO), ...Object.keys(RECURSOS_SEM_AGENTE), 'recurso_de_amanha'];
    const modelos = Object.keys(PRECOS_POR_MILHAO);
    let n = 7;
    const sorteio = () => (n = (n * 48_271) % 2_147_483_647) % 900_000;
    const medidor = recursos.flatMap((r) => modelos.flatMap((m) => ['lojista', 'distribuicao'].map((o) => linha(r, m, o, { entrada: sorteio(), cacheEscrita: sorteio(), cacheLeitura: sorteio(), saida: sorteio() }))));
    for (const porDolar of [1, 5.6768, 4.9999]) {
      const antes = (o: string) => medidor.filter((l) => l.origem === o).reduce((s, l) => s + custoEstimadoUsd(l.modelo, usoDaSoma(l))!, 0);
      const r = porResultado(medidor, porDolar, SEM_CONTAS);
      const centavos = (v: number) => Math.round(v * 100);
      const somaDos = (qual: 'valor' | 'porContaDaRegem') => r.itens.reduce((s, i) => s + centavos(i[qual]!.valor), 0);
      expect(somaDos('porContaDaRegem')).toBe(Math.round(antes('distribuicao') * porDolar * 100));
      expect(somaDos('valor')).toBe(Math.round(antes('lojista') * porDolar * 100) + Math.round(antes('distribuicao') * porDolar * 100));
      expect([centavos(r.total.valor.valor), centavos(r.total.porContaDaRegem!.valor)]).toEqual([somaDos('valor'), somaDos('porContaDaRegem')]);
      expect(porDia(medidor, '2027-01-09', '2027-01-11', porDolar).map((d) => centavos(d.valor))).toEqual([0, somaDos('valor'), 0]);
    }
  });

  it('quantas vezes: o que deu certo; a pergunta e o resumo pela lista deles; e sem número de verdade, sem número', () => {
    const r = porResultado(
      [
        linha('mister_foto', 'claude-sonnet-5-5', 'lojista', { chamadas: 12, falhas: 2, entrada: 1_000_000 }),
        linha('mister_perguntas', 'claude-sonnet-5-5', 'lojista', { chamadas: 90, entrada: 3_000_000 }),
        linha('mister_resumo_dia', 'claude-sonnet-5-5', 'lojista', { chamadas: 40, entrada: 2_000_000 }),
        linha('atendente', 'claude-sonnet-5-5', 'distribuicao', { chamadas: 70, entrada: 500_000 }),
      ],
      5,
      { perguntas: 21, resumos: { resumo_dia: 10 } },
    );
    // Do mais caro para o mais barato. US$ 2 o milhão de entrada, a R$ 5 o dólar.
    expect(r.itens.map((i) => [i.nome, i.quantas, i.valor!.valor, i.porContaDaRegem?.valor ?? null])).toEqual([
      ['Perguntas respondidas', 21, 30, null],
      ['Resumos do dia', 10, 20, null],
      ['Fotos lidas', 10, 10, null],
      ['Atendimento dos clientes', null, 5, 5],
    ]);
    expect(r.itens[3].detalhe).toBe('Quantas conversas foram está em Relatórios › Atendimento.');
    // Período mais velho que a lista das perguntas: sem número, e a tela diz por quê.
    const velho = porResultado([linha('mister_perguntas', 'claude-sonnet-5-5', 'lojista', { entrada: 1000 })], 5, SEM_CONTAS).itens[0];
    expect([velho.quantas, velho.detalhe]).toEqual([null, expect.stringContaining('por 90 dias')]);
  });

  it('o que custou menos de um centavo é dito assim; o que não tem preço fica sem valor, nunca zero', () => {
    const r = porResultado([linha('prova', 'claude-haiku-5-5', 'lojista', { entrada: 20 }), linha('mister_foto', 'modelo-novo', 'lojista', { entrada: 9_000_000 })], 5.6768, SEM_CONTAS);
    expect(r.itens.map((i) => [i.nome, i.valor, i.faltaPreco])).toEqual([
      ['Testes da chave', { valor: 0, menosDeUmCentavo: true }, false],
      ['Fotos lidas', null, true],
    ]);
    expect(r.total).toEqual({ valor: { valor: 0, menosDeUmCentavo: true }, porContaDaRegem: null, faltaPreco: true });
    expect(total([], 5)).toEqual({ valor: { valor: 0, menosDeUmCentavo: false }, porContaDaRegem: null, faltaPreco: false });
  });

  it('este mês até hoje, e o mesmo período do mês passado', () => {
    const passado = (hoje: string) => mesAteHoje(hoje).passado;
    expect(mesAteHoje('2027-01-14')).toEqual({ mes: { de: '2027-01-01', ate: '2027-01-14' }, passado: { de: '2026-12-01', ate: '2026-12-14' } });
    expect(passado('2027-03-31')).toEqual({ de: '2027-02-01', ate: '2027-02-28' });
    expect(passado('2028-03-30')).toEqual({ de: '2028-02-01', ate: '2028-02-29' });
    expect(passado('2027-05-31')).toEqual({ de: '2027-04-01', ate: '2027-04-30' });
    expect(passado('2027-05-01')).toEqual({ de: '2027-04-01', ate: '2027-04-01' });
  });

  it('com dólar, reais; sem nenhum dólar lido, o valor sai em dólar', () => {
    expect(moedaDoUso({ venda: 5.6768, dia: '2026-12-31' })).toEqual({ moeda: 'BRL', porDolar: 5.6768 });
    expect(moedaDoUso(null)).toEqual({ moeda: 'USD', porDolar: 1 });
  });
});

describe('o dólar do Banco Central', () => {
  const de = (...value: unknown[]) => ({ value });
  const cota = (venda: unknown, quando: unknown) => ({ cotacaoVenda: venda, dataHoraCotacao: quando });

  it('o endereço pede os últimos 15 dias até hoje, com o dia no formato do site', () => {
    const u = new URL(enderecoDoDolar('2027-01-04'));
    expect([u.hostname, u.searchParams.get('@dataInicial'), u.searchParams.get('@dataFinalCotacao'), u.searchParams.get('$orderby')]).toEqual(['olinda.bcb.gov.br', "'12-20-2026'", "'01-04-2027'", 'dataHoraCotacao desc']);
  });

  it('vale a cotação de venda mais nova, seja qual for a ordem', () => {
    const r = de(cota(5.6797, '2026-12-29 13:07:21.339198'), cota(5.6768, '2026-12-31 10:03:51.686719'), cota(5.6768, '2026-12-30 13:03:42.590059'));
    expect(lerDolarDaResposta(r, '2027-01-01')).toEqual({ venda: 5.6768, dia: '2026-12-31' });
  });

  it('o que não é a cotação esperada é recusado', () => {
    const recusa = (r: unknown) => {
      try {
        return lerDolarDaResposta(r, '2027-01-01');
      } catch (e) {
        return (e as Error).message;
      }
    };
    expect([null, {}, { value: 'x' }].map(recusa)).toEqual(Array(3).fill('a resposta não é a cotação do dólar'));
    expect([de(), de(cota('5,67', '2026-12-31 10:03:51')), de(cota(5.6, '31/12/2026')), de(cota(5.6, '2027-01-02 13:00:00'))].map(recusa)).toEqual(Array(4).fill('a resposta veio sem nenhuma cotação'));
    expect([0, -5.6, 567.68].map((v) => recusa(de(cota(v, '2026-12-31 10:03:51'))))).toEqual(Array(3).fill('o valor que veio não parece o do dólar'));
  });

  it('a hora da cotação: antes das 14h30 de Brasília, a da véspera', () => {
    expect(['2027-01-04T17:29:00Z', '2027-01-04T17:30:00Z', '2027-01-05T02:59:00Z', '2027-01-05T03:00:00Z'].map((t) => ultimaHoraDaCotacao(new Date(t)))).toEqual(['2027-01-03 14:30', '2027-01-04 14:30', '2027-01-04 14:30', '2027-01-04 14:30']);
  });
});
