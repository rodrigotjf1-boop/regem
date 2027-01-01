import { parcelasDoDia } from '../../common/conta-do-turno';
import { fgts, TABELAS_DO_INSS } from '../../common/inss-do-mes';
import {
  abaixoDoMinimo,
  aA,
  avisoDoMister,
  chaveNoFormulario,
  chaveRecusada,
  correcaoDeOutroMes,
  contaDoDesconto,
  custoDaConta,
  detalheDaConta,
  estimativaDoVale,
  eventoConferida,
  eventoConfirmou,
  eventoCorrecao,
  eventoDuvida,
  eventoMulta,
  eventoPagamento,
  eventoReciboMandado,
  eventoReciboNaoSaiu,
  eventoResposta,
  horaNoturna,
  horarioDaConta,
  inssDaGaveta,
  inssMudou,
  itemNaPagina,
  JA_MANDOU_AS_DUVIDAS,
  mensagemDaResposta,
  mensagemDoRecibo,
  motivoDoRecibo,
  NOTA_DA_DUVIDA,
  NOTA_DAS_PARCELAS,
  notaDoDiaDoPagamento,
  parcelasDaGaveta,
  parcelasDaMulta,
  quandoPagou,
  rodapeDaConta,
  rotuloDaConta,
  ROTULOS_DAS_SITUACOES_DA_CONTA,
  seloDaConta,
  semChavePix,
  textoDaConferida,
  textoDaConfirmacao,
  textoDasNoturnas,
  textoDoAviso,
  textoDoDesconto,
  textoDoPagamento,
  textoDoValeACreditar,
  textoDoValeCreditado,
  textosDaFalta,
  tituloDaConta,
  VAZIO_DAS_CONTAS,
  valeNaConta,
  variaveisDoRecibo,
  type DetalheDaConta,
  type NumerosDaConta,
} from './textos-da-conta';

// AS FRASES DA CONTA DO DIA (contratação, frente 3, fase 8; protótipo `regem-contratacao-intermitente.html`, aba "Conta do dia"):
// cada literal do protótipo (C:nn), com a pessoa no feminino, no masculino e sem o sexo no cadastro, e as frases [proposta].

const SP = 'America/Sao_Paulo';
/** Um instante pela parede de São Paulo. */
const em = (local: string) => new Date(`${local}:00-03:00`);
const numeros = (minDia: number, minNoite: number, exDia = 0, exNoite = 0, horaNoite: number | null = 6000, pct = 0): NumerosDaConta => {
  const p = parcelasDoDia({ horaDiaCentavos: 5000, horaNoiteCentavos: horaNoite, minDia, minNoite, minExtraDia: exDia, minExtraNoite: exNoite, periculosidadePct: pct });
  return {
    minDia, minNoite, minExtraDia: exDia, minExtraNoite: exNoite, horaDiaCentavos: 5000, horaNoiteCentavos: horaNoite, periculosidadePct: pct, ...p,
    fgts: fgts(p.bruto),
  };
};
const DIA = numeros(480, 0);
const NOITE = numeros(120, 300);

