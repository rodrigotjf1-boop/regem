import {
  EVOLUTION_CADA_MS,
  EVOLUTION_DURA_MS,
  esquecerDigitando,
  pararDigitando,
  renovandoAgora,
  renovarDigitando,
  renovarNaEvolution,
  trocarRelogioDoDigitando,
} from './digitando-renovado';

// O "digitando…" renovado (26/11/2026): a Meta tira o indicador em 25 s e a resposta do robô leva mais que isso.
describe('o "digitando…" renovado enquanto o robô pensa', () => {
  let agora: number;
  beforeEach(() => {
    jest.useFakeTimers();
    agora = 1_800_000_000_000;
    trocarRelogioDoDigitando(() => agora);
  });
  afterEach(() => {
    esquecerDigitando();
    trocarRelogioDoDigitando(null);
    jest.useRealTimers();
  });
  const passar = async (ms: number) => {
    agora += ms;
    await jest.advanceTimersByTimeAsync(ms);
  };

  it('renova a cada 20 s até a resposta sair; depois de parar, não manda mais', async () => {
    const mostrar = jest.fn();
    renovarDigitando('t1', '5521999998888', mostrar);
    await passar(19_000);
    expect(mostrar).toHaveBeenCalledTimes(0);
    await passar(1_000);
    expect(mostrar).toHaveBeenCalledTimes(1);
    await passar(20_000);
    expect(mostrar).toHaveBeenCalledTimes(2);
    pararDigitando('t1', '+55 (21) 99999-8888'); // o mesmo telefone, escrito de outro jeito
    expect(renovandoAgora('t1', '5521999998888')).toBe(false);
    await passar(60_000);
    expect(mostrar).toHaveBeenCalledTimes(2);
  });

  it('o robô que não responde não deixa o "digitando" para sempre: para sozinho em 2,5 min', async () => {
    const mostrar = jest.fn();
    renovarDigitando('t1', '5521999998888', mostrar);
    await passar(150_000);
    const ate = mostrar.mock.calls.length;
    expect(ate).toBeLessThanOrEqual(7);
    expect(renovandoAgora('t1', '5521999998888')).toBe(false);
    await passar(60_000);
    expect(mostrar).toHaveBeenCalledTimes(ate);
  });

  it('uma conversa não mexe na outra; recomeçar não duplica; falha do indicador não derruba nada', async () => {
    const a = jest.fn();
    const b = jest.fn(() => {
      throw new Error('Meta fora');
    });
    renovarDigitando('t1', '5521999998888', a);
    renovarDigitando('t1', '5521999998888', a); // a mesma conversa de novo: um relógio só
    renovarDigitando('t2', '5521999998888', b);
    await passar(20_000);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    pararDigitando('t2', '5521999998888');
    expect(renovandoAgora('t1', '5521999998888')).toBe(true);
    // Sem empresa ou sem telefone: não começa.
    renovarDigitando('', '5521999998888', a);
    renovarDigitando('t3', '', a);
    expect(renovandoAgora('', '5521999998888')).toBe(false);
    expect(renovandoAgora('t3', '')).toBe(false);
  });

  // Q7 (30/11/2026): na loja por QR (Evolution) a presença dura EVOLUTION_DURA_MS e a Evolution manda "pausado" no fim.
  describe('na Evolution: "digitando" do começo ao fim e "gravando" enquanto a voz sai', () => {
    it('a presença sai na hora, com a duração, e se renova um pouco DEPOIS do "pausado" da anterior até a resposta sair', async () => {
      expect(EVOLUTION_CADA_MS).toBeGreaterThan(EVOLUTION_DURA_MS); // o "pausado" atrasado não apaga a nova
      const digitando = jest.fn();
      renovarNaEvolution('t1', '5521999998888', digitando);
      expect(digitando).toHaveBeenCalledTimes(1);
      expect(digitando).toHaveBeenLastCalledWith(EVOLUTION_DURA_MS);
      await passar(EVOLUTION_CADA_MS);
      expect(digitando).toHaveBeenCalledTimes(2);
      await passar(EVOLUTION_CADA_MS);
      expect(digitando).toHaveBeenCalledTimes(3);
      pararDigitando('t1', '5521999998888');
      await passar(60_000);
      expect(digitando).toHaveBeenCalledTimes(3);
    });

    it('trocar para "gravando" espera o "pausado" do "digitando" no ar chegar; o "digitando" para na troca', async () => {
      const digitando = jest.fn();
      const gravando = jest.fn();
      renovarNaEvolution('t1', '5521999998888', digitando); // t=0: no ar até 9 s
      await passar(3_000);
      renovarNaEvolution('t1', '5521999998888', gravando); // t=3 s: a voz começa
      expect(gravando).not.toHaveBeenCalled(); // o "pausado" do digitando chega em 9 s e apagaria o "gravando"
      await passar(EVOLUTION_DURA_MS - 3_000 + 499);
      expect(gravando).not.toHaveBeenCalled();
      await passar(1);
      expect(gravando).toHaveBeenCalledTimes(1);
      await passar(EVOLUTION_CADA_MS);
      expect(gravando).toHaveBeenCalledTimes(2);
      expect(digitando).toHaveBeenCalledTimes(1); // o digitando não voltou
      // a resposta sai durante a espera de uma troca: nada mais sai
      renovarNaEvolution('t1', '5521999998888', digitando);
      pararDigitando('t1', '5521999998888');
      await passar(60_000);
      expect(digitando).toHaveBeenCalledTimes(1);
    });

    it('a próxima mensagem logo depois da resposta também espera o "pausado" anterior; depois dele, sai na hora', async () => {
      const a = jest.fn();
      renovarNaEvolution('t1', '5521999998888', a);
      pararDigitando('t1', '5521999998888'); // a resposta saiu em seguida
      await passar(2_000);
      const b = jest.fn();
      renovarNaEvolution('t1', '5521999998888', b); // o cliente escreveu de novo
      expect(b).not.toHaveBeenCalled();
      await passar(EVOLUTION_DURA_MS);
      expect(b).toHaveBeenCalledTimes(1);
      pararDigitando('t1', '5521999998888');
      await passar(EVOLUTION_DURA_MS + 1_000);
      const c = jest.fn();
      renovarNaEvolution('t1', '5521999998888', c); // já passou o "pausado": na hora
      expect(c).toHaveBeenCalledTimes(1);
    });

    it('o teto de 2,5 min também vale; a falha do indicador não derruba; sem empresa ou telefone não começa', async () => {
      const falha = jest.fn(() => {
        throw new Error('Evolution fora');
      });
      expect(() => renovarNaEvolution('t1', '5521999998888', falha)).not.toThrow();
      await passar(150_000);
      expect(renovandoAgora('t1', '5521999998888')).toBe(false);
      const n = falha.mock.calls.length;
      await passar(60_000);
      expect(falha).toHaveBeenCalledTimes(n);
      const x = jest.fn();
      renovarNaEvolution('', '5521999998888', x);
      renovarNaEvolution('t3', '', x);
      expect(x).not.toHaveBeenCalled();
    });
  });
});
