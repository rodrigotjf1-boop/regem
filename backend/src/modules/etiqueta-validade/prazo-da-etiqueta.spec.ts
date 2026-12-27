import { doPrototipoDaSeguranca, semMarcas } from '../../common/prototipo-da-seguranca.teste-spec';
import { citarNorma, numeroDaRegra } from '../cozinha/regras-da-cozinha';
import {
  avisoAoImprimir,
  conferirPrazo,
  etiquetaGravada,
  etiquetaParaGravar,
  faixaDaEtiqueta,
  fontesDosPrazos,
  limiteDaEtiqueta,
  linhaDoPrazo,
  OPCOES_DE_TIPO,
  type PrazoConferido,
  prazoPedeAtencao,
  sugerirTipo,
  textoDoMaximo,
  textoDoPrazo,
  type TipoDeComida,
  TIPOS_DE_COMIDA,
} from './prazo-da-etiqueta';

// O PRAZO DA ETIQUETA CONTRA O MÁXIMO DO ESTADO (SA-7). O script do protótipo roda aqui dentro: as mesmas etiquetas têm de dar o mesmo
// tipo, o mesmo máximo e a mesma contagem nas duas lojas.

const DO_DESENHO: Record<string, TipoDeComida> = { pronto: 'pronta', maionese: 'maionese', moida: 'moida', verdura: 'verdura', doce: 'doce' };
const UF = { centro: 'RJ', norte: 'SP' } as const;
const DEPOIS = '2027-02-01';
const conferir = (dias: number | null, tipo: TipoDeComida | null, uf: string | null, hoje: string, extra: Partial<Parameters<typeof conferirPrazo>[0]> = {}) =>
  conferirPrazo({ dias, uso: 'fechado', etiqueta: { tipo, fabricante: { fechado: null, aberto: null } }, uf, hoje, ...extra });

