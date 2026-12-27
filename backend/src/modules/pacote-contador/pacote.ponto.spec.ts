// O dia de cada pessoa no ponto e o que a parte "Ponto do mês" diz dele. Funções puras, sem banco.
import type { Batida } from './pacote.correcao';
import { CENTRO, doGerente, doPresidente, NORTE } from './pacote.exemplo.teste-spec';
import type { FatosPonto, PessoaNoPonto } from './pacote.fatos';
import { ponto } from './pacote.folha';
import { lerDia, mesDaPessoa, oQueFaltaBater, type DiaLido } from './pacote.ponto';

const DIA = '2026-12-14';
const ESCALA = { inicio: '14:00', fim: '22:00' };
const dia = (o: Partial<DiaLido> = {}): DiaLido => ({ dia: DIA, batidas: [], escala: null, dito: null, extraMin: 0, noiteMin: 0, ...o });
const INTEIRO: Batida[] = [['entrada', '14:00'], ['intervalo_inicio', '18:00'], ['intervalo_fim', '19:00'], ['saida', '22:00']];

describe('a batida que falta', () => {
  it('só olha o dia com número ímpar de marcações, como a tela do ponto', () => {
    expect(oQueFaltaBater([])).toBeNull();
    expect(oQueFaltaBater(INTEIRO)).toBeNull();
    expect(oQueFaltaBater([['entrada', '14:02'], ['saida', '22:00']])).toBeNull();
  });

  it.each<[string, Batida[], string, string]>([
    ['só entrou', [['entrada', '14:02']], 'saida', 'Entrou às 14:02'],
    ['voltou e não saiu', INTEIRO.slice(0, 3), 'saida', 'Voltou do intervalo às 19:00'],
    ['só saiu', [['saida', '22:05']], 'entrada', 'Saiu às 22:05'],
    ['saiu para o intervalo sem ter entrado', INTEIRO.slice(1), 'entrada', 'Saiu para o intervalo às 18:00'],
    ['não marcou a volta', [INTEIRO[0], INTEIRO[1], INTEIRO[3]], 'intervalo', 'Saiu para o intervalo às 18:00'],
    ['não marcou o começo do intervalo', [INTEIRO[0], INTEIRO[2], INTEIRO[3]], 'intervalo', 'Voltou do intervalo às 19:00'],
    ['entrou duas vezes', [['entrada', '10:00'], ['entrada', '14:00'], ['saida', '18:00']], 'saida', 'Entrou às 10:00'],
  ])('%s', (_nome, batidas, falta, detalhe) => {
    expect(oQueFaltaBater(batidas)).toEqual({ falta, detalhe });
  });
});

