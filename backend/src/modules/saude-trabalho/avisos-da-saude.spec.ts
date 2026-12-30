import { somarDias } from '../../common/data';
import { diasEntre } from '../../common/regras-escala';
import { PARAMETRO_MAX } from '../mister/mister-modelos';
import { avisosDaSaude, comATarefa, ultimaMarca, type AvisoDaSaude, type Rescisao } from './avisos-da-saude';
import { doDesenho, EQUIPE_DO_DESENHO, exame, feitoEm, HOJE_DO_DESENHO as HOJE, lida, peca, saiuDaEquipe, treino, V_DO_DESENHO, type PessoaDoDesenho, type Resto } from './equipe-do-desenho.teste-spec';
import { AJUSTES_DE_FABRICA, AVISOS, type AjustesDaSaude } from './regras-da-saude';
import type { Maquina } from './no-titulo';
import type { TarefaSemTreino } from './saude-na-conversa';
import type { MarcacaoLida, PessoaLida, QuemSaiu } from './saude-trabalho.leitura';
import { DIZ_QUEM_ESTA_APTO, falaDeSaude } from './so-datas';

// O AVISO, sem banco: o que sai de cada pessoa do desenho, em cada dia, e o que nunca está escrito nele. Quem manda, quando e a quem é com a
// volta dos avisos do Mister: a prova dela é a `avisos-pg.teste-spec.ts`.

const LIGADO: AjustesDaSaude = { ...AJUSTES_DE_FABRICA, lembrar: true };
interface Mais {
  ajustes?: Partial<AjustesDaSaude>;
  sairam?: QuemSaiu[];
  rescisao?: Rescisao | null;
}
const avisos = (pessoas: PessoaLida[], x: Mais = {}): AvisoDaSaude[] => avisosDaSaude({ ajustes: { ...LIGADO, ...x.ajustes }, pessoas, sairam: x.sairam ?? [] }, x.rescisao ?? null);
/** Uma pessoa do desenho num dia qualquer, com o que muda nela. */
const em = (hoje: string, id: string, muda: Partial<PessoaDoDesenho> = {}, resto: Resto = {}): PessoaLida => lida({ ...doDesenho(id), ...muda }, resto, { ...V_DO_DESENHO, hoje });
const oDe = (hoje: string, id: string, muda: Partial<PessoaDoDesenho> = {}, resto: Resto = {}): AvisoDaSaude => {
  const todos = avisos([em(hoje, id, muda, resto)]);
  expect(todos).toHaveLength(1);
  return todos[0];
};
/** O que se lê: o título sem a loja, e o texto embaixo dele. */
const lido = (a: AvisoDaSaude): [string, ...string[]] => [a.titulo.replace(/^.* · /, ''), ...a.detalhe.split('\n\n')];
/** De quem o aviso fala, e quantos dias faltavam quando chegou a marca dele. */
const deQuem = ({ dia, sobre }: AvisoDaSaude): string => sobre.map((x) => (dia && x.outraVez ? `${x.id} ${diasEntre(x.outraVez, dia)}` : x.id)).join(', ');

const AQUI = 'em Pessoas › Saúde e segurança.';
const MARQUE = `Marque na clínica, ou anote o dia se já foi feito, ${AQUI}`;
const NAO_PONHA = 'Sem o exame, não ponha na escala.';

describe('a marca de cada ajuste', () => {
  it('é a última que chegou; antes da primeira não há aviso, e o que passou da data fica nela', () => {
    const marcas = (avisar: AjustesDaSaude['avisar'], dias: number[]): Array<number | null> =>
      dias.map((n) => {
        const [dia, marca] = [somarDias(HOJE, n), ultimaMarca(somarDias(HOJE, n), HOJE, AVISOS[avisar])];
        return marca ? diasEntre(marca, dia) : null;
      });
    expect(marcas('45_15_3', [46, 45, 16, 15, 4, 3, 0, -200])).toEqual([null, 45, 45, 15, 15, 3, 3, 3]);
    expect(marcas('30_7', [31, 30, 8, 7, -1])).toEqual([null, 30, 30, 7, 7]);
    expect(marcas('15', [16, 15, 1, -1])).toEqual([null, 15, 15, 15]);
  });
});

