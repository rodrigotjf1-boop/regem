import { trocarNoTexto } from '../treino-equipe/treinos-na-conversa';
import { avisosDasAulas, avisosDasCobrancas, avisosDoCurso, avisosDoShow, avisosDoSom, MOMENTOS_DO_CURSO, type AvisoDoSalao } from './avisos-do-salao';
import type { HoraDescoberta } from './curso.leitura';
import { contasAbertasNaConversa, EM_CONFERENCIA, lerPerguntaDoSalao, podeCobrarNaConversa, somNaConversa, type ContaAberta } from './salao-na-conversa';
import { aHoraDita, oSomQueBaixou, umaPessoa } from './salao-pelo-mister.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O SALÃO E OS TREINOS DIZEM NA CONVERSA E NOS AVISOS (fase ST5), sem banco e sem relógio: quando cada aviso nasce, o que ele diz e o que ele nunca diz. A conversa
// inteira, com o banco, está em `mister/mister-salao-pg.spec.ts`.

const TERCA = '2027-01-19';
const SEGUNDA = '2027-01-18';
const loja = (o: object = {}) => ({ id: 'l1', nome: 'Loja Centro', hoje: TERCA, noite: TERCA, instante: (dia: string, hora: string) => Date.parse(`${dia}T${hora}:00-03:00`), ...o });
const as = (dia: string, hora: string): number => Date.parse(`${dia}T${hora}:00-03:00`);
const tudo = (l: readonly AvisoDoSalao[]): string => l.map((a) => `${a.titulo}\n${a.detalhe}`).join('\n');

describe('a noite de show', () => {
  const noite = (o: object = {}, faltam: object[] = [{ tipo: 'couvert', nome: 'Placa do couvert na entrada', porque: 'Sem o valor avisado antes, o cliente pode não pagar' }, { tipo: 'porta', nome: 'Quem conta as pessoas na porta', porque: 'Ninguém foi escolhido' }]): any =>
    ({ noite: { id: 'n1', dia: '2027-01-20', tocaDe: '20:00', tocaAte: '23:00', abre: '18:00', fecha: '01:00', ...o }, faltam });

  it('na véspera, o que falta, em lista; dois dias antes, só se a loja escolheu; passado o show, nada', () => {
    const [a, ...mais] = avisosDoShow(loja(), 'vespera', [noite()], as(TERCA, '10:40'));
    expect([mais, a.marco, a.aQualquerHora, a.prazo, a.titulo]).toEqual([[], 'noite:n1:vespera', false, '2027-01-20', 'Show amanhã na Loja Centro: faltam duas coisas']);
    expect(a.detalhe).toContain('Faltam duas coisas:\n1. Placa do couvert na entrada: sem o valor avisado antes, o cliente pode não pagar.\n2. Quem conta as pessoas na porta: ninguém foi escolhido.');
    expect(a.detalhe).toContain('O show é amanhã, às 20:00. A casa abre às 18:00.');
    const daSegunda = loja({ hoje: SEGUNDA, noite: SEGUNDA });
    expect(avisosDoShow(daSegunda, 'vespera', [noite()], as(SEGUNDA, '10:40'))).toEqual([]);
    expect(avisosDoShow(daSegunda, 'dois_dias', [noite()], as(SEGUNDA, '10:40')).map((x) => x.titulo)).toEqual(['Show quarta, 20/01 na Loja Centro: faltam duas coisas']);
    expect(avisosDoShow(loja({ hoje: '2027-01-20', noite: '2027-01-20' }), 'vespera', [noite()], as('2027-01-20', '23:00'))).toEqual([]);
  });

  it('2 horas antes de abrir é outro aviso, e não espera o horário de avisar; sem nada faltando, ele diz', () => {
    const noDia = loja({ hoje: '2027-01-20', noite: '2027-01-20' });
    const quando = (hora: string, faltam?: object[]) => avisosDoShow(noDia, 'vespera', [noite({}, faltam)], as('2027-01-20', hora)).map((x) => [x.marco, x.aQualquerHora]);
    expect([quando('15:59'), quando('16:00')]).toEqual([[['noite:n1:vespera', false]], [['noite:n1:antes', true]]]);
    const [pronta] = avisosDoShow(noDia, 'vespera', [noite({}, [])], as('2027-01-20', '16:00'));
    expect([pronta.titulo, pronta.detalhe.includes('nada falta'), pronta.detalhe.includes('conta na porta')]).toEqual(['Show hoje na Loja Centro: está tudo pronto', true, false]);
  });

  it('a música que passa da meia-noite acaba no dia seguinte', () => {
    const tarde = noite({ tocaDe: '22:00', tocaAte: '01:00', abre: '19:00' });
    const depois = loja({ hoje: '2027-01-21', noite: '2027-01-20' });
    expect(avisosDoShow(depois, 'vespera', [tarde], as('2027-01-21', '00:59'))).toHaveLength(1);
    expect(avisosDoShow(depois, 'vespera', [tarde], as('2027-01-21', '01:00'))).toEqual([]);
  });
});

