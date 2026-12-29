import { canaisDoPrato, fraseDaRetirada, fraseDaVolta, religarLa, VERSAO_DA_LOJA_QUE_OBEDECE, type CanaisLigados, type CanalDoPrato, type OQueSeSabe } from './canais-do-prato';

// O QUE A TELA DIZ DE CADA CANAL, antes e depois de tirar o prato de venda. A regra que importa: nenhuma frase diz que saiu de um lugar em
// que o Regem não manda, ou de que ainda espera a resposta.

const LOJA: CanaisLigados = { servidoresVelhos: [], ifood: null, noventaENove: null, outros: [], totem: false, tv: false, lojasComTotem: [] };
const PRATO = { noIfood: true, na99: true, temCodigo: true };
const ver = (ligados: Partial<CanaisLigados>, resto: Partial<Omit<OQueSeSabe, 'ligados'>> = {}): CanalDoPrato[] =>
  canaisDoPrato({ ligados: { ...LOJA, ...ligados }, prato: PRATO, saiu: false, ...resto });
const doCanal = (l: CanalDoPrato[], canal: CanalDoPrato['canal']) => l.find((c) => c.canal === canal);

describe('o prato em cada canal', () => {
  it('a loja que só tem o balcão e o cardápio digital: sai na hora, e depois está fora', () => {
    expect(ver({})).toEqual([
      { canal: 'balcao', nome: 'Balcão e mesas', situacao: 'sai', frase: 'Sai na hora.' },
      { canal: 'cardapio', nome: 'Cardápio digital e robô do WhatsApp', situacao: 'sai', frase: 'Sai na hora.' },
    ]);
    expect(ver({}, { saiu: true }).map((c) => c.frase)).toEqual(['Fora de venda.', 'Fora de venda.']);
  });

  it('o servidor da loja que ainda não obedece à trava: o balcão pede que alguém avise, antes e depois', () => {
    for (const saiu of [false, true])
      expect(doCanal(ver({ servidoresVelhos: ['versão 1.30.24', 'versão 1.30.24', 'sem versão informada'] }, { saiu }), 'balcao')).toEqual({
        canal: 'balcao', nome: 'Balcão e mesas', situacao: 'falta',
        frase: `O servidor da loja (versão 1.30.24 e sem versão informada) só obedece a partir da versão ${VERSAO_DA_LOJA_QUE_OBEDECE}. Até atualizar, avise quem está no balcão.`,
      });
  });

  it.each([
    ['ifood', 'no iFood', 'no app do iFood', 'O iFood'],
    ['99food', 'na 99', 'no app da 99', 'A 99'],
  ] as const)('%s: só diz que está pausado quando o aplicativo confirmou', (canal, no, app, o) => {
    const daqui = (quem: 'regem' | 'la' | 'nao_sei', x: Partial<Omit<OQueSeSabe, 'ligados'>> = {}) =>
      doCanal(ver(canal === 'ifood' ? { ifood: quem } : { noventaENove: quem }, x), canal);
    const envio = (situacao: string, frase: string | null = null) => ({ saiu: true, envios: { ifood: { situacao, frase }, noventaENove: { situacao, frase } } });

    expect(daqui('regem')).toMatchObject({ situacao: 'sai', frase: 'O Regem pausa lá sozinho.' });
    expect(daqui('regem', { saiu: true })).toMatchObject({ situacao: 'caminho', frase: `Mandei pausar. ${o} ainda não respondeu.` });
    expect(daqui('regem', envio('na_fila'))).toMatchObject({ situacao: 'caminho' });
    expect(daqui('regem', envio('enviando', 'Não respondeu na última tentativa'))).toMatchObject({ situacao: 'caminho', frase: `Não respondeu na última tentativa. Com pressa, pause ${app}.` });
    expect(daqui('regem', envio('aplicado'))).toMatchObject({ situacao: 'sai', frase: `Pausado ${no}.` });
    expect(daqui('regem', envio('sem_mudanca'))).toMatchObject({ situacao: 'sai', frase: `Pausado ${no}.` });
    expect(daqui('regem', envio('nao_encontrado'))).toMatchObject({ situacao: 'falta', frase: `Não achei este prato ${no} pelo código. Pause ${app}.` });
    for (const recusa of ['recusado', 'parcial', 'desistiu', 'nao_enviado']) expect(daqui('regem', envio(recusa, 'Motivo.'))).toMatchObject({ situacao: 'falta', frase: `Motivo. Pause ${app}.` });

    // O que não depende da resposta: a ligação que o Regem não tem, a que não deu para ler, e o cadastro do prato.
    expect(daqui('la', { saiu: true })).toMatchObject({ situacao: 'falta', frase: `O Regem não pausa ${no} nesta loja. Se o prato estiver lá, pause ${app}.` });
    expect(daqui('nao_sei', { saiu: true })).toMatchObject({ situacao: 'falta' });
    expect(daqui('regem', { saiu: true, prato: { ...PRATO, temCodigo: false } })).toMatchObject({ situacao: 'falta', frase: `Sem o código PDV, o Regem não acha o prato ${no}. Pause ${app}.` });
    expect(daqui('regem', { saiu: true, prato: { noIfood: false, na99: false, temCodigo: true } })).toMatchObject({ situacao: 'sai', frase: `Pelo cadastro, este prato não está ${no}.` });
  });

  it('o canal que o Regem não pausa entra com o nome dele, e a tela manda pausar lá', () => {
    expect(doCanal(ver({ outros: ['anotaai'] }, { saiu: true }), 'outro')).toMatchObject({ situacao: 'falta', frase: expect.stringContaining('O Regem não pausa lá.') });
  });

  it('o totem: avisado na hora; sem confirmar, em até 5 minutos; sem conseguir ler, não diz que não tem', () => {
    const t = (totem: boolean | null, x: Partial<Omit<OQueSeSabe, 'ligados'>> = {}) => doCanal(ver({ totem }, x), 'totem');
    expect(t(false)).toBeUndefined();
    expect(t(true)).toMatchObject({ situacao: 'sai', frase: 'O Regem avisa o totem na hora.' });
    expect(t(true, { saiu: true, totem: { publicado: true, frase: '', semConexao: false } })).toMatchObject({ situacao: 'sai', frase: 'Fora de venda.' });
    expect(t(true, { saiu: true, totem: { publicado: false, frase: '', semConexao: false } })).toMatchObject({ situacao: 'caminho' });
    expect(t(null, { saiu: true })).toMatchObject({ situacao: 'caminho', frase: expect.stringContaining('Não consegui conferir se a loja tem totem.') });
    expect(doCanal(ver({ tv: true }), 'tv')).toMatchObject({ situacao: 'sai', frase: 'Aparece esgotado.' });
    expect(doCanal(ver({ tv: null }), 'tv')).toBeUndefined();
  });
});

