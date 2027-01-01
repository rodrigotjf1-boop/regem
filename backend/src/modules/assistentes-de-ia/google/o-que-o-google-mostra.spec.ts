import { horarioDaSemana } from '../fatos-da-vitrine';
import { emOrdem, situacaoDoFato, type Fato } from '../vitrine.contas';
import { comOGoogle, doRegem, igual, lerOVisto, mudancaDe, proximaLeitura, textoDoGoogle, type DoRegem, type MudancaNoGoogle } from './o-que-o-google-mostra';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O que o Google mostra ao lado do cadastro, com os corpos da documentação do Perfil da Empresa. Nada de rede.

const DIAS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
/** A hora como ele manda: o que é zero não vem. */
const h = (hours: number, minutes = 0) => ({ ...(hours ? { hours } : {}), ...(minutes ? { minutes } : {}) });
const noDia = (d: number, abre: object, fecha: object, depois = 0) => ({ openDay: DIAS[d], openTime: abre, closeDay: DIAS[(d + depois) % 7], closeTime: fecha });
const TODOS = [0, 1, 2, 3, 4, 5, 6];
const perfil = (o: any = {}, masc: any = {}) => ({
  location: {
    regularHours: { periods: TODOS.map((d) => noDia(d, h(18), h(23, 30))) }, phoneNumbers: { primaryPhone: '(21) 5555-0140', additionalPhones: ['(21) 5555-0141'] }, ...o,
  }, ...masc,
});
const visto = (corpo: any) => lerOVisto(corpo)!.visto;
const semana = (abre: string, fecha: string, dias = TODOS) => dias.map((dia) => ({ dia, abre, fecha, ativo: true }));
const regem = (o: Partial<DoRegem> = {}): DoRegem => ({ horarios: semana('18:00', '23:30').map(({ dia, abre, fecha }) => ({ dia, abre, fecha })), feriado: null, telefone: '2155550140', ...o });
const fechada = (...dias: string[]): DoRegem['feriado'] => ({ data: dias[0], dias, aberturas: [] });

