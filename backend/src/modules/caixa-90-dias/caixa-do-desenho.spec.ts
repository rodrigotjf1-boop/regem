import { somarDias } from '../../common/data';
import { fimDoAperto, situacaoDoSaldo, type SaidaPrevista } from './caixa.regras';
import { deOndeVem, faixaDoCaixa, feriadoDaSemana, feriadoDoDia, motivoDoAperto, nomeDaSemana, porQueAcontece, textosDaOpcao, topoDaSemana } from './caixa.textos';
import { comparaveis, contaDaProposta, custoDoDinheiro, pronampe, propostasEmOrdem, type Proposta } from './credito';
import { BASE, compra, FIM, HOJE, lancada, LOJA, MINIMO, SAIDAS, SALDO_NO_FIM, SEMANAS, TAXAS } from './desenho.teste-spec';
import { oQueResolve, prever, type BaseDoCaixa, type ChaveDoEse, type OpcaoDoEse, type OQueResolve } from './e-se';
import { oQueEntra } from './entradas-do-caixa';
import { comMudancas } from './saidas-do-caixa';

// AS CONTAS DO DESENHO, no centavo: as 14 semanas, o dia mais baixo, a situação, cada saída e o que custa cada dinheiro.

const antes = prever(BASE);
const r = oQueResolve(BASE, antes, TAXAS)!;
const opcao = (chave: ChaveDoEse, de: OQueResolve = r): OpcaoDoEse => de.opcoes.find((o) => o.chave === chave)!;
const texto = (chave: ChaveDoEse, de: OQueResolve = r) => textosDaOpcao(opcao(chave, de), de);

describe('o caixa do desenho, semana a semana', () => {
  it('são 14 semanas, de hoje ao domingo e depois de segunda a domingo, com o menor saldo de cada uma no centavo', () => {
    expect(antes.semanas.map((s) => [s.id, s.menor.centavos, s.situacao])).toEqual(SEMANAS);
    expect(antes.semanas[0]).toMatchObject({ ate: '2027-01-31' });
    expect(antes.semanas[13]).toMatchObject({ ate: FIM });
    expect(antes.dias).toHaveLength(91);
    expect(antes.dias[90]).toMatchObject({ dia: FIM, saldoCentavos: SALDO_NO_FIM });
  });
  it('o dia mais baixo é a terça de Carnaval, e é o único no vermelho', () => {
    expect(antes.menor).toEqual({ dia: '2027-02-09', centavos: -518_100 });
    expect(antes.dias.filter((d) => d.saldoCentavos < 0).map((d) => d.dia)).toEqual(['2027-02-09']);
    expect(fimDoAperto(antes.semanas)).toBe('2027-02-14');
  });
  it('o que entra e o que sai de cada semana fecham com o saldo do fim dela', () => {
    let saldo = BASE.saldos[0].centavos;
    for (const s of antes.semanas) {
      saldo += s.entraCentavos - s.saiCentavos;
      expect(s.dias[s.dias.length - 1].saldoCentavos).toBe(saldo);
      expect(s.menor.centavos).toBe(Math.min(...s.dias.map((d) => d.saldoCentavos)));
    }
  });
  it('a situação é pelo mínimo que o dono escolheu: no mínimo certo, já é folga', () => {
    expect([-1, 0, MINIMO - 1, MINIMO].map((c) => situacaoDoSaldo(c, MINIMO))).toEqual(['falta', 'aperta', 'aperta', 'folga']);
    expect(prever({ ...BASE, minimoCentavos: 100_000 }).semanas.map((s) => s.situacao).filter((x) => x !== 'folga')).toEqual(['falta']);
  });
});

describe('o feriado e o fim de semana empurram a entrada', () => {
  it('o cartão de sexta a terça cai de uma vez na Quarta de Cinzas; o da Páscoa e o de Tiradentes, no dia de banco seguinte', () => {
    const cai = (dia: string): string[] => (BASE.entra.get(dia) ?? []).filter((p) => p.cartao).map((p) => p.venda);
    expect(['2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09'].flatMap(cai)).toEqual([]);
    expect(cai('2027-02-10')).toEqual(['2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09']);
    expect(cai('2027-03-29')).toEqual(['2027-03-25', '2027-03-26', '2027-03-27', '2027-03-28']);
    expect(cai('2027-04-22')).toEqual(['2027-04-20', '2027-04-21']);
  });
  it('o dinheiro e o Pix entram no próprio dia, também no feriado, com o peso do dia fraco', () => {
    expect(BASE.entra.get('2027-02-09')).toEqual([{ lojaId: LOJA, nome: 'Dinheiro e Pix', cartao: false, naHora: true, venda: '2027-02-09', centavos: 66_500 }]);
  });
});

