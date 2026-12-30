import { avisoDoAcidente, O_PRAZO_NAO_SE_DESLIGA } from '../saude-trabalho/aviso-do-acidente';
import { avisosDaSaude, type AvisoDaSaude } from '../saude-trabalho/avisos-da-saude';
import { oCaso, papel, type Muda } from '../saude-trabalho/caso-do-desenho.teste-spec';
import { doDesenho, HOJE_DO_DESENHO, lida } from '../saude-trabalho/equipe-do-desenho.teste-spec';
import { AJUSTES_DE_FABRICA } from '../saude-trabalho/regras-da-saude';
import { grupoEscritoDoTipo } from './mister-avisos-escritos';
import {
  abriuOCaso, botoesDaSaude, ehAvisoDaSaude, lerBotaoDaSaude, naHoraDeAvisar, ondeDaSaude, prazoDoAvisoDaSaude, rotaDaSaude, saiuDaSaude, saudePelaConexao, saudePodeIrA, semRespostaNaSaude,
  situacaoDaSaude, situacaoDoAcidente, soDaConversaNaSaude,
} from './mister-avisos-saude';
import { mudouDeMarco, textoDoAviso, textoDoLembrete, type Situacao } from './mister-avisos.regras';
import { parametrosDoAviso } from './mister-modelos';
import { ehAvisoObrigatorio } from './mister-travas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DA SAÚDE E SEGURANÇA na volta do Mister (SS1 e SS3), só a regra: a hora, a marca e quem pode ver. O que eles dizem está em
// `saude-trabalho/avisos-da-saude.spec.ts` e `aviso-do-acidente.spec.ts`; a volta inteira, com o banco, em `avisos-pg.teste-spec.ts` e
// `aviso-do-acidente-pg.teste-spec.ts`, na mesma pasta.

const T = '11111111-1111-4111-8111-111111111111';
/** A hora certa na loja (Brasília). */
const as = (hora: string, dia = HOJE_DO_DESENHO): Date => new Date(`${dia}T${hora}:00-03:00`);
const NA_HORA = as('12:00');

/** O Nilo do desenho: o exame de rotina dele vence em 10/03, e a marca de 15 dias chegou hoje. */
const [doNilo] = avisosDaSaude({ ajustes: { ...AJUSTES_DE_FABRICA, lembrar: true }, pessoas: [lida(doDesenho('nilo'))], sairam: [] }, null);
const [daAna] = avisosDaSaude({ ajustes: { ...AJUSTES_DE_FABRICA, lembrar: true }, pessoas: [lida(doDesenho('ana'))], sairam: [] }, null);
/** `disse`: em que dia a última mensagem falou de cada um. */
const situacao = (a: Partial<AvisoDaSaude> = {}, disse?: Record<string, string>, agora = NA_HORA, aberto = true): Situacao | null =>
  situacaoDaSaude(T, { ...doNilo, ...a }, disse && { dados: { marco: 1, ditos: disse }, aberto }, agora);
const marca = (s: Situacao | null): [number, Record<string, string>] => [(s!.dados as any).marco, (s!.dados as any).ditos];
/** Estas pessoas, cada uma com a marca que chegou para a data dela. */
const sobre = (...x: Array<[id: string, outraVez: string | null]>): Pick<AvisoDaSaude, 'sobre'> => ({ sobre: x.map(([id, outraVez]) => ({ id, outraVez })) });

describe('a hora de avisar', () => {
  it('das 9h às 20h, no relógio da loja', () => {
    expect(['00:30', '08:59', '09:00', '19:59', '20:00', '23:30'].map((h) => naHoraDeAvisar(as(h), null))).toEqual([false, false, true, true, false, false]);
    // 9h30 de Brasília são 8h30 em Manaus.
    expect([naHoraDeAvisar(as('09:30'), 'America/Manaus'), naHoraDeAvisar(as('10:00'), 'America/Manaus'), naHoraDeAvisar(as('20:30'), 'America/Manaus')]).toEqual([false, true, true]);
  });
});