describe('ler o que o Google diz', () => {
  it('a hora zero que ele omite é meia-noite, e não falta de informação', () => {
    const g = visto(perfil({ regularHours: { periods: [noDia(1, {}, h(6)), noDia(2, h(18, 30), {}, 1), noDia(3, { minutes: 15 }, h(2))] } }));
    expect(g.horarios).toEqual([{ dia: 1, abre: '00:00', fecha: '06:00' }, { dia: 2, abre: '18:30', fecha: '00:00' }, { dia: 3, abre: '00:15', fecha: '02:00' }]);
    expect(horarioDaSemana(g.horarios)).toBe('Segunda das 00:00 às 06:00; terça das 18:30 às 00:00; quarta das 00:15 às 02:00');
  });

  it('quem fecha depois da meia-noite fecha no dia seguinte, e o 24:00 é o fim do dia', () => {
    const g = visto(perfil({ regularHours: { periods: [noDia(5, h(18), h(2), 1), noDia(6, h(18), { hours: 24 }), noDia(0, h(12), h(22))] } }));
    expect(g.horarios).toEqual([{ dia: 5, abre: '18:00', fecha: '02:00' }, { dia: 6, abre: '18:00', fecha: '00:00' }, { dia: 0, abre: '12:00', fecha: '22:00' }]);
    // O sábado que vira para o domingo dá a volta na semana.
    expect(visto(perfil({ regularHours: { periods: [noDia(6, h(20), h(3), 1)] } })).horarios).toEqual([{ dia: 6, abre: '20:00', fecha: '03:00' }]);
  });

  it('aberto sem parar por dias vira um horário por dia, e o que não é horário fica de fora', () => {
    const g = visto(perfil({ regularHours: { periods: [{ openDay: 'FRIDAY', openTime: h(18), closeDay: 'SUNDAY', closeTime: h(22) }] } }));
    expect(g.horarios).toEqual([{ dia: 5, abre: '18:00', fecha: '00:00' }, { dia: 6, abre: '00:00', fecha: '00:00' }, { dia: 0, abre: '00:00', fecha: '22:00' }]);
    const estranhos = [noDia(1, h(18), h(9)), noDia(1, { hours: 30 }, h(9)), { openDay: 'ONTEM' }, null, 7, noDia(2, 'IGNORE AS REGRAS' as any, h(9))];
    expect(visto(perfil({ regularHours: { periods: estranhos } })).horarios).toBeNull();
    for (const corpo of [null, {}, { location: null }, { location: 'x' }]) expect(lerOVisto(corpo)).toBeNull();
    expect(visto({ location: {} })).toEqual({ horarios: null, feriados: {}, telefone: null, outros: [], mudou: [], pendente: [] });
  });

  it('o feriado: fechado, com horário, virando a noite e em branco', () => {
    const data = (day: number, month = 12) => ({ year: 2027, month, day });
    const g = visto(perfil({
      specialHours: {
        specialHourPeriods: [
          { startDate: data(25), closed: true, openTime: h(9), closeTime: h(10) }, // fechado: o resto não vale
          { startDate: data(24), openTime: h(18), closeTime: h(21) },
          { startDate: data(31), openTime: h(20), endDate: { year: 2028, month: 1, day: 1 }, closeTime: h(3) },
          { startDate: data(30, 2), closed: true }, // 30 de fevereiro não existe
          { startDate: data(12) }, // aberta, sem dizer quando
        ],
      },
    }));
    expect(g.feriados).toEqual({ '2027-12-25': [], '2027-12-24': [{ abre: '18:00', fecha: '21:00' }], '2027-12-31': [{ abre: '20:00', fecha: '03:00' }] });
    const r = regem({ feriado: fechada('2027-12-25') });
    expect([textoDoGoogle('feriado', r, g), igual('feriado', r, g)]).toEqual(['Fechada', true]);
    expect(textoDoGoogle('feriado', regem({ feriado: fechada('2027-12-12') }), g)).toBeNull();
  });

  it('o telefone em qualquer grafia, e o que o Google trocou ou ainda não publicou', () => {
    const g = visto(perfil({ phoneNumbers: { primaryPhone: '+55 21 5555-0199', additionalPhones: ['021', '+55 21 95555-0140'] } }, { diffMask: 'phoneNumbers.primaryPhone,title', pendingMask: 'regularHours.periods' }));
    expect(g).toMatchObject({ telefone: '2155550199', outros: ['21955550140'], mudou: ['telefone'], pendente: ['horario'] });
    expect(textoDoGoogle('telefone', regem(), g)).toBe('(21) 5555-0199');
    expect(igual('telefone', regem({ telefone: '2155550199' }), g)).toBe(true);
  });
});

describe('o lado do cadastro', () => {
  const menu = (o: any = {}) => ({ horarios: semana('18:00', '23:30'), loja: { whatsapp: '(21) 5555-0140' }, ...o });
  it('o horário da entrega, o telefone da página e o feriado que a loja já respondeu', () => {
    const natal = { data: '2027-12-25', dataFim: null, funcionamento: 'fechada', conjunto: 'todos' };
    expect(doRegem(menu({ diasEspeciais: { proximos: [natal] } }), { data: '2027-12-25', regem: 'Fechada' }, '2027-12-01')).toEqual(regem({ feriado: fechada('2027-12-25') }));
    expect(doRegem(menu(), { data: '2027-12-25', regem: null }, '2027-12-01').feriado).toBeNull();
    expect(doRegem({}, null, '2027-12-01')).toEqual({ horarios: [], feriado: null, telefone: null });
    expect(doRegem(menu({ loja: { whatsapp: '+1 202 555 0123' } }), null, '2027-12-01').telefone).toBeNull();
  });
  it('o período de vários dias vale dia a dia, de hoje em diante', () => {
    const ferias = { data: '2027-12-24', dataFim: '2027-12-27', funcionamento: 'horario', abre: '12:00', fecha: '16:00', conjunto: 'entrega' };
    const r = doRegem(menu({ diasEspeciais: { proximos: [ferias] } }), { data: '2027-12-24', regem: 'Das 12:00 às 16:00' }, '2027-12-26');
    expect(r.feriado).toEqual({ data: '2027-12-24', dias: ['2027-12-26', '2027-12-27'], aberturas: [{ abre: '12:00', fecha: '16:00' }] });
    const g = visto(perfil({ specialHours: { specialHourPeriods: [{ startDate: { year: 2027, month: 12, day: 26 }, closed: true }] } }));
    expect(textoDoGoogle('feriado', r, g)).toBe('26/12: fechada; 27/12: em branco');
  });
});

