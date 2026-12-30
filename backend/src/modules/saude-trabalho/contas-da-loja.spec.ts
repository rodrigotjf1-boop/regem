import { somarDias } from '../../common/data';
import {
  contaDasAcoes, faixaDaLoja, itensDaLoja, nomeacaoAte, ordemDasAcoes, pausaDaCamara, porQueRever, programaAte, proximaNomeacao, quandoCresce, resumoDasAcoes, situacaoDaAcao, subDaAcao,
  treinoDaPrevencaoAte, type ItemDaLoja, type LojaDaSaude,
} from './contas-da-loja';
import { HOJE_DO_DESENHO } from './equipe-do-desenho.teste-spec';
import { ACOES, LOJAS_DO_DESENHO, NOMEACOES, PROGRAMAS } from './loja-do-desenho.teste-spec';
import { ANTES_NA_LOJA, FONTE_DO_NUMERO_DA_LOJA, FONTES, LOJA, QUANDO_CRESCE, REGRAS } from './regras-da-saude';

const HOJE = HOJE_DO_DESENHO;
const linha = (x: ItemDaLoja) => [x.chave, x.nome, x.sub, x.tom, x.selo];
const com = (muda: Partial<LojaDaSaude>): ItemDaLoja[] => itensDaLoja({ ...LOJAS_DO_DESENHO.norte, ...muda });
const item = (chave: ItemDaLoja['chave'], muda: Partial<LojaDaSaude>) => {
  const x = com(muda).find((i) => i.chave === chave);
  return x && [x.sub, x.tom, x.selo];
};

