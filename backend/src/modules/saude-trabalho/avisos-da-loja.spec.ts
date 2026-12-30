import { somarDias } from '../../common/data';
import { PARAMETRO_MAX } from '../mister/mister-modelos';
import { avisosDaLoja } from './avisos-da-loja';
import type { AvisoDaSaude } from './avisos-da-saude';
import type { AcaoDaLoja } from './contas-da-loja';
import { HOJE_DO_DESENHO as HOJE } from './equipe-do-desenho.teste-spec';
import { ACOES, LOJAS_DO_DESENHO, NOMEACOES, PROGRAMAS } from './loja-do-desenho.teste-spec';
import type { LojaDoAviso, NomeacaoLida, ProgramaLido } from './loja.leitura';
import { DIZ_QUEM_ESTA_APTO, naoCabeNaFicha } from './so-datas';

// O QUE É DA LOJA, sem banco: o que sai das duas lojas do desenho e o que cada data e cada mudança fazem. Quem manda, quando e a quem é com a
// volta dos avisos do Mister: a prova dela é a `avisos-pg.teste-spec.ts`.

const programa = (feitoEm: string, saudeMental: boolean | null = true): ProgramaLido => ({ feitoEm, saudeMental }) as ProgramaLido;
const nomeacao = (nome: string, de: string, treinoEm: string | null = null): NomeacaoLida => ({ nome, de, treinoEm }) as NomeacaoLida;
/** Uma loja em que nada pede: cada teste muda o que quer olhar. */
const loja = (muda: Partial<LojaDoAviso> = {}): LojaDoAviso => ({
  id: 'centro', nome: 'Loja Centro', hoje: HOJE, fuso: 'America/Sao_Paulo', pessoas: 5, programa: programa('2026-06-15'), mudou: [], nomeacao: nomeacao('Sofia', '2026-09-08', '2026-09-10'),
  nomeadaSaiu: null, acoes: [], ...muda,
});
const doDesenho = (l: 'centro' | 'norte'): LojaDoAviso => {
  const { pessoas, mudou } = LOJAS_DO_DESENHO[l];
  return loja({
    id: l, nome: l === 'centro' ? 'Loja Centro' : 'Loja Norte', pessoas, mudou: [...mudou], programa: PROGRAMAS[l] as ProgramaLido, nomeacao: NOMEACOES[l] as Partial<NomeacaoLida> as NomeacaoLida,
    acoes: ACOES[l].filter((a) => !a.feitaEm),
  });
};
const lido = (a: AvisoDaSaude): string[] => [a.titulo.replace(/^.* · /, ''), ...a.detalhe.split('\n\n')];
const oDe = (muda: Partial<LojaDoAviso>): AvisoDaSaude => {
  const todos = avisosDaLoja(loja(muda));
  expect(todos).toHaveLength(1);
  return todos[0];
};
const AQUI = 'em Pessoas › Saúde e segurança, na parte Loja.';
const O_TEXTO = `O texto a quem fez o programa está pronto ${AQUI} Com o papel novo, anote a data ali.`;
const RENOVE = `Renove a nomeação, com o seu PIN, ${AQUI}`;

