import { casoNaLista, casoNaTela, type CasoNaTela } from './acidente-na-tela';
import { em, NADA, oCaso, papel, type Muda } from './caso-do-desenho.teste-spec';
import type { AcidenteDitado } from './ditado-do-acidente';
import { HOJE_DO_DESENHO } from './equipe-do-desenho.teste-spec';
import { CASO_DO_DESENHO, NUMERO_DO_DESENHO } from './loja-do-desenho.teste-spec';
import type { LojaNaTela } from './loja-na-tela';
import {
  abriu, acidentesNaConversa, anotou, canalNaConversa, cartazDoCanal, casoNaConversa, COMO_FALAR, linhasDaFicha, lojasNaConversa, maquinaNaConversa, NA_CONVERSA, oQueFalta, passou, vouAbrir, vouAnotar, vouPassar,
  type TarefaSemTreino,
} from './saude-na-conversa';
import { aTarefaDoAviso } from './saude-pelo-mister.service';
import { falaDeSaude } from './so-datas';

// A SAÚDE E SEGURANÇA NA CONVERSA: do acidente a IA recebe a situação, os prazos e o que falta, e nunca o que aconteceu; o que a pessoa contou só aparece na
// mensagem com os botões. As frases da equipe e da loja, com os serviços de verdade, estão em `saude-pelo-mister-pg.teste-spec.ts`.

const DIA = CASO_DO_DESENHO.dia;
const HOJE = HOJE_DO_DESENHO;
const AQUI = 'https://app.exemplo/saude-trabalho?parte=acidentes&caso=a1';
const tela = (muda: Muda = {}, agora = em(HOJE, '10:30')): CasoNaTela => casoNaTela(oCaso(muda), { presidente: true, grava: true, agora });
/** O que ela fazia, onde foi, a parte do corpo, onde e quando foi atendida e quem viu. */
const O_QUE_ACONTECEU = /cesto|óleo|cozinha, na fritadeira|mão|UPA|22:25|Téo/i;

const MOMENTOS: Array<[string, () => CasoNaTela]> = [
  ['na hora', () => tela({ hoje: DIA, caso: { ...NADA, hora: null }, resto: { fotos: [] } }, em(DIA, '21:55'))],
  ['no dia seguinte', () => tela()],
  ['com o contador', () => tela({ papeis: [papel()] })],
  ['depois do número', () => tela({ papeis: [papel()], caso: { numero: NUMERO_DO_DESENHO, numeroEm: HOJE, oQueFalhou: 'O cesto não tinha trava' }, fora: { primeiroDia: HOJE, dias: 5 } })],
];

