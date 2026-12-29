import { TIPOS_DE_AVISO, regraQueVale, tipoDoAviso } from './mister-avisos.regras';
import {
  dadosPodeIrA, ehAvisoDosDados, ehDosDados, jaPodeSair, prazoDoAvisoDosDados, semRespostaNosDados, situacoesDoPedido, type PedidoParaAvisar,
} from './mister-avisos-dados-da-loja';
import { ehAvisoObrigatorio } from './mister-travas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DO PEDIDO DE DADOS (CD1), só a regra: o último dia seguro (obrigatório), a parte da gerência e o pedido que só espera o presidente. Os do
// caso de vazamento, das câmeras e da folha estão em `mister-avisos-dos-casos.spec.ts`.

const T = '11111111-1111-4111-8111-111111111111';
const LOJA = '22222222-2222-4222-8222-222222222222';
const ID = '33333333-3333-4333-8333-333333333333';
/** A hora certa na loja (Brasília). */
const as = (dia: string, hora: string): Date => new Date(`${dia}T${hora}:00-03:00`);

/** Pediu numa quarta, 05/05/2027: o último dia é quinta, 20/05, e o seguro, sexta, 14/05 (o dia 15 é sábado). */
const pedido = (mais: Partial<PedidoParaAvisar> = {}): PedidoParaAvisar => ({
  tenantId: T, id: ID, numero: 8, lojaId: LOJA, loja: 'Loja Centro', fuso: null, quem: 'cliente', quer: 'copia', pediuDia: '2027-05-05', gravadoDia: null, gravadoDe: null, gravadoAte: null,
  guardaDias: null, feitoDia: null, prova: null, separadoDia: null, ligado: true, lembrarEm: null, folga: 5, feriados: [], criadoEm: as('2027-05-05', '14:32'), criadoPorNivel: 'presidente',
  terminouEm: null, terminouNivel: null, ...mais,
});
/** A gravação de segunda, 19/04, das 20h às 21h, num gravador que guarda 30 dias: ele apaga na quarta, 19/05. */
const gravacao = (mais: Partial<PedidoParaAvisar> = {}): PedidoParaAvisar =>
  pedido({ numero: 9, quer: 'gravacao', ligado: false, pediuDia: '2027-04-20', criadoEm: as('2027-04-20', '10:00'), gravadoDia: '2027-04-19', gravadoDe: '20:00', gravadoAte: '21:00', guardaDias: 30, ...mais });

const doTipo = (tipo: string, p: PedidoParaAvisar, agora: Date) => situacoesDoPedido(p, agora).find((s) => s.tipo === tipo) ?? null;
const oPrazo = (p: PedidoParaAvisar, agora: Date) => doTipo('vencimento_da_lei', p, agora);
const aParte = (p: PedidoParaAvisar, agora: Date) => doTipo('dados_parte_da_loja', p, agora);
const oPronto = (p: PedidoParaAvisar, agora: Date) => doTipo('dados_pedido_pronto', p, agora);
const marco = (s: { dados?: any } | null): string | undefined => s?.dados.marco;