describe('as duas lojas do desenho', () => {
  it('a Centro tem o programa a rever, a nomeação e uma ação atrasada; as duas estão perto de 11 pessoas', () => {
    expect(avisosDaLoja(doDesenho('centro')).map((a) => [a.titulo, ...a.detalhe.split('\n\n'), a.dia, a.unidadeId])).toEqual([
      [
        'Loja Centro · o programa de riscos precisa ser revisto', 'Chegou a fritadeira nova, Bia se queimou nela, falta a parte da saúde mental e vale até 14/04/2027.', O_TEXTO, '2027-04-14', 'centro',
      ],
      ['Loja Centro · a nomeação de Téo para a prevenção vale até terça, 02/03', 'Faltam 7 dias. O treino de 12 horas de Téo vale até segunda, 15/03.', RENOVE, '2027-03-02', 'centro'],
      [
        'Loja Centro · a ação "Piso antiderrapante na lavagem" está atrasada', 'Quem cuida é Marina. Era até domingo, 31/01. Já faz 23 dias.', `Quando for feita, anote o dia ${AQUI}`, '2027-01-31', 'centro',
      ],
      ['Loja Centro · a equipe está com 8 pessoas, e com 11 a regra muda', 'Com 11 pessoas na loja, a regra pede: banheiros separados por sexo.', `Veja antes de contratar, ${AQUI}`, null, 'centro'],
    ]);
    expect(avisosDaLoja(doDesenho('norte')).map((a) => a.titulo)).toEqual(['Loja Norte · a equipe está com 8 pessoas, e com 11 a regra muda']);
    // Do que é da loja, só o programa tem um texto pronto para mandar.
    expect(avisosDaLoja(doDesenho('centro')).map((a) => [a.de, a.faz, a.naoEspera])).toEqual([['programa', 'texto', false], ['nomeacao', null, false], ['acoes', null, false], ['cresce', null, false]]);
  });

  it('a loja em dia não avisa nada, nem a que ainda não anotou nada: isso a tela mostra', () => {
    expect(avisosDaLoja(loja())).toEqual([]);
    expect(avisosDaLoja(loja({ programa: null, nomeacao: null, mudou: [{ dia: HOJE, tipo: 'aparelho', texto: 'aparelho novo: Chapa' }] }))).toEqual([]);
  });
});

describe('o programa de riscos', () => {
  const comAparelhos = (...dias: string[]): AvisoDaSaude => oDe({ mudou: dias.map((dia, i) => ({ dia, tipo: 'aparelho', texto: `aparelho novo: Chapa ${i + 1}` })) });

  it('só o prazo: a data no título, e a marca de 60 e a de 15 dias', () => {
    const doPrazo = (faltam: number): unknown[] => {
      const a = oDe({ programa: programa(somarDias('2025-02-23', faltam)) });
      return [...lido(a).slice(0, -1), a.sobre[0].outraVez === somarDias(a.dia!, -60) ? 60 : 15];
    };
    expect(avisosDaLoja(loja({ programa: programa('2025-04-25') }))).toEqual([]);
    expect(doPrazo(60)).toEqual(['o programa de riscos vale até sábado, 24/04', 'Faltam 60 dias.', 60]);
    expect([doPrazo(15), doPrazo(1), doPrazo(0), doPrazo(-3)]).toEqual([
      ['o programa de riscos vale até quarta, 10/03', 'Faltam 15 dias.', 15], ['o programa de riscos vale até amanhã, quarta, 24/02', 15],
      ['o programa de riscos vale até hoje', 15], ['o programa de riscos valeu até sábado, 20/02', 'Já faz 3 dias.', 15],
    ]);
  });

  it('o que mudou depois dele: fala do assunto uma vez por dia, com o que chegou por último', () => {
    const a = comAparelhos('2027-02-10', '2027-02-18');
    expect(lido(a)).toEqual(['o programa de riscos precisa ser revisto', 'Aparelho novo: Chapa 1 e aparelho novo: Chapa 2.', O_TEXTO]);
    expect([a.sobre, a.dia]).toEqual([[{ id: 'aparelho', outraVez: '2027-02-18' }], null]);
    expect(lido(comAparelhos('2027-02-10', '2027-02-11', '2027-02-18'))[1]).toBe('3 aparelhos novos.');
    // O que é de antes do papel, quem o fez já viu.
    expect(avisosDaLoja(loja({ mudou: [{ dia: '2026-06-15', tipo: 'aparelho', texto: 'aparelho novo: Chapa' }] }))).toEqual([]);
  });

  it('o acidente e a parte da saúde mental contam como motivo, sem dizer quem se machucou', () => {
    const a = oDe({ programa: programa('2026-06-15', null), mudou: [{ dia: '2027-02-22', tipo: 'acidente', texto: 'houve um acidente' }] });
    expect(lido(a)[1]).toBe('Houve um acidente e falta a parte da saúde mental.');
    expect(a.sobre).toEqual([{ id: 'acidente', outraVez: '2027-02-22' }, { id: 'saude_mental', outraVez: null }]);
  });
});

