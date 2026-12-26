import type { Loja } from './conciliacao.montagem';
import { escopoDe, exigirPresidente, veValores } from './conciliacao.comum';
import { lerBuscaDoPix } from './conciliacao.service';
import { CENTRO, NORTE } from './conciliacao.teste-spec';

// Quem pede e de quais lojas ele vê (CN-13), e o que se digita para achar um Pix.

const APAGADA = 'aaaaaaaa-0000-4000-8000-000000000003';
const LOJAS: Loja[] = [{ id: CENTRO, nome: 'Loja Centro', ativa: true }, { id: NORTE, nome: 'Loja Norte', ativa: true }, { id: APAGADA, nome: 'Loja de antes', ativa: false }];
const paulo = { categoria: 'presidente' as const };
const gerente = { categoria: 'gerente' as const };
const erro = (f: () => unknown): string => {
  try {
    f();
  } catch (e: any) {
    return `${e.getStatus()} ${e.getResponse().code}`;
  }
  return 'passou';
};
/** Os nomes das lojas que a pessoa enxerga, a escolhida, e se entram na conta: a Centro, a Norte e o que não tem loja. */
const resumo = (e: ReturnType<typeof escopoDe>) => [e.lojas.map((l) => l.nome), e.escolhida, [CENTRO, NORTE, null].map(e.serve)];

describe('a loja do pedido', () => {
  it('o presidente vê todas; a do seletor do alto vence a do filtro da tela', () => {
    expect(resumo(escopoDe(paulo, LOJAS, null))).toEqual([['Loja Centro', 'Loja Norte'], null, [true, true, true]]);
    expect(resumo(escopoDe(paulo, LOJAS, null, NORTE))).toEqual([['Loja Norte'], NORTE, [false, true, false]]);
    expect(resumo(escopoDe(paulo, LOJAS, CENTRO.toUpperCase(), NORTE))).toEqual([['Loja Centro'], CENTRO, [true, false, false]]);
    // A loja apagada tem os meses dela, e só aparece para quem a escolhe.
    expect(resumo(escopoDe(paulo, LOJAS, null, APAGADA))).toEqual([['Loja de antes'], APAGADA, [false, false, false]]);
  });

  it('ao gerente, só a loja dele: o filtro da tela não troca, e sem loja ele não vê a empresa', () => {
    expect(resumo(escopoDe(gerente, LOJAS, CENTRO, NORTE))).toEqual([['Loja Centro'], CENTRO, [true, false, false]]);
    expect(erro(() => escopoDe(gerente, LOJAS, null))).toBe('403 SEM_LOJA');
    expect(erro(() => escopoDe(gerente, LOJAS, null, NORTE))).toBe('403 SEM_LOJA');
    // A empresa de uma loja só: é ela.
    expect(resumo(escopoDe(gerente, LOJAS.slice(0, 1), null))).toEqual([['Loja Centro'], CENTRO, [true, false, false]]);
    expect(erro(() => escopoDe(gerente, [], null))).toBe('403 SEM_LOJA');
  });

  it('a loja de outra empresa não é achada, e a recusa não diz que ela existe', () => {
    const deFora = 'cccccccc-0000-4000-8000-000000000009';
    expect(erro(() => escopoDe(paulo, LOJAS, null, deFora))).toBe('404 LOJA_NAO_ENCONTRADA');
    expect(erro(() => escopoDe(gerente, LOJAS, deFora))).toBe('403 SEM_LOJA');
  });
});

describe('quem vê o quê', () => {
  it('a conciliação é só do presidente, mesmo com "Ver valores em R$"', () => {
    expect(erro(() => exigirPresidente(paulo))).toBe('passou');
    for (const categoria of ['gerente', 'supervisao', 'execucao', 'suporte', 'distribuicao'] as any[]) expect([categoria, erro(() => exigirPresidente({ categoria }))]).toEqual([categoria, '403 SO_PRESIDENTE']);
  });

  it('a taxa e os reais: o presidente sempre; os outros, só com a permissão ligada', () => {
    expect([paulo, gerente, { ...gerente, permissoes: { ver_financeiro: true } }, { ...gerente, permissoes: { ver_financeiro: false } }, { ...gerente, permissoes: {} }].map((u: any) => veValores(u))).toEqual([true, false, true, false, false]);
  });
});

it.each<[string, { numero: string | null; centavos: number | null } | null]>([
  ['#1187', { numero: '1187', centavos: null }],
  ['1187', { numero: '1187', centavos: 118_700 }], // pode ser o número ou o valor: procura os dois
  ['86,50', { numero: null, centavos: 8_650 }],
  ['86,5', { numero: null, centavos: 8_650 }],
  ['R$ 86.50', { numero: null, centavos: 8_650 }],
  ['1.187,00', { numero: null, centavos: 118_700 }],
  ['1.187', { numero: null, centavos: 118_700 }],
  ['A-204', { numero: 'A-204', centavos: null }],
  ["1' or '1'='1", null],
  ['uma busca comprida demais para ser número', null],
  ['', null],
])('a busca do Pix entende "%s"', (texto, lido) => {
  expect(lerBuscaDoPix(texto)).toEqual(lido);
});
