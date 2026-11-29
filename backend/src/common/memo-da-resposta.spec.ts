import { comMemoDaResposta, lembrado, memoAtivo } from './memo-da-resposta';

// A4 do atendente no Regem: o cardápio montado UMA vez por resposta do atendente — e nada muda fora dela.

describe('a memória de uma resposta', () => {
  it('fora de uma resposta do atendente, monta toda vez (o cardápio público, as telas e o n8n ficam como eram)', async () => {
    let montagens = 0;
    const montar = async () => ({ n: ++montagens });
    expect(memoAtivo()).toBe(false);
    await lembrado('menu:t', montar);
    await lembrado('menu:t', montar);
    expect(montagens).toBe(2);
  });

  it('dentro, a 2ª consulta da mesma chave reaproveita — também pedida ao mesmo tempo — e outra chave monta à parte', async () => {
    let montagens = 0;
    const montar = async () => {
      montagens++;
      await new Promise((r) => setTimeout(r, 5));
      return { produtos: [{ nome: 'X-Bacon' }] };
    };
    await comMemoDaResposta(async () => {
      expect(memoAtivo()).toBe(true);
      await Promise.all([lembrado('menu:a', montar), lembrado('menu:a', montar)]);
      await lembrado('menu:a', montar);
      await lembrado('menu:b', montar);
    });
    expect(montagens).toBe(2);
  });

  it('cada leitura recebe a sua cópia: quem mexe no objeto não muda o que a próxima vê', async () => {
    await comMemoDaResposta(async () => {
      const a: any = await lembrado('menu:t', async () => ({ produtos: [{ nome: 'X-Bacon' }] }));
      a.produtos.push({ nome: 'intruso' });
      a.produtos[0].nome = 'mudado';
      const b: any = await lembrado('menu:t', async () => ({ produtos: [] }));
      expect(b.produtos).toEqual([{ nome: 'X-Bacon' }]);
    });
  });

  it('a montagem que falha não fica guardada (a próxima tenta de novo)', async () => {
    let vez = 0;
    await comMemoDaResposta(async () => {
      await expect(
        lembrado('menu:t', async () => {
          vez++;
          throw new Error('banco caiu');
        }),
      ).rejects.toThrow('banco caiu');
      await new Promise((r) => setImmediate(r));
      expect(await lembrado('menu:t', async () => ({ ok: ++vez }))).toEqual({ ok: 2 });
    });
  });

  it('duas respostas ao mesmo tempo (dois clientes) não dividem a memória', async () => {
    const vistos: string[] = [];
    await Promise.all(
      ['loja-1', 'loja-2'].map((loja) =>
        comMemoDaResposta(async () => {
          await new Promise((r) => setTimeout(r, loja === 'loja-1' ? 10 : 1));
          vistos.push(String((await lembrado('menu:x', async () => ({ loja }))).loja));
        }),
      ),
    );
    expect(vistos.sort()).toEqual(['loja-1', 'loja-2']);
  });
});
