import { aparelhoDoDesenho, CAIU, casoCom, comOEstadoEm, lojaEm, O_NUMERO, passo, PEDIDO, relogio, VOLTOU } from './caso.teste-spec';
import type { QuedaLida } from './casos.leitura';
import { FOI_QUEDA_DE_LUZ, oQueSeViu, POR_QUE_PERGUNTO, QUEDAS_NA_TELA, quedaDita, telaDaLuz, telaDoCasoNovo } from './luz.tela';

const HOJE = '2027-01-27';
const loja = lojaEm(HOJE);
const MIN = 60_000;
const queda = (mais: Partial<QuedaLida> = {}): QuedaLida => ({ ...casoCom().queda, resposta: null, versao: 1, ...mais });

describe('a pergunta da queda', () => {
  it('diz o que se viu, e pergunta: nunca afirma que foi a luz', () => {
    const [p] = telaDaLuz({ lojas: [loja], perguntas: [{ queda: queda(), loja }], casos: [], aparelhos: [aparelhoDoDesenho(), aparelhoDoDesenho('frita', { emUso: false }), aparelhoDoDesenho('molhos', { lojaId: 'norte' })] }).perguntas;
    expect(p).toMatchObject({
      titulo: 'Foi queda de luz? Algum aparelho não ligou de novo?',
      texto: 'O servidor da loja ficou sem sinal: terça, 26/01, das 21:32 às 21:51.',
      dica: 'A internet que cai também tira o servidor do ar. Por isso eu pergunto.',
      loja: null,
      // Só os que estão em uso, e só os da loja da queda.
      aparelhos: [{ id: 'batata', nome: 'Freezer da batata' }],
    });
    for (const t of [FOI_QUEDA_DE_LUZ, POR_QUE_PERGUNTO, p.texto]) expect(t).not.toMatch(/^A luz caiu|houve queda|caiu a luz|queda confirmada/i);
  });

  it('a que atravessa a meia-noite diz os dois dias; a que não voltou, desde quando', () => {
    expect(quedaDita({ caiuEm: relogio.instante('2027-01-26', '23:40'), voltouEm: relogio.instante('2027-01-27', '00:15') }, loja)).toBe('terça, 26/01, das 23:40 às 00:15 de quarta, 27/01');
    expect(oQueSeViu({ caiuEm: CAIU, voltouEm: null }, loja)).toBe('O servidor da loja está sem sinal desde terça, 26/01, às 21:32.');
  });

  it('com duas lojas, cada pergunta diz a sua; e a tela diz se a pergunta está ligada em alguma', () => {
    const norte = lojaEm(HOJE, { id: 'norte', nome: 'Loja Norte', nuvem: { ...loja.nuvem, perguntaQueda: false } });
    const t = telaDaLuz({ lojas: [loja, norte], perguntas: [{ queda: queda(), loja }], casos: [], aparelhos: [] });
    expect([t.perguntas[0].loja, t.pergunta]).toEqual(['Loja Centro', true]);
    expect(telaDaLuz({ lojas: [norte], perguntas: [], casos: [], aparelhos: [] })).toMatchObject({ perguntas: [], casos: [], encerrados: [], pergunta: false });
  });
});

describe('a lista dos casos', () => {
  it('os abertos com o que se espera; os encerrados à parte', () => {
    const aberto = comOEstadoEm('2027-01-28', casoCom([PEDIDO, O_NUMERO]));
    const fim = comOEstadoEm('2027-01-28', casoCom([passo('fim', '2027-01-28', { como: 'engano' })], { id: 'outro' }));
    const t = telaDaLuz({ lojas: [aberto.loja], perguntas: [], casos: [aberto, fim], aparelhos: [] });
    expect(t.casos).toEqual([
      {
        id: 'caso',
        aparelhoId: 'batata',
        titulo: 'Freezer da batata',
        loja: null,
        momento: 'vistoria',
        selo: 'Esperando a vistoria',
        tom: 'info',
        linha: 'Eles têm até quinta, 28/01 para vir olhar',
        queda: 'Queda de terça, 26/01, das 21:32 às 21:51',
      },
    ]);
    expect(t.encerrados.map((c) => [c.id, c.linha])).toEqual([['outro', 'Foi aberto por engano, em quinta, 28/01']]);
  });
});

describe('o caso novo, pela ficha do aparelho', () => {
  const novo = (mais: Partial<Parameters<typeof telaDoCasoNovo>[0]> = {}) => telaDoCasoNovo({ aparelho: aparelhoDoDesenho(), loja, lojas: [loja], quedas: [], vigia: [], aberto: null, instalacao: null, ...mais });

  it('oferece as quedas que o servidor mostrou e as que o vigia anotou, sem repetir a mesma', () => {
    const t = novo({
      quedas: [{ id: 'q1', caiuEm: CAIU, voltouEm: VOLTOU }],
      vigia: [
        { caiuEm: CAIU + 40_000, voltouEm: VOLTOU + MIN },
        { caiuEm: relogio.instante('2027-01-20', '19:05'), voltouEm: null },
      ],
    });
    expect(t.quedas).toEqual([
      { id: 'q1', texto: 'Terça, 26/01, das 21:32 às 21:51', caiuDia: '2027-01-26', caiuHora: '21:32', voltouDia: '2027-01-26', voltouHora: '21:51' },
      { id: null, texto: 'Quarta, 20/01, às 19:05', caiuDia: '2027-01-20', caiuHora: '19:05', voltouDia: null, voltouHora: null },
    ]);
    const muitas = Array.from({ length: 9 }, (_, i) => ({ caiuEm: CAIU - i * 86_400_000, voltouEm: null }));
    expect(novo({ vigia: muitas }).quedas).toHaveLength(QUEDAS_NA_TELA);
  });

  it('o que gela guarda comida; o ar-condicionado, não; e o número da instalação da última vez já vem', () => {
    expect((['frio', 'gelo', 'balcao_frio', 'quente', 'ar', 'fritadeira'] as const).map((tipo) => novo({ aparelho: aparelhoDoDesenho('batata', { tipo }) }).guardaComida)).toEqual([true, true, true, false, false, false]);
    expect(novo({ instalacao: '0012345' }).instalacao).toBe('0012345');
  });

  it('com um caso aberto do mesmo aparelho, a tela o oferece antes', () => {
    expect(novo().aberto).toBeNull();
    expect(novo({ aberto: comOEstadoEm(HOJE, casoCom([PEDIDO])) }).aberto).toEqual({ id: 'caso', texto: 'Já há um caso aberto deste aparelho, da queda de terça, 26/01, das 21:32 às 21:51.' });
  });

  it('diz se o aparelho já está anotado como parado', () => {
    const parado = novo({ aparelho: aparelhoDoDesenho('batata', { ultimaParada: { tipo: 'parou', dia: '2027-01-26' } }) });
    expect([parado.aparelho.parado, novo().aparelho.parado]).toEqual([true, false]);
  });
});