describe('as duas lojas do desenho', () => {
  // O que o script do protótipo dá em `itens(l)`, na mesma ordem. Só o "em domingo" virou "no domingo".
  it('a Loja Centro: os mesmos itens, na mesma ordem e com as mesmas frases', () => {
    expect(itensDaLoja(LOJAS_DO_DESENHO.centro).map(linha)).toEqual([
      ['programa', 'Programa de riscos', 'Chegou a fritadeira nova, Bia se queimou nela, falta a parte da saúde mental e vale até 14/04/2027', 'crit', 'Rever agora'],
      ['maquina:moedor', 'Moedor de carne', 'Téo usou no domingo, 21/02, sem o treino', 'crit', 'Sem treino'],
      ['nomeacao', 'Pessoa da prevenção', 'Téo. A nomeação vale até terça, 02/03', 'warn', 'Faltam 7 dias'],
      ['moto', 'Entregador de moto', 'Segurei um texto de promoção que promete pressa', 'warn', 'Pede você'],
      ['saida', 'Saída livre e extintor', 'Foto de hoje, às 08:52', 'ok', 'Em dia'],
      ['mural', 'Aviso da vacina e do exame preventivo', '6 de 8 pessoas leram', 'ok', 'Publicado'],
      ['banheiro', 'Banheiro e vestiário', '8 pessoas. Até 10, um banheiro com privacidade basta', 'ok', 'Em dia'],
    ]);
  });

  it('a Loja Norte', () => {
    expect(itensDaLoja(LOJAS_DO_DESENHO.norte).map(linha)).toEqual([
      ['programa', 'Programa de riscos', 'Rever até 15/06/2028', 'ok', 'Em dia'],
      ['nomeacao', 'Pessoa da prevenção', 'Sofia. A nomeação vale até quarta, 08/09', 'ok', 'Em dia'],
      ['frio', 'Câmara fria', 'Pausa de 20 minutos lembrada na tela da cozinha', 'ok', 'Em dia'],
      ['saida', 'Saída livre e extintor', 'A última foto é de domingo, 21/02', 'warn', 'Sem foto'],
      ['mural', 'Aviso da vacina e do exame preventivo', 'Ainda não foi ao mural', 'warn', 'Falta publicar'],
      ['banheiro', 'Banheiro e vestiário', '8 pessoas. Até 10, um banheiro com privacidade basta', 'ok', 'Em dia'],
    ]);
  });

  it('a faixa do alto', () => {
    expect(faixaDaLoja(itensDaLoja(LOJAS_DO_DESENHO.centro))).toEqual({
      tom: 'crit', titulo: 'Programa de riscos e moedor de carne: resolver agora', texto: 'E mais 2 itens que pedem atenção.',
    });
    expect(faixaDaLoja(itensDaLoja(LOJAS_DO_DESENHO.norte))).toEqual({
      tom: 'warn', titulo: '2 itens pedem atenção', texto: 'Saída livre e extintor · Aviso da vacina e do exame preventivo',
    });
    const emDia = com({ saida: LOJAS_DO_DESENHO.centro.saida, mural: { dia: HOJE, leram: 0 } });
    expect(faixaDaLoja(emDia)).toEqual({ tom: 'ok', titulo: 'Tudo em dia', texto: '' });
    expect(faixaDaLoja(com({ nomeacao: { ...NOMEACOES.norte, de: '2026-01-10' } }))).toMatchObject({ tom: 'crit', titulo: 'Pessoa da prevenção: venceu' });
  });

  it('até quando valem o programa, a nomeação e o treino dela', () => {
    expect([programaAte(PROGRAMAS.centro), programaAte(PROGRAMAS.norte)]).toEqual(['2027-04-14', '2028-06-15']);
    expect([nomeacaoAte(NOMEACOES.centro), nomeacaoAte(NOMEACOES.norte)]).toEqual(['2027-03-02', '2027-09-08']);
    expect([treinoDaPrevencaoAte(NOMEACOES.centro), treinoDaPrevencaoAte(NOMEACOES.norte)]).toEqual(['2027-03-15', '2028-09-10']);
  });

  it('as ações: a atrasada primeiro, as feitas no fim, com a data de cada uma', () => {
    const centro = [...ACOES.centro].sort(ordemDasAcoes(HOJE));
    expect(centro.map((a) => [a.id, situacaoDaAcao(a, HOJE), subDaAcao(a, HOJE)])).toEqual([
      ['c1', 'atrasada', 'Marina. Até domingo, 31/01'], ['c2', 'aberta', 'Rafael. Até segunda, 15/03'], ['c3', 'aberta', 'Marina. Até quarta, 31/03'],
      ['c5', 'feita', 'Rafael. Feita em 18/12/2026'], ['c4', 'feita', 'Marina. Feita em 28/10/2026'],
    ]);
    expect([contaDasAcoes(ACOES.centro), contaDasAcoes(ACOES.norte), contaDasAcoes([])]).toEqual(['2 de 5 feitas.', '2 de 3 feitas.', 'Nenhuma ação anotada.']);
    expect([resumoDasAcoes(ACOES.centro, HOJE), resumoDasAcoes(ACOES.norte, HOJE)]).toEqual(['3 abertas, 1 atrasada', '1 aberta']);
    // No próprio dia, ainda dá tempo.
    expect(situacaoDaAcao({ ate: HOJE, feitaEm: null }, HOJE)).toBe('aberta');
  });

  it('a pausa da câmara fria: das 9:40 às 10:00 para quem entrou às 8:00', () => {
    const entrou = Date.parse('2027-02-20T08:00:00-03:00');
    const { de, ate } = pausaDaCamara(entrou);
    expect([de, ate]).toEqual([Date.parse('2027-02-20T09:40:00-03:00'), Date.parse('2027-02-20T10:00:00-03:00')]);
  });

  it('a renovação emenda na que vale', () => {
    expect(proximaNomeacao(NOMEACOES.centro, HOJE)).toEqual({ de: '2027-03-02', ate: '2028-03-01' });
    expect(proximaNomeacao(null, HOJE)).toEqual({ de: HOJE, ate: '2028-02-22' });
    expect(proximaNomeacao({ de: '2025-12-01' }, HOJE)).toEqual({ de: HOJE, ate: '2028-02-22' });
  });
});

describe('o programa de riscos', () => {
  const rever = (muda: Partial<LojaDaSaude>) => item('programa', muda);

  it('sem a data, diz o que falta, sem inventar um prazo', () => {
    expect(rever({ programa: null })).toEqual(['Diga o dia em que ele foi feito', 'warn', 'Falta a data']);
  });
  it('o que mudou antes dele, ou no mesmo dia, quem o fez já viu', () => {
    const mudou = (dia: string) => [{ dia, tipo: 'aparelho' as const, texto: 'Aparelho novo: chapa' }];
    expect(rever({ mudou: mudou('2026-06-15') })).toEqual(['Rever até 15/06/2028', 'ok', 'Em dia']);
    expect(rever({ mudou: mudou('2026-06-16') })).toEqual(['Aparelho novo: chapa', 'crit', 'Rever agora']);
  });
  it('60 dias antes pede para rever, e depois da data diz que passou', () => {
    const feito = (ate: number) => ({ programa: { feitoEm: `2025-${somarDias(HOJE, ate).slice(5)}`, saudeMental: true } });
    expect(rever(feito(61))?.[2]).toBe('Em dia');
    expect(rever(feito(60))).toEqual(['Vale até 24/04/2027', 'crit', 'Rever agora']);
    expect(rever({ programa: { feitoEm: '2025-02-20', saudeMental: true } })).toEqual(['O prazo passou em 20/02/2027', 'crit', 'Rever agora']);
  });
  it('ninguém disse da saúde mental: pede do mesmo jeito', () => {
    expect(porQueRever({ feitoEm: '2027-01-10', saudeMental: null }, [], HOJE)).toEqual([{ tipo: 'saude_mental' }]);
  });
});