describe('o último dia seguro do pedido', () => {
  it('abre às 9h da loja no dia seguro, só ao presidente, no tipo obrigatório, sem o nome de quem pediu', () => {
    expect(oPrazo(pedido(), as('2027-05-13', '18:00'))).toBeNull();
    expect(oPrazo(pedido(), as('2027-05-14', '08:59'))).toBeNull();
    expect(oPrazo(pedido(), as('2027-05-14', '09:00'))).toEqual({
      tenantId: T,
      unidadeId: LOJA,
      tipo: 'vencimento_da_lei',
      chave: `dados:${ID}:2027-05-20`,
      titulo: 'Um pedido de dados da Loja Centro: hoje é o último dia seguro',
      detalhe: 'Pedido nº 8, feito em quarta, 05/05. Falta conferir quem é. O último dia da lei é quinta, 20/05.\n\nAbra em Configurações › Dados e câmeras.',
      dados: { marco: 'dia_seguro', pedidoId: ID, diaSeguro: '2027-05-14', ultimoDia: '2027-05-20', soPresidente: true },
    });
    expect(ehAvisoObrigatorio('vencimento_da_lei')).toBe(true);
  });

  it('lembra uma vez, no último dia; depois dele o texto muda e não sai outra mensagem', () => {
    const fases = [as('2027-05-14', '09:00'), as('2027-05-17', '10:00'), as('2027-05-20', '08:59'), as('2027-05-20', '09:00'), as('2027-05-21', '09:00'), as('2027-06-30', '09:00')].map((q) => {
      const s = oPrazo(pedido({ prova: 'documento' }), q)!;
      return [marco(s), s.titulo.replace('Um pedido de dados da Loja Centro: ', ''), s.chave.slice(-10)];
    });
    expect(fases).toEqual([
      ['dia_seguro', 'hoje é o último dia seguro', '2027-05-20'],
      ['dia_seguro', 'passou do último dia seguro (14/05)', '2027-05-20'],
      ['dia_seguro', 'passou do último dia seguro (14/05)', '2027-05-20'],
      ['ultimo_dia', 'hoje é o último dia da lei', '2027-05-20'],
      ['ultimo_dia', 'o último dia da lei foi 20/05', '2027-05-20'],
      ['ultimo_dia', 'o último dia da lei foi 20/05', '2027-05-20'],
    ]);
    // Passou: o detalhe não repete uma data que já foi.
    expect(oPrazo(pedido({ prova: 'documento' }), as('2027-05-21', '09:00'))!.detalhe).toBe(
      'Pedido nº 8, feito em quarta, 05/05. Falta entregar a cópia.\n\nAbra em Configurações › Dados e câmeras.',
    );
  });

  it('a hora é a da loja; a folga e o feriado dela puxam o dia', () => {
    // 9h30 de Brasília são 8h30 em Manaus.
    expect(oPrazo(pedido({ fuso: 'America/Manaus' }), as('2027-05-14', '09:30'))).toBeNull();
    expect(oPrazo(pedido({ fuso: 'America/Manaus' }), as('2027-05-14', '10:00'))).not.toBeNull();
    expect((oPrazo(pedido({ folga: 7 }), as('2027-05-14', '09:00'))!.dados as any).diaSeguro).toBe('2027-05-13');
    expect((oPrazo(pedido({ feriados: ['2027-05-14'] }), as('2027-05-14', '09:00'))!.dados as any).diaSeguro).toBe('2027-05-13');
  });

  it('a gravação: o dia é o do gravador; com o trecho separado não há mais prazo, e o aviso fecha', () => {
    const titulo = (dia: string) => oPrazo(gravacao(), as(dia, '09:00'))?.titulo.replace('Um pedido de dados da Loja Centro: ', '') ?? null;
    expect(['2027-05-17', '2027-05-18', '2027-05-19', '2027-05-20'].map(titulo)).toEqual([
      null, 'hoje é o último dia seguro', 'o gravador apaga hoje', 'o gravador já apagou, em 19/05',
    ]);
    const s = oPrazo(gravacao(), as('2027-05-18', '09:00'))!;
    expect(s.detalhe).toBe('Pedido nº 9, da gravação de segunda, 19/04, das 20h às 21h. Falta separar a gravação. O gravador apaga em quarta, 19/05.\n\nAbra em Configurações › Dados e câmeras.');
    expect(s.dados).toEqual({ marco: 'dia_seguro', pedidoId: ID, diaSeguro: '2027-05-18', ultimoDia: '2027-05-19', gravacao: true, soPresidente: true });
    for (const dia of ['2027-05-18', '2027-05-19', '2027-05-25']) expect(oPrazo(gravacao({ separadoDia: '2027-05-10' }), as(dia, '12:00'))).toBeNull();
  });

  it('loja apagada, ou pedido sem loja: o prazo da lei não para com ela', () => {
    expect(oPrazo(pedido({ loja: null, lojaId: null }), as('2027-05-14', '09:00'))).toMatchObject({ unidadeId: null, titulo: 'Um pedido de dados: hoje é o último dia seguro' });
  });
});

