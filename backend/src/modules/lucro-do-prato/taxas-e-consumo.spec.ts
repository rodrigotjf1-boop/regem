import { somarDias } from '../../common/data';
import {
  AGUA_DO_DESENHO, INTERNET_DO_DESENHO, LOTES_DO_DESENHO, LUZ_DO_DESENHO, MAQUININHA_DO_DESENHO, MES_DO_DESENHO, parte, REGRA_DO_DESENHO, RELOGIO_DO_DESENHO, VALES_DO_DESENHO,
} from './desenho-das-taxas.teste-spec';
import { HOJE_DO_DESENHO } from './desenho-do-lucro.teste-spec';
import { antecipacao, contraAMedia, descontoNoPix, desligaAte } from './maquininha-e-mercado';
import { contaParaComparar, mudancaPorDia, porQueMudou, tarifaBranca, type ContaDeConsumo, type PorQueMudou } from './partes-da-conta';
import { avisarDaFidelidade, conclusaoDaQueda, descontoDaInternet, fidelidadeAcabando, horasEscritas, minutosDasQuedas } from './quedas-da-internet';
import { aguaDaNoite, conferirALeitura, lerNumeroDoRelogio, numeroDoRelogio } from './relogio-da-agua';
import { mesJaCaiu, pedeAMensagem, responderAte, taxaAcimaDoLimite, valesDoMes, type LoteDoVale } from './vale-da-lei';

const somaDas = (p: PorQueMudou): number => p.partes.reduce((s, x) => s + x.centavos, 0);

describe('o vale contra o limite da norma', () => {
  const vales = (lotes: LoteDoVale[] = LOTES_DO_DESENHO, hoje = HOJE_DO_DESENHO) => valesDoMes(lotes, MES_DO_DESENHO, REGRA_DO_DESENHO, hoje);
  const sol = LOTES_DO_DESENHO[0];

  it('as três operadoras do desenho dão os números dele, na ordem dele', () => {
    expect(vales().map((v) => [v.operadora, v.vendas, v.taxaCentesimos, v.aMaisCentavos, v.demora?.dias, v.situacao])).toEqual(
      VALES_DO_DESENHO.map((v) => [v.nome, v.vendas, v.taxa, v.aMais, v.dias, v.situacao]),
    );
    const [v] = vales();
    expect([v.cobrouCentavos, v.podiaCentavos, v.naTaxaCentavos, v.outras]).toEqual([42_942, 30_312, 12_630, [{ rotulo: 'Anuidade', centavos: 2_990 }]]);
  });

  it('o arredondamento de cada venda não vira cobrança a mais; a taxa escrita no relatório é quem diz', () => {
    const x = { brutoCentavos: 100_000, vendas: 40 };
    expect(taxaAcimaDoLimite({ ...x, taxaCentavos: 3_640, taxaInformada: null }, 360)).toBe(0);
    expect(taxaAcimaDoLimite({ ...x, taxaCentavos: 3_641, taxaInformada: null }, 360)).toBe(41);
    expect(taxaAcimaDoLimite({ ...x, taxaCentavos: 3_641, taxaInformada: 360 }, 360)).toBe(0);
    expect(taxaAcimaDoLimite({ ...x, taxaCentavos: 3_610, taxaInformada: 361 }, 360)).toBe(10);
    expect(taxaAcimaDoLimite({ ...x, taxaCentavos: 3_000, taxaInformada: 510 }, 360)).toBe(0);
  });

  it('o prazo que acaba em dia sem banco vai até o seguinte, e a demora conta da venda mais antiga quando o relatório traz uma a uma', () => {
    // 15 dias depois de 18/12 é sábado, 02/01: a segunda, 04/01, ainda está no prazo.
    const com = (extra: Partial<LoteDoVale>) => vales([{ ...LOTES_DO_DESENHO[2], ate: '2026-12-18', ...extra }])[0];
    expect([com({ previsto: '2027-01-04' }).passouDoPrazo, com({ previsto: '2027-01-05' }).passouDoPrazo]).toEqual([false, true]);
    const uma = com({ previsto: '2027-01-04', vendaMaisAntiga: '2026-12-10' });
    expect([uma.passouDoPrazo, uma.demora]).toEqual([true, { dias: 25, vendaEm: '2026-12-10', pagoEm: '2027-01-04', marcado: false }]);
    // O dia do crédito ligado à mão vence o que a operadora marcou.
    expect(com({ previsto: '2027-01-02', caiu: '2027-01-06' }).demora?.dias).toBe(19);
    // Sem o dia, ninguém diz que atrasou.
    expect(com({ previsto: null })).toMatchObject({ demora: null, passouDoPrazo: false, situacao: 'certo', ultimoRepasse: null });
  });

  it('junta os lotes da mesma operadora na loja, sem misturar as lojas nem o mês seguinte', () => {
    const outro = { ...sol, id: 'lote-9', quemCobra: 'VALE  SOL', brutoCentavos: 100_000, taxaCentavos: 5_100, vendas: 10, outras: [{ rotulo: 'Anuidade', centavos: 10 }] };
    const lista = vales([sol, outro, { ...sol, id: 'lote-10', unidadeId: 'norte' }, { ...sol, id: 'lote-11', ate: '2027-01-03' }]);
    expect(lista.map((v) => [v.unidadeId, v.vendas, v.vendeuCentavos, v.aMaisCentavos, v.lotes.length])).toEqual([
      ['centro', 106, 942_000, 15_620 + 1_510, 2], ['norte', 96, 842_000, 15_620, 1],
    ]);
  });

  it('abaixo do valor escolhido, mostra e não pede; o atraso não tem valor', () => {
    const [caro, atrasado, certo] = vales();
    expect([pedeAMensagem(caro, 5_000), pedeAMensagem(caro, 15_621), pedeAMensagem({ ...caro, passouDoPrazo: true }, 15_621), pedeAMensagem(atrasado, 5_000), pedeAMensagem(certo, 0)]).toEqual([
      null, 'pouco', null, null, 'certo',
    ]);
  });

  it('o mês só está conferido depois que o último repasse caiu', () => {
    expect([mesJaCaiu(vales(), '2027-01-02'), mesJaCaiu(vales(), '2027-01-03'), mesJaCaiu([], '2027-01-03')]).toEqual([false, true, false]);
  });

  it('a resposta se espera por 5 dias úteis', () => expect(responderAte('2027-01-04')).toBe('2027-01-11'));
});

