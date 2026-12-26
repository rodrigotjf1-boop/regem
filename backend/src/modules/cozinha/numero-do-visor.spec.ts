import { numeroDoVisor } from './numero-do-visor';

/** A resposta da leitura, na forma da porta do DMS Graph (`analisar_arquivo`). */
const lida = (d: { transcricao?: string; secoes?: string[]; titulo?: string; contexto?: string }) => ({
  tipoArquivo: 'imagem',
  resultados: [{ tipo: 'Fotografia', titulo: d.titulo ?? 'Visor de um termômetro', contexto: d.contexto ?? '', secoes: (d.secoes ?? []).map((texto) => ({ texto })), transcricao: d.transcricao ?? '' }],
  franquia: { usadas: 1, total: 100 },
});
const escrito = (transcricao: string) => numeroDoVisor(lida({ transcricao }));

describe('o número do visor na foto', () => {
  it('acha a temperatura escrita, com o grau ao lado ou sozinha, com qualquer sinal de menos', () => {
    for (const [texto, numero] of [
      ['3,8 °C', 3.8],
      ['3.8', 3.8],
      ['-18.5°C', -18.5],
      ['−18 ºC', -18],
      ['–4', -4],
      ['- 18 °C', -18],
      ['64 graus', 64],
      ['8.4 C', 8.4],
      ['0', 0],
      ['-18 ALARM', -18],
    ] as const)
      expect({ texto, ...escrito(texto) }).toEqual({ texto, numero });
  });

  it('a hora, a data, a umidade, a voltagem e o nome do aparelho não são temperatura', () => {
    expect(escrito('10:35\n19/01/2027\n3,8 °C\n65 %')).toEqual({ numero: 3.8 });
    expect(escrito('TI-33 PLUS\n12V 60 Hz\nE4\n5.1')).toEqual({ numero: 5.1 });
    expect(escrito('350 litros\n220 V')).toEqual({ numero: null });
  });

  it('a faixa do adesivo, o ajuste do aparelho e a maior e a menor do dia não são a medida de agora', () => {
    expect(escrito('Conservar de 2 °C a 8 °C\n4,4 °C')).toEqual({ numero: 4.4 });
    expect(escrito('Manter abaixo de 5 °C\n3.8')).toEqual({ numero: 3.8 });
    expect(escrito('MAX 8.4 °C\nMIN 2.1 °C\n3.8 °C')).toEqual({ numero: 3.8 });
    expect(escrito('SET 3\n6.2')).toEqual({ numero: 6.2 });
    expect(escrito('2 - 5 °C')).toEqual({ numero: null });
  });

  it('na dúvida, nenhum número: dois diferentes, só Fahrenheit, ou o que visor nenhum marca', () => {
    expect(escrito('3,8 °C\n8,4 °C')).toEqual({ numero: null });
    expect(escrito('38 °F')).toEqual({ numero: null });
    expect(escrito('38 °F\n3')).toEqual({ numero: null });
    expect(escrito('888')).toEqual({ numero: null });
    expect(escrito('3,85')).toEqual({ numero: null });
    expect(escrito('')).toEqual({ numero: null });
  });

  it('o mesmo número na transcrição e nas seções é um só; sem nada escrito, vale o que ela descreveu com o grau', () => {
    expect(numeroDoVisor(lida({ transcricao: '3,8 °C', secoes: ['Visor: 3,8 °C'] }))).toEqual({ numero: 3.8 });
    expect(numeroDoVisor(lida({ contexto: 'Um termômetro digital marca 3,8 °C dentro da geladeira 2.' }))).toEqual({ numero: 3.8 });
    expect(numeroDoVisor(lida({ contexto: 'Foto de 1 termômetro desligado.' }))).toEqual({ numero: null });
  });

  it('a resposta fora da forma combinada devolve nulo, e a falha fica com quem chamou', () => {
    for (const torto of [null, undefined, 'texto', {}, { resultados: 'x' }]) expect(numeroDoVisor(torto)).toBeNull();
    expect(numeroDoVisor({ resultados: [] })).toEqual({ numero: null });
    expect(numeroDoVisor({ resultados: [null, 3, { transcricao: 5, secoes: [null, {}] }] })).toEqual({ numero: null });
  });
});