describe('as cobranças para conferir', () => {
  const caso = (n: number, o: object = {}): any => ({ id: `c${n}`, tipo: 'multa', chave: `m${n}`, situacao: 'conferir', nome: `Multa por comanda perdida ${n}`, contas: ['a'], de: null, aMais: 123_456, oque: 'x', faz: 'Tire o item do cardápio.', ...o });

  it('uma vez por semana, na segunda, ou uma por dia; na tela, nenhuma mensagem', () => {
    const [daTerca] = avisosDasCobrancas(loja(), 'semana', [caso(1)]);
    const [daSegunda] = avisosDasCobrancas(loja({ hoje: SEGUNDA }), 'semana', [caso(1)]);
    expect([daTerca.podeAbrir, daSegunda.podeAbrir, daTerca.marco === daSegunda.marco]).toEqual([false, true, true]);
    const dia = [TERCA, '2027-01-20'].map((hoje) => avisosDasCobrancas(loja({ hoje }), 'dia', [caso(1)])[0]);
    expect([dia.map((a) => a.podeAbrir), dia[0].marco === dia[1].marco]).toEqual([[true, true], false]);
    expect(avisosDasCobrancas(loja(), 'tela', [caso(1)])).toEqual([]);
  });

  it('sem valor nenhum, sem dizer quem lançou; o que a loja já resolveu não volta, e o que não cabe é contado', () => {
    const l = [...Array.from({ length: 7 }, (_, i) => caso(i + 1)), caso(8, { situacao: 'resolvida' }), caso(9, { situacao: 'naoera' })];
    const [a] = avisosDasCobrancas(loja(), 'dia', l);
    expect(a.titulo).toBe('7 cobranças para conferir na Loja Centro');
    expect(a.detalhe).toMatch(/\n5\. [^\n]+\nE mais 2, na tela\.\nEu não mexo na conta de ninguém\./);
    expect(tudo([a])).not.toMatch(/R\$|1\.?234|quem lançou|perdida [89]/);
    expect(avisosDasCobrancas(loja(), 'dia', [caso(8, { situacao: 'resolvida' })])).toEqual([]);
  });
});

