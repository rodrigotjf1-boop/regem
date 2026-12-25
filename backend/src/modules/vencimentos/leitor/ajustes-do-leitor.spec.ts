import { lerMudancaDosAjustes } from './ajustes-do-leitor';
import { fraseDoConsumo } from './consumo';

// Os ajustes da leitura no valor exato de uma das opções (só o que veio muda), e a frase do consumo como a tela a mostra.

const recusa = (dto: unknown): { status?: number; code?: string; message?: string } => {
  try {
    lerMudancaDosAjustes(dto);
  } catch (e: any) {
    return { status: e.getStatus?.(), ...(e.getResponse?.() ?? { message: String(e) }) };
  }
  return {};
};

describe('os ajustes que a tela mudou', () => {
  it('só o que veio, e cada opção como a tela a oferece', () => {
    expect(lerMudancaDosAjustes({})).toEqual({});
    expect(lerMudancaDosAjustes({ precoAcima: 0 })).toEqual({ precoAcima: 0 });
    expect(lerMudancaDosAjustes({ consumoAcima: null })).toEqual({ consumoAcima: null });
    const tudo = { lerInteiro: false, precoAcima: 5, avisoAluguelMeses: 13, avisoSeguroDias: 30, consumoAcima: 25, gerenteManda: false };
    expect(lerMudancaDosAjustes(tudo)).toEqual(tudo);
  });

  it('o valor que não é uma das opções e o ajuste que não existe são recusados', () => {
    for (const [dto, rotulo] of [
      [{ precoAcima: 7 }, 'Mostrar o preço antes de ler'],
      [{ precoAcima: '10' }, 'Mostrar o preço antes de ler'],
      [{ precoAcima: null }, 'Mostrar o preço antes de ler'],
      [{ avisoAluguelMeses: 12 }, 'Renovação do aluguel'],
      [{ avisoSeguroDias: 45 }, 'Renovação do seguro'],
      [{ consumoAcima: 0 }, 'Consumo fora do normal'],
      [{ consumoAcima: false }, 'Consumo fora do normal'],
    ] as const)
      expect([dto, recusa(dto)]).toEqual([dto, expect.objectContaining({ status: 400, code: 'LEITOR_AJUSTE_INVALIDO', message: `${rotulo}: escolha uma das opções.` })]);
    for (const dto of [{ lerInteiro: 'não' }, { gerenteManda: 1 }, { lerInteiro: null }, { tetoDoDia: 9 }, [], 'x']) expect([dto, recusa(dto).status]).toEqual([dto, 400]);
    // "false" escrito é desligado, nunca ligado (V15).
    expect(lerMudancaDosAjustes({ lerInteiro: 'false' })).toEqual({ lerInteiro: false });
  });
});

describe('a frase do consumo', () => {
  const de = (mudou: number | null, venda: number | null = null) => fraseDoConsumo({ mes: '2026-12-01' }, { mes: '2025-12-01', media: null }, mudou, venda);

  it('por dia, contra o mesmo mês do ano anterior, com a venda ao lado quando há', () => {
    expect(de(19, 4)).toBe('Dezembro de 2026 gastou 19% a mais por dia que dezembro de 2025. A venda subiu 4%.');
    expect(de(19)).toBe('Dezembro de 2026 gastou 19% a mais por dia que dezembro de 2025.');
    expect(de(-8, -3)).toBe('Dezembro de 2026 gastou 8% a menos por dia que dezembro de 2025. A venda caiu 3%.');
    expect(de(0, 0)).toBe('Dezembro de 2026 gastou o mesmo por dia que dezembro de 2025. A venda ficou igual.');
  });

  it('sem o ano anterior, contra a média dos meses de perto', () => {
    expect(fraseDoConsumo({ mes: '2026-12-01' }, { mes: '2026-08-01', media: 4 }, 22, null)).toBe('Dezembro de 2026 gastou 22% a mais por dia que a média de 4 meses anteriores.');
  });

  it('sem nenhum dos dois não há o que comparar', () => {
    expect(de(null)).toBeNull();
    expect(fraseDoConsumo({ mes: '2026-12-01' }, null, 19, 4)).toBeNull();
  });
});
