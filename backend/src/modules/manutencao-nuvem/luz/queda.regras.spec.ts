import type { DiaEspecialDoHorario } from '../../../common/horario-da-data';
import {
  BURACO_DA_ROTINA_MS,
  comoEstava,
  ESPERA_DEPOIS_DE_PARAR_MS,
  foraDoAr,
  type HorarioDaLoja,
  minutosFora,
  nossoLadoParou,
  perguntaDePe,
  type QuedaNaConta,
} from './queda.regras';

const MIN = 60_000;
/** Um instante de São Paulo. */
const em = (dia: string, hora: string): number => Date.parse(`${dia}T${hora}:00-03:00`);

describe('fora do ar pelo tempo que a loja escolheu', () => {
  it('no minuto cravado já conta; um instante antes, não', () => {
    const sinal = em('2027-01-26', '21:32');
    expect([2, 5, 15].map((m) => foraDoAr(sinal, sinal + m * MIN, m))).toEqual([true, true, true]);
    expect([2, 5, 15].map((m) => foraDoAr(sinal, sinal + m * MIN - 1, m))).toEqual([false, false, false]);
  });
});

describe('a loja aberta', () => {
  // 26/01/2027 é uma terça. A loja abre às 18:00 e fecha às 00:30, na entrega; a retirada vai até a 01:00.
  const dia = (abre: string, fecha: string) => [0, 1, 2, 3, 4, 5, 6].map((d) => ({ dia: d, abre, fecha, ativo: true }));
  const loja = (p: Partial<HorarioDaLoja> = {}): HorarioDaLoja => ({ semana: { entrega: dia('18:00', '00:30'), retirada: dia('18:00', '01:00') }, especiais: [], caixaAberto: false, ...p });
  const fechada: DiaEspecialDoHorario = { data: '2027-01-26', dataFim: null, nome: 'Folga', funcionamento: 'fechada', abre: null, fecha: null, conjunto: 'todos' };

  it('dentro do horário, na madrugada da véspera e pela retirada; fora dele, fechada', () => {
    expect(comoEstava(loja(), em('2027-01-26', '21:32'))).toBe('horario');
    expect(comoEstava(loja(), em('2027-01-27', '00:20'))).toBe('horario');
    expect(comoEstava(loja(), em('2027-01-27', '00:50'))).toBe('horario');
    expect(comoEstava(loja(), em('2027-01-27', '01:20'))).toBeNull();
    expect(comoEstava(loja(), em('2027-01-26', '10:00'))).toBeNull();
  });

  it('o dia especial fechado fecha; o caixa aberto depois do horário abre, e diz que foi por ele', () => {
    expect(comoEstava(loja({ especiais: [fechada] }), em('2027-01-26', '21:32'))).toBeNull();
    expect(comoEstava(loja({ caixaAberto: true }), em('2027-01-27', '03:10'))).toBe('caixa');
    // No horário, é o horário que sustenta: a pergunta não precisa do caixa.
    expect(comoEstava(loja({ caixaAberto: true }), em('2027-01-26', '21:32'))).toBe('horario');
  });

  it('sem horário cadastrado, só o caixa aberto diz que a loja está aberta', () => {
    const sem = { semana: { entrega: [], retirada: [] } };
    expect(comoEstava(loja(sem), em('2027-01-26', '21:32'))).toBeNull();
    expect(comoEstava(loja({ ...sem, caixaAberto: true }), em('2027-01-26', '21:32'))).toBe('caixa');
  });
});

describe('o nosso lado também cai', () => {
  const agora = em('2027-01-26', '21:40');

  it('acabou de subir: espera 6 minutos antes de dizer que alguém está fora do ar', () => {
    const p = { subiuEm: agora - 2 * MIN, ultimaVoltaEm: null, voltouEm: null };
    expect(nossoLadoParou(p, agora)).toEqual({ espera: true, voltouEm: p.subiuEm });
    expect(nossoLadoParou({ ...p, subiuEm: agora - ESPERA_DEPOIS_DE_PARAR_MS }, agora).espera).toBe(false);
  });

  it('a rotina ficou sem rodar (o banco fora do ar): espera de novo, a partir de agora', () => {
    const p = { subiuEm: agora - 600 * MIN, ultimaVoltaEm: agora - BURACO_DA_ROTINA_MS - 1, voltouEm: null };
    expect(nossoLadoParou(p, agora)).toEqual({ espera: true, voltouEm: agora });
    // Na volta seguinte, a espera continua contando de quando voltou.
    expect(nossoLadoParou({ ...p, ultimaVoltaEm: agora, voltouEm: agora }, agora + MIN)).toEqual({ espera: true, voltouEm: agora });
    expect(nossoLadoParou({ ...p, ultimaVoltaEm: agora + 6 * MIN, voltouEm: agora }, agora + 6 * MIN).espera).toBe(false);
  });

  it('rodando a cada minuto, ninguém espera', () => {
    expect(nossoLadoParou({ subiuEm: agora - 600 * MIN, ultimaVoltaEm: agora - MIN, voltouEm: null }, agora).espera).toBe(false);
  });
});

describe('a pergunta', () => {
  const caiuEm = em('2027-01-26', '21:32');
  const queda = (p: Partial<QuedaNaConta> = {}): QuedaNaConta => ({ caiuEm, voltouEm: em('2027-01-26', '21:51'), resposta: null, peloCaixa: false, ...p });

  it('sai quando o servidor volta; se não volta, depois de 1 hora; respondida, some', () => {
    expect(perguntaDePe(queda(), em('2027-01-26', '21:52'))).toBe(true);
    expect(perguntaDePe(queda({ voltouEm: null }), caiuEm + 59 * MIN)).toBe(false);
    expect(perguntaDePe(queda({ voltouEm: null }), caiuEm + 60 * MIN)).toBe(true);
    expect(perguntaDePe(queda({ resposta: 'nada_parou' }), em('2027-01-26', '21:52'))).toBe(false);
  });

  it('a que só o caixa sustenta espera o servidor voltar, por mais que demore: é ele que diz se o caixa seguia aberto', () => {
    expect(perguntaDePe(queda({ peloCaixa: true, voltouEm: null }), caiuEm + 600 * MIN)).toBe(false);
    expect(perguntaDePe(queda({ peloCaixa: true }), em('2027-01-26', '21:52'))).toBe(true);
  });

  it('vale 3 dias', () => {
    expect(perguntaDePe(queda(), em('2027-01-29', '21:51'))).toBe(true);
    expect(perguntaDePe(queda(), em('2027-01-29', '21:52'))).toBe(false);
  });

  it('o tempo fora: 19 minutos; menos de um minuto vira 1; sem voltar, não se diz', () => {
    expect([minutosFora(queda()), minutosFora(queda({ voltouEm: caiuEm + 20_000 })), minutosFora(queda({ voltouEm: null }))]).toEqual([19, 1, null]);
  });
});