describe('a lista (C:31–68)', () => {
  const base: DetalheDaConta = {
    tipo: 'turno', situacao: 'para_conferir', funcao: 'Atendente de salão', nome: 'Ana Lima', sexo: 'F', motivoEspera: null, falta: null,
    minDia: 480, minNoite: 0, brutoCentavos: 55741, liquidoCentavos: 51560, multaCentavos: null, pagarAte: null,
    aceitaEm: em('2027-01-14T11:00'), pagoEm: null, semContatoDesde: null, fuso: SP,
  };

  it('as situações, o vazio, o título e o rótulo de cada linha', () => {
    expect(Object.values(ROTULOS_DAS_SITUACOES_DA_CONTA)).toEqual([
      'Esperando o ponto', 'Marcação faltando', 'Para conferir', 'Conferida', 'Paga', 'Recibo confirmado',
    ]);
    expect(VAZIO_DAS_CONTAS).toEqual({
      titulo: 'Nenhuma conta neste período',
      texto: 'A conta nasce de cada convocação aceita e sai das marcações do ponto.',
    });
    expect(tituloDaConta('Ana Lima', '2027-01-19', '10:00', '19:00')).toBe('Ana Lima · ter., 19/01/2027 · 10h às 19h');
    const r = (situacao: any, o: any = {}) => rotuloDaConta({ situacao, duvidaAberta: false, reciboEnvio: 'enviado', nome: 'Ana Lima', sexo: 'F', ...o });
    expect(r('esperando_ponto')).toBe('Esperando o ponto');
    expect(r('marcacao_faltando')).toBe('Marcação faltando');
    expect(r('para_conferir')).toBe('Para conferir');
    expect(r('conferida')).toBe('Conferida · falta pagar');
    expect(r('paga')).toBe('Paga · recibo mandado');
    expect(r('paga', { duvidaAberta: true })).toBe('Paga · a Ana tem uma dúvida');
    expect(r('paga', { duvidaAberta: true, nome: 'Igor Campos', sexo: 'M' })).toBe('Paga · o Igor tem uma dúvida');
    expect(r('recibo_confirmado')).toBe('Recibo confirmado');
    // [proposta]
    expect(r('paga', { reciboEnvio: 'fora_da_janela' })).toBe('Paga · recibo não saiu');
    expect(r('paga', { reciboEnvio: 'incerto' })).toBe('Paga · recibo sem confirmação');
    expect(r('recibo_confirmado', { duvidaAberta: true })).toBe('Recibo confirmado · a Ana tem uma dúvida');
    expect(seloDaConta({ situacao: 'paga', duvidaAberta: true, nome: 'Ana Lima', sexo: 'F' })).toBe('Dúvida da Ana');
    expect(seloDaConta({ situacao: 'conferida', duvidaAberta: false, nome: 'Ana Lima', sexo: 'F' })).toBe('Conferida');
  });

  it('o detalhe: o dia, a noite paga, a marcação que falta e o turno por vir', () => {
    expect(detalheDaConta(base)).toBe('Atendente de salão · dia de 8 h · bruto R$ 557,41 · líquido R$ 515,60');
    expect(
      detalheDaConta({ ...base, situacao: 'recibo_confirmado', minDia: 120, minNoite: 300, brutoCentavos: 61713, liquidoCentavos: 57085, pagoEm: em('2027-01-17T10:05') }),
    ).toBe('Atendente de salão · noite · bruto R$ 617,13 · líquido R$ 570,85 · paga dom., 17/01');
    const igor = { ...base, funcao: 'Auxiliar de cozinha', nome: 'Igor Campos', sexo: 'M' };
    expect(detalheDaConta({ ...igor, situacao: 'marcacao_faltando', falta: { tipo: 'saida', dia: '2027-01-17' } })).toBe(
      'Auxiliar de cozinha · falta a saída de dom., 17/01: a conta espera a marcação',
    );
    expect(detalheDaConta({ ...igor, situacao: 'esperando_ponto', aceitaEm: em('2027-01-19T09:40') })).toBe(
      'Auxiliar de cozinha · convocação aceita em ter., 19/01 · a conta sai das marcações do ponto',
    );
  });

  it('[proposta] por que a conta espera o ponto, e a multa', () => {
    const espera = (motivoEspera: DetalheDaConta['motivoEspera'], o: Partial<DetalheDaConta> = {}) =>
      detalheDaConta({ ...base, situacao: 'esperando_ponto', motivoEspera, ...o }).replace('Atendente de salão · ', '');
    expect(espera('nao_lido')).toBe('o turno acabou; a Secullum ainda não leu o dia');
    expect(espera('fora_da_secullum')).toBe('a Ana não está na Secullum: cadastre o CPF e o PIS dela e a digital no relógio');
    expect(espera('fora_da_secullum', { nome: 'Igor Campos', sexo: 'M' })).toBe('o Igor não está na Secullum: cadastre o CPF e o PIS dele e a digital no relógio');
    expect(espera('servidor_sem_contato', { semContatoDesde: em('2027-01-20T09:40') })).toBe('o servidor da loja não manda o ponto desde qua., 20/01, 9h40');
    expect(espera('ponto_desligado')).toBe('o ponto do Regem está desligado nesta loja');
    expect(espera('sem_valor_da_hora')).toBe('a convocação não tem o valor da hora');
    expect(detalheDaConta({ ...base, tipo: 'multa', situacao: 'conferida', multaCentavos: 30857, pagarAte: '2027-02-19' })).toBe(
      'Atendente de salão · turno desmarcado sem justo motivo · multa de R$ 308,57 · pagar até sex., 19/02',
    );
    expect(detalheDaConta({ ...base, situacao: 'marcacao_faltando', falta: { tipo: 'nenhuma' } })).toBe(
      'Atendente de salão · nenhuma marcação do turno: a conta espera o ponto',
    );
  });
});

describe('a gaveta: o turno e as marcações (C:80–104)', () => {
  it('o horário com o intervalo e a falta da saída, na loja do Regem e na da Secullum', () => {
    expect(horarioDaConta({ inicio: '10:00', fim: '19:00', pausaInicio: '14:00', pausaFim: '15:00' })).toBe('10h às 19h, intervalo das 14h às 15h');
    expect(horarioDaConta({ inicio: '19:00', fim: '03:00', pausaInicio: null, pausaFim: null })).toBe('19h às 3h');
    const depois =
      'Com a marcação, a conta volta para "Para conferir". O pagamento espera até lá; quantas horas cabem no "imediato" fica a confirmar com a contabilidade.';
    expect(textosDaFalta({ tipo: 'saida', dia: '2027-01-17' }, 'regem')).toEqual({
      titulo: 'Falta a saída de dom., 17/01',
      texto: 'Sem ela, o Regem não faz a conta. Inclua a saída em Pessoas › Gerenciamento de ponto › "Incluir marcação", com a justificativa.',
      depois,
    });
    expect(textosDaFalta({ tipo: 'saida', dia: '2027-01-17' }, 'secullum').texto).toBe(
      'Sem ela, o Regem não faz a conta. O ponto desta loja é batido no relógio da Secullum: inclua a saída na Secullum, com o motivo. O Regem lê de novo em alguns minutos.',
    );
    expect(textosDaFalta({ tipo: 'entrada', dia: '2027-01-19' }, 'regem').titulo).toBe('Falta a entrada de ter., 19/01');
    expect(textosDaFalta({ tipo: 'nenhuma' }, 'regem').titulo).toBe('Nenhuma marcação do turno');
    expect(textosDaFalta({ tipo: 'fora_de_ordem', dia: '2027-01-19' }, 'regem').titulo).toBe('As marcações de ter., 19/01 não fecham');
    expect(avisoDoMister('gerente')).toBe('O aviso "Ponto esquecido" do Mister já foi ao gerente.');
    expect([avisoDoMister('outro'), avisoDoMister(null)]).toEqual(['O aviso "Ponto esquecido" do Mister já saiu.', null]);
  });

  it('[proposta] os avisos que não travam', () => {
    const d = { turno: { data: '2027-01-19', inicio: '10:00', fim: '19:00' }, fonte: 'regem' as const };
    expect(textoDoAviso({ codigo: 'sem_intervalo', minutos: 540 }, d)).toBe(
      'Sem a marcação do intervalo: a conta paga o turno inteiro, das 10h às 19h. Se houve intervalo, inclua as duas marcações em Pessoas › Gerenciamento de ponto.',
    );
    expect(textoDoAviso({ codigo: 'alem_do_convocado', minutos: 30 }, d)).toBe('Trabalhou 30 min além do horário convocado.');
    expect(textoDoAviso({ codigo: 'aquem_do_convocado', minutos: 60 }, d)).toBe('1 h a menos que o horário convocado.');
    expect(textoDoAviso({ codigo: 'hora_extra', minutos: 45 }, d)).toBe(
      'Passou de 8 h no dia: 45 min com 50% a mais (CLT, art. 59 §1º). A base da hora extra fica a confirmar com a contabilidade.',
    );
    expect(textoDasNoturnas(240, 300, 343)).toBe(
      'As horas da noite da Secullum (4 h) não batem com as batidas (5 h de relógio, 5 h 43 min pagas). Confira o cartão na Secullum.',
    );
  });
});