describe('um acidente, para a IA', () => {
  it.each(MOMENTOS)('%s: o que aconteceu não vai', (_, t) => {
    const d = JSON.stringify(casoNaConversa(t()));
    expect(d).not.toMatch(O_QUE_ACONTECEU);
    expect(d).toContain('Bia');
    expect(falaDeSaude(d.replace(COMO_FALAR.acidentes, ''))).toBeNull();
  });
  it('em que pé está, os prazos, as horas trabalhadas e a pergunta que falta', () => {
    expect(casoNaConversa(tela())).toMatchObject({
      quem: 'Bia', sub: 'Auxiliar de cozinha · Loja Centro', situacao: expect.stringMatching(/^Comunicar até hoje, terça, 23\/02\. Mesmo que a pessoa não fique fora\./),
      jaTinhaTrabalhado: '4h38 (Pelo ponto: entrou às 16:02, com 1 hora de intervalo)', faltaResponder: ['se estava com o equipamento de proteção'], fotosDoLugar: 1,
      oQueFazerAgora: expect.arrayContaining([expect.stringMatching(/^Mandar ao contador: /)]),
    });
  });
  it('sem batida no ponto, diz que não sabe: nunca zero', () => {
    const d = casoNaConversa(tela({ resto: { horas: { sabe: false, porque: 'sem_batida' } as never } }));
    expect(d.jaTinhaTrabalhado).toMatch(/^Não sei/);
  });
  it('o que ainda falta, com as palavras da tela', () => {
    expect(oQueFalta(tela({ hoje: DIA, caso: { ...NADA, hora: null } }, em(DIA, '21:55')).respostas)).toEqual([
      'a hora', 'onde foi', 'o que a pessoa fazia', 'quem viu', 'a parte do corpo', 'se a pessoa foi atendida', 'se estava com o equipamento de proteção',
    ]);
    expect(casoNaConversa(tela({ caso: { equipamento: 'estava' } }))).toMatchObject({ fichaCompleta: true });
  });
  it('a lista: quantos em cada situação e o que falta em cada um', () => {
    const l = { presidente: true, podeGravar: true, lojas: [], contagem: { todos: 1, comunicar: 1, com_contador: 0, comunicado: 0 }, linhas: [casoNaLista(oCaso().x)], total: 1 };
    const d = acidentesNaConversa(l);
    expect(d).toMatchObject({ quantos: { faltaComunicar: 1, comOContador: 0, comunicados: 0 }, casos: [{ quem: 'Bia', quando: 'Segunda, 22/02, às 21:40', situacao: 'É hoje' }] });
    expect(JSON.stringify(d)).not.toMatch(O_QUE_ACONTECEU);
    // Mais do que cabe: diz quantos ficaram na tela.
    const muitos = acidentesNaConversa({ ...l, linhas: Array.from({ length: 15 }, () => l.linhas[0]) });
    expect(muitos).toMatchObject({ mais: 'Há mais 3 na tela.' });
    expect(muitos.casos).toHaveLength(12);
  });
  it('como falar: sem orientação médica, sem negar o acidente e sem "foi comunicado"', () => {
    expect(COMO_FALAR.acidentes).toMatch(/Não dê orientação médica, não diga que não foi acidente de trabalho nem de quem foi a culpa, e nunca diga "foi comunicado" sem o número/);
    expect(COMO_FALAR.equipe).toContain('Não sei e não guardo. Tenho só o dia em que saiu e o dia em que volta');
  });
});

describe('abrir a ficha', () => {
  const DITO: AcidenteDitado = {
    pessoa: { id: 'bia', nome: 'Bia' }, dia: DIA, hora: '21:40',
    respostas: { fazia: 'Tirando o cesto da fritadeira nova', onde: 'na fritadeira nova', viu: 'Téo', atendida: true, atendidaOnde: 'na UPA', parte: 'mao_direita', equipamento: 'sem' },
  };
  it('a mensagem mostra tudo o que vai para a ficha; a versão sem nome não diz quem nem o quê', () => {
    const v = vouAbrir(DITO, 'Loja Centro', DIA, 'Auxiliar de cozinha');
    expect(v.titulo).toBe('Abrir a ficha de quem se machucou');
    expect(v.linhas).toEqual([
      'Quem: Bia, auxiliar de cozinha', 'Loja: Loja Centro', 'Quando: hoje, às 21:40', 'Onde: na fritadeira nova', 'O que fazia: Tirando o cesto da fritadeira nova', 'Parte do corpo: mão direita', 'Quem viu: Téo',
      'Foi atendida: sim, na UPA', 'Equipamento de proteção: não estava usando',
    ]);
    expect(v.semNome).toEqual(['Loja: Loja Centro', 'Quando: hoje', '6 respostas da ficha']);
  });
  it('só com o nome: diz que falta a hora', () => {
    const v = vouAbrir({ ...DITO, hora: null, respostas: {} }, 'Loja Centro', HOJE, '');
    expect(v.linhas).toEqual(['Quem: Bia', 'Loja: Loja Centro', 'Quando: ontem (falta a hora)']);
    expect(v.semNome).toEqual(['Loja: Loja Centro', 'Quando: ontem']);
  });

  const FEITO = 'Caso aberto. A loja tem até terça, 23/02 para comunicar.';
  it('aberta: o prazo, o aviso ao presidente, a foto, o papel do médico e o que falta', () => {
    const caso = tela({ hoje: DIA, resto: { fotos: [] } }, em(DIA, '22:31'));
    expect(abriu({ feito: FEITO, repetido: false, caso, semRespostas: null, avisa: true, aqui: AQUI })).toBe(
      [
        'Caso aberto. A loja tem até terça, 23/02 para comunicar. Vale mesmo que a pessoa não fique fora. O presidente recebe o meu aviso em alguns minutos.',
        'Se der, mande aqui uma foto do lugar, sem a pessoa na foto. O papel do médico não precisa vir para cá: ele vai dela direto ao contador.',
        'Ainda falta saber: se estava com o equipamento de proteção. Pode me responder aqui.', `A ficha: ${AQUI}`,
      ].join('\n\n'),
    );
  });
  it('não promete o aviso que não sai, nem a quem já é o presidente', () => {
    const caso = tela({ hoje: DIA }, em(DIA, '22:31'));
    for (const avisa of [false, null]) expect(abriu({ feito: FEITO, repetido: false, caso, semRespostas: null, avisa, aqui: AQUI })).not.toContain('presidente');
  });
  it('o toque repetido, e as respostas que ficaram de fora', () => {
    expect(abriu({ feito: 'Já estava aberto.', repetido: true, caso: null, semRespostas: null, avisa: true, aqui: AQUI })).toMatch(/^Esta ficha já estava aberta\.\n\n/);
    const r = abriu({ feito: FEITO, repetido: false, caso: null, semRespostas: 'este caso mudou.', avisa: false, aqui: AQUI });
    expect(r).toContain('O que você me contou ainda não entrou na ficha: este caso mudou.');
    expect(r).toContain(AQUI);
  });
});