describe('a pessoa da prevenção', () => {
  it('a nomeação: 30 e 7 dias antes, e depois da data', () => {
    const da = (hoje: string): string[] => lido(oDe({ hoje, programa: null, nomeacao: nomeacao('Téo', '2026-03-02') }));
    expect(avisosDaLoja(loja({ hoje: '2027-01-30', nomeacao: nomeacao('Téo', '2026-03-02') }))).toEqual([]);
    expect(da('2027-01-31')).toEqual(['a nomeação de Téo para a prevenção vale até terça, 02/03', 'Faltam 30 dias.', RENOVE]);
    expect(da('2027-03-02')).toEqual(['a nomeação de Téo para a prevenção vale até hoje', RENOVE]);
    expect(da('2027-03-05')).toEqual(['a nomeação de Téo para a prevenção valeu até terça, 02/03', 'Já faz 3 dias.', RENOVE]);
    const marca = (hoje: string) => oDe({ hoje, programa: null, nomeacao: nomeacao('Téo', '2026-03-02') }).sobre;
    expect([marca('2027-02-22'), marca('2027-02-23')]).toEqual([[{ id: 'nomeacao', outraVez: '2027-01-31' }], [{ id: 'nomeacao', outraVez: '2027-02-23' }]]);
  });

  it('só o treino dela vencendo: o aviso é do treino', () => {
    const a = oDe({ nomeacao: nomeacao('Sofia', '2026-09-08', '2025-03-15') });
    expect([...lido(a), a.dia]).toEqual(['o treino de 12 horas de Sofia vale até segunda, 15/03', 'Faltam 20 dias.', `Depois do treino novo, anote o dia ${AQUI}`, '2027-03-15']);
  });

  it('ela não está mais na loja: pede outra, uma vez; com 51 pessoas, a comissão toma o lugar', () => {
    const saiu = { nomeacao: null, nomeadaSaiu: 'Sofia' };
    const a = oDe(saiu);
    expect(lido(a)).toEqual(['falta nomear a pessoa da prevenção', 'Sofia era a pessoa nomeada, e não está mais nesta loja.', `Nomeie outra pessoa, com o seu PIN, ${AQUI}`]);
    expect([a.dia, a.sobre]).toEqual([null, [{ id: 'saiu', outraVez: null }]]);
    expect([51, 80].flatMap((pessoas) => [saiu, { nomeacao: nomeacao('Téo', '2026-03-02') }].flatMap((x) => avisosDaLoja(loja({ pessoas, ...x }))))).toEqual([]);
  });
});