describe('o que sai da equipe do desenho', () => {
  const equipe = EQUIPE_DO_DESENHO.map((p) => lida(p));

  it('do mais urgente ao menos: quem usou a máquina sem o treino, o que tem data, e as peças para trocar no fim', () => {
    expect(avisos(equipe).map((a) => [a.titulo, ...a.detalhe.split('\n\n'), deQuem(a)])).toEqual([
      [
        'Loja Centro · Téo usou o moedor no domingo, 21/02, sem o treino',
        'Quem fez o treino do moedor: Rafael e Ana. Sem ele, a tarefa dessa máquina não cai para essa pessoa.', `Depois do treino, anote ${AQUI}`, 'teo',
      ],
      ['Loja Norte · Caíque: o exame é antes de quinta, 25/02', `Faltam 2 dias. ${NAO_PONHA}`, MARQUE, 'caique 3'],
      ['Loja Norte · Igor: o exame é antes de segunda, 01/03', `Faltam 6 dias. ${NAO_PONHA}`, MARQUE, 'igor 15'],
      ['Loja Centro · Nilo e Dora: o exame vence na quarta, 10/03', 'Faltam 15 dias.', MARQUE, 'nilo 15, dora 15'],
      ['Loja Centro · Rafael: o treino do moedor vence na quinta, 18/03', 'Faltam 23 dias.', `Quando refizer o treino, anote ${AQUI}`, 'rafael 45'],
      ['Loja Centro · Ana: falta trocar luva de aço, desde sábado, 20/02', `Quando entregar a peça nova, anote ${AQUI}`, 'ana'],
    ]);
  });

  it('desligado, nada sai; com menos dias de aviso, saem menos', () => {
    expect(avisos(equipe, { ajustes: { lembrar: false } })).toEqual([]);
    const de = (avisar: AjustesDaSaude['avisar']): string[] => avisos(equipe, { ajustes: { avisar } }).map(deQuem);
    expect(de('30_7')).toEqual(['teo', 'caique 7', 'igor 7', 'nilo 30, dora 30', 'rafael 30', 'ana']);
    expect(de('15')).toEqual(['teo', 'caique 15', 'igor 15', 'nilo 15, dora 15', 'ana']);
  });
});

describe('o que o botão da mensagem faz', () => {
  const equipe = EQUIPE_DO_DESENHO.map((p) => lida(p));
  const botao = ({ faz, quem, maquina, naoEspera }: AvisoDaSaude): unknown[] => [faz, quem.join(), maquina, naoEspera];

  it('pede o horário do exame, e o que é antes de a pessoa voltar ao posto não espera amanhã', () => {
    expect(avisos(equipe).map(botao)).toEqual([
      [null, 'teo', 'moedor', false], ['pedir', 'caique', null, true], ['pedir', 'igor', null, true], ['pedir', 'nilo,dora', null, false], [null, 'rafael', null, false], [null, 'ana', null, false],
    ]);
  });

  it('não pede o que já está pedido, o de quem está sem loja no cadastro nem o de quem saiu', () => {
    const pedido: Resto = { marcacao: { numero: 12, exame: 'rotina', paraODia: '2027-03-01', clinica: 'Clínica do Exemplo', em: new Date('2027-02-22T15:00:00Z') } };
    const semLoja: Resto = { lojaDoCadastro: null, loja: { ...em(HOJE, 'nilo').loja, id: null, nome: '' } };
    expect([oDe(HOJE, 'nilo', {}, pedido), oDe(HOJE, 'nilo', {}, semLoja)].map(botao)).toEqual([[null, 'nilo', null, false], [null, 'nilo', null, false]]);
    expect(avisos([], { sairam: [saiuDaEquipe([feitoEm('2026-05-04')])] }).map(botao)).toEqual([[null, '', null, false]]);
  });

  describe('a tarefa de hoje da máquina', () => {
    const [ANA, RAFAEL] = [{ id: 'ana', nome: 'Ana' }, { id: 'rafael', nome: 'Rafael' }];
    const tarefa = (muda: Partial<TarefaSemTreino> = {}): TarefaSemTreino => ({
      id: 't1', titulo: 'Conferência do moedor', horario: '10:20', loja: { id: 'centro', nome: 'Loja Centro' }, dono: { id: 'teo', nome: 'Téo' }, maquina: 'moedor', porque: '', treinaram: [ANA, RAFAEL],
      quem: [ANA], ...muda,
    });
    const [doTeo] = avisos(equipe);
    const com = (...tarefas: TarefaSemTreino[]): [AvisoDaSaude['faz'], string] => {
      const a = comATarefa(doTeo, tarefas);
      expect(a.detalhe.endsWith(`\n\n${doTeo.detalhe}`)).toBe(true);
      return [a.faz, a.detalhe.split('\n\n')[0]];
    };

    it('vem na frente: com quem está e quem pode ficar com ela', () => {
      expect(com(tarefa())).toEqual(['passar', 'A tarefa "Conferência do moedor", às 10:20, de hoje, está com Téo. Ana está no turno e pode ficar com ela.']);
      expect(com(tarefa({ dono: null, horario: null, quem: [ANA, RAFAEL] }))).toEqual(['passar', 'A tarefa "Conferência do moedor", de hoje, está sem ninguém. Ana e Rafael estão no turno e podem ficar com ela.']);
      expect(com(tarefa({ quem: [] }))).toEqual(['passar', 'A tarefa "Conferência do moedor", às 10:20, de hoje, está com Téo. Quem tem o treino não está no turno.']);
      expect(com(tarefa(), tarefa({ id: 't2', titulo: 'Moer a carne', horario: '18:00' }))).toEqual([
        'passar', 'Hoje, 2 tarefas dessa máquina esperam alguém com o treino: "Conferência do moedor", às 10:20 e "Moer a carne", às 18:00.',
      ]);
    });

    it('sem ninguém com o treino, não há a quem passar; a de outra máquina ou de outra loja não muda nada', () => {
      expect(com(tarefa({ treinaram: [], quem: [] }))).toEqual([null, 'A tarefa "Conferência do moedor", às 10:20, de hoje, está com Téo.']);
      for (const outra of [tarefa({ maquina: 'serra_fita' }), tarefa({ loja: { id: 'norte', nome: 'Loja Norte' } })]) expect(comATarefa(doTeo, [outra])).toBe(doTeo);
    });
  });
});