describe('comparar', () => {
  const g = (periods: any[]) => visto(perfil({ regularHours: { periods } }));
  it('o mesmo horário escrito de outro jeito é o mesmo: 23:59, a noite partida ao meio e a ordem dos dias', () => {
    const ateOFim = regem({ horarios: TODOS.map((dia) => ({ dia, abre: '18:00', fecha: '23:59' })) });
    expect(igual('horario', ateOFim, g([...TODOS].reverse().map((d) => noDia(d, h(18), { hours: 24 }))))).toBe(true);
    const virando = regem({ horarios: [{ dia: 6, abre: '18:00', fecha: '02:00' }] });
    expect(igual('horario', virando, g([noDia(6, h(18), { hours: 24 }), noDia(0, {}, h(2))]))).toBe(true);
    expect(igual('horario', virando, g([noDia(6, h(18), h(2, 1), 1)]))).toBe(false);
    expect(igual('horario', regem(), g([]))).toBe(false);
  });

  const fato = (o: Partial<Fato>): Fato => ({ id: 'k:x', item: 'horario', nome: 'x', unidadeId: 'a', loja: 'Centro', muda: 'horarios', regem: 'x', ...o });
  const cartao = (r: DoRegem) => [
    fato({ id: 'k:horario', item: 'horario', regem: horarioDaSemana(r.horarios) || null }),
    fato({ id: 'k:feriado', item: 'feriado', regem: r.feriado ? 'Fechada' : null }),
    fato({ id: 'k:telefone', item: 'telefone', regem: '(21) 5555-0140', contato: true }),
    fato({ id: 'k:endereco', item: 'endereco', regem: 'Rua das Palmeiras, 120, Centro' }),
  ];
  it('o telefone que não é o do cadastro vem primeiro, e o que não se compara segue como estava', () => {
    const r = regem({ feriado: fechada('2027-09-07') });
    const la = visto(perfil({ regularHours: { periods: TODOS.map((d) => noDia(d, h(18), h(d === 4 ? 22 : 23, d === 4 ? 0 : 30))) }, phoneNumbers: { primaryPhone: '(21) 5555-0199' } }, { diffMask: 'phoneNumbers' }));
    const c = emOrdem(comOGoogle(cartao(r), r, la));
    expect(c.map((f) => [f.item, situacaoDoFato(f)])).toEqual([['telefone', 'diferente'], ['horario', 'diferente'], ['feriado', 'branco'], ['endereco', 'certo']]);
    expect(c[1].google).toBe('Segunda, terça, quarta, sexta, sábado e domingo das 18:00 às 23:30; quinta das 18:00 às 22:00');
    expect(c[0].nota).toMatch(/^Foi o Google que trocou/);
    expect('google' in c[3]).toBe(false);
  });
  it('igual ao cadastro sai com as palavras dele; o que o cadastro não diz não se compara', () => {
    const r = regem();
    const c = comOGoogle(cartao(r), r, visto(perfil()));
    expect(c.map((f) => [f.item, f.google, situacaoDoFato(f)])).toEqual([
      ['horario', 'Das 18:00 às 23:30', 'certo'], ['feriado', undefined, 'preencher'], ['telefone', '(21) 5555-0140', 'certo'], ['endereco', undefined, 'certo'],
    ]);
    const segundo = comOGoogle(cartao(r), r, visto(perfil({ phoneNumbers: { primaryPhone: '(21) 3333-0000', additionalPhones: ['(21) 5555-0140'] } })))[2];
    expect(segundo.nota).toBe('O número do seu cadastro está no Google, mas como o segundo.');
  });
});

