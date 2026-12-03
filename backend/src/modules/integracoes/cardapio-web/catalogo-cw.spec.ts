/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  codigoDaOpcaoCW,
  codigoDoItemCW,
  codigoExplicitoCW,
  ehCodigoPosicionalCW,
  limitesDoGrupoCW,
  planoDosComplementosCW,
  type GrupoLocalCW,
} from './catalogo-cw';
import { adaptarCardapioWeb } from '../../delivery/adapters';

// AUDITORIA DE INTEGRAÇÕES, RODADA 1 REFEITA (03/12/2026) — o catálogo do Cardápio Web, sem banco:
//  · INT-R1-49: os limites do grupo pelos nomes do CONTRATO (`minimum_quantity`, `maximum_quantity`, `choice_type`);
//  · INT-R1-50: a reimportação casa o que o produto já tem e completa o que falta (nunca "já tem grupo = pula");
//  · INT-R1-51: a chave da opção sem código PDV é a mesma no importador e na entrada do pedido (`option_id` + grupo).
// Contrato: docs.cardapioweb.com › Catálogo › "Consultar catálogo completo" e Pedidos › "Consultar detalhes do pedido".

/** O grupo "Tamanho" do exemplo do catálogo do canal: escolha única, mínimo 1 e máximo 1. */
const tamanho = {
  id: 501,
  name: 'Tamanho',
  status: 'ACTIVE',
  choice_type: 'SINGLE',
  price_calculation_type: 'SUM',
  minimum_quantity: 1,
  maximum_quantity: 1,
  index: 0,
  options: [
    { id: 9001, name: 'Pequeno', external_code: null, price: 0, status: 'ACTIVE' },
    { id: 9002, name: 'Grande', external_code: null, price: 6, status: 'ACTIVE' },
  ],
};

describe('INT-R1-49 — os limites do grupo pelo contrato do Cardápio Web', () => {
  it('o "Tamanho" de escolha única, mínimo 1 e máximo 1 é obrigatório e aceita uma (antes: mínimo 0, sem máximo, opcional)', () => {
    expect(limitesDoGrupoCW(tamanho)).toEqual({ min: 1, max: 1, obrigatorio: true });
  });
  it('múltipla escolha preserva os limites; sem mínimo é opcional; escolha única vale no máximo uma', () => {
    expect(limitesDoGrupoCW({ choice_type: 'MULTIPLE', minimum_quantity: 0, maximum_quantity: 3 })).toEqual({ min: 0, max: 3, obrigatorio: false });
    expect(limitesDoGrupoCW({ choice_type: 'MULTIPLE', minimum_quantity: 2, maximum_quantity: 4 })).toEqual({ min: 2, max: 4, obrigatorio: true });
    expect(limitesDoGrupoCW({ choice_type: 'SUMMABLE', minimum_quantity: '1', maximum_quantity: '10' })).toEqual({ min: 1, max: 10, obrigatorio: true });
    expect(limitesDoGrupoCW({ choice_type: 'SINGLE', minimum_quantity: 0 })).toEqual({ min: 0, max: 1, obrigatorio: false });
    expect(limitesDoGrupoCW({ choice_type: 'single', minimum_quantity: 1, maximum_quantity: 5 })).toEqual({ min: 1, max: 1, obrigatorio: true });
  });
  it('valor fora do contrato não vira limite; mínimo acima do máximo desce ao máximo', () => {
    expect(limitesDoGrupoCW({})).toEqual({ min: 0, max: null, obrigatorio: false });
    expect(limitesDoGrupoCW({ minimum_quantity: -1, maximum_quantity: 0 })).toEqual({ min: 0, max: null, obrigatorio: false });
    expect(limitesDoGrupoCW({ minimum_quantity: 1.5, maximum_quantity: 'x' })).toEqual({ min: 0, max: null, obrigatorio: false });
    expect(limitesDoGrupoCW({ choice_type: 'MULTIPLE', minimum_quantity: 3, maximum_quantity: 2 })).toEqual({ min: 2, max: 2, obrigatorio: true });
    // Os nomes que o importador adivinhava (`min`, `max`, `required`) não são do contrato.
    expect(limitesDoGrupoCW({ min: 2, max: 5, required: true })).toEqual({ min: 0, max: null, obrigatorio: false });
  });
});