describe('as sete etiquetas do protótipo', () => {
  const P = doPrototipoDaSeguranca();
  const conferidas = (loja: 'centro' | 'norte', hoje: string) => P.etiquetas.map(([, dias, tipo]) => conferir(dias, DO_DESENHO[tipo], UF[loja], hoje));

  it('o nome sugere o tipo que o desenho escolheu (a comida pronta é a que não lembra nenhum outro)', () => {
    expect(P.etiquetas).toHaveLength(7);
    for (const [nome, , tipo] of P.etiquetas) expect([nome, sugerirTipo(nome) ?? 'pronta']).toEqual([nome, DO_DESENHO[tipo]]);
  });

  it('o máximo de cada tipo é o do desenho, nas duas lojas', () => {
    for (const loja of ['centro', 'norte'] as const)
      for (const [nome, , tipo] of P.etiquetas) expect([loja, nome, limiteDaEtiqueta(DO_DESENHO[tipo], UF[loja], DEPOIS)!.dias]).toEqual([loja, nome, P.maxE(tipo, loja)]);
  });

  it('a mesma contagem: nenhuma no Rio; em São Paulo, 5 de 7 passam quando a regra começar, e a tela já avisa hoje', () => {
    const passam = (cs: PrazoConferido[]) => P.etiquetas.filter((_, i) => prazoPedeAtencao(cs[i])).map((e) => e[0]);
    expect(passam(conferidas('centro', P.hoje))).toEqual(P.acima('centro').map((e) => e[0]));
    expect(passam(conferidas('norte', DEPOIS))).toEqual(P.acima('norte').map((e) => e[0]));
    expect(passam(conferidas('norte', P.hoje))).toEqual(P.acima('norte').map((e) => e[0]));
    expect(conferidas('norte', DEPOIS).filter((c) => c.situacao === 'passou')).toHaveLength(5);
    expect(conferidas('norte', P.hoje).filter((c) => c.situacao === 'vai_passar')).toHaveLength(5);
  });

  it('a faixa e as linhas dizem o que o desenho diz', () => {
    // O desenho cita a fonte do plano entre os textos ("AE-25"): aqui a fonte vai à parte.
    const desenho = (loja: 'centro' | 'norte') => semMarcas(P.tela(loja).etiqueta);
    expect(desenho('centro')).toContain(`As 7 estão dentro do prazo nacional, de até 5 dias`);
    expect(faixaDaEtiqueta(conferidas('centro', P.hoje), 'RJ', P.hoje)).toEqual({ tom: 'ok', texto: 'As 7 estão dentro do prazo nacional, de até 5 dias.', aviso: null });
    expect(desenho('norte')).toContain('5 de 7 saem com prazo maior do que São Paulo deixa.');
    expect(faixaDaEtiqueta(conferidas('norte', DEPOIS), 'SP', DEPOIS)).toEqual({ tom: 'atencao', texto: '5 de 7 saem com prazo maior do que São Paulo deixa.', aviso: null });
    expect(textoDoPrazo(conferir(5, 'pronta', 'SP', DEPOIS))).toBe('Hoje, 5 dias. O máximo é 3.');
    expect(desenho('norte')).toContain('Hoje, 5 dias. O máximo é 3');
    expect(conferir(5, 'pronta', 'SP', DEPOIS).mudarPara).toBe(3);
  });

  it('antes de 01/02/2027, São Paulo compara com o prazo nacional, avisa o que passa a não caber e diz qual regra não está aqui', () => {
    const f = faixaDaEtiqueta(conferidas('norte', P.hoje), 'SP', P.hoje);
    expect(f.texto).toBe('5 de 7 passam do prazo de São Paulo a partir de 01/02.');
    expect(f.aviso).toBe('A regra de São Paulo que vale até 31/01/2027 (Portaria CVS 5/2013) não está aqui. Até lá, comparei com o prazo nacional e com a regra nova.');
    const arroz = conferir(5, 'pronta', 'SP', P.hoje);
    expect(textoDoPrazo(arroz)).toBe('Hoje, 5 dias. O máximo será 3, a partir de 01/02.');
    expect(arroz.mudarPara).toBe(3);
    // Sete dias não cabem nem hoje: o toque já leva ao que vai valer, para não pedir duas trocas.
    const sete = conferir(7, 'pronta', 'SP', P.hoje);
    expect([sete.situacao, sete.mudarPara, textoDoPrazo(sete)]).toEqual(['passou', 3, 'Hoje, 7 dias. O máximo é 5.']);
    expect(faixaDaEtiqueta([sete, arroz], 'SP', P.hoje).texto).toBe('1 de 2 sai com prazo maior do que o prazo nacional, de até 5 dias. Outra 1 passa do prazo de São Paulo a partir de 01/02.');
  });

  it('o diálogo: o máximo com a temperatura, e a verdura a 5 °C', () => {
    expect(textoDoMaximo(conferir(5, 'pronta', 'SP', DEPOIS))).toBe('O máximo em São Paulo, a até 4 °C');
    expect(textoDoMaximo(conferir(5, 'verdura', 'SP', DEPOIS))).toBe('O máximo em São Paulo, a até 5 °C');
    expect(textoDoMaximo(conferir(5, 'pronta', 'SP', P.hoje))).toBe('O máximo em São Paulo, a até 4 °C, a partir de 01/02/2027');
    expect(textoDoMaximo(conferir(8, 'pronta', 'RJ', P.hoje))).toBe('O máximo nacional, a até 4 °C');
    expect(textoDoMaximo(conferir(3, 'pronta', 'RJ', P.hoje))).toBeNull();
  });
});

