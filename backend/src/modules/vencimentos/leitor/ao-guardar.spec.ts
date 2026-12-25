import { aoGuardar, contaAConferir, naLoja, numeroEOrgao } from './ao-guardar';
import { datasDoPapel } from './contas';
import type { CampoLido } from './ficha';
import { ALUGUEL, AUTO, CONVENCAO, HOJE_DO_PROTOTIPO as HOJE, LUZ, PRAGAS, SEGURO, fichaDe, type PapelDeTeste } from './papeis.teste-spec';

// O que a tela diz ANTES de guardar: cada frase é um efeito que o servidor faz, ou deixa de fazer. O papel não paga, não lança e
// não responde nada; o valor que ele traz sai como conta a conferir. Os papéis são os do protótipo, inventados.

const frases = (tipo: string, campos: readonly CampoLido[], mais: { hoje?: string; loja?: string; meses?: 18 | 13; aditivoDe?: string } = {}): string[] => {
  const hoje = mais.hoje ?? HOJE;
  return aoGuardar({ tipo, campos, datas: datasDoPapel({ tipo, campos, hoje }), hoje, loja: mais.loja ?? 'Loja Centro', aditivoDe: mais.aditivoDe, ajustes: { avisoAluguelMeses: mais.meses ?? 18 } });
};
const doPapel = (p: PapelDeTeste, mais: Parameters<typeof frases>[2] = {}): string[] => frases(p.tipo, fichaDe(p), mais);
const sem = (p: PapelDeTeste, ...chaves: string[]): CampoLido[] => fichaDe(p).filter((c) => !chaves.includes(c.chave));
const FALTA_A_DATA = 'Falta a data que decide o prazo: sem ela, o papel fica em "Para conferir" e não avisa.';

