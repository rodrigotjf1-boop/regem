import type { Area } from '../mister-areas';
import type { Resposta } from './perfil.conta';
import {
  chaveDa, conferirProposta, conferirRetrato, juntarANoite, lerANoite, materialDaNoite, pedidoDaNoite, PROPOSTAS_MAX, refazerConta, RETRATO_MAX, SAIDA_DA_NOITE, TETO_DO_PERFIL_USD, tetoDoPerfilUsd,
  type Prova, type PropostaDaNoite, type PropostaGuardada,
} from './perfil.noite';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A NOITE DO PERFIL: o que a IA lê, a conta refeita pelo código e o que entra, fica e sai.

/** Respostas numa hora: `n` vezes, em dias seguidos a partir de 01/12/2026 (uma terça). */
const r = (area: Area, sinal: string, hora: number, n = 1, dia = 1): Resposta[] =>
  Array.from({ length: n }, (_, i) => ({ area, sinais: [sinal], em: new Date(Date.UTC(2026, 11, dia + i, hora + 3)), minutos: hora * 60 + 10, diaDaSemana: (dia + i + 1) % 7 }));
// Compras: 9 aceitas entre 7h e 9h, 2 aceitas às 20h, 1 recusada às 15h.
const COMPRAS = [...r('Compras', 'aceitou', 8, 9), ...r('Compras', 'aceitou', 20, 2, 3), ...r('Compras', 'recusou', 15)];
const PROVA: Prova = { sinais: ['aceitou'], faixa: { das: 7, as: 9 }, dia: null };
const daIa = (o: Record<string, unknown> = {}) => ({
  assunto: 'Compras', sobre: 'hora', frase: 'Mostrar a lista de compras de manhã, às 8h.', sinais: ['aceitou'], contar: 'faixa', das: 7, as: 9, dia: '', vezes: 9, de: 11, ...o,
});
const confere = (o: Record<string, unknown> = {}, respostas = COMPRAS, nivel: 'presidente' | 'gerente' = 'presidente'): any => conferirProposta(daIa(o), nivel, respostas);

describe('o que a IA lê', () => {
  it('só assunto, sinal, hora, dia e quantas vezes; das ditas, o assunto e o limite, nunca a frase', () => {
    const m = materialDaNoite('presidente', COMPRAS, [{ assunto: 'Financeiro', sobre: 'limite', limiteCentavos: 100_000, ordem: 'Chamar na hora só acima de R$ 1.000,00' } as any]);
    expect(m.assuntos).toEqual([
      {
        assunto: 'Compras', respostas: 12,
        sinais: [
          { sinal: 'recusou', vezes: 1, por_hora: { 15: 1 }, por_dia: { terça: 1 } },
          { sinal: 'aceitou', vezes: 11, por_hora: { 8: 9, 20: 2 }, por_dia: { terça: 2, quarta: 2, quinta: 2, sexta: 2, sábado: 1, domingo: 1, segunda: 1 } },
        ],
      },
    ]);
    expect(m.ja_disse).toEqual([{ assunto: 'Financeiro', sobre: 'limite', limite_em_reais: 1000 }]);
    const p = pedidoDaNoite('modelo', m);
    expect(p.messages[0].content).not.toContain('Chamar');
    expect(p).toMatchObject({ recurso: 'mister_perfil', esforco: 'low', maxTokens: SAIDA_DA_NOITE });
  });
  it('o gerente não leva à IA o assunto que não é dele', () => {
    expect(materialDaNoite('gerente', r('Jurídico', 'aceitou', 8, 5), []).assuntos).toEqual([]);
  });
  it('dois toques no mesmo aviso contam por um sinal só, o que mais diz da vontade dela', () => {
    const [um] = r('Compras', 'ciente', 8);
    um.sinais.push('recusou');
    expect(materialDaNoite('presidente', [um], []).assuntos[0].sinais.map((s) => s.sinal)).toEqual(['recusou']);
  });
  it('o teto do dia: o da distribuição quando é número de verdade', () => {
    expect(['0,25', '0.5', '', 'abc', '0', '-1'].map((v) => tetoDoPerfilUsd({ MISTER_PERFIL_TETO_USD: v }))).toEqual([0.25, 0.5, ...Array(4).fill(TETO_DO_PERFIL_USD)]);
  });
});