describe('o que não é da regra', () => {
  it('sem o tipo escolhido, compara com a comida pronta e diz isso', () => {
    const c = conferir(4, null, 'SP', DEPOIS);
    expect([c.tipo, c.presumido, c.situacao]).toEqual(['pronta', true, 'passou']);
    expect(textoDoPrazo(c)).toBe('Hoje, 4 dias. O máximo é 3. Comparei com comida pronta, porque o tipo não foi escolhido.');
    expect(avisoAoImprimir(c)).toBe('Esta etiqueta sai com 4 dias. O máximo de São Paulo para comida pronta é de 3 dias. O tipo da comida não foi escolhido: comparei com comida pronta.');
  });

  it('"o prazo é do fabricante" vale para o número daquela hora, e só para aquele uso; mudou o número, a pergunta volta', () => {
    const etiqueta = { tipo: 'pronta' as const, fabricante: { fechado: 10, aberto: null } };
    const c = (dias: number, uso: 'fechado' | 'aberto') => conferirPrazo({ dias, uso, etiqueta, uf: 'SP', hoje: DEPOIS });
    expect([c(10, 'fechado').situacao, c(12, 'fechado').situacao, c(10, 'aberto').situacao]).toEqual(['fabricante', 'passou', 'passou']);
    expect(textoDoPrazo(c(10, 'fechado'))).toBe('Hoje, 10 dias. É o prazo do fabricante.');
    expect(avisoAoImprimir(c(10, 'fechado'))).toBeNull();
  });

  it('o comprado pronto, fechado, segue o fabricante; depois de aberto, entra na conta', () => {
    expect(conferir(180, null, 'SP', DEPOIS, { compradoPronto: true }).situacao).toBe('fabricante');
    expect(conferir(10, null, 'SP', DEPOIS, { compradoPronto: true, uso: 'aberto' }).situacao).toBe('passou');
  });

  it('o congelado: 90 dias em São Paulo; a regra nacional não diz, e o Regem não inventa', () => {
    expect(conferir(60, 'congelado', 'SP', DEPOIS).situacao).toBe('dentro');
    expect(conferir(120, 'congelado', 'SP', DEPOIS)).toMatchObject({ situacao: 'passou', mudarPara: 90 });
    const rj = conferir(120, 'congelado', 'RJ', DEPOIS);
    expect([rj.situacao, rj.mudarPara, textoDoPrazo(rj)]).toEqual(['sem_limite', null, 'Hoje, 120 dias. A regra nacional não diz o prazo do congelado: siga o do fabricante.']);
    expect(textoDoMaximo(conferir(120, 'congelado', 'SP', DEPOIS))).toBe('O máximo em São Paulo');
  });

  it('o peixe cozido tem 1 dia em São Paulo, e o cru, 3: por isso são tipos próprios', () => {
    expect([limiteDaEtiqueta('peixe', 'SP', DEPOIS)!.dias, limiteDaEtiqueta('peixe_cru', 'SP', DEPOIS)!.dias, limiteDaEtiqueta('peixe', 'RJ', DEPOIS)!.dias]).toEqual([1, 3, 5]);
    expect(limiteDaEtiqueta('peixe', 'SP', DEPOIS)!.graus).toBe(2);
    expect(textoDoPrazo(conferir(2, 'peixe', 'SP', DEPOIS))).toBe('Hoje, 2 dias. O máximo é 1.');
  });

  it('a loja sem estado conhecido compara com o nacional e diz que não sabe', () => {
    const cs = [conferir(5, 'pronta', null, DEPOIS), conferir(8, 'pronta', null, DEPOIS)];
    expect(cs.map((c) => c.situacao)).toEqual(['dentro', 'passou']);
    expect(faixaDaEtiqueta(cs, null, DEPOIS)).toEqual({
      tom: 'atencao',
      texto: '1 de 2 sai com prazo maior do que o prazo nacional, de até 5 dias.',
      aviso: 'Não sei o estado desta loja. Comparei com o prazo nacional.',
    });
    expect(faixaDaEtiqueta([conferir(null, null, null, DEPOIS)], null, DEPOIS).texto).toBe('Nenhum prazo cadastrado para conferir.');
  });

  it('sem prazo cadastrado não há o que comparar; zero dia é prazo', () => {
    expect(conferir(null, null, 'SP', DEPOIS).situacao).toBe('sem_prazo');
    expect(conferir(0, null, 'SP', DEPOIS).situacao).toBe('dentro');
  });
});

