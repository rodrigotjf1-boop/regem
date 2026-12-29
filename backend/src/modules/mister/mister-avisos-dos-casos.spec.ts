import { AVISADO, VAZ, quando, semAparelho, umCaso } from '../dados-da-loja/caso-do-desenho.teste-spec';
import type { CasoLido } from '../dados-da-loja/caso-lido';
import { naLoja } from '../dados-da-loja/dados.frases';
import { SEM_ALCANCE } from '../dados-da-loja/vazamento.regras';
import { dadosPodeIrA, ehDosDados, prazoDoAvisoDosDados, semRespostaNosDados } from './mister-avisos-dados-da-loja';
import { CasoParaAvisar, chaveDoCaso, situacaoDaFolhaDaEmpresa, situacaoDasCamerasDaLoja, situacoesDoCaso } from './mister-avisos-dos-casos';
import { TIPOS_DE_AVISO, destinosAceitos, regraQueVale, type Situacao } from './mister-avisos.regras';
import { ehAvisoObrigatorio } from './mister-travas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DO CASO DE VAZAMENTO, DAS CÂMERAS E DA FOLHA (CD2 e CD3), só a regra: quando saem, o que dizem e a quem vão. O caso é o do desenho:
// o celular da Loja Norte, furtado na terça, 18/05/2027; o último dia é sexta, 21/05, e o seguro, quinta, 20/05.

const as = (dia: string, hora: string): Date => quando([dia, hora]);
/** Os avisos do caso naquele instante, com cinco passos e a DMS por fazer, aberto pelo gerente. */
const noCaso = (agora: Date, d: Partial<CasoLido> = {}, x: Partial<CasoParaAvisar> = {}): Situacao[] =>
  situacoesDoCaso({ c: umCaso(d, naLoja(agora, d.fuso ?? null).dia), faltam: 5, faltaADms: true, abriuNivel: 'gerente', ...x }, agora);
const marcos = (l: Situacao[]): unknown[] => l.map((s) => (s.dados as any).marco);
const NA_HORA = as('2027-05-18', '22:13');

