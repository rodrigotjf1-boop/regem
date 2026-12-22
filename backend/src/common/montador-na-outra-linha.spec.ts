// O montador na linha à parte: o mesmo resultado da função, a linha principal livre enquanto ele roda, o prazo por fora e a fila de
// no máximo duas montagens ao mesmo tempo.
import { montarEscala, type EntradaDoMontador } from './montador-da-escala';
import { montarNaOutraLinha } from './montador-na-outra-linha';
import { somarDias } from './data';
import type { RegraNaConferencia } from './regras-da-loja';

jest.setTimeout(120_000);

const NOITE = { horaInicio: '19:00', horaFim: '03:40', pausaInicio: '22:00', pausaFim: '23:00' };
function entrada(pessoas: number, dias: number, prazoMs = 20_000): EntradaDoMontador {
  const de = '2027-02-01';
  const ate = somarDias(de, dias - 1);
  const ids = Array.from({ length: pessoas }, (_, i) => `P${String(i).padStart(2, '0')}`);
  const minimo: RegraNaConferencia = {
    id: 'r1',
    tipo: 'minimo_do_dia',
    params: { funcaoIds: ['f'], quantidade: Math.max(1, Math.floor(pessoas / 2)), dias: [0, 1, 2, 3, 4, 5, 6], nome: null },
    forca: 'obrigatoria',
    valeDe: null,
    valeAte: null,
    situacao: 'valendo',
  };
  return {
    de,
    ate,
    janelaDe: somarDias(de, -42),
    janelaAte: somarDias(ate, 21),
    pessoas: ids.map((id) => ({ id, nome: id, jornadaTipo: '5x2', etiquetaId: `e-${id}`, funcaoId: 'f', turnoId: 'noite', domingoQuinzenal: true, menor18: false, admissaoPendente: false })),
    turnos: new Map([['noite', NOITE]]),
    fixos: [],
    regras: [minimo],
    nomes: { pessoas: new Map(ids.map((id) => [id, id])), funcoes: new Map([['f', 'Função']]), turnos: new Map() },
    fechados: new Set(['2027-02-10']),
    prazoMs,
  };
}

describe('o montador na linha à parte', () => {
  it('devolve o mesmo que a função (os mapas e conjuntos chegam inteiros), sem parar a linha principal', async () => {
    const e = entrada(8, 28);
    let voltas = 0;
    const relogio = setInterval(() => voltas++, 5);
    const r = await montarNaOutraLinha(e);
    clearInterval(relogio);
    expect(r).toEqual({ resultado: await montarEscala(e) });
    expect('resultado' in r && r.resultado.situacao).toBe('pronta');
    expect(voltas).toBeGreaterThan(5);
  });

  it('o prazo é por fora: a linha que não devolve é encerrada e a resposta é "sem tempo"', async () => {
    const antes = Date.now();
    const r = await montarNaOutraLinha(entrada(40, 90, 1), { folgaMs: 30 });
    expect(r).toEqual({ resultado: { situacao: 'sem_tempo' } });
    expect(Date.now() - antes).toBeLessThan(5_000);
  });

  it('a entrada que quebra o montador volta como erro, e a vez é devolvida', async () => {
    const e = entrada(2, 7);
    e.turnos = new Map();
    const r = await montarNaOutraLinha(e);
    expect('erro' in r && r.erro).toMatch(/fora da entrada do montador/);
    expect('resultado' in (await montarNaOutraLinha(entrada(2, 7)))).toBe(true);
  });

  it('duas ao mesmo tempo; a terceira espera, e quem espera demais desiste', async () => {
    const duas = [montarNaOutraLinha(entrada(6, 28)), montarNaOutraLinha(entrada(6, 28))];
    const impaciente = montarNaOutraLinha(entrada(6, 28), { esperaMs: 1 });
    const terceira = montarNaOutraLinha(entrada(6, 28));
    expect(await impaciente).toEqual({ resultado: { situacao: 'sem_tempo' } });
    for (const r of await Promise.all([...duas, terceira])) expect('resultado' in r && r.resultado.situacao).toBe('pronta');
  });
});