describe('a parte da gerência', () => {
  const PRAZO = 'Pedido nº 8: ver um documento com foto da pessoa, na loja, até sexta, 14/05. Não tire foto e não anote o número. O nome dela está na tela.\n\nAbra em Configurações › Dados e câmeras.';

  it('vai quando quem anotou não foi a gerência: o presidente, ou uma conversa', () => {
    expect(aParte(pedido(), as('2027-05-05', '14:32'))).toEqual({
      tenantId: T, unidadeId: LOJA, tipo: 'dados_parte_da_loja', chave: `dados:${ID}:parte`, titulo: 'Um pedido de dados da Loja Centro espera a parte da gerência', detalhe: PRAZO,
      dados: { marco: 'chegou', pedidoId: ID, diaSeguro: '2027-05-14', ultimoDia: '2027-05-20' },
    });
    expect(aParte(pedido({ criadoPorNivel: null }), as('2027-05-05', '15:00'))).not.toBeNull();
    expect(aParte(pedido({ criadoPorNivel: 'gerente' }), as('2027-05-10', '15:00'))).toBeNull();
  });

  it('"Lembrar" vai na hora, também a quem anotou, e cada um é um lembrete novo', () => {
    const lembrou = (quando: Date) => aParte(pedido({ criadoPorNivel: 'gerente', lembrarEm: quando }), as('2027-05-10', '22:15'));
    expect(marco(lembrou(as('2027-05-10', '22:15')))).toBe('lembrete:2027-05-11T01:15:00.000Z');
    expect(marco(lembrou(as('2027-05-11', '11:00')))).toBe('lembrete:2027-05-11T14:00:00.000Z');
  });

  it('de noite espera as 9h da loja; aberto, fica', () => {
    const chegou = (dia: string, hora: string, fuso: string | null, agora: Date): boolean => jaPodeSair(as(dia, hora), agora, fuso);
    expect(chegou('2027-05-05', '19:59', null, as('2027-05-05', '19:59'))).toBe(true);
    expect(chegou('2027-05-05', '20:00', null, as('2027-05-05', '23:59'))).toBe(false);
    expect(chegou('2027-05-05', '20:00', null, as('2027-05-06', '08:59'))).toBe(false);
    expect(chegou('2027-05-05', '20:00', null, as('2027-05-06', '09:00'))).toBe(true);
    expect(chegou('2027-05-05', '07:10', null, as('2027-05-05', '08:59'))).toBe(false);
    expect(chegou('2027-05-05', '07:10', null, as('2027-05-05', '09:00'))).toBe(true);
    // O que chegou às 15h continua aberto às 3h: a volta não o fecha para abrir de novo de manhã.
    expect(chegou('2027-05-05', '15:00', null, as('2027-05-06', '03:00'))).toBe(true);
    // 20h30 de Brasília ainda são 19h30 em Manaus.
    expect(chegou('2027-05-05', '20:30', 'America/Manaus', as('2027-05-05', '20:30'))).toBe(true);
    expect(aParte(pedido({ criadoEm: as('2027-05-05', '21:40') }), as('2027-05-05', '21:41'))).toBeNull();
  });

  it('a gravação: o que separar, até quando e onde guardar; o lugar da câmera fica na tela', () => {
    expect(aParte(gravacao(), as('2027-04-20', '10:00'))!.detalhe).toBe(
      'Pedido nº 9: separar a gravação de segunda, 19/04, das 20h às 21h, até terça, 18/05. Guarde num pendrive, no cofre, ou no computador da loja, com senha. Não mande o vídeo por conversa.\n\nAbra em Configurações › Dados e câmeras.',
    );
    expect(aParte(gravacao({ gravadoDe: null, gravadoAte: null }), as('2027-04-20', '10:00'))!.detalhe).toContain('separar a gravação de segunda, 19/04, até terça, 18/05.');
  });

  it('passou do dia seguro, vale o último; passou do último, diz quando foi; feita a parte, acaba', () => {
    const detalhe = (dia: string) => aParte(pedido(), as(dia, '12:00'))!.detalhe;
    expect(detalhe('2027-05-17')).toContain('na loja, até quinta, 20/05. Não tire foto');
    expect(detalhe('2027-05-24')).toContain('na loja. O último dia foi quinta, 20/05. Não tire foto');
    expect(aParte(pedido({ prova: 'documento' }), as('2027-05-10', '12:00'))).toBeNull();
    expect(aParte(gravacao({ separadoDia: '2027-05-10' }), as('2027-05-10', '12:00'))).toBeNull();
  });
});