describe('ao guardar: o que acontece, dito antes', () => {
  it('o auto de infração, antes, no dia e depois do último dia seguro', () => {
    const [entra, , nada] = doPapel(AUTO);
    expect([entra, nada]).toEqual(['Entra em Vencimentos. Só você e o C&O abrem.', 'Nada é pago nem respondido ao órgão.']);
    expect(doPapel(AUTO)[1]).toBe('O Mister avisa antes do último dia seguro.');
    expect(doPapel(AUTO, { hoje: '2026-12-31' })[1]).toBe('Hoje é o último dia seguro: o aviso do Mister já sai.');
    expect(doPapel(AUTO, { hoje: '2027-01-03' })[1]).toBe('O último dia seguro já passou: o aviso do Mister já sai.');
    expect(frases('auto_infracao', sem(AUTO, 'prazo'))).toEqual([entra, FALTA_A_DATA, nada]);
  });

  it('o contrato do aluguel diz o próximo lembrete, e só promete dia em que o aviso sai', () => {
    const aviso = (hoje: string, meses: 18 | 13 = 18): string => doPapel(ALUGUEL, { hoje, meses })[1];
    expect(doPapel(ALUGUEL)).toEqual([
      'As três datas entram em Vencimentos.',
      'O primeiro aviso sai 18 meses antes do fim: quarta, 30/12.',
      'O valor não muda a conta de todo mês. Só é comparado.',
    ]);
    expect(aviso(HOJE, 13)).toBe('O primeiro aviso sai 13 meses antes do fim: domingo, 30/05/2027.');
    expect(aviso('2027-01-05')).toBe('Faltam 18 meses para o fim: o aviso do Mister já sai.');
    expect(aviso('2027-01-14')).toBe('O próximo aviso sai 13 meses antes do fim: domingo, 30/05.');
    expect(aviso('2027-06-30')).toBe('A janela da renovação está aberta: o aviso do Mister já sai.');
    expect(aviso('2027-08-01')).toBe('O Mister avisa no último dia seguro: terça, 30/11.');
    // Com a janela fechada, o que falta é o fim do contrato.
    expect(aviso('2028-01-05')).toBe('O Mister avisa no último dia seguro: sábado, 01/04.');
    expect(frases('aluguel', sem(ALUGUEL, 'prazo'))).toEqual([FALTA_A_DATA, 'O valor não muda a conta de todo mês. Só é comparado.']);
  });

  it('o seguro lembra da parcela enquanto ela não passou', () => {
    expect(doPapel(SEGURO)).toEqual(['As datas entram em Vencimentos.', 'A parcela de 15/01/2027 não pode atrasar. Aqui nada é pago nem lançado.']);
    expect(doPapel(SEGURO, { hoje: '2027-01-15' })).toHaveLength(2);
    expect(doPapel(SEGURO, { hoje: '2027-01-16' })).toEqual(['As datas entram em Vencimentos.']);
    expect(frases('seguro', sem(SEGURO, 'vig', 'par'))).toEqual([FALTA_A_DATA]);
  });

  it('a conta: o valor fica para conferir, e o consumo só entra com o mês, os dias e a quantidade', () => {
    const valor = 'O valor fica para você conferir. Aqui nada é pago nem lançado.';
    expect(doPapel(LUZ)).toEqual([valor, 'O consumo entra no histórico da Loja Centro.']);
    expect(doPapel(LUZ, { loja: 'Bar do Zé' })[1]).toBe('O consumo entra no histórico de Bar do Zé.');
    for (const falta of ['mes', 'uso', 'dias']) expect(frases('conta_luz', sem(LUZ, falta))).toEqual([valor, 'Sem o mês, os dias medidos e o consumo, esta conta não entra no histórico.']);
    expect(frases('conta_luz', sem(LUZ, 'venc'))[0]).toBe(FALTA_A_DATA);
  });

  it('o comprovante do serviço, a convenção e o papel sem ficha', () => {
    expect(doPapel(PRAGAS)).toEqual(['A próxima visita entra em Vencimentos.', 'O papel fica guardado para mostrar ao fiscal.']);
    expect(frases('pragas', sem(PRAGAS, 'gar'))[0]).toBe(FALTA_A_DATA);
    expect(doPapel(CONVENCAO)).toEqual(['As datas entram em Vencimentos.', 'O Regem não muda salário nem a Escala: só mostra a cláusula.']);
    const alvara = (datas: Parameters<typeof aoGuardar>[0]['datas']) => aoGuardar({ tipo: 'alvara', campos: [], datas, hoje: HOJE, loja: 'Loja Centro', ajustes: { avisoAluguelMeses: 18 } });
    expect(alvara([{ chave: 'validade', nome: 'Validade', dia: '2027-03-01', conta: 'Escrito no papel', folgaDias: 60, diaSeguro: '2026-12-31', decide: true }])).toEqual([
      'Entra em Vencimentos.',
      'O Mister avisa no último dia seguro: quinta, 31/12.',
    ]);
    expect(alvara([])).toEqual(['Entra em Vencimentos.', 'Sem a data, ele fica guardado e não avisa.']);
  });

  it('o aditivo diz de quem ele fica junto e se as datas mudam', () => {
    const so = (p: PapelDeTeste, ...chaves: string[]): CampoLido[] => fichaDe(p).filter((c) => chaves.includes(c.chave));
    const aluguel = { aditivoDe: 'Contrato do aluguel' };
    expect(frases('aluguel', so(ALUGUEL, 'prazo'), aluguel)).toEqual([
      'Fica junto de "Contrato do aluguel", e as datas que valem passam a ser estas.',
      'O primeiro aviso sai 18 meses antes do fim: quarta, 30/12.',
      'O valor não muda a conta de todo mês. Só é comparado.',
    ]);
    expect(frases('aluguel', so(ALUGUEL, 'valor'), aluguel)[0]).toBe('Fica junto de "Contrato do aluguel". Sem uma data nova, as datas continuam as mesmas.');
    expect(frases('seguro', so(SEGURO, 'par'), { aditivoDe: 'Seguro' })).toEqual(['Fica junto de "Seguro": muda só a data da última parcela.', 'Aqui nada é pago nem lançado.']);
    expect(frases('convencao', so(CONVENCAO, 'vig'), { aditivoDe: 'Convenção coletiva' })).toEqual([
      'Fica junto de "Convenção coletiva", e as datas que valem passam a ser estas.',
      'O Regem não muda salário nem a Escala: só mostra a cláusula.',
    ]);
  });
});