describe('as frases do resultado', () => {
  it('nunca diz que saiu de tudo enquanto falta um canal', () => {
    expect(fraseDaRetirada(ver({ ifood: 'regem' }, { saiu: true, envios: { ifood: { situacao: 'aplicado', frase: null }, noventaENove: null } }), 2)).toBe(
      'Fora de venda em todos os canais da loja. 2 pedidos em aberto levam este prato.',
    );
    expect(fraseDaRetirada(ver({ ifood: 'la', outros: ['anotaai'] }, { saiu: true }), 1)).toMatch(/^Fora de venda onde o Regem controla\. Falta você ver: iFood e .+\. 1 pedido em aberto leva este prato\.$/);
  });

  it('o que ainda espera a resposta não conta como feito', () => {
    expect(fraseDaRetirada(ver({ ifood: 'regem' }, { saiu: true }), 0)).toBe('Fora de venda no que o Regem controla na hora. Falta confirmar: iFood.');
    expect(fraseDaRetirada(ver({ ifood: 'regem', noventaENove: 'la' }, { saiu: true }), 0)).toBe('Fora de venda onde o Regem controla. Falta você ver: 99. Falta confirmar: iFood.');
  });

  it('a volta conta o que voltou, o que voltou esgotado, o combo que fica e o que se religa no aplicativo', () => {
    const base = { nome: 'Costela na brasa', combos: [], esgotados: [], ficam: [], la: [] };
    expect(fraseDaVolta(base)).toBe('Costela na brasa voltou à venda.');
    expect(fraseDaVolta({ ...base, combos: ['Combo da casa'], esgotados: ['Costela na brasa'], ficam: [{ nome: 'Combo família', por: 'Picanha' }], la: ['iFood'] })).toBe(
      'Costela na brasa voltou à venda. Voltou junto: Combo da casa. Costela na brasa: falta insumo no estoque, e aparece esgotado até a entrada. ' +
        'Combo família segue fora: leva Picanha. Se você pausou em iFood, religue por lá.',
    );
    // Do balcão não se religa nada à mão: quem falta lá é o servidor antigo.
    expect(religarLa(ver({ servidoresVelhos: ['versão 1.30.24'], noventaENove: 'la' }))).toEqual(['99']);
  });
});
