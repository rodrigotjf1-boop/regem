import { aplicativoPerguntado, leituraDa99, leituraDaPausaDoRegem, leituraDoIfood, respostaDoAplicativo } from './situacao-no-aplicativo';
import { LEITURA_VALE_MS, PRAZO_DA_CONFERENCIA_MS, SituacaoNoAplicativoService } from './situacao-no-aplicativo.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LOJA NO iFOOD OU NA 99, CONFERIDA NA HORA (05/12/2026, pedido do dono: "quando perguntarem no WhatsApp sobre a loja na 99 ou
// no iFood, dar acesso para verificar se está aberta ou fechada"). O que o aplicativo disse vale; não disse = "não sei".
const AGORA = new Date('2026-12-06T00:40:00Z'); // 21:40 em São Paulo
const IFOOD = { chave: 'ifood' as const, nome: 'iFood' };
const NOVENTA = { chave: '99' as const, nome: '99' };

describe('o aplicativo perguntado', () => {
  it('iFood e 99 do jeito que a IA escreve; outro aplicativo fica como veio; vazio = não perguntou', () => {
    for (const t of ['iFood', ' ifood ', 'IFOOD', 'i food', 'iFood app']) expect(aplicativoPerguntado(t)).toEqual(IFOOD);
    for (const t of ['99', '99Food', '99 food', '99food', 'noventa e nove']) expect(aplicativoPerguntado(t)).toEqual(NOVENTA);
    expect(aplicativoPerguntado('Anota Aí')).toEqual({ chave: 'outro', nome: 'Anota Aí' });
    expect(aplicativoPerguntado('Rappi')).toEqual({ chave: 'outro', nome: 'Rappi' });
    for (const t of ['', '   ', null, undefined, '—']) expect(aplicativoPerguntado(t)).toBeNull();
  });
});

