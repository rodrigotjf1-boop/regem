import { contaNaTela, type ContaLida, type TelaDoConsumo } from './consumo/tela-do-consumo';
import type { TaxaDaForma, TaxasDoDesconto } from './desconto-no-pix.leitura';
import { consumoNaConversa, descontoNaConversa, lerPerguntaDoLucro, pratosNaConversa, SEM_CONCILIACAO, taxasNaConversa, VENDA_DE_EXEMPLO } from './lucro-na-conversa';
import { dequalPergunta, desfechoDaPergunta, escolherOVale, lerPerguntaDita, mensagemDaPergunta, resumoDaPergunta, type PerguntaPronta } from './taxas/pergunta-na-conversa';
import type { TelaDasTaxas, ValeNaTela } from './taxas/tela-das-taxas';
import type { PratoNaTela, TelaDoLucro } from './tela-do-lucro';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A CONVERSA COM O MISTER RECEBE (LP5), sem banco: o que a IA preencheu, a conta do desconto no Pix do desenho, e a pergunta à operadora. As
// respostas com os números da loja estão em `lucro-pelo-mister-pg.spec.ts`.

const semEspacoDuro = (v: unknown): string => JSON.stringify(v).replace(/\u00a0/g, ' ');

describe('o que se pergunta', () => {
  it.each([
    [{ assuntoDoLucro: 'pratos', prato: '  Executivo   de carne ' }, { assunto: 'pratos', prato: 'Executivo de carne' }],
    [{ assuntoDoLucro: 'pratos', prato: '' }, { assunto: 'pratos', prato: '' }],
    [{ assuntoDoLucro: 'taxas', mesDasTaxas: '2026-12' }, { assunto: 'taxas', mes: '2026-12' }],
    [{ assuntoDoLucro: 'taxas', mesDasTaxas: '' }, { assunto: 'taxas', mes: null }],
    [{ assuntoDoLucro: 'consumo', contaDeConsumo: 'luz' }, { assunto: 'consumo', conta: 'luz' }],
    [{ assuntoDoLucro: 'consumo', contaDeConsumo: '' }, { assunto: 'consumo', conta: null }],
    [{ assuntoDoLucro: 'desconto_no_pix', descontoEmPct: '5%', valorDaVenda: 'R$ 1.040,50' }, { assunto: 'desconto_no_pix', descontoCentesimos: 500, valorCentavos: 104_050 }],
    [{ assuntoDoLucro: 'desconto_no_pix', descontoEmPct: 1.5, valorDaVenda: '' }, { assunto: 'desconto_no_pix', descontoCentesimos: 150, valorCentavos: VENDA_DE_EXEMPLO }],
    [{ assuntoDoLucro: 'desconto_no_pix', descontoEmPct: '', valorDaVenda: '' }, { assunto: 'desconto_no_pix', descontoCentesimos: null, valorCentavos: VENDA_DE_EXEMPLO }],
  ])('%j', (en, esperado) => {
    expect(lerPerguntaDoLucro(en)).toEqual(esperado);
  });

  it.each([
    [{}, /assunto é um destes/], [{ assuntoDoLucro: 'taxas', mesDasTaxas: 'dezembro' }, /AAAA-MM/], [{ assuntoDoLucro: 'taxas', mesDasTaxas: '2026-13' }, /AAAA-MM/],
    [{ assuntoDoLucro: 'consumo', contaDeConsumo: 'telefone' }, /luz, agua, gas, internet/], [{ assuntoDoLucro: 'desconto_no_pix', descontoEmPct: 'uns 5' }, /por cento/],
    [{ assuntoDoLucro: 'desconto_no_pix', descontoEmPct: '0' }, /por cento/], [{ assuntoDoLucro: 'desconto_no_pix', descontoEmPct: '5', valorDaVenda: '-10' }, /maior que zero/],
  ])('o que não se entende vira o motivo, e não o padrão calado: %j', (en, motivo) => {
    expect((lerPerguntaDoLucro(en) as { erro: string }).erro).toMatch(motivo);
  });
});

