import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { especiaisDoTipo, type DiaEspecialDoHorario } from './horario-da-data';
import {
  CANAIS_QUE_RECUSAM,
  CODIGO_NA_99_DO_DIA_FECHADO,
  diaFechadoDoMomento,
  fechaOsAplicativos,
  lojaRecusaNoDiaFechado,
  MOTIVO_DO_DIA_FECHADO,
  recusadoNoDiaFechado,
  recusaDoDiaFechado,
  type PedidoParaODiaFechado,
} from './dia-fechado';

// O PEDIDO DO APLICATIVO NO DIA FECHADO (ERR-1939). Horas de São Paulo; 24/12/2026 é quinta e 31/12/2026, quinta. As lojas, os
// pedidos e os ids são inventados.

/** O instante de uma data e hora em São Paulo. */
const em = (dia: string, hhmm: string) => new Date(`${dia}T${hhmm}:00-03:00`);
const esp = (p: Partial<DiaEspecialDoHorario>): DiaEspecialDoHorario => ({
  data: '2026-12-24',
  dataFim: null,
  nome: 'Véspera de Natal',
  funcionamento: 'fechada',
  abre: null,
  fecha: null,
  conjunto: 'todos',
  pausarCanais: true,
  ...p,
});
const TODO_DIA = [0, 1, 2, 3, 4, 5, 6];
/** A loja da noite: todo dia das 19:00 às 00:30 (vira a meia-noite). */
const NOITE = TODO_DIA.map((dia) => ({ dia, abre: '19:00', fecha: '00:30', ativo: true }));
/** A loja do dia: almoço e jantar, sem virar a meia-noite. */
const DIA = TODO_DIA.flatMap((dia) => [
  { dia, abre: '11:00', fecha: '15:00', ativo: true },
  { dia, abre: '18:00', fecha: '23:00', ativo: true },
]);

const NATAL = esp({ id: 'e-24' });
const ANO_NOVO = esp({ id: 'e-31', data: '2026-12-31', nome: 'Véspera de Ano-Novo' });
const NO_NATAL = { id: 'e-24', dia: '2026-12-24', nome: 'Véspera de Natal', pausarCanais: true };
const NO_ANO_NOVO = { id: 'e-31', dia: '2026-12-31', nome: 'Véspera de Ano-Novo', pausarCanais: true };