describe('a conta refeita pelo código', () => {
  it('na faixa e no dia, contra as respostas com o mesmo sinal; no sinal sozinho, contra todas', () => {
    expect(refazerConta(COMPRAS, 'Compras', PROVA)).toEqual({ vezes: 9, de: 11, desde: '2026-12-01' });
    expect(refazerConta(COMPRAS, 'Compras', { ...PROVA, faixa: null })).toEqual({ vezes: 11, de: 12, desde: '2026-12-01' });
    const domingos = [0, 7, 14].flatMap((s) => r('Marketing', 'aceitou', 20, 1, 6 + s));
    expect(refazerConta(domingos, 'Marketing', { sinais: ['aceitou'], faixa: null, dia: 0 })).toMatchObject({ vezes: 3, de: 3 });
  });
  it('a faixa que passa da meia-noite', () => {
    const l = [...r('Estoque', 'ciente', 23, 2), ...r('Estoque', 'ciente', 0, 2)];
    expect(refazerConta(l, 'Estoque', { sinais: ['ciente'], faixa: { das: 22, as: 1 }, dia: null })).toMatchObject({ vezes: 4, de: 4 });
  });
  it('duas vezes é pouco, e menos de duas em cada três também', () => {
    expect(refazerConta(r('Compras', 'aceitou', 8, 2), 'Compras', PROVA)).toBeNull();
    expect(refazerConta([...r('Compras', 'aceitou', 8, 5), ...r('Compras', 'aceitou', 20, 3)], 'Compras', PROVA)).toBeNull();
    expect(refazerConta([...r('Compras', 'aceitou', 8, 4), ...r('Compras', 'aceitou', 20, 2)], 'Compras', PROVA)).toMatchObject({ vezes: 4, de: 6 });
  });
});

describe('a proposta da IA', () => {
  it('a que bate vale, com a chave do que se contou', () => {
    expect(confere()).toEqual({ assunto: 'Compras', sobre: 'hora', ordem: 'Mostrar a lista de compras de manhã, às 8h.', prova: PROVA, vezes: 9, de: 11, desde: '2026-12-01', chave: 'Compras|hora|faixa' });
    expect(confere({ frase: 'Mostrar a lista de compras entre 7h e 9h.' }).chave).toBeTruthy();
    expect(confere({ sobre: 'jeito', contar: 'sinal', das: -1, as: -1, vezes: 11, de: 12, frase: 'Mandar a lista já pronta para confirmar.' }).chave).toBe('Compras|jeito|sinal');
  });
  it.each([
    ['o número inventado', { vezes: 10 }, 'conta'],
    ['o total inventado', { de: 9 }, 'conta'],
    ['a faixa em que ela não respondeu', { das: 12, as: 14, vezes: 9 }, 'conta'],
    ['outro assunto, com a conta deste', { assunto: 'Estoque' }, 'conta'],
    ['o assunto que não existe', { assunto: 'Clientes' }, 'malformada'],
    ['o limite em reais, que só ela diz', { sobre: 'limite' }, 'malformada'],
    ['o sinal que não existe', { sinais: ['gostou'] }, 'malformada'],
    ['nenhum sinal', { sinais: [] }, 'malformada'],
    ['a faixa do dia inteiro', { das: 0, as: 24 }, 'malformada'],
    ['a faixa de mais de quatro horas', { das: 6, as: 11 }, 'malformada'],
    ['a hora quebrada', { das: 7.5 }, 'malformada'],
    ['a hora que não está na conta', { frase: 'Mostrar a lista de compras às 20h.' }, 'numero'],
    ['o dia que não está na conta', { frase: 'Mostrar a lista de compras na sexta, às 8h.' }, 'numero'],
    ['o período que não está na conta', { frase: 'Mostrar a lista de compras à noite.' }, 'numero'],
    ['o número que não está na conta', { frase: 'Mostrar 5 itens da lista de compras às 8h.' }, 'numero'],
    ['a autorização', { frase: 'Pode comprar o que falta sem perguntar.' }, 'texto'],
    ['o horário de silêncio', { frase: 'Não me mande nada entre 22h e 8h.', assunto: 'Compras' }, 'numero'],
    ['a saúde', { frase: 'Falar pouco de manhã, porque ela está doente.' }, 'texto'],
    ['a frase longa', { frase: 'Mostrar a lista de compras às 8h. '.repeat(8) }, 'texto'],
    ['o valor em reais', { frase: 'Mostrar às 8h o que passar de R$ 100,00.' }, 'texto'],
  ])('cai: %s', (_o, muda, erro) => {
    expect(confere(muda)).toEqual({ erro });
  });
  it('cai também o que não é objeto, e a área que o gerente não alcança', () => {
    for (const x of [null, 'x', 1, []]) expect(conferirProposta(x, 'presidente', COMPRAS)).toEqual({ erro: 'malformada' });
    expect(confere({ assunto: 'Jurídico', vezes: 9, de: 9, frase: 'Mostrar às 8h.' }, r('Jurídico', 'aceitou', 8, 9), 'gerente')).toEqual({ erro: 'malformada' });
  });
  it('o dia da semana, com o nome dele na frase', () => {
    const domingos = [0, 7, 14].flatMap((s) => r('Marketing', 'aceitou', 20, 1, 6 + s));
    const x = (frase: string) => confere({ assunto: 'Marketing', contar: 'dia', dia: 'domingo', das: -1, as: -1, vezes: 3, de: 3, frase }, domingos);
    expect(x('Falar de marketing aos domingos.').chave).toBe('Marketing|hora|dia');
    expect(x('Falar de marketing no fim de semana.').chave).toBe('Marketing|hora|dia');
    expect(x('Falar de marketing na segunda.')).toEqual({ erro: 'numero' });
    expect(x('Falar de marketing no domingo à noite.')).toEqual({ erro: 'numero' });
  });
  it('a resposta fora do formato não vale como noite feita', () => {
    expect(['', 'não sei', '{"propostas": 1}', '{"propostas": [', '[]'].map(lerANoite)).toEqual(Array(5).fill(null));
    expect(lerANoite(JSON.stringify({ propostas: Array(9).fill(daIa()), retrato: '' }))!.propostas).toHaveLength(PROPOSTAS_MAX);
  });
});