describe('o aviso na volta', () => {
  const HOJE = HOJE_DO_DESENHO;
  /** A volta manda outra mensagem? Quem diz é a mudança do `marco`. */
  const manda = (a: Partial<AvisoDaSaude>, disse: Record<string, string>): boolean => mudouDeMarco({ ...(situacao(a, disse)!.dados as object), marcoAnterior: 1 });

  it('o novo abre com a loja, a pessoa e a data; fora da hora, ou com o horário já pedido à clínica, ele espera', () => {
    expect(situacao()).toEqual({
      tenantId: T, unidadeId: 'centro', tipo: 'saude_lembrete', chave: 'vence:centro:2027-03-10:exame', titulo: 'Loja Centro · Nilo: o exame vence na quarta, 10/03', detalhe: doNilo.detalhe,
      dados: { marco: 1, ditos: { nilo: HOJE }, de: 'data', dia: '2027-03-10', faz: 'pedir', quem: ['nilo'], semResolvido: true },
    });
    expect([situacao({}, undefined, as('08:59')), situacao({}, undefined, as('20:00')), situacao({ esperaAClinica: true })]).toEqual([null, null, null]);
    expect(situacao({ soPresidente: true })!.dados).toMatchObject({ soPresidente: true });
    expect(situacaoDaSaude(T, doNilo, undefined, NA_HORA, true)!.dados).toMatchObject({ variasLojas: true });
  });

  it('o que está aberto continua aberto, com o texto de hoje; a marca só anda na hora, e com o horário pedido à clínica fica parada', () => {
    const deAntes = { nilo: '2027-01-24' };
    const casos: Array<[hora: string, espera: boolean]> = [['12:00', false], ['09:00', false], ['08:59', false], ['20:00', false], ['12:00', true]];
    const [andou, parado] = [[2, { nilo: HOJE }], [1, deAntes]];
    expect(casos.map(([hora, espera]) => marca(situacao({ esperaAClinica: espera }, deAntes, as(hora))))).toEqual([andou, andou, parado, parado, parado]);
    expect(situacao({ titulo: 'Loja Centro · Nilo: o exame venceu na quarta, 10/03' }, { nilo: HOJE }, as('23:00'))!.titulo).toContain('venceu');
    // O aviso gravado sem marca (não deveria existir) ganha a de agora, sem ficar preso.
    expect(marca(situacaoDaSaude(T, doNilo, { dados: {}, aberto: true }, NA_HORA))).toEqual([1, { nilo: HOJE }]);
  });

  it('só a marca que é de depois da última mensagem manda outra: mudar "Avisar antes" não repete', () => {
    // O exame é em 10/03: a marca de 45 dias chegou em 24/01, a de 30 em 08/02, a de 15 em 23/02 (hoje), a de 7 em 03/03.
    const de = (outraVez: string, disse: string): boolean => manda(sobre(['nilo', outraVez]), { nilo: disse });
    // O caminho de sempre: a de 45 dias, e agora a de 15; depois dela, nada até a próxima.
    expect([de(HOJE, '2027-01-24'), de(HOJE, HOJE)]).toEqual([true, false]);
    // Saiu hoje pela de 30 do ajuste "30 e 7", que virou "45, 15 e 3": já se sabe o que a de 15 diria. Se saiu há 10 dias, ela vale.
    expect([de(HOJE, HOJE), de(HOJE, '2027-02-13')]).toEqual([false, true]);
    // Ao contrário: já se soube em 07/03, e a marca de agora é a de 7, de 03/03. O que já venceu fica na última, e não repete.
    expect([de('2027-03-03', '2027-03-07'), de('2027-03-07', '2027-03-18')]).toEqual([false, false]);
  });

  it('entrou alguém novo na mesma data, sai outra; saiu alguém, não; e quem saiu e voltou já é conhecido', () => {
    const [nilo, dora]: Array<[string, string]> = [['nilo', HOJE], ['dora', HOJE]];
    expect([manda(sobre(nilo, dora), { nilo: HOJE }), manda(sobre(nilo), { nilo: HOJE, dora: HOJE }), manda(sobre(nilo, dora), { nilo: HOJE, dora: HOJE })]).toEqual([true, false, false]);
    // A Dora saiu da lista, o aviso fala do Nilo outra vez, e guarda que dela já se falou.
    expect(marca(situacao(sobre(nilo), { nilo: '2027-01-24', dora: '2027-02-10' }))).toEqual([2, { nilo: HOJE, dora: '2027-02-10' }]);
  });

  it('o que fechou há pouco e voltou é o mesmo: não repete, conta o que é novo, e fora da hora espera', () => {
    const fechado = (a: Partial<AvisoDaSaude>, disse: Record<string, string>, agora = NA_HORA) => situacao(a, disse, agora, false);
    expect(marca(fechado({}, { nilo: HOJE }))).toEqual([1, { nilo: HOJE }]);
    expect(marca(fechado(sobre(['nilo', HOJE], ['dora', HOJE]), { nilo: HOJE }))).toEqual([2, { nilo: HOJE, dora: HOJE }]);
    expect([fechado({}, { nilo: HOJE }, as('22:00')), fechado({ esperaAClinica: true }, { nilo: HOJE })]).toEqual([null, null]);
  });

  it('a peça para trocar avisa uma vez, e não tem prazo', () => {
    const s = situacaoDaSaude(T, daAna, undefined, NA_HORA)!;
    expect(s).toMatchObject({ chave: 'trocar:centro:ana:2027-02-20', titulo: 'Loja Centro · Ana: falta trocar luva de aço, desde sábado, 20/02' });
    expect(s.dados).toEqual({ marco: 1, ditos: { ana: HOJE }, de: 'trocar', quem: ['ana'], semResolvido: true });
    expect(situacaoDaSaude(T, daAna, { dados: s.dados, aberto: true }, as('12:00', '2027-04-23'))!.dados).toEqual(s.dados);
  });
});

