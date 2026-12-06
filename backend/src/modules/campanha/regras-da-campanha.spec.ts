import { BadRequestException } from '@nestjs/common';
import {
  CUPOM_MAX_DIAS,
  RECUPERACAO_MAX_DIAS,
  assinaturaDaCriacao,
  decidirCupomDaCampanha,
  dentroDaJanelaDaCampanha,
  lerChaveDaCriacao,
  lerConsultaDaSaida,
  lerConsultaDoHistorico,
  lerCupomDaCampanha,
  lerDiasDeRecuperacao,
  lerDuracaoDoCupom,
  lerHorarioDaCampanha,
  momentoNaOperacao,
  validadeDoCupom,
} from './regras-da-campanha';

// As regras de calendário e de cadastro das campanhas (auditoria de Promoções R1, 04/12/2026). O "agora" vai fixo, em
// instantes UTC — São Paulo é UTC−3 o ano todo: sexta 04/12/2026 23h em SP = sábado 05/12 02h em UTC.
const SP = (diaHora: string) => new Date(`${diaHora}-03:00`);

describe('PROMO-R1-17: a faixa que passa da meia-noite tem a madrugada do dia em que COMEÇOU', () => {
  const sextaDas22As2 = { agendada: true, dias_semana: [5], hora_inicio: '22:00:00', hora_fim: '02:00:00' };

  it('o dia e a hora saem no fuso da operação, seja qual for o fuso do servidor', () => {
    expect(momentoNaOperacao(SP('2026-12-04T23:00'))).toEqual({ dia: 5, hhmm: '23:00' }); // sexta
    expect(momentoNaOperacao(SP('2026-12-05T01:00'))).toEqual({ dia: 6, hhmm: '01:00' }); // sábado
    expect(momentoNaOperacao(SP('2026-12-06T00:00'))).toEqual({ dia: 0, hhmm: '00:00' }); // domingo, meia-noite
  });

  it('sexta das 22h às 2h: sexta 23h e sábado 1h mandam; sexta 1h (a madrugada da faixa de quinta) não', () => {
    expect(dentroDaJanelaDaCampanha(sextaDas22As2, SP('2026-12-04T23:00'))).toBe(true);
    expect(dentroDaJanelaDaCampanha(sextaDas22As2, SP('2026-12-05T01:00'))).toBe(true);
    expect(dentroDaJanelaDaCampanha(sextaDas22As2, SP('2026-12-04T01:00'))).toBe(false);
  });

  it('as bordas: sexta 22h e sábado 2h mandam; sexta 21h59, sábado 2h01 e sábado 22h não', () => {
    expect(dentroDaJanelaDaCampanha(sextaDas22As2, SP('2026-12-04T22:00'))).toBe(true);
    expect(dentroDaJanelaDaCampanha(sextaDas22As2, SP('2026-12-05T02:00'))).toBe(true);
    expect(dentroDaJanelaDaCampanha(sextaDas22As2, SP('2026-12-04T21:59'))).toBe(false);
    expect(dentroDaJanelaDaCampanha(sextaDas22As2, SP('2026-12-05T02:01'))).toBe(false);
    expect(dentroDaJanelaDaCampanha(sextaDas22As2, SP('2026-12-05T22:00'))).toBe(false); // sábado à noite: outro dia
  });

  it('a virada da semana: sábado 22h–2h manda no domingo 1h; domingo 22h–2h manda na segunda 1h e não no domingo 1h', () => {
    const sabado = { agendada: true, dias_semana: [6], hora_inicio: '22:00', hora_fim: '02:00' };
    expect(dentroDaJanelaDaCampanha(sabado, SP('2026-12-06T01:00'))).toBe(true); // domingo 1h = madrugada de sábado
    expect(dentroDaJanelaDaCampanha(sabado, SP('2026-12-05T01:00'))).toBe(false); // sábado 1h = madrugada de sexta
    const domingo = { agendada: true, dias_semana: [0], hora_inicio: '22:00', hora_fim: '02:00' };
    expect(dentroDaJanelaDaCampanha(domingo, SP('2026-12-06T23:30'))).toBe(true); // domingo 23h30
    expect(dentroDaJanelaDaCampanha(domingo, SP('2026-12-07T01:00'))).toBe(true); // segunda 1h = madrugada de domingo
    expect(dentroDaJanelaDaCampanha(domingo, SP('2026-12-06T01:00'))).toBe(false); // domingo 1h = madrugada de sábado
  });

  it('a faixa no mesmo dia e a faixa sem dias marcados seguem como antes', () => {
    const almoco = { agendada: true, dias_semana: [5], hora_inicio: '11:00:00', hora_fim: '14:00:00' };
    expect(dentroDaJanelaDaCampanha(almoco, SP('2026-12-04T12:00'))).toBe(true);
    expect(dentroDaJanelaDaCampanha(almoco, SP('2026-12-04T15:00'))).toBe(false);
    expect(dentroDaJanelaDaCampanha(almoco, SP('2026-12-05T12:00'))).toBe(false);
    const todoDia = { agendada: true, dias_semana: null, hora_inicio: '22:00:00', hora_fim: '02:00:00' };
    expect(dentroDaJanelaDaCampanha(todoDia, SP('2026-12-04T01:00'))).toBe(true);
    expect(dentroDaJanelaDaCampanha(todoDia, SP('2026-12-04T12:00'))).toBe(false);
    expect(dentroDaJanelaDaCampanha({ agendada: false, dias_semana: [1], hora_inicio: '22:00', hora_fim: '02:00' }, SP('2026-12-04T12:00'))).toBe(true);
  });

  it('o período da campanha (começa e termina) continua valendo', () => {
    const c = { ...sextaDas22As2, inicia_em: '2026-12-04T22:30:00-03:00', termina_em: '2026-12-05T01:30:00-03:00' };
    expect(dentroDaJanelaDaCampanha(c, SP('2026-12-04T22:10'))).toBe(false);
    expect(dentroDaJanelaDaCampanha(c, SP('2026-12-05T01:00'))).toBe(true);
    expect(dentroDaJanelaDaCampanha(c, SP('2026-12-05T01:45'))).toBe(false);
  });
});

