import { jornadasDaPessoa, type TurnoPrevisto } from './jornadas';

// O dia da jornada (ERR-1827): o turno que passa da meia-noite é uma jornada só, a do dia da entrada. As horas em UTC−3.
const em = (dia: string, hora: string) => `${dia}T${hora}:00-03:00`;
const marca = (dia: string, hora: string, tipo: string, extra: object = {}) => ({
  id: `${dia.slice(8)} ${hora}`,
  tipo,
  marcadoEm: em(dia, hora),
  dataLocal: dia,
  ...extra,
});
const turno = (dia: string, ini: string, fimDia: string, fim: string): TurnoPrevisto => ({ data: dia, inicioEm: em(dia, ini), fimEm: em(fimDia, fim) });
const dias = (m: any[], t: TurnoPrevisto[] = []) => Object.fromEntries(jornadasDaPessoa(m, t).diaDe);

const NOITE_16 = turno('2026-11-16', '19:00', '2026-11-17', '03:00');
const noite = (d1: string, d2: string) => [
  marca(d1, '19:00', 'entrada'),
  marca(d1, '21:00', 'intervalo_inicio'),
  marca(d1, '22:00', 'intervalo_fim'),
  marca(d2, '03:00', 'saida'),
];

describe('o dia da jornada de cada marcação', () => {
  it('o turno das 19h às 3h é do dia da entrada, com e sem a escala', () => {
    const esperado = { '16 19:00': '2026-11-16', '16 21:00': '2026-11-16', '16 22:00': '2026-11-16', '17 03:00': '2026-11-16' };
    expect(dias(noite('2026-11-16', '2026-11-17'), [NOITE_16])).toEqual(esperado);
    expect(dias(noite('2026-11-16', '2026-11-17'))).toEqual(esperado);
  });

  it('noites seguidas: cada saída fica com a entrada dela', () => {
    const m = [...noite('2026-11-16', '2026-11-17'), ...noite('2026-11-17', '2026-11-18')];
    const r = dias(m);
    expect([r['17 03:00'], r['17 19:00'], r['18 03:00']]).toEqual(['2026-11-16', '2026-11-17', '2026-11-17']);
  });

  it('o turno do dia não muda', () => {
    const m = [marca('2026-11-16', '08:00', 'entrada'), marca('2026-11-16', '12:00', 'saida'), marca('2026-11-16', '13:00', 'entrada'), marca('2026-11-16', '17:00', 'saida')];
    expect(new Set(Object.values(dias(m)))).toEqual(new Set(['2026-11-16']));
  });

  it('a saída esquecida não puxa as batidas do dia seguinte', () => {
    const m = [marca('2026-11-16', '08:00', 'entrada'), marca('2026-11-17', '08:00', 'entrada'), marca('2026-11-17', '17:00', 'saida')];
    expect(dias(m)).toEqual({ '16 08:00': '2026-11-16', '17 08:00': '2026-11-17', '17 17:00': '2026-11-17' });
    // e a saída do outro dia, com a entrada dele também esquecida, passa do limite de 16 h
    expect(dias([marca('2026-11-16', '08:00', 'entrada'), marca('2026-11-17', '17:00', 'saida')])['17 17:00']).toBe('2026-11-17');
  });

  it('a entrada esquecida: a saída da madrugada é do turno da escala; sem escala, do calendário', () => {
    const so = [marca('2026-11-17', '03:10', 'saida')];
    expect(dias(so, [NOITE_16])['17 03:10']).toBe('2026-11-16');
    expect(dias(so)['17 03:10']).toBe('2026-11-17');
  });

  it('a pausa batida como saída e entrada continua a jornada; depois de 2 h sem escala, é outra', () => {
    const pausa = (volta: string) => [marca('2026-11-16', '19:00', 'entrada'), marca('2026-11-16', '23:30', 'saida'), marca('2026-11-17', volta, 'entrada'), marca('2026-11-17', '04:00', 'saida')];
    expect(dias(pausa('00:30'))['17 00:30']).toBe('2026-11-16');
    expect(dias(pausa('00:30'))['17 04:00']).toBe('2026-11-16');
    expect(dias(pausa('01:45'))['17 01:45']).toBe('2026-11-17');
    // com a escala das 19h às 3h, a volta demorada ainda é do turno
    expect(dias(pausa('01:45'), [NOITE_16])['17 01:45']).toBe('2026-11-16');
  });

  it('quem chega antes da meia-noite para o turno da meia-noite é do dia do turno', () => {
    const t = [turno('2026-11-17', '00:00', '2026-11-17', '08:00')];
    const m = [marca('2026-11-16', '23:50', 'entrada'), marca('2026-11-17', '08:05', 'saida')];
    expect(dias(m, t)).toEqual({ '16 23:50': '2026-11-17', '17 08:05': '2026-11-17' });
  });

  it('a dobra: a entrada do turno seguinte é do turno dela, não da pausa do anterior', () => {
    const t = [turno('2026-11-16', '17:00', '2026-11-16', '23:59'), turno('2026-11-17', '00:00', '2026-11-17', '06:00')];
    const m = [marca('2026-11-16', '17:00', 'entrada'), marca('2026-11-17', '00:00', 'saida'), marca('2026-11-17', '00:01', 'entrada'), marca('2026-11-17', '06:00', 'saida')];
    expect(dias(m, t)).toEqual({ '16 17:00': '2026-11-16', '17 00:00': '2026-11-16', '17 00:01': '2026-11-17', '17 06:00': '2026-11-17' });
  });

  it('dois períodos no mesmo dia, o segundo passando da meia-noite: o limite conta da última entrada', () => {
    const m = [marca('2026-11-16', '08:00', 'entrada'), marca('2026-11-16', '12:00', 'saida'), marca('2026-11-16', '19:00', 'entrada'), marca('2026-11-17', '02:00', 'saida')];
    expect(dias(m)['17 02:00']).toBe('2026-11-16');
  });

  it('a desconsiderada aparece na jornada em que caiu e não abre nem fecha nada', () => {
    const m = [
      marca('2026-11-16', '19:00', 'entrada'),
      marca('2026-11-17', '00:10', 'saida', { desconsiderada: true }),
      marca('2026-11-17', '03:00', 'saida'),
    ];
    expect(dias(m)).toEqual({ '16 19:00': '2026-11-16', '17 00:10': '2026-11-16', '17 03:00': '2026-11-16' });
  });

  it('a jornada aberta: quem está no intervalo continua nela; a saída fecha', () => {
    const n = noite('2026-11-16', '2026-11-17');
    expect(jornadasDaPessoa(n.slice(0, 2), []).aberta?.dia).toBe('2026-11-16');
    expect(jornadasDaPessoa(n, []).aberta).toBeNull();
  });
});
