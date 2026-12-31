import { somarDias } from '../../common/data';
import { doPrototipoDoSalao } from '../regras-do-salao/prototipo-do-salao.teste-spec';
import {
  chegouNoTurno, ehNova, ERROS, fezAAula, fraseDaGenteNova, fraseDeQuandoChega, procedimentoDoErro, quandoChegam, quantosFizeram, semanaDe, situacaoDaAula, situacaoDeQuem, TIPOS_DE_ERRO, turnoDe,
  type AulaNaConta, type TurnoDaPessoa,
} from './contas-do-treino';

// AS CONTAS DOS TREINOS contra o SCRIPT DO DESENHO: a situação de cada aula, quantos fizeram e quando ela chega saem daqui iguais aos da página.
// Depois, o que o desenho não tem: o turno que passa da meia-noite, a semana cheia e a aula mandada de novo.

const P = doPrototipoDoSalao();
const HOJE = P.hoje;
/** O desenho é visto às 10 da manhã. */
const AGORA = { dia: HOJE, min: 600 };
const daqui = (a: (typeof P.aulas)[number]): AulaNaConta => ({ versaoEm: a.versao, mandadaEm: a.mandada || null, quem: a.quem.map(([pessoaId, , , feito]) => ({ pessoaId, feitoEm: feito || null })) });
const hora = (h: number): string => `${String(h).padStart(2, '0')}:00`;
const turnoDoDesenho = (dia: string, h: number): TurnoDaPessoa => turnoDe(dia, hora(h), hora((h + 6) % 24));

describe('as aulas do desenho', () => {
  it('a situação e quantos já fizeram são os da página', () => {
    expect(P.aulas).toHaveLength(6);
    expect(P.aulas.map((a) => [a.id, situacaoDaAula(daqui(a)), quantosFizeram(daqui(a)), a.quem.length])).toEqual(P.contas.aulas);
    expect(P.contas.aulas.map((a) => a[1])).toEqual(['pedir', 'pedir', 'pedir', 'refazer', 'noar', 'feita']);
  });

  it('quem ainda não fez recebe 5 minutos depois de o turno começar, na frase da página', () => {
    const chegam = P.aulas.map((a) =>
      a.quem
        .filter(([pessoaId, , , feito]) => !fezAAula(daqui(a), { feitoEm: feito || null }) && pessoaId)
        .map(([, dia, h]) => {
          const t = quandoChegam({ turnos: [turnoDoDesenho(dia, h)], diasEmQueFez: [], porSemana: 2 }, [a.id], AGORA).get(a.id);
          return fraseDeQuandoChega(t, AGORA);
        }),
    );
    expect(chegam).toEqual(P.contas.chega);
    expect(chegam.flat()).toEqual(expect.arrayContaining(['Hoje, às 17:05', 'Amanhã, às 16:05']));
  });

  it('o óleo mudou em 01/03: quem fez em dezembro vê de novo. Mandada outra vez, falta alguém; feita pelos dois, todos fizeram', () => {
    const oleo = daqui(P.aulas.find((a) => a.id === 'oleo')!);
    expect(oleo.quem.map((q) => situacaoDeQuem(oleo, q))).toEqual(['refazer', 'refazer']);
    const deNovo = { ...oleo, mandadaEm: HOJE };
    expect([situacaoDaAula(deNovo), quantosFizeram(deNovo)]).toEqual(['noar', 0]);
    const feita = { ...deNovo, quem: oleo.quem.map((q) => ({ ...q, feitoEm: '2027-03-06' })) };
    expect([situacaoDaAula(feita), quantosFizeram(feita)]).toEqual(['feita', 2]);
  });

  it('a que nunca foi mandada espera o gestor, mesmo que o procedimento seja de ontem', () => {
    expect(situacaoDaAula({ versaoEm: '2027-03-04', mandadaEm: null, quem: [] })).toBe('pedir');
    expect(situacaoDeQuem({ versaoEm: '2027-03-04' }, { feitoEm: null })).toBe('falta');
  });
});

