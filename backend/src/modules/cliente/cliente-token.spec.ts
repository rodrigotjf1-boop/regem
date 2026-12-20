import { assinarCliente, verificarCliente } from './cliente-token';

describe('token do cliente do cardápio', () => {
  const antes = process.env.JWT_SECRET;
  beforeAll(() => {
    process.env.JWT_SECRET = 'segredo-de-teste-com-mais-de-16';
  });
  afterAll(() => {
    if (antes === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = antes;
  });

  it('o token assinado aqui volta com o cliente e a empresa', () => {
    expect(verificarCliente(assinarCliente('cli-1', 'emp-1'))).toEqual({ cli: 'cli-1', tenant: 'emp-1' });
  });

  it('assinatura trocada, cortada ou de outro conteúdo não vale', () => {
    const [payload, sig] = assinarCliente('cli-1', 'emp-1').split('.');
    const [outro] = assinarCliente('cli-2', 'emp-1').split('.');
    const trocada = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
    expect(verificarCliente(`${payload}.${trocada}`)).toBeNull();
    expect(verificarCliente(`${payload}.${sig.slice(0, -1)}`)).toBeNull();
    expect(verificarCliente(`${outro}.${sig}`)).toBeNull();
    expect(verificarCliente(`${payload}.`)).toBeNull();
  });

  it('o que não é texto é "sem sessão", nunca erro (o parâmetro repetido na URL chega como lista)', () => {
    const t = assinarCliente('cli-1', 'emp-1');
    for (const v of [[t, t], [t, 'x.y'], { a: t }, 12, true, null, undefined, '']) {
      expect(verificarCliente(v)).toBeNull();
    }
  });
});
