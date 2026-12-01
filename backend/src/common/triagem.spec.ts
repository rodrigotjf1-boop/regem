import {
  TRIAGEM_PADRAO,
  ajustesDaTriagem,
  ajustesGravadosDaLoja,
  avisoDevido,
  baseDoCaso,
  nivelDoEscalado,
  lerAjustesDaTriagem,
  lerSinais,
  comAHora,
  nivelAgora,
  nivelDaSoma,
  nivelDoCaso,
  nivelPadraoDoTipo,
  sinal,
  sinalDoPrazo,
  triagemParaATela,
  type CasoNaTriagem,
} from './triagem';

// A TRIAGEM DA CENTRAL (Q2; protótipo `mockups/regem-triagem-atendimento.html` aprovado em 01/12/2026) — as regras puras.

const t0 = new Date('2026-12-01T22:40:00Z');
const min = (m: number) => new Date(t0.getTime() + m * 60_000);
const caso = (o: Partial<CasoNaTriagem> = {}): CasoNaTriagem => ({
  nivel: 4,
  tipo: 'humano',
  prioridade: 'normal',
  sinais: [],
  nivelDesde: t0,
  criadoEm: t0,
  ...o,
});

describe('triagem — os ajustes da loja', () => {
  it('sem nada gravado, os padrões do protótipo (Muito urgente 5 min, Urgente 15, Pouco urgente 30, Não urgente no dia)', () => {
    expect(ajustesDaTriagem(null)).toEqual(TRIAGEM_PADRAO);
    expect(TRIAGEM_PADRAO).toMatchObject({ alvos: { 2: 5, 3: 15, 4: 30, 5: 'dia' }, subir: true, teto: 2, mensagensSeguidas: 3, janelaMin: 2, pertoM: 500 });
    expect(TRIAGEM_PADRAO.avisar).toEqual({ 1: 'hora', 2: 'alvo', 3: 'nao', 4: 'nao', 5: 'nao' });
  });

  it('o gravado torto ou fora de ordem vale o padrão — a leitura nunca derruba a fila', () => {
    expect(ajustesDaTriagem({ alvos: { 2: 20, 3: 15, 4: 30 } }).alvos).toEqual(TRIAGEM_PADRAO.alvos);
    expect(ajustesDaTriagem({ alvos: { 2: 'x' }, teto: 9, avisar: { 1: 'sempre' } })).toMatchObject({ teto: 2, avisar: { 1: 'hora' } });
    expect(ajustesDaTriagem({ alvos: { 2: 3, 3: 10, 4: 20, 5: 120 }, teto: 1, subir: false }).alvos).toEqual({ 2: 3, 3: 10, 4: 20, 5: 120 });
  });

  it('salvar: o que não vem fica (V16); liga/desliga só verdadeiro ou falso (V15); fora do limite ou de ordem, recusa', () => {
    expect(lerAjustesDaTriagem({ alvos: { 2: 3 } }, TRIAGEM_PADRAO).alvos).toEqual({ 2: 3, 3: 15, 4: 30, 5: 'dia' });
    expect(() => lerAjustesDaTriagem({ alvos: { 3: 4 } }, TRIAGEM_PADRAO)).toThrow('entre 5 e 60');
    expect(() => lerAjustesDaTriagem({ alvos: { 2: 15, 3: 15 } }, TRIAGEM_PADRAO)).toThrow('maior que o do Muito urgente');
    expect(() => lerAjustesDaTriagem({ subir: 'sim' }, TRIAGEM_PADRAO)).toThrow();
    expect(() => lerAjustesDaTriagem({ avisar: { 3: 'sempre' } }, TRIAGEM_PADRAO)).toThrow('Avisar o gerente no Urgente');
    expect(lerAjustesDaTriagem({ teto: 1, avisar: { 3: 'alvo' } }, TRIAGEM_PADRAO)).toMatchObject({ teto: 1, avisar: { 3: 'alvo', 1: 'hora' } });
  });

  it('Q7: "Responder em áudio ao cliente impaciente" nasce DESLIGADO (a voz gasta a franquia); só o verdadeiro liga', () => {
    expect(TRIAGEM_PADRAO.impacienteEmAudio).toBe(false);
    expect(ajustesDaTriagem({ impacienteEmAudio: true }).impacienteEmAudio).toBe(true);
    expect(ajustesDaTriagem({ impacienteEmAudio: 'true' }).impacienteEmAudio).toBe(false);
    expect(lerAjustesDaTriagem({ impacienteEmAudio: true }, TRIAGEM_PADRAO).impacienteEmAudio).toBe(true);
    expect(lerAjustesDaTriagem({ alvos: { 2: 3 } }, { ...TRIAGEM_PADRAO, impacienteEmAudio: true }).impacienteEmAudio).toBe(true); // V16
    expect(() => lerAjustesDaTriagem({ impacienteEmAudio: 'sim' }, TRIAGEM_PADRAO)).toThrow(); // V15
  });
});