describe('o som', () => {
  const som = (dia: string, hora: string, vez: number, baixouAs: string | null, o: object = {}): any => ({ id: `${dia}${hora}`, lojaId: 'l1', loja: 'Loja Centro', dia, hora, porNome: 'Rosa Exemplo', baixouAs, vez, ...o });
  it('de manhã, só o da noite passada, com a vez e a hora em que baixou; quem anotou não é dito', () => {
    const [a, ...mais] = avisosDoSom(loja(), [som(SEGUNDA, '23:10', 3, null), som(SEGUNDA, '22:20', 2, '22:24'), som('2027-01-10', '22:00', 1, null), som(SEGUNDA, '21:00', 1, null, { lojaId: 'l2' })]);
    expect([mais, a.titulo]).toEqual([[], 'O vizinho reclamou do som na Loja Centro, na noite de 18/01']);
    expect(a.detalhe).toBe('Às 22:20, a 2ª vez em 30 dias. O som baixou às 22:24.\nÀs 23:10, a 3ª vez em 30 dias. Ninguém anotou quando o som baixou.');
    expect(avisosDoSom(loja(), [som(TERCA, '10:00', 1, null)])).toEqual([]);
  });
  it('na conversa, o que fazer agora vem junto, e sem reclamação ela diz que não houve', () => {
    const l = [{ id: 'l1', nome: 'Loja Centro', hoje: TERCA, config: { baixarSom: '22:00' } }] as any;
    expect(JSON.stringify(somNaConversa([som(TERCA, '22:20', 1, null)], l))).toMatch(/hoje, às 22:20, a primeira vez em 30 dias; ninguém anotou.*Baixe agora e feche as portas/);
    expect(somNaConversa([], l)).toMatchObject({ nota: 'nenhuma reclamação anotada nos últimos 30 dias' });
  });
  it('"baixei" é da reclamação desta noite mais nova; de mais de uma loja, pergunta', () => {
    expect(oSomQueBaixou([])).toEqual({ erro: expect.stringContaining('Não há reclamação de som desta noite') });
    expect(oSomQueBaixou([som(TERCA, '23:10', 2, null), som(TERCA, '22:20', 1, null)])).toMatchObject({ linhas: ['A reclamação foi às 23:10.'], lojaId: 'l1' });
    expect(oSomQueBaixou([som(TERCA, '23:10', 1, null), som(TERCA, '22:20', 1, null, { lojaId: 'l2', loja: 'Loja Norte' })])).toEqual({ erro: expect.stringContaining('Loja Centro, Loja Norte') });
  });
});

describe('o curso que a lei pede', () => {
  const vence = (dia: string): any => ({ id: 'k1', nome: 'Bia', vence: dia });
  const momentos = (dias: 60 | 30 | 15, dia: string): string[] => avisosDoCurso(loja(), dias, [vence(dia)], []).map((a) => a.marco.split(':').pop()!);

  it('fala no dia que a loja escolheu e no seguinte, quando vence, e para 30 dias depois', () => {
    expect(MOMENTOS_DO_CURSO).toEqual({ 60: [60, 30], 30: [30, 15], 15: [15] });
    expect([momentos(60, '2027-03-21'), momentos(60, '2027-03-20'), momentos(60, '2027-02-18')]).toEqual([[], ['60'], ['30']]);
    expect([momentos(30, '2027-02-19'), momentos(30, '2027-02-18'), momentos(30, '2027-02-03')]).toEqual([[], ['30'], ['15']]);
    expect([momentos(15, '2027-02-04'), momentos(15, '2027-02-03'), momentos(15, TERCA)]).toEqual([[], ['15'], ['15']]);
    expect([momentos(15, SEGUNDA), momentos(15, '2026-12-20'), momentos(15, '2026-12-19')]).toEqual([['venceu'], ['venceu'], []]);
    const [a] = avisosDoCurso(loja(), 60, [vence('2026-12-20')], []);
    expect(a.titulo).toBe('O curso de Bia venceu em 20/12/2026 (Loja Centro)');
  });

  it('a hora sem ninguém: a que uma troca resolve é uma por dia, e só como sugestão; as outras vão juntas, uma vez por semana', () => {
    const troca = { a: { nome: 'Ana', de: '17:00 às 22:00', para: '18:00 às 00:00' }, b: { nome: 'Davi', de: '18:00 às 00:00', para: '17:00 às 22:00' } };
    const l: HoraDescoberta[] = [
      { dia: '2027-01-20', horas: 'das 22:00 às 00:00', porque: 'Trocar Ana com Davi resolve', troca },
      { dia: '2027-01-22', horas: 'das 17:00 às 23:00', porque: 'Quem está na escala nessa hora não tem o curso em dia', troca: null },
      { dia: '2027-01-23', horas: 'das 18:00 às 23:00', porque: 'Quem está na escala nessa hora não tem o curso em dia', troca: null },
    ];
    const avisos = avisosDoCurso(loja(), 60, [], l);
    expect(avisos.map((a) => a.marco)).toEqual(['hora:l1:2027-01-20', 'horas:l1:2027-01-18']);
    expect(avisos[0].detalhe).toBe('Ana está das 17:00 às 22:00, e Davi, das 18:00 às 00:00. Trocar Ana com Davi resolve: é só uma sugestão, e eu não mexo na escala. Fale com os dois primeiro, e troque em Escalas.');
    expect(avisos[1].detalhe).toMatch(/^Sexta, 22\/01, das 17:00 às 23:00\.\nSábado, 23\/01, das 18:00 às 23:00\.\n/);
  });
});