describe('o caso que alguém abriu', () => {
  it('sai na hora, também de noite, com o prazo, o que falta na loja e a DMS', () => {
    expect(noCaso(NA_HORA)).toEqual([
      {
        tenantId: 'e1', unidadeId: 'norte', tipo: 'dados_caso', chave: 'dados:caso:c1:avisar',
        titulo: 'Celular furtado, Loja Norte: decida até quinta, 20/05, se avisa as pessoas',
        detalhe:
          'O celular da Loja Norte foi furtado hoje. O último dia é sexta, 21/05. Faltam 5 passos na loja. Avise também a DMS, até quarta, 19/05, às 22:05.\n\n' +
          'As perguntas da lei e os rascunhos estão na tela. Quem decide é você.\n\nAbra em Configurações › Dados e câmeras › Vazou.',
        dados: { marco: 'abriu', casoId: 'c1', prazo: '2027-05-20', ultimoDia: '2027-05-21', soPresidente: true },
      },
    ]);
    expect(chaveDoCaso('c1', 'avisar')).toBe('dados:caso:c1:avisar');
  });

  it('volta às 9h da manhã seguinte, do dia seguro e do último; depois o texto muda, sem outra mensagem', () => {
    const horas: [string, string][] = [
      ['2027-05-19', '00:30'], ['2027-05-19', '08:59'], ['2027-05-19', '09:00'], ['2027-05-20', '08:59'], ['2027-05-20', '09:00'], ['2027-05-21', '09:00'], ['2027-05-24', '09:00'], ['2027-06-30', '09:00'],
    ];
    expect(horas.map(([d, h]) => noCaso(as(d, h))[0]).map((s) => [marcos([s])[0], s.titulo.replace('Celular furtado, Loja Norte: ', ''), s.chave.slice(-6), (s.dados as any).prazo])).toEqual([
      ['abriu', 'decida até amanhã se avisa as pessoas', 'avisar', '2027-05-20'],
      ['abriu', 'decida até amanhã se avisa as pessoas', 'avisar', '2027-05-20'],
      ['manha', 'decida até amanhã se avisa as pessoas', 'avisar', '2027-05-20'],
      ['manha', 'decida hoje se avisa as pessoas', 'avisar', '2027-05-20'],
      ['dia_seguro', 'decida hoje se avisa as pessoas', 'avisar', '2027-05-20'],
      ['ultimo_dia', 'decida hoje se avisa as pessoas', 'avisar', '2027-05-21'],
      ['ultimo_dia', 'o prazo de avisar acabou', 'avisar', '2027-05-21'],
      ['ultimo_dia', 'o prazo de avisar acabou', 'avisar', '2027-05-21'],
    ]);
    // Quem abriu às 8h recebe na hora, e a manhã seguinte é a do outro dia.
    const cedo = { criadoEm: as('2027-05-19', '08:00') };
    expect([as('2027-05-19', '08:01'), as('2027-05-19', '09:00'), as('2027-05-20', '09:00')].flatMap((q) => marcos(noCaso(q, cedo)))).toEqual(['abriu', 'abriu', 'dia_seguro']);
  });

  it('quem abriu foi o presidente: ele já sabe, e o primeiro aviso é o da manhã seguinte', () => {
    const dele = { abriuNivel: 'presidente' };
    expect([noCaso(NA_HORA, {}, dele), noCaso(as('2027-05-19', '08:59'), {}, dele)]).toEqual([[], []]);
    expect(marcos(noCaso(as('2027-05-19', '09:00'), {}, dele))).toEqual(['manha']);
    // O nível que não deu para ler não esconde o caso.
    expect(marcos(noCaso(NA_HORA, {}, { abriuNivel: null }))).toEqual(['abriu']);
  });

  it('a hora é a da loja', () => {
    // 9h30 de Brasília são 8h30 em Manaus.
    const la = { fuso: 'America/Manaus' };
    expect([marcos(noCaso(as('2027-05-19', '09:30'), la)), marcos(noCaso(as('2027-05-19', '10:00'), la))]).toEqual([['abriu'], ['manha']]);
  });

  it('a DMS: até quando, ou agora; avisada, ou sem dado de cliente, não aparece', () => {
    const detalhe = (agora: Date, x: Partial<CasoParaAvisar> = {}): string => noCaso(agora, {}, x)[0].detalhe;
    expect(detalhe(as('2027-05-19', '09:00'))).toContain('Avise também a DMS, até hoje, às 22:05.');
    expect(detalhe(as('2027-05-19', '22:05'))).toContain('Falta avisar a DMS: avise agora.');
    expect(detalhe(NA_HORA, { faltaADms: false })).not.toContain('DMS');
    expect([detalhe(NA_HORA, { faltam: 1 }), detalhe(NA_HORA, { faltam: 0 })].map((t) => /21\/05\. (.*?) Avise/.exec(t)![1])).toEqual(['Falta 1 passo na loja.', 'Os passos estão feitos.']);
  });

  it('decidiu avisar e falta alguém: diz quem falta; decidiu que não: acaba', () => {
    const so = noCaso(as('2027-05-20', '10:00'), { decisao: 'avisar', decididoDia: '2027-05-20', avisouPessoasDia: '2027-05-20' })[0];
    expect(so.titulo).toBe('Celular furtado, Loja Norte: avise a ANPD hoje');
    expect(so.detalhe).toContain('\n\nOs rascunhos estão na tela.\n\nAbra em');
    expect(noCaso(as('2027-05-20', '10:00'), { decisao: 'nao_avisar', decididoDia: '2027-05-20' })).toEqual([]);
  });

  it('cada tipo de caso tem o seu nome', () => {
    const titulo = (oQue: 'whatsapp' | 'pessoa_errada' | 'outro'): string =>
      situacoesDoCaso({ c: { ...semAparelho(oQue), hoje: '2027-05-19' }, faltam: 0, faltaADms: false, abriuNivel: null }, as('2027-05-19', '09:00'))[0].titulo.split(':')[0];
    expect((['whatsapp', 'pessoa_errada', 'outro'] as const).map(titulo)).toEqual(['WhatsApp clonado, Loja Norte', 'Dado com a pessoa errada, Loja Norte', 'Dado exposto, Loja Norte']);
    // Sem loja, o caso é da empresa: o nome do lugar não fica pela metade.
    expect(noCaso(NA_HORA, { loja: null, lojaId: null as any })[0].titulo).toBe('Celular furtado: decida até quinta, 20/05, se avisa as pessoas');
  });
});

