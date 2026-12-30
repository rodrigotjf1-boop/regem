import {
  acharPessoa, acidenteDitado, ASSUNTOS_DA_SAUDE, ITENS_DA_LOJA, lerPerguntaDaSaude, MAIOR_NO_DITADO, quemNoAcidente, respostasDitadas, tarefaDitada, TEXTOS_DO_ACIDENTE_DITADO as T,
} from './ditado-do-acidente';
import { TAMANHOS } from './dto/acidente.dto';

// O ACIDENTE CONTADO NA CONVERSA: o que a IA repassa só vale quando a pessoa disse, o vazio é "não disse" e a recusa diz o que perguntar. O dia e a hora da
// loja vão a tudo: nenhum teste daqui depende de quando ele roda.

const HOJE = '2027-02-22';
const ONTEM = '2027-02-21';
const AGORA = { hoje: HOJE, hora: '22:31' };
const BIA = { id: 'bia', nome: 'Bia Rocha' };
const EQUIPE = [BIA, { id: 'teo', nome: 'Téo Lima' }, { id: 'ana', nome: 'Ana dos Santos' }, { id: 'marina', nome: 'Marina Dias' }];
/** A primeira é a de agora; as outras, da conversa. */
const FALAS = ['21:40, tirando o cesto da fritadeira nova. o téo viu. levei ela na upa', 'a bia queimou a mão na fritadeira'];
/** Como a IA manda: todos os campos, e vazio o que ninguém disse (V134). */
const VAZIO = { quem: '', dia: '', hora: '', onde: '', fazia: '', viu: '', parte: '', atendida: '', atendidaOnde: '', atendidaHora: '', equipamento: '' };
const DO_DESENHO = { ...VAZIO, quem: 'Bia', hora: '21:40', onde: 'na fritadeira nova', fazia: 'Tirando o cesto da fritadeira nova', viu: 'Téo', atendida: 'sim', atendidaOnde: 'na UPA' };

const ditar = (muda: Record<string, unknown> = {}, falas: readonly string[] = FALAS, pessoas = EQUIPE, eu: string | null = 'marina') =>
  acidenteDitado({ ...DO_DESENHO, ...muda }, falas, AGORA, pessoas, eu);
const oErro = (r: object): string | null => ('erro' in r ? String((r as { erro: string }).erro) : null);

describe('a pergunta', () => {
  it('sem nada, ou com o que não existe, é a equipe', () => {
    const nada = { assunto: 'equipe', quem: '', item: null };
    expect(lerPerguntaDaSaude({})).toEqual(nada);
    expect(lerPerguntaDaSaude({ assuntoDaSaude: '', quemDaEquipe: ' ', itemDaLoja: '', loja: '' })).toEqual(nada);
    expect(lerPerguntaDaSaude({ assuntoDaSaude: 'saúde', quemDaEquipe: { a: 1 }, itemDaLoja: 'cozinha' })).toEqual(nada);
  });
  it.each(ASSUNTOS_DA_SAUDE.map((a) => [a]))('o assunto: %s', (a) => {
    expect(lerPerguntaDaSaude({ assuntoDaSaude: a.toUpperCase(), quemDaEquipe: 'Bia' })).toEqual({ assunto: a, quem: 'Bia', item: null });
  });
  it.each(ITENS_DA_LOJA.map((i) => [i]))('só o item "%s" já diz que é da loja', (i) => {
    expect(lerPerguntaDaSaude({ itemDaLoja: i })).toEqual({ assunto: 'loja', quem: '', item: i });
  });
});

describe('de quem se fala', () => {
  const nome = (r: ReturnType<typeof acharPessoa>): unknown => ('pessoa' in r ? r.pessoa.nome : 'varias' in r ? r.varias.map((p) => p.nome) : Object.keys(r)[0]);
  it('o primeiro nome, dito aqui, acha a pessoa', () => {
    expect(nome(acharPessoa('bia', EQUIPE, FALAS, null))).toBe('Bia Rocha');
    expect(nome(acharPessoa('Téo', EQUIPE, FALAS, null))).toBe('Téo Lima');
  });
  it('a IA completa o nome que leu na consulta: vale quando o pedaço dito só serve para uma pessoa', () => {
    expect(nome(acharPessoa('Bia Rocha', EQUIPE, FALAS, null))).toBe('Bia Rocha');
    const duas = [...EQUIPE, { id: 'bia2', nome: 'Bia Lima' }];
    expect(nome(acharPessoa('Bia Rocha', duas, FALAS, null))).toEqual(['Bia Rocha', 'Bia Lima']);
    expect(nome(acharPessoa('Bia Rocha', duas, ['foi a bia rocha'], null))).toBe('Bia Rocha');
  });
  it('o nome que ninguém disse não vale, nem pelo "dos" dele', () => {
    expect(nome(acharPessoa('Marina Dias', EQUIPE, FALAS, null))).toBe('deFora');
    expect(nome(acharPessoa('Ana dos Santos', EQUIPE, ['um dos meninos se machucou'], null))).toBe('deFora');
  });
  it('quem só pergunta pode usar o nome que a IA leu', () => {
    expect(nome(acharPessoa('Marina Dias', EQUIPE, null, null))).toBe('Marina Dias');
    expect(nome(acharPessoa('Joaquim', EQUIPE, null, null))).toBe('nenhuma');
  });
  it('"eu" é quem está falando', () => {
    for (const dito of ['eu', 'Eu mesma']) expect(nome(acharPessoa(dito, EQUIPE, ['me queimei agora'], 'marina'))).toBe('Marina Dias');
    // Sem cadastro de empregado, ninguém.
    expect(nome(acharPessoa('eu', EQUIPE, ['me queimei agora'], 'presidente'))).toBe('nenhuma');
  });
  it('duas pessoas com o mesmo nome: pergunta qual, e o nome inteiro igual decide', () => {
    const anas = [{ id: 'a1', nome: 'Ana' }, { id: 'a2', nome: 'Ana Prado' }];
    expect(nome(acharPessoa('ana', anas, ['a ana se cortou'], null))).toBe('Ana');
    expect(nome(acharPessoa('ana', [{ id: 'a3', nome: 'Ana Luz' }, anas[1]], ['a ana se cortou'], null))).toEqual(['Ana Luz', 'Ana Prado']);
  });
});