describe('ERR-1939: o dia "Fechada" a que o momento pertence', () => {
  it('no dia fechado, qualquer hora dele: a hora dos três pedidos de 24/12 e também a de quando a loja nem abriria', () => {
    for (const h of ['19:51', '20:00', '20:51', '18:00', '10:00', '00:31', '23:59'])
      expect({ h, fechado: diaFechadoDoMomento(NOITE, [NATAL], em('2026-12-24', h)) }).toEqual({ h, fechado: NO_NATAL });
  });

  it('a madrugada é do dia em que a abertura começou: 00:10 de 24/12, com a véspera aberta até 00:30, ainda é o dia 23', () => {
    expect(diaFechadoDoMomento(NOITE, [NATAL], em('2026-12-24', '00:10'))).toBeNull();
    expect(diaFechadoDoMomento(NOITE, [NATAL], em('2026-12-24', '00:30'))).toBeNull(); // o minuto do fecha ainda vale
    expect(diaFechadoDoMomento(NOITE, [NATAL], em('2026-12-24', '00:31'))).toEqual(NO_NATAL);
    expect(diaFechadoDoMomento(NOITE, [NATAL], em('2026-12-23', '23:50'))).toBeNull();
  });

  it('00:10 de 01/01 com 31/12 fechado é a madrugada de 31/12; passada a hora em que a loja fecharia, e no meio-dia, não', () => {
    expect(diaFechadoDoMomento(NOITE, [ANO_NOVO], em('2027-01-01', '00:10'))).toEqual(NO_ANO_NOVO);
    expect(diaFechadoDoMomento(NOITE, [ANO_NOVO], em('2027-01-01', '00:30'))).toEqual(NO_ANO_NOVO);
    expect(diaFechadoDoMomento(NOITE, [ANO_NOVO], em('2027-01-01', '00:31'))).toBeNull();
    expect(diaFechadoDoMomento(NOITE, [ANO_NOVO], em('2027-01-01', '12:00'))).toBeNull();
    expect(diaFechadoDoMomento(NOITE, [ANO_NOVO], em('2027-01-01', '20:00'))).toBeNull();
  });

  it('dois dias fechados seguidos: a madrugada é do primeiro, e o resto do dia, do segundo', () => {
    const primeiro = esp({ id: 'e-01', data: '2027-01-01', nome: 'Ano-Novo' });
    const lista = [primeiro, ANO_NOVO];
    expect(diaFechadoDoMomento(NOITE, lista, em('2027-01-01', '00:10'))).toEqual(NO_ANO_NOVO);
    expect(diaFechadoDoMomento(NOITE, lista, em('2027-01-01', '00:31'))).toEqual({ ...NO_ANO_NOVO, id: 'e-01', dia: '2027-01-01', nome: 'Ano-Novo' });
    // depois do segundo, a madrugada de 02/01 ainda é de 01/01
    expect(diaFechadoDoMomento(NOITE, lista, em('2027-01-02', '00:10'))).toMatchObject({ id: 'e-01', dia: '2027-01-01' });
  });

  it('o horário da semana que não vira a meia-noite não deixa madrugada para o dia seguinte', () => {
    expect(diaFechadoDoMomento(DIA, [ANO_NOVO], em('2026-12-31', '23:59'))).toEqual(NO_ANO_NOVO);
    expect(diaFechadoDoMomento(DIA, [ANO_NOVO], em('2027-01-01', '00:10'))).toBeNull();
    // e a véspera fechada às 23:00 não segura a madrugada do dia fechado
    expect(diaFechadoDoMomento(DIA, [NATAL], em('2026-12-24', '00:10'))).toEqual(NO_NATAL);
  });

  it('almoço e jantar, com o jantar até as 02:00: vale a madrugada da abertura que vira', () => {
    const ateAsDuas = TODO_DIA.flatMap((dia) => [
      { dia, abre: '11:00', fecha: '15:00' },
      { dia, abre: '18:00', fecha: '02:00' },
    ]);
    expect(diaFechadoDoMomento(ateAsDuas, [ANO_NOVO], em('2027-01-01', '01:59'))).toEqual(NO_ANO_NOVO);
    expect(diaFechadoDoMomento(ateAsDuas, [ANO_NOVO], em('2027-01-01', '02:01'))).toBeNull();
    expect(diaFechadoDoMomento(ateAsDuas, [ANO_NOVO], em('2027-01-01', '11:30'))).toBeNull();
  });

  it('a madrugada é do horário do dia da SEMANA que fechou (só a quinta vai até as 02:00); o dia sem abertura não tem madrugada', () => {
    const soQuinta = NOITE.map((h) => (h.dia === 4 ? { ...h, fecha: '02:00' } : h));
    expect(diaFechadoDoMomento(soQuinta, [ANO_NOVO], em('2027-01-01', '01:00'))).toEqual(NO_ANO_NOVO); // 31/12 é quinta
    const semQuinta = NOITE.map((h) => (h.dia === 4 ? { ...h, ativo: false } : h));
    expect(diaFechadoDoMomento(semQuinta, [ANO_NOVO], em('2027-01-01', '00:10'))).toBeNull();
    expect(diaFechadoDoMomento(semQuinta, [ANO_NOVO], em('2026-12-31', '20:00'))).toEqual(NO_ANO_NOVO); // o próprio dia, sempre
  });

  it('sem horário da semana cadastrado: só o próprio dia, das 00:00 às 23:59', () => {
    for (const semana of [[], null, undefined]) {
      expect(diaFechadoDoMomento(semana, [NATAL], em('2026-12-23', '23:59'))).toBeNull();
      expect(diaFechadoDoMomento(semana, [NATAL], em('2026-12-24', '00:00'))).toEqual(NO_NATAL);
      expect(diaFechadoDoMomento(semana, [NATAL], em('2026-12-24', '23:59'))).toEqual(NO_NATAL);
      expect(diaFechadoDoMomento(semana, [NATAL], em('2026-12-25', '00:00'))).toBeNull();
    }
  });

  it('período de 24/12 a 26/12: fechada do primeiro ao último dia, e o `dia` é o do momento', () => {
    const recesso = esp({ id: 'e-rec', dataFim: '2026-12-26', nome: 'Recesso de Natal' });
    const no = (dia: string) => ({ id: 'e-rec', dia, nome: 'Recesso de Natal', pausarCanais: true });
    expect(diaFechadoDoMomento(NOITE, [recesso], em('2026-12-23', '20:00'))).toBeNull();
    expect(diaFechadoDoMomento(NOITE, [recesso], em('2026-12-24', '20:00'))).toEqual(no('2026-12-24'));
    expect(diaFechadoDoMomento(NOITE, [recesso], em('2026-12-25', '00:10'))).toEqual(no('2026-12-24'));
    expect(diaFechadoDoMomento(NOITE, [recesso], em('2026-12-25', '12:00'))).toEqual(no('2026-12-25'));
    expect(diaFechadoDoMomento(NOITE, [recesso], em('2026-12-26', '23:59'))).toEqual(no('2026-12-26'));
    expect(diaFechadoDoMomento(NOITE, [recesso], em('2026-12-27', '00:10'))).toEqual(no('2026-12-26'));
    expect(diaFechadoDoMomento(NOITE, [recesso], em('2026-12-27', '20:00'))).toBeNull();
  });

  it('dois dias especiais na mesma data: vale o de começo mais recente — aberto por cima do fechado, e fechado por cima do aberto', () => {
    const recesso = esp({ id: 'e-rec', data: '2026-12-20', dataFim: '2027-01-05', nome: 'Recesso' });
    const abre24 = esp({ id: 'e-abre', funcionamento: 'horario', abre: '10:00', fecha: '15:00', nome: 'Véspera até as 15h' });
    for (const lista of [[recesso, abre24], [abre24, recesso]]) {
      expect(diaFechadoDoMomento(NOITE, lista, em('2026-12-24', '12:00'))).toBeNull();
      expect(diaFechadoDoMomento(NOITE, lista, em('2026-12-24', '20:00'))).toBeNull(); // fora do horário dele, mas não é "Fechada"
      expect(diaFechadoDoMomento(NOITE, lista, em('2026-12-25', '20:00'))).toMatchObject({ id: 'e-rec', dia: '2026-12-25' });
    }
    const curto = esp({ id: 'e-curto', data: '2026-12-20', dataFim: '2026-12-31', funcionamento: 'horario', abre: '18:00', fecha: '21:00', nome: 'Horário de férias' });
    expect(diaFechadoDoMomento(NOITE, [curto, NATAL], em('2026-12-24', '20:00'))).toEqual(NO_NATAL);
    expect(diaFechadoDoMomento(NOITE, [curto, NATAL], em('2026-12-25', '20:00'))).toBeNull();
  });

  it('um dia fechado em cima de outro dia fechado: o nome e o id são os do que começou por último', () => {
    const recesso = esp({ id: 'e-rec', data: '2026-12-20', dataFim: '2027-01-05', nome: 'Recesso' });
    expect(diaFechadoDoMomento(NOITE, [recesso, NATAL], em('2026-12-24', '20:00'))).toEqual(NO_NATAL);
    expect(diaFechadoDoMomento(NOITE, [recesso, NATAL], em('2026-12-25', '00:10'))).toEqual(NO_NATAL); // a madrugada do 24
    expect(diaFechadoDoMomento(NOITE, [recesso, NATAL], em('2026-12-25', '20:00'))).toMatchObject({ id: 'e-rec', dia: '2026-12-25' });
  });

  it('"Outro horário" e "Horário normal" não são dia fechado, nem fora do horário deles', () => {
    const outro = esp({ funcionamento: 'horario', abre: '10:00', fecha: '15:00' });
    const normal = esp({ funcionamento: 'normal' });
    for (const e of [outro, normal])
      for (const h of ['12:00', '17:00', '20:00']) expect(diaFechadoDoMomento(NOITE, [e], em('2026-12-24', h))).toBeNull();
    expect(diaFechadoDoMomento(NOITE, [], em('2026-12-24', '20:00'))).toBeNull();
    expect(diaFechadoDoMomento(NOITE, null, em('2026-12-24', '20:00'))).toBeNull();
  });

  it('a véspera com horário especial até mais tarde segura a madrugada do dia fechado', () => {
    const esticada = esp({ id: 'e-23', data: '2026-12-23', nome: 'Noite esticada', funcionamento: 'horario', abre: '18:00', fecha: '02:00' });
    expect(diaFechadoDoMomento(NOITE, [esticada, NATAL], em('2026-12-24', '01:30'))).toBeNull();
    expect(diaFechadoDoMomento(NOITE, [esticada, NATAL], em('2026-12-24', '02:01'))).toEqual(NO_NATAL);
  });

  it('fechada só para a retirada, ou só para a entrega: o tipo do pedido decide (`especiaisDoTipo`)', () => {
    const soRetirada = [esp({ id: 'e-ret', conjunto: 'retirada' })];
    const soEntrega = [esp({ id: 'e-ent', conjunto: 'entrega' })];
    const as20 = em('2026-12-24', '20:00');
    const id = (lista: DiaEspecialDoHorario[], tipo: string) => diaFechadoDoMomento(NOITE, especiaisDoTipo(lista, tipo), as20)?.id ?? null;
    expect([id(soRetirada, 'entrega'), id(soRetirada, 'retirada')]).toEqual([null, 'e-ret']);
    expect([id(soEntrega, 'entrega'), id(soEntrega, 'retirada')]).toEqual(['e-ent', null]);
    expect([id([NATAL], 'entrega'), id([NATAL], 'retirada')]).toEqual(['e-24', 'e-24']);
  });

  it('o dia que fecha SÓ a retirada nunca pausa os aplicativos, nem com a chave ligada (o padrão): a mesma régua da rotina que pausa', () => {
    const as20 = em('2026-12-24', '20:00');
    const chave = (p: Partial<DiaEspecialDoHorario>) => diaFechadoDoMomento(NOITE, [esp(p)], as20)?.pausarCanais;
    expect([chave({ conjunto: 'retirada' }), chave({ conjunto: 'entrega' }), chave({ conjunto: 'todos' })]).toEqual([false, true, true]);
    expect(chave({ conjunto: 'retirada', pausarCanais: undefined })).toBe(false);
    expect(chave({ conjunto: 'entrega', pausarCanais: false })).toBe(false);
  });

  it('o dia que pede os aplicativos pausados (`fechaOsAplicativos`): só o "Fechada", com a chave ligada e fora da retirada', () => {
    expect([esp({}), esp({ pausarCanais: undefined }), esp({ conjunto: 'entrega' })].map(fechaOsAplicativos)).toEqual([true, true, true]);
    const nao = [esp({ pausarCanais: false }), esp({ conjunto: 'retirada' }), esp({ funcionamento: 'normal' }), esp({ funcionamento: 'horario', abre: '10:00', fecha: '15:00' })];
    expect(nao.map(fechaOsAplicativos)).toEqual([false, false, false, false]);
  });

  it('a chave "Pausar o iFood e a 99" vai junto (sem ela, vale ligada, como na rotina que pausa); sem id, o id não aparece', () => {
    const as20 = em('2026-12-24', '20:00');
    expect(diaFechadoDoMomento(NOITE, [esp({ pausarCanais: false })], as20)).toEqual({ dia: '2026-12-24', nome: 'Véspera de Natal', pausarCanais: false });
    const semChave = diaFechadoDoMomento(NOITE, [esp({ pausarCanais: undefined })], as20);
    expect(semChave).toEqual({ dia: '2026-12-24', nome: 'Véspera de Natal', pausarCanais: true });
    expect(semChave).not.toHaveProperty('id');
  });

  it('o momento que não é data: null', () => {
    expect(diaFechadoDoMomento(NOITE, [NATAL], new Date('não sei'))).toBeNull();
  });

  // A nuvem e o CI rodam em UTC; o servidor da loja, em São Paulo. `process.env.TZ` trocado dentro do jest não muda o `Date`: a
  // conta roda num processo de verdade, um por fuso, e a `hora` prova que ele estava mesmo naquele fuso.
  it.each([
    ['UTC', 12],
    ['America/Sao_Paulo', 9],
  ])('o fuso do processo não muda o dia: %s', (fuso, hora) => {
    const conta = `
      const { diaFechadoDoMomento, recusaDoDiaFechado } = require('./src/common/dia-fechado');
      const { instanteDoCanal } = require('./src/common/hora-do-canal');
      const semana = ${JSON.stringify(NOITE)};
      const especiais = ${JSON.stringify([NATAL, ANO_NOVO])};
      const dia = (texto) => diaFechadoDoMomento(semana, especiais, instanteDoCanal(texto))?.dia ?? null;
      const pedido = { canal: 'ifood', pago: true, agendadoPara: null, semana, especiais };
      return {
        hora: new Date('2026-12-24T12:00:00Z').getHours(),
        dias: ['2026-12-24T00:10', '2026-12-24T00:31', '2026-12-24T19:51', '2026-12-24T23:30', '2027-01-01T00:10', '2027-01-01T12:00'].map(dia),
        recusa: recusaDoDiaFechado({ ...pedido, nasceuEm: instanteDoCanal('2026-12-25T01:30:00Z') }),
      };`;
    const saida = execFileSync(process.execPath, ['-r', 'ts-node/register/transpile-only', '-p', `JSON.stringify((() => {${conta}})())`], {
      cwd: join(__dirname, '../..'),
      env: { ...process.env, TZ: fuso },
      encoding: 'utf8',
    });
    expect(JSON.parse(saida)).toEqual({
      hora,
      dias: [null, '2026-12-24', '2026-12-24', '2026-12-24', '2026-12-31', null],
      recusa: { id: 'e-24', dia: '2026-12-24', nome: 'Véspera de Natal' }, // 22:30 de 24/12 na loja, 25/12 em UTC
    });
  });
});

