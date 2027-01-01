import { algumSemNome, ehDoCaixa, semNomeNaHora, semNomeNoTurno } from './mister-sem-nome';

// OL-1: de um turno em que o caixa fugiu do comum, o nome de quem estava nele não chega à IA. As consultas que usam isto se provam com o banco em
// `pecas/camera-no-mister-pg.teste-spec.ts`.

const as = (quando: string): number => Date.parse(quando);
const SABADO = { id: 't1', de: as('2027-07-10T20:00:00Z'), ate: as('2027-07-11T05:10:00Z') };

describe('quem estava no caixa', () => {
  it('sem saber quais são os turnos, nenhum nome sai; sem nenhum turno assim, tudo sai como antes', () => {
    expect([semNomeNoTurno(null, 't9'), semNomeNaHora(null, '2027-01-01T00:00:00Z'), algumSemNome(null, '2027-01-01', '2027-01-01')]).toEqual([true, true, true]);
    expect([semNomeNoTurno([], 't1'), semNomeNaHora([], null), algumSemNome([], '2027-07-10', '2027-07-10')]).toEqual([false, false, false]);
  });

  it('vale do abrir ao fechar, também depois da meia-noite; o que não tem hora não prova que ficou de fora', () => {
    const t = [SABADO];
    expect([semNomeNoTurno(t, 't1'), semNomeNoTurno(t, 't2')]).toEqual([true, false]);
    expect(['2027-07-10T19:59:59Z', '2027-07-10T20:00:00Z', '2027-07-11T02:46:00Z', '2027-07-11T05:10:00Z', '2027-07-11T05:10:01Z', null, 'sem hora'].map((x) => semNomeNaHora(t, x))).toEqual([false, true, true, true, false, true, true]);
    expect(semNomeNaHora(t, new Date(SABADO.de))).toBe(true);
  });

  it('o período encosta no turno com um dia de folga de cada lado: o turno passa da meia-noite, e cada loja tem o seu fuso', () => {
    const t = [SABADO];
    expect([['2027-07-08', '2027-07-08'], ['2027-07-09', '2027-07-09'], ['2027-07-10', '2027-07-10'], ['2027-07-01', '2027-07-31'], ['2027-07-12', '2027-07-12'], ['2027-07-13', '2027-07-14']].map(([de, ate]) => algumSemNome(t, de, ate)))
      .toEqual([false, true, true, true, true, false]);
  });

  it('o que é do caixa, na auditoria: cancelar, tirar dinheiro, dar desconto, reabrir; o preço e o estoque, não', () => {
    for (const acao of ['cancelar_comanda', 'sangria', 'suprimento', 'item_removido', 'desconto_aplicado', 'estorno_pix', 'fechar_turno', 'reabrir_pedido']) expect([acao, ehDoCaixa(acao)]).toEqual([acao, true]);
    for (const acao of ['mudou_preco_canal', 'ajustou_estoque', 'ficha_editada', null]) expect([acao, ehDoCaixa(acao)]).toEqual([acao, false]);
    expect(ehDoCaixa('outra_coisa', 'caixa')).toBe(true);
  });
});
