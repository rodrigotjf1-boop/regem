import { avisoDoAcidente, O_PRAZO_NAO_SE_DESLIGA, type AvisoDoAcidente } from './aviso-do-acidente';
import { em, NADA, oCaso, papel, type Muda } from './caso-do-desenho.teste-spec';
import { HOJE_DO_DESENHO } from './equipe-do-desenho.teste-spec';
import { CASO_DO_DESENHO } from './loja-do-desenho.teste-spec';
import { DIZ_QUEM_ESTA_APTO, naoCabeNaFicha } from './so-datas';

// O QUE O AVISO DO PRAZO DO ACIDENTE DIZ, e quando ele pede outra mensagem. O caso é o do desenho: segunda, 22/02, com o prazo na terça.

const DIA = CASO_DO_DESENHO.dia;
const HOJE = HOJE_DO_DESENHO;
const NA_HORA: Muda = { hoje: DIA, caso: { ...NADA, hora: null } };
const lidos: string[] = [];
const avisa = (muda: Muda = {}, hora = '09:00', gerenteVe = true): AvisoDoAcidente => {
  const a = avisoDoAcidente(oCaso(muda).x, gerenteVe, em(muda.hoje ?? HOJE, hora));
  lidos.push(a.titulo, a.detalhe);
  return a;
};
const diz = (muda: Muda = {}, hora?: string): string[] => (({ titulo, detalhe }) => [titulo, ...detalhe.split('\n\n')])(avisa(muda, hora));
const AQUI = 'em Pessoas › Saúde e segurança, na parte Acidentes.';

describe('o que ele diz', () => {
  it('na hora: o 192 primeiro, até quando comunicar e o que ainda falta dizer', () => {
    expect(diz(NA_HORA, '21:55')).toEqual([
      'Loja Centro · alguém se machucou hoje: comunicar até amanhã, terça, 23/02',
      'Se a pessoa precisar de ajuda agora, ligue 192.',
      'Precisa comunicar mesmo que a pessoa não fique fora, e quem envia é o contador. Ainda falta dizer a hora, onde foi, o que a pessoa fazia e quem viu.',
      `Responda e mande ${AQUI}`,
    ]);
    // Já respondido, no mesmo dia: a pessoa já foi cuidada.
    expect(diz({ hoje: DIA }, '22:10').slice(1)).toEqual([
      'Precisa comunicar mesmo que a pessoa não fique fora, e quem envia é o contador. Está tudo escrito para ele.', `Confira e mande, com o seu PIN, ${AQUI}`,
    ]);
    // Na sexta à noite o prazo é o sábado; na véspera de um feriado, o dia seguinte a ele.
    expect(diz({ hoje: '2027-02-26', caso: { dia: '2027-02-26' } }, '22:00')[0]).toBe('Loja Centro · alguém se machucou hoje: comunicar até amanhã, sábado, 27/02');
    expect(diz({ hoje: DIA, lido: { prazos: { ...oCaso().x.prazos, comunicar: '2027-02-24' } } })[0]).toBe('Loja Centro · alguém se machucou hoje: comunicar até quarta, 24/02');
  });

  it('no último dia, com o texto escrito, saindo ou que não saiu', () => {
    const falta = (situacao?: 'saindo' | 'nao_saiu') => diz({ papeis: situacao ? [papel({ situacao, mandadoEm: null, frase: 'O e-mail está saindo.' })] : [] });
    expect(falta()[0]).toBe('Loja Centro · alguém se machucou ontem: comunicar até hoje, terça, 23/02');
    expect([falta(), falta('saindo'), falta('nao_saiu')].map(([, regra, fazer]) => [regra.split('. ')[1] ?? regra.split('contador. ')[1], fazer])).toEqual([
      ['Está tudo escrito para ele.', `Confira e mande, com o seu PIN, ${AQUI}`],
      ['O texto está saindo para ele.', `Acompanhe ${AQUI}`],
      ['O texto não saiu para ele.', `Veja por quê e mande de novo ${AQUI}`],
    ]);
  });

  it('com o contador, o que falta é o número; depois do prazo, comunicar mesmo assim', () => {
    const numero = `Cobre o contador, e anote o número ${AQUI}`;
    expect(diz({ papeis: [papel()] }, '17:00')).toEqual([
      'Loja Centro · alguém se machucou ontem: falta o número da comunicação',
      'O texto chegou ao contador às 10:20, e o número da comunicação ainda não voltou. O caso só acaba com ele.', numero,
    ]);
    expect(diz({ hoje: '2027-02-24', papeis: [papel()] })).toEqual([
      'Loja Centro · alguém se machucou na segunda, 22/02, e o prazo de comunicar passou ontem',
      'O texto chegou ao contador ontem, às 10:20, e o número da comunicação ainda não voltou. O caso só acaba com ele.', numero,
    ]);
    expect(diz({ hoje: '2027-02-24' })).toEqual([
      'Loja Centro · alguém se machucou na segunda, 22/02, e o prazo de comunicar passou ontem',
      'Comunique mesmo assim, e hoje. Quem envia é o contador. Está tudo escrito para ele.', `Confira e mande, com o seu PIN, ${AQUI}`,
    ]);
    // O papel cancelado não vale como entregue.
    expect(diz({ caso: { mandadoEm: null }, papeis: [papel({ parado: 'desfeito' })] })[0]).toContain('comunicar até hoje');
  });

  it('nunca o nome, o que a pessoa teve ou que foi comunicado', () => {
    expect(lidos.length).toBeGreaterThan(16);
    expect(lidos.filter((t) => /Bia|Téo|foi comunicado|comunicado em/i.test(t) || naoCabeNaFicha(t) || DIZ_QUEM_ESTA_APTO.test(t))).toEqual([]);
  });
});

