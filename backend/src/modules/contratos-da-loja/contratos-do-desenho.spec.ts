import { somarDias } from '../../common/data';
import { diasEntre, somarMeses } from '../vencimento-regras/vencimento-regras';
import { contaDaExclusividade, contaDoReajuste, diasDeCobranca, mesSugeridoDoIndice, minutosDaQueda, minutosParados, seguroContraALoja } from './contas-do-contrato';
import {
  avisosDoAluguel,
  gerenteVeOContrato,
  janelaDoAluguel,
  marcoDoAluguel,
  marcoDoContrato,
  momentoDoAluguel,
  naOrdem,
  podeTerPassado,
  proximaData,
  situacaoDoContrato,
  type ContratoNaConta,
} from './contratos.regras';

// Os números do desenho (`mockups/regem-caixa-e-contratos.html`), no HOJE dele: sexta, 29/01/2027. O servidor dá os mesmos para os mesmos casos.
const HOJE = '2027-01-29';
type Linha = ContratoNaConta & { id: string; nome: string; lojaId: string | null };
const linha = (id: string, o: Partial<Linha>): Linha => ({ id, nome: id, lojaId: 'n', tipo: 'servico', ramo: null, acabaEm: null, conferido: true, certificadoAte: null, ...o });
const K: Linha[] = [
  linha('aluguel-n', { tipo: 'aluguel', acabaEm: '2026-10-31' }),
  linha('seguro', { tipo: 'seguro', lojaId: 'c', acabaEm: '2027-02-15' }),
  linha('excl', { tipo: 'proposta', lojaId: null, acabaEm: '2027-02-05' }),
  linha('porta', { ramo: 'seguranca', lojaId: 'c' }),
  linha('internet', { ramo: 'internet', acabaEm: '2027-03-06' }),
  linha('marca', { tipo: 'marca', lojaId: null, acabaEm: '2027-06-22' }),
  linha('aluguel-c', { tipo: 'aluguel', lojaId: 'c', acabaEm: '2028-06-30' }),
  linha('pragas', { ramo: 'pragas', acabaEm: '2027-09-30' }),
  linha('freezer', { tipo: 'emprestado' }),
];
const de = (id: string): Linha => K.find((c) => c.id === id)!;

describe('os contratos do desenho, no dia dele', () => {
  it('a situação e os dias até a próxima data', () => {
    const conta = K.map((c) => {
      const p = proximaData(c, HOJE);
      return [c.id, situacaoDoContrato(c, HOJE), p.dia ? diasEntre(HOJE, p.dia) : null];
    });
    expect(conta).toEqual([
      ['aluguel-n', 'agora', -90],
      ['seguro', 'agora', 17],
      ['excl', 'ler', 7],
      ['porta', 'papel', null],
      ['internet', 'perto', 36],
      ['marca', 'perto', 144],
      ['aluguel-c', 'perto', 152],
      ['pragas', 'dia', 244],
      ['freezer', 'dia', null],
    ]);
  });

  it('a palavra de cada data é a do desenho', () => {
    expect(K.map((c) => proximaData(c, HOJE).oque)).toEqual(['Venceu', 'Acaba', 'Responder até', '', 'A fidelidade acaba', 'Renovar até', 'O prazo da renovação abre', 'Acaba', '']);
    expect(proximaData(de('porta'), HOJE).falta).toBe('certificado');
    expect(proximaData(de('freezer'), HOJE).falta).toBeNull();
  });

  it('a ordem da lista: a situação, depois a data', () => {
    expect(naOrdem([...K].reverse(), HOJE).map((c) => c.id)).toEqual(['aluguel-n', 'seguro', 'excl', 'porta', 'internet', 'marca', 'aluguel-c', 'pragas', 'freezer']);
  });

  it('o gerente vê a internet, as pragas e o freezer da loja dele, e mais nada (CX-13)', () => {
    expect(K.filter(gerenteVeOContrato).map((c) => c.id)).toEqual(['internet', 'pragas', 'freezer']);
    expect(gerenteVeOContrato({ ...de('internet'), lojaId: null })).toBe(false);
  });

  it('as datas da lei: 12 e 6 meses antes, os avisos de 18 e 13, e a taxa extra da marca', () => {
    expect(janelaDoAluguel('2028-06-30')).toEqual({ abre: '2027-06-30', fecha: '2027-12-30' });
    expect(janelaDoAluguel('2026-10-31').fecha).toBe('2026-04-30');
    expect(avisosDoAluguel('2028-06-30', HOJE)).toEqual([
      { nome: 'Primeiro', dia: '2026-12-30', dado: true },
      { nome: 'Próximo', dia: '2027-05-30', dado: false },
      { nome: 'No dia em que abre', dia: '2027-06-30', dado: false },
      { nome: 'No último mês', dia: null, dado: false },
    ]);
    expect(somarMeses('2027-06-22', 6)).toBe('2027-12-22');
  });
});