describe('guardar uma resposta', () => {
  it('mostra de quem é, e só o que muda', () => {
    const v = vouAnotar(tela(), { equipamento: 'nao_sei' });
    expect(v).toEqual({
      titulo: 'Guardar na ficha do acidente', linhas: ['De quem: Bia, ontem', 'Equipamento de proteção: ninguém sabe se estava usando'], semNome: ['Loja: Loja Centro', '1 resposta da ficha'],
    });
    expect(vouAnotar(tela(), { hora: '21:35' }).linhas).toEqual(['De quem: Bia, ontem', 'Quando: ontem, às 21:35']);
    expect(vouAnotar(tela(), { dia: HOJE }).linhas[1]).toBe('Quando: hoje, às 21:40');
  });
  it('com a ficha pronta, o próximo passo é na tela: mandar ao contador', () => {
    expect(anotou('Guardado. Falta mandar ao contador, com o seu PIN.', tela({ caso: { equipamento: 'estava' } }), AQUI)).toBe(
      `Guardado. Falta mandar ao contador, com o seu PIN.\n\nPara ver e mandar ao contador: ${AQUI}`,
    );
    expect(anotou('Guardado na ficha.', tela({ caso: { viu: null, atendida: null } }), AQUI)).toBe(
      `Guardado na ficha.\n\nAinda falta saber: quem viu, se a pessoa foi atendida e se estava com o equipamento de proteção. Pode me responder aqui.\n\nA ficha: ${AQUI}`,
    );
    expect(anotou('Guardado na ficha.', null, AQUI)).toBe(`Guardado na ficha.\n\nA ficha: ${AQUI}`);
  });
  it('as linhas da ficha: um "não" também é resposta', () => {
    expect(linhasDaFicha({ atendida: false })).toEqual(['Foi atendida: não']);
    expect(linhasDaFicha({ atendida: true, atendidaHora: '22:25' })).toEqual(['Foi atendida: sim, às 22:25']);
    expect(linhasDaFicha({})).toEqual([]);
  });
});

