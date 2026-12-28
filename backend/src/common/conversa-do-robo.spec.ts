import { assinarConversa, chaveDoAssunto, lerConversa, VALIDADE_DA_CONVERSA_MS } from './conversa-do-robo';

// A ficha da conversa (Fase 5, F3): só o Regem assina; a loja e o telefone vêm dela; vence em 12 h; mexeu, não vale.
describe('ficha da conversa do robô', () => {
  const antes = process.env.BOT_RESOLVER_SECRET;
  const T = '11111111-2222-3333-4444-555555555555';
  beforeEach(() => {
    process.env.BOT_RESOLVER_SECRET = 'senha-do-robo';
  });
  afterAll(() => {
    if (antes === undefined) delete process.env.BOT_RESOLVER_SECRET;
    else process.env.BOT_RESOLVER_SECRET = antes;
  });

  it('assina e lê: a loja, o telefone e a chave (com/sem 55 e nono dígito)', () => {
    const f = assinarConversa(T, '552187654321')!;
    expect(lerConversa(f)).toEqual({ tenantId: T, telefone: '552187654321', chave: '21987654321' });
  });

  it('vence em 12 h', () => {
    const agora = Date.now();
    const f = assinarConversa(T, '5521987654321', agora)!;
    expect(lerConversa(f, agora + VALIDADE_DA_CONVERSA_MS - 1000)).not.toBeNull();
    expect(lerConversa(f, agora + VALIDADE_DA_CONVERSA_MS + 1)).toBeNull();
  });

  it('ficha mexida (outro telefone no corpo, assinatura trocada, pedaço a mais) não vale', () => {
    const f = assinarConversa(T, '5521987654321')!;
    const [corpo, assinatura] = f.split('.');
    const outroCorpo = Buffer.from(JSON.stringify({ t: T, f: '5521911112222', e: Date.now() + 60_000 })).toString('base64url');
    expect(lerConversa(`${outroCorpo}.${assinatura}`)).toBeNull();
    expect(lerConversa(`${corpo}.${assinatura.slice(0, -2)}xx`)).toBeNull();
    expect(lerConversa(`${f}.extra`)).toBeNull();
    expect(lerConversa('')).toBeNull();
    expect(lerConversa(undefined)).toBeNull();
  });

  it('com outra senha do robô a ficha não confere; sem senha, nada se assina nem se lê', () => {
    const f = assinarConversa(T, '5521987654321')!;
    process.env.BOT_RESOLVER_SECRET = 'outra';
    expect(lerConversa(f)).toBeNull();
    delete process.env.BOT_RESOLVER_SECRET;
    expect(assinarConversa(T, '5521987654321')).toBeNull();
    expect(lerConversa(f)).toBeNull();
  });

  // O pedido sobre os dados pela conversa (fase CD4): repetir o pedido não faz dois.
  describe('a chave do assunto', () => {
    const conversa = (telefone: string, tenantId = T) => lerConversa(assinarConversa(tenantId, telefone))!;

    it('é um uuid, e a mesma conversa com o mesmo assunto dá sempre o mesmo, com ou sem o 55 e o nono dígito', () => {
      const uma = chaveDoAssunto(conversa('5521987654321'), 'dados', 'apagar', 0);
      expect(uma).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      expect(chaveDoAssunto(conversa('552187654321'), 'dados', 'apagar', 0)).toBe(uma);
      expect(chaveDoAssunto(conversa('21987654321'), 'dados', 'apagar', 0)).toBe(uma);
    });

    it('muda com o assunto, a vez, o telefone e a empresa', () => {
      const c = conversa('5521987654321');
      const chaves = [
        chaveDoAssunto(c, 'dados', 'apagar', 0),
        chaveDoAssunto(c, 'dados', 'apagar', 1),
        chaveDoAssunto(c, 'dados', 'copia', 0),
        chaveDoAssunto(conversa('5521987654322'), 'dados', 'apagar', 0),
        chaveDoAssunto(conversa('5521987654321', '99999999-2222-3333-4444-555555555555'), 'dados', 'apagar', 0),
      ];
      expect(new Set(chaves).size).toBe(chaves.length);
    });

    it('leva a senha do robô: com outra senha é outra chave, e sem senha não há chave', () => {
      const c = conversa('5521987654321');
      const uma = chaveDoAssunto(c, 'dados', 'apagar', 0);
      process.env.BOT_RESOLVER_SECRET = 'outra';
      expect(chaveDoAssunto(c, 'dados', 'apagar', 0)).not.toBe(uma);
      delete process.env.BOT_RESOLVER_SECRET;
      expect(chaveDoAssunto(c, 'dados', 'apagar', 0)).toBeNull();
    });
  });
});