describe('o retrato', () => {
  const material = materialDaNoite('presidente', COMPRAS, []);
  it.each([
    'Você costuma responder às compras de manhã, por volta das 8h. À noite, quase não responde.',
    'Você resolve compras logo cedo e recusa pouco: foi 1 vez.',
    'Ainda há pouco o que dizer. O que você mais responde é compras.',
  ])('cabe: %s', (t) => expect(conferirRetrato(t, material)).toBe(t));
  it.each([
    ['número que ela não leu', 'Você respondeu 47 avisos de compras.'],
    ['valor em reais', 'Você olha tudo o que passa de R$ 8,00.'],
    ['saúde', 'Você responde de manhã. Parece que está com depressão.'],
    ['autorização', 'Você responde rápido. Pode comprar sem perguntar.'],
    ['vazio', '   '],
    ['longo', 'Você responde cedo. '.repeat(40)],
  ])('não cabe: %s', (_o, t) => expect(conferirRetrato(t, material)).toBeNull());
  it('o que não é texto não vira retrato, e o tamanho é o da tela', () => {
    expect([null, 1, {}].map((x) => conferirRetrato(x, material))).toEqual([null, null, null]);
    expect(RETRATO_MAX).toBe(600);
  });
});

describe('a noite de ontem e a de hoje', () => {
  const nova = (o: Partial<PropostaDaNoite> = {}): PropostaDaNoite => ({ ...(confere() as PropostaDaNoite), ...o });
  const guardada = (o: Partial<PropostaGuardada> = {}): PropostaGuardada => ({ id: 'g1', assunto: 'Compras', sobre: 'hora', ordem: nova().ordem, chave: 'Compras|hora|faixa', prova: PROVA, perguntada: false, ...o });
  const juntar = (o: Partial<Parameters<typeof juntarANoite>[0]>) => juntarANoite({ guardadas: [], novas: [], ativas: [], negadas: new Set(), respostas: COMPRAS, ...o });
  it('a mesma frase continua, com a conta de hoje e o mesmo número', () => {
    expect(juntar({ guardadas: [guardada()], novas: [nova()] })).toEqual({ continuam: [{ id: 'g1', prova: PROVA, conta: { vezes: 9, de: 11, desde: '2026-12-01' } }], saem: [], entram: [] });
  });
  it('sem a IA falar dela, a conta decide: a que se sustenta fica, a que não, sai', () => {
    expect(juntar({ guardadas: [guardada()] })).toMatchObject({ continuam: [{ id: 'g1' }], saem: [] });
    expect(juntar({ guardadas: [guardada()], respostas: r('Compras', 'aceitou', 20, 9) })).toMatchObject({ continuam: [], saem: ['g1'] });
  });
  it('a frase nova entra com outro número; se a pessoa já foi perguntada, fica a que ela leu', () => {
    const outra = nova({ ordem: 'Mandar a lista de compras às 8h.' });
    expect(juntar({ guardadas: [guardada()], novas: [outra] })).toMatchObject({ continuam: [], saem: ['g1'], entram: [{ ordem: outra.ordem }] });
    expect(juntar({ guardadas: [guardada({ perguntada: true })], novas: [outra] })).toMatchObject({ continuam: [{ id: 'g1' }], saem: [], entram: [] });
  });
  it('o que ela já disse, recusou ou repetiu não entra; a proposta sobre o que ela acabou de dizer sai', () => {
    expect(juntar({ novas: [nova()], ativas: [{ assunto: 'Compras', sobre: 'hora' }] }).entram).toEqual([]);
    expect(juntar({ novas: [nova()], negadas: new Set([chaveDa('Compras', 'hora', PROVA)]) }).entram).toEqual([]);
    expect(juntar({ novas: [nova(), nova({ chave: 'Compras|hora|dia' })] }).entram).toHaveLength(1);
    expect(juntar({ guardadas: [guardada()], ativas: [{ assunto: 'Compras', sobre: 'hora' }] })).toMatchObject({ saem: ['g1'], continuam: [] });
  });
  it('nunca passa de 24 linhas vivas nem de cinco propostas', () => {
    const ativas = Array.from({ length: 23 }, (_, i) => ({ assunto: `A${i}`, sobre: 'jeito' }));
    const varias = ['Estoque', 'Pessoas', 'Fiscal'].map((a) => nova({ assunto: a as Area, chave: `${a}|hora|faixa` }));
    expect(juntar({ novas: varias, ativas }).entram).toHaveLength(1);
    const quatro = ['a', 'b', 'c', 'd'].map((id, i) => guardada({ id, sobre: `s${i}`, chave: `x${i}` }));
    expect(juntar({ guardadas: quatro, novas: varias }).entram).toHaveLength(1);
  });
});