describe('o que o dia vale', () => {
  it('sem batida, sem escala e sem palavra da gestão, não é dia da pessoa', () => {
    expect(lerDia(dia())).toBeNull();
  });

  it('escalada e sem batida é falta; abonada, não; a falta que a gestão marcou também conta', () => {
    expect(lerDia(dia({ escala: ESCALA }))).toMatchObject({ dia: { vale: 'falta', atraso: false }, falta: null });
    expect(lerDia(dia({ escala: ESCALA, dito: 'abonado' }))).toMatchObject({ dia: { vale: 'abonado' }, falta: null });
    expect(lerDia(dia({ dito: 'falta' }))).toMatchObject({ dia: { vale: 'falta' }, falta: null });
  });

  it('presente na Escala e sem batida: vale o dia, e falta a marcação', () => {
    expect(lerDia(dia({ escala: ESCALA, dito: 'presente' }))).toEqual({
      dia: { dia: DIA, batidas: [], vale: 'trabalhado', extraMin: 0, noiteMin: 0, atraso: false },
      falta: { dia: DIA, falta: 'todas', detalhe: 'A Escala diz que a pessoa trabalhou' },
    });
  });

  it('quem bateu trabalhou, mesmo com o dia abonado', () => {
    expect(lerDia(dia({ batidas: INTEIRO, escala: ESCALA, dito: 'abonado', noiteMin: 30 }))).toMatchObject({ dia: { vale: 'trabalhado', noiteMin: 30 }, falta: null });
  });

  it('o atraso passa dos 5 minutos da tolerância e se mede pela entrada', () => {
    const chegou = (hora: string): boolean => lerDia(dia({ batidas: [['entrada', hora], ['saida', '22:00']], escala: ESCALA }))!.dia.atraso;
    expect([chegou('13:50'), chegou('14:00'), chegou('14:05'), chegou('14:06')]).toEqual([false, false, false, true]);
    // Sem a entrada, a primeira marcação do dia é a do intervalo: não se diz a que horas a pessoa chegou.
    expect(lerDia(dia({ batidas: INTEIRO.slice(1), escala: ESCALA }))!.dia.atraso).toBe(false);
    // Sem escala não há atraso.
    expect(lerDia(dia({ batidas: [['entrada', '23:00'], ['saida', '23:30']] }))!.dia.atraso).toBe(false);
  });

  it('o turno que passa da meia-noite', () => {
    const noite = { inicio: '18:00', fim: '02:00' };
    expect(lerDia(dia({ batidas: [['entrada', '18:01'], ['saida', '02:04']], escala: noite }))!.dia.atraso).toBe(false);
    expect(lerDia(dia({ batidas: [['entrada', '00:10'], ['saida', '02:00']], escala: noite }))!.dia.atraso).toBe(true);
  });
});

describe('o mês da pessoa', () => {
  const escalada = (d: string, o: Partial<DiaLido> = {}): DiaLido => dia({ dia: d, escala: ESCALA, ...o });

  it('quem não tem batida nenhuma não vira uma lista de faltas', () => {
    expect(mesDaPessoa([escalada('2026-12-01'), escalada('2026-12-02'), escalada('2026-12-03', { dito: 'presente' })]))
      .toEqual({ bateu: false, semBatida: true, dias: [], incompletos: [] });
  });

  it('o que a gestão já disse continua valendo', () => {
    const m = mesDaPessoa([escalada('2026-12-01'), escalada('2026-12-02', { dito: 'falta' }), escalada('2026-12-03', { dito: 'abonado' })]);
    expect(m).toMatchObject({ bateu: false, semBatida: true, incompletos: [] });
    expect(m.dias.map((d) => [d.dia, d.vale])).toEqual([['2026-12-02', 'falta'], ['2026-12-03', 'abonado']]);
  });

  it('o mês todo abonado, ou só com faltas marcadas, não pede batida', () => {
    expect(mesDaPessoa([escalada('2026-12-01', { dito: 'abonado' }), escalada('2026-12-02', { dito: 'falta' })])).toMatchObject({ semBatida: false });
    expect(mesDaPessoa([])).toEqual({ bateu: false, semBatida: false, dias: [], incompletos: [] });
  });

  it('quem bate o ponto tem falta no dia sem batida', () => {
    const m = mesDaPessoa([escalada('2026-12-01', { batidas: INTEIRO }), escalada('2026-12-02'), escalada('2026-12-04', { batidas: INTEIRO.slice(0, 1) })]);
    expect(m).toMatchObject({ bateu: true, semBatida: false, incompletos: [{ dia: '2026-12-04', falta: 'saida', detalhe: 'Entrou às 14:00' }] });
    expect(m.dias.map((d) => d.vale)).toEqual(['trabalhado', 'falta', 'trabalhado']);
  });
});