describe('PROMO-R1-17 (decisão do dono): só o início ou só o fim é recusado no cadastro', () => {
  it('os dois vazios = o dia todo; os dois preenchidos = a faixa', () => {
    expect(lerHorarioDaCampanha(null, undefined)).toEqual({ horaInicio: null, horaFim: null });
    expect(lerHorarioDaCampanha('', '')).toEqual({ horaInicio: null, horaFim: null });
    expect(lerHorarioDaCampanha('22:00', '02:00')).toEqual({ horaInicio: '22:00', horaFim: '02:00' });
    expect(lerHorarioDaCampanha('19:00:00', '23:30:00')).toEqual({ horaInicio: '19:00:00', horaFim: '23:30:00' });
  });

  it('só um dos dois: 400 dizendo qual falta', () => {
    expect(() => lerHorarioDaCampanha('19:00', null)).toThrow('Informe também o horário de fim');
    expect(() => lerHorarioDaCampanha('', '23:00')).toThrow('Informe também o horário de início');
    expect(() => lerHorarioDaCampanha('19:00', null)).toThrow(BadRequestException);
  });

  it('fora do formato HH:MM: 400', () => {
    for (const torto of ['7h', '24:00', '19:60', 19, '19:00:00:00'])
      expect(() => lerHorarioDaCampanha(torto, '23:00')).toThrow('precisa estar no formato HH:MM');
  });
});

describe('PROMO-R1-18: os dias da Recuperação são um inteiro de 1 em diante', () => {
  it('aceita o inteiro (número ou texto de dígitos) e ignora o valor fora da Recuperação', () => {
    expect(lerDiasDeRecuperacao('recuperacao', 45)).toBe(45);
    expect(lerDiasDeRecuperacao('recuperacao', '45')).toBe(45);
    expect(lerDiasDeRecuperacao('recuperacao', 1)).toBe(1);
    expect(lerDiasDeRecuperacao('recuperacao', RECUPERACAO_MAX_DIAS)).toBe(RECUPERACAO_MAX_DIAS);
    expect(lerDiasDeRecuperacao('todos', -1)).toBeUndefined();
  });

  it('recusa −1, 0, vazio, fração, texto e acima do teto', () => {
    for (const torto of [-1, '-1', 0, '0', '', undefined, null, 1.5, '1.5', 'abc', RECUPERACAO_MAX_DIAS + 1, Infinity])
      expect(() => lerDiasDeRecuperacao('recuperacao', torto)).toThrow('Recuperação de clientes: informe os dias sem pedir');
  });
});

