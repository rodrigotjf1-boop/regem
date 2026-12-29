import { type FichaDoAparelho, garantiaDe, situacaoDoAparelho } from '../../manutencao/manutencao-contas';
import { doPrototipo, HOJE_DO_DESENHO as HOJE } from '../prototipo.teste-spec';
import {
  consertosEmDoisAnos,
  type ConsertoNaConta,
  contaDaTroca,
  garantiaAntesDaConta,
  inicioDosDoisAnos,
  LIMITE_DE_FABRICA,
  repeteDefeito,
  situacaoNaNuvem,
} from './conta-da-troca';

/* eslint-disable @typescript-eslint/no-explicit-any */

const conserto = (dia: string, valorCentavos: number | null = 10_000): ConsertoNaConta => ({ dia, valorCentavos });
const novo = (valorCentavos: number, dia = HOJE) => ({ valorCentavos, dia });

describe('a conta do "consertar ou trocar" é a do protótipo', () => {
  const P = doPrototipo();
  const aparelhos = P.AP.map((a) => {
    const ficha: FichaDoAparelho = {
      marcaModelo: a.marca,
      compradoEm: a.compra,
      garantiaMeses: a.meses ?? null,
      paradoDesde: a.parado ?? null,
      pedePotencia: !!a.btu,
      btu: a.btu ?? null,
    };
    const consertos = a.cons.map(([dia, valor]: [string, number]) => conserto(dia, valor));
    const conta = contaDaTroca(consertos, a.orc ? { valorCentavos: a.orc[0] } : null, a.novo ? novo(a.novo, a.novoEm) : null, LIMITE_DE_FABRICA, HOJE);
    return { id: a.id, conta, situacao: situacaoNaNuvem(situacaoDoAparelho(ficha, HOJE), repeteDefeito(conta, a.foras ?? 0)), garantia: garantiaDe(ficha, HOJE).ate };
  });

  it('a situação, a garantia e o gasto em 2 anos dos 13 aparelhos', () => {
    expect(aparelhos).toHaveLength(13);
    expect(aparelhos.map((a) => [a.id, a.situacao, a.garantia, a.conta.gastoCentavos])).toEqual(P.diz.aparelhos.map((x: any[]) => [...x]));
  });

  it('a geladeira dos molhos: R$ 1.290 em 3 consertos, mais o de agora, 53% do preço de uma nova', () => {
    const { conta } = aparelhos.find((a) => a.id === 'molhos')!;
    expect(conta).toEqual({
      quantos: 3,
      semValor: 0,
      gastoCentavos: 129_000,
      agoraCentavos: 148_000,
      somaCentavos: 277_000,
      novoCentavos: 520_000,
      pct: 53,
      precoVelho: false,
      chegou: true,
    });
    expect([conta.somaCentavos, conta.pct]).toEqual([...P.diz.molhos]);
  });
});

describe('os 2 anos dos consertos', () => {
  it('são os 24 meses até hoje, pelo dia do serviço: o dia que faz 24 meses entra, o de um dia antes não', () => {
    expect(inicioDosDoisAnos(HOJE)).toBe('2025-01-28');
    expect(consertosEmDoisAnos([conserto('2025-01-27'), conserto('2025-01-28'), conserto(HOJE)], HOJE).map((c) => c.dia)).toEqual(['2025-01-28', HOJE]);
    const conta = contaDaTroca([conserto('2025-01-27', 90_000), conserto('2025-01-28', 1_000)], null, novo(100_000), 50, HOJE);
    expect(conta).toMatchObject({ quantos: 1, gastoCentavos: 1_000, pct: 1, chegou: false });
  });

  it('mês é mês de calendário: em 29/02 a conta começa em 28/02 de dois anos antes', () => {
    expect(inicioDosDoisAnos('2028-02-29')).toBe('2026-02-28');
    expect(inicioDosDoisAnos('2027-12-31')).toBe('2025-12-31');
  });

  it('o conserto sem valor conta como conserto, não entra na soma, e a conta diz quantos são', () => {
    const conta = contaDaTroca([conserto('2026-05-22', null), conserto('2026-06-01', 26_000)], null, novo(100_000), 50, HOJE);
    expect(conta).toMatchObject({ quantos: 2, semValor: 1, gastoCentavos: 26_000, somaCentavos: 26_000, pct: 26, chegou: false });
  });
});

