import { somarDias } from '../../../common/data';
import { AINDA_NAO, CATALOGO, emReais, frase, tiposDaInstalacao } from './catalogo';
import { cabeNoLimite, gastoDe, gastoDito, limiteDito, previaDoDeFora, quantasDito, tetoDe, type SituacaoDoUso, type UsoParaContar } from './contas';
import { diasDaProva, oPortao, portaoFechado } from './portao';

// O limite assinado do entregador de fora (EF-3 com a SQ-10): a frase, a conta em reais e o portão dos 60 dias. Sem banco: a prova com ele está em
// `de-fora-pg.teste-spec.ts`.

const HOJE = '2027-03-19';
const CENTRO = { id: 'c', nome: 'Loja Centro' }, NORTE = { id: 'n', nome: 'Loja Norte' };
const semNbsp = (t: string) => t.replace(/\u00a0/g, ' ');
const uso = (centavos: number, mais: Partial<UsoParaContar> = {}): UsoParaContar => ({ dia: HOJE, situacao: 'feito' as SituacaoDoUso, naoEra: false, centavos, ...mais });

describe('a frase que se assina', () => {
  const com = (lojas: (typeof CENTRO)[]) => semNbsp(frase({ tipo: 'de_fora', lojas: lojas as never, limite: 60, valor: 1_500, ate: '2027-04-18' }));

  it('diz quando, o quê, quanto em cada pedido, quanto no dia, até quando e onde', () => {
    expect(com([CENTRO])).toBe(
      'Sempre que um pedido pronto não tiver entregador da casa que chegue na hora, o Mister pode chamar um entregador de fora para ele. Até R$ 15,00 por pedido e R$ 60,00 por dia. Vale até 18/04/2027, na Loja Centro.',
    );
  });

  it('com mais de uma loja, diz que o limite do dia é um só para todas', () => {
    expect(com([CENTRO, NORTE])).toContain('Até R$ 15,00 por pedido e R$ 60,00 por dia, somando as lojas. Vale até');
  });

  it('o que não muda com ela está escrito: a cobrança na porta e o teto de cada loja', () => {
    expect(CATALOGO.de_fora.fica).toContain('paga na porta continua com os da casa');
    expect(CATALOGO.de_fora.fica).toContain('O teto de cada loja continua valendo');
    expect(CATALOGO.de_fora).toMatchObject({ porta: 'fora_chamar', soPresidente: true, soDepoisDaProva: true, limiteEmReais: true });
  });
});

describe('a conta é em reais, e não em vezes', () => {
  const AUT = { limite: 60, valorCentavos: 1_500 };

  it('soma o que cada corrida custou; o que não saiu e o de outro dia não contam', () => {
    const usos = [uso(1_040), uso(980), uso(1_200, { situacao: 'nao_saiu' }), uso(1_500, { dia: somarDias(HOJE, -1) }), uso(0)];
    expect(gastoDe('de_fora', usos, HOJE)).toBe(2_020);
    expect(tetoDe('de_fora', 60)).toBe(6_000);
    expect(semNbsp(gastoDito('de_fora', usos, 60, HOJE))).toBe('R$ 20,20 de R$ 60,00');
    expect(semNbsp(quantasDito('de_fora', 60, usos, 'valendo', HOJE))).toBe('R$ 20,20 de R$ 60,00 hoje');
    expect(semNbsp(limiteDito('de_fora', 60))).toBe('Até R$ 60,00 por dia');
  });

  it('a que está saindo já ocupa o lugar dela', () => {
    for (const situacao of ['reservado', 'saindo', 'sem_resposta', 'falhou'] as const) expect([situacao, gastoDe('de_fora', [uso(1_000, { situacao })], HOJE)]).toEqual([situacao, 1_000]);
  });

  it.each([
    ['no valor de cada um', 1_500, [], true],
    ['um centavo acima do valor de cada um', 1_501, [], false],
    ['que fecha o dia no limite', 1_000, [uso(5_000)], true],
    ['que passa do dia por um centavo', 1_001, [uso(5_000)], false],
    ['no dia já gasto', 1, [uso(6_000)], false],
  ] as const)('o preço %s: cabe?', (_, centavos, usos, cabe) => {
    expect(cabeNoLimite('de_fora', AUT, usos, HOJE, centavos)).toBe(cabe);
  });

  it('sem o valor por pedido gravado, nada cabe', () => {
    expect(cabeNoLimite('de_fora', { limite: 60, valorCentavos: null }, [], HOJE, 1)).toBe(false);
  });

  it('a prévia: o que passa do valor, e o que chega com o dia gasto, ainda vira pergunta', () => {
    const corridas = [
      { dia: '2027-03-12', centavos: 1_400 }, { dia: '2027-03-12', centavos: 1_860 }, { dia: '2027-03-12', centavos: 1_400 },
      { dia: '2027-03-13', centavos: 1_500 }, { dia: '2027-03-13', centavos: 1_500 }, { dia: '2027-03-13', centavos: 1_500 }, { dia: '2027-03-13', centavos: 1_500 }, { dia: '2027-03-13', centavos: 900 },
    ];
    expect(previaDoDeFora(corridas, 60, 1_500)).toMatchObject({ vezes: 8, maisCheio: 6_900, viriam: 2 });
    expect(semNbsp(previaDoDeFora(corridas, 60, 1_500).texto)).toContain('foram 8 corridas de fora. No dia mais caro, R$ 69,00.');
    expect(previaDoDeFora(corridas, 100, 2_000).viriam).toBe(0);
    expect(previaDoDeFora([], 60, 1_500).texto).toBe('Nos últimos 30 dias, nenhum entregador de fora foi chamado.');
  });
});

