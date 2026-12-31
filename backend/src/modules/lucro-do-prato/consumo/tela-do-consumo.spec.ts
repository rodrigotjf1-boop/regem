import { AGUA_DO_DESENHO, INTERNET_DO_DESENHO, LUZ_DO_DESENHO, RELOGIO_DO_DESENHO } from '../desenho-das-taxas.teste-spec';
import {
  contaNaTela, correuEEspera, decimosEmTexto, faixaDoConsumo, fraseDaVenda, internetNaTela, litrosEmTexto, mudouPorDia, passou, pedeNoConsumo, relogioNaTela, type ContaLida, type RelogioLido, type TelaDoConsumo,
} from './tela-do-consumo';

// O QUE CADA PESSOA LÊ em "Contas de consumo" (LP4): a frase, as partes que somam a diferença, e o gerente sem nenhum valor em reais.

const HOJE = '2027-01-05';
const nbsp = (s: string) => s.replace(/\u00a0/g, ' ');
const lida = (c: Partial<ContaLida> & Pick<ContaLida, 'mes'>): ContaLida => ({
  unidadeId: 'centro', tipo: 'luz', medida: 'kwh', de: null, ate: null, papelId: `papel-${c.mes}`, dias: 30, consumo: 1000, centavos: 100_000, bandeiraCentavos: 0, bandeiraCor: 'verde', iluminacaoCentavos: 5_000, ...c,
});
const LUZ = [lida(LUZ_DO_DESENHO.antes), lida(LUZ_DO_DESENHO.agora)];
const AGUA = [AGUA_DO_DESENHO.antes, AGUA_DO_DESENHO.agora].map((c) => lida({ ...c, tipo: 'agua', medida: 'm3' }));
const ver = (contas: readonly ContaLida[], o: { presidente?: boolean; consumoAcima?: number; hoje?: string } = {}) =>
  contaNaTela(contas, { loja: 'Loja Centro', presidente: true, consumoAcima: 20, hoje: HOJE, ...o })!.conta;