describe('a linha da tela', () => {
  const linha = (nome: string, dias: number, tipo: TipoDeComida | null, uf: string | null, hoje: string, extra: Partial<Parameters<typeof conferirPrazo>[0]> = {}) =>
    linhaDoPrazo(nome, { dias, uso: 'fechado', etiqueta: { tipo, fabricante: { fechado: null, aberto: null } }, uf, hoje, ...extra }).linha;

  it('traz tudo em texto: o prazo, o máximo com a temperatura, a troca, o aviso e a fonte', () => {
    expect(linha('Arroz cozido', 5, 'pronta', 'SP', DEPOIS)).toEqual({
      uso: 'fechado',
      dias: 5,
      situacao: 'passou',
      pedeAtencao: true,
      tipo: 'pronta',
      sugestao: null,
      texto: 'Hoje, 5 dias. O máximo é 3.',
      mudarPara: 3,
      maximo: 'O máximo em São Paulo, a até 4 °C',
      aviso: 'Esta etiqueta sai com 5 dias. O máximo de São Paulo para comida pronta é de 3 dias.',
      regra: 'Portaria CVS 3/2026, de São Paulo, art. 44, II, página 13',
      doFabricante: null,
    });
    const dentro = linha('Arroz cozido', 5, 'pronta', 'RJ', DEPOIS);
    expect([dentro.pedeAtencao, dentro.mudarPara, dentro.maximo, dentro.aviso, dentro.regra]).toEqual([false, null, null, null, 'RDC 216/2004, da Anvisa, item 4.8.17']);
  });

  it('enquanto ninguém escolhe o tipo, diz o que o nome lembra e quanto seria', () => {
    const maionese = linha('Maionese da casa', 3, null, 'SP', DEPOIS);
    expect([maionese.situacao, maionese.sugestao]).toEqual(['dentro', { tipo: 'maionese', texto: 'Parece maionese da casa. Nesse tipo, o máximo é 2.', passa: true }]);
    // Antes de a regra começar, o que vem.
    // Por que a data é a do fabricante: só o que uma pessoa disse pode ser desfeito na tela.
    const dito = { tipo: null, fabricante: { fechado: 30, aberto: null } };
    expect([
      linha('Cheddar fatiado', 30, null, 'SP', DEPOIS, { compradoPronto: true }).doFabricante,
      linha('Cheddar fatiado', 30, null, 'SP', DEPOIS, { etiqueta: dito }).doFabricante,
      linha('Cheddar fatiado', 30, null, 'SP', DEPOIS, { compradoPronto: true, uso: 'aberto' }).doFabricante,
    ]).toEqual(['comprado_pronto', 'dito', null]);
    expect(linha('Maionese da casa', 3, null, 'SP', '2027-01-19').sugestao).toEqual({ tipo: 'maionese', texto: 'Parece maionese da casa. Nesse tipo, o máximo será 2, a partir de 01/02.', passa: true });
    // O congelado guardado como comida pronta: a troca para 3 dias seria errada, e a sugestão diz por quê.
    const gelo = linha('Hambúrguer congelado', 60, null, 'SP', DEPOIS);
    expect([gelo.mudarPara, gelo.sugestao]).toEqual([3, { tipo: 'congelado', texto: 'Parece congelado. Nesse tipo, o máximo é 90.', passa: false }]);
    expect(linha('Hambúrguer congelado', 60, null, 'RJ', DEPOIS).sugestao).toEqual({ tipo: 'congelado', texto: 'Parece congelado. Nesse tipo, siga o prazo do fabricante.', passa: false });
    // O mesmo máximo nos dois tipos: só a pergunta.
    expect(linha('Alface higienizada', 3, null, 'SP', DEPOIS).sugestao).toEqual({ tipo: 'verdura', texto: 'Parece verdura, fruta ou suco.', passa: false });
    // Quem já escolheu, quem é comida pronta mesmo e quem segue o fabricante não recebem sugestão.
    expect(linha('Maionese da casa', 3, 'pronta', 'SP', DEPOIS).sugestao).toBeNull();
    expect(linha('Arroz cozido', 5, null, 'SP', DEPOIS).sugestao).toBeNull();
    expect(linha('Maionese pronta', 90, null, 'SP', DEPOIS, { compradoPronto: true })).toMatchObject({ situacao: 'fabricante', sugestao: null, pedeAtencao: false, regra: null, texto: 'Hoje, 90 dias. É o prazo do fabricante.' });
  });

  it('as fontes citadas são as dos números com que se comparou, a de hoje e a que vem', () => {
    const c = (dias: number | null, tipo: TipoDeComida, uf: string, hoje: string) => conferir(dias, tipo, uf, hoje);
    expect(fontesDosPrazos([c(5, 'pronta', 'SP', '2027-01-19'), c(null, 'pronta', 'SP', '2027-01-19')])).toEqual([
      'RDC 216/2004, da Anvisa, item 4.8.17',
      'Portaria CVS 3/2026, de São Paulo, art. 44, II, página 13',
    ]);
    expect(fontesDosPrazos([c(60, 'congelado', 'RJ', DEPOIS)])).toEqual([]);
  });

  it('só vai para a coluna o que alguém disse', () => {
    const nada = { tipo: null, fabricante: { fechado: null, aberto: null } };
    expect(etiquetaParaGravar(nada)).toBeNull();
    expect(etiquetaParaGravar({ ...nada, tipo: 'doce' })).toEqual({ ...nada, tipo: 'doce' });
    expect(etiquetaGravada(etiquetaParaGravar({ tipo: null, fabricante: { fechado: 0, aberto: null } }))).toEqual({ tipo: null, fabricante: { fechado: 0, aberto: null } });
  });
});