describe('vale dar desconto no Pix?', () => {
  const taxa = (centesimos: number, o: Partial<TaxaDaForma> = {}): TaxaDaForma => ({ centesimos, deOnde: 'combinada', mes: null, nome: 'Pix da maquininha', ...o }) as TaxaDaForma;
  const loja = (nome: string, credito: TaxaDaForma | null = taxa(290, { nome: 'Crédito à vista' }), pix: TaxaDaForma | null = taxa(100)): TaxasDoDesconto => ({ loja: nome, credito, pix }) as TaxasDoDesconto;
  const cinco = { descontoCentesimos: 500, valorCentavos: 4_000 };

  it('os números do desenho: 5% não vale, economiza R$ 0,76 e dá R$ 2,00 num prato de R$ 40,00, e 1,5% ainda sobra', () => {
    const r = descontoNaConversa([loja('Loja Centro')], cinco);
    expect(r).toMatchObject({ ok: true, link: { rota: '/formas-pagamento?aba=taxas' } });
    expect((r.dados.contas as any[])[0]).toEqual({
      credito: '2,9%, a combinada', pix: '1%, a combinada (pix da maquininha)', trocarUmPeloOutroEconomiza: '1,9%', desconto: '5%', pelaTaxaValeAPena: 'não',
      numaVendaDe: { reais: 40, economizaEmReais: 0.76, daDeDescontoEmReais: 2 }, maiorDescontoQueAindaSobra: '1,5%',
    });
    expect(r.dados.aVista).toMatch(/à vista de quem compra/);
  });

  it('1,5% vale; sem dizer de quanto, a conta traz o que cabe e o que falta dizer', () => {
    expect((descontoNaConversa([loja('Loja Centro')], { ...cinco, descontoCentesimos: 150 }).dados.contas as any[])[0]).toMatchObject({ pelaTaxaValeAPena: 'sim', desconto: '1,5%' });
    const semDizer = (descontoNaConversa([loja('Loja Centro')], { descontoCentesimos: null, valorCentavos: 4_000 }).dados.contas as any[])[0];
    expect(semDizer).toMatchObject({ faltaDizer: 'de quanto seria o desconto', maiorDescontoQueAindaSobra: '1,5%' });
    expect(semDizer).not.toHaveProperty('numaVendaDe');
  });

  it('lojas com as mesmas taxas são uma linha; com taxas diferentes, cada uma diz a sua; e a que não tem a taxa diz o que falta', () => {
    expect(descontoNaConversa([loja('Loja Centro'), loja('Loja Norte')], cinco).dados.contas).toHaveLength(1);
    const r = descontoNaConversa([loja('Loja Centro'), loja('Loja Norte', taxa(350, { deOnde: 'cobrada', mes: '2026-12' })), loja('Loja Sul', null)], cinco).dados;
    expect((r.contas as any[]).map((c) => [c.lojas, c.credito])).toEqual([[['Loja Centro'], '2,9%, a combinada'], [['Loja Norte'], '3,5%, cobrada em dezembro']]);
    expect(r).toMatchObject({ falta: ['Loja Sul: a taxa do crédito à vista'], onde: 'Financeiro › Formas de pagamento, em Taxas do mês' });
  });

  it('sem as duas taxas não há número nenhum: só o que falta e onde se diz', () => {
    const r = descontoNaConversa([loja('Loja Centro', null, null)], cinco).dados;
    expect(r).toMatchObject({ falta: ['a taxa do crédito à vista e a do Pix'] });
    expect(semEspacoDuro(r)).not.toMatch(/\d/);
  });
});