describe('a tarefa da máquina', () => {
  const ANA = { id: 'ana', nome: 'Ana' };
  const TAREFA: TarefaSemTreino = {
    id: 't1', titulo: 'Conferência do moedor', horario: '10:20', loja: { id: 'centro', nome: 'Loja Centro' }, dono: { id: 'teo', nome: 'Téo' }, maquina: 'moedor',
    porque: 'Téo não tem o treino do moedor. Quem tem o treino e está no turno: Ana.', treinaram: [ANA, { id: 'rafael', nome: 'Rafael' }], quem: [ANA],
  };
  const LOJA = { loja: { id: 'centro', nome: 'Loja Centro' }, itens: [] } as unknown as LojaNaTela;
  it('quem pode receber, e quem tem o treino e não está no turno', () => {
    expect(maquinaNaConversa(LOJA, [TAREFA])).toMatchObject({
      loja: 'Loja Centro', nenhumaMaquina: expect.any(String),
      tarefasDeHojeSemTreino: [{ tarefa: 'Conferência do moedor', as: '10:20', estaCom: 'Téo', porQue: TAREFA.porque, quemPodeReceber: ['Ana'], treinaramForaDoTurno: ['Rafael'] }],
    });
    expect(maquinaNaConversa(LOJA, [{ ...TAREFA, dono: null, horario: null }])).toMatchObject({ tarefasDeHojeSemTreino: [expect.objectContaining({ estaCom: 'ninguém' })] });
  });
  it('passar: a tarefa, com quem está, para quem vai e se está no turno', () => {
    expect(vouPassar(TAREFA, ANA).linhas).toEqual([
      'Tarefa: "Conferência do moedor", às 10:20, de hoje', 'Loja: Loja Centro', 'Está com: Téo', 'Vai para: Ana', 'Ana tem o treino do moedor e está no turno',
    ]);
    expect(vouPassar({ ...TAREFA, dono: null }, { id: 'rafael', nome: 'Rafael' }).linhas.slice(2)).toEqual(['Está sem dono', 'Vai para: Rafael', 'Rafael tem o treino do moedor, e não está no turno']);
  });
  it('pelo botão do aviso: uma tarefa e uma pessoa no turno já são a pergunta', () => {
    expect(aTarefaDoAviso([TAREFA])).toEqual({ lojaId: 'centro', ditado: { tarefa: 't1', titulo: 'Conferência do moedor', dono: 'teo', para: ANA }, ...vouPassar(TAREFA, ANA) });
  });
  it('pelo botão, com o que escolher: diz o que há e o que escrever', () => {
    const frase = (...tarefas: TarefaSemTreino[]): string => (aTarefaDoAviso(tarefas) as { frase: string }).frase;
    const RAFAEL = { id: 'rafael', nome: 'Rafael' };
    expect(frase({ ...TAREFA, quem: [ANA, RAFAEL] })).toBe(`${TAREFA.porque}\n\nPara passar, escreva para quem. Por exemplo: "passa a tarefa do moedor para Ana".`);
    expect(frase({ ...TAREFA, quem: [] })).toBe(`${TAREFA.porque}\n\nPara passar, escreva para quem. Por exemplo: "passa a tarefa do moedor para Ana".`);
    expect(frase(TAREFA, { ...TAREFA, id: 't2', titulo: 'Moer a carne', horario: null })).toBe(
      'Há 2 tarefas de hoje esperando alguém com o treino: "Conferência do moedor", às 10:20 e "Moer a carne".\n\n' +
        'Para passar, escreva qual e para quem. Por exemplo: "passa a tarefa Conferência do moedor para Ana".',
    );
    expect(frase({ ...TAREFA, quem: [], treinaram: [] })).toBe(`${TAREFA.porque} Depois do treino, anote em Pessoas › Saúde e segurança.`);
    expect(frase()).toBe('Nenhuma tarefa dessa máquina espera alguém agora: ela já foi feita, ou está com quem tem o treino.');
  });
  it('passada: a frase do desenho', () => {
    expect(passou(TAREFA, 'Ana')).toBe('Passei "Conferência do moedor" para Ana. Enquanto Téo não treinar, a tarefa do moedor não cai para essa pessoa.');
    expect(passou({ ...TAREFA, dono: null }, 'Ana')).toBe('Passei "Conferência do moedor" para Ana.');
  });
});