describe('o acidente contado', () => {
  it('a conversa do desenho: só o que a gerente disse, e o que ela não disse fica por perguntar', () => {
    expect(ditar()).toEqual({
      acidente: {
        pessoa: BIA, dia: HOJE, hora: '21:40',
        respostas: { onde: 'na fritadeira nova', fazia: 'Tirando o cesto da fritadeira nova', viu: 'Téo', atendida: true, atendidaOnde: 'na UPA' },
      },
    });
  });
  it('só o nome já basta: as respostas vêm depois', () => {
    expect(acidenteDitado({ ...VAZIO, quem: 'Bia' }, ['a bia queimou a mão na fritadeira'], AGORA, EQUIPE, null)).toEqual({ acidente: { pessoa: BIA, dia: HOJE, hora: null, respostas: {} } });
  });
  it.each([
    ['nada', undefined, T.quem], ['um texto solto', 'a bia', T.quem], ['uma lista', [1], T.quem],
  ])('%s: pergunta quem foi', (_, veio, erro) => {
    expect(acidenteDitado(veio, FALAS, AGORA, EQUIPE, null)).toEqual({ erro });
  });
  it('quem não está entre os empregados da loja: o motivo, e o caminho de quem não é empregado', () => {
    expect(ditar({ quem: 'Otávio' })).toEqual({ erro: T.naoAchei });
    expect(T.naoAchei).toContain('contador hoje');
    expect(ditar({ quem: 'Marina' }, FALAS, EQUIPE, null)).toEqual({ erro: T.quemDeFora });
    expect(ditar({ quem: 'Bia' }, FALAS, [...EQUIPE, { id: 'x', nome: 'Bia Lima' }])).toEqual({ erro: T.varias('Bia Rocha e Bia Lima') });
  });

  it.each([
    [{ dia: '2027-02-30' }, T.dia], [{ dia: 'ontem' }, T.dia], [{ dia: '2027-02-23' }, T.diaQueNaoChegou], [{ hora: '25h' }, T.hora], [{ hora: 'de noite' }, T.hora], [{ atendidaHora: '9 e pouco' }, T.hora],
    // Contado de manhã, "às 23h" foi ontem: quem diz é a pessoa.
    [{ hora: '23:10' }, T.horaQueNaoChegou],
  ])('o dia e a hora: %p', (muda, erro) => {
    expect(ditar(muda)).toEqual({ erro });
  });
  it('a hora de um dia que já passou vale inteira', () => {
    expect(ditar({ dia: ONTEM, hora: '23h10' })).toMatchObject({ acidente: { dia: ONTEM, hora: '23:10' } });
  });

  it('o que o médico disse, o remédio e a culpa não entram, e a recusa não repete a palavra', () => {
    const falas = [...FALAS, 'foi queimadura de segundo grau, tomou dipirona, a culpa foi do téo que largou o cesto'];
    const saude = [{ fazia: 'Teve queimadura de segundo grau' }, { onde: 'na UPA, tomou dipirona' }];
    for (const muda of saude) {
      const erro = oErro(ditar(muda, falas))!;
      expect(erro).toBe(T.saude(Object.keys(muda)[0] as 'fazia'));
      expect(erro).not.toMatch(/queimadura|grau|dipirona/i);
    }
    expect(ditar({ fazia: 'A culpa foi do Téo, que largou o cesto' }, falas)).toEqual({ erro: T.culpa('fazia') });
  });
  it('o que ninguém contou não entra', () => {
    expect(ditar({ fazia: 'Limpava a chapa com pano molhado' })).toEqual({ erro: T.deFora('fazia') });
    expect(ditar({ viu: 'Rafael' })).toEqual({ erro: T.deFora('viu') });
  });
  it('o lado do corpo a IA não adivinha', () => {
    expect(ditar({ parte: 'mao_direita' })).toMatchObject({ acidente: { respostas: expect.not.objectContaining({ parte: expect.anything() }) } });
    expect(ditar({ parte: 'mao_direita' }, [...FALAS, 'a mão direita'])).toMatchObject({ acidente: { respostas: { parte: 'mao_direita' } } });
    expect(ditar({ parte: 'mao_direita' }, [...FALAS, 'foi a esquerda'])).toMatchObject({ acidente: { respostas: expect.not.objectContaining({ parte: expect.anything() }) } });
    // Sem lado, a IA escolhe na lista: a mensagem mostra antes do toque.
    expect(ditar({ parte: 'costas' })).toMatchObject({ acidente: { respostas: { parte: 'costas' } } });
    expect(ditar({ parte: 'nariz torto' })).toMatchObject({ acidente: { respostas: expect.not.objectContaining({ parte: expect.anything() }) } });
  });
  it('"levei ela na UPA" já diz que foi atendida; um "não" não leva o lugar', () => {
    expect(ditar({ atendida: '' })).toMatchObject({ acidente: { respostas: { atendida: true, atendidaOnde: 'na UPA' } } });
    const r = ditar({ atendida: 'NÃO', atendidaHora: '22:10' });
    expect(r).toMatchObject({ acidente: { respostas: { atendida: false } } });
    expect(JSON.stringify(r)).not.toMatch(/atendidaOnde|atendidaHora/);
    expect(ditar({ atendida: 'talvez', atendidaOnde: '' })).toMatchObject({ acidente: { respostas: expect.not.objectContaining({ atendida: expect.anything() }) } });
  });
  it('o equipamento, só um dos três', () => {
    for (const equipamento of ['estava', 'sem', 'nao_sei']) expect(ditar({ equipamento })).toMatchObject({ acidente: { respostas: { equipamento } } });
    expect(ditar({ equipamento: 'com luva' })).toMatchObject({ acidente: { respostas: expect.not.objectContaining({ equipamento: expect.anything() }) } });
  });
  it('os tamanhos são os da tela', () => {
    for (const [campo, max] of Object.entries(MAIOR_NO_DITADO)) expect(TAMANHOS[campo as keyof typeof TAMANHOS]).toBe(max);
    const comprido = 'tirando o cesto da fritadeira nova '.repeat(20);
    const r = ditar({ fazia: comprido }) as { acidente: { respostas: { fazia: string } } };
    expect(r.acidente.respostas.fazia.length).toBeLessThanOrEqual(300);
  });
});