describe('o pedido que só espera o presidente', () => {
  const visto = { prova: 'documento' as const, terminouEm: as('2027-05-10', '11:20'), terminouNivel: 'gerente' };

  it('a gerente viu o documento: diz o que falta e até quando; quem fez a parte sendo presidente não recebe', () => {
    expect(oPronto(pedido(visto), as('2027-05-10', '11:20'))).toEqual({
      tenantId: T, unidadeId: LOJA, tipo: 'dados_pedido_pronto', chave: `dados:${ID}:pronto`, titulo: 'Um pedido de dados da Loja Centro está pronto para você',
      detalhe: 'Pedido nº 8. Já conferiram quem é. Falta entregar a cópia, até sexta, 14/05.\n\nAbra em Configurações › Dados e câmeras.',
      dados: { marco: 'pronto', pedidoId: ID, diaSeguro: '2027-05-14', ultimoDia: '2027-05-20', soPresidente: true },
    });
    expect(oPronto(pedido({ ...visto, terminouNivel: 'presidente' }), as('2027-05-10', '11:20'))).toBeNull();
    expect(oPronto(pedido(), as('2027-05-10', '11:20'))).toBeNull();
  });

  it('cada tipo de pedido com o que falta de verdade', () => {
    const falta = (mais: Partial<PedidoParaAvisar>) => /quem é\. (.*), até/.exec(oPronto(pedido({ ...visto, ...mais }), as('2027-05-10', '12:00'))!.detalhe)![1];
    expect([falta({ quer: 'apagar' }), falta({ quer: 'corrigir' }), falta({ quer: 'apagar', quem: 'equipe' }), falta({ quer: 'apagar', ligado: false })]).toEqual([
      'Falta apagar', 'Falta corrigir', 'Falta responder', 'Falta responder',
    ]);
  });

  it('a gravação separada: sem prazo, e só à polícia ou à Justiça', () => {
    const s = oPronto(gravacao({ separadoDia: '2027-05-10', terminouEm: as('2027-05-10', '11:20'), terminouNivel: 'gerente' }), as('2027-05-10', '12:00'))!;
    expect(s.detalhe).toBe('Pedido nº 9. A gravação está separada, e só vai à polícia ou à Justiça, com o pedido na mão.\n\nAbra em Configurações › Dados e câmeras.');
    expect(s.dados).toEqual({ marco: 'pronto', pedidoId: ID, gravacao: true, soPresidente: true });
    expect([prazoDoAvisoDosDados(s), semRespostaNosDados(s, '2027-05-10')]).toEqual([null, 'o pedido continua aberto']);
  });

  it('pronto às 21h, o presidente sabe às 9h; o pedido feito não tem aviso nenhum', () => {
    const tarde = { ...visto, terminouEm: as('2027-05-10', '21:00') };
    expect(oPronto(pedido(tarde), as('2027-05-10', '21:01'))).toBeNull();
    expect(oPronto(pedido(tarde), as('2027-05-11', '09:00'))).not.toBeNull();
    expect(situacoesDoPedido(pedido({ ...visto, feitoDia: '2027-05-12', lembrarEm: as('2027-05-10', '10:00') }), as('2027-05-20', '12:00'))).toEqual([]);
  });
});