describe('dentro do turno, e só nele', () => {
  const noite = turnoDe('2027-03-06', '19:00', '01:00');

  it('o turno das 19:00 à 01:00: 19:04 não, 19:05 sim, 00:59 do dia seguinte sim, 01:00 não', () => {
    expect(noite).toEqual({ dia: '2027-03-06', de: 1140, ate: 1500 });
    const vezes: [string, number, boolean][] = [['2027-03-06', 1144, false], ['2027-03-06', 1145, true], ['2027-03-07', 59, true], ['2027-03-07', 60, false], ['2027-03-05', 1200, false], ['2027-03-07', 1200, false]];
    expect(vezes.map(([dia, min]) => [dia, min, chegouNoTurno(noite, { dia, min })])).toEqual(vezes);
  });

  it('o turno que começa às 23:58 entrega à 00:03 do dia seguinte, e a frase diz o dia certo', () => {
    const t = turnoDe('2027-03-05', '23:58', '06:00');
    expect(fraseDeQuandoChega(t, AGORA)).toBe('Amanhã, às 00:03');
    expect(chegouNoTurno(t, { dia: '2027-03-06', min: 2 })).toBe(false);
    expect(chegouNoTurno(t, { dia: '2027-03-06', min: 3 })).toBe(true);
    expect(fraseDeQuandoChega(t, { dia: '2027-03-06', min: 30 })).toBe('Neste turno, desde as 00:03');
  });

  it('o turno de ontem à noite que já acabou não entrega mais: ela fica para o próximo', () => {
    const p = { turnos: [noite, turnoDe('2027-03-09', '16:00', '22:00')], diasEmQueFez: [], porSemana: 2 };
    expect(quandoChegam(p, ['a'], { dia: '2027-03-07', min: 30 }).get('a')).toEqual(noite);
    expect(quandoChegam(p, ['a'], { dia: '2027-03-07', min: 60 }).get('a')?.dia).toBe('2027-03-09');
    expect(fraseDeQuandoChega(p.turnos[1], { dia: '2027-03-07', min: 60 })).toBe('Terça, 09/03, às 16:05');
  });

  it('sem turno na Escala ela espera, e a frase não diz por que a pessoa não está', () => {
    expect(quandoChegam({ turnos: [], diasEmQueFez: [], porSemana: 2 }, ['a'], AGORA).size).toBe(0);
    expect(fraseDeQuandoChega(undefined, AGORA)).toBe('Quando entrar na escala');
  });

  it('o dia do ano que vem sai com o ano', () => {
    expect(fraseDeQuandoChega(turnoDe('2028-01-03', '10:00', '16:00'), { dia: '2027-12-30', min: 600 })).toBe('Segunda, 03/01/2028, às 10:05');
  });

  it('o turno de 5 minutos ou menos não recebe aula nenhuma', () => {
    expect(quandoChegam({ turnos: [turnoDe(HOJE, '12:00', '12:05')], diasEmQueFez: [], porSemana: 2 }, ['a'], AGORA).size).toBe(0);
  });
});

describe('no máximo 2 aulas por pessoa, na semana', () => {
  // 05/03/2027 é sexta: a semana vai de 01/03 a 07/03.
  const turnos = ['2027-03-05', '2027-03-06', '2027-03-08', '2027-03-15'].map((d) => turnoDe(d, '16:00', '22:00'));

  it('a semana começa na segunda', () => {
    expect(['2027-03-01', '2027-03-05', '2027-03-07', '2027-03-08'].map(semanaDe)).toEqual(['2027-03-01', '2027-03-01', '2027-03-01', '2027-03-08']);
  });

  it('a terceira vai para a semana seguinte, na ordem em que foram mandadas', () => {
    const c = quandoChegam({ turnos, diasEmQueFez: [], porSemana: 2 }, ['a', 'b', 'c', 'd', 'e'], AGORA);
    expect([...c].map(([id, t]) => [id, t.dia])).toEqual([['a', '2027-03-05'], ['b', '2027-03-05'], ['c', '2027-03-08'], ['d', '2027-03-08'], ['e', '2027-03-15']]);
  });

  it('a que ela já fez nesta semana conta; a de domingo passado, não', () => {
    const dias = (f: string[], n = 2) => [...quandoChegam({ turnos, diasEmQueFez: f, porSemana: n }, ['a', 'b'], AGORA).values()].map((t) => t.dia);
    expect(dias(['2027-03-02'])).toEqual(['2027-03-05', '2027-03-08']);
    expect(dias(['2027-03-02', '2027-03-03'])).toEqual(['2027-03-08', '2027-03-08']);
    expect(dias(['2027-02-28', '2027-02-28'])).toEqual(['2027-03-05', '2027-03-05']);
    expect(dias([], 1)).toEqual(['2027-03-05', '2027-03-08']);
  });
});

describe('por que agora', () => {
  it('é nova quem fez o primeiro turno há até 14 dias, ou faz nos próximos 7', () => {
    const dias = [-15, -14, 0, 7, 8].map((n) => somarDias(HOJE, n));
    expect(dias.map((d) => ehNova(d, HOJE))).toEqual([false, true, true, true, false]);
  });

  it('a frase diz quem é e quando começa', () => {
    const p = (nome: string, primeiro: string) => ({ id: nome, nome, primeiro });
    expect(fraseDaGenteNova([p('Gil', '2027-03-06'), p('Nina', '2027-03-06')], HOJE)).toBe('Gil e Nina começam nesta função amanhã.');
    expect(fraseDaGenteNova([p('Gil', '2027-03-02')], HOJE)).toBe('Gil começou nesta função em 02/03.');
    expect(fraseDaGenteNova([p('Gil', HOJE)], HOJE)).toBe('Gil começa nesta função hoje.');
  });

  it('o erro que se repete acha o procedimento que fala dele; nenhum fala, nenhuma aula', () => {
    const daCasa = [
      { nome: 'Fechamento da conta', texto: 'Na mesa, avise que os 10% são opcionais. No balcão a taxa fica desmarcada.' },
      { nome: 'Saída do delivery', texto: 'Leia a via item por item. Depois feche a sacola e cole o lacre.' },
      { nome: 'Montagem dos lanches', texto: 'Pão na chapa por 40 segundos.' },
    ];
    expect(TIPOS_DE_ERRO.map((e) => procedimentoDoErro(e, daCasa)?.nome ?? null)).toEqual(['Fechamento da conta', null, null, 'Saída do delivery']);
    expect(procedimentoDoErro('faltou_item', [daCasa[2]])).toBeNull();
    expect([ERROS.taxa_no_balcao.frase(14, '05/03'), ERROS.faltou_item.frase(1, '05/03')]).toEqual(['A taxa saiu em 14 vendas de balcão nos 30 dias até 05/03.', 'Faltou item em 1 pedido nos 30 dias até 05/03.']);
  });
});