describe('depois de avisar as pessoas e a ANPD', () => {
  // Avisou na quinta, 20/05: a declaração é até quarta, 26/05, e completar, até quinta, 17/06.
  const em = (dia: string, d: Partial<CasoLido> = {}, hora = '09:00') => noCaso(as(dia, hora), { ...AVISADO, ...d });
  const linhas = (l: Situacao[]): unknown[] => l.map((s) => [s.chave.split(':')[3], (s.dados as any).marco, (s.dados as any).prazo]);

  it('lembra de dizer à ANPD que as pessoas receberam: dois dias antes, no último, e fica aberto até marcar', () => {
    expect([em('2027-05-20'), em('2027-05-24', {}, '08:59')]).toEqual([[], []]);
    expect(em('2027-05-24')).toEqual([
      {
        tenantId: 'e1', unidadeId: 'norte', tipo: 'dados_caso', chave: 'dados:caso:c1:declarar',
        titulo: 'Celular furtado, Loja Norte: diga à ANPD que as pessoas receberam, até quarta, 26/05',
        detalhe: 'Ela pede uma declaração, com os meios usados para avisar. O último dia é quarta, 26/05. Depois, marque na tela.\n\nAbra em Configurações › Dados e câmeras › Vazou.',
        dados: { marco: 'dia_seguro', casoId: 'c1', prazo: '2027-05-26', ultimoDia: '2027-05-26', soPresidente: true },
      },
    ]);
    expect(linhas(em('2027-05-26'))).toEqual([['declarar', 'ultimo_dia', '2027-05-26']]);
    const passou = em('2027-05-28')[0];
    expect([passou.titulo, passou.detalhe.split('\n')[0]]).toEqual([
      'Celular furtado, Loja Norte: falta dizer à ANPD que as pessoas receberam',
      'Ela pede uma declaração, com os meios usados para avisar. O último dia foi quarta, 26/05. Depois, marque na tela.',
    ]);
    expect(em('2027-05-26', { declarouDia: '2027-05-25' })).toEqual([]);
  });

  it('lembra de completar, uma vez, cinco dias antes; no fim do prazo, o caso fica guardado', () => {
    const d = { declarouDia: '2027-05-25' };
    expect(['2027-06-11', '2027-06-12', '2027-06-17', '2027-06-18'].map((dia) => linhas(em(dia, d)))).toEqual([
      [], [['completar', 'dia_seguro', '2027-06-17']], [['completar', 'dia_seguro', '2027-06-17']], [],
    ]);
    expect(em('2027-06-12', d)[0]).toMatchObject({
      titulo: 'Celular furtado, Loja Norte: se algo ficou sem resposta, complete na ANPD até quinta, 17/06',
      detalhe: 'Se já está completo, é só marcar na tela.\n\nAbra em Configurações › Dados e câmeras › Vazou.',
    });
    expect(em('2027-06-12', { ...d, completouDia: '2027-06-01' })).toEqual([]);
    // Sem nenhum dos dois, cada um tem a sua chave: um não fecha o outro.
    expect(linhas(em('2027-06-14'))).toEqual([['declarar', 'ultimo_dia', '2027-05-26'], ['completar', 'dia_seguro', '2027-06-17']]);
  });
});

describe('as câmeras a conferir', () => {
  const loja = { tenantId: 'e1', unidadeId: 'centro', loja: 'Loja Centro', fuso: null, conferidaEm: '2026-11-19', meses: 6, gerente: true };

  it('às 9h da loja, no dia em que passam os meses escolhidos: ao gerente, ou ao presidente quando ele não cuida delas', () => {
    expect(situacaoDasCamerasDaLoja(loja, as('2027-05-19', '08:59'))).toBeNull();
    const s = situacaoDasCamerasDaLoja(loja, as('2027-05-19', '09:00'))!;
    expect(s).toEqual({
      tenantId: 'e1', unidadeId: 'centro', tipo: 'dados_cameras', chave: 'dados:cameras:centro:2026-11-19', titulo: 'Confira as câmeras da Loja Centro',
      detalhe:
        'Ainda são estas? A última vez que alguém conferiu foi em 19/11/2026. Veja os lugares, a placa, quem vê e por quantos dias o gravador guarda.\n\nAbra em Configurações › Dados e câmeras › Câmeras.',
      dados: { marco: 'de_novo' },
    });
    const doPresidente = situacaoDasCamerasDaLoja({ ...loja, gerente: false }, as('2027-05-19', '09:00'))!;
    expect([dadosPodeIrA(s, 'gerente'), dadosPodeIrA(s, 'presidente'), dadosPodeIrA(doPresidente, 'gerente'), dadosPodeIrA(doPresidente, null), dadosPodeIrA(doPresidente, 'presidente')]).toEqual([true, true, false, false, true]);
    // Conferiu de novo: outra chave, outro episódio. A pergunta de antes acabou.
    expect(situacaoDasCamerasDaLoja({ ...loja, conferidaEm: '2027-05-19' }, as('2027-05-20', '09:00'))).toBeNull();
    expect([3, 12].map((meses) => !!situacaoDasCamerasDaLoja({ ...loja, meses }, as('2027-02-19', '09:00')))).toEqual([true, false]);
  });
});