describe('as contas do desenho, no centavo', () => {
  it('o aluguel de janeiro: o certo pelo índice e o que veio a mais', () => {
    expect(contaDoReajuste({ baseCentavos: 640_000, indiceCentesimos: 626, veioCentavos: 697_600 })).toEqual({ certoCentavos: 680_064, aMaisCentavos: 17_536 });
    // O índice negativo baixa o aluguel; o boleto que veio menor não vira cobrança a mais.
    expect(contaDoReajuste({ baseCentavos: 640_000, indiceCentesimos: -318, veioCentavos: 619_648 })).toEqual({ certoCentavos: 619_648, aMaisCentavos: 0 });
    expect(contaDoReajuste({ baseCentavos: 640_000, indiceCentesimos: 626, veioCentavos: 680_000 }).aMaisCentavos).toBe(-64);
    expect(mesSugeridoDoIndice('2027-01')).toBe('2026-11');
  });

  it('o seguro contra o que a loja tem; faltando um número, a conta não sai pela metade', () => {
    expect(seguroContraALoja({ estoqueCentavos: 4_130_000, equipamentosCentavos: 26_800_000, cobreCentavos: 30_000_000 })).toEqual({ somadosCentavos: 30_930_000, acimaCentavos: 930_000, falta: [] });
    expect(seguroContraALoja({ estoqueCentavos: 4_130_000, equipamentosCentavos: null, cobreCentavos: 30_000_000 })).toEqual({ somadosCentavos: null, acimaCentavos: null, falta: ['equipamentos'] });
    expect(seguroContraALoja({ estoqueCentavos: null, equipamentosCentavos: null, cobreCentavos: null }).falta).toEqual(['estoque', 'equipamentos', 'cobertura']);
  });

  it('a exclusividade: economiza R$ 1.230,00, perde R$ 4.092,00', () => {
    expect(contaDaExclusividade({ vendeOndeFicaCentavos: 4_100_000, menosComissaoCentesimos: 300, vendeOndeSaiCentavos: 1_860_000, sobraCentesimos: 2_200 })).toEqual({
      economizaCentavos: 123_000,
      perdeCentavos: 409_200,
      diferencaCentavos: -286_200,
    });
  });

  it('as três quedas de janeiro, e a que passa da meia-noite', () => {
    const quedas = [
      { dia: '2027-01-07', das: '19:10', ate: '20:05' },
      { dia: '2027-01-16', das: '12:20', ate: '12:50' },
      { dia: '2027-01-23', das: '20:30', ate: '22:00' },
    ];
    expect(quedas.map(minutosDaQueda)).toEqual([55, 30, 90]);
    expect(minutosParados(quedas)).toBe(175);
    expect(minutosDaQueda({ dia: '2027-01-30', das: '23:40', ate: '00:25' })).toBe(45);
  });
});

