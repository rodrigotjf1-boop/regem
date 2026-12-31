import { lerDaFoto } from './numero-do-relogio';

const foto = (transcricao: string, resto: Record<string, unknown> = {}) => ({ resultados: [{ transcricao, ...resto }] });
const lido = (t: string) => lerDaFoto(foto(t))?.centesimos;

describe('o número do relógio da água na foto (LP4)', () => {
  it.each([
    ['01284,60 m³', 128460],
    ['1.284,60', 128460],
    ['1284,6', 128460],
    ['01284.60 m3', 128460],
    ['01284,607 m³\nQ3 2,5 m³/h\nA21L123456\n2019', 128460],
    ['8,45 m³', 845],
    ['Leitura: 1284 m³', 128400],
    ['1284,60\n01284,60 m³', 128460],
  ])('%j → %d', (t, n) => expect(lido(t)).toBe(n));

  it.each([
    ['dois números diferentes', '1284,60 m³\n1312,10 m³'],
    ['só a vazão do fabricante', 'Qmax 3,0 m³/h\nQn 1,5 m³/h'],
    ['dígitos colados, sem a vírgula nem o m³', '0128460'],
    ['o ano e a série', 'Ano 2019\nSérie 4512,88\nnº 1234,56'],
    ['a hora da foto', '23:40\n30/12/2026'],
    ['pressão', '10 bar 1,6 MPa'],
    ['um número pequeno sem a medida', '2,5'],
    ['nada escrito', ''],
    ['mais do que um relógio de loja marca', '1284607,10 m³'],
  ])('%s: não propõe nada', (_nome, t) => expect(lido(t)).toBeNull());

  it('sem nada escrito, vale o que a leitura descreveu; e a resposta fora do combinado não é leitura', () => {
    expect(lerDaFoto(foto('', { titulo: 'Hidrômetro', contexto: 'O mostrador marca 1.284,60 m³.' }))).toEqual({ centesimos: 128460 });
    expect(lerDaFoto({ resultados: [{ secoes: [{ texto: '1284,60 m³' }] }] })).toEqual({ centesimos: 128460 });
    for (const fora of [null, {}, { resultados: 'x' }, []]) expect(lerDaFoto(fora)).toBeNull();
  });
});