describe('a maquininha ao lado do mercado', () => {
  const m = MAQUININHA_DO_DESENHO;
  it('a antecipação, quando ela desliga e a diferença para a média são as do desenho', () => {
    expect(antecipacao('norte', m.antecipado, parte(m.antecipado, m.taxaDaAntecipacao))).toMatchObject({ custoCentavos: 39_144, taxaCentesimos: 210 });
    expect(desligaAte(HOJE_DO_DESENHO)).toBe('2027-01-11');
    expect(contraAMedia('credito', m.credito, m.taxaDoCredito)).toMatchObject({ mediaCentesimos: 192, diferencaCentavos: 40_474, situacao: 'acima' });
    expect(contraAMedia('debito', 1_000_000, m.taxaDoDebito)).toMatchObject({ situacao: 'na_media', diferencaCentavos: -300 });
    expect(contraAMedia('credito', 1_000_000, 150)).toMatchObject({ situacao: 'abaixo', diferencaCentavos: -4_200 });
  });

  it('o desconto no Pix pela taxa que ele economiza', () => {
    expect(descontoNoPix(290, 100, 500, 4_000)).toEqual({
      economizaCentesimos: 190, descontoCentesimos: 500, valorCentavos: 4_000, economizaCentavos: 76, daCentavos: 200, valeAPena: false, aindaSobraCentesimos: 150,
    });
    expect(descontoNoPix(290, 100, 150, 4_000).valeAPena).toBe(true);
    // O desconto igual à economia não deixa nada, e a loja que paga o mesmo nos dois não tem o que dar.
    expect([descontoNoPix(200, 100, 100, 4_000).valeAPena, descontoNoPix(200, 100, 100, 4_000).aindaSobraCentesimos, descontoNoPix(100, 100, 50, 4_000).aindaSobraCentesimos]).toEqual([false, 50, null]);
  });
});