describe('as parcelas (C:105–128)', () => {
  const linhas = (n: NumerosDaConta, inss: number, liquido: number) => parcelasDaGaveta(n, inss, liquido).map((p) => [p.rotulo, p.conta, p.valorCentavos, p.sinal]);

  it('o dia de 8 h, linha a linha', () => {
    expect(linhas(DIA, 4181, 51560)).toEqual([
      ['Horas', '8 h × R$ 50,00', 40000, '+'],
      ['Adicional noturno', 'nenhuma hora entre 22h e 5h', null, '+'],
      ['DSR', '1/6 de R$ 400,00 (horas + adicional)', 6667, '+'],
      ['Férias', '1/12 de R$ 466,67 (horas + adicional + DSR)', 3889, '+'],
      ['1/3 de férias', '1/3 de R$ 38,89', 1296, '+'],
      ['13º', '1/12 de R$ 466,67', 3889, '+'],
      ['Bruto', 'a soma das parcelas', 55741, '+'],
      ['INSS', 'pelo acumulado do mês (abaixo)', 4181, '-'],
      ['Líquido', 'o que vai no Pix', 51560, '+'],
      ['FGTS', '8% do bruto, pago pela loja na guia do mês; fora do Pix', 4459, '+'],
    ]);
    expect(NOTA_DAS_PARCELAS).toBe(
      'O adicional entra na base antes do DSR, das férias e do 13º, pelo método da contabilidade da loja (orientação escrita de 15/12/2026).',
    );
    expect(horaNoturna(DIA, 'regem')).toBeNull();
  });

  it('a noite das 19h às 3h, linha a linha, e a caixa da hora da noite (a frase do ponto de hoje só na loja do Regem)', () => {
    const l = linhas(NOITE, 4628, 57085);
    expect(l[0]).toEqual(['Horas', '(2 h de dia + 5 h 42 min 51 s pagos pelas 5 h de relógio da noite) × R$ 50,00', 38571, '+']);
    expect(l[1]).toEqual(['Adicional noturno', '20% de R$ 285,71 (as horas pagas da noite)', 5714, '+']);
    expect(l.slice(2, 7)).toEqual([
      ['DSR', '1/6 de R$ 442,85 (horas + adicional)', 7381, '+'],
      ['Férias', '1/12 de R$ 516,66 (horas + adicional + DSR)', 4306, '+'],
      ['1/3 de férias', '1/3 de R$ 43,06', 1435, '+'],
      ['13º', '1/12 de R$ 516,66', 4306, '+'],
      ['Bruto', 'a soma das parcelas', 61713, '+'],
    ]);
    const daLei =
      'Das 22h às 5h, com pelo menos 20% a mais (CLT, art. 73). Cada hora de relógio vale 1,1429 hora paga; com os 20%, custa 1,37 vez a hora do dia.';
    expect(horaNoturna(NOITE, 'regem')).toEqual({
      titulo: 'A hora da noite tem 52 min 30 s',
      texto: `${daLei} O ponto de hoje não aplica a hora reduzida e pagaria R$ 557,41 de bruto neste turno: R$ 59,72 a menos.`,
    });
    expect(horaNoturna(NOITE, 'secullum')?.texto).toBe(daLei);
  });

  it('a hora extra [proposta], a hora da noite do contrato maior que os 20% e a multa', () => {
    const extra = linhas(numeros(510, 0, 30), 0, 0);
    expect(extra[0][1]).toBe('8 h 30 min × R$ 50,00');
    expect(extra[2]).toEqual(['Hora extra (50%)', '30 min além de 8 h no dia', 1250, '+']);
    expect(extra[3][1]).toBe('1/6 de R$ 437,50 (horas + adicionais)');
    expect(extra[4][1]).toBe('1/12 de R$ 510,42 (horas + adicionais + DSR)');
    expect(linhas(numeros(120, 300, 0, 0, 7000), 0, 0)[1]).toEqual(['Adicional noturno', 'a hora da noite do contrato, R$ 70,00, maior que os 20%', 11429, '+']);
    // só a noite: sem o "de dia"
    expect(linhas(numeros(0, 300), 0, 0)[0][1]).toBe('(5 h 42 min 51 s pagos pelas 5 h de relógio da noite) × R$ 50,00');
    expect(parcelasDaMulta(30857, 61713).map((p) => [p.rotulo, p.conta, p.valorCentavos])).toEqual([
      ['Multa de 50%', '50% de R$ 617,13, a conta do turno (CLT, art. 452-A §4º)', 30857],
      ['Líquido', 'o que vai no Pix', 30857],
    ]);
  });

  it('o custo (C:143–150)', () => {
    expect(custoDaConta(DIA)).toEqual({ brutoMaisFgts: 'R$ 602,00', rotuloPorHora: 'Por hora contratada', porHora: 'R$ 75,25, 1,5 vez a hora de R$ 50,00' });
    expect(custoDaConta(NOITE)).toEqual({ brutoMaisFgts: 'R$ 666,50', rotuloPorHora: 'Por hora de relógio (7 h)', porHora: 'R$ 95,21, 1,9 vez a hora de R$ 50,00' });
  });
});