describe('ERR-1939: a loja que recusa sozinha (RECUSAR_PEDIDO_EM_DIA_FECHADO)', () => {
  const A = '11111111-1111-4111-8111-1111111111aa';
  const B = '22222222-2222-4222-8222-2222222222bb';
  const recusa = (valor: string | undefined, unidade: string | null | undefined = A) =>
    lojaRecusaNoDiaFechado(unidade, valor === undefined ? {} : { RECUSAR_PEDIDO_EM_DIA_FECHADO: valor });

  it('de fábrica ninguém recusa: ausente, vazia ou só espaço', () => {
    expect([undefined, '', '   ', ','].map((v) => recusa(v))).toEqual([false, false, false, false]);
  });

  it('só as lojas da lista, separadas por vírgula ou espaço, em maiúscula ou minúscula', () => {
    for (const v of [A, `${A},${B}`, `${B}, ${A}`, `${B} ${A}`, ` ${B},\n${A} `, A.toUpperCase()]) expect({ v, recusa: recusa(v) }).toEqual({ v, recusa: true });
    expect(recusa(A, A.toUpperCase())).toBe(true);
    expect(recusa(B)).toBe(false);
  });

  it('o que não é um id é ignorado: não liga todas as lojas por engano, nem atrapalha a que está certa', () => {
    expect(['1', 'todas', 'true', '*', A.slice(0, -1), `${A}${B}`].map((v) => recusa(v))).toEqual([false, false, false, false, false, false]);
    expect(recusa(`todas, ${A}, 1`)).toBe(true);
  });

  it('pedido sem loja: não recusa', () => {
    expect([null, undefined, '', 'todas'].map((u) => lojaRecusaNoDiaFechado(u, { RECUSAR_PEDIDO_EM_DIA_FECHADO: `${A} todas` }))).toEqual([false, false, false, false]);
  });

  it('sem o ambiente no parâmetro, lê o do processo', () => {
    const antes = process.env.RECUSAR_PEDIDO_EM_DIA_FECHADO;
    try {
      process.env.RECUSAR_PEDIDO_EM_DIA_FECHADO = A;
      expect([lojaRecusaNoDiaFechado(A), lojaRecusaNoDiaFechado(B)]).toEqual([true, false]);
      delete process.env.RECUSAR_PEDIDO_EM_DIA_FECHADO;
      expect(lojaRecusaNoDiaFechado(A)).toBe(false);
    } finally {
      if (antes === undefined) delete process.env.RECUSAR_PEDIDO_EM_DIA_FECHADO;
      else process.env.RECUSAR_PEDIDO_EM_DIA_FECHADO = antes;
    }
  });
});