describe('a pessoa da prevenção', () => {
  const nomeada = (muda: Partial<LojaDaSaude['nomeacao'] & object>) => item('nomeacao', { nomeacao: { ...NOMEACOES.norte, ...muda } });

  it('cada situação, da mais séria à em dia', () => {
    expect(item('nomeacao', { nomeacao: null })).toEqual(['Ninguém foi nomeado nesta loja', 'warn', 'Falta nomear']);
    expect(nomeada({ de: '2026-02-20' })).toEqual(['Sofia. A nomeação valeu até sábado, 20/02', 'crit', 'Venceu']);
    expect(nomeada({ de: '2026-02-23' })?.[2]).toBe('Vence hoje');
    expect([nomeada({ de: '2026-03-25' })?.[2], nomeada({ de: '2026-03-26' })?.[2]]).toEqual(['Faltam 30 dias', 'Em dia']);
    expect(nomeada({ treinoEm: null })).toEqual(['Sofia. Falta o treino de 12 horas', 'warn', 'Falta o treino']);
    expect(nomeada({ treinoEm: '2025-02-20' })).toEqual(['Sofia. O treino de 12 horas valeu até 20/02/2027', 'warn', 'Falta o treino']);
    expect(nomeada({ treinoEm: '2025-03-15' })).toEqual(['Sofia. O treino de 12 horas vale até 15/03/2027', 'warn', 'Faltam 20 dias']);
    expect(nomeada({ confirmada: false })).toEqual(['Sofia ainda não confirmou que leu', 'warn', 'Falta confirmar']);
  });
  it('com 51 pessoas no endereço, vira a comissão eleita', () => {
    const grande = com({ pessoas: 51 }).find((x) => x.chave === 'nomeacao')!;
    expect(linha(grande)).toEqual(['nomeacao', 'Comissão de prevenção', 'Com 51 pessoas no endereço, ela é eleita (CIPA)', 'warn', 'Pede você']);
    expect(com({ pessoas: 50 }).find((x) => x.chave === 'nomeacao')!.nome).toBe('Pessoa da prevenção');
  });
});