describe('por que a conta mudou', () => {
  const { antes, agora } = LUZ_DO_DESENHO;

  it('a luz do desenho: as quatro partes, e o consumo por dia', () => {
    const p = porQueMudou('luz', antes, agora)!;
    expect(p).toMatchObject({ diferencaCentavos: 59_108, falta: [] });
    expect(p.partes).toEqual([
      { chave: 'reajuste', centavos: 26_510 }, { chave: 'consumo', centavos: 19_278 }, { chave: 'bandeira', centavos: 12_822 }, { chave: 'iluminacao', centavos: 498 },
    ]);
    expect(Math.round(mudancaPorDia(antes, agora)! * 100)).toBe(118);
  });

  it('sem a iluminação de uma das contas, o consumo e o reajuste não se separam, e a tela diz o que falta', () => {
    const p = porQueMudou('luz', { ...antes, iluminacaoCentavos: null }, agora)!;
    expect(p.partes).toEqual([{ chave: 'bandeira', centavos: 12_822 }, { chave: 'separar', centavos: 59_108 - 12_822 }]);
    expect(p.falta).toEqual(['iluminacao']);
    expect(porQueMudou('luz', antes, { ...agora, bandeiraCentavos: null, iluminacaoCentavos: null })).toMatchObject({ partes: [{ chave: 'separar', centavos: 59_108 }], falta: ['bandeira', 'iluminacao'] });
  });

  it('a água sai pelo preço médio de antes, e a faixa mais cara não se separa', () => {
    expect(porQueMudou('agua', AGUA_DO_DESENHO.antes, AGUA_DO_DESENHO.agora)).toMatchObject({
      diferencaCentavos: 51_830, partes: [{ chave: 'consumo', centavos: 42_010 }, { chave: 'separar', centavos: 9_820 }], falta: ['faixas'],
    });
  });

  it('conta sem valor não vale zero, e consumo zero antes não divide', () => {
    expect(porQueMudou('luz', { ...antes, centavos: null }, agora)).toBeNull();
    expect(porQueMudou('luz', antes, { ...agora, centavos: null })).toBeNull();
    const parada = { ...antes, consumo: 0 };
    expect(porQueMudou('luz', parada, agora)).toMatchObject({ falta: ['consumo'] });
    expect(mudancaPorDia(parada, agora)).toBeNull();
    expect(porQueMudou('luz', antes, { ...antes, mes: agora.mes })).toMatchObject({ diferencaCentavos: 0, partes: [], falta: [] });
  });

  it('em qualquer conta, as partes somam a diferença no centavo', () => {
    let s = 7;
    const n = (ate: number) => (s = (s * 48_271) % 2_147_483_647) % ate;
    const talvez = (v: number) => (n(5) === 0 ? null : v);
    const uma = (): ContaDeConsumo => {
      const [band, ilum] = [n(40_000), n(12_000)];
      return { mes: '2026-12-01', dias: 28 + n(6), consumo: n(9) === 0 ? 0 : n(900_000) / 100, centavos: band + ilum + n(900_000), bandeiraCentavos: talvez(band), bandeiraCor: null, iluminacaoCentavos: talvez(ilum) };
    };
    for (let i = 0; i < 3_000; i++) {
      const p = porQueMudou((['luz', 'agua', 'gas'] as const)[i % 3], uma(), uma())!;
      expect(somaDas(p)).toBe(p.diferencaCentavos);
      if (p.partes.some((x) => x.chave === 'separar')) expect(p.falta.length).toBeGreaterThan(0);
    }
  });

  it('compara com o mesmo mês do ano passado; sem ele, com a conta mais nova dos três meses de antes', () => {
    const c = (mes: string) => ({ ...antes, mes });
    const de = (meses: string[]) => contaParaComparar(meses.map(c), '2027-01-01')?.mes ?? null;
    expect([de(['2026-01-01', '2026-12-01']), de(['2026-10-01', '2026-11-01']), de(['2026-10-01']), de(['2026-09-01', '2027-01-01'])]).toEqual(['2026-01-01', '2026-11-01', '2026-10-01', null]);
  });

  it('a tarifa branca do desenho sai mais cara', () => {
    expect(tarifaBranca(468_986)).toEqual({ hojeCentavos: 468_986, brancaCentavos: 503_222, diferencaCentavos: 34_236 });
  });
});