describe('o presidente que não disse a loja', () => {
  const item = (chave: string, nome: string, tom: string, selo: string) => ({ chave, nome, sub: 'uma frase.', tom, selo });
  const loja = (nome: string, itens: object[]): LojaNaTela => ({ loja: { id: nome, nome }, faixa: { tom: 'warn', titulo: 'Rever o programa', texto: 'Mudou a cozinha.' }, itens }) as unknown as LojaNaTela;
  const [CENTRO, NORTE] = [
    loja('Loja Centro', [item('programa', 'Programa de riscos', 'crit', 'Rever'), item('maquina:moedor', 'Moedor', 'warn', '1 sem treino'), item('banheiro', 'Banheiro', 'ok', 'Em dia')]),
    loja('Loja Norte', [item('programa', 'Programa de riscos', 'ok', 'Em dia'), item('frio', 'Câmara fria', 'info', 'Lembra a pausa')]),
  ];
  it('vê o que pede atenção em cada uma ou, com o item, como ele está em cada uma', () => {
    const itens = (qual: Parameters<typeof lojasNaConversa>[1]) => (lojasNaConversa([CENTRO, NORTE], qual, 2).lojas as Array<{ itens: string[] }>).map((x) => x.itens);
    expect(itens(null)).toEqual([['Programa de riscos: uma frase (Rever)', 'Moedor: uma frase (1 sem treino)'], []]);
    expect(itens('programa')).toEqual([['Programa de riscos: uma frase (Rever)'], ['Programa de riscos: uma frase (Em dia)']]);
    expect(itens('maquina')).toEqual([['Moedor: uma frase (1 sem treino)'], []]);
  });
  it('com mais lojas do que cabem, diz quantas ficaram na tela', () => {
    expect(lojasNaConversa([CENTRO], null, 1)).not.toHaveProperty('mais');
    expect(lojasNaConversa(Array.from({ length: NA_CONVERSA.lojas }, () => NORTE), null, 7).mais).toBe('Há mais 1 loja na tela.');
  });
});

describe('o canal para reclamar sem dar o nome', () => {
  const CANAL = 'canal.exemplo.com.br, aceita sem nome';
  it('com o canal: passa o canal e o cartaz, e não anota o assunto nem o nome', () => {
    const d = canalNaConversa(CANAL, false);
    expect(d).toMatchObject({ canal: CANAL, textoDoCartaz: cartazDoCanal(CANAL) });
    expect(d.comoFalar).toMatch(/^Não anote o assunto nem o nome de ninguém, e não pergunte o que houve/);
    expect(d.comoFalar).toMatch(/escrever_recado, sem dizer por quê/);
    // O cartaz não diz que alguém reclamou.
    expect(cartazDoCanal(CANAL)).toBe('Precisa falar de algo que não está certo no trabalho? Existe um canal para isso, e ninguém precisa dizer o nome: canal.exemplo.com.br, aceita sem nome. Vale para toda a equipe.');
  });
  it('sem o canal cadastrado: diz isso e onde se cadastra', () => {
    expect(canalNaConversa(null, true)).toEqual({ canal: null, comoFalar: expect.stringMatching(/A empresa ainda não cadastrou o canal\. Ele se cadastra em Configurações › Saúde e segurança/) });
    expect(canalNaConversa(null, false).comoFalar).toMatch(/Quem cadastra é o presidente, em Configurações › Saúde e segurança/);
  });
});

it('nenhuma frase daqui tem travessão nem libera ninguém', () => {
  const todas = [...Object.values(COMO_FALAR), cartazDoCanal('x'), JSON.stringify(canalNaConversa(null, true))].join('\n');
  expect(todas).not.toMatch(/[—–]/);
});