describe('a leitura e as fontes', () => {
  it('o que está gravado fora da forma conta como nada', () => {
    const nada = { tipo: null, fabricante: { fechado: null, aberto: null } };
    for (const v of [null, undefined, 'x', [], { tipo: 'sopa' }, { fabricante: { fechado: 'dez', aberto: 2.5 } }, { fabricante: 3 }]) expect(etiquetaGravada(v)).toEqual(nada);
    expect(etiquetaGravada({ tipo: 'doce', fabricante: { fechado: 7 } })).toEqual({ tipo: 'doce', fabricante: { fechado: 7, aberto: null } });
  });

  it('todo tipo tem nome, exemplo e um máximo com a fonte em São Paulo', () => {
    expect(OPCOES_DE_TIPO.map((o) => o.id)).toEqual([...TIPOS_DE_COMIDA]);
    for (const t of TIPOS_DE_COMIDA) expect([t, limiteDaEtiqueta(t, 'SP', DEPOIS)!.fonte]).toEqual([t, `Portaria CVS 3/2026, de São Paulo, art. 44, ${t === 'congelado' ? 'I' : 'II'}, página 13`]);
    expect(limiteDaEtiqueta('pronta', 'RJ', DEPOIS)!.fonte).toBe('RDC 216/2004, da Anvisa, item 4.8.17');
    expect(citarNorma(numeroDaRegra('avisar_cru', 'SP', DEPOIS)!)).toBe('Portaria CVS 3/2026, de São Paulo, art. 65, II, página 16');
  });

  it('a sugestão do tipo pelo nome', () => {
    const casos: Record<string, TipoDeComida | null> = {
      'Hambúrguer artesanal 150 g': 'moida',
      'Hambúrguer congelado': 'congelado',
      'Pão de hambúrguer': null,
      'Molho de tomate': null,
      'Molho tártaro': 'maionese',
      'Salada de maionese': 'maionese',
      'Tomate fatiado': 'verdura',
      'Batata doce assada': null,
      'Salmão cru em cubos': 'peixe_cru',
      'Sashimi de atum': 'peixe_cru',
      'Moqueca de peixe': 'peixe',
      'Suco de laranja': 'verdura',
      'Pudim de leite': 'doce',
      'Bolo de cenoura': 'doce',
      'Bolo de batata doce': 'doce',
      // A palavra é de sobremesa, e a comida é salgada.
      'Bolo de carne': null,
      'Bolo de batata com queijo': null,
      'Bolo salgado de festa': null,
      'Bolo de carne moída': 'moida',
      'Bolo de bacalhau': 'peixe',
      'Mousse de salmão': 'peixe',
      'Mousse de maracujá': 'doce',
      'Frango desfiado': null,
      'Espetinho de carne': 'moida',
      '': null,
    };
    for (const [nome, tipo] of Object.entries(casos)) expect([nome, sugerirTipo(nome)]).toEqual([nome, tipo]);
  });
});