describe('o INSS do mês (C:129–138, C:250–258)', () => {
  const T26 = TABELAS_DO_INSS[0];
  const base = { competencia: '2027-01-01', tabela: T26, daCompetencia: false, irAConfirmar: false, nome: 'Ana Lima', sexo: 'F' };
  const segunda = inssDaGaveta({
    ...base, antes: [{ data: '2027-01-16', brutoCentavos: 61713, inssCentavos: 4628 }], data: '2027-01-19', bruto: 55741,
    brutoDoMes: 117454, inssDoMes: 8809, retidoAntes: 4628, inss: 4181,
  });

  it('a 2ª conta do mês e a 1ª, linha a linha, com a nota', () => {
    expect(segunda.linhas).toEqual([
      { rotulo: 'Bruto de janeiro: 16/01 + 19/01 (R$ 617,13 + R$ 557,41)', valorCentavos: 117454 },
      { rotulo: 'INSS do mês pela tabela (7,5% até R$ 1.621,00)', valorCentavos: 8809 },
      { rotulo: 'Já retido em 16/01', valorCentavos: -4628 },
      { rotulo: 'INSS desta conta', valorCentavos: 4181 },
    ]);
    const primeira = inssDaGaveta({ ...base, antes: [], data: '2027-01-16', bruto: 61713, brutoDoMes: 61713, inssDoMes: 4628, retidoAntes: 0, inss: 4628 });
    expect(primeira.linhas.map((l) => [l.rotulo, l.valorCentavos])).toEqual([
      ['Bruto de janeiro: a 1ª convocação do mês', 61713],
      ['INSS do mês pela tabela (7,5% até R$ 1.621,00)', 4628],
      ['Já retido no mês', 0],
      ['INSS desta conta', 4628],
    ]);
    expect(segunda.nota).toBe(
      'Cada conta retém o INSS do mês menos o que já foi retido: o último Pix do mês já sai certo. O imposto de renda na fonte é zero até ' +
        'R$ 5.000,00 no mês. A tabela é a de 2026; a de 2027 fica a confirmar. Se o INSS do 13º, das férias e do 1/3 entra na conta do mês fica a ' +
        'confirmar com a contabilidade.',
    );
    expect(segunda.ir).toEqual({ aConfirmar: false, texto: 'O imposto de renda na fonte é zero até R$ 5.000,00 no mês.' });
  });

  it('"Por que o INSS vai pelo acumulado do mês", com a conta do turno de dia', () => {
    expect(segunda.porQue.texto).toBe(
      'A tabela do INSS é progressiva e fecha no mês (CLT, art. 452-A §8º). A de 2026: 7,5% até R$ 1.621,00; 9% até R$ 2.902,84; 12% até ' +
        'R$ 4.354,27; 14% até R$ 8.475,55. Com 7,5% em cada dia, o mês sai errado a partir da 3ª convocação. O exemplo usa esta conta (R$ 557,41):',
    );
    expect(segunda.porQue.tabela.map((l) => [l.n, l.brutoDoMes, l.inssDoMes, l.somaDosDias, l.acerto])).toEqual([
      [2, 111482, 8361, 8362, -1],
      [3, 167223, 12619, 12543, 76],
      [4, 222964, 17635, 16724, 911],
    ]);
    expect(segunda.porQue.frase).toBe(
      'Pelo acumulado, o 3º turno do mês desconta R$ 126,19 − R$ 83,61 = R$ 42,58, e o último Pix do mês já sai certo.',
    );
    expect(segunda.abaixoDoMinimo).toBe(
      'Com 2 convocações, o mês fica abaixo de R$ 1.743,00 e só conta como tempo de contribuição se a Ana complementar (Emenda Constitucional ' +
        '103/2019, art. 29); a guia e a alíquota ficam a confirmar.',
    );
  });

  it('[proposta] o imposto de renda a confirmar e o mês com mais de 4 contas', () => {
    const antes = Array.from({ length: 8 }, (_, i) => ({ data: `2027-01-${String(i + 2).padStart(2, '0')}`, brutoCentavos: 55741, inssCentavos: 1 }));
    const nona = inssDaGaveta({ ...base, irAConfirmar: true, antes, data: '2027-01-19', bruto: 55741, brutoDoMes: 501669, inssDoMes: 50386, retidoAntes: 8, inss: 50378 });
    expect(nona.ir).toEqual({
      aConfirmar: true,
      texto: 'Imposto de renda: a contabilidade confirma. O bruto de janeiro, contando o 13º, as férias e o 1/3, passa de R$ 5.000,00 (R$ 5.016,69).',
    });
    // a nota não diz "é zero até" quando passou
    expect(nona.nota).not.toContain('imposto de renda');
    expect(nona.linhas[0].rotulo).toBe(
      'Bruto de janeiro: 02/01 + 03/01 + 04/01 + 05/01 e mais 5 (R$ 557,41 + R$ 557,41 + R$ 557,41 + R$ 557,41 e mais R$ 2.787,05)',
    );
    expect(nona.linhas[2]).toEqual({ rotulo: 'Já retido no mês', valorCentavos: -8 });
    expect(nona.abaixoDoMinimo).toBeNull();
  });

  it('o mês abaixo do salário mínimo é o da competência: R$ 1.700,00 alcança em dezembro de 2026 e não em janeiro de 2027', () => {
    expect(abaixoDoMinimo(170_000, '2026-12-01')).toBe(false);
    expect(abaixoDoMinimo(170_000, '2027-01-01')).toBe(true);
    expect(abaixoDoMinimo(174_300, '2027-01-01')).toBe(false);
  });
});