describe('as máquinas, a saída, a moto e a câmara fria', () => {
  const maquina = (treinados: LojaDaSaude['maquinas'][number]['treinados'], usaram: LojaDaSaude['maquinas'][number]['usaram'] = []) =>
    item('maquina:serra_fita', { maquinas: [{ maquina: 'serra_fita', treinados, usaram }] });
  const quem = (nome: string, ate: string | null = '2027-12-01') => ({ id: nome, nome, dia: '2026-12-01', ate });

  it('a máquina diz quem pode usar, e quem usou sem o treino vem antes de tudo', () => {
    expect(maquina([quem('Rui')])).toEqual(['Rui pode usar', 'ok', 'Em dia']);
    expect(maquina([quem('Rui'), quem('Lia', null)])).toEqual(['Rui e Lia podem usar', 'ok', 'Em dia']);
    expect(maquina([])).toEqual(['Ninguém tem o treino', 'warn', 'Falta o treino']);
    expect(maquina([quem('Rui', '2027-02-22')])).toEqual(['O treino de quem usa já passou da data', 'warn', 'Falta o treino']);
    expect(maquina([quem('Rui')], [{ id: 'a', nome: 'Ivo', dia: '2027-02-20' }, { id: 'b', nome: 'Caio', dia: '2027-02-21' }])).toEqual(['Ivo e Caio usaram sem o treino', 'crit', 'Sem treino']);
  });
  it('várias máquinas saem sempre na mesma ordem', () => {
    const vazia = { treinados: [], usaram: [] };
    const chaves = com({ maquinas: [{ maquina: 'amaciador', ...vazia }, { maquina: 'moedor', ...vazia }, { maquina: 'serra_fita', ...vazia }] }).map((x) => x.chave);
    expect(chaves.filter((c) => c.startsWith('maquina'))).toEqual(['maquina:moedor', 'maquina:serra_fita', 'maquina:amaciador']);
  });
  it('a foto da saída: a de ontem vale, a de anteontem não, e sem o item no checklist a tela diz', () => {
    const foto = (dias: number) => item('saida', { saida: { temItem: true, ultima: { dia: somarDias(HOJE, dias), hora: '10:00', quem: null } } });
    expect([foto(0), foto(-1), foto(-2)]).toEqual([
      ['Foto de hoje, às 10:00', 'ok', 'Em dia'], ['Foto de ontem, às 10:00', 'ok', 'Em dia'], ['A última foto é de domingo, 21/02', 'warn', 'Sem foto'],
    ]);
    expect(item('saida', { saida: { temItem: true, ultima: null } })?.[2]).toBe('Sem foto');
    expect(item('saida', { saida: { temItem: false, ultima: null } })?.[2]).toBe('Falta o item');
  });
  it('o texto que promete pressa, segurado ou já no ar', () => {
    const moto = (segurados: number, noAr: number) => item('moto', { moto: { segurados, noAr } });
    expect(moto(0, 0)).toEqual(['Nenhum texto de promoção promete pressa', 'ok', 'Em dia']);
    expect(moto(2, 1)?.[0]).toBe('Segurei 2 textos de promoção que prometem pressa');
    expect(moto(0, 1)).toEqual(['Um texto que já está no ar promete pressa', 'warn', 'Pede você']);
    expect(moto(0, 3)?.[0]).toBe('3 textos que já estão no ar prometem pressa');
  });
  it('a câmara fria sem o lembrete diz que ele não sai, sem virar cobrança', () => {
    expect(item('frio', { frio: { lembra: false } })).toEqual(['A pausa de 20 minutos não é lembrada na tela da cozinha', 'ok', 'Sem lembrete']);
  });
});

describe('quando a equipe cresce', () => {
  it('os tamanhos do desenho, com quantas faltam', () => {
    expect(quandoCresce(8)).toEqual([
      { pessoas: 11, oQue: 'Banheiros separados por sexo', faltam: 3, perto: true }, { pessoas: 21, oQue: 'Mais um conjunto de banheiros', faltam: 13, perto: false },
      { pessoas: 51, oQue: 'Comissão de prevenção eleita (CIPA)', faltam: 43, perto: false },
    ]);
    expect(quandoCresce(7).some((x) => x.perto)).toBe(false);
    expect(quandoCresce(20).map((x) => [x.faltam, x.perto])).toEqual([[0, false], [1, true], [31, false]]);
  });
  it('o banheiro pelo tamanho da equipe', () => {
    const frase = (n: number) => item('banheiro', { pessoas: n })?.[0];
    expect([frase(1), frase(10), frase(11), frase(20), frase(21), frase(41)]).toEqual([
      '1 pessoa. Até 10, um banheiro com privacidade basta', '10 pessoas. Até 10, um banheiro com privacidade basta', '11 pessoas. Os banheiros são separados por sexo',
      '20 pessoas. Os banheiros são separados por sexo', '21 pessoas. São 2 conjuntos de banheiros, separados por sexo', '41 pessoas. São 3 conjuntos de banheiros, separados por sexo',
    ]);
  });
});

describe('os números da loja', () => {
  it('são os da norma, e cada um tem a fonte e a regra que a tela mostra', () => {
    expect(LOJA).toEqual({
      mesesDoPrograma: 24, mesesDaNomeacao: 12, horasDaPrevencao: 12, mesesDoTreinoDaPrevencao: 24, minutosNaCamara: 100, minutosDaPausa: 20, adicionalDaMoto: 30, diasDoPreventivo: 3,
      pessoasPorBanheiro: 20, pessoasComUmBanheiro: 10, pessoasDaComissao: 51,
    });
    for (const chave of Object.values(FONTE_DO_NUMERO_DA_LOJA)) expect(REGRAS.some((r) => r.fonte === chave)).toBe(true);
    for (const x of QUANDO_CRESCE) expect(FONTES[x.fonte].lidaEm).toBe('2026-12-29');
    expect(ANTES_NA_LOJA).toEqual({ programa: 60, nomeacao: 30, pessoas: 3 });
  });
});
