import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { agendamentoIfood } from '../modules/delivery/adapters';
import { horaDoPedidoNoCanal, horarioMarcado, instanteDoCanal } from './hora-do-canal';

// A HORA QUE O CANAL MANDA (ERR-1939): o texto sem fuso é a hora da loja (São Paulo, −03:00); com `Z` ou deslocamento é um
// instante; o que não dá para ler é null. Valores exatos, em UTC. Os pedidos e os horários são inventados.

const lido = (texto: unknown) => instanteDoCanal(texto)?.toISOString() ?? null;

describe('ERR-1939: o texto de data e hora do canal', () => {
  it.each([
    // sem fuso: o relógio da loja
    ['2026-12-24T18:00:01', '2026-12-24T21:00:01.000Z'],
    ['2026-12-24T18:00', '2026-12-24T21:00:00.000Z'],
    ['2026-12-24T18:00:01.250', '2026-12-24T21:00:01.250Z'],
    ['2026-12-24T23:30:00', '2026-12-25T02:30:00.000Z'],
    ['2026-12-31T22:00:00', '2027-01-01T01:00:00.000Z'],
    // com deslocamento ou Z: um instante, seja qual for o relógio escrito
    ['2026-12-24T18:00:01-03:00', '2026-12-24T21:00:01.000Z'],
    ['2026-12-24T18:00:01-0300', '2026-12-24T21:00:01.000Z'],
    ['2026-12-24T18:00-03:00', '2026-12-24T21:00:00.000Z'],
    ['2026-12-24T17:00:01-04:00', '2026-12-24T21:00:01.000Z'],
    ['2026-12-25T02:45:00+05:45', '2026-12-24T21:00:00.000Z'],
    ['2026-12-24T21:00:01+00:00', '2026-12-24T21:00:01.000Z'],
    ['2026-12-24T21:00:01Z', '2026-12-24T21:00:01.000Z'],
    ['2026-12-24T21:00Z', '2026-12-24T21:00:00.000Z'],
    // a fração vai até o milissegundo (o canal pode mandar mais casas)
    ['2026-12-24T21:00:01.5Z', '2026-12-24T21:00:01.500Z'],
    ['2026-12-24T21:00:01.007Z', '2026-12-24T21:00:01.007Z'],
    ['2026-12-24T21:00:01.1239999Z', '2026-12-24T21:00:01.123Z'],
    // o 29/02 que existe, e o espaço nas pontas
    ['2028-02-29T12:00:00Z', '2028-02-29T12:00:00.000Z'],
    [' 2026-12-24T18:00:01 ', '2026-12-24T21:00:01.000Z'],
  ])('%s → %s', (texto, esperado) => {
    expect(lido(texto)).toBe(esperado);
  });

  it.each([
    ['vazio', ['', '   ', null, undefined]],
    ['o que não é texto', [0, 1_798_146_001, new Date('2026-12-24T21:00:00Z'), {}, []]],
    ['data que não existe', ['2026-02-30T10:00:00', '2026-02-29T10:00:00Z', '2026-04-31T10:00', '2026-13-01T10:00:00Z', '2026-00-10T10:00:00Z', '2026-12-00T10:00:00Z']],
    ['hora que não existe', ['2026-12-24T24:00:00', '2026-12-24T18:60:00', '2026-12-24T18:00:60Z']],
    ['fuso que não existe ou incompleto', ['2026-12-24T18:00:01+99:00', '2026-12-24T18:00:01-03:75', '2026-12-24T18:00:01-03', '2026-12-24T18:00:01 -03:00']],
    ['outro formato', ['2026-12-24', '18:00:01', '24/12/2026 18:00', '2026-12-24 18:00:01', '2026-12-24T18', '2026-12-24T18:00:01.', '2026-12-24T18:00:01 GMT', 'hoje']],
  ])('não dá para ler (%s): null, nunca a hora de agora', (_nome, textos) => {
    expect((textos as unknown[]).map(lido)).toEqual((textos as unknown[]).map(() => null));
  });

  it('o caso de 24/12: a pausa das 18:00 guardada no relógio trocado aparece 3 horas adiante; a certa, no segundo pedido', () => {
    const pedida = new Date('2026-12-24T21:00:01.000Z'); // 18:00:01 na loja
    // O texto em UTC virou hora da loja: o iFood guardou 21:00:01.
    expect(instanteDoCanal('2026-12-24T21:00:01-03:00')!.getTime() - pedida.getTime()).toBe(3 * 3_600_000);
    // Com a hora da loja no texto, o que volta é o que se pediu — com o deslocamento escrito ou sem nada.
    expect(instanteDoCanal('2026-12-24T18:00:01-03:00')).toEqual(pedida);
    expect(instanteDoCanal('2026-12-24T18:00:01')).toEqual(pedida);
  });

  // A nuvem e o CI rodam em UTC; o servidor da loja e o PC de quem programa, em São Paulo. Trocar `process.env.TZ` DENTRO do jest
  // não muda o fuso do `Date` (o `process.env` do teste é uma cópia): a conta roda num processo de verdade, um por fuso, e a
  // `hora` prova que ele estava mesmo naquele fuso.
  it.each([
    ['UTC', 12],
    ['America/Sao_Paulo', 9],
    ['Asia/Tokyo', 21],
  ])('o fuso do processo não entra na conta: %s', (fuso, hora) => {
    const conta = `
      const { instanteDoCanal, horaDoPedidoNoCanal } = require('./src/common/hora-do-canal');
      return {
        hora: new Date('2026-12-24T12:00:00Z').getHours(),
        semFuso: instanteDoCanal('2026-12-24T18:00:01'),
        comFuso: instanteDoCanal('2026-12-24T18:00:01-03:00'),
        emUtc: instanteDoCanal('2026-12-24T21:00:01Z'),
        ifood: horaDoPedidoNoCanal('ifood', { createdAt: '2026-12-24T19:51:00' }),
        da99: horaDoPedidoNoCanal('99food', { create_time: 1798152660 }),
      };`;
    const saida = execFileSync(process.execPath, ['-r', 'ts-node/register/transpile-only', '-p', `JSON.stringify((() => {${conta}})())`], {
      cwd: join(__dirname, '../..'),
      env: { ...process.env, TZ: fuso },
      encoding: 'utf8',
    });
    expect(JSON.parse(saida)).toEqual({
      hora,
      semFuso: '2026-12-24T21:00:01.000Z',
      comFuso: '2026-12-24T21:00:01.000Z',
      emUtc: '2026-12-24T21:00:01.000Z',
      ifood: '2026-12-24T22:51:00.000Z',
      da99: '2026-12-24T22:51:00.000Z',
    });
  });
});

