import { SEM_NINGUEM_MIN, decidirPausa, pausaDaConversa } from './robo-pausa';

// A REGRA do robô calado numa conversa (Fase 1 do robô, mig 342), caso a caso e sem banco. As consultas que alimentam
// esta decisão estão em robo-pausa-pg.spec.ts (Postgres real).
const T0 = new Date('2026-10-29T15:00:00.000Z');
const min = (n: number) => new Date(T0.getTime() + n * 60_000);
const chamado = (abertoEm: Date) => ({ id: 'c1', tipo: 'humano', pedidoNumero: '12', criadoEm: abertoEm });

describe('robô calado numa conversa — a decisão', () => {
  it('sem pausa nem chamado: o robô responde', () => {
    const e = decidirPausa({ pausa: null, chamado: null, minutos: 60, resolvidoEm: null, agora: T0 });
    expect(e).toEqual({ pausado: false, ate: null, motivo: null, chamado: null });
  });

  it('o atendente respondeu: calado até o fim do prazo, e volta sozinho depois', () => {
    const pausa = { ate: min(60), motivo: 'atendente', atualizadoEm: T0 };
    expect(decidirPausa({ pausa, chamado: null, minutos: 60, resolvidoEm: null, agora: min(30) })).toMatchObject({
      pausado: true,
      ate: min(60),
      motivo: 'atendente',
    });
    expect(decidirPausa({ pausa, chamado: null, minutos: 60, resolvidoEm: null, agora: min(61) }).pausado).toBe(false);
  });

  it('pausa "até eu retomar" (sem prazo) não vence sozinha', () => {
    const pausa = { ate: null, motivo: 'manual', atualizadoEm: T0 };
    const e = decidirPausa({ pausa, chamado: null, minutos: 60, resolvidoEm: null, agora: min(60 * 24 * 7) });
    expect(e).toMatchObject({ pausado: true, ate: null, motivo: 'manual' });
  });

  it('o robô chamou o atendente e alguém pegou o caso: fica calado pelo prazo da loja, contado da abertura do chamado', () => {
    const c = { ...chamado(T0), assumido: true };
    expect(decidirPausa({ pausa: null, chamado: c, minutos: 30, resolvidoEm: null, agora: min(10) })).toMatchObject({
      pausado: true,
      ate: min(30),
      motivo: 'chamado',
      chamado: c,
    });
    // Ninguém atendeu em 30 min: o robô volta a responder (o chamado continua aberto e aparece na caixa).
    expect(decidirPausa({ pausa: null, chamado: c, minutos: 30, resolvidoEm: null, agora: min(31) })).toMatchObject({
      pausado: false,
      chamado: c,
    });
  });

  // ERR-2057 (a noite de 26/12/2026): em 7 dias, 19 clientes seguiram escrevendo num caso que ninguém pegou nem respondeu.
  it('ninguém da equipe apareceu: o robô volta em 15 min (ou no prazo da loja, se for menor), com o caso ainda aberto', () => {
    const c = chamado(T0);
    const e = (minutos: number, agora: Date, pausa: any = null) => decidirPausa({ pausa, chamado: c, minutos, resolvidoEm: null, agora });
    expect(SEM_NINGUEM_MIN).toBe(15);
    expect(e(60, min(14))).toMatchObject({ pausado: true, ate: min(15), motivo: 'chamado' });
    expect(e(60, min(16))).toEqual({ pausado: false, ate: null, motivo: null, chamado: c });
    expect(e(10, min(11)).pausado).toBe(false);
    // A equipe falou depois do caso (pela caixa ou pelo app): vale o prazo da loja, mesmo com a pausa dela já vencida.
    const falou = { ate: min(20), motivo: 'app', atualizadoEm: min(10) };
    expect(e(60, min(30), falou)).toMatchObject({ pausado: true, ate: min(60), motivo: 'chamado' });
    // Falou ANTES de o caso nascer: é outra conversa, ninguém apareceu para este caso.
    const antes = { ate: min(-5), motivo: 'atendente', atualizadoEm: min(-65) };
    expect(e(60, min(16), antes).pausado).toBe(false);
  });

  it('loja com prazo 0 ("até alguém retomar"): chamado aberto cala até ser resolvido', () => {
    const e = decidirPausa({ pausa: null, chamado: chamado(T0), minutos: 0, resolvidoEm: null, agora: min(600) });
    expect(e).toMatchObject({ pausado: true, ate: null, motivo: 'chamado' });
  });

  it('RESOLVER o chamado devolve a conversa ao robô, mesmo com a pausa do atendente no prazo', () => {
    const pausa = { ate: min(60), motivo: 'atendente', atualizadoEm: min(5) };
    const e = decidirPausa({ pausa, chamado: null, minutos: 60, resolvidoEm: min(20), agora: min(21) });
    expect(e.pausado).toBe(false);
  });

  it('chamado resolvido ANTES da pausa não encerra a pausa nova', () => {
    const pausa = { ate: min(60), motivo: 'manual', atualizadoEm: min(30) };
    const e = decidirPausa({ pausa, chamado: null, minutos: 60, resolvidoEm: min(10), agora: min(31) });
    expect(e.pausado).toBe(true);
  });

  it('Retomar vale contra o chamado já aberto; chamado aberto DEPOIS do Retomar cala de novo', () => {
    const retomado = { ate: min(10), motivo: 'retomado', atualizadoEm: min(10) };
    expect(
      decidirPausa({ pausa: retomado, chamado: chamado(T0), minutos: 60, resolvidoEm: null, agora: min(11) }).pausado,
    ).toBe(false);
    expect(
      decidirPausa({ pausa: retomado, chamado: chamado(min(20)), minutos: 60, resolvidoEm: null, agora: min(21) })
        .pausado,
    ).toBe(true);
  });

  it('pausa e chamado juntos: vale o fim mais distante; um deles sem prazo deixa sem prazo', () => {
    const pausa = { ate: min(15), motivo: 'atendente', atualizadoEm: T0 };
    expect(
      decidirPausa({ pausa, chamado: chamado(T0), minutos: 60, resolvidoEm: null, agora: min(5) }),
    ).toMatchObject({ pausado: true, ate: min(60), motivo: 'atendente' });
    const semPrazo = { ate: null, motivo: 'manual', atualizadoEm: T0 };
    expect(
      decidirPausa({ pausa: semPrazo, chamado: chamado(T0), minutos: 60, resolvidoEm: null, agora: min(5) }).ate,
    ).toBeNull();
  });

  // Mig 379: o chamado que é RECADO para a abertura (fora do horário da equipe) não cala o robô enquanto espera.
  it('recado esperando a equipe: o robô responde (o chamado aparece na caixa); na volta da equipe, cala pelo prazo contado DALI', () => {
    const recado = { ...chamado(T0), recadoAte: min(600) }; // a equipe volta 10 h depois
    const esperando = decidirPausa({ pausa: null, chamado: recado, minutos: 60, resolvidoEm: null, agora: min(5) });
    expect(esperando).toEqual({ pausado: false, ate: null, motivo: null, chamado: recado });
    // "0 = até alguém retomar" também não cala o recado
    expect(decidirPausa({ pausa: null, chamado: recado, minutos: 0, resolvidoEm: null, agora: min(5) }).pausado).toBe(false);
    // a equipe chegou: chamado comum, calado do `ate` até `ate` + o prazo (com alguém nele; sem ninguém, 15 min)
    const pego = { ...recado, assumido: true };
    expect(decidirPausa({ pausa: null, chamado: pego, minutos: 60, resolvidoEm: null, agora: min(610) })).toMatchObject({
      pausado: true,
      ate: min(660),
      motivo: 'chamado',
    });
    expect(decidirPausa({ pausa: null, chamado: pego, minutos: 60, resolvidoEm: null, agora: min(661) }).pausado).toBe(false);
    expect(decidirPausa({ pausa: null, chamado: recado, minutos: 60, resolvidoEm: null, agora: min(610) })).toMatchObject({ pausado: true, ate: min(615) });
    // a pausa do atendente vale sobre o recado (alguém respondeu de madrugada)
    const pausa = { ate: min(65), motivo: 'atendente', atualizadoEm: min(5) };
    expect(decidirPausa({ pausa, chamado: recado, minutos: 60, resolvidoEm: null, agora: min(10) })).toMatchObject({ pausado: true, motivo: 'atendente', ate: min(65) });
  });
});

describe('a conversa na caixa', () => {
  it('pausa antiga (vetor robo_pausados) ainda aparece como pausada, sem prazo', () => {
    const r = pausaDaConversa(new Map(), new Set(['5521999998888']), '5521999998888');
    expect(r).toEqual({ pausada: true, pausadaAte: null, pausaMotivo: 'manual', chamado: null });
  });

  it('conversa sem telefone resolvido (só @lid) sai sem pausa', () => {
    expect(pausaDaConversa(new Map(), new Set(), '')).toMatchObject({ pausada: false, chamado: null });
  });
});