describe('quando ele pede outra mensagem', () => {
  const passo = (hoje: string, hora: string, comOContador = false): number => avisa({ hoje, papeis: comOContador ? [papel()] : [] }, hora).passo;

  it('abriu; na manhã do último dia, se nada chegou ao contador; às 17:00 dele; e depois do prazo, uma vez por semana', () => {
    expect([passo(DIA, '21:55'), passo(HOJE, '00:10'), passo(HOJE, '16:59'), passo(HOJE, '17:00'), passo('2027-02-24', '00:10')]).toEqual([0, 1, 1, 2, 3]);
    expect([passo(HOJE, '11:00', true), passo(HOJE, '16:59', true), passo(HOJE, '17:00', true), passo('2027-02-24', '09:00', true)]).toEqual([0, 0, 2, 3]);
    expect(['2027-02-24', '2027-03-02', '2027-03-03', '2027-03-09', '2027-03-10', '2028-02-23'].map((d) => passo(d, '12:00'))).toEqual([3, 3, 4, 4, 5, 55]);
  });

  it('17:00 é a do relógio da loja', () => {
    const manaus: Muda = { lido: { loja: { ...oCaso().x.loja, fuso: 'America/Manaus' } } };
    expect([avisa(manaus, '17:30').passo, avisa(manaus, '18:00').passo]).toEqual([1, 2]);
  });
});

it('um por caso, da loja onde aconteceu, com quem abriu e até quando', () => {
  const x: Muda = { lido: { abriu: 'marina', pessoa: { ...oCaso().x.pessoa, loja: 'norte' } } };
  expect(avisa(x)).toMatchObject({ chave: 'a1', unidadeId: 'centro', dia: '2027-02-23', abriu: 'marina', soPresidente: false });
  expect(avisa(x, '09:00', false).soPresidente).toBe(true);
  expect([avisa(), avisa({ papeis: [papel()] }), avisa({ caso: { mandadoEm: null }, papeis: [papel({ parado: 'desfeito' })] })].map((a) => a.comOContador)).toEqual([false, true, false]);
  // Comum até o sim do dono.
  expect(O_PRAZO_NAO_SE_DESLIGA).toBe(false);
});