describe('o vale-transporte (C:26–30, C:139–142)', () => {
  it('a estimativa: ida e volta; a noite que acaba às 3h, só a ida; o gasto do dia ao meio; sem valor', () => {
    const p = { valorIda: 5, valorVolta: 5, gastoDia: null, meios: ['ônibus'] };
    expect(estimativaDoVale({ ...p, fim: '19:00' })).toEqual({ valorCentavos: 1000, descricao: 'ida e volta de ônibus' });
    expect(estimativaDoVale({ ...p, fim: '03:00' })).toEqual({ valorCentavos: 500, descricao: 'a ida de ônibus' });
    expect(estimativaDoVale({ valorIda: null, valorVolta: null, gastoDia: 9.41, meios: ['ônibus', 'metrô'], fim: '19:00' })).toEqual({
      valorCentavos: 941,
      descricao: 'ida e volta de ônibus e metrô',
    });
    expect(estimativaDoVale({ valorIda: null, valorVolta: null, gastoDia: 10, meios: ['ônibus', 'metrô', 'trem'], fim: '03:00' })).toEqual({
      valorCentavos: 500,
      descricao: 'a ida de ônibus, metrô e trem',
    });
    expect(estimativaDoVale({ valorIda: null, valorVolta: null, gastoDia: null, meios: [], fim: '19:00' })).toEqual({ valorCentavos: null, descricao: 'ida e volta' });
  });

  it('a faixa, o creditado e o bloco da conta', () => {
    const igor = { nome: 'Igor Campos', data: '2027-01-24', inicio: '11:00', fim: '19:00', ate: '2027-01-23' };
    expect(textoDoValeACreditar({ ...igor, valorCentavos: 1000, descricao: 'ida e volta de ônibus' })).toBe(
      'Igor Campos · dom., 24/01, 11h às 19h · R$ 10,00 estimado (ida e volta de ônibus, pela declaração de vale da admissão). Crédito no cartão de transporte até sáb., 23/01, nunca no Pix.',
    );
    expect(textoDoValeACreditar({ ...igor, valorCentavos: null, descricao: 'ida e volta' })).toBe(
      'Igor Campos · dom., 24/01, 11h às 19h · sem o valor da condução na ficha. Crédito no cartão de transporte até sáb., 23/01, nunca no Pix.',
    );
    expect(textoDoValeCreditado({ nome: 'Igor Campos', data: '2027-01-24', valorCentavos: 1000, porNome: 'Paula Nunes', em: em('2027-01-20T10:50'), fuso: SP })).toBe(
      'Igor Campos · dom., 24/01 · R$ 10,00 no cartão de transporte, marcado por Paula Nunes em qua., 20/01, 10h50.',
    );
    const nunca = 'Nunca no Pix: o decreto do vale proíbe trocá-lo por dinheiro, e o vale pago em dinheiro entra no FGTS (STJ, Tema 1.334).';
    const porTurno = 'O desconto é por turno, porque o intermitente recebe no fim de cada convocação (CLT, art. 452-A §6º).';
    // O dia de 8 h da Ana: as horas valem R$ 400,00; os 6% (R$ 24,00) passam do vale de R$ 10,00, que sai inteiro.
    const desconto = { valeCentavos: 1000, percentual: 6, baseCentavos: 40000, descontoCentavos: 1000, congelado: false };
    const p = {
      vtQuer: true, vale: { valorCentavos: 1000, descricao: 'ida e volta de ônibus', creditadoEm: em('2027-01-18T15:00') }, nome: 'Ana Lima', sexo: 'F',
      inicioDoTurno: em('2027-01-19T10:00'), fim: '19:00', fuso: SP, desconto,
    };
    expect(valeNaConta(p)).toEqual({
      texto: 'R$ 10,00 no cartão de transporte da Ana (ida e volta de ônibus), creditado em seg., 18/01, antes do turno.',
      nota:
        `${nunca} Desconto de R$ 10,00, o vale inteiro: 6% das horas (R$ 400,00, sem os adicionais) dão R$ 24,00, mais que o vale, e o ` +
        `desconto nunca passa do vale (Decreto 10.854/2021, arts. 114 e 116). ${porTurno}`,
    });
    expect(
      valeNaConta({ ...p, vale: { valorCentavos: 500, descricao: 'a ida de ônibus', creditadoEm: em('2027-01-15T09:00') }, inicioDoTurno: em('2027-01-16T19:00'), fim: '03:00' }).texto,
    ).toBe(
      'R$ 5,00 no cartão de transporte da Ana (a ida de ônibus), creditado em sex., 15/01. A volta às 3h, onde não há ônibus: a van da loja dispensa o vale, e o aplicativo reembolsado não tem regra própria. Fica a confirmar com a contabilidade.',
    );
    const semVale = { ...desconto, valeCentavos: null, descontoCentavos: 0 };
    expect(valeNaConta({ ...p, vale: null, desconto: semVale })).toEqual({
      texto: 'O vale do turno não foi marcado como creditado.',
      nota: `${nunca} Sem vale creditado, sem desconto. ${porTurno}`,
    });
    expect(valeNaConta({ ...p, vale: null, vtQuer: false, desconto: semVale }).texto).toBe('A Ana não pediu o vale-transporte na admissão.');
  });

  it('o desconto do vale: 6% das horas até o vale, a loja paga o resto, e o percentual da convenção', () => {
    // 4 h × R$ 25,00 = R$ 100,00 de horas; 6% = R$ 6,00, menos que o vale de R$ 12,00: a loja paga os outros R$ 6,00.
    const v = { valeCentavos: 1200, percentual: 6, baseCentavos: 10000, descontoCentavos: 600, congelado: false };
    expect(textoDoDesconto(v)).toBe(
      'Desconto de R$ 6,00: 6% das horas (R$ 100,00, sem os adicionais). A loja paga o resto do vale, R$ 6,00 (Decreto 10.854/2021, arts. 114 e 117).',
    );
    expect(contaDoDesconto(v)).toBe('6% de R$ 100,00 (as horas, sem os adicionais), até o vale de R$ 12,00');
    expect(textoDoDesconto({ ...v, percentual: 0, descontoCentavos: 0 })).toBe(
      'Sem desconto: o percentual do vale está em 0% nos ajustes da contratação (pela convenção da loja).',
    );
    expect(contaDoDesconto({ ...v, percentual: 0, descontoCentavos: 0 })).toBe('a loja não desconta o vale (0% nos ajustes da contratação)');
    expect(contaDoDesconto({ ...v, valeCentavos: null, descontoCentavos: 0 })).toBe('nenhum vale creditado para este turno');
    expect(contaDoDesconto({ ...v, valeCentavos: null, descontoCentavos: 0, congelado: true })).toBe('nenhum vale creditado até o pagamento');
  });

  it('a gaveta com a linha do vale entre o INSS e o líquido', () => {
    const n = numeros(480, 0, 0, 0, 6000, 0);
    const v = { valeCentavos: 1000, percentual: 6, baseCentavos: n.horas, descontoCentavos: 1000, congelado: false };
    const l = parcelasDaGaveta(n, 3000, n.bruto - 3000 - 1000, v).map((x) => [x.codigo, x.valorCentavos, x.sinal]);
    expect(l.slice(-4)).toEqual([
      ['inss', 3000, '-'],
      ['vale', 1000, '-'],
      ['liquido', n.bruto - 4000, '+'],
      ['fgts', n.fgts, '+'],
    ]);
    // sem desconto, a linha fica, com o motivo e sem valor
    const semVale = parcelasDaGaveta(n, 3000, n.bruto - 3000, { ...v, valeCentavos: null, descontoCentavos: 0 }).find((x) => x.codigo === 'vale');
    expect(semVale).toMatchObject({ valorCentavos: null, conta: 'nenhum vale creditado para este turno' });
    // a multa e as chamadas antigas sem o vale: sem a linha
    expect(parcelasDaGaveta(n, 3000, n.bruto - 3000).some((x) => x.codigo === 'vale')).toBe(false);
  });
});

