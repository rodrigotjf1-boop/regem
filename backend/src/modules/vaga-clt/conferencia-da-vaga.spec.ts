// A conferência da vaga CLT com os casos do protótipo (aba "Vaga CLT" de mockups/regem-contratacao-intermitente.html):
// 5x2 tudo certo, o turno de 8 h 24 min, sem domingo de folga, abaixo do piso, e a 12x36 sem e com o acordo coletivo. O piso
// do protótipo (R$ 1.637,21) é de 2026 e ficou abaixo do mínimo de 2027 (R$ 1.743,00): nas contas de 2027 vale R$ 1.800,00 — com o intervalo pago, 192 h passam do teto de 186 h.
import {
  conferirVagaClt,
  problemaDaEntrada,
  diaQueExiste,
  textoDosDias,
  folgasDosDias,
  horasPorExtenso,
  reais,
  type ContextoDaVaga,
  type EntradaDaVaga,
} from './conferencia-da-vaga';

const DATA = '2027-01-11';
const PISO = { centavos: 180_000 };
const PISO_DE_2026 = { centavos: 163_721 };
const ACORDO = { tipo: 'acordo' as const, enviadoEm: '2027-01-11' };
const ctx = (m: Partial<ContextoDaVaga> = {}): ContextoDaVaga => ({ data: DATA, piso: PISO, acordo: null, ...m });
const v5x2 = (m: Partial<EntradaDaVaga> = {}): EntradaDaVaga => ({
  escala: '5x2',
  dias: ['ter', 'qua', 'qui', 'sex', 'sab'],
  primeiroDia: null,
  entrada: '10:00',
  saida: '19:00',
  intervaloMin: 60,
  intervaloPago: false,
  salarioCentavos: 210_000,
  ...m,
});
const v12x36 = (m: Partial<EntradaDaVaga> = {}): EntradaDaVaga => ({
  escala: '12x36',
  dias: [],
  primeiroDia: '2027-01-12',
  entrada: '11:00',
  saida: '23:00',
  intervaloMin: 60,
  intervaloPago: false,
  salarioCentavos: 240_000,
  ...m,
});
const item = (c: ReturnType<typeof conferirVagaClt>, codigo: string) => {
  const i = c.itens.find((x) => x.codigo === codigo);
  if (!i) throw new Error(`sem o item ${codigo}: ${c.itens.map((x) => x.codigo).join(', ')}`);
  return i;
};