describe('INT-R1-51 — a chave da opção é a mesma no importador e no pedido', () => {
  it('código do item e da opção: o da loja vence; vazio é sem código; sem ids, sem chave', () => {
    expect(codigoDoItemCW('H77', 77)).toBe('H77');
    expect(codigoDoItemCW('', 77)).toBe('cw77');
    expect(codigoDoItemCW('  ', '77')).toBe('cw77');
    expect(codigoDoItemCW(null, null)).toBeNull();
    expect(codigoExplicitoCW('M-1')).toBe('M-1');
    expect(codigoExplicitoCW(' ')).toBeNull();
    expect(codigoDaOpcaoCW('H77', 1001, 112)).toBe('H77g1001o112');
    expect(codigoDaOpcaoCW('H77', '1001', '112')).toBe('H77g1001o112');
    expect(codigoDaOpcaoCW('H77', null, 112)).toBeNull();
    expect(codigoDaOpcaoCW(null, 1, 2)).toBeNull();
    expect(ehCodigoPosicionalCW('cw77', 'cw77c1o0')).toBe(true);
    expect(ehCodigoPosicionalCW('cw77', 'cw77c1o0', 0)).toBe(false);
    expect(ehCodigoPosicionalCW('cw77', 'cw77g1o0')).toBe(false);
    expect(ehCodigoPosicionalCW('cw77', '45')).toBe(false);
  });

  it('H77 com duas opções "Molho" (ids 112 e 113, grupos diferentes, sem código): o pedido manda os MESMOS códigos que o catálogo grava', () => {
    const item = {
      id: 7700,
      external_code: 'H77',
      name: 'Hambúrguer 77',
      option_groups: [
        { id: 1001, name: 'Molho da carne', choice_type: 'SINGLE', minimum_quantity: 0, maximum_quantity: 1, options: [{ id: 112, name: 'Molho', external_code: null, price: 2 }] },
        { id: 1002, name: 'Molho da batata', choice_type: 'SINGLE', minimum_quantity: 0, maximum_quantity: 1, options: [{ id: 113, name: 'Molho', external_code: null, price: 3 }] },
      ],
    };
    const plano = planoDosComplementosCW(codigoDoItemCW(item.external_code, item.id)!, item, []);
    const doCatalogo = plano.criar.flatMap((g) => g.opcoes.map((o) => o.codigoPdv));
    expect(doCatalogo).toEqual(['H77g1001o112', 'H77g1002o113']);

    const pedido = adaptarCardapioWeb({
      id: 1,
      items: [
        {
          item_id: 7700,
          external_code: 'H77',
          name: 'Hambúrguer 77',
          quantity: 1,
          unit_price: 30,
          total_price: 35,
          options: [
            { option_id: 112, external_code: null, name: 'Molho', quantity: 1, unit_price: 2, option_group_id: 1001, option_group_name: 'Molho da carne' },
            { option_id: 113, external_code: null, name: 'Molho', quantity: 1, unit_price: 3, option_group_id: 1002, option_group_name: 'Molho da batata' },
          ],
        },
      ],
    });
    // Antes: as duas chegavam como { nome: 'Molho', quantidade: 1 }, sem código — iguais e sem ligação a nada.
    expect(pedido.itens[0].codigo).toBe('H77');
    expect(pedido.itens[0].complementosItens).toEqual([
      { nome: 'Molho', codigo: 'H77g1001o112', quantidade: 1 },
      { nome: 'Molho', codigo: 'H77g1002o113', quantidade: 1 },
    ]);
  });

  it('o código PDV da loja na opção e no item é preservado; o item sem código usa "cw" + id nos dois lados', () => {
    const pedido = adaptarCardapioWeb({
      items: [
        {
          item_id: 55,
          external_code: '',
          name: 'X',
          quantity: 1,
          total_price: 10,
          options: [
            { option_id: 1, external_code: 'BAC', name: 'Bacon', quantity: 2, option_group_id: 9 },
            { option_id: 2, external_code: '', name: 'Ovo', quantity: 1, option_group_id: 9 },
          ],
        },
      ],
    });
    expect(pedido.itens[0].codigo).toBe('cw55');
    expect(pedido.itens[0].complementosItens).toEqual([
      { nome: 'Bacon', codigo: 'BAC', quantidade: 2 },
      { nome: 'Ovo', codigo: 'cw55g9o2', quantidade: 1 },
    ]);
  });
});