describe('o que resolve, do mais barato ao mais caro', () => {
  it('cada saída com o pior dia, o custo e se resolve', () => {
    expect(r.fim).toBe('2027-02-14');
    expect(r.opcoes.map((o) => [o.chave, o.pior.dia, o.pior.centavos, o.custoCentavos, o.resolve])).toEqual([
      ['compra-1', '2027-02-05', 221_400, 0, true],
      ['retirada', '2027-02-09', -118_100, 0, false],
      ['juntas', '2027-02-05', 621_400, 0, true],
      ['cartao', '2027-02-09', 80_608, 1292, true],
      ['limite', '2027-02-09', -518_100, 1640, false],
    ]);
  });
  it('a carne vai para a quinta, e não para a quarta em que o banco só abre ao meio-dia; a retirada vai pela metade, duas semanas depois', () => {
    expect(opcao('compra-1').mudancas).toMatchObject([{ para: '2027-02-11', centavos: 820_000, alvo: { nome: 'Carne', dia: '2027-02-09' } }]);
    expect(opcao('retirada').mudancas).toMatchObject([{ para: '2027-02-19', centavos: 400_000, alvo: { nome: 'Retirada dos sócios', dia: '2027-02-05' } }]);
    expect(opcao('juntas').mudancas.map((m) => m.para)).toEqual(['2027-02-11', '2027-02-19']);
  });
  it('do cartão sai só o que cobre a falta, na sexta, e a quarta recebe a menos o que veio antes', () => {
    expect(opcao('cartao').antecipa).toEqual({ dia: '2027-02-05', centavos: 600_000, custoCentavos: 1292, volta: new Map([['2027-02-10', 600_000]]) });
  });
  it('com as duas mudanças, o fim da conta é o mesmo: só o dia mudou', () => {
    const p = prever(BASE, { mudancas: opcao('juntas').mudancas });
    expect(p.dias[90].saldoCentavos).toBe(SALDO_NO_FIM);
    expect(p.dias.find((d) => d.dia === '2027-02-19')!.saem.map((s) => [s.nome, s.centavos, s.mudouDe])).toContainEqual(['Retirada dos sócios, a outra metade', 400_000, '2027-02-05']);
    expect(p.dias.find((d) => d.dia === '2027-02-05')!.saem.map((s) => [s.nome, s.centavos])).toContainEqual(['Retirada dos sócios', 400_000]);
    expect(SAIDAS.every((s) => s.mudouDe === null)).toBe(true);
  });
  it('sem falta não há o que resolver; sem a taxa da semana, o cartão e o limite dizem que falta, e vão para o fim', () => {
    const folgada: BaseDoCaixa = { ...BASE, saldos: [{ ...BASE.saldos[0], centavos: 9_000_000 }] };
    expect(oQueResolve(folgada, prever(folgada), TAXAS)).toBeNull();
    const semTaxa = oQueResolve(BASE, antes, {})!;
    expect(semTaxa.opcoes.map((o) => [o.chave, o.custoCentavos])).toEqual([['compra-1', 0], ['retirada', 0], ['juntas', 0], ['cartao', null], ['limite', null]]);
    expect(texto('cartao', semTaxa).oQueMuda[2]).toMatchObject({ valor: 'Falta a taxa da semana' });
  });
  it('o aperto vai até a última semana seguida em que falta: a compra de uma terça não resolve o que falta na outra', () => {
    const b: BaseDoCaixa = { ...BASE, saidas: [...SAIDAS, lancada('2027-02-15', 'Parcela da reforma', 1_800_000)] };
    const p = prever(b);
    expect(p.semanas.filter((s) => s.situacao === 'falta').map((s) => s.id).slice(0, 3)).toEqual(['2027-02-08', '2027-02-15', '2027-03-01']);
    const outra = oQueResolve(b, p, TAXAS)!;
    expect(outra.fim).toBe('2027-02-21');
    expect(outra.opcoes.filter((o) => o.custoCentavos === 0).some((o) => o.resolve)).toBe(false);
    expect(texto('retirada', outra).topo).toMatchObject({ tom: 'atencao', titulo: 'Sozinho não basta' });
  });
  it('a que passa o aperto e deixa outro dia no vermelho não resolve: o custo da antecipação também sai do saldo', () => {
    // A semana seguinte fica com R$ 5,00: os R$ 12,92 do cartão a levam ao vermelho.
    const b: BaseDoCaixa = { ...BASE, saidas: [...SAIDAS, lancada('2027-02-15', 'Parcela da reforma', 1_126_900)] };
    const outra = oQueResolve(b, prever(b), TAXAS)!;
    expect(outra.fim).toBe('2027-02-14');
    expect(opcao('cartao', outra)).toMatchObject({ resolve: false, pior: { centavos: 80_608 } });
    expect(texto('cartao', outra).topo).toEqual({ tom: 'atencao', titulo: 'Não basta', texto: 'Esse aperto passa, e abre outro mais adiante.' });
    const assim = faixaDoCaixa({ previsao: prever(b, { antecipa: opcao('cartao', outra).antecipa }), fim: outra.fim, simulando: true, minimoCentavos: MINIMO, entra: b.entra });
    expect(assim).toMatchObject({ tom: 'critico', titulo: 'Esse aperto passa, e falta dinheiro mais adiante' });
  });
  it('se a maior compra não basta, aparece também a segunda', () => {
    const b: BaseDoCaixa = { ...BASE, saldos: [{ ...BASE.saldos[0], centavos: BASE.saldos[0].centavos - 700_000 }], saidas: [...SAIDAS, compra('2027-02-09', 'Pão', 300_000)] };
    const duas = oQueResolve(b, prever(b), TAXAS)!;
    expect(opcao('compra-1', duas)).toMatchObject({ resolve: false });
    expect(opcao('compra-2', duas).mudancas[0].alvo.nome).not.toBe('Carne');
  });
  it('a compra que a pessoa já mudou não se oferece de novo, e sem venda no cartão não há o que antecipar', () => {
    const mudada = SAIDAS.map((s): SaidaPrevista => (s.nome === 'Carne' && s.dia === '2027-02-09' ? { ...s, mudouDe: '2027-02-02' } : s));
    const b: BaseDoCaixa = { ...BASE, saidas: mudada, entra: oQueEntra({ hoje: HOJE, ate: FIM, formas: [] }) };
    const o = oQueResolve(b, prever(b), TAXAS)!;
    expect(o.opcoes.some((x) => x.chave === 'cartao' || x.mudancas.some((m) => m.alvo.mudouDe))).toBe(false);
  });
  it('a retirada que já foi pela metade não se oferece de novo: a metade que ficou também já mudou', () => {
    const b: BaseDoCaixa = { ...BASE, saidas: comMudancas(SAIDAS, opcao('retirada').mudancas) };
    expect(b.saidas.filter((s) => s.nome.startsWith('Retirada') && s.mudouDe === '2027-02-05').map((s) => [s.dia, s.centavos])).toEqual([['2027-02-05', 400_000], ['2027-02-19', 400_000]]);
    const o = oQueResolve(b, prever(b), TAXAS)!;
    expect(o.opcoes.map((x) => x.chave)).not.toContain('retirada');
    expect(opcao('compra-1', o).resolve).toBe(true);
  });
});

