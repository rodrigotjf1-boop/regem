import {
  apagarVitrineEBeneficiosDaAvaliacao,
  cadastrarHistoricoDeVendasDaAvaliacao,
  cadastrarVitrineEBeneficiosDaAvaliacao,
  garantirChatDaAvaliacao,
  garantirEmpresaDeAvaliacao,
} from './empresa-de-avaliacao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O IMPASSE NA PREPARAÇÃO DA EMPRESA DE AVALIAÇÃO (ERR-1802, V93). Um banco de mentira: cada transação roda o corpo com um `tx`
// próprio e conta as instruções; na PRIMEIRA transação, a instrução de número `caiNa` cai com o código dado — como o Postgres faz
// no impasse, a transação inteira volta e nada dela vale. A seguinte começa do zero.
function bancoQueCai(caiNa: number, codigo: string) {
  const transacoes: number[] = []; // quantas instruções cada transação rodou, na ordem
  const db: any = {
    execute: jest.fn(async () => ({ rows: [] })),
    transaction: jest.fn(async (corpo: (tx: any) => Promise<unknown>) => {
      const vez = transacoes.push(0) - 1;
      const tx = {
        execute: jest.fn(async () => {
          transacoes[vez]++;
          if (vez === 0 && transacoes[vez] === caiNa) throw Object.assign(new Error('deadlock detected'), { code: codigo });
          return { rows: [] };
        }),
      };
      return corpo(tx);
    }),
  };
  return { db, transacoes };
}

describe('empresa de avaliação: a transação derrubada num impasse repete (ERR-1802)', () => {
  it('o chat da avaliação: a 1ª cai no insert da chat_ponte (a 3ª instrução) e a 2ª vai inteira', async () => {
    const { db, transacoes } = bancoQueCai(3, '40P01');
    await garantirChatDaAvaliacao(db);
    expect(transacoes).toEqual([3, 3]);
  });

  it('a empresa: o cadastro repete inteiro e o chat (a transação seguinte) roda uma vez', async () => {
    const { db, transacoes } = bancoQueCai(1, '40P01');
    await garantirEmpresaDeAvaliacao(db);
    expect(transacoes).toHaveLength(3);
    expect(transacoes[0]).toBe(1);
    expect(transacoes[1]).toBeGreaterThan(10); // o cadastro inteiro: empresa, loja, categorias, produtos, cardápio…
    expect(transacoes[2]).toBe(3); // o chat
  });

  it.each([
    ['a vitrine e os benefícios', cadastrarVitrineEBeneficiosDaAvaliacao],
    ['a limpeza da vitrine e dos benefícios', apagarVitrineEBeneficiosDaAvaliacao],
    ['o histórico de vendas', cadastrarHistoricoDeVendasDaAvaliacao],
  ])('%s: a falha de serialização (40001) também repete', async (_nome, preparar) => {
    const { db, transacoes } = bancoQueCai(1, '40001');
    await preparar(db);
    expect(transacoes).toHaveLength(2);
    expect(transacoes[0]).toBe(1);
    expect(transacoes[1]).toBeGreaterThan(0);
  });

  it('o erro que não é impasse sobe na hora, sem repetir', async () => {
    const { db, transacoes } = bancoQueCai(3, '23505');
    await expect(garantirChatDaAvaliacao(db)).rejects.toMatchObject({ code: '23505' });
    expect(transacoes).toEqual([3]);
  });
});