describe('o relógio da água', () => {
  const { fechou, abriu } = RELOGIO_DO_DESENHO;
  it('as duas fotos do desenho dão 820 litros', () => {
    expect(aguaDaNoite(fechou.centesimos, abriu.centesimos)).toEqual({ litros: 820, oQue: 'correu' });
    expect([aguaDaNoite(10, 10).oQue, aguaDaNoite(10, 14).oQue, aguaDaNoite(10, 15).oQue]).toEqual(['parado', 'quase_nada', 'correu']);
    expect(conferirALeitura(fechou, abriu)).toBeNull();
  });

  it('o relógio não anda para trás, e as duas fotos são da mesma noite', () => {
    const em = (horas: number) => new Date(fechou.em.getTime() + horas * 3_600_000);
    expect(conferirALeitura(fechou, { ...abriu, centesimos: 128_459 })).toBe('para_tras');
    expect([1, 2, 20, 21].map((h) => conferirALeitura(fechou, { ...abriu, em: em(h) }))).toEqual(['cedo', null, null, 'tarde']);
  });

  it('lê o número como a pessoa escreve, e recusa o que não é número de relógio', () => {
    expect(['1284,60', '1.284,6', '1284', '0,05', '1284,605', '99999,99'].map(lerNumeroDoRelogio)).toEqual([128_460, 128_460, 128_400, 5, 128_460, 9_999_999]);
    expect(['', '-3', '12a', '1,2,3', '1.28,4', '123456', null, undefined].map(lerNumeroDoRelogio)).toEqual(Array(8).fill(null));
    expect(numeroDoRelogio(128_460)).toBe('1.284,60');
  });
});

describe('as quedas da internet', () => {
  const { quedas, mensalCentavos, fidelidadeAte } = INTERNET_DO_DESENHO;
  it('a soma, o desconto e o aviso da fidelidade são os do desenho', () => {
    const min = minutosDasQuedas(quedas);
    expect([min, horasEscritas(min), descontoDaInternet(mensalCentavos, min, MES_DO_DESENHO), avisarDaFidelidade(fidelidadeAte)]).toEqual([400, '6h40', 170, HOJE_DO_DESENHO]);
    expect([horasEscritas(45), horasEscritas(120), horasEscritas(65)]).toEqual(['45 min', '2h', '1h05']);
    expect([somarDias(HOJE_DO_DESENHO, -1), HOJE_DO_DESENHO, fidelidadeAte, somarDias(fidelidadeAte, 1)].map((d) => fidelidadeAcabando(fidelidadeAte, d))).toEqual([false, true, true, false]);
  });

  it('o computador que desligou não é queda da internet, e o que não dá para saber não vira nenhuma das duas', () => {
    const [ultimoSinal, voltouEm] = [new Date('2026-12-12T22:10:00Z'), new Date('2026-12-13T00:20:00Z')];
    const com = (ligadoHaS: number | null) => conclusaoDaQueda({ ultimoSinal, voltouEm, ligadoHaS });
    // 130 minutos fora: ligado há mais que isso, o computador nunca desligou.
    expect([com(8 * 3600), com(130 * 60), com(129 * 60), com(128 * 60), com(90), com(null), com(-1), com(Number.NaN)]).toEqual([
      'internet', 'internet', 'internet', 'computador', 'computador', 'sem_saber', 'sem_saber', 'sem_saber',
    ]);
  });
});