describe('quanto custa o dinheiro', () => {
  it('R$ 10 mil por 30 dias, em cada tipo', () => {
    expect(Object.values(TAXAS).map((t) => custoDoDinheiro(1_000_000, 30, t))).toEqual([12_988, 24_347, 37_226, 99_469]);
  });
  const banco: Proposta = { valorCentavos: 3_000_000, vezes: 12, juroMesMilesimos: 2300, seguroCentavos: 0, tarifaCentavos: 0, impostoCentavos: 0 };
  const cooperativa: Proposta = { ...banco, juroMesMilesimos: 1850, seguroCentavos: 78_000, tarifaCentavos: 45_000 };
  it('as propostas pelo total: a de juro menor sai mais cara, com o seguro e a tarifa', () => {
    const L = propostasEmOrdem([{ ...cooperativa, nome: 'C' }, { ...banco, nome: 'B' }]);
    expect(L.map((p) => [p.nome, p.conta.parcelaCentavos, p.conta.alemDoJuroCentavos, p.conta.totalCentavos, Math.round(p.conta.porAno! * 10) / 10])).toEqual([
      ['B', 288_931, 0, 3_467_172, 31.4], ['C', 281_072, 123_000, 3_495_864, 35],
    ]);
  });
  it('o que a proposta não disse aparece como falta, e o que ela disse que é zero, não', () => {
    expect(contaDaProposta({ ...banco, seguroCentavos: null, impostoCentavos: null }).falta).toEqual(['seguro', 'imposto']);
    expect(contaDaProposta(banco).falta).toEqual([]);
  });
  it('empréstimos de valor ou prazo diferente se comparam pelo que saem por ano, e não pelo total', () => {
    const maior = { ...banco, valorCentavos: 6_000_000, juroMesMilesimos: 1500 };
    expect(comparaveis([banco, maior])).toBe(false);
    expect(propostasEmOrdem([banco, maior]).map((p) => p.valorCentavos)).toEqual([6_000_000, 3_000_000]);
  });
  it('sem juro, a parcela é o valor dividido; com o empréstimo comido pelas tarifas, não há conta por ano', () => {
    expect(contaDaProposta({ ...banco, juroMesMilesimos: 0 })).toMatchObject({ parcelaCentavos: 250_000, totalCentavos: 3_000_000 });
    expect(Math.round(contaDaProposta({ ...banco, juroMesMilesimos: 0 }).porAno!)).toBe(0);
    expect(contaDaProposta({ ...banco, tarifaCentavos: 3_000_000 }).porAno).toBeNull();
  });
  it('o Pronampe vai até 30% do faturamento, e nunca além do teto', () => {
    expect(pronampe(218_000_000)).toEqual({ faturamentoCentavos: 218_000_000, parteCentavos: 65_400_000, tetoCentavos: 25_000_000, ateCentavos: 25_000_000 });
    expect(pronampe(50_000_000).ateCentavos).toBe(15_000_000);
  });
});