describe('conferência da vaga CLT (protótipo, aba "Vaga CLT")', () => {
  it('formatos: reais, horas, dias e folgas', () => {
    expect(reais(210_000)).toBe('R$ 2.100,00');
    expect(reais(780)).toBe('R$ 7,80');
    expect(reais(100_000_000)).toBe('R$ 1.000.000,00');
    expect(horasPorExtenso(8)).toBe('8 h');
    expect(horasPorExtenso(8.4)).toBe('8 h 24 min');
    expect(horasPorExtenso(1.5)).toBe('1 h 30 min');
    expect(textoDosDias(['ter', 'qua', 'qui', 'sex', 'sab'])).toBe('ter. a sáb.');
    expect(textoDosDias(['qua', 'qui', 'sex', 'sab', 'dom'])).toBe('qua. a dom.');
    expect(textoDosDias(['sab', 'dom', 'seg', 'ter', 'qua'])).toBe('sáb. a qua.');
    expect(textoDosDias(['seg', 'ter', 'qui', 'sex', 'sab'])).toBe('seg., ter., qui., sex. e sáb.');
    expect(folgasDosDias(['ter', 'qua', 'qui', 'sex', 'sab'])).toEqual(['dom', 'seg']);
    expect(folgasDosDias(['qua', 'qui', 'sex', 'sab', 'dom'])).toEqual(['seg', 'ter']);
  });

  it('5x2 tudo certo: as contas e a lista como o protótipo', () => {
    const c = conferirVagaClt(v5x2(), ctx());
    expect(c.publicavel).toBe(true);
    expect(c.contas.trabalho).toBe('Trabalho por dia: 8 h (9 h na loja, com 1 h de intervalo) · na semana: 40 h');
    expect(c.contas.linhas).toEqual([
      { rotulo: 'Hora: R$ 2.100,00 ÷ 210', valor: 'R$ 10,00' },
      { rotulo: 'Piso no mês', valor: 'R$ 1.800,00' },
      { rotulo: 'Piso na hora (÷ 210)', valor: 'R$ 8,57' },
    ]);
    expect(item(c, 'regras_escala')).toMatchObject({
      ok: true,
      detalhe: '40 h na semana, 2 repousos (dom. e seg.) e nenhum trecho de 7 dias seguidos.',
    });
    expect(item(c, 'turno_8h')).toMatchObject({ ok: true, detalhe: '8 h por dia, das 10h às 19h, com 1 h de intervalo.' });
    expect(item(c, 'domingo')).toMatchObject({ ok: true, detalhe: 'A folga cai no domingo toda semana.' });
    expect(item(c, 'hora_divisor').detalhe).toBe(
      'R$ 2.100,00 ÷ 210 = R$ 10,00 a hora. O divisor é 210 desde 16/12/2026 e passa a 200 em 16/12/2027.',
    );
    expect(item(c, 'piso')).toMatchObject({ ok: true, detalhe: 'R$ 2.100,00 por mês, acima do piso de R$ 1.800,00.' });
    expect(item(c, 'qual_convencao').tipo).toBe('info');
    expect(c.rodape).toBe('Tudo conferido. A vaga vai para Pessoas › Candidatos e entra na pré-entrevista do WhatsApp.');
    expect(c.divisor).toBe(210);
    expect(c.horaCentavos).toBe(1000);
  });

  it('5x2 com 8 h 24 min: não publica, e o conserto devolve a saída às 19h', () => {
    const c = conferirVagaClt(v5x2({ saida: '19:24' }), ctx());
    expect(c.publicavel).toBe(false);
    expect(c.contas.trabalho).toContain('Trabalho por dia: 8 h 24 min');
    expect(c.contas.trabalho).toContain('na semana: 42 h');
    const t = item(c, 'turno_8h');
    expect(t.ok).toBe(false);
    expect(t.detalhe).toBe(
      '8 h 24 min por dia. A Constituição fixa 8 h por dia, e a loja escolheu até 8 h na 5x2. As 8 h 24 min só com acordo de compensação de horas.',
    );
    expect(t.conserto).toEqual({ rotulo: 'Saída às 19h', muda: { saida: '19:00' } });
    expect(c.motivos).toEqual(['O turno passa de 8 h por dia na 5x2.']);
    expect(c.rodape).toBe('Uma regra não passa: corrija para publicar.');
    // A regra da Escala sozinha aceita as 42 h na semana: só a CI-6 barra.
    expect(item(c, 'regras_escala').ok).toBe(true);
  });

  it('5x2 sem domingo de folga: não publica, e o conserto põe as folgas no dom. e na seg.', () => {
    const c = conferirVagaClt(v5x2({ dias: ['qua', 'qui', 'sex', 'sab', 'dom'] }), ctx());
    expect(c.publicavel).toBe(false);
    const d = item(c, 'domingo');
    expect(d.ok).toBe(false);
    expect(d.detalhe).toBe(
      'Com folgas na seg. e na ter., nenhum domingo é de folga. No comércio, a folga cai num domingo ao menos a cada 3 semanas; para as mulheres, a cada 2.',
    );
    expect(d.conserto).toEqual({ rotulo: 'Folgas no dom. e na seg.', muda: { dias: ['ter', 'qua', 'qui', 'sex', 'sab'] } });
    expect(item(c, 'regras_escala').detalhe).toBe('40 h na semana, 2 repousos (seg. e ter.) e nenhum trecho de 7 dias seguidos.');
    expect(c.motivos).toEqual(['A escala não tem nenhum domingo de folga.']);
  });

  it('5x2 abaixo do piso: não publica (passar do mínimo não basta)', () => {
    // O caso do protótipo, em dezembro de 2026: o piso e o salário mínimo de 2026.
    const c = conferirVagaClt(v5x2({ salarioCentavos: 163_000 }), ctx({ data: '2026-12-21', piso: PISO_DE_2026 }));
    expect(c.publicavel).toBe(false);
    expect(c.contas.linhas[0]).toEqual({ rotulo: 'Hora: R$ 1.630,00 ÷ 210', valor: 'R$ 7,76' });
    expect(item(c, 'piso')).toMatchObject({
      ok: false,
      detalhe:
        'R$ 1.630,00 fica abaixo do piso de R$ 1.637,21 (na hora, R$ 7,76 contra R$ 7,80). Passar do salário mínimo (R$ 1.621,00) não basta: vale o maior piso da função.',
    });
    expect(c.motivos).toEqual(['O salário fica abaixo do piso da função.']);
  });

  it('5x2 sem piso cadastrado: vale o salário mínimo, com o aviso', () => {
    const ok = conferirVagaClt(v5x2(), ctx({ piso: null }));
    expect(ok.publicavel).toBe(true);
    expect(item(ok, 'piso').detalhe).toBe('R$ 2.100,00 por mês, acima do salário mínimo (R$ 1.743,00).');
    expect(item(ok, 'sem_piso').tipo).toBe('aviso');
    expect(ok.rodape).toBe('Tudo conferido, com 1 ponto a confirmar com a contabilidade.');
    const abaixo = conferirVagaClt(v5x2({ salarioCentavos: 150_000 }), ctx({ piso: null }));
    expect(abaixo.publicavel).toBe(false);
    expect(item(abaixo, 'piso').ok).toBe(false);
  });

  it('o salário mínimo é o da data: R$ 1.650,00 passa em dezembro de 2026 e não passa em janeiro de 2027', () => {
    const em = (data: string, salarioCentavos = 165_000) => conferirVagaClt(v5x2({ salarioCentavos }), ctx({ data, piso: null }));
    expect(em('2026-12-31').publicavel).toBe(true);
    const c = em('2027-01-01');
    expect(c.publicavel).toBe(false);
    expect(item(c, 'piso')).toMatchObject({
      ok: false,
      detalhe: 'R$ 1.650,00 fica abaixo do salário mínimo (R$ 1.743,00).',
      conserto: { rotulo: 'Salário de R$ 1.743,00', muda: { salarioCentavos: 174_300 } },
    });
    expect(item(em('2027-01-01', 174_300), 'piso')).toMatchObject({ ok: true, detalhe: 'R$ 1.743,00 por mês, igual ao salário mínimo (R$ 1.743,00).' });
    expect(em('2027-01-01', 174_299).publicavel).toBe(false);
  });

  it('o piso do ano anterior abaixo do salário mínimo: vale o mínimo, com o aviso de cadastrar o piso novo', () => {
    const c = conferirVagaClt(v5x2({ salarioCentavos: 165_000 }), ctx({ piso: PISO_DE_2026 }));
    expect(c.publicavel).toBe(false);
    expect(item(c, 'piso').detalhe).toBe('R$ 1.650,00 fica abaixo do salário mínimo (R$ 1.743,00).');
    expect(item(c, 'piso_abaixo_do_minimo')).toMatchObject({
      tipo: 'aviso',
      detalhe:
        'O piso de R$ 1.637,21 é menor que o salário mínimo de R$ 1.743,00: vale o mínimo. Quando a convenção nova sair, cadastre o piso em ' +
        'Pessoas › Contratação › Ajustes.',
    });
    expect(c.itens.some((i) => i.codigo === 'sem_piso')).toBe(false);
    // O piso igual ao mínimo manda como piso.
    expect(item(conferirVagaClt(v5x2(), ctx({ piso: { centavos: 174_300 } })), 'piso').detalhe).toBe('R$ 2.100,00 por mês, acima do piso de R$ 1.743,00.');
  });

  it('o ano sem o valor no Regem: usa o último e diz que falta confirmar', () => {
    const c = conferirVagaClt(v5x2(), ctx({ data: '2040-01-10', piso: null }));
    expect(item(c, 'minimo_do_ano')).toMatchObject({ tipo: 'aviso', titulo: 'O salário mínimo de 2040 ainda não está no Regem' });
    expect(conferirVagaClt(v5x2(), ctx({ piso: null })).itens.some((i) => i.codigo === 'minimo_do_ano')).toBe(false);
  });

  it('sem salário ou com 4 dias: a lista diz o que falta, sem quebrar', () => {
    const semSalario = conferirVagaClt(v5x2({ salarioCentavos: null }), ctx());
    expect(semSalario.publicavel).toBe(false);
    expect(item(semSalario, 'salario').ok).toBe(false);
    expect(semSalario.horaCentavos).toBeNull();
    const quatro = conferirVagaClt(v5x2({ dias: ['ter', 'qua', 'qui', 'sex'] }), ctx());
    expect(quatro.publicavel).toBe(false);
    expect(item(quatro, 'dias').ok).toBe(false);
  });

  it('12x36 sem convenção nem acordo coletivo: não publica, e oferece a 5x2', () => {
    const c = conferirVagaClt(v12x36(), ctx());
    expect(c.publicavel).toBe(false);
    const a = item(c, 'acordo_12x36');
    expect(a.ok).toBe(false);
    expect(a.detalhe).toBe(
      'Nenhum cadastrado na loja. O Ministério do Trabalho orienta a 12x36 só com convenção ou acordo coletivo, e o acordo individual deixa de valer no que contraria a Emenda 141. Se a convenção da loja permite a 12x36: a confirmar com a contabilidade.',
    );
    expect(a.conserto?.rotulo).toBe('Usar a 5x2');
    expect(c.motivos).toEqual(['A loja não tem convenção nem acordo coletivo que permita a 12x36.']);
    expect(c.rodape).toBe('Sem convenção ou acordo coletivo, a 12x36 não é publicada.');
  });

  it('12x36 com o acordo coletivo: publica, com os 2 pontos a confirmar', () => {
    const c = conferirVagaClt(v12x36(), ctx({ acordo: ACORDO }));
    expect(c.publicavel).toBe(true);
    expect(c.contas.trabalho).toBe('Dia sim, dia não. Trabalho por turno: 11 h (12 h na loja, com 1 h de intervalo).');
    expect(c.contas.linhas).toEqual([
      { rotulo: 'Hora: R$ 2.400,00 ÷ 210', valor: 'R$ 11,43' },
      { rotulo: '31 dias: 16 turnos × 11 h', valor: '176 h' },
      { rotulo: 'Teto: média de 42 h', valor: '186 h' },
    ]);
    expect(item(c, 'acordo_12x36').detalhe).toBe('Acordo coletivo cadastrado em 11/01/2027, com o arquivo assinado.');
    expect(item(c, 'media_mes').detalhe).toBe(
      '176 h num mês de 31 dias, abaixo do teto de 186 h. Com o intervalo pago no lugar do descanso, seriam 192 h, e a vaga não seria publicada.',
    );
    expect(item(c, 'domingo').detalhe).toBe('Dia sim, dia não: a folga cai num domingo a cada 2 semanas.');
    expect(item(c, 'piso').detalhe).toBe('R$ 2.400,00 por mês, acima do piso de R$ 1.800,00.');
    expect(item(c, 'hora_noturna').detalhe).toBe(
      'Das 22h às 23h, a hora conta 52 min 30 s. Se isso entra na média do mês: a confirmar com a contabilidade.',
    );
    expect(item(c, 'semana_40h')).toMatchObject({
      titulo: 'Em 16/12/2027, a semana cai para 40 h',
      detalhe: 'A média de 42 h da 12x36 passa do novo limite, e a escala pode precisar de ajuste.',
    });
    expect(c.rodape).toBe('Tudo conferido, com 2 pontos a confirmar com a contabilidade.');
    expect(c.itens.some((i) => i.codigo === 'regras_escala')).toBe(false);
  });

  it('12x36 com o intervalo pago no lugar do descanso: 192 h passam do teto de 186 h', () => {
    const c = conferirVagaClt(v12x36({ intervaloPago: true }), ctx({ acordo: ACORDO }));
    expect(c.publicavel).toBe(false);
    const m = item(c, 'media_mes');
    expect(m.ok).toBe(false);
    expect(m.detalhe).toBe('192 h num mês de 31 dias, acima do teto de 186 h (a média de 42 h por semana).');
    expect(m.conserto).toEqual({ rotulo: 'Intervalo de 1 h', muda: { intervaloPago: false } });
    // Pago no lugar do descanso não é "sem intervalo" para a Escala (CLT, art. 59-A).
    expect(c.itens.some((i) => i.codigo === 'regras_escala')).toBe(false);
  });

  it('12x36 com turno de 13 h ou o primeiro dia no passado: não publica', () => {
    const longo = conferirVagaClt(v12x36({ entrada: '10:00', saida: '23:00' }), ctx({ acordo: ACORDO }));
    expect(longo.publicavel).toBe(false);
    expect(item(longo, 'regras_escala').detalhe).toContain('na 12x36, o turno vai até 12 h');
    const passado = conferirVagaClt(v12x36({ primeiroDia: '2027-01-10' }), ctx({ acordo: ACORDO }));
    expect(item(passado, 'primeiro_dia').ok).toBe(false);
  });

  it('o divisor e a hora seguem a data: 200 a partir de 16/12/2027', () => {
    const c = conferirVagaClt(v5x2(), ctx({ data: '2027-12-20' }));
    expect(c.divisor).toBe(200);
    expect(item(c, 'hora_divisor').detalhe).toBe('R$ 2.100,00 ÷ 200 = R$ 10,50 a hora.');
  });

  it('problemaDaEntrada: o formato que não dá para conferir', () => {
    expect(problemaDaEntrada(v5x2())).toBeNull();
    expect(problemaDaEntrada(v12x36())).toBeNull();
    expect(problemaDaEntrada(v5x2({ entrada: '25:00' }))).toMatch(/HH:MM/);
    expect(problemaDaEntrada(v5x2({ dias: ['ter', 'ter', 'qua', 'qui', 'sex'] }))).toMatch(/repetido/);
    expect(problemaDaEntrada(v5x2({ dias: ['xyz' as never] }))).toMatch(/seg, ter/);
    expect(problemaDaEntrada(v5x2({ intervaloMin: 45 }))).toMatch(/1 h, 1 h 30 min ou 2 h/);
    expect(problemaDaEntrada(v5x2({ intervaloPago: true }))).toMatch(/tirado/);
    expect(problemaDaEntrada(v12x36({ dias: ['seg'] }))).toMatch(/primeiro dia/);
    expect(problemaDaEntrada(v5x2({ salarioCentavos: 0 }))).toMatch(/maior que zero/);
    expect(problemaDaEntrada(v5x2({ salarioCentavos: 10.5 }))).toMatch(/maior que zero/);
    expect(problemaDaEntrada(v5x2({ salarioCentavos: 10_000_001 }))).toMatch(/passa de/);
    expect(problemaDaEntrada({ ...v5x2(), escala: '6x1' as never })).toMatch(/5x2 ou 12x36/);
    // O dia que não existe no calendário (o `Date.parse` aceitaria e o `::date` do Postgres daria 500).
    expect(problemaDaEntrada(v12x36({ primeiroDia: '2027-02-30' }))).toMatch(/dia que existe/);
    expect(problemaDaEntrada(v12x36({ primeiroDia: '2027-02-28' }))).toBeNull();
  });

  it('diaQueExiste: o formato, o calendário de verdade e de 2000 a 2099', () => {
    expect(['2027-02-28', '2028-02-29', '2000-01-01', '2099-12-31'].map(diaQueExiste)).toEqual([true, true, true, true]);
    expect(['2027-02-29', '2027-02-30', '2027-04-31', '1999-12-31', '2100-01-01', '27-01-01', '', null, 20270101].map(diaQueExiste)).toEqual(
      Array(9).fill(false),
    );
  });
});