describe('a conta veio fora do normal?', () => {
  /** A luz de dezembro e a de novembro, as duas de 30 dias: a de novembro é sempre de 1.000 kWh. */
  const deDezembro = (consumo: number, consumoAcima = 20) => {
    const lida = (mes: string, kwh: number): ContaLida => ({
      unidadeId: 'c', tipo: 'luz', medida: 'kwh', mes, dias: 30, consumo: kwh, centavos: kwh * 100, bandeiraCentavos: 0, bandeiraCor: 'verde', iluminacaoCentavos: 5_000, de: null, ate: null, papelId: null,
    });
    const { conta } = contaNaTela([lida('2026-11-01', 1_000), lida('2026-12-01', consumo)], { loja: 'Loja Centro', presidente: true, consumoAcima, hoje: '2027-01-05' })!;
    const tela = { vista: 'presidente', lojas: [{ id: 'c', nome: 'Loja Centro' }], contas: [conta], relogios: [], internet: [], naoChegaram: [], aparelhos: [], faixa: { titulo: '', texto: '' } } as unknown as TelaDoConsumo;
    return (consumoNaConversa(tela, 'luz').dados.contas as any[])[0].foraDoNormal as string;
  };

  it('a mais que o ajuste da loja, sim; até 5% de diferença, é o mesmo consumo', () => {
    expect([deDezembro(1_201), deDezembro(1_110, 10)]).toEqual(['sim, o consumo por dia subiu', 'sim, o consumo por dia subiu']);
    for (const igual of [1_000, 1_050, 950]) expect([igual, deDezembro(igual)]).toEqual([igual, expect.stringMatching(/^não: .*quase não mudou/)]);
  });

  it('19% a mais, abaixo do ajuste, não é "quase não mudou", e não se diz que é nem que não é aparelho; a que caiu, caiu', () => {
    for (const alta of [1_051, 1_190, 1_200]) {
      const diz = deDezembro(alta);
      expect(diz).toMatch(/^subiu, mas menos do que a loja pede para avisar/);
      expect(diz).not.toMatch(/quase não mudou|Não parece/);
    }
    expect([deDezembro(940), deDezembro(700)]).toEqual(['não: o consumo por dia caiu', 'não: o consumo por dia caiu']);
  });
});

it('"qual prato me dá mais lucro?": os três que mais deixaram no período, e nenhum que perdeu ou que está sem o custo', () => {
  const prato = (id: string, sobrou: number | null): PratoNaTela => ({ id, nome: `Prato ${id}`, vendeu: 10, resumo: sobrou === null ? null : { sobrou, media: Math.round(sobrou / 10), pior: 'ifood', melhor: 'balcao' } }) as PratoNaTela;
  const daTela = (...pratos: PratoNaTela[]) =>
    pratosNaConversa({ de: '2026-12-07', ate: '2027-01-05', lojas: [], totais: { lugares: [], vendas: 0, sobrou: 0 }, pedem: [], pedemMais: 0, semCusto: 0, pratos } as unknown as TelaDoLucro, '').dados.osQueMaisSobraram;
  expect(daTela(prato('a', 5_000), prato('b', -900), prato('c', 90_010), prato('d', null), prato('e', 5_000), prato('f', 100))).toEqual([
    { prato: 'Prato c', vendeu: 10, sobrouEmReais: 900.1, sobraEmMediaEmCadaUm: 90.01 },
    { prato: 'Prato a', vendeu: 10, sobrouEmReais: 50, sobraEmMediaEmCadaUm: 5 },
    { prato: 'Prato e', vendeu: 10, sobrouEmReais: 50, sobraEmMediaEmCadaUm: 5 },
  ]);
  expect(daTela(prato('b', -900), prato('d', null))).toBeUndefined();
});

it('com a conciliação desligada, as taxas dizem o que ligar, e nenhum número', () => {
  const r = taxasNaConversa({ falta: 'conciliacao', mes: '2026-12' } as TelaDasTaxas);
  expect(r.dados).toEqual({ falta: SEM_CONCILIACAO });
  expect(semEspacoDuro(r.dados)).not.toMatch(/\d/);
});