describe('as datas, dia a dia', () => {
  it('o exame de rotina: faltam, amanhã, hoje e já venceu', () => {
    const nilo = (hoje: string): string[] => lido(oDe(hoje, 'nilo'));
    expect(nilo('2027-03-08')).toEqual(['Nilo: o exame vence na quarta, 10/03', 'Faltam 2 dias.', MARQUE]);
    expect(nilo('2027-03-09')).toEqual(['Nilo: o exame vence amanhã, quarta, 10/03', MARQUE]);
    expect(nilo('2027-03-10')).toEqual(['Nilo: o exame vence hoje', MARQUE]);
    expect(nilo('2027-03-11')).toEqual(['Nilo: o exame venceu na quarta, 10/03', 'Já faz 1 dia.', MARQUE]);
    expect(nilo('2027-03-13')).toEqual(['Nilo: o exame venceu na quarta, 10/03', 'Já faz 3 dias.', MARQUE]);
  });

  it('o exame que é antes: a escala só enquanto dá tempo', () => {
    const caique = (hoje: string): string[] => lido(oDe(hoje, 'caique'));
    expect(caique('2027-02-24')).toEqual(['Caíque: o exame é antes de amanhã, quinta, 25/02', NAO_PONHA, MARQUE]);
    expect(caique('2027-02-25')).toEqual(['Caíque: o exame é hoje, antes de começar', NAO_PONHA, MARQUE]);
    expect(caique('2027-02-28')).toEqual(['Caíque: falta o exame, que era antes de quinta, 25/02', 'Já faz 3 dias.', MARQUE]);
  });

  it('o que vence no mesmo dia sai junto; em dias diferentes, um aviso para cada', () => {
    const maquinas = (dia: string) => [treino('serra_fita', dia), treino('extintor', '2026-06-10'), treino('moedor', dia)];
    expect(lido(oDe(HOJE, 'nilo', { treinos: maquinas('2026-03-10').slice(1) }))[0]).toBe('Nilo: o exame e o treino do moedor vencem na quarta, 10/03');
    expect(lido(oDe(HOJE, 'nilo', { treinos: maquinas('2026-03-10') }))).toEqual(['Nilo: o exame e os treinos do moedor e da serra fita vencem na quarta, 10/03', 'Faltam 15 dias.', MARQUE]);
    expect(lido(oDe('2027-03-19', 'rafael', { treinos: maquinas('2026-03-18') }))).toEqual([
      'Rafael: os treinos do moedor e da serra fita venceram na quinta, 18/03', 'Já faz 1 dia.', `Quando refizer os treinos, anote ${AQUI}`,
    ]);
    expect(lido(oDe(HOJE, 'caique', { treinos: maquinas('2026-02-25') }))[1]).toBe(`Faltam 2 dias. ${NAO_PONHA} Na mesma data vencem os treinos do moedor e da serra fita.`);
    expect(lido(oDe('2027-02-26', 'caique', { treinos: maquinas('2026-02-25').slice(1) }))[1]).toBe('Já faz 1 dia. Na mesma data venceu o treino do moedor.');
    expect(avisos([em(HOJE, 'nilo', { treinos: maquinas('2026-03-12') })]).map((a) => a.dia)).toEqual(['2027-03-10', '2027-03-12']);
    // Sem prazo para refazer o treino, ele não avisa.
    expect(avisos([em(HOJE, 'rafael')], { ajustes: { maquinas: 'quando_mudar' } })).toEqual([]);
  });

  it('o que não tem data não avisa: quem já mudou de função, o que o papel diz e quem ninguém anotou', () => {
    expect(avisos([em(HOJE, 'nilo', { exames: [exame('2026-03-10', { grupo: 'salao' })] })])).toEqual([]);
    expect(avisos([em(HOJE, 'nilo', { exames: [exame('2026-03-10', { grupo: 'moto', pode: false })] })])).toEqual([]);
    expect(avisos([em(HOJE, 'nilo', { exames: [] }), em(HOJE, 'luana'), em(HOJE, 'nilo', { grupo: null })])).toEqual([]);
  });

  it('depois do último dia de trabalho, nada vence para ela', () => {
    expect(avisos([em(HOJE, 'nilo', {}, { sai: '2027-03-09' })])).toEqual([]);
    expect(oDe(HOJE, 'nilo', {}, { sai: '2027-03-10' }).dia).toBe('2027-03-10');
  });
});