describe('PROMO-R1-16: a validade do cupom de N dias parte do dia da operação', () => {
  it('às 22h de 04/12 em São Paulo (já 05/12 em UTC), o cupom de 1 dia vale até 05/12', () => {
    expect(validadeDoCupom(SP('2026-12-04T22:00'), 1)).toBe('2026-12-05');
    expect(validadeDoCupom(SP('2026-12-04T23:59'), 7)).toBe('2026-12-11');
    expect(validadeDoCupom(SP('2026-12-05T00:30'), 1)).toBe('2026-12-06');
    expect(validadeDoCupom(SP('2026-12-31T22:00'), 1)).toBe('2027-01-01');
  });

  it('a duração: inteiro de 1 ao teto; vazio = sem duração; o resto 400', () => {
    expect(lerDuracaoDoCupom(7)).toBe(7);
    expect(lerDuracaoDoCupom('7')).toBe(7);
    expect(lerDuracaoDoCupom(null)).toBeNull();
    expect(lerDuracaoDoCupom('')).toBeNull();
    for (const torto of [0, -1, 1.5, 'x', CUPOM_MAX_DIAS + 1]) expect(() => lerDuracaoDoCupom(torto)).toThrow('A validade do cupom precisa ser');
  });
});

// Auditoria de Promoções R1b (06/12/2026, frente E).
describe('PROMO-R1-32/54: a decisão do cupom da campanha (a mesma na tela e no criar)', () => {
  const HOJE = '2026-12-06';
  const agora = SP('2026-12-06T10:00:00');
  const gravado = (o: Record<string, unknown> = {}) => ({ codigo: 'BEMVINDO', tipo: 'percentual', valor: '10', validade: '2026-12-09', maxUsos: null, ativo: true, usos: 0, ...o });
  const pede = (o: Record<string, unknown> = {}, tipoCampanha = 'cupom') =>
    lerCupomDaCampanha(tipoCampanha, { cupomCodigo: 'bemvindo', criarCupom: true, cupomValor: 10, cupomDuracaoDias: 3, ...o }, agora);

  it('sem código não há cupom; o código vai em maiúsculas', () => {
    expect(lerCupomDaCampanha('cupom', { cupomCodigo: '  ' }, agora)).toBeNull();
    expect(decidirCupomDaCampanha(null, null, HOJE)).toEqual({ acao: 'nenhum' });
    expect(pede()).toMatchObject({ codigo: 'BEMVINDO', criar: true, tipo: 'percentual', valor: '10', validade: '2026-12-09' });
  });

  it('não existe: cria com "criar"; sem "criar", 400 CUPOM_NAO_EXISTE', () => {
    expect(decidirCupomDaCampanha(pede(), null, HOJE)).toMatchObject({ acao: 'criar' });
    expect(decidirCupomDaCampanha(pede({ criarCupom: false }), null, HOJE)).toMatchObject({ acao: 'recusar', status: 400, code: 'CUPOM_NAO_EXISTE' });
  });

  it('existe com os mesmos dados: usa; com outro tipo, valor ou validade: 409 com cada diferença', () => {
    expect(decidirCupomDaCampanha(pede(), gravado(), HOJE)).toMatchObject({ acao: 'usar', cupom: { codigo: 'BEMVINDO' } });
    const frete = decidirCupomDaCampanha(pede(), gravado({ tipo: 'fretegratis', valor: '0' }), HOJE);
    expect(frete).toMatchObject({ acao: 'recusar', status: 409, code: 'CUPOM_DIFERENTE' });
    expect((frete as any).divergencias).toEqual([{ campo: 'tipo', gravado: 'frete grátis', pedido: '10% de desconto' }]);
    expect((decidirCupomDaCampanha(pede(), gravado({ valor: '15' }), HOJE) as any).divergencias.map((d: any) => d.campo)).toEqual(['valor']);
    expect((decidirCupomDaCampanha(pede(), gravado({ validade: '2026-12-31' }), HOJE) as any).divergencias.map((d: any) => d.campo)).toEqual(['validade']);
  });

  it('sem "criar": só a família confere (desconto × frete grátis), não o valor nem a validade', () => {
    expect(decidirCupomDaCampanha(pede({ criarCupom: false }), gravado({ valor: '50', validade: null }), HOJE)).toMatchObject({ acao: 'usar' });
    expect(decidirCupomDaCampanha(pede({ criarCupom: false }, 'frete_gratis'), gravado(), HOJE)).toMatchObject({ status: 409, code: 'CUPOM_DIFERENTE' });
  });

  it('desativado, vencido ou esgotado: 400 com o motivo; "Válido de" no futuro não recusa (a campanha pode ser agendada)', () => {
    const sem = pede({ criarCupom: false });
    expect(decidirCupomDaCampanha(sem, gravado({ ativo: false }), HOJE)).toMatchObject({ status: 400, code: 'CUPOM_INATIVO' });
    expect(decidirCupomDaCampanha(sem, gravado({ validade: '2026-12-05' }), HOJE)).toMatchObject({ status: 400, code: 'CUPOM_VENCIDO' });
    expect(decidirCupomDaCampanha(sem, gravado({ validade: HOJE }), HOJE)).toMatchObject({ acao: 'usar' }); // vale até o fim de hoje
    expect(decidirCupomDaCampanha(sem, gravado({ maxUsos: 2, usos: 2 }), HOJE)).toMatchObject({ status: 400, code: 'CUPOM_ESGOTADO' });
    expect(decidirCupomDaCampanha(sem, gravado({ maxUsos: 2, usos: 1, validoDe: '2026-12-20' }), HOJE)).toMatchObject({ acao: 'usar' });
  });
});