describe('a pergunta à operadora', () => {
  const vale = (operadora: string, o: Partial<ValeNaTela> & { frase?: string; sit?: string } = {}): ValeNaTela => {
    const { frase = null, sit = 'aberta', ...resto } = o;
    return { operadora, loja: 'Loja Centro', unidadeId: 'c', situacao: 'taxa', naoPede: null, pergunta: { id: null, situacao: sit, frase }, ...resto } as unknown as ValeNaTela;
  };
  const tela = (...vales: ValeNaTela[]) => ({ vales, semVales: null });

  it('o mês torto é recusado, e o vazio é "não disse"', () => {
    expect([lerPerguntaDita({ operadora: ' Vale  Sol ', mesDasTaxas: '' }), lerPerguntaDita({})]).toEqual([{ operadora: 'Vale Sol', mes: null }, { operadora: '', mes: null }]);
    expect(lerPerguntaDita({ operadora: 'Vale Sol', mesDasTaxas: '12/2026' })).toEqual({ erro: expect.stringContaining('AAAA-MM') });
  });

  it('a única que pede é ela; duas, a pessoa diz qual; a que está dentro do limite não tem o que perguntar', () => {
    const [sol, verde, lua] = [vale('Vale Sol'), vale('Vale Verde', { situacao: 'prazo' }), vale('Vale Lua', { situacao: 'certo', naoPede: 'certo' })];
    expect(escolherOVale(tela(sol, lua), '')).toBe(sol);
    expect(escolherOVale(tela(sol, verde, lua), 'vale verde')).toBe(verde);
    expect(escolherOVale(tela(sol, verde, lua), '')).toEqual({ erro: expect.stringContaining('mais de uma'), quais: ['Vale Sol', 'Vale Verde'] });
    expect(escolherOVale(tela(sol, lua), 'Vale Lua')).toEqual({ erro: 'A taxa e o prazo da Vale Lua estão dentro do limite neste mês. Não há o que perguntar.' });
    expect(escolherOVale(tela(sol), 'Vale Azul')).toEqual({ erro: expect.stringContaining('Não achei "Vale Azul"'), quais: ['Vale Sol'] });
    expect(escolherOVale(tela(vale('Vale Sol', { sit: 'mandada', frase: 'Mandada por Paulo.' })), '')).toEqual({ erro: 'Mandada por Paulo.' });
    expect(escolherOVale({ vales: [], semVales: 'desligado' } as any, '')).toEqual({ erro: expect.stringContaining('desligada') });
  });

  it('o número é um só na empresa: o de outra mensagem não é daqui, e misturado ou de duas perguntas não vai', () => {
    const daqui = (n: number) => ({ numero: n, daqui: { perguntaId: `p${n}`, loja: 'c', mes: '2026-12', operadora: `Vale ${n}` } });
    const achados = [daqui(71), daqui(72), { numero: 40, daqui: null }];
    expect(dequalPergunta([71], achados)).toEqual({ que: 'desta', perguntaId: 'p71', loja: 'c', mes: '2026-12', operadora: 'Vale 71' });
    expect([[], [99], [40], [71, 40], [71, 72]].map((n) => dequalPergunta(n, achados).que)).toEqual(['nao_achei', 'nao_achei', 'de_outra', 'misturados', 'de_varias']);
  });

  it('a mensagem mostrada é a inteira, diz para quem vai e termina no que digitar; nada nela acusa', () => {
    const previa: any = {
      tipo: 'mandar', id: 'p', frase: 'enviar 71', voltaEm: 0, avisosDoPin: [], porqueDoPin: [],
      mensagens: [{ numero: 71, fornecedor: { nome: 'Vale Sol' }, quem: null, onde: 'contato@operadora.test', canal: 'email', texto: 'Em dezembro, a taxa cobrada foi de 5,1%. Podem explicar?', emPdf: false }],
    };
    const pronta: PerguntaPronta = { perguntaId: 'p', lojaId: 'c', operadora: 'Vale Sol', mes: '2026-12', previa };
    const { texto, memoria } = mensagemDaPergunta(pronta, 'Loja Centro');
    expect(texto).toContain('Em dezembro, a taxa cobrada foi de 5,1%. Podem explicar?');
    expect(texto).toContain('contato@operadora.test');
    expect(texto.trim().split('\n').pop()).toMatch(/enviar 71/);
    expect(memoria).toMatch(/ergunta à operadora/);
    expect([texto, resumoDaPergunta(pronta)].join(' ')).not.toMatch(/ilegal|infra|descumpr|golpe|crime/i);
  });

  it('"mandada" só com a que saiu; a dúvida não vira feito', () => {
    const envio = (situacao: string, frase: string | null = null): any => ({ situacao, frase, para: 'contato@operadora.test' });
    expect(desfechoDaPergunta('Vale Sol', [envio('mandado')], [], '2027-01-15')).toEqual({ feita: true, texto: 'Mandada à Vale Sol, para contato@operadora.test. Se não responderem até 15/01/2027, eu lembro você.' });
    expect(desfechoDaPergunta('Vale Sol', [envio('nao_saiu', 'O endereço não existe.')], [], null)).toEqual({ feita: false, texto: 'a mensagem à Vale Sol não saiu: o endereço não existe.' });
    expect(desfechoDaPergunta('Vale Sol', [envio('nao_sei')], [], null)).toMatchObject({ feita: false, texto: expect.stringMatching(/^não deu para saber/) });
  });
});
