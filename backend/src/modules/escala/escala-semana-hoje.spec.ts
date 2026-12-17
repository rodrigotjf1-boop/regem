import { EscalaController } from './escala.controller';

// A grade semanal pedida SEM `inicio` (o Mister chama a rota assim, pelo mapa do Regem) começa no dia da LOJA,
// no fuso da operação — nunca no dia em UTC (V46). Às 23h30 de quinta, 17/12/2026, em São Paulo, já é sexta,
// 18/12, em UTC: com `new Date().toISOString().slice(0, 10)`, a grade começava no dia seguinte.
describe('GET escala/semana', () => {
  afterEach(() => jest.useRealTimers());

  function montar() {
    const service = { semana: jest.fn().mockResolvedValue([]) };
    const ctrl = new EscalaController(service as any, {} as any);
    return { ctrl, service };
  }

  it('sem inicio, começa no dia da loja, não no dia em UTC', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-18T02:30:00Z')); // 23h30 de 17/12 em São Paulo
    const { ctrl, service } = montar();
    await ctrl.semana({ tenantId: 'empresa-1' } as any, null);
    expect(service.semana).toHaveBeenCalledWith('empresa-1', '2026-12-17', null);
  });

  it('sem inicio, de dia, o dia é o mesmo nos dois fusos', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-17T15:00:00Z')); // 12h de 17/12 em São Paulo
    const { ctrl, service } = montar();
    await ctrl.semana({ tenantId: 'empresa-1' } as any, 'loja-1');
    expect(service.semana).toHaveBeenCalledWith('empresa-1', '2026-12-17', 'loja-1');
  });

  it('com inicio, usa a data que veio', async () => {
    const { ctrl, service } = montar();
    await ctrl.semana({ tenantId: 'empresa-1' } as any, 'loja-1', '2026-12-14');
    expect(service.semana).toHaveBeenCalledWith('empresa-1', '2026-12-14', 'loja-1');
  });
});