describe('conferir, pagar e o histórico (C:153–188)', () => {
  it('a conferida, o pagamento, a confirmação e o campo da chave', () => {
    const conf = { porNome: 'Paula Nunes', em: em('2027-01-20T10:15'), fuso: SP, liquidoCentavos: 51560 };
    expect(textoDaConferida({ ...conf, paga: false })).toEqual({ titulo: 'Conta conferida', texto: 'Por Paula Nunes, em qua., 20/01, 10h15. Falta pagar o líquido de R$ 515,60.' });
    expect(textoDaConferida({ ...conf, paga: true }).texto).toBe('Por Paula Nunes, em qua., 20/01, 10h15.');
    const pg = {
      valorCentavos: 51560, pagoEm: em('2027-01-20T10:30'), lancadoEm: em('2027-01-20T10:31'), envio: 'enviado', enviadoEm: em('2027-01-20T10:31'),
      nome: 'Ana Lima', sexo: 'F', fuso: SP,
    };
    expect(textoDoPagamento(pg)).toEqual({
      titulo: 'Pagamento lançado e recibo mandado',
      texto: 'R$ 515,60 no Pix, pago às 10h30. O recibo foi ao WhatsApp da Ana às 10h31, com o link para ela confirmar.',
    });
    expect(textoDoPagamento({ ...pg, nome: 'Igor Campos', sexo: 'M' }).texto).toContain('ao WhatsApp do Igor às 10h31, com o link para ele confirmar.');
    expect(textoDoPagamento({ ...pg, envio: 'fora_da_janela', enviadoEm: null })).toEqual({
      titulo: 'Pagamento lançado',
      texto:
        'R$ 515,60 no Pix, pago às 10h30. O recibo não saiu pelo WhatsApp da loja: o modelo da mensagem ainda espera a aprovação da Meta, e Ana não falou com a loja nas últimas 24 horas.',
    });
    // pago em outro dia
    expect(quandoPagou(em('2027-01-19T22:10'), em('2027-01-20T10:31'), SP)).toBe('em 19/01, às 22h10');
    expect(textoDaConfirmacao('Ana Lima', 'F', em('2027-01-20T10:52'), SP)).toEqual({
      titulo: 'A Ana confirmou o recibo',
      texto: 'Em qua., 20/01, 10h52, pelo link. A conta está fechada.',
    });
    expect(chaveNoFormulario('ana***@***.com', 'Ana Lima', 'F')).toBe('ana***@***.com, a chave da própria Ana, da admissão');
    expect(chaveNoFormulario('****9f3a', 'Igor Campos', 'M')).toBe('****9f3a, a chave do próprio Igor, da admissão');
  });

  it('o artigo da pessoa', () => {
    expect([aA('Ana Lima', 'F'), aA('Igor Campos', 'M'), aA('Rê', null)]).toEqual(['à Ana', 'ao Igor', 'para Rê']);
  });

  it('as recusas do lançamento', () => {
    expect(semChavePix('Ana Lima', 'F')).toBe('A Ana não tem chave Pix na admissão. Peça a chave pelo link da admissão antes de lançar.');
    expect(chaveRecusada('Igor Campos', 'M')).toBe('A chave Pix da admissão foi recusada na conferência: peça uma chave do CPF do Igor.');
    expect(inssMudou('Ana Lima', 'F', '2027-01-01')).toBe(
      'Outra conta da Ana em janeiro foi lançada agora há pouco, e o INSS desta mudou. Confira o líquido de novo.',
    );
    expect(correcaoDeOutroMes('2027-01-01')).toBe(
      'A correção não muda o mês do pagamento: o INSS de janeiro já foi retido por ele. Fale com a contabilidade.',
    );
  });

  it('cada linha do histórico (C:177–181) e o domingo e o feriado (C:188)', () => {
    expect(eventoConferida('Paula Nunes', 'gerente')).toBe('Conta conferida por Paula Nunes (gerente)');
    expect(eventoPagamento(51560, 'às 10h30')).toBe('Pagamento lançado: R$ 515,60 no Pix, pago às 10h30, com o comprovante');
    expect(eventoReciboMandado('Ana Lima', 'F')).toBe('Recibo em PDF mandado no WhatsApp da Ana');
    expect(eventoConfirmou('Ana Lima', 'F')).toBe('A Ana confirmou o recibo, pelo link');
    expect(eventoDuvida('Ana Lima', 'F')).toBe('A Ana mandou uma dúvida, pelo link');
    expect(NOTA_DA_DUVIDA).toBe('A resposta vai pelo WhatsApp da loja e fica no histórico da conta. O recibo continua pago.');
    expect(eventoResposta('Paula Nunes', 'Porque soma o mês.')).toBe('Resposta à dúvida, por Paula Nunes: Porque soma o mês.');
    expect(eventoMulta('Paula Nunes', 30857, '2027-02-19')).toBe('Multa de 50% registrada por Paula Nunes ao desmarcar o turno: R$ 308,57, a pagar até sex., 19/02.');
    expect(eventoReciboNaoSaiu('equipe_na_conversa', 'Ana Lima')).toBe('O recibo não saiu pelo WhatsApp da loja: a equipe está na conversa com Ana');
    expect(motivoDoRecibo('sem_modelo', 'Ana Lima', 'qr')).toBe('O recibo não saiu pelo WhatsApp da loja: a loja usa a conexão por QR Code. Mande pelo seu WhatsApp.');
    expect([motivoDoRecibo('enviado', 'Ana'), motivoDoRecibo('reservado', 'Ana')]).toEqual([null, null]);
    const c = { porNome: 'Paula Nunes', motivo: 'digitei errado.', fuso: SP };
    expect(eventoCorrecao({ ...c, de: em('2027-01-20T10:30'), para: em('2027-01-20T10:40'), comprovante: false })).toBe(
      'Lançamento corrigido por Paula Nunes: a hora do pagamento passou de 10h30 para 10h40. Motivo: digitei errado.',
    );
    expect(eventoCorrecao({ ...c, de: null, para: null, comprovante: true })).toBe('Lançamento corrigido por Paula Nunes: o comprovante foi trocado. Motivo: digitei errado.');
    expect(eventoCorrecao({ ...c, de: em('2027-01-19T22:10'), para: em('2027-01-20T10:40'), comprovante: true })).toBe(
      'Lançamento corrigido por Paula Nunes: a hora do pagamento passou de ter., 19/01, 22h10 para qua., 20/01, 10h40 e o comprovante foi trocado. Motivo: digitei errado.',
    );
    const fim = 'a lei manda pagar em dia útil, salvo por depósito em conta (CLT, art. 465). Se o Pix conta como esse depósito fica a confirmar com a contabilidade.';
    expect(notaDoDiaDoPagamento('2027-01-17', new Set())).toBe(`Pago num domingo: ${fim}`);
    expect(notaDoDiaDoPagamento('2027-01-20', new Set(['2027-01-20']))).toBe(`Pago num feriado: ${fim}`);
    expect(notaDoDiaDoPagamento('2027-01-20', new Set())).toBeNull();
  });

  it('o rodapé de cada situação (C:190–204)', () => {
    const p = { falta: null, podeAbrirPonto: true, data: '2027-01-19', confirmadaEm: null, fuso: SP };
    expect(rodapeDaConta({ ...p, situacao: 'marcacao_faltando', falta: { tipo: 'saida', dia: '2027-01-17' } })).toEqual({
      dica: 'A conta espera a saída de dom., 17/01.',
      botoes: [{ id: 'abrir_ponto', rotulo: 'Abrir o Gerenciamento de ponto' }],
    });
    expect(rodapeDaConta({ ...p, situacao: 'marcacao_faltando', falta: { tipo: 'saida', dia: '2027-01-17' }, podeAbrirPonto: false }).botoes).toEqual([]);
    expect(rodapeDaConta({ ...p, situacao: 'para_conferir' })).toEqual({ dica: 'Conferir não paga: libera o lançamento.', botoes: [{ id: 'conferir', rotulo: 'Conferir a conta' }] });
    expect(rodapeDaConta({ ...p, situacao: 'conferida' })).toEqual({ dica: 'Falta lançar o pagamento.', botoes: [{ id: 'lancar', rotulo: 'Lançar o pagamento' }] });
    expect(rodapeDaConta({ ...p, situacao: 'paga' })).toEqual({
      dica: 'O recibo de ter., 19/01, em PDF.',
      botoes: [{ id: 'reenviar', rotulo: 'Mandar de novo' }, { id: 'baixar', rotulo: 'Baixar o recibo (PDF)' }, { id: 'corrigir', rotulo: 'Corrigir o lançamento' }],
    });
    expect(rodapeDaConta({ ...p, situacao: 'recibo_confirmado', confirmadaEm: em('2027-01-17T11:20') }).dica).toBe('Paga e confirmada em dom., 17/01.');
  });
});

