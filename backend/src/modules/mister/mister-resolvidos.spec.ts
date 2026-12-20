import { trilhaDoAviso } from './mister-avisos-historico.service';
import { ESPERA_O_RESUMO, RESOLVIDOS_NA_LISTA, blocoDosResolvidos } from './mister-resolvidos';

// AG2, passo 2 (D-AG-41): o "Resolvido" vira uma linha no resumo. O SQL e o caminho inteiro (a rotina, o toque no convite, o
// envio que falha) estão em `mister-pg.teste-spec.ts`.
describe('o que se resolveu, no resumo', () => {
  it('sem nada resolvido, o resumo não ganha bloco', () => {
    expect(blocoDosResolvidos([])).toBeNull();
    expect(blocoDosResolvidos([{ titulo: '   ', minutos: 5 }])).toBeNull();
  });

  it('uma linha por aviso, com quanto durou', () => {
    expect(
      blocoDosResolvidos([
        { titulo: 'Loja Centro · impressora Cozinha parada', minutos: 6 },
        { titulo: 'Loja Norte ·\n caixa aberto há 26 h', minutos: 125 },
      ]),
    ).toBe('✅ *Resolvido desde o último resumo*\n• Loja Centro · impressora Cozinha parada (durou 6 min)\n• Loja Norte · caixa aberto há 26 h (durou 2 h 05 min)');
  });

  it('o mesmo aviso que voltou vira uma linha só, com as vezes e o tempo somado', () => {
    expect(
      blocoDosResolvidos([
        { titulo: 'Impressora parada', minutos: 6 },
        { titulo: 'Impressora parada', minutos: 70 },
        { titulo: 'Impressora parada', minutos: 0 }, // menos de um minuto conta como 1
      ]),
    ).toBe('✅ *Resolvido desde o último resumo*\n• Impressora parada (3 vezes, 1 h 17 min ao todo)');
  });

  it('mostra só os primeiros e conta o resto', () => {
    const muitos = Array.from({ length: RESOLVIDOS_NA_LISTA + 3 }, (_, i) => ({ titulo: `Aviso ${i + 1}`, minutos: 5 }));
    const linhas = blocoDosResolvidos(muitos)!.split('\n');
    expect(linhas).toHaveLength(RESOLVIDOS_NA_LISTA + 2);
    expect(linhas.at(-2)).toBe(`• Aviso ${RESOLVIDOS_NA_LISTA} (durou 5 min)`);
    expect(linhas.at(-1)).toBe('• e mais 3');
  });

  it('o Histórico conta os dois passos: a espera e a linha no resumo', () => {
    const passos = trilhaDoAviso([
      { destino: 'gerente', fase: 'resolveu', em: '2026-12-20T10:00:00.000Z', ok: false, final: '1234', motivo: ESPERA_O_RESUMO },
      { destino: 'gerente', fase: 'resolveu', em: '2026-12-21T02:30:00.000Z', ok: true, final: '1234', via: 'resumo' },
    ]);
    expect(passos.map((p) => [p.ok, p.nota])).toEqual([
      [false, 'fica para o próximo resumo da pessoa'],
      [true, 'numa linha do resumo'],
    ]);
  });
});
