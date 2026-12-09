import {
  IDADE_MAXIMA_DA_HORA_MS,
  PISO,
  PISO_DO_IMPACIENTE,
  esperaDoPiso,
  esperarOPiso,
  horaDaMensagem,
  pisoDaResposta,
  trocarDormirDoPiso,
} from './piso-da-resposta';

// O PISO "NUNCA INSTANTÂNEO" (Q7 do `docs/plano-atendente-qualidade.md`, o dono — 09/12/2026): o tempo mínimo pelo tamanho da
// resposta, contado da mensagem do cliente, menor com o impaciente, e nada quando a hora da mensagem não serve.

const AGORA = Date.parse('2026-12-09T22:00:00.000Z');
const SEG = Math.floor(AGORA / 1000);
const letras = (n: number) => 'a'.repeat(n);

afterEach(() => {
  delete process.env.ATENDENTE_PISO;
  trocarDormirDoPiso(null);
});

describe('pisoDaResposta — 2,5 s + 35 ms por letra, até 10 s; o impaciente 1,5 s + 10 ms, até 4 s', () => {
  it('cresce com o tamanho e para no teto', () => {
    expect(pisoDaResposta(letras(40), false)).toBe(3_900);
    expect(pisoDaResposta(letras(100), false)).toBe(6_000);
    expect(pisoDaResposta(letras(173), false)).toBe(8_555); // a mediana medida na produção (09/12)
    expect(pisoDaResposta(letras(328), false)).toBe(PISO.tetoMs); // o p90
    expect(pisoDaResposta('', false)).toBe(PISO.baseMs);
  });

  it('o impaciente recebe a resposta curta mais cedo', () => {
    expect(pisoDaResposta(letras(120), true)).toBe(2_700);
    expect(pisoDaResposta(letras(1_000), true)).toBe(PISO_DO_IMPACIENTE.tetoMs);
    expect(pisoDaResposta(letras(120), true)).toBeLessThan(pisoDaResposta(letras(120), false));
  });

  it('o emoji conta como uma letra e os espaços das pontas não contam', () => {
    expect(pisoDaResposta('  😊😊  ', false)).toBe(PISO.baseMs + 2 * PISO.porLetraMs);
  });
});

describe('horaDaMensagem — segundos da Meta e da Evolution, ms aceito, o resto é null', () => {
  it.each([
    [SEG, SEG * 1000],
    [String(SEG), SEG * 1000],
    [AGORA, AGORA],
  ])('%p → %p', (v, esperado) => expect(horaDaMensagem(v)).toBe(esperado));

  it.each([[0], [null], [undefined], [''], ['abc'], [-5], [{ low: 1, high: 0 }]])('%p → null', (v) => expect(horaDaMensagem(v)).toBeNull());
});

describe('esperaDoPiso — só o que falta, contado da mensagem do cliente', () => {
  it('a resposta que ficou pronta cedo espera o que falta do piso', () => {
    // a mensagem chegou há 3 s (a junção) e a resposta tem 100 letras (piso de 6 s): faltam 3 s
    expect(esperaDoPiso({ texto: letras(100), impaciente: false, timestamp: SEG - 3, agoraMs: AGORA })).toBe(3_000);
  });

  it('a resposta que já passou do piso sai na hora', () => {
    expect(esperaDoPiso({ texto: letras(40), impaciente: false, timestamp: SEG - 8, agoraMs: AGORA })).toBe(0);
  });

  it('o impaciente espera menos que os outros com a mesma resposta', () => {
    const normal = esperaDoPiso({ texto: letras(120), impaciente: false, timestamp: SEG - 1, agoraMs: AGORA });
    const impaciente = esperaDoPiso({ texto: letras(120), impaciente: true, timestamp: SEG - 1, agoraMs: AGORA });
    // 120 letras, a mensagem há 1 s: piso de 6,7 s (falta 5,7) × 2,7 s do impaciente (falta 1,7)
    expect(normal).toBe(5_700);
    expect(impaciente).toBe(1_700);
  });

  it('sem a hora da mensagem, nenhum piso (a resposta sai como antes)', () => {
    expect(esperaDoPiso({ texto: letras(100), impaciente: false, timestamp: undefined, agoraMs: AGORA })).toBe(0);
    expect(esperaDoPiso({ texto: letras(100), impaciente: false, timestamp: 0, agoraMs: AGORA })).toBe(0);
  });

  it('a hora velha (a resposta retomada depois de um reinício) não segura nada', () => {
    const velha = Math.floor((AGORA - IDADE_MAXIMA_DA_HORA_MS - 1_000) / 1000);
    expect(esperaDoPiso({ texto: letras(100), impaciente: false, timestamp: velha, agoraMs: AGORA })).toBe(0);
  });

  it('a hora no futuro além de 5 s (relógio de fora adiantado) não segura nada; até 5 s, nunca passa do teto', () => {
    expect(esperaDoPiso({ texto: letras(500), impaciente: false, timestamp: SEG + 60, agoraMs: AGORA })).toBe(0);
    expect(esperaDoPiso({ texto: letras(500), impaciente: false, timestamp: SEG + 4, agoraMs: AGORA })).toBe(PISO.tetoMs);
  });

  it('ATENDENTE_PISO=0 desliga; vazia ou outro valor, ligado', () => {
    process.env.ATENDENTE_PISO = '0';
    expect(esperaDoPiso({ texto: letras(100), impaciente: false, timestamp: SEG, agoraMs: AGORA })).toBe(0);
    process.env.ATENDENTE_PISO = '';
    expect(esperaDoPiso({ texto: letras(100), impaciente: false, timestamp: SEG, agoraMs: AGORA })).toBe(6_000);
    process.env.ATENDENTE_PISO = '1';
    expect(esperaDoPiso({ texto: letras(100), impaciente: false, timestamp: SEG, agoraMs: AGORA })).toBe(6_000);
  });
});

describe('esperarOPiso — espera e devolve quanto esperou, sem lançar', () => {
  it('chama a espera com o que falta e devolve o mesmo valor', async () => {
    const esperas: number[] = [];
    trocarDormirDoPiso(async (ms) => void esperas.push(ms));
    const ms = await esperarOPiso({ texto: letras(100), impaciente: false, timestamp: SEG - 3, agoraMs: AGORA });
    expect(esperas).toEqual([3_000]);
    expect(ms).toBe(3_000);
  });

  it('nada a esperar: não chama a espera', async () => {
    const esperas: number[] = [];
    trocarDormirDoPiso(async (ms) => void esperas.push(ms));
    expect(await esperarOPiso({ texto: letras(10), impaciente: false, timestamp: undefined, agoraMs: AGORA })).toBe(0);
    expect(esperas).toEqual([]);
  });

  it('a espera que falha não derruba a resposta', async () => {
    trocarDormirDoPiso(async () => {
      throw new Error('relógio quebrou');
    });
    await expect(esperarOPiso({ texto: letras(100), impaciente: false, timestamp: SEG - 3, agoraMs: AGORA })).resolves.toBe(3_000);
  });
});