describe('triagem — o nível de base (a IA propõe, o Regem confere os sinais; vale o maior)', () => {
  it('o padrão do tipo quando a IA não propõe (TR-9)', () => {
    expect(['mudanca', 'erro', 'cancelamento'].map(nivelPadraoDoTipo)).toEqual([3, 3, 3]);
    expect(['humano', 'outro', 'qualquer'].map(nivelPadraoDoTipo)).toEqual([4, 4, 4]);
    expect(['avaliacao', 'fornecedor', 'vaga', 'parceria'].map(nivelPadraoDoTipo)).toEqual([5, 5, 5, 5]);
  });

  it('vale o maior: a IA calma não baixa os dois Pix (D5); a IA preocupada sobe o que os sinais não veem', () => {
    expect(nivelDoCaso({ ia: 4, sinais: [sinal('cobranca_em_dobro')], tipo: 'humano' })).toBe(1);
    expect(nivelDoCaso({ ia: 2, sinais: [], tipo: 'humano' })).toBe(2);
    expect(nivelDoCaso({ ia: null, sinais: [], tipo: 'mudanca' })).toBe(3);
    // Com a proposta da IA, o padrão do tipo não entra.
    expect(nivelDoCaso({ ia: 4, sinais: [], tipo: 'mudanca' })).toBe(4);
    expect(nivelDoCaso({ ia: 9, sinais: [], tipo: 'mudanca' })).toBe(3);
  });

  it('o caso de antes da triagem: o padrão do tipo e a prioridade "urgente" como o cliente irritado (Muito urgente)', () => {
    expect(baseDoCaso({ nivel: null, tipo: 'humano', prioridade: 'normal', sinais: null })).toBe(4);
    expect(baseDoCaso({ nivel: null, tipo: 'humano', prioridade: 'urgente', sinais: null })).toBe(2);
    expect(baseDoCaso({ nivel: 3, tipo: 'humano', prioridade: 'urgente', sinais: null })).toBe(3);
  });

  it('os sinais gravados: só os conhecidos, sem repetir', () => {
    expect(lerSinais([{ codigo: 'pedido_atrasado' }, { codigo: 'pedido_atrasado' }, { codigo: 'inventado', nivel: 1 }, null])).toEqual([
      { codigo: 'pedido_atrasado', nivel: 2, texto: 'O pedido passou da previsão' },
    ]);
  });
});

