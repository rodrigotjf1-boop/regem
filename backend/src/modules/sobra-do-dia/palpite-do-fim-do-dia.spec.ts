import { ehHoraDePerguntar, HORA_SEM_HISTORICO, horaDePerguntar, palpiteDaSobra } from './palpite-do-fim-do-dia';

describe('o palpite do que sobrou', () => {
  it('é o preparado menos o que saiu, o que já foi anotado e o que foi doado', () => {
    expect(palpiteDaSobra({ preparado: 6, saiu: 4.1, anotado: 0, doado: 0 })).toBe(1.9);
    expect(palpiteDaSobra({ preparado: 6, saiu: 4.1, anotado: 1.5, doado: 0.4 })).toBe(0);
    expect(palpiteDaSobra({ preparado: 0.3, saiu: 0.1, anotado: 0, doado: 0 })).toBe(0.2);
  });
  it('nunca é negativo: o que saiu a mais veio do que já havia', () => {
    expect(palpiteDaSobra({ preparado: 6, saiu: 9, anotado: 0, doado: 0 })).toBe(0);
  });
});

describe('a hora de perguntar', () => {
  it('é uma hora antes da última venda de costume, e a noite que foi até tarde não a muda', () => {
    expect(horaDePerguntar(['23:10', '23:20', '23:15', '23:40', '02:50'])).toBe('22:20');
  });
  it('passa da meia-noite sem se perder', () => {
    expect(horaDePerguntar(['01:30', '01:40', '01:35', '01:20', '01:45'])).toBe('00:35');
  });
  it('sem noites para medir, usa a hora de fábrica, e nunca pergunta cedo demais nem tarde demais', () => {
    expect(horaDePerguntar(['23:10', '23:20'])).toBe(HORA_SEM_HISTORICO);
    expect(horaDePerguntar(['11:00', '11:00', '11:00', '11:00', '11:00'])).toBe('14:00');
    expect(horaDePerguntar(['05:30', '05:30', '05:30', '05:30', '05:30'])).toBe('03:00');
  });
  it('vale da hora até as 6h da manhã', () => {
    expect(['21:59', '22:00', '23:59', '00:10', '05:59', '06:00', '12:00'].map((h) => ehHoraDePerguntar(h, '22:00'))).toEqual([false, true, true, true, true, false, false]);
  });
});