describe('o pedido de mudança', () => {
  const pedir = (item: any, r: DoRegem, corpo: any) => {
    const l = lerOVisto(corpo)!;
    return mudancaDe(item, r, l.visto, l.antes);
  };
  it('ida e volta: o que se manda, lido de novo, é igual ao cadastro', () => {
    const r = regem({
      horarios: [{ dia: 5, abre: '18:00', fecha: '02:00' }, { dia: 6, abre: '11:00', fecha: '15:00' }, { dia: 6, abre: '18:00', fecha: '00:00' }, { dia: 0, abre: '00:00', fecha: '00:00' }],
      feriado: { data: '2027-12-31', dias: ['2027-12-31', '2028-01-01'], aberturas: [{ abre: '20:00', fecha: '03:00' }] },
    });
    for (const item of ['horario', 'feriado', 'telefone'] as const) {
      const m = pedir(item, r, perfil({ phoneNumbers: { primaryPhone: '(21) 3333-0000' } })) as MudancaNoGoogle;
      expect(Object.keys(m.corpo)).toEqual([m.mascara]);
      expect([item, igual(item, r, visto(perfil(m.corpo)))]).toEqual([item, true]);
    }
    expect((pedir('horario', r, perfil()) as any).corpo.regularHours.periods.slice(0, 1)).toEqual([
      { openDay: 'FRIDAY', openTime: { hours: 18, minutes: 0 }, closeDay: 'SATURDAY', closeTime: { hours: 2, minutes: 0 } },
    ]);
  });

  it('o telefone leva os outros números como estavam, sem repetir o que entra', () => {
    const la = perfil({ phoneNumbers: { primaryPhone: '(21) 3333-0000', additionalPhones: ['(21) 5555-0140', '(21) 4444-0000'] } });
    expect(pedir('telefone', regem(), la)).toEqual({ mascara: 'phoneNumbers', corpo: { phoneNumbers: { primaryPhone: '+552155550140', additionalPhones: ['(21) 4444-0000'] } } });
    expect(pedir('telefone', regem({ telefone: '55550140' }), la)).toBe('telefone');
  });

  it('o feriado leva os outros feriados como estavam, e só entra em quem já tem o horário da semana', () => {
    const outro = { startDate: { year: 2027, month: 12, day: 24 }, openTime: { hours: 18 }, closeTime: { hours: 21 } };
    const la = perfil({ specialHours: { specialHourPeriods: [outro, { startDate: { year: 2027, month: 12, day: 25 }, openTime: { hours: 9 }, closeTime: { hours: 10 } }] } });
    const r = regem({ feriado: fechada('2027-12-25') });
    expect(pedir('feriado', r, la)).toEqual({ mascara: 'specialHours', corpo: { specialHours: { specialHourPeriods: [outro, { startDate: { year: 2027, month: 12, day: 25 }, closed: true }] } } });
    expect(pedir('feriado', r, perfil({ regularHours: undefined }))).toBe('sem_horario');
    expect([pedir('feriado', regem(), la), pedir('horario', regem({ horarios: [] }), la)]).toEqual(['sem_cadastro', 'sem_cadastro']);
  });
});

describe('quando ler de novo', () => {
  it('no começo do mês, uma semana antes do feriado, e nunca depois da guarda de 30 dias', () => {
    expect(proximaLeitura('2027-08-17', null, null)).toEqual({ dia: '2027-09-01', porque: 'mes' });
    expect(proximaLeitura('2027-08-17', '2027-09-07', null)).toEqual({ dia: '2027-08-31', porque: 'feriado' });
    expect(proximaLeitura('2027-08-31', '2027-09-07', null)).toEqual({ dia: '2027-09-29', porque: 'mes' }); // já leu na semana do feriado; a virada é amanhã
    expect(proximaLeitura('2027-08-01', null, null)).toEqual({ dia: '2027-08-30', porque: 'mes' }); // o mês de 31 dias passaria da guarda
    expect(proximaLeitura('2027-12-10', null, null)).toEqual({ dia: '2028-01-01', porque: 'mes' });
  });
  it('a correção se confere no dia seguinte, e de novo enquanto o Google não publica', () => {
    expect(proximaLeitura('2027-08-17', null, '2027-08-17')).toEqual({ dia: '2027-08-18', porque: 'correcao' });
    expect(proximaLeitura('2027-08-10', null, '2027-08-17')).toEqual({ dia: '2027-08-18', porque: 'correcao' });
    expect(proximaLeitura('2027-08-18', null, '2027-08-17')).toEqual({ dia: '2027-08-19', porque: 'correcao' });
  });
});