describe('ERR-1939: a recusa do pedido no dia fechado', () => {
  /** Um pedido do iFood pago, para agora, nascido às 19:51 do dia fechado. */
  const pedido = (p: Partial<PedidoParaODiaFechado> = {}): PedidoParaODiaFechado => ({
    canal: 'ifood',
    pago: true,
    nasceuEm: em('2026-12-24', '19:51'),
    agendadoPara: null,
    semana: NOITE,
    especiais: [NATAL],
    ...p,
  });
  const NO_DIA = { id: 'e-24', dia: '2026-12-24', nome: 'Véspera de Natal' };

  it('os canais e o motivo que vai ao aplicativo', () => {
    expect(CANAIS_QUE_RECUSAM).toEqual(['ifood', '99food', 'anotaai']);
    expect(MOTIVO_DO_DIA_FECHADO).toBe('Loja fechada');
    expect(CODIGO_NA_99_DO_DIA_FECHADO).toBe(1020); // "loja fechada no dia", na lista oficial da 99
  });

  it('os três pedidos de 24/12 (19:51, 20:00 e 20:51) são recusados, com o dia e o nome; no dia seguinte, não', () => {
    for (const h of ['19:51', '20:00', '20:51']) expect(recusaDoDiaFechado(pedido({ nasceuEm: em('2026-12-24', h) }))).toEqual(NO_DIA);
    expect(recusaDoDiaFechado(pedido({ nasceuEm: em('2026-12-25', '19:51') }))).toBeNull();
  });

  it('iFood e 99, pago ou não; os outros canais seguem como sempre (`food99` é o nome da pausa, não do pedido)', () => {
    for (const canal of ['ifood', '99food'])
      for (const pago of [true, false, null]) expect(recusaDoDiaFechado(pedido({ canal, pago }))).toEqual(NO_DIA);
    for (const canal of ['cardapio', 'cardapio_web', 'gogem', 'totem', 'food99', 'keeta', '']) expect(recusaDoDiaFechado(pedido({ canal, pago: false }))).toBeNull();
  });

  it('Anota AI: só o que NÃO foi pago — pago, ou sem saber, vai para a equipe (a devolução por lá não está confirmada)', () => {
    expect(recusaDoDiaFechado(pedido({ canal: 'anotaai', pago: false }))).toEqual(NO_DIA);
    for (const pago of [true, null, undefined]) expect(recusaDoDiaFechado(pedido({ canal: 'anotaai', pago }))).toBeNull();
  });

  it('sem a hora em que o pedido nasceu no canal, não recusa — nem com o horário marcado no dia fechado', () => {
    expect(recusaDoDiaFechado(pedido({ nasceuEm: null }))).toBeNull();
    expect(recusaDoDiaFechado(pedido({ nasceuEm: new Date('não sei') }))).toBeNull();
    expect(recusaDoDiaFechado(pedido({ nasceuEm: null, agendadoPara: em('2026-12-24', '20:00') }))).toBeNull();
  });

  it('o pedido feito antes de o dia ser marcado como fechado entrou com a loja aberta: não recusa, nem o agendado', () => {
    const marcadoEm = em('2026-12-24', '19:52');
    expect(recusaDoDiaFechado(pedido({ marcadoEm }))).toBeNull(); // nasceu às 19:51
    expect(recusaDoDiaFechado(pedido({ marcadoEm, nasceuEm: marcadoEm }))).toEqual(NO_DIA);
    expect(recusaDoDiaFechado(pedido({ marcadoEm, nasceuEm: em('2026-12-24', '20:00') }))).toEqual(NO_DIA);
    expect(recusaDoDiaFechado(pedido({ marcadoEm, nasceuEm: em('2026-12-22', '20:00'), agendadoPara: em('2026-12-24', '21:00') }))).toBeNull();
    // Sem saber quando o dia foi marcado, vale o dia.
    for (const semSaber of [null, undefined, new Date('não sei')]) expect(recusaDoDiaFechado(pedido({ marcadoEm: semSaber }))).toEqual(NO_DIA);
  });

  it('leva o id do dia especial que fechou a loja, para quem precisa saber quando ele foi marcado; sem o id, só o dia e o nome', () => {
    expect(recusaDoDiaFechado(pedido({ especiais: [esp({ id: 'outro' })] }))).toEqual({ ...NO_DIA, id: 'outro' });
    expect(recusaDoDiaFechado(pedido({ especiais: [esp({})] }))).toStrictEqual({ dia: '2026-12-24', nome: 'Véspera de Natal' });
  });

  it('com "Pausar o iFood e a 99" desligado no dia especial, a loja segue recebendo pelos aplicativos', () => {
    expect(recusaDoDiaFechado(pedido({ especiais: [esp({ pausarCanais: false })] }))).toBeNull();
  });

  it('o dia fechado só para a entrega recusa a entrega; o fechado só para a retirada não recusa ninguém — a loja está aberta', () => {
    const recusa = (conjunto: 'entrega' | 'retirada', tipo: string) => recusaDoDiaFechado(pedido({ especiais: especiaisDoTipo([esp({ id: 'e-24', conjunto })], tipo) }));
    expect([recusa('entrega', 'entrega'), recusa('entrega', 'retirada')]).toEqual([NO_DIA, null]);
    expect([recusa('retirada', 'entrega'), recusa('retirada', 'retirada')]).toEqual([null, null]);
  });

  it('o pedido das 00:10 decide pelo dia em que a abertura começou', () => {
    expect(recusaDoDiaFechado(pedido({ nasceuEm: em('2026-12-24', '00:10') }))).toBeNull(); // ainda é a noite do 23
    expect(recusaDoDiaFechado(pedido({ nasceuEm: em('2026-12-25', '00:10') }))).toEqual(NO_DIA); // a madrugada que seria do 24
  });

  it('o agendado decide pelo horário MARCADO, não pela hora do pedido', () => {
    // feito no dia fechado para o dia seguinte: vale
    expect(recusaDoDiaFechado(pedido({ agendado: true, agendadoPara: em('2026-12-25', '20:00') }))).toBeNull();
    // feito na véspera, com a loja aberta, para o dia fechado: não dá para entregar
    expect(recusaDoDiaFechado(pedido({ agendado: true, nasceuEm: em('2026-12-22', '20:00'), agendadoPara: em('2026-12-24', '20:00') }))).toEqual(NO_DIA);
    // o `agendado` é só para dizer que o horário não foi lido: com o horário lido, não faz diferença
    expect(recusaDoDiaFechado(pedido({ nasceuEm: em('2026-12-22', '20:00'), agendadoPara: em('2026-12-24', '20:00') }))).toEqual(NO_DIA);
  });

  it('agendado sem conseguir ler o horário marcado: não recusa', () => {
    expect(recusaDoDiaFechado(pedido({ agendado: true, agendadoPara: null }))).toBeNull();
    expect(recusaDoDiaFechado(pedido({ agendadoPara: new Date('não sei') }))).toBeNull();
    expect(recusaDoDiaFechado(pedido({ agendado: false, agendadoPara: null }))).toEqual(NO_DIA); // para agora: a hora do pedido
  });
});