describe('triagem — o nível de agora (a espera e o prazo)', () => {
  it('sobe um nível a cada alvo vencido sem ninguém pegar, até o Muito urgente (TR-3)', () => {
    const c = caso();
    expect(nivelAgora(c, min(29), TRIAGEM_PADRAO)).toMatchObject({ nivel: 4, subiuPelaEspera: 0, alvoEm: min(30) });
    expect(nivelAgora(c, min(30), TRIAGEM_PADRAO)).toMatchObject({ nivel: 3, subiuPelaEspera: 1, alvoEm: min(45) });
    expect(nivelAgora(c, min(45), TRIAGEM_PADRAO)).toMatchObject({ nivel: 2, subiuPelaEspera: 2, alvoEm: min(50) });
    // O Imediato fica para o que é grave: a espera para no Muito urgente.
    expect(nivelAgora(c, min(500), TRIAGEM_PADRAO)).toMatchObject({ nivel: 2, subiuPelaEspera: 2 });
    // Com o teto no Imediato, sobe até ele.
    expect(nivelAgora(c, min(50), { ...TRIAGEM_PADRAO, teto: 1 })).toMatchObject({ nivel: 1, subiuPelaEspera: 3 });
    // Desligada, a cor só muda pelos sinais ou à mão.
    expect(nivelAgora(c, min(500), { ...TRIAGEM_PADRAO, subir: false })).toMatchObject({ nivel: 4, subiuPelaEspera: 0 });
  });

  it('o Não urgente "no dia" não sobe sozinho; com "em até 2 h", sobe', () => {
    expect(nivelAgora(caso({ nivel: 5 }), min(600), TRIAGEM_PADRAO)).toMatchObject({ nivel: 5, alvoEm: null });
    expect(nivelAgora(caso({ nivel: 5 }), min(120), { ...TRIAGEM_PADRAO, alvos: { ...TRIAGEM_PADRAO.alvos, 5: 120 } })).toMatchObject({ nivel: 4 });
  });

  it('o relógio para no "Pegar" e no "Aguardando o cliente" (TR-4); com alguém, sem alvo', () => {
    const pego = caso({ pegoEm: min(10), responsavelId: 'p1' });
    expect(nivelAgora(pego, min(500), TRIAGEM_PADRAO)).toMatchObject({ nivel: 4, alvoEm: null });
    expect(nivelAgora(caso({ aguardandoDesde: min(35) }), min(500), TRIAGEM_PADRAO)).toMatchObject({ nivel: 3, alvoEm: null });
    // A marca de antes de `desde` (voltou para a fila depois) não para o relógio de agora.
    expect(nivelAgora(caso({ pegoEm: min(-5), nivelDesde: t0 }), min(30), TRIAGEM_PADRAO)).toMatchObject({ nivel: 3 });
  });

  it('o prazo da plataforma vira sinal (TR-2): 5 min ou menos, Imediato; até 15, Muito urgente', () => {
    expect(sinalDoPrazo(min(16), t0)).toBeNull();
    expect(sinalDoPrazo(min(15), t0)?.codigo).toBe('prazo_15');
    expect(sinalDoPrazo(min(5), t0)?.codigo).toBe('prazo_5');
    expect(nivelAgora(caso({ prazoEm: min(12) }), t0, TRIAGEM_PADRAO)).toMatchObject({ nivel: 2, prazo: { codigo: 'prazo_15' } });
    expect(nivelAgora(caso({ prazoEm: min(12) }), min(8), TRIAGEM_PADRAO)).toMatchObject({ nivel: 1, prazo: { codigo: 'prazo_5' } });
  });

  it('depois de uma mudança à mão, o mesmo sinal não sobe de novo; um sinal novo sobe (TR-5)', () => {
    const desceu = caso({ nivel: 4, prazoEm: min(12), nivelManual: { sinais: ['prazo_15'] } });
    expect(nivelAgora(desceu, t0, TRIAGEM_PADRAO)).toMatchObject({ nivel: 4, prazo: null });
    expect(nivelAgora(desceu, min(8), TRIAGEM_PADRAO)).toMatchObject({ nivel: 1, prazo: { codigo: 'prazo_5' } });
  });

  it('"pelaEspera" é o nível só da espera, sem o prazo — o que vira a base quando o caso volta para a fila (TR-4)', () => {
    const r = nivelAgora(caso({ nivel: 4, prazoEm: min(36) }), min(31), TRIAGEM_PADRAO);
    expect(r).toMatchObject({ nivel: 1, pelaEspera: 3, prazo: { codigo: 'prazo_5' } });
  });
});