describe('o portão dos 60 dias, com o relógio andando', () => {
  const PRIMEIRA = '2027-01-18';
  const em = (dias: number, erro: string | null = null) => oPortao(PRIMEIRA, erro, somarDias(erro ?? PRIMEIRA, dias));

  it('sem nenhuma autorização a conta nem começou: fechado, e diz isso', () => {
    const p = oPortao(null, null, HOJE);
    expect(p).toMatchObject({ aberto: false, dias: null, quando: null });
    expect(portaoFechado(p)).toBe('Isto mexe com dinheiro: só entra depois de 60 dias sem nenhum erro nas primeiras autorizações. A conta começa na primeira autorização que você der.');
  });

  it.each([[0, false], [1, false], [59, false], [60, true], [61, true], [400, true]] as const)('%i dias depois da primeira: aberto? %s', (dias, aberto) => {
    expect(em(dias)).toMatchObject({ aberto, dias: Math.min(dias, 60), quando: '2027-03-19' });
  });

  it('o erro recomeça a conta do dia dele, mesmo com o portão já aberto', () => {
    expect(em(60).aberto).toBe(true);
    const erro = '2027-05-02';
    expect([em(0, erro).aberto, em(59, erro).aberto, em(60, erro).aberto]).toEqual([false, false, true]);
    expect(em(10, erro)).toMatchObject({ dias: 10, quando: '2027-07-01', ultimoErro: erro });
  });

  it('atravessa a virada do ano', () => {
    expect(oPortao('2026-11-20', null, '2027-01-18')).toMatchObject({ aberto: false, dias: 59, quando: '2027-01-19' });
    expect(oPortao('2026-11-20', null, '2027-01-19').aberto).toBe(true);
  });

  it('a contagem se diz certo no singular, no plural e no começo', () => {
    expect([0, 1, 2, 59].map((dias) => diasDaProva({ dias }))).toEqual(['Nenhum dia ainda.', 'Já foi 1.', 'Já foram 2.', 'Já foram 59.']);
  });
});

describe('sem o entregador de fora no ar, ninguém ouve falar dele', () => {
  const antes = process.env.ENTREGADOR_DE_FORA;
  afterEach(() => {
    if (antes === undefined) delete process.env.ENTREGADOR_DE_FORA;
    else process.env.ENTREGADOR_DE_FORA = antes;
  });

  it('a chave desligada tira o tipo da instalação; ligada, ele entra por último', () => {
    delete process.env.ENTREGADOR_DE_FORA;
    expect(tiposDaInstalacao()).not.toContain('de_fora');
    process.env.ENTREGADOR_DE_FORA = '1';
    expect(tiposDaInstalacao().slice(-1)).toEqual(['de_fora']);
  });

  it('na lista do que ainda não dá, só ele tem tipo: é o que sai dela quando o portão abre', () => {
    expect(AINDA_NAO.filter((x) => x.tipo).map((x) => x.tipo)).toEqual(['de_fora']);
    expect(emReais(1_500)).toBe('R$\u00a015,00');
  });
});