describe('o que vence no mesmo dia, na mesma loja', () => {
  const PEDIDO = (paraODia: string): Resto => ({ marcacao: { numero: 12, exame: 'rotina', paraODia, clinica: 'Clínica do Exemplo', em: new Date('2027-02-22T15:00:00Z') } });
  const moedor = { treinos: [treino('moedor', '2026-03-10')] };
  /** Os exames de rotina que vencem em 10/03, cada um com o que muda nele. */
  const dia10 = (...x: Array<[id: 'nilo' | 'dora', muda?: Partial<PessoaDoDesenho>, resto?: Resto]>): PessoaLida[] => x.map(([id, muda, resto]) => em(HOJE, id, muda, resto));
  const juntos = (pessoas: PessoaLida[]): string[][] => avisos(pessoas).map((a) => [...lido(a), deQuem(a)]);

  it('sai numa mensagem só; quem já tem o horário na clínica fica fora dela até o dia passar', () => {
    expect(juntos(dia10(['nilo'], ['dora', {}, PEDIDO('2027-03-02')]))).toEqual([['Nilo: o exame vence na quarta, 10/03', 'Faltam 15 dias.', MARQUE, 'nilo 15']]);
    const amanha = avisos([em('2027-03-03', 'nilo'), em('2027-03-03', 'dora', {}, PEDIDO('2027-03-02'))]);
    expect(amanha.map((a) => [...lido(a), deQuem(a)])).toEqual([['Nilo e Dora: o exame vence na quarta, 10/03', 'Faltam 7 dias.', MARQUE, 'nilo 15, dora 15']]);
    // Com o horário de todos pedido, não há o que lembrar, e o texto diz isso.
    const todos = avisos(dia10(['nilo', {}, PEDIDO('2027-03-02')], ['dora', {}, PEDIDO('2027-03-02')]));
    expect(todos.map((a) => [a.esperaAClinica, ...lido(a)])).toEqual([[true, 'Nilo e Dora: o exame vence na quarta, 10/03', 'Faltam 15 dias.', `O horário foi pedido à clínica para terça, 02/03. Depois do exame, anote o dia ${AQUI}`]]);
    const cadaUm = avisos(dia10(['nilo', {}, PEDIDO('2027-03-02')], ['dora', {}, PEDIDO('2027-03-04')]));
    expect(cadaUm.map((a) => [a.esperaAClinica, lido(a).pop()])).toEqual([[true, `O horário de cada um já foi pedido à clínica. Depois do exame, anote o dia ${AQUI}`]]);
    // Os dois dias passaram, e eram diferentes: a frase serve aos dois.
    const passou = avisos([em('2027-03-05', 'nilo', {}, PEDIDO('2027-03-02')), em('2027-03-05', 'dora', {}, PEDIDO('2027-03-04'))]);
    expect(passou.map((a) => [a.esperaAClinica, lido(a).pop()])).toEqual([[false, MARQUE]]);
  });

  it('o treino da mesma data vai junto: no título se é de todos, embaixo com o nome se é de um', () => {
    expect(juntos(dia10(['nilo', moedor], ['dora', moedor]))).toEqual([['Nilo e Dora: o exame e o treino do moedor vencem na quarta, 10/03', 'Faltam 15 dias.', MARQUE, 'nilo 15, dora 15']]);
    expect(juntos(dia10(['nilo', moedor], ['dora']))).toEqual([['Nilo e Dora: o exame vence na quarta, 10/03', 'Faltam 15 dias. Na mesma data vence o treino do moedor de Nilo.', MARQUE, 'nilo 15, dora 15']]);
    const soOTreino = (id: string): PessoaLida => em('2027-03-11', id, { exames: [exame('2027-01-10')], treinos: [treino('moedor', '2026-03-10')] });
    expect(avisos([soOTreino('teo'), soOTreino('bia')]).map(lido)).toEqual([['Téo e Bia: o treino do moedor venceu na quarta, 10/03', 'Já faz 1 dia.', `Quando refizerem o treino, anote ${AQUI}`]]);
  });

  it('outra loja, outro dia, outro assunto e a pessoa que é da gerência são outras mensagens', () => {
    const [nilo, dora] = dia10(['nilo'], ['dora']);
    const nomesDe = (...pessoas: PessoaLida[]): string[] => avisos(pessoas).map((a) => deQuem(a));
    expect(nomesDe(nilo, dora)).toHaveLength(1);
    for (const outra of [
      em(HOJE, 'dora', {}, { lojaDoCadastro: 'norte' }), em(HOJE, 'dora', { exames: [exame('2026-03-11')] }), em(HOJE, 'dora', { exames: [exame('2026-11-03')], ...moedor }),
      em(HOJE, 'dora', {}, { nivel: 'gerente' }),
    ])
      expect(nomesDe(nilo, outra)).toHaveLength(2);
    const chaves = avisos([nilo, em(HOJE, 'dora', {}, { nivel: 'gerente' })]).map((a) => [a.chave, a.soPresidente]);
    expect(chaves).toEqual([['vence:centro:2027-03-10:exame', false], ['vence:centro:2027-03-10:exame:presidente', true]]);
  });

  it('muita gente no mesmo dia: o título diz os primeiros, cabe no modelo da Meta, e a lista vai embaixo', () => {
    const gente = (quantos: number, nome: (i: number) => string, hoje = HOJE): PessoaLida[] => Array.from({ length: quantos }, (_, i) => em(hoje, 'nilo', { id: `p${i}`, nome: nome(i) }));
    expect(juntos(gente(4, (i) => `Pessoa ${i + 1}`))[0].slice(0, 2)).toEqual(['Pessoa 1, Pessoa 2, Pessoa 3 e Pessoa 4: o exame vence na quarta, 10/03', 'Faltam 15 dias.']);
    expect(juntos(gente(6, (i) => `Pessoa ${i + 1}`))[0].slice(0, 2)).toEqual([
      'Pessoa 1, Pessoa 2, Pessoa 3 e mais 3: o exame vence na quarta, 10/03', 'Todos: Pessoa 1, Pessoa 2, Pessoa 3, Pessoa 4, Pessoa 5 e Pessoa 6. Faltam 15 dias.',
    ]);
    // Com a frase mais comprida que existe, e com nomes que não acabam.
    const compridos = gente(15, (i) => `${'Nome comprido demais '.repeat(3)}${i}`).map((x) => ({ ...x, p: { ...x.p, treinos: (['moedor', 'serra_fita', 'amaciador'] as const).map((t) => treino(t, '2026-03-10')) } }));
    const [titulo, texto] = juntos(compridos)[0];
    expect(titulo).toMatch(/^Nome comprido demais No… e mais 14: o exame e os treinos do moedor, da serra fita e do amaciador vencem na quarta, 10\/03$/);
    expect([titulo.length <= PARAMETRO_MAX, texto]).toEqual([true, expect.stringMatching(/^Todos: .* e mais 4\. Faltam 15 dias\.$/)]);
  });
});