describe('ERR-1939: a hora em que o pedido nasceu no canal', () => {
  const nasceu = (canal: string, raw: unknown) => horaDoPedidoNoCanal(canal, raw)?.toISOString() ?? null;

  it('iFood e Anota AI: o `createdAt` do pedido (a Anota AI também dentro do envelope `info`)', () => {
    expect(nasceu('ifood', { id: 'p1', createdAt: '2026-12-24T22:51:00.123Z' })).toBe('2026-12-24T22:51:00.123Z');
    expect(nasceu('ifood', { createdAt: '2026-12-24T19:51:00' })).toBe('2026-12-24T22:51:00.000Z');
    expect(nasceu('anotaai', { createdAt: '2026-12-24T22:51:00.000Z' })).toBe('2026-12-24T22:51:00.000Z');
    expect(nasceu('anotaai', { success: true, info: { createdAt: '2026-12-24T22:51:00.000Z' } })).toBe('2026-12-24T22:51:00.000Z');
  });

  it('99: o `create_time` em segundos desde 1970, em número ou texto; com 13 dígitos são milissegundos', () => {
    expect(nasceu('99food', { create_time: 1_798_152_660 })).toBe('2026-12-24T22:51:00.000Z');
    expect(nasceu('99food', { create_time: '1798152660' })).toBe('2026-12-24T22:51:00.000Z');
    expect(nasceu('99food', { create_time: 1_798_152_660_123 })).toBe('2026-12-24T22:51:00.123Z');
    expect(nasceu('99food', { create_time: '1798152660123' })).toBe('2026-12-24T22:51:00.123Z');
  });

  it('99: o detalhe do pedido com o `order_info` em volta; sem a hora nele, a de fora', () => {
    expect(nasceu('99food', { order_id: 1, order_info: { create_time: 1_798_152_660 } })).toBe('2026-12-24T22:51:00.000Z');
    expect(nasceu('99food', { create_time: 1_798_152_000, order_info: { create_time: 1_798_152_660 } })).toBe('2026-12-24T22:51:00.000Z');
    for (const order_info of [{}, { create_time: 0 }, null, 'texto', []]) expect(nasceu('99food', { create_time: 1_798_152_660, order_info })).toBe('2026-12-24T22:51:00.000Z');
    expect(nasceu('99food', { order_info: {} })).toBeNull();
  });

  it('0, vazio ou número estranho na 99: null (o canal não disse)', () => {
    for (const create_time of [0, '0', '', null, undefined, -1, 1_798_152_660.5, 179_815_266, 17_981_526_600, 'ontem', '2026-12-24T19:51:00', true, {}])
      expect({ create_time, nasceu: nasceu('99food', { create_time }) }).toEqual({ create_time, nasceu: null });
  });

  it('sem o campo, ou o campo de outro canal: null — nunca a hora de chegada', () => {
    expect(nasceu('ifood', {})).toBeNull();
    expect(nasceu('ifood', { create_time: 1_798_152_660, criadoEm: '2026-12-24T22:51:00Z' })).toBeNull();
    expect(nasceu('99food', { createdAt: '2026-12-24T22:51:00Z' })).toBeNull();
    expect(nasceu('ifood', { createdAt: 'agora' })).toBeNull();
    for (const raw of [null, undefined, '', 'texto', 42, [], [{ createdAt: '2026-12-24T22:51:00Z' }]]) expect(nasceu('ifood', raw)).toBeNull();
  });

  it('outro canal: null, mesmo com a hora no pedido (`food99` é o nome da 99 na PAUSA, não no pedido)', () => {
    const raw = { createdAt: '2026-12-24T22:51:00Z', create_time: 1_798_152_660 };
    for (const canal of ['cardapio', 'cardapio_web', 'gogem', 'food99', 'iFood', '']) expect({ canal, nasceu: nasceu(canal, raw) }).toEqual({ canal, nasceu: null });
  });
});