describe('a aula que espera', () => {
  const aula = (o: object): any => ({ id: 'a1', nome: 'Limpar a chapa', situacao: 'pedir', porQue: 'O Gil entra na chapa amanhã.', marca: 'abcdef0123456789', ...o });
  it('uma vez por aula; o procedimento que mudou de novo é outro aviso; nada sobre quem errou', () => {
    const [a, b, c] = avisosDasAulas(loja(), [aula({}), aula({ situacao: 'refazer', porQue: 'O procedimento mudou.' }), aula({ situacao: 'refazer', marca: 'fedcba9876543210', porQue: 'O procedimento mudou.' })]);
    expect([a.marco, b.marco, c.marco]).toEqual(['aula:a1:pedir', 'aula:a1:refazer:abcdef012345', 'aula:a1:refazer:fedcba987654']);
    expect(a.detalhe).toContain('Ela só chega depois de você mandar, no começo do turno de cada um.');
    expect(tudo([a, b, c])).not.toMatch(/errou|erraram|errada/i);
  });
});

describe('nenhuma frase de aviso traz travessão, dinheiro ou campo vazio', () => {
  it('em todos os assuntos', () => {
    const l = [
      ...avisosDoShow(loja(), 'vespera', [{ noite: { id: 'n1', dia: '2027-01-20', tocaDe: '20:00', tocaAte: '23:00', abre: '18:00', fecha: '01:00', couvert: 1200 }, faltam: [] } as any], as(TERCA, '10:40')),
      ...avisosDoCurso(loja(), 60, [{ id: 'k', nome: 'Bia', vence: TERCA }], []),
      ...avisosDasAulas(loja(), [{ id: 'a', nome: 'Limpar a chapa', situacao: 'pedir', porQue: 'Você pediu.', marca: 'a' }]),
    ];
    expect(l).toHaveLength(3);
    for (const a of l) expect(`${a.titulo} ${a.detalhe} ${a.semResposta}`).not.toMatch(/—|R\$|undefined|null|NaN|  /);
  });
});

describe('"posso cobrar?"', () => {
  const lojaCom = (regra: any): any => ({ nome: 'Loja Centro', onde: 'São Paulo, SP', regra: () => regra });
  const aba: any = { lojas: [{ nome: 'Loja Centro', itens: [] }], cobrancas: [] };
  const certa = { estado: 'certa', lei: 'Consumação mínima é proibida no estado.', norma: 'Lei de Exemplo', normaUrl: null, conferidaEm: '2026-12-30', valeAte: '2027-06-28', observacao: null };

  it('com a regra conferida, a lei e a data; em conferência, ou sem regra para a cidade, nunca a lei', () => {
    expect(podeCobrarNaConversa([lojaCom(certa)], aba, 'minima').aRegra).toEqual([{ loja: 'Loja Centro (São Paulo, SP)', naoPode: 'Consumação mínima é proibida no estado. (Lei de Exemplo)', conferidaEm: '30/12/2026' }]);
    expect(podeCobrarNaConversa([lojaCom({ estado: 'conferindo' })], aba, 'minima').aRegra).toEqual([{ loja: 'Loja Centro (São Paulo, SP)', regra: EM_CONFERENCIA }]);
    const [semRegra] = podeCobrarNaConversa([lojaCom(null)], aba, 'minima').aRegra as any[];
    expect([semRegra.regra.includes('diga que não sabe'), 'naoPode' in semRegra]).toEqual([true, false]);
  });
});

