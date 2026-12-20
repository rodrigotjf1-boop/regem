import { HORAS_DO_TETO, TETO_DO_ATENDENTE, motivoDoTeto } from './teto-do-atendente';

// O teto do que o atendente faz sozinho com dinheiro e nota (AG5; Q12). A contagem contra o banco está em
// `robo-mudanca-pg.spec.ts` ("o teto do atendente").
describe('motivoDoTeto', () => {
  const { cliente, loja } = TETO_DO_ATENDENTE.devolucoes;

  it('abaixo do limite: o atendente segue', () => {
    expect(motivoDoTeto('devolucoes', { cliente: 0, loja: 0 })).toBeNull();
    expect(motivoDoTeto('devolucoes', { cliente: cliente - 1, loja: loja - 1 })).toBeNull();
    expect(motivoDoTeto('trocasDeNota', { cliente: 1, loja: 1 })).toBeNull();
  });

  it('no limite do cliente: a próxima é com a equipe, com a conta', () => {
    expect(motivoDoTeto('devolucoes', { cliente, loja: cliente })).toBe(
      'o atendente já fez 2 devoluções no Pix para este cliente em 24 horas, o limite dele: a próxima é com a equipe',
    );
  });

  it('no limite da loja, com clientes diferentes', () => {
    expect(motivoDoTeto('devolucoes', { cliente: 0, loja })).toBe(
      'o atendente já fez 10 devoluções no Pix na loja em 24 horas, o limite dele: a próxima é com a equipe',
    );
    expect(motivoDoTeto('trocasDeNota', { cliente: 0, loja: TETO_DO_ATENDENTE.trocasDeNota.loja })).toContain('10 trocas de nota na loja');
  });

  it('o limite do cliente nunca passa do da loja, e a janela é de 24 horas', () => {
    for (const t of Object.values(TETO_DO_ATENDENTE)) {
      expect(t.cliente).toBeGreaterThan(0);
      expect(t.cliente).toBeLessThanOrEqual(t.loja);
    }
    expect(HORAS_DO_TETO).toBe(24);
  });
});