describe('quem vê e o que se lê', () => {
  it('o exame de quem é gerente vai só ao presidente; os outros avisos do Mister não mudam', () => {
    const [de, dela] = [situacao()!, situacao({ soPresidente: true })!];
    expect(['presidente', 'gerente', 'supervisao', null].map((nivel) => [saudePodeIrA(de, { nivel }), saudePodeIrA(dela, { nivel })])).toEqual([[true, true], [true, false], [true, false], [true, false]]);
    expect(saudePodeIrA({ tipo: 'impressora', dados: { soPresidente: true } }, { nivel: 'gerente' })).toBe(true);
  });

  it('numa empresa de várias lojas, a gerência sem loja não recebe o de nenhuma, como na tela', () => {
    const a = { tipo: 'saude_acidente', dados: { variasLojas: true } };
    expect([{ nivel: 'gerente', unidadeId: 'centro' }, { nivel: 'gerente', unidadeId: null }, { nivel: 'gerente' }, { nivel: 'presidente', unidadeId: null }].map((q) => saudePodeIrA(a, q))).toEqual([true, false, false, true]);
    expect(saudePodeIrA({ tipo: 'saude_acidente', dados: {} }, { nivel: 'gerente', unidadeId: null })).toBe(true); // a única loja
  });

  it('até quando faz diferença, e o que acontece se ninguém responder', () => {
    const daPeca = situacaoDaSaude(T, daAna, undefined, NA_HORA)!;
    expect([prazoDoAvisoDaSaude(situacao()!), prazoDoAvisoDaSaude(daPeca), prazoDoAvisoDaSaude({ tipo: 'saude_lembrete', dados: { dia: 'amanhã' } })]).toEqual(['2027-03-10', null, null]);
    expect(semRespostaNaSaude(situacao()!)).toBe('nada é marcado sozinho, e o aviso continua aberto até a data nova ser anotada');
    expect(semRespostaNaSaude(daPeca)).toBe('nada é trocado sozinho, e o aviso continua aberto até a entrega nova ser anotada');
    expect(['usou', 'programa', 'nomeacao', 'acoes', 'cresce'].map((de) => semRespostaNaSaude({ tipo: 'saude_lembrete', dados: { de } }))).toEqual([
      'nenhuma tarefa troca de pessoa sozinha, e o aviso continua aberto até o treino ser anotado',
      'nada vai a quem fez o programa sozinho, e o aviso continua aberto até a data do papel novo ser anotada',
      'ninguém é nomeado sozinho, e o aviso continua aberto até a data nova ser anotada',
      'nenhuma ação é dada como feita sozinha, e o aviso continua aberto até o dia ser anotado',
      'nada muda sozinho, e o aviso continua aberto enquanto a equipe estiver perto desse tamanho',
    ]);
    expect(semRespostaNaSaude({ tipo: 'boleto_vencendo' })).toBeNull();
  });

  it('a mensagem, o lembrete e o modelo da Meta', () => {
    const s = situacao()!;
    const marque = 'Marque na clínica, ou anote o dia se já foi feito, em Pessoas › Saúde e segurança.';
    expect(textoDoAviso(s)).toBe(`📅 Loja Centro · Nilo: o exame vence na quarta, 10/03.\n\nFaltam 15 dias.\n\n${marque}`);
    expect(textoDoLembrete(s)).toBe(`🔔 Lembrete: Loja Centro · Nilo: o exame vence na quarta, 10/03.\n\nFaltam 15 dias.\n\n${marque}`);
    // Fora das 24 horas, o modelo tem dois lugares: a loja e o quê.
    expect(parametrosDoAviso(s.titulo, 'Burger da Praça')).toEqual(['Loja Centro', 'Nilo: o exame vence na quarta, 10/03']);
  });

  it('não é obrigatório, e a IA nunca o escreve', () => {
    expect([ehAvisoDaSaude('saude_lembrete'), ehAvisoDaSaude('det_semanal'), ehAvisoObrigatorio('saude_lembrete'), grupoEscritoDoTipo('saude_lembrete')]).toEqual([true, false, false, null]);
  });
});