describe('as ações do programa', () => {
  const acao = (id: string, ate: string, oQue = 'Grade na quina da chapa'): AcaoDaLoja => ({ id, oQue, quem: 'Rafael', ate, feitaEm: null });
  const de = (...acoes: AcaoDaLoja[]): AvisoDaSaude => oDe({ acoes });

  it('uma: três dias antes, no dia, e uma vez depois que passou', () => {
    expect(avisosDaLoja(loja({ acoes: [acao('a', '2027-02-27')] }))).toEqual([]);
    expect(lido(de(acao('a', '2027-02-26')))).toEqual(['a ação "Grade na quina da chapa" é até sexta, 26/02', 'Quem cuida é Rafael. Faltam 3 dias.', `Quando for feita, anote o dia ${AQUI}`]);
    expect([lido(de(acao('a', '2027-02-24'))), lido(de(acao('a', HOJE)))].map((x) => x.slice(0, 2))).toEqual([
      ['a ação "Grade na quina da chapa" é até amanhã, quarta, 24/02', 'Quem cuida é Rafael.'], ['a ação "Grade na quina da chapa" é até hoje', 'Quem cuida é Rafael.'],
    ]);
    // A marca de "passou" é o dia seguinte, e não muda mais.
    expect([de(acao('a', HOJE)), de(acao('a', '2027-02-22')), de(acao('a', '2027-01-31'))].map((a) => a.sobre)).toEqual([
      [{ id: 'a', outraVez: '2027-02-20' }], [{ id: 'a', outraVez: HOJE }], [{ id: 'a', outraVez: '2027-02-01' }],
    ]);
  });

  it('várias: quantas, e cada uma numa linha; mais de cinco, o resto fica para a tela', () => {
    const muitas = Array.from({ length: 7 }, (_, i) => acao(`a${i}`, somarDias(HOJE, i - 4), `Ação ${i + 1}`));
    expect(lido(de(muitas[0], muitas[6]))).toEqual([
      '2 ações do programa de riscos pedem você: 1 atrasada e 1 perto da data', '• Ação 1. Rafael. Até sexta, 19/02\n• Ação 7. Rafael. Até quinta, 25/02', `Quando cada uma for feita, anote o dia ${AQUI}`,
    ]);
    expect([lido(de(muitas[0], muitas[1]))[0], lido(de(muitas[5], muitas[6]))[0]]).toEqual(['2 ações do programa de riscos estão atrasadas', '2 ações do programa de riscos estão perto da data']);
    const linhas = lido(de(...muitas))[1].split('\n');
    expect([linhas.length, linhas[4], linhas[5]]).toEqual([6, '• Ação 5. Rafael. Até terça, 23/02', 'E mais 2.']);
  });
});

describe('a equipe que cresce', () => {
  it('a três, duas e uma pessoa do tamanho que muda a regra; chegou nele, a tela já diz', () => {
    const quais = (pessoas: number): string[] => avisosDaLoja(loja({ pessoas })).map((a) => a.chave);
    expect([7, 8, 10, 11, 17, 18, 20, 21, 47, 48, 50, 51].map(quais)).toEqual([
      [], ['cresce:centro:11'], ['cresce:centro:11'], [], [], ['cresce:centro:21'], ['cresce:centro:21'], [], [], ['cresce:centro:51'], ['cresce:centro:51'], [],
    ]);
    expect([18, 48].map((pessoas) => lido(oDe({ pessoas }))[1])).toEqual([
      'Com 21 pessoas na loja, a regra pede: mais um conjunto de banheiros.', 'Com 51 pessoas na loja, a regra pede: comissão de prevenção eleita (CIPA).',
    ]);
  });
});

describe('o que serve a todos', () => {
  it('cabe no modelo da Meta, parte no " · " da loja, e não diz nada da saúde de ninguém', () => {
    const frases: string[] = [];
    for (let n = -80; n <= 80; n++) {
      const hoje = somarDias(HOJE, n);
      for (const l of ['centro', 'norte'] as const) {
        // O texto do acidente é o nosso: o desenho diz o nome dela, e a leitura nunca o entrega (`lerBases`).
        const mudou = doDesenho(l).mudou.map((m) => (m.tipo === 'acidente' ? { ...m, texto: 'houve um acidente' } : m)).filter((m) => m.dia <= hoje);
        for (const x of [{}, { nomeacao: null, nomeadaSaiu: 'Nome comprido demais para caber numa linha só' }, { nome: 'Bar · Loja 2', acoes: [{ ...ACOES.centro[0], oQue: 'Trocar '.repeat(22).trim() }] }])
          for (const a of avisosDaLoja({ ...doDesenho(l), hoje, mudou, ...x })) {
            const partes = a.titulo.split(' · ');
            expect([a.titulo, partes.length, partes[1].length <= PARAMETRO_MAX, /\.$/.test(a.titulo)]).toEqual([a.titulo, 2, true, false]);
            frases.push(a.titulo, a.detalhe);
          }
      }
    }
    expect(new Set(frases).size).toBeGreaterThan(200);
    expect(frases.filter((f) => naoCabeNaFicha(f) || DIZ_QUEM_ESTA_APTO.test(f) || /[—–]/.test(f) || /undefined|null|NaN/.test(f))).toEqual([]);
  });
});
