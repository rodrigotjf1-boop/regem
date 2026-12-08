import { FOLGA_DA_BATIDA_MS, batidaDePresenca, ultimoSyncDaBatida } from './batida-do-servidor';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A regra pura da batida do servidor da loja (auditoria do Edge, PDF 345cb252, frente K):
//  • EDGE-R1-108 — a batida de PRESENÇA (a antecipada e a de antes da restauração) não é o resultado do ciclo;
//  • EDGE-R1-127 — o "último sync" é o último ciclo CONCLUÍDO com sucesso, nunca a hora da batida.
// O caminho no Postgres (o estado corrente e a amostra de 30 min) está no `heartbeat-disco-pg.spec.ts`.

describe('a batida do servidor da loja — presença (EDGE-R1-108)', () => {
  it('a marca do daemon novo e o `comSaude: false` do antigo são presença; a do fim do ciclo e a do edge sem o campo, não', () => {
    expect(batidaDePresenca({ presenca: true, comSaude: false })).toBe(true);
    // O daemon antigo manda `comSaude: false` na antecipada e na de antes da restauração.
    expect(batidaDePresenca({ comSaude: false, estado: 'sync_ok' })).toBe(true);
    expect(batidaDePresenca({ comSaude: true, estado: 'erro' })).toBe(false);
    // O edge muito antigo, sem o campo: vale como completa (a mesma regra do disco, DP-4).
    expect(batidaDePresenca({ estado: 'sync_ok' })).toBe(false);
    expect(batidaDePresenca(null)).toBe(false);
    expect(batidaDePresenca(undefined)).toBe(false);
    // Só o booleano marca a presença.
    expect(batidaDePresenca({ presenca: 'true', comSaude: true })).toBe(false);
  });
});

describe('a batida do servidor da loja — o último sync (EDGE-R1-127)', () => {
  // O relógio do PC 3 h adiantado: o daemon novo manda o último ok e a hora da batida pelo MESMO relógio.
  const BATIDA = '2026-12-08T21:08:00.000Z';

  it('daemon novo: a idade do último ciclo concluído pela diferença no relógio da loja — o relógio errado do Windows não entra', () => {
    expect(ultimoSyncDaBatida({ batidaEm: BATIDA, ultimoSync: '2026-12-08T21:00:00.000Z', estado: 'erro', comSaude: true })).toEqual({
      tipo: 'idade',
      idadeMs: 8 * 60_000,
    });
    // A presença do daemon novo leva o mesmo último ok: também informa.
    expect(ultimoSyncDaBatida({ presenca: true, comSaude: false, batidaEm: BATIDA, ultimoSync: '2026-12-08T20:00:00.000Z' })).toEqual({
      tipo: 'idade',
      idadeMs: 68 * 60_000,
    });
  });

  it('daemon novo sem o último ok (nunca concluiu, ou o banco não respondeu) ou com a data ilegível: nada — fica o guardado', () => {
    expect(ultimoSyncDaBatida({ batidaEm: BATIDA, ultimoSync: null, estado: 'sync_ok', comSaude: true })).toBeNull();
    expect(ultimoSyncDaBatida({ batidaEm: BATIDA, ultimoSync: '', estado: 'sync_ok' })).toBeNull();
    expect(ultimoSyncDaBatida({ batidaEm: BATIDA, ultimoSync: 'ontem', estado: 'sync_ok' })).toBeNull();
    // A hora da batida ilegível: nada (nunca a hora da batida no lugar do último sync).
    expect(ultimoSyncDaBatida({ batidaEm: 'agora', ultimoSync: '2026-12-08T21:00:00.000Z', estado: 'sync_ok' })).toBeNull();
  });

  it('o relógio que voltou entre o último ok e a batida: até a folga vale como agora; além dela, idade desconhecida', () => {
    const dentro = new Date(Date.parse(BATIDA) + FOLGA_DA_BATIDA_MS - 1000).toISOString();
    expect(ultimoSyncDaBatida({ batidaEm: BATIDA, ultimoSync: dentro })).toEqual({ tipo: 'idade', idadeMs: 0 });
    const alem = new Date(Date.parse(BATIDA) + 22 * 60_000).toISOString();
    expect(ultimoSyncDaBatida({ batidaEm: BATIDA, ultimoSync: alem })).toBeNull();
  });

  it('daemon antigo (sem `batidaEm`): o `ultimoSync` é a hora da batida — vale só na completa com o sync em dia', () => {
    const em = '2026-12-08T18:08:00.000Z';
    expect(ultimoSyncDaBatida({ estado: 'sync_ok', comSaude: true, ultimoSync: em })).toEqual({ tipo: 'instante', em: new Date(em) });
    // O edge muito antigo, sem o `comSaude`: completa.
    expect(ultimoSyncDaBatida({ estado: 'sync_ok', ultimoSync: em })).toEqual({ tipo: 'instante', em: new Date(em) });
    // O ciclo que FALHOU: antes a frota via "último sync 18h08" com o sync parado desde as 18h00.
    expect(ultimoSyncDaBatida({ estado: 'erro', comSaude: true, erro: 'push: 502', ultimoSync: em })).toBeNull();
    // A presença do daemon antigo ("sync_ok" sem o resultado do ciclo).
    expect(ultimoSyncDaBatida({ estado: 'sync_ok', comSaude: false, ultimoSync: em })).toBeNull();
    expect(ultimoSyncDaBatida({ estado: 'sync_ok', comSaude: true })).toBeNull();
    expect(ultimoSyncDaBatida(null)).toBeNull();
  });
});