describe('os botões', () => {
  const ID = '22222222-2222-4222-8222-222222222222';
  const aviso = (tipo: string, dados: Record<string, unknown> = {}) => ({ id: ID, tipo, chave: 'a1', unidadeId: 'centro', dados });
  const lembrete = (dados: Record<string, unknown>) => aviso('saude_lembrete', dados);
  const titulos = (a: ReturnType<typeof aviso>): string[] => botoesDaSaude(a).map((b) => b.titulo);

  it('até três: o que se resolve dali, a tela e "Me lembra amanhã"', () => {
    expect([
      lembrete({ de: 'data', faz: 'pedir' }), lembrete({ de: 'data', faz: 'pedir', naoEspera: true }), lembrete({ de: 'usou', faz: 'passar' }), lembrete({ de: 'usou' }), lembrete({ de: 'programa', faz: 'texto' }),
      lembrete({ de: 'acoes' }), aviso('impressora'),
    ].map(titulos)).toEqual([
      ['Pedir o horário', 'Abrir no Regem', 'Me lembra amanhã'], ['Pedir o horário', 'Abrir no Regem'], ['Passar a tarefa', 'Anotar o treino', 'Me lembra amanhã'], ['Anotar o treino', 'Me lembra amanhã'],
      ['Ver o texto', 'Abrir no Regem', 'Me lembra amanhã'], ['Abrir no Regem', 'Me lembra amanhã'], [],
    ]);
  });

  it('no acidente, só o caminho até a tela: amanhã é tarde, e mandar pede o PIN', () => {
    const doCaso = (muda: Muda = {}): string[] => titulos(aviso('saude_acidente', situacaoDoAcidente(T, avisoDoAcidente(oCaso(muda).x, true, NA_HORA), undefined, NA_HORA, false).dados as Record<string, unknown>));
    expect([doCaso(), doCaso({ papeis: [papel()] })]).toEqual([['Ver e mandar'], ['Ver o caso']]);
  });

  it('cada um diz de que aviso é; o que não foi escrito aqui não é lido', () => {
    const todos = botoesDaSaude(lembrete({ de: 'usou', faz: 'passar' }));
    expect(todos.map((b) => lerBotaoDaSaude(b.id))).toEqual(['passar', 'ver', 'depois'].map((acao) => ({ acao, aviso: ID })));
    expect([`sst:mandar:${ID}`, 'sst:ver:123', `prz:ver:${ID}`, `sst:ver:${ID}:mais`].map(lerBotaoDaSaude)).toEqual([null, null, null, null]);
    // Em Mister › Para você, a tela já tem o "Agora não" dela.
    expect(todos.map((b) => soDaConversaNaSaude(b.id))).toEqual([false, false, true]);
  });

  it('pela conexão por QR Code, sem botões; o que se resolve dali fica em Para você', () => {
    const de = (a: ReturnType<typeof aviso>, semJanela = true) => saudePelaConexao(a, { texto: 'oi', botoes: botoesDaSaude(a) }, semJanela);
    expect(de(lembrete({ de: 'data', faz: 'pedir' }))).toEqual({ texto: 'oi\n\nPara responder, abra Mister › Para você, no Regem.', botoes: [] });
    expect([de(lembrete({ de: 'acoes' })), de(aviso('saude_acidente'))]).toEqual([{ texto: 'oi', botoes: [] }, { texto: 'oi', botoes: [] }]);
    expect(de(lembrete({ de: 'data', faz: 'pedir' }), false).botoes).toHaveLength(3);
    const outro = { texto: 'oi', botoes: [{ id: 'prz:ver:x' }] };
    expect(saudePelaConexao({ tipo: 'prazo_dia_seguro' }, outro, true)).toBe(outro);
  });

  it('a tela abre no que o aviso diz: a pessoa, a parte Loja ou o caso', () => {
    const lugar = (a: ReturnType<typeof aviso>): string[] => [rotaDaSaude(a), ondeDaSaude(a)];
    expect([
      lembrete({ de: 'data', quem: ['nilo'] }), lembrete({ de: 'data', quem: ['nilo', 'dora'] }), lembrete({ de: 'data' }), lembrete({ de: 'nomeacao' }), { ...lembrete({ de: 'programa' }), unidadeId: null as any },
      aviso('saude_acidente'),
    ].map(lugar)).toEqual([
      ['/saude-trabalho?pessoa=nilo', 'Pessoas › Saúde e segurança'], ['/saude-trabalho', 'Pessoas › Saúde e segurança'], ['/saude-trabalho', 'Pessoas › Saúde e segurança'],
      ['/saude-trabalho?parte=loja&loja=centro', 'Pessoas › Saúde e segurança, na parte Loja'], ['/saude-trabalho?parte=loja', 'Pessoas › Saúde e segurança, na parte Loja'],
      ['/saude-trabalho?parte=acidentes&caso=a1', 'Pessoas › Saúde e segurança, na parte Acidentes'],
    ]);
  });
});