describe('as leituras de cada aplicativo', () => {
  it('a 99: cada situação no jeito de falar ao cliente (bloqueada vira só "fechada"; sem entregador, pausada com o motivo)', () => {
    const s = (estado: any, p: any = {}) => ({ estado, motivo: null, ate: null, em: AGORA.toISOString(), fonte: 'leitura' as const, ...p });
    expect(leituraDa99(s('aberta'), true)).toMatchObject({ situacao: 'aberta', agora: true });
    expect(leituraDa99(s('pausada', { motivo: 'falta de ingredientes', ate: '2026-12-06T01:00:00Z' }), true)).toMatchObject({
      situacao: 'pausada',
      motivo: 'falta de ingredientes',
      ate: '2026-12-06T01:00:00Z',
    });
    expect(leituraDa99(s('sem_entregador'), true)).toMatchObject({ situacao: 'pausada', motivo: 'a 99 está sem entregador para a loja agora' });
    expect(leituraDa99(s('fora_do_horario'), true)?.situacao).toBe('fora_do_horario');
    expect(leituraDa99(s('desconectada'), true)?.situacao).toBe('indisponivel');
    expect(leituraDa99(s('bloqueada'), false)).toMatchObject({ situacao: 'fechada', motivo: null, agora: false });
    expect(leituraDa99(s('fechada'), true)?.situacao).toBe('fechada');
    expect(leituraDa99(null, true)).toBeNull();
    expect(leituraDa99(s('inventada'), true)).toBeNull();
  });

  it('o iFood pelo Orzuni: aberta pelo status.aberta; fechada com pausa em vigor = pausada até o fim dela; fora do contrato = null', () => {
    const painel = (aberta: unknown) => ({ detalhe: { nome: 'Loja' }, status: { aberta, estado: aberta ? 'OK' : 'CLOSED', titulo: 'x' } });
    expect(leituraDoIfood(painel(true), [], AGORA)).toMatchObject({ situacao: 'aberta', agora: true });
    const pausas = [
      { id: 'a', descricao: 'Equipe reduzida (só da loja)', inicio: '2026-12-06T00:00:00Z', fim: '2026-12-06T01:10:00Z' },
      { id: 'b', descricao: 'futura', inicio: '2026-12-07T00:00:00Z', fim: '2026-12-07T01:00:00Z' },
      { id: 'c', descricao: 'passada', inicio: '2026-12-05T00:00:00Z', fim: '2026-12-05T01:00:00Z' },
    ];
    const l = leituraDoIfood(painel(false), pausas, AGORA);
    expect(l).toEqual({ situacao: 'pausada', motivo: null, ate: '2026-12-06T01:10:00.000Z', agora: true, em: AGORA.toISOString() });
    // A descrição da pausa é da loja: nunca vai ao cliente.
    expect(JSON.stringify(respostaDoAplicativo(IFOOD, l, AGORA))).not.toContain('Equipe reduzida');
    // Fechada sem pausa em vigor (ou sem a lista): fechada, sem motivo.
    expect(leituraDoIfood(painel(false), pausas.slice(1), AGORA)?.situacao).toBe('fechada');
    expect(leituraDoIfood(painel(false), null, AGORA)?.situacao).toBe('fechada');
    // Fora do contrato: não afirma.
    for (const p of [null, {}, { status: null }, painel('sim'), painel(undefined)]) expect(leituraDoIfood(p, [], AGORA)).toBeNull();
  });

  it('ERR-1939: a hora da pausa sem o fuso é a da loja — a mesma pausa e a mesma volta com o deslocamento, com Z ou sem nada', () => {
    const ler = (inicio: string | null, fim: string | null) => {
      const l = leituraDoIfood({ status: { aberta: false } }, [{ id: 'a', descricao: null, inicio, fim }], AGORA);
      return [l?.situacao, l?.ate, respostaDoAplicativo(IFOOD, l, AGORA).ate];
    };
    const ate22h10 = ['pausada', '2026-12-06T01:10:00.000Z', 'às 22:10'];
    expect(ler('2026-12-05T21:00:00', '2026-12-05T22:10:00')).toEqual(ate22h10);
    expect(ler('2026-12-05T21:00:00-03:00', '2026-12-05T22:10:00-03:00')).toEqual(ate22h10);
    expect(ler('2026-12-06T00:00:00Z', '2026-12-06T01:10:00Z')).toEqual(ate22h10);
    // Às 21:40, a que começa às 22:00 ainda não vale: na nuvem (UTC) "22:00" parecia já ter passado, e o cliente ouvia "pausada".
    expect(ler('2026-12-05T22:00:00', '2026-12-06T01:00:00')).toEqual(['fechada', null, null]);
    // Hora que não dá para ler: a loja continua fechada, sem pausa nem volta inventadas.
    for (const [i, f] of [['2026-12-05T21:00:00', null], [null, '2026-12-05T22:10:00'], ['2026-12-05T21:00:00', '2026-12-32T22:10:00']])
      expect(ler(i, f)).toEqual(['fechada', null, null]);
  });

  it('a pausa que o Regem pôs no iFood: pausada até o fim; a que já venceu não conta', () => {
    expect(leituraDaPausaDoRegem({ ate: '2026-12-06T01:00:00Z' }, AGORA)).toMatchObject({ situacao: 'pausada', ate: '2026-12-06T01:00:00.000Z', agora: false });
    expect(leituraDaPausaDoRegem({ ate: '2026-12-06T00:00:00Z' }, AGORA)).toBeNull();
    expect(leituraDaPausaDoRegem(null, AGORA)).toBeNull();
  });
});

