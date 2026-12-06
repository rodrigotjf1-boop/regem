import { camposDaPromessaSql, promessaDoCanal, PROMESSA_MAX_MIN } from './promessa-do-canal';

// A promessa de cada canal (L3 do plano do tempo estimado). Horas inventadas.
const ENTROU = new Date('2026-12-05T23:00:00.000Z'); // 20h00 em Brasília

describe('promessaDoCanal — até quando o canal prometeu', () => {
  it('iFood (entrega): delivery.deliveryDateTime com fuso', () => {
    const r = promessaDoCanal({ canal: 'ifood', tipo: 'entrega', criadoEm: ENTROU }, { prom_ifood_entrega: '2026-12-05T23:50:00.000Z' });
    expect(r).toEqual({ ate: new Date('2026-12-05T23:50:00.000Z'), fonte: 'ifood', minutos: 50 });
  });

  it('iFood (retirada): o takeoutDateTime — nunca a hora da entrega', () => {
    const c = { prom_ifood_entrega: '2026-12-05T23:50:00.000Z', prom_ifood_retirada: '2026-12-05T23:20:00.000Z' };
    expect(promessaDoCanal({ canal: 'ifood', tipo: 'retirada', criadoEm: ENTROU }, c)?.minutos).toBe(20);
    expect(promessaDoCanal({ canal: 'ifood', tipo: 'retirada', criadoEm: ENTROU }, { prom_ifood_entrega: c.prom_ifood_entrega })).toBeNull();
  });

  it('iFood agendado (orderTiming SCHEDULED) e pedido marcado como agendado ficam de fora', () => {
    const c = { prom_ifood_entrega: '2026-12-05T23:50:00.000Z', prom_ifood_timing: 'SCHEDULED' };
    expect(promessaDoCanal({ canal: 'ifood', tipo: 'entrega', criadoEm: ENTROU }, c)).toBeNull();
    expect(promessaDoCanal({ canal: 'ifood', tipo: 'entrega', criadoEm: ENTROU, agendado: true }, { prom_ifood_entrega: c.prom_ifood_entrega })).toBeNull();
  });

  it('99: expected_arrived_eta em segundos', () => {
    const eta = String(Math.floor(ENTROU.getTime() / 1000) + 45 * 60);
    expect(promessaDoCanal({ canal: '99food', tipo: 'entrega', criadoEm: ENTROU }, { prom_99_eta: eta })?.minutos).toBe(45);
    expect(promessaDoCanal({ canal: '99food', tipo: 'entrega', criadoEm: ENTROU }, { prom_99_eta: '0' })).toBeNull();
  });

  it('Anota Aí: time_max com fuso', () => {
    const r = promessaDoCanal({ canal: 'anotaai', tipo: 'entrega', criadoEm: ENTROU }, { prom_anota_max: '2026-12-06T00:05:00.000Z' });
    expect(r?.fonte).toBe('anotaai');
    expect(r?.minutos).toBe(65);
  });

  it('hora SEM fuso é recusada (lida como UTC na nuvem, daria 3 horas de diferença)', () => {
    expect(promessaDoCanal({ canal: 'anotaai', tipo: 'entrega', criadoEm: ENTROU }, { prom_anota_max: '2026-12-05T21:05:00' })).toBeNull();
    expect(promessaDoCanal({ canal: 'ifood', tipo: 'entrega', criadoEm: ENTROU }, { prom_ifood_entrega: '2026-12-05 20:50' })).toBeNull();
    // com o fuso escrito de outro jeito, vale
    expect(promessaDoCanal({ canal: 'anotaai', tipo: 'entrega', criadoEm: ENTROU }, { prom_anota_max: '2026-12-05T21:05:00-03:00' })?.minutos).toBe(65);
  });

  it('fora de 5 a 240 min depois da entrada não é promessa', () => {
    const antes = { prom_ifood_entrega: '2026-12-05T22:50:00.000Z' }; // antes do pedido
    const perto = { prom_ifood_entrega: '2026-12-05T23:03:00.000Z' }; // 3 min
    const longe = { prom_ifood_entrega: new Date(ENTROU.getTime() + (PROMESSA_MAX_MIN + 1) * 60_000).toISOString() };
    for (const c of [antes, perto, longe]) expect(promessaDoCanal({ canal: 'ifood', tipo: 'entrega', criadoEm: ENTROU }, c)).toBeNull();
  });

  it('cardápio próprio, totem e canal desconhecido não passam por aqui (o prazo deles é o tempo da loja)', () => {
    const c = { prom_ifood_entrega: '2026-12-05T23:50:00.000Z', prom_anota_max: '2026-12-05T23:50:00.000Z' };
    for (const canal of ['cardapio', 'totem', 'rappi', '']) expect(promessaDoCanal({ canal, tipo: 'entrega', criadoEm: ENTROU }, c)).toBeNull();
  });

  it('sem a hora de entrada, sem promessa', () => {
    expect(promessaDoCanal({ canal: 'ifood', tipo: 'entrega', criadoEm: null }, { prom_ifood_entrega: '2026-12-05T23:50:00.000Z' })).toBeNull();
  });

  it('o SQL só aceita apelido simples (constante do código)', () => {
    expect(() => camposDaPromessaSql('p; drop table x')).toThrow();
    expect(() => camposDaPromessaSql('pe')).not.toThrow();
  });
});