describe('a data que decide', () => {
  const aluguel = (fim: string | null, o: Partial<Linha> = {}) => linha('a', { tipo: 'aluguel', acabaEm: fim, ...o });

  it('sem data, ou com a data que ninguém conferiu, falta um papel: nunca "Em dia"', () => {
    for (const tipo of ['aluguel', 'seguro', 'servico', 'marca'] as const) {
      const c = linha('x', { tipo, ramo: tipo === 'servico' ? 'outro' : null });
      expect(situacaoDoContrato(c, HOJE)).toBe('papel');
      expect(proximaData(c, HOJE).falta).toBe('data');
      const lida = { ...c, acabaEm: '2029-01-01', conferido: false };
      expect(situacaoDoContrato(lida, HOJE)).toBe('papel');
      expect(proximaData(lida, HOJE)).toEqual({ dia: null, oque: '', falta: 'conferir' });
      expect(marcoDoContrato(lida, HOJE, 90)).toBeNull();
    }
    expect(situacaoDoContrato(linha('p', { tipo: 'proposta', acabaEm: null }), HOJE)).toBe('ler');
  });

  it('o aluguel anda do "abre" ao "venceu", e a menos de 12 meses do fim o direito PODE ter passado', () => {
    const fim = '2028-06-30';
    const passo = (hoje: string) => [momentoDoAluguel(fim, hoje), proximaData(aluguel(fim), hoje).oque, proximaData(aluguel(fim), hoje).dia, podeTerPassado(fim, hoje)];
    expect(passo('2027-06-29')).toEqual(['longe', 'O prazo da renovação abre', '2027-06-30', false]);
    expect(passo('2027-06-30')).toEqual(['aberta', 'O prazo da renovação fecha', '2027-12-30', true]);
    expect(passo('2027-07-30')).toEqual(['aberta', 'O prazo da renovação fecha', '2027-12-30', true]); // a 11 meses do fim
    expect(passo('2027-12-30')[0]).toBe('aberta');
    expect(passo('2027-12-31')).toEqual(['fechada', 'Acaba', fim, true]);
    expect(passo(fim)[0]).toBe('fechada');
    expect(passo('2028-07-01')).toEqual(['vencido', 'Venceu', fim, true]);
  });

  it('o aluguel avisa com 18, 13 e 12 meses, e uma vez por semana no último mês da janela', () => {
    const fim = '2028-06-30';
    const avisou: string[] = [];
    for (let dia = '2026-12-01'; dia <= '2028-08-01'; dia = somarDias(dia, 1)) {
      const m = marcoDoAluguel(fim, dia);
      if (m && !avisou.includes(m)) avisou.push(m);
    }
    expect(avisou.map((m) => m.split(':')[2])).toEqual(['18-meses', '13-meses', '12-meses', 'semana-1', 'semana-2', 'semana-3', 'semana-4', 'semana-5', 'venceu']);
    expect(marcoDoAluguel(fim, '2026-12-29')).toBeNull();
    expect(marcoDoAluguel(fim, '2026-12-30')).toBe(`aluguel:${fim}:18-meses`);
    expect(marcoDoAluguel(fim, '2027-11-30')).toBe(`aluguel:${fim}:semana-1`);
    // O aditivo levou o fim para a frente: as chaves são outras, e os avisos começam de novo.
    expect(marcoDoAluguel('2029-06-30', '2027-12-30')).toBe('aluguel:2029-06-30:18-meses');
  });

  it('os outros avisam no dia do ajuste, uma semana antes e quando vencem; a internet vencida não pede nada', () => {
    const seguro = linha('s', { tipo: 'seguro', acabaEm: '2027-06-30' });
    const dia = (n: number) => somarDias('2027-06-30', -n);
    expect([91, 90, 8, 7, 0, -1, -7, -8].map((n) => marcoDoContrato(seguro, dia(n), 90)?.split(':')[2] ?? null)).toEqual([null, 'primeiro', 'primeiro', 'perto', 'perto', 'venceu', 'venceu', null]);
    expect(marcoDoContrato(seguro, dia(60), 30)).toBeNull();
    const internet = linha('i', { ramo: 'internet', acabaEm: '2027-01-20' });
    expect(marcoDoContrato(internet, HOJE, 90)).toBeNull();
    expect(situacaoDoContrato(internet, HOJE)).toBe('dia');
    const proposta = linha('p', { tipo: 'proposta', acabaEm: '2027-02-05' });
    expect(['2027-02-01', '2027-02-02', '2027-02-05', '2027-02-06'].map((d) => marcoDoContrato(proposta, d, 90) !== null)).toEqual([false, true, true, false]);
  });

  it('a segurança só fica em dia com o certificado válido, e a data que manda é a mais perto', () => {
    const porta = (o: Partial<Linha>) => linha('v', { ramo: 'seguranca', ...o });
    expect(situacaoDoContrato(porta({ certificadoAte: '2027-01-28' }), HOJE)).toBe('papel');
    expect(proximaData(porta({ certificadoAte: '2027-12-01' }), HOJE)).toEqual({ dia: '2027-12-01', oque: 'O certificado vale até', falta: null });
    expect(proximaData(porta({ certificadoAte: '2027-12-01', acabaEm: '2027-08-31' }), HOJE)).toEqual({ dia: '2027-08-31', oque: 'Acaba', falta: null });
    expect(proximaData(porta({ certificadoAte: '2027-12-01', acabaEm: '2027-08-31', conferido: false }), HOJE).dia).toBe('2027-12-01');
  });
});

describe('o que o contrato pesa no caixa', () => {
  const c = { valorCentavos: 974_000, diaDoMes: 10, comecaEm: '2023-07-01' };
  it('um dia por mês dentro do período; o 31 cai no último dia do mês curto', () => {
    expect(diasDeCobranca(c, HOJE, '2027-04-29')).toEqual(['2027-02-10', '2027-03-10', '2027-04-10']);
    expect(diasDeCobranca({ ...c, diaDoMes: 31 }, HOJE, '2027-04-29')).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
    expect(diasDeCobranca({ ...c, comecaEm: '2027-03-01' }, HOJE, '2027-04-29')).toEqual(['2027-03-10', '2027-04-10']);
  });
  it('sem valor ou sem o dia do mês, nada se prevê', () => {
    expect(diasDeCobranca({ ...c, valorCentavos: null }, HOJE, '2027-04-29')).toEqual([]);
    expect(diasDeCobranca({ ...c, diaDoMes: null }, HOJE, '2027-04-29')).toEqual([]);
  });
});