describe('PROMO-R1-36: a chave e a assinatura da criação', () => {
  it('a chave: vazia = sem chave; fora do formato = 400', () => {
    expect(lerChaveDaCriacao(undefined)).toBeNull();
    expect(lerChaveDaCriacao('')).toBeNull();
    expect(lerChaveDaCriacao(' abcdefgh-1234_XY ')).toBe('abcdefgh-1234_XY');
    for (const torta of ['curta', 'com espaço no meio', 'a'.repeat(101), 123, {}]) expect(() => lerChaveDaCriacao(torta)).toThrow(BadRequestException);
  });

  it('a assinatura não depende da ordem das chaves nem dos campos ausentes; muda com qualquer valor', () => {
    const a = assinaturaDaCriacao({ mensagem: 'Oi', segmento: 'todos', cupom: { codigo: 'X', valor: '10' }, link: undefined });
    expect(assinaturaDaCriacao({ cupom: { valor: '10', codigo: 'X' }, segmento: 'todos', mensagem: 'Oi' })).toBe(a);
    expect(assinaturaDaCriacao({ mensagem: 'Oi!', segmento: 'todos', cupom: { codigo: 'X', valor: '10' } })).not.toBe(a);
    expect(assinaturaDaCriacao({ mensagem: 'Oi', segmento: 'todos', cupom: { codigo: 'X', valor: '10' }, link: null })).not.toBe(a);
  });
});

describe('PROMO-R1-55/56: a consulta das listas em páginas (o resto é 400)', () => {
  const POS = '2026-12-06T13:00:00.123456Z|0f8fad5b-d9cb-469f-a165-70867728950e';

  it('o histórico: situação da lista fechada, posição e tamanho', () => {
    expect(lerConsultaDoHistorico({})).toEqual({ situacao: null, apos: null, limite: 20 });
    expect(lerConsultaDoHistorico({ situacao: 'enviando', apos: POS, limite: '50' })).toEqual({
      situacao: 'enviando',
      apos: { criado: '2026-12-06T13:00:00.123456Z', id: '0f8fad5b-d9cb-469f-a165-70867728950e' },
      limite: 50,
    });
    for (const q of [{ situacao: 'ativa' }, { apos: 'ontem' }, { apos: '2026-12-06T13:00:00Z|x' }, { limite: '0' }, { limite: '101' }, { limite: '2.5' }])
      expect(() => lerConsultaDoHistorico(q)).toThrow(BadRequestException);
  });

  it('a lista de SAIR: a busca aparada, com teto', () => {
    expect(lerConsultaDaSaida({ busca: '  Ana ' })).toEqual({ busca: 'Ana', apos: null, limite: 20 });
    expect(lerConsultaDaSaida({ busca: '   ' }).busca).toBeNull();
    expect(() => lerConsultaDaSaida({ busca: 'x'.repeat(61) })).toThrow(BadRequestException);
    expect(() => lerConsultaDaSaida({ busca: ['a'] as any })).toThrow(BadRequestException);
  });
});