describe('quem usou a máquina sem o treino', () => {
  const usou = (id: string, ...dias: Array<[Maquina, string]>): PessoaLida => em(HOJE, id, { treinos: [] }, { usos: dias.map(([treino, dia]) => ({ treino, dia })) });

  it('sai com o dia, com quem tem o treino, e de novo só uma semana depois', () => {
    const [a] = avisos([usou('teo', ['moedor', '2027-02-22'])]);
    expect([...lido(a), a.dia]).toEqual(['Téo usou o moedor ontem, sem o treino', 'Ninguém da loja fez o treino do moedor. Sem ele, a tarefa dessa máquina não cai para essa pessoa.', `Depois do treino, anote ${AQUI}`, null]);
    // Quem já ouviu falar dele em 16/02, ou depois, não ouve de novo por causa deste dia.
    expect(a.sobre).toEqual([{ id: 'teo', outraVez: '2027-02-16' }]);
  });

  it('dois na mesma máquina saem juntos; outra máquina é outra mensagem; e sem o ajuste, nada promete da tarefa', () => {
    const lista = avisos([usou('teo', ['moedor', '2027-02-22'], ['serra_fita', HOJE]), usou('bia', ['moedor', '2027-02-10'])], { ajustes: { maquinaSoTreinado: false } });
    expect(lista.map((a) => [a.chave, ...lido(a)])).toEqual([
      ['usou:centro:moedor', 'Téo e Bia usaram o moedor sem o treino', 'Ninguém da loja fez o treino do moedor.', `Depois do treino, anote ${AQUI}`],
      ['usou:centro:serra_fita', 'Téo usou a serra fita hoje, sem o treino', 'Ninguém da loja fez o treino da serra fita.', `Depois do treino, anote ${AQUI}`],
    ]);
  });

  it('o treino que passou da data não vale para mostrar a ninguém, e o da outra loja também não', () => {
    const comTreino = (id: string, dia: string): PessoaLida => em(HOJE, id, { exames: [exame('2027-01-10')], treinos: [treino('moedor', dia)], pecas: [] });
    const quemFez = (...outros: PessoaLida[]): string => avisos([usou('teo', ['moedor', HOJE]), ...outros])[0].detalhe.split('. ')[0];
    expect([quemFez(comTreino('rafael', '2026-02-22')), quemFez(comTreino('rafael', '2026-02-23')), quemFez(comTreino('sofia', '2026-12-01'))]).toEqual([
      'Ninguém da loja fez o treino do moedor', 'Quem fez o treino do moedor: Rafael', 'Ninguém da loja fez o treino do moedor',
    ]);
  });
});