describe('o WhatsApp e a página da pessoa (C:262, A:282–285)', () => {
  it('a mensagem do recibo, as 4 variáveis do modelo e a resposta à dúvida', () => {
    const p = { loja: 'Burger da Praça · Centro', tipo: 'turno' as const, data: '2027-01-19', liquidoCentavos: 51560, pagoEm: em('2027-01-20T10:30'), lancadoEm: em('2027-01-20T10:31'), fuso: SP };
    expect(mensagemDoRecibo(p)).toBe('Recibo do turno de ter., 19/01: líquido de R$ 515,60, pago no Pix às 10h30. Confira as parcelas e confirme pelo link.');
    expect(variaveisDoRecibo(p)).toEqual(['Burger da Praça · Centro', 'ter., 19/01', '515,60', 'às 10h30']);
    expect(variaveisDoRecibo({ ...p, tipo: 'multa', data: '2027-01-23', pagoEm: em('2027-01-19T22:10') }).slice(1)).toEqual([
      'sáb., 23/01 (a multa do turno desmarcado)',
      '515,60',
      'em 19/01, às 22h10',
    ]);
    expect(mensagemDaResposta('2027-01-19', ' Porque soma o mês. ')).toBe('Sobre o recibo de ter., 19/01: Porque soma o mês.');
  });

  it('"Suas contas": cada item, e o teto das dúvidas', () => {
    const p = { tipo: 'turno' as const, data: '2027-01-19', liquidoCentavos: 51560, multaCentavos: null, pagoEm: em('2027-01-20T10:30'), fuso: SP };
    for (const s of ['para_conferir', 'conferida', 'marcacao_faltando'] as const) expect(itemNaPagina({ ...p, situacao: s })).toBe('ter., 19/01 · a loja está conferindo');
    expect(itemNaPagina({ ...p, situacao: 'paga' })).toBe('ter., 19/01 · R$ 515,60 · pago em 20/01');
    expect(itemNaPagina({ ...p, data: '2027-01-16', liquidoCentavos: 57085, situacao: 'recibo_confirmado' })).toBe('sáb., 16/01 · R$ 570,85 · recibo confirmado');
    const multa = { ...p, tipo: 'multa' as const, data: '2027-01-23', multaCentavos: 30857 };
    expect(itemNaPagina({ ...multa, situacao: 'conferida' })).toBe('sáb., 23/01 · multa do turno desmarcado · R$ 308,57 · a loja ainda vai pagar');
    expect(itemNaPagina({ ...multa, situacao: 'paga' })).toBe('sáb., 23/01 · multa do turno desmarcado · R$ 308,57 · pago em 20/01');
    expect(JA_MANDOU_AS_DUVIDAS).toBe('Você já mandou 3 dúvidas sobre esta conta. A loja responde pelo WhatsApp.');
  });
});