describe('o prazo de comunicar um acidente', () => {
  const caso = (muda: Muda = {}, agora = as('09:00'), foi?: number, variasLojas = false): Situacao =>
    situacaoDoAcidente(T, avisoDoAcidente(oCaso(muda).x, true, agora), foi === undefined ? undefined : { dados: { marco: foi } }, agora, variasLojas);
  const DIA = '2027-02-22';
  const marcaAs = (hora: string, dia: string, foi?: number): number => (caso({ hoje: dia }, as(hora, dia), foi).dados as any).marco;

  it('abre a qualquer hora, um por caso, com a loja e o prazo; e sem o nome de quem se machucou', () => {
    const s = caso({ hoje: DIA }, as('23:50', DIA), undefined, true);
    expect(s).toEqual({
      tenantId: T, unidadeId: 'centro', tipo: 'saude_acidente', chave: 'a1', titulo: 'Loja Centro · alguém se machucou hoje: comunicar até amanhã, terça, 23/02', detalhe: expect.any(String),
      dados: { marco: 0, dia: HOJE_DO_DESENHO, semResolvido: true, abriu: 'marina', variasLojas: true },
    });
    expect(textoDoAviso(s)).toMatch(/^⚠️ Loja Centro · alguém se machucou hoje: comunicar até amanhã, terça, 23\/02\.\n\nPrecisa comunicar/);
    expect(parametrosDoAviso(s.titulo, 'Burger da Praça')).toEqual(['Loja Centro', 'alguém se machucou hoje: comunicar até amanhã, terça, 23/02']);
  });

  it('cada cobrança sai das 9h às 20h, só para a frente, e uma vez', () => {
    // Abriu à noite. De madrugada já é o último dia, e a cobrança espera as 9h; às 17:00 vem a outra; de noite, nada; e no dia seguinte, o prazo passou.
    expect([marcaAs('00:10', HOJE_DO_DESENHO, 0), marcaAs('09:00', HOJE_DO_DESENHO, 0), marcaAs('12:00', HOJE_DO_DESENHO, 1)]).toEqual([0, 1, 1]);
    expect([marcaAs('17:00', HOJE_DO_DESENHO, 1), marcaAs('20:00', HOJE_DO_DESENHO, 1), marcaAs('08:59', '2027-02-24', 2), marcaAs('09:00', '2027-02-24', 2)]).toEqual([2, 1, 2, 3]);
    // Aberto só depois do prazo, a primeira mensagem já o diz, e às 9h ela não se repete.
    expect([marcaAs('02:00', '2027-02-24'), marcaAs('09:00', '2027-02-24', 3)]).toEqual([3, 3]);
    // O prazo que ficou mais longe (a cidade cadastrou um feriado) não volta a marca.
    expect((caso({ hoje: DIA }, as('12:00', DIA), 2).dados as any).marco).toBe(2);
  });

  it('a primeira mensagem não vai a quem abriu; as cobranças, sim', () => {
    const s = caso();
    expect(['abriu', 'lembrou', 'escalou'].map((fase) => [abriuOCaso(s, fase, 'marina'), abriuOCaso(s, fase, 'paula')])).toEqual([[true, false], [false, false], [false, false]]);
    expect([abriuOCaso({ tipo: 'saude_acidente', dados: {} }, 'abriu', undefined), abriuOCaso({ tipo: 'saude_lembrete', dados: { abriu: 'marina' } }, 'abriu', 'marina')]).toEqual([false, false]);
  });

  it('até quando, o que acontece sem resposta, e o que lê quem toca depois de fechado', () => {
    const s = caso();
    expect([prazoDoAvisoDaSaude(s), semRespostaNaSaude(s)]).toEqual([HOJE_DO_DESENHO, 'nada vai ao contador sozinho, e o aviso continua aberto até o número da comunicação ser anotado']);
    expect(saiuDaSaude(s)).toBe('Este caso saiu dos avisos: o número da comunicação foi anotado, ou ele saiu da lista. Veja como está em Pessoas › Saúde e segurança, na parte Acidentes.');
    expect(saiuDaSaude({ tipo: 'saude_lembrete' })).toBe('Isto saiu dos avisos: já foi anotado, ou algo mudou. Veja como está em Pessoas › Saúde e segurança.');
  });

  it('comum até o sim do dono, e nunca escrito pela IA', () => {
    expect([ehAvisoDaSaude('saude_acidente'), grupoEscritoDoTipo('saude_acidente')]).toEqual([true, null]);
    // Os dois mudam juntos: a constante da saúde e a lista dos obrigatórios.
    expect(ehAvisoObrigatorio('saude_acidente')).toBe(O_PRAZO_NAO_SE_DESLIGA);
  });
});