describe('a conta na tela', () => {
  it('a luz do desenho: o que pesou, as partes que somam a diferença e o consumo por dia', () => {
    const c = ver(LUZ);
    expect(c).toMatchObject({ nome: 'Luz', situacao: 'normal', antiga: false, agora: { mes: '2026-12', nome: 'Dezembro de 2026', dias: 31, centavos: 497_998 }, antes: { mes: '2025-12', centavos: 438_890 } });
    expect(c.porQue).toMatchObject({ diferencaCentavos: 59_108, falta: [] });
    expect(c.porQue!.partes.map((p) => p.chave)).toEqual(['reajuste', 'consumo', 'bandeira', 'iluminacao']);
    expect(c.porQue!.partes.reduce((s, p) => s + p.centavos, 0)).toBe(59_108);
    expect(nbsp(c.texto)).toBe('Subiu R$ 591,08 desde dezembro de 2025. O que mais pesou foi o reajuste da distribuidora.');
    expect(c.luz).toEqual({
      agora: { energiaCentavos: 468_986, bandeiraCentavos: 21_512, bandeiraCor: 'vermelha 1', iluminacaoCentavos: 7_500 },
      antes: { energiaCentavos: 423_198, bandeiraCentavos: 8_690, bandeiraCor: 'amarela', iluminacaoCentavos: 7_002 },
    });
    expect(c.branca!.diferencaCentavos).toBeGreaterThan(0);
  });

  it('sem a iluminação da rua, a frase diz o que falta em vez de dar um culpado', () => {
    const c = ver(LUZ.map((x) => ({ ...x, iluminacaoCentavos: null })));
    expect(nbsp(c.texto)).toBe('Subiu R$ 591,08 desde dezembro de 2025. Falta a iluminação da rua para eu dizer o que pesou.');
    expect(c.porQue).toMatchObject({ falta: ['iluminacao'], partes: [{ chave: 'bandeira', centavos: 12_822 }, { chave: 'separar', centavos: 46_286 }] });
    expect(c.branca).toBeNull();
  });

  it('a conta que caiu diz o que a fez cair, e não a parte que subiu', () => {
    const c = ver([lida({ mes: '2025-12-01', consumo: 2000, centavos: 200_000 }), lida({ mes: '2026-12-01', consumo: 1000, centavos: 120_000, bandeiraCentavos: 9_000 })]);
    expect(nbsp(c.texto)).toMatch(/^Caiu R\$ 800,00 desde dezembro de 2025\. O que mais pesou foi o consumo\.$/);
    expect(c.situacao).toBe('desceu');
  });

  it('o gerente recebe o consumo por dia e nenhum valor', () => {
    const c = ver(AGUA, { presidente: false });
    expect(c).toMatchObject({ situacao: 'subiu', mudouDecimos: 436, porQue: null, luz: null, branca: null, texto: 'Por dia, 43,6% a mais que em novembro de 2026.' });
    expect(JSON.stringify(c)).not.toMatch(/"centavos":\d|R\$/);
    expect(JSON.stringify(ver(LUZ, { presidente: false }))).not.toMatch(/entavos":\d|R\$/);
  });

  it('o ajuste decide o que é "subiu", e a conta igual não acusa ninguém', () => {
    expect([10, 20, 30].map((a) => ver([lida({ mes: '2025-12-01' }), lida({ mes: '2026-12-01', consumo: 1200 })], { consumoAcima: a }).situacao)).toEqual(['subiu', 'normal', 'normal']);
    expect(passou(200, 20)).toBe(false);
    expect(passou(201, 20)).toBe(true);
    const igual = ver([lida({ mes: '2025-12-01' }), lida({ mes: '2026-12-01' })]);
    expect(igual).toMatchObject({ mudouDecimos: 0, situacao: 'normal', texto: 'Por dia, o mesmo consumo de dezembro de 2025.' });
    expect(Object.is(igual.mudouDecimos, -0)).toBe(false);
  });

  it('sem outra conta não há comparação; medidas diferentes não se comparam; e a conta antiga diz que é antiga', () => {
    expect(ver([lida({ mes: '2026-12-01' })])).toMatchObject({ antes: null, mudouDecimos: null, situacao: 'sem_comparar', porQue: null, texto: 'Ainda não há outra conta para comparar.' });
    expect(ver([lida({ mes: '2026-11-01', tipo: 'gas', medida: 'm3' }), lida({ mes: '2026-12-01', tipo: 'gas', medida: 'kg' })]).antes).toBeNull();
    const antiga = ver([lida({ mes: '2026-08-01' }), lida({ mes: '2026-09-01', consumo: 2000, centavos: null })]);
    expect(antiga).toMatchObject({ antiga: true, porQue: null });
    expect(antiga.texto).toMatch(/^A última que eu li é a de setembro de 2026\. Por dia, 100% a mais que em agosto de 2026\.$/);
    expect(ver([lida({ mes: '2026-11-01' })]).antiga).toBe(false);
    expect(contaNaTela([], { loja: 'x', presidente: true, consumoAcima: 20, hoje: HOJE })).toBeNull();
  });

  it('quem não monta a tela lê a mesma conta por dia', () => {
    expect(mudouPorDia(AGUA)).toMatchObject({ agora: { mes: '2026-12-01' }, mudouDecimos: 436 });
    expect(mudouPorDia([AGUA[1]])).toBeNull();
    expect(mudouPorDia([])).toBeNull();
    expect(decimosEmTexto(-74)).toBe('7,4%');
    expect(fraseDaVenda(4)).toMatch(/^A venda subiu 4% no mesmo período\.$/);
  });
});

describe('o relógio na tela', () => {
  const pedido: RelogioLido = {
    id: 'r1', versao: 1, unidadeId: 'centro', motivo: 'conta', mes: '2026-12-01', situacao: 'aberto', pedidoEm: '2027-01-04T12:00:00.000Z', pedidoPor: null, fechouCentesimos: null, fechouEm: null, fechouPor: null,
    abriuCentesimos: null, abriuEm: null, abriuPor: null, resolvidoEm: null, resolvidoPor: null,
  };
  const { fechou, abriu } = RELOGIO_DO_DESENHO;
  const comAPrimeira: RelogioLido = { ...pedido, fechouCentesimos: fechou.centesimos, fechouEm: fechou.em.toISOString(), fechouPor: 'Marina' };
  const feito: RelogioLido = { ...comAPrimeira, situacao: 'feito', abriuCentesimos: abriu.centesimos, abriuEm: abriu.em.toISOString(), abriuPor: 'Marina' };

  it('pede a foto certa em cada hora, e a de uma noite que já passou se refaz', () => {
    expect(relogioNaTela(pedido, 'Loja Centro', fechou.em)).toMatchObject({ passo: 'fechar', refazer: false, porQue: 'A conta de água de dezembro subiu', fechou: null, agua: null });
    expect(relogioNaTela(comAPrimeira, 'Loja Centro', abriu.em)).toMatchObject({ passo: 'abrir', refazer: false, fechou: { numero: '1.284,60', por: 'Marina' } });
    expect(relogioNaTela(comAPrimeira, 'Loja Centro', new Date(fechou.em.getTime() + 21 * 3_600_000))).toMatchObject({ passo: 'fechar', refazer: true });
  });

  it('as duas fotos do desenho dizem 820 litros, e a água espera até alguém dizer que resolveu', () => {
    const r = relogioNaTela(feito, 'Loja Centro', abriu.em);
    expect(r).toMatchObject({ passo: 'feito', agua: { litros: 820, oQue: 'correu' }, abriu: { numero: '1.285,42' } });
    expect(correuEEspera(r)).toBe(true);
    expect(correuEEspera({ ...r, resolvidoEm: '2027-01-06T12:00:00.000Z' })).toBe(false);
    expect(correuEEspera(relogioNaTela({ ...feito, abriuCentesimos: fechou.centesimos + 4 }, 'Loja Centro', abriu.em))).toBe(false);
    expect([litrosEmTexto(820), litrosEmTexto(1), litrosEmTexto(12_340)]).toEqual(['820 litros', '1 litro', '12.340 litros']);
  });

  it('diz por que foi pedido', () => {
    expect(relogioNaTela({ ...pedido, motivo: 'semana', mes: null }, 'x', fechou.em).porQue).toBe('A foto de toda semana');
    expect(relogioNaTela({ ...pedido, motivo: 'pessoa', mes: null, pedidoPor: 'Paulo' }, 'x', fechou.em).porQue).toBe('Paulo pediu');
  });
});

describe('a internet na tela', () => {
  const quedas = INTERNET_DO_DESENHO.quedas.map((q, i) => ({ id: `q${i}`, unidadeId: 'norte', caiuEm: q.caiuEm.toISOString(), voltouEm: q.voltouEm.toISOString(), conclusao: 'internet' as const, mes: '2026-12' }));
  const contrato = { unidadeId: 'norte', mensalCentavos: INTERNET_DO_DESENHO.mensalCentavos, fidelidadeAte: INTERNET_DO_DESENHO.fidelidadeAte, versao: 2, quem: 'Paulo' };
  const base = { unidadeId: 'norte', loja: 'Loja Norte', temServidor: true, quedas, contrato, meses: ['2027-01', '2026-12'], presidente: true, somar: true, hoje: HOJE };

  it('as três quedas do desenho: 6h40, o desconto do mês e a fidelidade que pede decisão hoje', () => {
    const i = internetNaTela(base);
    expect(i.meses).toMatchObject([{ mes: '2027-01', minutos: 0, descontoCentavos: null }, { mes: '2026-12', nome: 'Dezembro de 2026', total: '6h40', descontoCentavos: 170, foraDaConta: 0 }]);
    expect(i.meses[1].quedas.map((q) => q.duracao)).toEqual(['2h10', '3h20', '1h10']);
    expect(i.contrato).toMatchObject({ avisarEm: HOJE, acabando: true, acabou: false, versao: 2 });
    expect(nbsp(i.proposta!)).toBe('Olá. Quero uma proposta de internet para um restaurante, na Loja Norte, com e sem fidelidade.\n\nHoje pago R$ 189,90 por mês.\nEm dezembro de 2026, a internet caiu 3 vezes, 6h40 no total.\n\nObrigado.');
  });

  it('o computador que desligou e o que não deu para saber ficam fora da soma, e são contados à parte', () => {
    const i = internetNaTela({ ...base, quedas: [quedas[0], { ...quedas[1], conclusao: 'computador' as never }, { ...quedas[2], conclusao: 'sem_saber' as never }] });
    expect(i.meses[1]).toMatchObject({ minutos: 130, total: '2h10', foraDaConta: 2 });
  });

  it('a queda aberta aparece sem entrar na soma; e com a soma desligada nada disto aparece', () => {
    const aberta = { ...quedas[0], id: 'aberta', caiuEm: '2027-01-05T14:00:00.000Z', voltouEm: null, conclusao: null, mes: '2027-01' };
    expect(internetNaTela({ ...base, quedas: [...quedas, aberta] })).toMatchObject({ semSinalDesde: aberta.caiuEm, meses: [{ minutos: 0, foraDaConta: 0 }, { minutos: 400 }] });
    expect(internetNaTela({ ...base, quedas: [...quedas, aberta], somar: false })).toMatchObject({ semSinalDesde: null, meses: [] });
  });

  it('o gerente vê as horas, sem o contrato, o desconto nem a proposta', () => {
    const i = internetNaTela({ ...base, presidente: false });
    expect(i).toMatchObject({ contrato: null, proposta: null, meses: [{}, { total: '6h40', descontoCentavos: null }] });
  });

  it('sem o contrato, a proposta sai só com o que se sabe; e a fidelidade que passou não pede mais nada', () => {
    const i = internetNaTela({ ...base, contrato: null, quedas: [] });
    expect(i.contrato).toEqual({ mensalCentavos: null, fidelidadeAte: null, avisarEm: null, acabando: false, acabou: false, versao: 0, quem: null });
    expect(i.proposta).toBe('Olá. Quero uma proposta de internet para um restaurante, na Loja Norte, com e sem fidelidade.\n\nObrigado.');
    expect(internetNaTela({ ...base, hoje: '2027-03-07' }).contrato).toMatchObject({ acabando: false, acabou: true });
  });
});

describe('a faixa e "O que pede você"', () => {
  const correu = relogioNaTela(
    {
      id: 'r1', versao: 3, unidadeId: 'centro', motivo: 'conta', mes: '2026-12-01', situacao: 'feito', pedidoEm: '2027-01-04T12:00:00.000Z', pedidoPor: null, fechouCentesimos: 128_460, fechouEm: '2027-01-05T02:40:00.000Z',
      fechouPor: 'Marina', abriuCentesimos: 128_542, abriuEm: '2027-01-05T11:10:00.000Z', abriuPor: 'Marina', resolvidoEm: null, resolvidoPor: null,
    },
    'Loja Centro', new Date('2027-01-05T15:00:00Z'),
  );
  const nada = { contas: [], naoChegaram: [], relogios: [], internet: [], aparelhos: [] };
  const tudo = (vista: 'presidente' | 'gerente'): Pick<TelaDoConsumo, 'vista' | 'contas' | 'naoChegaram' | 'relogios' | 'internet' | 'aparelhos'> => ({
    vista, contas: [ver(AGUA, { presidente: vista === 'presidente' })], naoChegaram: [{ unidadeId: 'norte', loja: 'Loja Norte', nome: 'Luz', esperada: '2026-12-28' }], relogios: [correu],
    internet: [], aparelhos: [{ casoId: 'caso', unidadeId: 'norte', loja: 'Loja Norte', aparelho: 'Freezer' }],
  });

  it('a água que correu vem antes da conta que subiu, e com mais de uma loja a loja aparece', () => {
    expect(faixaDoConsumo({ leitorLigado: true, contas: [ver(AGUA)], relogios: [correu] }, true)).toEqual({ tom: 'warn', titulo: 'A água correu com a loja fechada, Loja Centro', texto: 'Foram 820 litros numa noite, pelas duas fotos do relógio.' });
    expect(faixaDoConsumo({ leitorLigado: true, contas: [ver(AGUA)], relogios: [] }, false)).toMatchObject({ tom: 'warn', titulo: 'A água gastou 43,6% a mais por dia' });
  });

  it('nenhuma conta lida não é "tudo certo"', () => {
    expect(faixaDoConsumo({ leitorLigado: true, contas: [], relogios: [] }, false)).toMatchObject({ tom: 'info', titulo: 'Nenhuma conta lida ainda' });
    expect(faixaDoConsumo({ leitorLigado: false, contas: [], relogios: [] }, false)).toMatchObject({ tom: 'info', titulo: 'Falta ligar o leitor de documentos' });
    expect(faixaDoConsumo({ leitorLigado: true, contas: [ver(LUZ)], relogios: [] }, false)).toMatchObject({ tom: 'ok' });
  });

  it('cada um recebe o que é seu: o encanador é do presidente, as fotos e o que olhar são do gerente', () => {
    expect(pedeNoConsumo(tudo('presidente'), true).map((p) => [p.tipo, p.titulo])).toEqual([
      ['agua_correu', 'Chamar o encanador, Loja Centro'], ['aparelho', 'Seguir o pedido à distribuidora, Loja Norte'], ['nao_chegou', 'A conta de luz não chegou, Loja Norte'],
    ]);
    const doGerente = pedeNoConsumo({ ...tudo('gerente'), relogios: [{ ...correu, passo: 'fechar', agua: null }] }, false);
    expect(doGerente.map((p) => p.tipo)).toEqual(['fotos', 'olhar', 'aparelho', 'nao_chegou']);
    expect(JSON.stringify(doGerente)).not.toMatch(/R\$|encanador/);
    expect(doGerente[3].texto).toBe('Costuma chegar até 28/12/2026. Procure na caixa do correio da loja.');
    expect(pedeNoConsumo({ vista: 'presidente', ...nada }, false)).toEqual([]);
  });

  it('nenhum texto afirma que há vazamento', () => {
    const textos = JSON.stringify([pedeNoConsumo(tudo('presidente'), true), pedeNoConsumo(tudo('gerente'), true), faixaDoConsumo({ leitorLigado: true, contas: [ver(AGUA)], relogios: [correu] }, true)]);
    expect(textos).not.toMatch(/há vazamento|tem vazamento|está vazando/i);
  });
});