// O ENTREGADOR DE MOTO (frente 5; protótipo, aba "Entregadores", "A conta de sáb., 23/01 (18h às 23h)").
describe('a conta com a periculosidade', () => {
  it('a linha dos 30% logo depois das horas, e as outras partem dela', () => {
    const n = numeros(240, 60, 0, 0, 6000, 30);
    const l = parcelasDaGaveta(n, 3649, 45003).map((p) => [p.codigo, p.rotulo, p.valorCentavos]);
    expect(l).toEqual([
      ['horas', 'Horas', 25714],
      ['periculosidade', 'Periculosidade (30%)', 7714],
      ['adicional', 'Adicional noturno', 1486],
      ['dsr', 'DSR', 5819],
      ['ferias', 'Férias', 3394],
      ['terco', '1/3 de férias', 1131],
      ['decimo', '13º', 3394],
      ['bruto', 'Bruto', 48652],
      ['inss', 'INSS', 3649],
      ['liquido', 'Líquido', 45003],
      ['fgts', 'FGTS', 3892],
    ]);
    const contas = Object.fromEntries(parcelasDaGaveta(n, 3649, 45003).map((p) => [p.codigo, semEspacoDuro(p.conta)]));
    expect(contas.periculosidade).toBe('30% de R$ 257,14, pelo trabalho em moto');
    expect(contas.adicional).toBe('20% de R$ 74,29 (as horas pagas da noite, com a periculosidade)');
    expect(contas.dsr).toBe('1/6 de R$ 349,14 (horas + adicionais)');
    // o custo do turno: R$ 525,44
    expect(semEspacoDuro(custoDaConta(n).brutoMaisFgts)).toBe('R$ 525,44');
  });

  it('a hora da noite do contrato igual aos 20% continua sendo "20%", com ou sem a periculosidade', () => {
    for (const pct of [0, 30])
      expect(parcelasDaGaveta(numeros(120, 300, 0, 0, 6000, pct), 0, 0).find((p) => p.codigo === 'adicional')?.conta).toMatch(/^20% de /);
    expect(parcelasDaGaveta(numeros(120, 300, 0, 0, 7000, 30), 0, 0).find((p) => p.codigo === 'adicional')?.conta).toMatch(/^a hora da noite do contrato/);
  });

  it('sem periculosidade, nenhuma linha a mais', () => {
    expect(parcelasDaGaveta(NOITE, 0, 0).some((p) => p.codigo === 'periculosidade')).toBe(false);
  });
});

/** O "R$" do formatador vem com espaço que não quebra. */
function semEspacoDuro(s: string): string {
  return s.replace(/\u00a0/g, ' ');
}