describe('a peça para trocar', () => {
  const luva = (desde: string) => peca('Luva de aço', '2026-10-28', true, { motivo: 'furou', desde });

  it('avisa a partir do dia seguinte, e as do mesmo dia saem juntas', () => {
    expect(avisos([em('2027-02-20', 'ana')])).toEqual([]);
    expect(oDe('2027-02-21', 'ana')).toMatchObject({ de: 'trocar', dia: null, sobre: [{ id: 'ana', outraVez: null }] });
    const avental = peca('Avental', '2026-03-02', true, { motivo: 'rasgou', desde: '2027-02-20' });
    expect(lido(oDe(HOJE, 'ana', { pecas: [luva('2027-02-20'), avental] }))).toEqual(['Ana: falta trocar luva de aço e avental, desde sábado, 20/02', `Quando entregar as peças novas, anote ${AQUI}`]);
    expect(avisos([em(HOJE, 'ana', { pecas: [luva('2027-02-22'), avental] })]).map((a) => a.chave)).toEqual(['trocar:centro:ana:2027-02-20', 'trocar:centro:ana:2027-02-22']);
  });
});

describe('o horário já pedido à clínica', () => {
  const pedido = (paraODia: string, qual: MarcacaoLida['exame'] = 'rotina'): Resto => ({ marcacao: { numero: 12, exame: qual, paraODia, clinica: 'Clínica do Exemplo', em: new Date('2027-02-22T15:00:00Z') } });
  const espera = (a: AvisoDaSaude): [boolean, string] => [a.esperaAClinica, lido(a).pop()!];

  it('em tempo, não há o que lembrar; o dia passou, pergunta se foi feito', () => {
    expect(espera(oDe(HOJE, 'nilo', {}, pedido('2027-03-01')))).toEqual([true, `O horário foi pedido à clínica para segunda, 01/03. Depois do exame, anote o dia ${AQUI}`]);
    expect(espera(oDe('2027-03-01', 'nilo', {}, pedido('2027-03-01')))[0]).toBe(true);
    expect(espera(oDe('2027-03-02', 'nilo', {}, pedido('2027-03-01')))).toEqual([false, `O horário pedido à clínica era para segunda, 01/03. Se o exame já foi feito, anote o dia ${AQUI}`]);
    expect(espera(oDe(HOJE, 'caique', {}, pedido('2027-02-25', 'volta')))[0]).toBe(true);
  });

  it('pedido para depois da data não acalma, a não ser o de rotina que já venceu', () => {
    expect(espera(oDe(HOJE, 'nilo', {}, pedido('2027-03-15')))).toEqual([false, `O horário foi pedido à clínica para segunda, 15/03. Depois do exame, anote o dia ${AQUI}`]);
    expect(espera(oDe('2027-03-12', 'nilo', {}, pedido('2027-03-15')))[0]).toBe(true);
    expect(espera(oDe('2027-02-26', 'caique', {}, pedido('2027-03-01', 'volta')))[0]).toBe(false);
  });

  it('só o pedido do exame que ela precisa agora; e o treino da mesma data continua a avisar', () => {
    expect(espera(oDe(HOJE, 'caique', {}, pedido('2027-02-24')))).toEqual([false, MARQUE]);
    expect(espera(oDe(HOJE, 'igor', {}, pedido('2027-02-26', 'mudanca')))[0]).toBe(true);
    expect(espera(oDe(HOJE, 'nilo', { treinos: [treino('moedor', '2026-03-10')] }, pedido('2027-03-01')))[0]).toBe(false);
    // O exame feito depois do pedido responde a ele.
    expect(avisos([em('2027-03-02', 'nilo', { exames: [exame('2027-03-01', { grupo: 'moto' })] }, pedido('2027-03-01'))])).toEqual([]);
  });
});