describe('triagem — o aviso ao gerente por nível (T1b-2)', () => {
  const t = (nivel: 1 | 2 | 3 | 4 | 5, alvoEm: Date | null) => ({ nivel, alvoEm });
  it('na hora no Imediato; no Muito urgente só quando o alvo vence; os outros não avisam (os padrões do protótipo)', () => {
    expect(avisoDevido(t(1, min(0)), TRIAGEM_PADRAO, min(0), null)).toBe(1);
    expect(avisoDevido(t(2, min(5)), TRIAGEM_PADRAO, min(4), null)).toBeNull();
    expect(avisoDevido(t(2, min(5)), TRIAGEM_PADRAO, min(5), null)).toBe(2);
    for (const n of [3, 4, 5] as const) expect(avisoDevido(t(n, min(-100)), TRIAGEM_PADRAO, min(0), null)).toBeNull();
  });
  it('uma vez por nível: já avisado neste ou num mais urgente, não; subiu depois do aviso, avisa no nível novo', () => {
    expect(avisoDevido(t(1, min(0)), TRIAGEM_PADRAO, min(0), 1)).toBeNull();
    expect(avisoDevido(t(2, min(0)), TRIAGEM_PADRAO, min(1), 1)).toBeNull();
    expect(avisoDevido(t(1, min(0)), TRIAGEM_PADRAO, min(0), 2)).toBe(1);
  });
  it('os ajustes da loja mandam ("Imediato se passar do alvo" é na hora — não tem alvo)', () => {
    const a = { ...TRIAGEM_PADRAO, avisar: { 1: 'alvo', 2: 'nao', 3: 'hora', 4: 'nao', 5: 'nao' } as const };
    expect(avisoDevido(t(1, min(0)), a, min(0), null)).toBe(1);
    expect(avisoDevido(t(2, min(-10)), a, min(0), null)).toBeNull();
    expect(avisoDevido(t(3, min(15)), a, min(0), null)).toBe(3);
  });
  it('a marca do caso: o nível dela; a de antes da triagem não tinha', () => {
    expect(nivelDoEscalado({ escalado: { em: 'x', minutos: 3, nivel: 2 } })).toBe(2);
    expect(nivelDoEscalado({ escalado: { em: 'x', minutos: 3 } })).toBeNull();
    expect(nivelDoEscalado(null)).toBeNull();
  });
});

describe('triagem — o que a tela recebe (T2): o "por quê" curto e o histórico da cor', () => {
  it('subiu pela espera: o histórico tem a chegada, a hora em que o alvo venceu e o aviso; o porquê diz que subiu', () => {
    const linha = {
      nivel: 3,
      nivelIa: 3,
      nivelIaMotivo: 'Faltou o refrigerante',
      tipo: 'erro',
      prioridade: 'normal',
      sinais: [],
      nivelDesde: null,
      criadoEm: t0,
      detalhe: { escalado: { em: min(20).toISOString(), minutos: 20, nivel: 2 } },
    };
    const t = triagemParaATela(linha, min(20), TRIAGEM_PADRAO);
    expect(t).toMatchObject({ nivel: 2, base: 3, subiuPelaEspera: 1, porque: 'subiu: passou do alvo do Urgente' });
    expect(t.historico.map((h) => [h.tipo, h.de, h.para, h.em])).toEqual([
      ['chegou', null, 3, t0.toISOString()],
      ['espera', 3, 2, min(15).toISOString()],
      ['aviso', null, 2, min(20).toISOString()],
    ]);
  });
  it('o sinal que chegou com o caso aberto entra no histórico com a hora; o "mudou de nível" genérico não se repete', () => {
    const linha = {
      nivel: 2,
      tipo: 'humano',
      prioridade: 'normal',
      // o da abertura (sem hora) e o que chegou depois (com hora — `comAHora`)
      sinais: [sinal('alergia_com_pedido'), ...comAHora([sinal('mensagens_seguidas', '3 mensagens seguidas sem resposta')], min(4))],
      nivelDesde: min(4),
      criadoEm: t0,
    };
    const t = triagemParaATela(linha, min(5), TRIAGEM_PADRAO);
    expect(t.historico.map((h) => [h.tipo, h.para, h.em, h.texto])).toEqual([
      ['chegou', null, t0.toISOString(), 'Chegou na fila'],
      ['sinal', 2, min(4).toISOString(), '3 mensagens seguidas sem resposta'],
    ]);
    // lerSinais guarda a hora válida e ignora a torta; o que já tinha hora fica com a dele
    expect(lerSinais([{ codigo: 'cliente_irritado', em: 'ontem' }])).toEqual([sinal('cliente_irritado')]);
    expect(comAHora([{ ...sinal('cliente_irritado'), em: t0.toISOString() }], min(9))[0].em).toBe(t0.toISOString());
    // sem a hora do sinal (gravado antes desta versão), a linha genérica continua
    expect(triagemParaATela({ ...linha, sinais: [sinal('mensagens_seguidas')] }, min(5), TRIAGEM_PADRAO).historico.map((h) => h.tipo)).toEqual(['chegou', 'nivel']);
  });
  it('mudado à mão: a linha com quem e o motivo; o sinal que pesa vira o porquê', () => {
    const linha = {
      nivel: 4,
      tipo: 'humano',
      prioridade: 'normal',
      sinais: [sinal('cliente_irritado')],
      nivelDesde: min(5),
      criadoEm: t0,
      nivelManual: { de: 2, para: 4, motivo: 'era dúvida', porNome: 'Ana', em: min(5).toISOString(), sinais: ['cliente_irritado'] },
    };
    const t = triagemParaATela(linha, min(6), TRIAGEM_PADRAO);
    expect(t.nivel).toBe(4);
    expect(t.porque).toBe('mudado à mão por Ana: era dúvida');
    expect(t.historico.map((h) => h.tipo)).toEqual(['chegou', 'manual']);
    expect(t.historico[1]).toMatchObject({ de: 2, para: 4, texto: 'Ana mudou à mão — motivo: "era dúvida"' });
    // o sinal mais urgente que ainda pesa vira o porquê
    expect(triagemParaATela({ ...linha, nivel: 2, nivelManual: null }, min(6), TRIAGEM_PADRAO).porque).toBe('Cliente irritado');
  });
});