describe('as respostas de um caso que já existe', () => {
  const responder = (muda: Record<string, unknown>, falas: readonly string[] = FALAS, doCaso = HOJE) => respostasDitadas({ ...VAZIO, ...muda }, falas, AGORA, doCaso);
  it('só o que veio, sem mexer no resto', () => {
    expect(responder({ equipamento: 'estava' }, ['estava com a luva sim'])).toEqual({ respostas: { equipamento: 'estava' } });
    expect(responder({ hora: '21:40', viu: 'Téo' })).toEqual({ respostas: { hora: '21:40', viu: 'Téo' } });
    expect(responder({ quem: 'Bia', dia: ONTEM })).toEqual({ respostas: { dia: ONTEM } });
  });
  it('nada para guardar', () => {
    expect(responder({ quem: 'Bia' })).toEqual({ erro: T.nada });
    expect(respostasDitadas(null, FALAS, AGORA, HOJE)).toEqual({ erro: T.nada });
  });
  it('a hora sem o dia é a do dia do caso', () => {
    expect(responder({ hora: '23:10' })).toEqual({ erro: T.horaQueNaoChegou });
    expect(responder({ hora: '23:10' }, FALAS, ONTEM)).toEqual({ respostas: { hora: '23:10' } });
  });
  it('as mesmas recusas de quando o caso abre', () => {
    expect(responder({ fazia: 'estava com febre' }, ['estava com febre'])).toEqual({ erro: T.saude('fazia') });
    expect(responder({ onde: 'no depósito' })).toEqual({ erro: T.deFora('onde') });
  });
  it('de quem é o caso', () => {
    expect(quemNoAcidente({ quem: ' Bia ' })).toBe('Bia');
    for (const v of [null, {}, [], 'Bia']) expect(quemNoAcidente(v)).toBe('');
  });
});

it('a tarefa da máquina: qual e para quem', () => {
  expect(tarefaDitada({ tarefa: 'Conferência do moedor', paraQuem: 'Ana' })).toEqual({ tarefa: 'Conferência do moedor', paraQuem: 'Ana' });
  expect(tarefaDitada(undefined)).toEqual({ tarefa: '', paraQuem: '' });
});

it('o que a IA lê não tem travessão nem promete nada', () => {
  const todas = [...Object.values(T)].map((t) => (typeof t === 'string' ? t : (t as (x: string) => string)('fazia'))).join('\n');
  expect(todas).not.toMatch(/[—–]/);
  expect(todas).not.toMatch(/comunicad|apt[oa]\b/i);
});