describe('o exame de quem saiu', () => {
  const deMaio = [feitoEm('2026-05-04')];
  const noDia = (hoje: string, saiuEm: string): QuemSaiu => ({ ...saiuDaEquipe(deMaio, saiuEm), loja: { ...saiuDaEquipe([]).loja, hoje } });
  const oDela = (s: QuemSaiu, x: Mais = {}): AvisoDaSaude => {
    const todos = avisos([], { ...x, sairam: [s] });
    expect(todos).toHaveLength(1);
    return todos[0];
  };

  it('até dez dias depois, sem dizer que a pessoa saiu', () => {
    const anote = `Quando for feito, anote o dia ${AQUI}`;
    expect(lido(oDela(noDia(HOJE, '2027-02-19')))).toEqual(['Otávio: o exame é até segunda, 01/03', 'Faltam 6 dias.', anote]);
    expect(lido(oDela(noDia('2027-02-28', '2027-02-19')))).toEqual(['Otávio: o exame é até amanhã, segunda, 01/03', anote]);
    expect(lido(oDela(noDia('2027-03-01', '2027-02-19')))).toEqual(['Otávio: o exame é até hoje', anote]);
    expect(lido(oDela(noDia('2027-03-04', '2027-02-19')))).toEqual(['Otávio: falta o exame, que era até segunda, 01/03', 'Já faz 3 dias.', anote]);
  });

  it('o exame recente dispensa, e o de saída anotado resolve', () => {
    expect(avisos([], { sairam: [saiuDaEquipe([feitoEm('2027-01-10')]), saiuDaEquipe([...deMaio, feitoEm('2027-02-22', 'saida')])] })).toEqual([]);
  });

  it('com os prazos das pessoas, se anota na rescisão; se a gerência não a vê, vai só ao presidente', () => {
    const s = saiuDaEquipe(deMaio);
    expect(oDela(s).soPresidente).toBe(false);
    const comRescisao = oDela(s, { rescisao: { gerenteVe: true } });
    expect([lido(comRescisao).pop(), comRescisao.soPresidente]).toEqual(['Quando for feito, anote na rescisão, em Pessoas › Prazos e sindicato.', false]);
    expect(oDela(s, { rescisao: { gerenteVe: false } }).soPresidente).toBe(true);
    expect(oDela(saiuDaEquipe(deMaio, '2027-02-19', { nivel: 'gerente' })).soPresidente).toBe(true);
  });
});