describe('ERR-1939: o horário marcado do agendado', () => {
  /** 20:00 de 25/12 na loja. */
  const AS_20 = new Date('2026-12-25T20:00:00-03:00');
  /** O que já está no pedido (`agendamento`), e o painel mostra. */
  const GRAVADO = new Date('2026-12-25T17:00:00-03:00');

  it('o do iFood vem do texto dele: com "Z" é um instante, sem fuso é a hora da loja', () => {
    const com = (deliveryDateTimeStart: string) => horarioMarcado('ifood', { orderTiming: 'SCHEDULED', schedule: { deliveryDateTimeStart } }, GRAVADO);
    expect(com('2026-12-25T23:00:00Z')).toEqual({ agendado: true, para: AS_20 });
    expect(com('2026-12-25T20:00:00')).toEqual({ agendado: true, para: AS_20 });
    // O texto que não dá para ler: a hora que o painel mostra (a gravada).
    expect(com('amanhã')).toEqual({ agendado: true, para: GRAVADO });
    expect(horarioMarcado('ifood', { orderTiming: 'IMMEDIATE' })).toEqual({ agendado: false, para: null });
  });

  it('os campos em que o iFood manda a janela, um a um', () => {
    const texto = '2026-12-25T23:00:00Z';
    for (const raw of [
      { schedule: { deliveryDateTimeStart: texto } },
      { schedule: { deliveryDateTimeStartLocal: '2026-12-25T20:00:00' } },
      { scheduling: { from: texto, to: '2026-12-25T23:30:00Z' } },
      { scheduled: { deliveryDateTime: texto } },
      { delivery: { deliveryDateTime: texto } },
    ]) {
      expect(horarioMarcado('ifood', { orderTiming: 'SCHEDULED', ...raw })).toEqual({ agendado: true, para: AS_20 });
      expect(horarioMarcado('ifood', { timing: 'scheduled', ...raw })).toEqual({ agendado: true, para: AS_20 });
      expect(horarioMarcado('ifood', { orderTiming: 'IMMEDIATE', ...raw })).toEqual({ agendado: false, para: null });
    }
  });

  it('agendado sem conseguir ler a hora, e sem nada gravado: diz que é agendado, com a hora nula — nunca "é para agora"', () => {
    expect(horarioMarcado('ifood', { orderTiming: 'SCHEDULED' })).toEqual({ agendado: true, para: null });
    expect(horarioMarcado('ifood', { orderTiming: 'SCHEDULED', schedule: { deliveryDateTimeStart: 'amanhã' } })).toEqual({ agendado: true, para: null });
    expect(horarioMarcado('anotaai', { info: { check: -2 } })).toEqual({ agendado: true, para: null });
  });

  it('o da Anota AI, só com o fuso no texto; sem ele, a hora gravada', () => {
    const com = (info: unknown, gravado: Date | null = GRAVADO) => horarioMarcado('anotaai', { info }, gravado);
    expect(com({ check: -2, schedule_order: { date: '2026-12-25T23:00:00.000Z' } })).toEqual({ agendado: true, para: AS_20 });
    expect(com({ check: -2, schedule_order: { date: '2026-12-25T23:00:00' } })).toEqual({ agendado: true, para: GRAVADO });
    expect(com({ check: -2, schedule_order: { date: '2026-12-25T23:00:00' } }, null)).toEqual({ agendado: true, para: null });
    expect(com({ check: 0, schedule_order: { date: null } }, null)).toEqual({ agendado: false, para: null });
    // Sem o envelope `info`, os mesmos campos na raiz.
    expect(horarioMarcado('anotaai', { check: -2, schedule_order: { date: '2026-12-25T23:00:00Z' } })).toEqual({ agendado: true, para: AS_20 });
  });

  it('da 99, e do pedido guardado sem o texto, vale o que está gravado', () => {
    expect(horarioMarcado('99food', { create_time: 1 })).toEqual({ agendado: false, para: null });
    expect(horarioMarcado('ifood', {}, GRAVADO)).toEqual({ agendado: true, para: GRAVADO });
    expect(horarioMarcado('ifood', null)).toEqual({ agendado: false, para: null });
  });

  it('é a mesma leitura de quem guarda o agendamento do iFood no pedido (`agendamentoIfood`, V74): o texto sem fuso é a hora da loja', () => {
    const agendado = (deliveryDateTimeStart: unknown) => ({ orderTiming: 'SCHEDULED', schedule: { deliveryDateTimeStart } });
    // Com `new Date`, a nuvem (em UTC) leria 20:00 da loja como 17:00: o pedido sairia 3 horas antes.
    expect(agendamentoIfood(agendado('2026-12-25T20:00:00'))).toEqual(AS_20);
    expect(agendamentoIfood(agendado('2026-12-25T23:00:00.000Z'))).toEqual(AS_20);
    expect(agendamentoIfood(agendado('2026-12-25T20:00:00-03:00'))).toEqual(AS_20);
    for (const raw of [agendado('amanhã'), agendado(null), { orderTiming: 'IMMEDIATE', schedule: { deliveryDateTimeStart: '2026-12-25T23:00:00Z' } }, {}, null, undefined])
      expect(agendamentoIfood(raw)).toBeNull();
  });
});
