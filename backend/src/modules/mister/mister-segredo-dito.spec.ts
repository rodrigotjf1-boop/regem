import { INSTRUCOES_DO_MISTER } from './mister-agente.regras';
import { esconderSegredoDito, SEGREDO_ESCONDIDO, soUmNumeroDePin } from './mister-segredo-dito';

// ERR-1853: o PIN ou a senha escritos na conversa saem antes de gravar. O caminho inteiro (a fila, o banco e a memória) está em
// `mister-pg.teste-spec.ts`.

describe('o PIN e a senha escritos na conversa', () => {
  it.each([
    ['meu pin é 2580, usa ele daqui pra frente', 'meu pin é ••••, usa ele daqui pra frente'],
    ['Meu PIN e 2580', 'Meu PIN e ••••'],
    ['pin: 2580', 'pin: ••••'],
    ['pin 2580', 'pin ••••'],
    ['pode autorizar com o pin 258036', 'pode autorizar com o pin ••••'],
    ['meu pin novo de aprovação é o 25803691 tá', 'meu pin novo de aprovação é o •••• tá'],
    ['meu pin é 2 5 8 0', 'meu pin é ••••'],
    ['a senha do gerente é 123456', 'a senha do gerente é ••••'],
    ['minha senha 123456', 'minha senha ••••'],
    ['minha senha é Loja@2026, entra lá', 'minha senha é ••••, entra lá'],
    ['a senha do wi-fi é "casa1234"', 'a senha do wi-fi é "••••"'],
    ['2580 é o meu pin', '•••• é o meu pin'],
    ['123456 é a senha do gerente', '•••• é a senha do gerente'],
    ['⟦áudio⟧ meu pin é 2580 e quero ver a venda', '⟦áudio⟧ meu pin é •••• e quero ver a venda'],
    ['oi\nmeu pin é 2580\ne o pin dela é 3691', 'oi\nmeu pin é ••••\ne o pin dela é ••••'],
  ])('esconde: %s', (dito, esperado) => {
    expect(esconderSegredoDito(dito)).toBe(esperado);
  });

  it.each([
    'quanto vendi hoje?',
    'cadê o pedido 4821?',
    'onde está a senha 4821?',
    'a senha do pedido é 4821, já saiu?',
    'a senha da cozinha é 1204',
    '1204 é a senha do pedido',
    'a senha é D12',
    'o pin não funcionou no pedido 4821',
    'qual o pin do gerente? vendi 1500 hoje',
    'esqueci a senha do sistema',
    'lança 4821 reais pro fornecedor',
    'o pino da máquina custou 1200',
    'como troco meu pin?',
  ])('não mexe: %s', (dito) => {
    expect(esconderSegredoDito(dito)).toBe(dito);
  });

  it('vazio e nulo não quebram; esconder de novo não muda', () => {
    expect(esconderSegredoDito(null)).toBe('');
    expect(esconderSegredoDito(undefined)).toBe('');
    const uma = esconderSegredoDito('meu pin é 2580');
    expect(esconderSegredoDito(uma)).toBe(uma);
  });

  it('texto longo e repetido termina logo (a regra não pode travar a entrada)', () => {
    const antes = Date.now();
    esconderSegredoDito('senha '.repeat(3000));
    esconderSegredoDito(`pin ${'a '.repeat(5000)}`);
    esconderSegredoDito('1 '.repeat(5000));
    expect(Date.now() - antes).toBeLessThan(2000);
  });

  it('só um número do tamanho de um PIN', () => {
    for (const t of ['2580', ' 258036 ', '2 5 8 0', '25803691.']) expect(soUmNumeroDePin(t)).toBe(true);
    for (const t of ['258', '123456789', '#4821', '4821 reais', 'D12', '', null]) expect(soUmNumeroDePin(t)).toBe(false);
  });

  it('a instrução diz o que é o escondido e proíbe repetir', () => {
    expect(INSTRUCOES_DO_MISTER).toContain(SEGREDO_ESCONDIDO);
    expect(INSTRUCOES_DO_MISTER).toMatch(/nunca escreva o número de volta/i);
  });
});