describe('a parte "Ponto do mês"', () => {
  const pessoa = (o: Partial<PessoaNoPonto> = {}): PessoaNoPonto => ({
    id: 'helena', nome: 'Helena Castro', loja: CENTRO, noRegem: true, semBatida: false, semHoras: false, extraMin: 0, noiteMin: 0, faltas: 0, atrasos: 0, incompletos: [], dias: [], ...o,
  });
  const fatos = (o: Partial<FatosPonto> = {}): FatosPonto => ({ pessoas: [pessoa()], naSecullum: [], semPonto: [], pelaMetade: [], ...o });

  it('quem não bateu o mês inteiro entra uma vez, com o nome', () => {
    const p = ponto(fatos({ pessoas: [pessoa({ semBatida: true }), pessoa({ id: 'igor', nome: 'Igor Martins' })] }), doPresidente);
    expect(p.faltas).toEqual([{ chave: 'ponto|helena', lojaId: 'centro', onde: { texto: 'Pessoas › Gerenciamento de ponto', rota: '/pessoas' }, texto: 'Helena: nenhuma batida no mês' }]);
    expect(p.secoes[0]).toMatchObject({ titulo: 'O que falta', linhas: [{ rotulo: 'Helena Castro', detalhe: 'Estava na escala', marca: { texto: 'Nenhuma batida no mês' } }] });
    expect(p.linhas).toEqual([{ c: 'helena|mes', l: 'centro', p: 'helena', o: 'dezembro', v: 'Nenhuma batida no mês' }]);
  });

  it('a loja em que ninguém bate o ponto é dita uma vez, e as pessoas dela ficam fora da conta', () => {
    const p = ponto(fatos({ semPonto: [NORTE] }), doPresidente);
    expect(p.vai[0]).toBe('1 pessoa');
    expect(p.faltas.map((f) => [f.lojaId, f.texto])).toEqual([['norte', 'Loja Norte: ninguém bateu o ponto em dezembro']]);
    expect(p.acao).toEqual({ texto: 'Abrir o ponto', onde: { texto: 'Pessoas › Gerenciamento de ponto', rota: '/pessoas' } });
    expect(p.arquivos.map((a) => a.nome)).toEqual(['ponto-centro.pdf', 'horas-e-faltas.xlsx']);
  });

  it('a loja da Secullum: o que ainda não chegou, e nenhum espelho do Regem', () => {
    const p = ponto(fatos({
      pessoas: [pessoa({ noRegem: false, semHoras: true })],
      naSecullum: [{ loja: CENTRO, semLigacao: 2, semLeitura: ['2026-12-30', '2026-12-31'] }],
    }), doGerente);
    expect(p.faltas.map((f) => f.texto)).toEqual([
      'Loja Centro: o ponto de 30 e 31/12 ainda não chegou da Secullum',
      'Loja Centro: 1 pessoa ainda sem as horas da Secullum',
      'Loja Centro: 2 pessoas não estão ligadas na Secullum',
    ]);
    expect(p.arquivos.map((a) => a.nome)).toEqual(['horas-e-faltas.xlsx']);
    expect(p.secoes.at(-1)!.texto).toContain('Loja Centro bate o ponto na Secullum: as horas são do cálculo dela, e o arquivo oficial sai de lá.');
  });

  it('quem está sem a loja no cadastro tem o espelho num arquivo à parte', () => {
    const p = ponto(fatos({ pessoas: [pessoa(), pessoa({ id: 'igor', nome: 'Igor Martins', loja: { id: 'sem-loja', nome: 'Sem loja' } })] }), doPresidente);
    expect(p.arquivos.map((a) => [a.nome, a.lojaId])).toEqual([['ponto-centro.pdf', 'centro'], ['ponto-sem-loja.pdf', 'sem-loja'], ['horas-e-faltas.xlsx', null]]);
  });

  it('ninguém ainda: a parte não escreve "0 pessoas"', () => {
    const p = ponto(fatos({ pessoas: [], naSecullum: [{ loja: CENTRO, semLigacao: 0, semLeitura: ['2026-12-31'] }] }), doPresidente);
    expect(p.vai[0]).toBe('Ninguém ainda');
    expect(p.arquivos).toEqual([]);
  });
});