describe('o que vale para os três', () => {
  const todos = (): ReturnType<typeof situacoesDoPedido> => {
    // Um dia o banco pode trazer mais colunas: o que é da pessoa, e o que alguém escreveu, não vai no aviso.
    const deMais = { nome: 'Bruna Exemplo', gravadoOnde: 'perto do balcão da Bruna', criadoPorNome: 'Marina Exemplo' } as any;
    return [pedido(deMais), pedido({ ...deMais, prova: 'documento', terminouNivel: 'gerente' }), gravacao(deMais), gravacao({ ...deMais, separadoDia: '2027-05-10', terminouNivel: 'gerente' })].flatMap((p) =>
      ['2027-05-14', '2027-05-18', '2027-05-20', '2027-05-25'].flatMap((dia) => situacoesDoPedido(p, as(dia, '12:00'))),
    );
  };

  it('nenhum diz o nome de quem pediu, nem o que alguém escreveu no pedido', () => {
    const l = todos();
    expect(new Set(l.map((s) => s.tipo))).toEqual(new Set(['vencimento_da_lei', 'dados_parte_da_loja', 'dados_pedido_pronto']));
    expect(JSON.stringify(l)).not.toMatch(/Bruna|Marina|balcão/);
    for (const s of l) {
      expect(s.detalhe).toMatch(/\n\nAbra em Configurações › Dados e câmeras\.$/);
      // Nem chave repetida (a volta grava todas de uma vez), nem frase quebrada.
      expect(`${s.titulo} ${s.detalhe}`).not.toMatch(/undefined|null|NaN| {2}|\.\.|, \./);
    }
    const chaves = situacoesDoPedido(pedido({ lembrarEm: as('2027-05-18', '10:00') }), as('2027-05-18', '12:00')).map((s) => s.chave);
    expect(new Set(chaves).size).toBe(chaves.length);
    expect(chaves).toHaveLength(2);
  });

  it('o que já é do presidente não vai à gerência; a parte dela, aos dois', () => {
    expect([dadosPodeIrA({ tipo: 'dados_pedido_pronto' }, 'gerente'), dadosPodeIrA({ tipo: 'dados_pedido_pronto' }, null), dadosPodeIrA({ tipo: 'dados_pedido_pronto' }, 'presidente')]).toEqual([false, false, true]);
    expect([dadosPodeIrA({ tipo: 'dados_parte_da_loja' }, 'gerente'), dadosPodeIrA({ tipo: 'papel_mandado' }, 'gerente')]).toEqual([true, true]);
  });

  it('o prazo do pedido se separa do prazo dos papéis, que usa o mesmo tipo', () => {
    expect(ehDosDados(oPrazo(pedido(), as('2027-05-14', '09:00'))!)).toBe(true);
    expect(ehDosDados({ tipo: 'vencimento_da_lei', dados: { papelId: ID } })).toBe(false);
    expect([ehDosDados({ tipo: 'vencimento_da_lei' }), ehDosDados({ tipo: 'dados_parte_da_loja' })]).toEqual([false, true]);
    expect([ehAvisoDosDados('dados_parte_da_loja'), ehAvisoDosDados('vencimento_da_lei'), ehAvisoDosDados(undefined)]).toEqual([true, false, false]);
  });

  it('"Para você" diz até quando, e o que acontece se ninguém responder', () => {
    const [prazo, parte] = [oPrazo(pedido(), as('2027-05-14', '09:00'))!, aParte(pedido(), as('2027-05-10', '12:00'))!];
    expect([prazoDoAvisoDosDados(prazo), prazoDoAvisoDosDados(parte)]).toEqual(['2027-05-20', '2027-05-14']);
    expect(semRespostaNosDados(prazo, '2027-05-14')).toBe('o prazo da lei corre até 20/05, e o pedido continua aberto');
    expect(semRespostaNosDados(prazo, '2027-05-21')).toBe('o último dia da lei foi 20/05, e o pedido continua aberto');
    const daCamera = oPrazo(gravacao(), as('2027-05-18', '09:00'))!;
    expect(semRespostaNosDados(daCamera, '2027-05-18')).toBe('o gravador apaga em 19/05, e o pedido continua aberto');
    expect(semRespostaNosDados(daCamera, '2027-05-20')).toBe('o gravador já apagou, em 19/05, e o pedido continua aberto');
    expect(semRespostaNosDados({ tipo: 'vencimento_da_lei', dados: { papelId: ID } }, '2027-05-20')).toBeNull();
  });

  it('os dois avisos comuns nascem ligados, cada um a quem age', () => {
    for (const [tipo, destinos] of [['dados_parte_da_loja', ['gerente']], ['dados_pedido_pronto', ['presidente']]] as const) {
      expect(TIPOS_DE_AVISO.find((x) => x.tipo === tipo)).toMatchObject({ grupo: 'Documentos e dinheiro', jaFunciona: true });
      expect(ehAvisoObrigatorio(tipo)).toBe(false);
      expect(regraQueVale(tipo, null)).toMatchObject({ ligado: true, destinos });
      expect(tipoDoAviso(tipo).descricao).toContain('sem o nome de quem pediu');
    }
  });
});