describe('o que a pessoa disse', () => {
  it('o assunto, a hora e o que cobrar: o que não está na lista não passa', () => {
    expect(lerPerguntaDoSalao({ assuntoDoSalao: 'comanda', horaDaConta: '8:12' })).toEqual({ assunto: 'comanda', oQueCobrar: null, hora: '08:12' });
    expect(lerPerguntaDoSalao({ assuntoDoSalao: 'quem errou', horaDaConta: '99:99', oQueCobrar: 'gorjeta' })).toEqual({ assunto: null, oQueCobrar: null, hora: null });
    expect(lerPerguntaDoSalao({ oQueCobrar: 'minima' }).assunto).toBe('pode_cobrar');
  });

  it('a hora da reclamação: vazia é a de agora; a que ainda não chegou é engano, e a noite passa da meia-noite', () => {
    expect([aHoraDita('', '22:20'), aHoraDita('9:05', '22:20'), aHoraDita('23:50', '00:30')]).toEqual([{ hora: '22:20' }, { hora: '09:05' }, { hora: '23:50' }]);
    for (const [dita, agora] of [['22:21', '22:20'], ['01:00', '23:00'], ['25:00', '22:20'], ['agora', '22:20']]) expect(aHoraDita(dita, agora)).toEqual({ erro: expect.any(String) });
  });

  it('o nome que duas pessoas têm, o que ninguém tem e o que ninguém disse voltam com quem existe', () => {
    const equipe = [{ nome: 'Ana Souza' }, { nome: 'Ana Lima' }, { nome: 'Davi' }];
    expect(umaPessoa(equipe, 'davi', 'x')).toEqual({ nome: 'Davi' });
    expect(umaPessoa(equipe, 'Ana', 'x')).toEqual({ erro: expect.stringContaining('Ana Souza, Ana Lima') });
    expect(umaPessoa(equipe, 'Zeca', 'x')).toEqual({ erro: expect.stringContaining('Quem está: Ana Souza, Ana Lima, Davi') });
    expect(umaPessoa(equipe, '', 'para quem vai a lista')).toEqual({ erro: expect.stringContaining('Falta dizer para quem vai a lista') });
    expect(umaPessoa([], 'Ana', 'x')).toEqual({ erro: expect.stringContaining('ninguém na equipe') });
  });

  it('a conta de quem perdeu a comanda: a da hora mais perto vem primeiro, também na virada da meia-noite, e sem o nome de cliente', () => {
    const conta = (mesa: string, hora: string): ContaAberta => ({ loja: 'Loja Centro', mesa, senha: 3, hora, itens: [{ nome: 'X-Bacon', quantas: 2 }] });
    const contas = [conta('Mesa 1', '21:00'), conta('Mesa 7', '23:58'), conta('Mesa 9', '20:12')];
    const mesas = (hora: string | null) => (contasAbertasNaConversa(contas, hora).contas as any[]).map((c) => c.mesa);
    expect([mesas(null), mesas('20:15')[0], mesas('00:02')[0]]).toEqual([['Mesa 1', 'Mesa 7', 'Mesa 9'], 'Mesa 9', 'Mesa 7']);
    expect((contasAbertasNaConversa(contas, null).contas as any[])[0]).toEqual({ loja: 'Loja Centro', mesa: 'Mesa 1', abriuAs: '21:00', itens: ['2x X-Bacon'] });
  });
});

describe('trocar um pedaço da aula', () => {
  const t = { nome: 'Montar', passos: ['Pão na chapa por 40 segundos', 'Espere 4 minutos'], pergunta: 'Quantos segundos? 40?', certa: '40 segundos', erradas: ['4 segundos', '400 segundos'], passoCerto: 0 };
  it('troca em todo lugar em que ele aparece, só a palavra inteira, e o que a pessoa escreveu entra como está', () => {
    expect(trocarNoTexto(t, '40 segundos', '30 segundos')).toMatchObject({ passos: ['Pão na chapa por 30 segundos', 'Espere 4 minutos'], pergunta: 'Quantos segundos? 40?', certa: '30 segundos', erradas: ['4 segundos', '400 segundos'] });
    expect(trocarNoTexto(t, '4', '5')).toMatchObject({ passos: ['Pão na chapa por 40 segundos', 'Espere 5 minutos'], erradas: ['5 segundos', '400 segundos'], certa: '40 segundos' });
    expect(trocarNoTexto(t, 'PÃO  NA   CHAPA', '$& $1')!.passos[0]).toBe('$& $1 por 40 segundos');
  });
  it('o que a aula não diz não troca nada', () => {
    for (const de of ['50 segundos', '', '  ', '.*']) expect(trocarNoTexto(t, de, 'x')).toBeNull();
  });
});