describe('INT-R1-50 — a reimportação casa o que já existe e completa o que falta', () => {
  const ponto = {
    id: 301,
    name: 'Ponto da carne',
    choice_type: 'SINGLE',
    minimum_quantity: 1,
    maximum_quantity: 1,
    options: [
      { id: 31, name: 'A ponto', external_code: null, price: 0 },
      { id: 32, name: 'Bem passado', external_code: null, price: 0 },
    ],
  };
  const item = { id: 900, external_code: null, name: 'Picanha', option_groups: [ponto] };

  it('o grupo gravado pela metade (só a opção A, código posicional, limites errados) se completa: B entra, A troca de código, os limites vêm do contrato', () => {
    const locais: GrupoLocalCW[] = [
      { id: 'g1', nome: 'Ponto da carne', min: 0, max: null, obrigatorio: false, opcoes: [{ id: 'oA', nome: 'A ponto', codigoPdv: 'cw900c0o0' }] },
    ];
    const plano = planoDosComplementosCW('cw900', item, locais);
    expect(plano.criar).toEqual([]);
    expect(plano.acertar).toEqual([
      {
        grupoId: 'g1',
        nome: 'Ponto da carne',
        limites: { min: 1, max: 1, obrigatorio: true },
        novas: [{ nome: 'Bem passado', precoDelta: 0, codigoPdv: 'cw900g301o32', ordem: 1 }],
        codigos: [{ opcaoId: 'oA', nome: 'A ponto', de: 'cw900c0o0', para: 'cw900g301o31' }],
      },
    ]);
  });

  it('reimportar o que já está certo não muda nada (idempotente)', () => {
    const locais: GrupoLocalCW[] = [
      {
        id: 'g1',
        nome: 'Ponto da carne',
        min: 1,
        max: 1,
        obrigatorio: true,
        opcoes: [
          { id: 'oA', nome: 'A ponto', codigoPdv: 'cw900g301o31' },
          { id: 'oB', nome: 'Bem passado', codigoPdv: 'cw900g301o32' },
        ],
      },
    ];
    expect(planoDosComplementosCW('cw900', item, locais)).toEqual({ criar: [], acertar: [], daEtapa: 0 });
  });

  it('o código que o dono pôs no Regem (o do Anota Aí, mig 513) fica; o grupo casa pelo nome e não se duplica', () => {
    const locais: GrupoLocalCW[] = [
      {
        id: 'g1',
        nome: 'Ponto  da Carne',
        min: 1,
        max: 1,
        obrigatorio: true,
        opcoes: [
          { id: 'oA', nome: 'A ponto', codigoPdv: '45' },
          { id: 'oB', nome: 'Bem passado', codigoPdv: '46' },
        ],
      },
    ];
    expect(planoDosComplementosCW('cw900', item, locais)).toEqual({ criar: [], acertar: [], daEtapa: 0 });
  });

  it('grupo montado da etapa do catálogo não se edita aqui; a cópia de opção reutilizável não troca de código', () => {
    const daEtapa: GrupoLocalCW[] = [
      { id: 'g1', nome: 'Ponto da carne', min: 0, max: null, obrigatorio: false, daEtapa: true, opcoes: [{ id: 'oA', nome: 'A ponto', codigoPdv: 'cw900c0o0' }] },
    ];
    expect(planoDosComplementosCW('cw900', item, daEtapa)).toEqual({ criar: [], acertar: [], daEtapa: 1 });
    const daCatalogo: GrupoLocalCW[] = [
      {
        id: 'g1',
        nome: 'Ponto da carne',
        min: 1,
        max: 1,
        obrigatorio: true,
        opcoes: [
          { id: 'oA', nome: 'A ponto', codigoPdv: 'cw900c0o0', daCatalogo: true },
          { id: 'oB', nome: 'Bem passado', codigoPdv: 'cw900g301o32' },
        ],
      },
    ];
    expect(planoDosComplementosCW('cw900', item, daCatalogo).acertar).toEqual([]);
  });

  it('dois grupos com o MESMO nome: cada um casa pela posição antiga (o código posicional), não o primeiro com os dois', () => {
    const duplo = {
      id: 77,
      external_code: null,
      option_groups: [
        { id: 1, name: 'Molho', minimum_quantity: 0, maximum_quantity: 1, options: [{ id: 11, name: 'Barbecue' }] },
        { id: 2, name: 'Molho', minimum_quantity: 1, maximum_quantity: 1, options: [{ id: 21, name: 'Maionese' }] },
      ],
    };
    const locais: GrupoLocalCW[] = [
      { id: 'gB', nome: 'Molho', min: 0, max: null, obrigatorio: false, opcoes: [{ id: 'oM', nome: 'Maionese', codigoPdv: 'cw77c1o0' }] },
      { id: 'gA', nome: 'Molho', min: 0, max: null, obrigatorio: false, opcoes: [{ id: 'oB', nome: 'Barbecue', codigoPdv: 'cw77c0o0' }] },
    ];
    const plano = planoDosComplementosCW('cw77', duplo, locais);
    expect(plano.criar).toEqual([]);
    expect(plano.acertar.map((a) => [a.grupoId, a.codigos.map((c) => c.para), a.limites])).toEqual([
      ['gA', ['cw77g1o11'], { min: 0, max: 1, obrigatorio: false }],
      ['gB', ['cw77g2o21'], { min: 1, max: 1, obrigatorio: true }],
    ]);
  });

  it('a troca nunca põe um código que já está noutra opção do produto (a mesma opção com o código da loja em dois grupos)', () => {
    const bacon = { id: 5, name: 'Bacon', external_code: 'BAC', price: 4 };
    const doisGrupos = {
      id: 60,
      external_code: null,
      option_groups: [
        { id: 1, name: 'Adicionais', minimum_quantity: 0, maximum_quantity: 3, options: [bacon] },
        { id: 2, name: 'Extras', minimum_quantity: 0, maximum_quantity: 3, options: [bacon] },
      ],
    };
    const locais: GrupoLocalCW[] = [
      { id: 'gA', nome: 'Adicionais', min: 0, max: 3, obrigatorio: false, opcoes: [{ id: 'o1', nome: 'Bacon', codigoPdv: 'cw60c0o0' }] },
      { id: 'gE', nome: 'Extras', min: 0, max: 3, obrigatorio: false, opcoes: [{ id: 'o2', nome: 'Bacon', codigoPdv: 'cw60c1o0' }] },
    ];
    const trocas = planoDosComplementosCW('cw60', doisGrupos, locais).acertar.flatMap((a) => a.codigos);
    expect(trocas).toEqual([{ opcaoId: 'o1', nome: 'Bacon', de: 'cw60c0o0', para: 'BAC' }]);
  });
});