describe('ERR-1939: o pedido que o Regem recusou no dia fechado', () => {
  const hora = em('2026-12-24', '19:51');
  const recusado = { status: 'cancelado', comandaId: null, motivoCancelamento: 'Loja fechada', criadoEm: hora, canceladoEm: hora };

  it('é só o que NASCEU cancelado, sem venda, pelo dia fechado', () => {
    expect(recusadoNoDiaFechado(recusado)).toBe(true);
    // O que a loja cancelou depois escrevendo o mesmo motivo; o que chegou a ter venda; outro motivo; o que segue de pé.
    expect(recusadoNoDiaFechado({ ...recusado, canceladoEm: new Date(hora.getTime() + 1000) })).toBe(false);
    expect(recusadoNoDiaFechado({ ...recusado, comandaId: 'uma-venda' })).toBe(false);
    expect(recusadoNoDiaFechado({ ...recusado, motivoCancelamento: 'Sem entregador' })).toBe(false);
    expect(recusadoNoDiaFechado({ ...recusado, status: 'novo' })).toBe(false);
    expect(recusadoNoDiaFechado({ ...recusado, canceladoEm: null })).toBe(false);
    expect([recusadoNoDiaFechado(null), recusadoNoDiaFechado(undefined), recusadoNoDiaFechado({})]).toEqual([false, false, false]);
  });

  it('com as datas em texto ISO (a linha lida por SQL): a mesma resposta', () => {
    const emTexto = { ...recusado, criadoEm: hora.toISOString(), canceladoEm: hora.toISOString() };
    expect(recusadoNoDiaFechado(emTexto)).toBe(true);
    expect(recusadoNoDiaFechado({ ...emTexto, canceladoEm: '2026-12-24T22:56:00.000Z' })).toBe(false);
  });
});