describe('a quem e de que loja', () => {
  it('a do próprio gerente vai só ao presidente', () => {
    expect([oDe(HOJE, 'nilo').soPresidente, oDe(HOJE, 'nilo', {}, { nivel: 'supervisao' }).soPresidente, oDe(HOJE, 'nilo', {}, { nivel: 'gerente' }).soPresidente]).toEqual([false, false, true]);
  });

  it('a chave é da loja do cadastro, da data e do assunto: mudou um deles, é outro aviso', () => {
    const nilo = oDe(HOJE, 'nilo');
    expect([nilo.chave, nilo.unidadeId]).toEqual(['vence:centro:2027-03-10:exame', 'centro']);
    expect(oDe('2027-03-08', 'nilo').chave).toBe(nilo.chave);
    expect(oDe(HOJE, 'caique').chave).toBe('vence:norte:2027-02-25:antes');
    expect(oDe(HOJE, 'rafael').chave).toBe('vence:centro:2027-03-18:moedor');
    expect(oDe(HOJE, 'nilo', {}, { lojaDoCadastro: 'norte' })).toMatchObject({ chave: 'vence:norte:2027-03-10:exame', unidadeId: 'norte' });
    // Sem loja no cadastro, todos os gerentes veem a pessoa, e o título não inventa uma.
    const semLoja = oDe(HOJE, 'nilo', {}, { lojaDoCadastro: null, loja: { ...em(HOJE, 'nilo').loja, id: null, nome: '' } });
    expect([semLoja.chave, semLoja.unidadeId, semLoja.titulo]).toEqual(['vence:rede:2027-03-10:exame', null, 'Nilo: o exame vence na quarta, 10/03']);
  });

  it('o título parte no primeiro " · ": o nome da loja e o da pessoa não trazem outro', () => {
    const { loja } = em(HOJE, 'nilo');
    expect(oDe(HOJE, 'nilo', { nome: 'Nilo · Silva' }, { loja: { ...loja, nome: 'Bar · Loja 2' } }).titulo).toBe('Bar - Loja 2 · Nilo - Silva: o exame vence na quarta, 10/03');
  });
});

describe('o que o aviso nunca diz', () => {
  it('nem o porquê do exame, nem a saúde de alguém, nem que alguém está apto, em dia nenhum', () => {
    const extras: Partial<PessoaDoDesenho> = { treinos: [treino('moedor', '2026-03-10'), treino('serra_fita', '2026-02-25'), treino('amaciador', '2026-02-25')] };
    const frases = new Set<string>();
    for (let n = -40; n <= 40; n++) {
      const hoje = somarDias(HOJE, n);
      const pessoas = EQUIPE_DO_DESENHO.flatMap((p) => [em(hoje, p.id), em(hoje, p.id, extras)]);
      const sairam = ['2027-02-01', '2027-02-19'].map((d) => ({ ...saiuDaEquipe([feitoEm('2026-05-04')], d), loja: { ...saiuDaEquipe([]).loja, hoje } }));
      for (const rescisao of [null, { gerenteVe: true }]) for (const a of avisos(pessoas, { sairam, rescisao })) frases.add(a.titulo).add(a.detalhe);
    }
    expect(frases.size).toBeGreaterThan(300);
    const lidas = [...frases];
    expect(lidas.filter((f) => /\b(?:volt|mud|sai|saiu|saíd|fora\b|afast|ausen|féria|licen|deslig|demiss|contrat|entrada|admiss)/iu.test(f))).toEqual([]);
    expect(lidas.filter((f) => falaDeSaude(f) || DIZ_QUEM_ESTA_APTO.test(f) || /[—–]/.test(f) || /undefined|null|NaN/.test(f))).toEqual([]);
    // O título vai no modelo do WhatsApp, em duas partes, e quem manda põe o ponto.
    const titulos = lidas.filter((f) => f.includes(' · '));
    expect(titulos.filter((t) => /\.$/.test(t) || t.split(' · ').length !== 2 || t.split(' · ')[1].length > PARAMETRO_MAX)).toEqual([]);
  });
});