describe('o noAplicativo (como responder)', () => {
  const em = AGORA.toISOString();

  it('aberta: diz que sim, e não adivinha por que o cliente não acha a loja', () => {
    const r = respostaDoAplicativo(IFOOD, { situacao: 'aberta', motivo: null, ate: null, agora: true, em }, AGORA);
    expect(r).toMatchObject({ aplicativo: 'iFood', situacao: 'aberta', conferidoAgora: true, ate: null });
    expect(r.comoResponder).toContain('A loja está aberta no iFood agora: pode dizer que sim.');
    expect(r.comoResponder).toContain('não adivinhe o porquê');
  });

  it('pausada com a volta: a hora em palavras no fuso da loja; sem a volta, não promete', () => {
    const r = respostaDoAplicativo(NOVENTA, { situacao: 'pausada', motivo: 'falta de ingredientes', ate: '2026-12-06T01:10:00Z', agora: true, em }, AGORA);
    expect(r).toMatchObject({ situacao: 'pausada', motivo: 'falta de ingredientes', ate: 'às 22:10' });
    expect(r.comoResponder).toContain('A loja está pausada no 99 agora (falta de ingredientes); volta às 22:10.');
    expect(r.comoResponder).toContain('ofereça fazer o pedido por aqui mesmo');
    const sem = respostaDoAplicativo(NOVENTA, { situacao: 'pausada', motivo: null, ate: null, agora: true, em }, AGORA);
    expect(sem.comoResponder).toContain('sem prometer hora de volta');
  });

  it('fechada, fora do horário e indisponível: sem motivo nem volta; o último aviso guardado diz a hora', () => {
    expect(respostaDoAplicativo(IFOOD, { situacao: 'fechada', motivo: 'x', ate: '2026-12-06T01:10:00Z', agora: true, em }, AGORA)).toMatchObject({ motivo: null, ate: null });
    expect(respostaDoAplicativo(NOVENTA, { situacao: 'fora_do_horario', motivo: null, ate: null, agora: true, em }, AGORA).comoResponder).toContain('fora do horário no 99');
    const guardada = respostaDoAplicativo(NOVENTA, { situacao: 'indisponivel', motivo: null, ate: null, agora: false, em: '2026-12-06T00:34:38Z' }, AGORA);
    expect(guardada).toMatchObject({ situacao: 'indisponivel', conferidoAgora: false });
    expect(guardada.comoResponder).toContain('indisponível no 99');
    expect(guardada.comoResponder).toContain('É o último aviso do 99, das 21:34');
  });

  it('não deu para ler: "não sei" — nunca fechada; outro aplicativo: não conferimos', () => {
    const r = respostaDoAplicativo(IFOOD, null, AGORA);
    expect(r).toMatchObject({ situacao: 'nao_sei', conferidoAgora: false });
    expect(r.comoResponder).toContain('Não diga se a loja está aberta ou fechada no iFood.');
    const o = respostaDoAplicativo({ chave: 'outro', nome: 'Rappi' }, null, AGORA);
    expect(o).toMatchObject({ aplicativo: 'Rappi', situacao: 'nao_conferimos' });
    expect(o.comoResponder).toContain('só dá para conferir o iFood e a 99 — não o Rappi');
  });
});