describe('o que o papel guardado leva da ficha', () => {
  it('o número e quem emitiu, por tipo de papel', () => {
    const de = (p: PapelDeTeste) => numeroEOrgao(p.tipo, fichaDe(p));
    expect(de(AUTO)).toEqual({ numero: '0417/2026', orgao: 'Vigilância Sanitária' });
    expect(de(ALUGUEL)).toEqual({ numero: null, orgao: 'Monte Azul Imóveis Ltda.' });
    expect(de(SEGURO)).toEqual({ numero: '1.234.567', orgao: 'Seguradora Exemplo S.A.' });
    expect(de(LUZ)).toEqual({ numero: null, orgao: 'Distribuidora Exemplo de Energia S.A.' });
    expect(de(PRAGAS)).toEqual({ numero: null, orgao: 'Controle Exemplo Ltda.' });
    expect(de(CONVENCAO)).toEqual({ numero: null, orgao: null });
    expect(numeroEOrgao('alvara', [])).toEqual({ numero: null, orgao: null });
  });

  it('o dono do imóvel que é uma pessoa não vira "quem emitiu"', () => {
    const contrato: PapelDeTeste = { ...ALUGUEL, ficha: { ...ALUGUEL.ficha, partes: { ...(ALUGUEL.ficha.partes as object), quem: 'Fulana de Exemplo', pessoa: 'sim', trecho: 'Locadora: Fulana de Exemplo' } } };
    expect(numeroEOrgao('aluguel', fichaDe(contrato))).toEqual({ numero: null, orgao: null });
  });

  it('"na Loja Centro", "em Bar do Zé"', () => {
    expect(['Loja Centro', 'Filial Norte', 'Matriz', 'Bar do Zé', 'Lojas Exemplo'].map(naLoja)).toEqual(['na Loja Centro', 'na Filial Norte', 'na Matriz', 'em Bar do Zé', 'em Lojas Exemplo']);
  });
});

describe('a conta a conferir: proposta, nunca lançamento', () => {
  const conta = (p: PapelDeTeste, hoje = HOJE, campos = fichaDe(p)) => contaAConferir({ tipo: p.tipo, campos, hoje });

  it('a última parcela do seguro, até o dia dela', () => {
    const parcela = { descricao: 'Seguro da loja (Seguradora Exemplo S.A.), última parcela', valor: 214, vencimento: '2027-01-15', naoPodeAtrasar: true };
    expect(conta(SEGURO)).toEqual(parcela);
    expect(conta(SEGURO, '2027-01-15')).toEqual(parcela);
    expect(conta(SEGURO, '2027-01-16')).toBeNull();
    expect(conta(SEGURO, HOJE, sem(SEGURO, 'seg'))).toEqual({ ...parcela, descricao: 'Seguro da loja, última parcela' });
    expect(conta(SEGURO, HOJE, sem(SEGURO, 'par'))).toBeNull();
  });

  it('a conta de luz, água e gás; a vencida há mais de 30 dias é histórico', () => {
    const luz = { descricao: 'Conta de luz, dezembro de 2026', valor: 5284.3, vencimento: '2027-01-05', naoPodeAtrasar: false };
    expect(conta(LUZ)).toEqual(luz);
    expect(conta(LUZ, '2027-02-04')).toEqual(luz);
    expect(conta(LUZ, '2027-02-05')).toBeNull();
    expect(conta(LUZ, HOJE, sem(LUZ, 'mes', 'valor'))).toEqual({ ...luz, descricao: 'Conta de luz', valor: null });
    expect(contaAConferir({ tipo: 'conta_agua', campos: fichaDe(LUZ), hoje: HOJE })?.descricao).toBe('Conta de água, dezembro de 2026');
    expect(conta(LUZ, HOJE, sem(LUZ, 'venc'))).toBeNull();
  });

  it('dos outros papéis não sai conta nenhuma: nem a multa do auto, nem o aluguel', () => {
    for (const p of [AUTO, ALUGUEL, PRAGAS, CONVENCAO]) expect([p.tipo, conta(p)]).toEqual([p.tipo, null]);
  });
});