describe('o limite da conta', () => {
  it('50% cravado mostra a conta; um centavo a menos não mostra, nem se lê "50%"', () => {
    expect(contaDaTroca([conserto(HOJE, 260_000)], null, novo(520_000), 50, HOJE)).toMatchObject({ pct: 50, chegou: true });
    expect(contaDaTroca([conserto(HOJE, 259_999)], null, novo(520_000), 50, HOJE)).toMatchObject({ pct: 49, chegou: false });
    expect(contaDaTroca([conserto(HOJE, 259_999)], { valorCentavos: 1 }, novo(520_000), 50, HOJE)).toMatchObject({ pct: 50, chegou: true });
  });

  it('o limite é o da loja: a mesma conta aparece em 40 e não aparece em 60', () => {
    const com = (limite: number) => contaDaTroca([conserto(HOJE, 53)], null, novo(100), limite, HOJE).chegou;
    expect([40, 50, 60].map(com)).toEqual([true, true, false]);
  });

  it('sem o preço de um novo não há porcentagem nem alarme, e o gasto continua à vista', () => {
    expect(contaDaTroca([conserto(HOJE, 900_000)], { valorCentavos: 100_000 }, null, 50, HOJE)).toMatchObject({
      gastoCentavos: 900_000,
      somaCentavos: 1_000_000,
      novoCentavos: null,
      pct: null,
      precoVelho: false,
      chegou: false,
    });
  });

  it('sem conserto e sem orçamento, nada chega ao limite', () => {
    expect(contaDaTroca([], null, novo(520_000), 50, HOJE)).toMatchObject({ quantos: 0, somaCentavos: 0, pct: 0, chegou: false });
  });

  it('o preço de um novo de mais de 6 meses é velho, e a conta continua', () => {
    const com = (dia: string) => contaDaTroca([conserto(HOJE, 60_000)], null, novo(100_000, dia), 50, HOJE);
    expect(com('2026-07-28')).toMatchObject({ precoVelho: false, pct: 60, chegou: true });
    expect(com('2026-07-27')).toMatchObject({ precoVelho: true, pct: 60, chegou: true });
  });
});

describe('a situação da lista na nuvem', () => {
  it('repete defeito: pela conta ou por 3 vezes fora da faixa no mês; o parado vem antes', () => {
    expect(repeteDefeito({ chegou: false }, 2)).toBeNull();
    expect(repeteDefeito({ chegou: false }, 3)).toBe('faixa');
    expect(repeteDefeito({ chegou: true }, 0)).toBe('conta');
    expect(situacaoNaNuvem('bom', 'faixa')).toBe('defeito');
    expect(situacaoNaNuvem('garantia', 'conta')).toBe('defeito');
    expect(situacaoNaNuvem('parado', 'conta')).toBe('parado');
    expect(situacaoNaNuvem('dados', null)).toBe('dados');
  });

  it('a garantia que vale vem antes da conta; a que acabou, não', () => {
    expect(garantiaAntesDaConta({ compradoEm: '2026-02-20', garantiaMeses: 12 }, HOJE)).toMatchObject({ situacao: 'no_fim', ate: '2027-02-20' });
    expect(garantiaAntesDaConta({ compradoEm: '2026-08-20', garantiaMeses: 12 }, HOJE)).toMatchObject({ situacao: 'vale', ate: '2027-08-20' });
    expect(garantiaAntesDaConta({ compradoEm: '2021-03-15', garantiaMeses: 12 }, HOJE)).toBeNull();
    expect(garantiaAntesDaConta({ compradoEm: null, garantiaMeses: 12 }, HOJE)).toBeNull();
  });
});