describe('triagem — a soma do robô num caso aberto', () => {
  const irritado = [sinal('cliente_irritado')];
  it('sem mudança à mão: vale o maior, e só sobe', () => {
    expect(nivelDaSoma({ base: 4, nivelManual: null, novoNivel: 2, novosSinais: irritado })).toBe(2);
    expect(nivelDaSoma({ base: 2, nivelManual: null, novoNivel: 4, novosSinais: [] })).toBeNull();
    expect(nivelDaSoma({ base: 3, nivelManual: null, novoNivel: 3, novosSinais: [] })).toBeNull();
  });
  it('depois da mudança à mão: o sinal que a pessoa já viu e a proposta nova da IA não sobem; um sinal novo sobe (TR-5)', () => {
    const viu = { sinais: ['cliente_irritado'] };
    expect(nivelDaSoma({ base: 4, nivelManual: viu, novoNivel: 2, novosSinais: irritado })).toBeNull();
    expect(nivelDaSoma({ base: 4, nivelManual: viu, novoNivel: 1, novosSinais: [] })).toBeNull(); // a IA propôs Imediato
    expect(nivelDaSoma({ base: 4, nivelManual: viu, novoNivel: 1, novosSinais: [...irritado, sinal('reacao_alergica')] })).toBe(1);
  });
});

describe('triagem — onde os ajustes moram (só na linha da empresa — ERR-450)', () => {
  const L1 = '11111111-1111-4111-8111-111111111111';
  const L2 = '22222222-2222-4222-8222-222222222222';
  it('a da loja vence a da empresa; sem a da loja, a da empresa; sem nada, os padrões', () => {
    const gravado = { alvos: { 2: 4, 3: 10, 4: 20, 5: 120 }, lojas: { [L1]: { alvos: { 2: 3, 3: 8, 4: 12, 5: 'dia' } } } };
    expect(ajustesGravadosDaLoja(gravado, L1).alvos).toEqual({ 2: 3, 3: 8, 4: 12, 5: 'dia' });
    expect(ajustesGravadosDaLoja(gravado, L2).alvos).toEqual({ 2: 4, 3: 10, 4: 20, 5: 120 });
    expect(ajustesGravadosDaLoja(gravado, null).alvos).toEqual({ 2: 4, 3: 10, 4: 20, 5: 120 });
    expect(ajustesGravadosDaLoja(null, L1)).toEqual(TRIAGEM_PADRAO);
    expect(ajustesGravadosDaLoja({ lojas: 'x' }, L1)).toEqual(TRIAGEM_PADRAO);
    expect(ajustesGravadosDaLoja([1, 2], L1)).toEqual(TRIAGEM_PADRAO);
  });
});