describe('a folha a conferir', () => {
  it('quinze dias antes de fechar um ano, só ao presidente', () => {
    const f = (conferidaDia: string, agora = as('2027-05-19', '09:00')) => situacaoDaFolhaDaEmpresa({ tenantId: 'e1', conferidaDia }, agora);
    expect([f('2026-06-04'), f('2026-06-03', as('2027-05-19', '08:59'))]).toEqual([null, null]);
    const s = f('2026-06-03')!;
    expect(s).toMatchObject({ tenantId: 'e1', unidadeId: null, tipo: 'dados_folha', chave: 'dados:folha:2026-06-03', dados: { marco: 'conferir', soPresidente: true } });
    expect(s.titulo).toMatch(/^A folha do que a loja guarda: [a-z]/);
    expect(s.detalhe).toContain('É uma vez por ano: o que a loja guarda, quem vê e até quando.\n\nAbra em Configurações › Dados e câmeras › O que a loja guarda.');
    expect([dadosPodeIrA(s, 'gerente'), dadosPodeIrA(s, 'presidente')]).toEqual([false, true]);
  });
});

describe('o que vale para todos', () => {
  const todos = (): Situacao[] => {
    const deMais: Partial<CasoLido> = { descricao: 'O Paulo Lima deixou no banco do táxi', motivo: 'Porque a Marina disse', quemAjudou: 'Dr. Exemplo', usavaNome: 'Paulo Lima', criadoPorNome: 'Nilo Prado', decididoPorNome: 'Paulo Reis' };
    const dias = ['2027-05-18', '2027-05-19', '2027-05-20', '2027-05-21', '2027-05-26', '2027-06-14'];
    return [
      ...dias.flatMap((d) => [...noCaso(as(d, '23:00'), deMais), ...noCaso(as(d, '23:00'), { ...deMais, ...AVISADO }), ...noCaso(as(d, '23:00'), { ...deMais, foiEm: null, alcance: SEM_ALCANCE }, { faltam: 0, faltaADms: false })]),
      situacaoDasCamerasDaLoja({ tenantId: 'e1', unidadeId: 'centro', loja: 'Loja Centro', fuso: null, conferidaEm: '2026-11-19', meses: 6, gerente: false }, as('2027-05-19', '09:00'))!,
      situacaoDaFolhaDaEmpresa({ tenantId: 'e1', conferidaDia: '2026-05-19' }, as('2027-05-19', '09:00'))!,
    ];
  };

  it('nenhum diz o nome de ninguém, nem o que alguém escreveu; a frase fecha inteira e diz onde abrir', () => {
    const l = todos();
    expect(new Set(l.map((s) => s.tipo))).toEqual(new Set(['dados_caso', 'dados_cameras', 'dados_folha']));
    expect(JSON.stringify(l)).not.toMatch(/Paulo|Lima|Nilo|Marina|Exemplo|táxi/);
    for (const s of l) {
      expect(s.detalhe).toMatch(/\n\nAbra em Configurações › Dados e câmeras › (Vazou|Câmeras|O que a loja guarda)\.$/);
      expect(`${s.titulo} ${s.detalhe}`).not.toMatch(/undefined|null|NaN| {2}|\.\.|, \.|: \.|[—–]/);
      expect(ehDosDados(s)).toBe(true);
    }
  });

  it('"Para você" diz até quando, e o que acontece se ninguém responder', () => {
    const [c, passou] = [noCaso(as('2027-05-19', '09:00'))[0], noCaso(as('2027-05-24', '09:00'))[0]];
    expect([prazoDoAvisoDosDados(c), prazoDoAvisoDosDados(passou)]).toEqual(['2027-05-20', '2027-05-21']);
    expect([semRespostaNosDados(c, '2027-05-19'), semRespostaNosDados(passou, '2027-05-24')]).toEqual([
      'o prazo da lei corre até 21/05, e o caso continua aberto', 'o último dia da lei foi 21/05, e o caso continua aberto',
    ]);
    const cameras = todos().find((s) => s.tipo === 'dados_cameras')!;
    expect([prazoDoAvisoDosDados(cameras), semRespostaNosDados(cameras, '2027-05-19')]).toEqual([null, 'fica valendo o que está escrito, e a pergunta continua aberta']);
  });

  it('nascem ligados e comuns, cada um a quem age: para "Sempre avisa" falta o sim do dono', () => {
    for (const [tipo, destinos, aceitos] of [
      ['dados_caso', ['presidente'], ['presidente']], ['dados_cameras', ['gerente'], ['presidente', 'gerente']], ['dados_folha', ['presidente'], ['presidente']],
    ] as const) {
      expect(TIPOS_DE_AVISO.find((x) => x.tipo === tipo)).toMatchObject({ grupo: 'Documentos e dinheiro', jaFunciona: true });
      expect(regraQueVale(tipo, null)).toMatchObject({ ligado: true, destinos });
      expect([ehAvisoObrigatorio(tipo), destinosAceitos(tipo)]).toEqual([false, aceitos]);
    }
    // O prazo do desenho é o destes testes.
    expect([VAZ.soube, VAZ.avisou]).toEqual([['2027-05-18', '22:05'], '2027-05-20']);
  });
});
