import { horaFalada, horasFaladas } from './hora-falada';

// ERR-1461 (o dono, 05/12/2026): a cliente perguntou por áudio se a entrega ia até 00h30; o atendente escreveu "00:30" e a voz
// disse "meia-noite" três vezes. A hora vai à voz por extenso, pelo código.
describe('a hora como se fala, para a voz (ERR-1461)', () => {
  it('cada hora com o período que tira a dúvida; meia-noite e meio-dia sem período; 30 = "e meia"', () => {
    const casos: Array<[number, number, string]> = [
      [0, 0, 'meia-noite'],
      [0, 30, 'meia-noite e meia'],
      [0, 15, 'meia-noite e quinze'],
      [1, 0, 'uma da madrugada'],
      [2, 30, 'duas e meia da madrugada'],
      [5, 40, 'cinco e quarenta da madrugada'],
      [6, 45, 'seis e quarenta e cinco da manhã'],
      [11, 5, 'onze e cinco da manhã'],
      [12, 0, 'meio-dia'],
      [12, 30, 'meio-dia e meia'],
      [13, 0, 'uma da tarde'],
      [14, 10, 'duas e dez da tarde'],
      [18, 0, 'seis da tarde'],
      [19, 0, 'sete da noite'],
      [20, 21, 'oito e vinte e um da noite'],
      [23, 59, 'onze e cinquenta e nove da noite'],
    ];
    for (const [h, m, dita] of casos) expect(horaFalada(h, m)).toBe(dita);
  });

  it('as respostas do caso do dono, como saíram', () => {
    expect(horasFaladas('Ela abre às 19:00, tanto para entrega quanto para retirada, e a entrega vai até as 00:30.')).toBe(
      'Ela abre às sete da noite, tanto para entrega quanto para retirada, e a entrega vai até a meia-noite e meia.',
    );
    expect(horasFaladas('A entrega vai até as 00:30 (não às 00h), de domingo a domingo. A retirada no balcão vai até as 02:30.')).toBe(
      'A entrega vai até a meia-noite e meia (não à meia-noite), de domingo a domingo. A retirada no balcão vai até as duas e meia da madrugada.',
    );
  });

  it('o artigo certo: "à meia-noite", "ao meio-dia", "da uma"; maiúscula no começo fica', () => {
    expect(horasFaladas('às 12:00')).toBe('ao meio-dia');
    expect(horasFaladas('das 12:00 às 15:00')).toBe('do meio-dia às três da tarde');
    expect(horasFaladas('até as 12h')).toBe('até o meio-dia');
    expect(horasFaladas('das 01:00 às 02:00')).toBe('da uma da madrugada às duas da madrugada');
    expect(horasFaladas('Às 00:30 fecha.')).toBe('À meia-noite e meia fecha.');
    expect(horasFaladas('pelas 00h')).toBe('pela meia-noite');
    expect(horasFaladas('às 13:00')).toBe('à uma da tarde');
  });

  it('as formas com "h": "20h", "7h30", "7h30min", "19hs", "19:00h"; a meia-noite sem artigo também', () => {
    expect(horasFaladas('às 20h.')).toBe('às oito da noite.');
    expect(horasFaladas('das 19h às 2h')).toBe('das sete da noite às duas da madrugada');
    expect(horasFaladas('às 7h30')).toBe('às sete e meia da manhã');
    expect(horasFaladas('às 7h30min')).toBe('às sete e meia da manhã');
    expect(horasFaladas('às 19hs')).toBe('às sete da noite');
    expect(horasFaladas('abre 19:00h')).toBe('abre sete da noite');
    expect(horasFaladas('vai até 00h30')).toBe('vai até meia-noite e meia');
    expect(horasFaladas('fecha 0h')).toBe('fecha meia-noite');
  });

  it('o que NÃO é hora fica como está: duração, 24h, valor, data, número do pedido, "2 horas"', () => {
    for (const t of [
      'Chega em até 1h.',
      'fica pronto em 2h',
      'atendemos 24h',
      'o tempo médio foi 12:30 min',
      'demorou 00:45 minutos',
      'R$ 19,00 no Pix',
      'no dia 07/12',
      'pedido nº 18: 2 X-Bacon',
      'em 2 horas',
      'o 24:00 não existe',
      'X-Bacon 2h e Coca',
      'Oi! Tudo bem?',
    ]) {
      expect(horasFaladas(t)).toBe(t);
    }
  });
});