describe('as frases do desenho', () => {
  const faixa = (chave?: ChaveDoEse) => {
    const o = chave ? opcao(chave) : null;
    return faixaDoCaixa({ previsao: prever(BASE, { mudancas: o?.mudancas, antecipa: o?.antecipa }), fim: r.fim, simulando: !!o, minimoCentavos: MINIMO, entra: BASE.entra });
  };
  it('a faixa diz o dia, quanto falta e por quê', () => {
    expect(faixa()).toEqual({ tom: 'critico', titulo: 'Na terça, 09/02, vão faltar R$ 5.181,00', texto: 'É a terça de Carnaval. O banco não abre na segunda nem na terça, e o cartão só cai na quarta.' });
    expect(faixa('retirada')).toMatchObject({ tom: 'critico', titulo: 'Na terça, 09/02, vão faltar R$ 1.181,00' });
    expect(faixa('compra-1')).toEqual({ tom: 'ok', titulo: 'Assim, o caixa não fica negativo', texto: 'O dia mais apertado passa a ser sexta, 05/02, com R$ 2.214,00. Fica abaixo dos R$ 3.000,00 que você quer manter.' });
    expect(faixa('juntas')).toMatchObject({ texto: 'O dia mais apertado passa a ser sexta, 05/02, com R$ 6.214,00.' });
  });
  it('por que acontece: o cartão preso, o dia das contas grandes e a compra que não espera', () => {
    expect(porQueAcontece(antes.dias, r.baixo, BASE.entra)).toEqual([
      'O cartão de sexta, 05/02 até terça, 09/02 cai de uma vez na quarta: R$ 22.100,00.',
      'Na sexta, 05/02 saem Salários, Retirada dos sócios e Aluguel da Loja Norte: R$ 53.176,00.',
      'Na terça, Carne se paga na entrega, R$ 8.200,00, e não espera a quarta.',
    ]);
  });
  it('a semana: o nome, o feriado dela, o topo e de onde veio o que sai', () => {
    const [primeira, segunda, terceira] = antes.semanas;
    expect([primeira, segunda, terceira].map(nomeDaSemana)).toEqual(['De 29/01 a 31/01', 'De 01/02 a 07/02', 'De 08/02 a 14/02']);
    expect(antes.semanas.map((s) => feriadoDaSemana(s.dias))).toEqual([null, null, 'Carnaval', null, null, null, null, null, 'Sexta-feira da Paixão', null, null, null, 'Tiradentes', null]);
    expect([primeira, segunda, terceira].map((s) => topoDaSemana(s, antes.dias, MINIMO))).toEqual([
      { tom: 'ok', titulo: 'Com folga', texto: 'O dia mais baixo é sexta, 29/01, com R$ 29.440,00.' },
      { tom: 'atencao', titulo: 'Sobra pouco na sexta, 05/02', texto: 'R$ 2.214,00, abaixo dos R$ 3.000,00 que você quer manter.' },
      { tom: 'critico', titulo: 'Faltam R$ 5.181,00 na terça, 09/02', texto: 'O saldo volta a ficar positivo na quarta, 10/02.' },
    ]);
    expect(deOndeVem(segunda.dias.flatMap((d) => d.saem))).toEqual([{ titulo: 'Já em Contas a pagar', centavos: 5_437_600 }, { titulo: 'Compras pelo costume', centavos: 1_510_000 }]);
  });
  it('cada saída: o nome, o que muda, se basta e como se faz', () => {
    expect(['compra-1', 'retirada', 'juntas', 'cartao', 'limite'].map((c) => texto(c as ChaveDoEse)).map((t) => [t.nome, t.curto, t.topo.titulo])).toEqual([
      ['Pagar Carne na quinta', 'Peça a entrega para quinta, 11/02', 'Resolve'],
      ['Tirar metade da retirada depois', 'R$ 4.000,00 ficam para sexta, 19/02', 'Sozinho não basta'],
      ['As duas coisas', 'Carne na quinta, 11/02 e Retirada dos sócios na sexta, 19/02', 'Resolve'],
      ['Antecipar R$ 6.000,00 do cartão', 'Na sexta, 05/02, só para passar o Carnaval', 'Resolve'],
      ['Usar o cheque especial', 'O que falta sai do limite do banco', 'É a saída mais cara'],
    ]);
    expect(texto('retirada').topo.texto).toBe('Ainda faltam R$ 1.181,00 na terça, 09/02.');
    expect(texto('compra-1').oQueMuda.map((x) => x.valor)).toEqual(['Terça, 09/02, com -R$ 5.181,00', 'Sexta, 05/02, com R$ 2.214,00', 'Nada']);
    expect(texto('limite').oQueMuda.map((x) => x.valor)).toEqual(['Terça, 09/02, com -R$ 5.181,00', 'O mesmo, coberto pelo banco', 'R$ 16,40']);
    expect(texto('compra-1').comoFaz).toContain('Por que não na quarta: o banco só abre ao meio-dia, e o cartão pode cair à tarde.');
    expect(texto('compra-1').recado).toBe('Bom dia. Na semana do Carnaval, dá para entregar na quinta, 11/02, em vez da terça? O pedido é o mesmo, e o pagamento sai na entrega.');
    expect(texto('cartao').comoFaz[0]).toContain('que cairiam na quarta, 10/02. O Regem não antecipa nada.');
    expect(texto('cartao').passos.map((p) => p.texto)).toEqual(['Na sexta, 05/02, antes das 16:00', 'Ponha R$ 6.000,00, e não "tudo"', 'Pela média, seriam R$ 12,92', 'Ligado, ele antecipa todo dia, sem perguntar']);
  });
  it('o motivo nos outros casos: o dia das contas, o feriado comum e o fim de semana', () => {
    const vazio = new Map();
    const com = (dia: string, saem: SaidaPrevista[] = []) => motivoDoAperto([{ dia, entraCentavos: 0, saiCentavos: 0, saldoCentavos: -1, saem }], { dia, centavos: -1 }, vazio);
    expect(com('2027-02-05', [lancada('2027-02-05', 'Salários', 100), lancada('2027-02-05', 'Aluguel', 200)])).toBe('É o dia em que saem Aluguel e Salários: R$ 3,00.');
    expect(com('2027-04-21')).toBe('É feriado (Tiradentes). O banco não abre na quarta.');
    expect(com('2027-02-21')).toBe('É domingo. O banco não abre.');
    expect(feriadoDoDia('2027-01-01')).toBe('Ano-novo');
    expect([somarDias('2027-02-09', 1), '2027-02-13'].map(feriadoDoDia)).toEqual([null, null]);
  });
  it('sem falta: o caixa não fica negativo, e o dia mais apertado de todo o prazo', () => {
    const b: BaseDoCaixa = { ...BASE, saldos: [{ ...BASE.saldos[0], centavos: 9_000_000 }] };
    expect(faixaDoCaixa({ previsao: prever(b), fim: null, simulando: false, minimoCentavos: MINIMO, entra: b.entra })).toMatchObject({ tom: 'ok', titulo: 'O caixa não fica negativo' });
  });
});