describe('o serviço: a leitura na hora, o prazo total e a memória de um minuto', () => {
  const T = '4b324104-f283-4685-96c0-add58e362391';
  const U = 'ea5a89cc-7aff-4900-9106-d7a939476001';
  const linhas = (rows: any[]) => ({ rows });
  const montar = (o: { food99?: any; orzuni?: any; db?: (q: string) => any[] } = {}) => {
    const consultas: string[] = [];
    const db: any = {
      execute: async (q: any) => {
        const texto = JSON.stringify(q?.queryChunks ?? q);
        consultas.push(texto);
        return linhas(o.db ? o.db(texto) : []);
      },
    };
    const s = new SituacaoNoAplicativoService(db, o.food99, o.orzuni);
    let agora = AGORA;
    s.relogio = () => agora;
    return { s, consultas, andar: (ms: number) => (agora = new Date(agora.getTime() + ms)) };
  };

  it('a 99 lida agora; sem resposta, o último aviso guardado (até 12 h); velho = não sei', async () => {
    const viva = { estado: 'pausada', motivo: null, ate: null, em: AGORA.toISOString(), fonte: 'leitura' };
    const food99 = { situacaoAgora: jest.fn(async () => viva) };
    const { s } = montar({ food99 });
    expect((await s.responder(T, U, NOVENTA)).situacao).toBe('pausada');
    expect(food99.situacaoAgora).toHaveBeenCalledWith(T, U, AGORA);

    const guardada = { estado: 'aberta', em: '2026-12-06T00:34:38.000Z' };
    const comAviso = montar({ food99: { situacaoAgora: async () => null }, db: (q) => (q.includes('99food') ? [{ s: guardada }] : []) });
    expect(await comAviso.s.responder(T, U, NOVENTA)).toMatchObject({ situacao: 'aberta', conferidoAgora: false });
    const velha = montar({ food99: { situacaoAgora: async () => null }, db: () => [{ s: { estado: 'aberta', em: '2026-12-05T10:00:00Z' } }] });
    expect((await velha.s.responder(T, U, NOVENTA)).situacao).toBe('nao_sei');
  });

  it('o iFood pelo Orzuni; sem a ligação (ou sem resposta), a pausa do Regem; sem nada, não sei', async () => {
    const orzuni = { situacaoAgora: jest.fn(async () => ({ painel: { status: { aberta: true } }, pausas: [] })), lojasLigadas: jest.fn(async () => [U]) };
    const { s } = montar({ orzuni });
    expect((await s.responder(T, U, IFOOD)).situacao).toBe('aberta');
    expect(orzuni.situacaoAgora).toHaveBeenCalledWith(T, U);
    expect(orzuni.lojasLigadas).not.toHaveBeenCalled();

    const semLigacao = montar({ orzuni: { situacaoAgora: async () => null, lojasLigadas: async () => [U] }, db: (q) => (q.includes('pausa_canal') ? [{ ate: '2026-12-06T01:00:00Z' }] : []) });
    expect(await semLigacao.s.responder(T, U, IFOOD)).toMatchObject({ situacao: 'pausada', ate: 'às 22:00', conferidoAgora: false });
    expect((await montar({}).s.responder(T, U, IFOOD)).situacao).toBe('nao_sei');
  });

  it('o cardápio da empresa sem loja: a loja ligada ao Orzuni se for uma só; com duas, não adivinha', async () => {
    const umaLoja = { situacaoAgora: jest.fn(async () => ({ painel: { status: { aberta: false } }, pausas: [] })), lojasLigadas: async () => [U] };
    expect((await montar({ orzuni: umaLoja }).s.responder(T, null, IFOOD)).situacao).toBe('fechada');
    expect(umaLoja.situacaoAgora).toHaveBeenCalledWith(T, U);
    const duas = { situacaoAgora: jest.fn(), lojasLigadas: async () => [U, 'outra'] };
    expect((await montar({ orzuni: duas }).s.responder(T, null, IFOOD)).situacao).toBe('nao_sei');
    expect(duas.situacaoAgora).not.toHaveBeenCalled();
  });

  it('o prazo é TOTAL: passou dos 5 s, "não deu para conferir"; a leitura atrasada fica para a próxima pergunta', async () => {
    jest.useFakeTimers();
    try {
      let soltar!: (v: any) => void;
      const lenta = new Promise((r) => (soltar = r));
      const orzuni = { situacaoAgora: jest.fn(() => lenta), lojasLigadas: async () => [U] };
      const { s } = montar({ orzuni });
      const resposta = s.responder(T, U, IFOOD);
      await jest.advanceTimersByTimeAsync(PRAZO_DA_CONFERENCIA_MS + 10);
      expect((await resposta).situacao).toBe('nao_sei');
      soltar({ painel: { status: { aberta: true } }, pausas: [] });
      await jest.advanceTimersByTimeAsync(0);
      expect((await s.responder(T, U, IFOOD)).situacao).toBe('aberta');
      expect(orzuni.situacaoAgora).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a leitura boa vale um minuto (por empresa, loja e aplicativo); a que falhou não fica guardada', async () => {
    const orzuni = { situacaoAgora: jest.fn(async () => ({ painel: { status: { aberta: true } }, pausas: [] })), lojasLigadas: async () => [U] };
    const { s, andar } = montar({ orzuni });
    await s.responder(T, U, IFOOD);
    await s.responder(T, U, IFOOD);
    expect(orzuni.situacaoAgora).toHaveBeenCalledTimes(1);
    await s.responder('outra-empresa', U, IFOOD);
    expect(orzuni.situacaoAgora).toHaveBeenCalledTimes(2);
    andar(LEITURA_VALE_MS + 1);
    await s.responder(T, U, IFOOD);
    expect(orzuni.situacaoAgora).toHaveBeenCalledTimes(3);

    const falha = { situacaoAgora: jest.fn(async () => null), lojasLigadas: async () => [U] };
    const f = montar({ orzuni: falha });
    await f.s.responder(T, U, IFOOD);
    await new Promise((r) => setImmediate(r));
    await f.s.responder(T, U, IFOOD);
    expect(falha.situacaoAgora).toHaveBeenCalledTimes(2);
  });

  it('outro aplicativo não lê nada', async () => {
    const orzuni = { situacaoAgora: jest.fn(), lojasLigadas: jest.fn() };
    const food99 = { situacaoAgora: jest.fn() };
    const { s, consultas } = montar({ orzuni, food99 });
    expect((await s.responder(T, U, { chave: 'outro', nome: 'Anota Aí' })).situacao).toBe('nao_conferimos');
    expect(orzuni.situacaoAgora).not.toHaveBeenCalled();
    expect(food99.situacaoAgora).not.toHaveBeenCalled();
    expect(consultas).toHaveLength(0);
  });
});
