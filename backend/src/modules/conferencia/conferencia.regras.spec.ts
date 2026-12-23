import {
  chavesDaMesmaLinha,
  comparar,
  ignoradosAmbiguos,
  leituraDa99,
  leituraDoIfood,
  normalizar,
  paraMarcar,
  pendentes,
  precisaLer,
  precosParaUsar,
  previaDoLigar,
  previaMudou,
  type DoApp,
  type DoRegem,
} from './conferencia.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "Conferir com os apps" (R3 F4a): as regras puras — a leitura de cada app no formato do Regem, as situações da comparação
// pelo código PDV (protótipo `mockups/regem-conciliacao-ifood.html`), o "usar o preço do app" e quando ler.

// A saída do Orzuni como o contrato diz (`Orzuni/docs/porta-mcp.md`, "Saída das leituras") e o código dele monta
// (`catalogo.service.ts`: `cardapio` e `complementos`).
const CARDAPIO_IFOOD = {
  itens: [
    { pdv: '2051', nome: 'X-Bacon', descricao: '', categoria: 'Burgers', preco: 39.9, promo: null, status: 'no_ar', imagem: null, ordem: 0 },
    { pdv: '2060', nome: 'Smash Duplo', descricao: '', categoria: 'Burgers', preco: 44.9, promo: { de: 49.9 }, status: 'pausado', imagem: null, ordem: 1 },
    { pdv: '', nome: 'Molho especial extra', descricao: '', categoria: 'Adicionais', preco: 3, promo: null, status: 'no_ar', imagem: null, ordem: 2 },
  ],
};
const COMPLEMENTOS_IFOOD = {
  grupos: [
    {
      id: 'g1',
      nome: 'Adicionais',
      tipo: 'INGREDIENTES',
      min: 0,
      max: 3,
      ordem: 0,
      opcoes: [
        { id: 'o1', nome: 'Bacon extra', preco: 6, status: 'AVAILABLE', pdv: 'A01', imagem: null, ordem: 0 },
        { id: 'o2', nome: 'Ao ponto', preco: 0, status: 'AVAILABLE', pdv: '', imagem: null, ordem: 1 },
      ],
      itens: [{ nome: 'X-Bacon', pdv: '2051' }],
    },
    {
      id: 'g2',
      nome: 'Adicionais do Smash',
      tipo: 'INGREDIENTES',
      min: 0,
      max: 3,
      ordem: 1,
      opcoes: [{ id: 'o3', nome: 'Bacon  Extra', preco: 6.5, status: 'UNAVAILABLE', pdv: 'A01', imagem: null, ordem: 0 }],
      itens: [],
    },
  ],
};

// O `data` da 99 como a doc 1961 mostra (`GET /v3/item/item/list`): preços em centavos, status 1/2.
const CARDAPIO_99 = {
  menus: [{ app_menu_id: 'regem-menu', menu_name: 'Cardápio', app_category_ids: ['cat-1'] }],
  categories: [{ app_category_id: 'cat-1', category_name: 'Burgers', app_item_ids: ['2051', 'b5c2a9e0-0000-4000-8000-000000000001'] }],
  items: [
    { app_item_id: '2051', item_name: 'X-Bacon', price: 4490, status: 1, is_sold_separately: true },
    { app_item_id: 'b5c2a9e0-0000-4000-8000-000000000001', item_name: 'Sem código', price: 2000, status: 2, is_sold_separately: true },
    { app_item_id: 'A01', item_name: 'Bacon extra', price: 600, status: 1, is_sold_separately: false },
    { app_item_id: 'COCA', item_name: 'Coca lata', price: 700, status: 1, is_sold_separately: true },
    { app_item_id: 'SOLTO', item_name: 'Fora de grupo', price: 100, status: 1, is_sold_separately: false },
  ],
  modifier_groups: [
    { app_modifier_group_id: 'mg1', modifier_group_name: 'Adicionais', app_mg_items: [{ app_item_id: 'A01', price: 600 }] },
    { app_modifier_group_id: 'mg2', modifier_group_name: 'Bebida do combo', app_mg_items: [{ app_item_id: 'A01', price: 650 }, { app_item_id: 'COCA', price: 0 }] },
  ],
};

// O padrão é o produto marcado "Está no <app>": o caso sem a marca diz `marcado: false` (situação "Sem a marca").
const regem = (o: Partial<DoRegem> & { id: string; nome: string }): DoRegem => ({ codigo: null, preco: null, marcado: true, ativo: true, ...o });
const app = (o: Partial<DoApp> & { id: string; nome: string }): DoApp => ({ pdv: null, grupos: [], precos: [], promoDe: null, pausado: false, ...o });

describe('a leitura de cada app no formato do Regem', () => {
  it('iFood: itens com a categoria, o "de" da promoção e a pausa; a mesma opção (código e nome) em dois grupos vira uma', () => {
    const l = leituraDoIfood(CARDAPIO_IFOOD, COMPLEMENTOS_IFOOD)!;
    expect(l.itens).toEqual([
      { id: 'i0', pdv: '2051', nome: 'X-Bacon', grupos: ['Burgers'], precos: [39.9], promoDe: null, pausado: false, imagem: null },
      { id: 'i1', pdv: '2060', nome: 'Smash Duplo', grupos: ['Burgers'], precos: [44.9], promoDe: 49.9, pausado: true, imagem: null },
      { id: 'i2', pdv: null, nome: 'Molho especial extra', grupos: ['Adicionais'], precos: [3], promoDe: null, pausado: false, imagem: null },
    ]);
    // "Bacon  Extra" (espaço e caixa diferentes) é a mesma opção; o preço de cada grupo fica.
    expect(l.opcoes).toEqual([
      { id: 'o1', pdv: 'A01', nome: 'Bacon extra', grupos: ['Adicionais', 'Adicionais do Smash'], precos: [6, 6.5], promoDe: null, pausado: true, imagem: null },
      { id: 'o2', pdv: null, nome: 'Ao ponto', grupos: ['Adicionais'], precos: [0], promoDe: null, pausado: false, imagem: null },
    ]);
  });
  it('iFood: sem a lista em qualquer das duas respostas = falha da leitura', () => {
    expect(leituraDoIfood({}, COMPLEMENTOS_IFOOD)).toBeNull();
    expect(leituraDoIfood(CARDAPIO_IFOOD, { grupos: 'x' })).toBeNull();
    expect(leituraDoIfood({ itens: [] }, { grupos: [] })).toEqual({ itens: [], opcoes: [] });
  });
  it('99: centavos em reais, a categoria pelo `categories`, 2 = pausado; o complemento vira opção com o preço de cada grupo', () => {
    const l = leituraDa99(CARDAPIO_99)!;
    expect(l.itens).toEqual([
      { id: '2051', pdv: '2051', nome: 'X-Bacon', grupos: ['Burgers'], precos: [44.9], promoDe: null, pausado: false, imagem: null },
      { id: 'b5c2a9e0-0000-4000-8000-000000000001', pdv: 'b5c2a9e0-0000-4000-8000-000000000001', nome: 'Sem código', grupos: ['Burgers'], precos: [20], promoDe: null, pausado: true, imagem: null },
      { id: 'COCA', pdv: 'COCA', nome: 'Coca lata', grupos: [], precos: [7], promoDe: null, pausado: false, imagem: null },
    ]);
    // A Coca se vende sozinha E está num grupo: aparece nas duas listas (no Regem, produto e opção); o item que não se vende
    // sozinho e não está em grupo fica nas opções sem grupo.
    expect(l.opcoes).toEqual([
      { id: 'A01', pdv: 'A01', nome: 'Bacon extra', grupos: ['Adicionais', 'Bebida do combo'], precos: [6, 6.5], promoDe: null, pausado: false, imagem: null },
      { id: 'COCA', pdv: 'COCA', nome: 'Coca lata', grupos: ['Bebida do combo'], precos: [0], promoDe: null, pausado: false, imagem: null },
      { id: 'SOLTO', pdv: 'SOLTO', nome: 'Fora de grupo', grupos: [], precos: [1], promoDe: null, pausado: false, imagem: null },
    ]);
    expect(leituraDa99({ items: 'x' })).toBeNull();
    expect(leituraDa99(null)).toBeNull();
  });
  it('normalizar: sem acento, sem caixa, espaços juntados', () => {
    expect(normalizar('  Pão  de Açúcar ')).toBe('pao de acucar');
  });
  it('a foto de cada app (F6): `imagem` no Orzuni, `head_img` na 99; só endereço http(s); a opção leva a 1ª foto dos grupos', () => {
    const ifood = leituraDoIfood(
      { itens: [{ pdv: '1', nome: 'A', imagem: 'https://static.ifood.com/a.jpg' }, { pdv: '2', nome: 'B', imagem: 'pratos/b.jpg' }] },
      { grupos: [{ nome: 'G1', opcoes: [{ id: 'o1', pdv: 'X', nome: 'Op', imagem: null }] }, { nome: 'G2', opcoes: [{ id: 'o2', pdv: 'X', nome: 'Op', imagem: 'https://static.ifood.com/x.jpg' }] }] },
    )!;
    expect(ifood.itens.map((i) => i.imagem)).toEqual(['https://static.ifood.com/a.jpg', null]);
    expect(ifood.opcoes[0].imagem).toBe('https://static.ifood.com/x.jpg');
    expect(leituraDa99({ items: [{ app_item_id: '1', item_name: 'A', price: 100, status: 1, head_img: 'https://img.99app.com/a.png' }] })!.itens[0].imagem).toBe('https://img.99app.com/a.png');
    // A linha leva a foto do app; a leitura de antes da F6 (sem o campo) não diz nada.
    const linhas = comparar({ canal: 'ifood', tipo: 'item', doApp: [app({ id: 'i', pdv: '1', nome: 'A', precos: [1], imagem: null }), app({ id: 'j', pdv: '2', nome: 'B', precos: [1] })], doRegem: [], ignorados: new Set() });
    expect(linhas.map((l) => ('imagem' in l ? l.imagem : 'ausente'))).toEqual([null, 'ausente']);
  });
});

describe('comparar pelo código PDV', () => {
  const ign = new Set<string>();
  it('as situações dos itens, na ordem do protótipo (não liga > só no app > só no Regem > preço > igual > ignorada)', () => {
    const linhas = comparar({
      canal: 'ifood',
      tipo: 'item',
      doApp: [
        app({ id: 'i0', pdv: '2051', nome: 'X-Bacon', grupos: ['Burgers'], precos: [39.9] }),
        app({ id: 'i1', pdv: '2052', nome: 'X-Salada', grupos: ['Burgers'], precos: [29.9] }),
        app({ id: 'i2', pdv: '2053', nome: 'X-Tudo', grupos: ['Burgers'], precos: [49.9] }),
        app({ id: 'i3', pdv: '3000', nome: 'Combo do app', grupos: ['Combos'], precos: [59.9] }),
        app({ id: 'i4', pdv: null, nome: 'Molho extra', grupos: ['Adicionais'], precos: [3] }),
        app({ id: 'i5', pdv: '2060', nome: 'Smash Duplo', grupos: ['Burgers'], precos: [44.9] }),
        app({ id: 'i6', pdv: '2060', nome: 'Smash Duplo Cheddar', grupos: ['Burgers'], precos: [47.9] }),
        app({ id: 'i7', pdv: '2070', nome: 'Wrap', grupos: ['Burgers'], precos: [25] }),
      ],
      doRegem: [
        regem({ id: 'p1', nome: 'X-Bacon', codigo: '2051', preco: 39.9, marcado: true }),
        regem({ id: 'p2', nome: 'X-Salada', codigo: '2052', preco: 32.9, marcado: true }),
        regem({ id: 'p3', nome: 'X-Tudo', codigo: ' 2053 ', preco: null, marcado: true }),
        regem({ id: 'p4', nome: 'Wrap', codigo: '2070', preco: 25 }),
        regem({ id: 'p5', nome: 'Wrap (cópia)', codigo: '2070', preco: 25 }),
        regem({ id: 'p6', nome: 'Hot dog', codigo: '2080', preco: 19.9, marcado: true }),
        regem({ id: 'p7', nome: 'Sem código no Regem', codigo: null, marcado: true }),
        regem({ id: 'p8', nome: 'Inativo marcado', codigo: '2090', marcado: true, ativo: false }),
        regem({ id: 'p9', nome: 'Fora do iFood', codigo: '2091', marcado: false }),
      ],
      ignorados: ign,
    });
    const por = (nome: string) => linhas.find((l) => l.nome === nome)!;
    expect(por('X-Bacon')).toMatchObject({ situacao: 'igual', motivo: null, chave: 'pdv:2051', regem: { id: 'p1', preco: 39.9 } });
    expect(por('X-Salada')).toMatchObject({ situacao: 'preco', motivo: 'precoDiferente', precos: [29.9], regem: { preco: 32.9 } });
    expect(por('X-Tudo')).toMatchObject({ situacao: 'preco', motivo: 'semPrecoNoRegem', regem: { id: 'p3', preco: null } });
    expect(por('Combo do app')).toMatchObject({ situacao: 'soApp', regem: null, chave: 'pdv:3000' });
    // INT-R1-42: o item sem código leva a categoria na chave (o que a leitura do iFood dá de estável). O de código repetido
    // leva o nome — a categoria só entra quando o código + nome tem mais de uma linha (mig 610, revisão 2).
    expect(por('Molho extra')).toMatchObject({ situacao: 'naoLiga', motivo: 'semCodigo', chave: 'nome:adicionais|molho extra' });
    expect(por('Smash Duplo')).toMatchObject({ situacao: 'naoLiga', motivo: 'repetidoNoApp', outros: ['Smash Duplo Cheddar'], chave: 'pdv:2060|smash duplo' });
    expect(por('Smash Duplo Cheddar')).toMatchObject({ situacao: 'naoLiga', outros: ['Smash Duplo'] });
    expect(por('Wrap')).toMatchObject({ situacao: 'naoLiga', motivo: 'repetidoNoRegem', outros: ['Wrap', 'Wrap (cópia)'], regem: null });
    // Só no Regem: marcado "Está no iFood", ativo e que o app não tem; sem código no Regem, o motivo diz isso.
    expect(por('Hot dog')).toMatchObject({ situacao: 'soRegem', chave: 'regem:p6', pdv: '2080', pausado: null, precos: [] });
    expect(por('Sem código no Regem')).toMatchObject({ situacao: 'soRegem', motivo: 'semCodigoNoRegem' });
    expect(linhas.find((l) => l.nome === 'Inativo marcado')).toBeUndefined();
    expect(linhas.find((l) => l.nome === 'Fora do iFood')).toBeUndefined();
    expect(linhas.map((l) => l.situacao)).toEqual(['naoLiga', 'naoLiga', 'naoLiga', 'naoLiga', 'soApp', 'soRegem', 'soRegem', 'preco', 'preco', 'igual']);
    expect(pendentes(linhas)).toBe(9);
  });
  it('preço igual em centavos (29.9 = 29.90); o "Ignorar" vale pela chave e sai das pendências', () => {
    const doApp = [app({ id: 'i0', pdv: '1', nome: 'A', precos: [29.9] }), app({ id: 'i1', pdv: '2', nome: 'B', precos: [10] })];
    const doRegem = [regem({ id: 'p1', nome: 'A', codigo: '1', preco: 29.900000001 }), regem({ id: 'p2', nome: 'B', codigo: '2', preco: 11 })];
    const l1 = comparar({ canal: 'ifood', tipo: 'item', doApp, doRegem, ignorados: ign });
    expect(l1.map((l) => [l.nome, l.situacao])).toEqual([['B', 'preco'], ['A', 'igual']]);
    const l2 = comparar({ canal: 'ifood', tipo: 'item', doApp, doRegem, ignorados: new Set(['pdv:2']) });
    expect(l2.find((l) => l.nome === 'B')).toMatchObject({ situacao: 'ignorada', motivo: 'precoDiferente' });
    expect(pendentes(l2)).toBe(0);
  });
  it('99: o item exportado sem código é achado pelo id, mas NÃO liga (o preço e a pausa andam pelo código — INT-R1-17); o código vence o id', () => {
    const linhas = comparar({
      canal: '99food',
      tipo: 'item',
      doApp: [app({ id: 'p1', pdv: 'p1', nome: 'Pelo id', precos: [20] }), app({ id: '77', pdv: '77', nome: 'Pelo código', precos: [5] })],
      doRegem: [regem({ id: 'p1', nome: 'Pelo id', preco: 20, marcado: true }), regem({ id: '77x', nome: 'Pelo código', codigo: '77', preco: 5, marcado: true })],
      ignorados: ign,
    });
    // Antes: "igual" — e a mudança de preço ou a pausa do produto não ia à 99 (a fila só anda pelo código).
    expect(linhas.find((l) => l.nome === 'Pelo id')).toMatchObject({ situacao: 'naoLiga', motivo: 'publicadoPeloId', ligaPeloId: true, regem: { id: 'p1' } });
    expect(linhas.find((l) => l.nome === 'Pelo código')).toMatchObject({ situacao: 'igual', ligaPeloId: false });
    // No iFood não há liga pelo id: o mesmo item seria "só no app".
    const ifood = comparar({ canal: 'ifood', tipo: 'item', doApp: [app({ id: 'p1', pdv: 'p1', nome: 'Pelo id', precos: [20] })], doRegem: [regem({ id: 'p1', nome: 'Pelo id', preco: 20 })], ignorados: ign });
    expect(ifood[0]).toMatchObject({ situacao: 'soApp', ligaPeloId: false });
  });
  it('o app sem o preço do item nunca é "igual" — R$ 25,00 no Regem e nada no app; o zero informado compara (INT-R1-24)', () => {
    for (const canal of ['ifood', '99food'] as const) {
      const linhas = comparar({
        canal,
        tipo: 'item',
        doApp: [
          app({ id: 'i0', pdv: '1', nome: 'Sem preço', precos: [] }),
          app({ id: 'i1', pdv: '2', nome: 'Igual', precos: [25] }),
          app({ id: 'i2', pdv: '3', nome: 'Diferente', precos: [27] }),
          app({ id: 'i3', pdv: '4', nome: 'Grátis', precos: [0] }),
        ],
        doRegem: [
          regem({ id: 'p1', nome: 'Sem preço', codigo: '1', preco: 25 }),
          regem({ id: 'p2', nome: 'Igual', codigo: '2', preco: 25 }),
          regem({ id: 'p3', nome: 'Diferente', codigo: '3', preco: 25 }),
          regem({ id: 'p4', nome: 'Grátis', codigo: '4', preco: 0 }),
        ],
        ignorados: ign,
      });
      const por = (n: string) => linhas.find((l) => l.nome === n);
      expect(por('Sem preço')).toMatchObject({ situacao: 'preco', motivo: 'semPrecoNoApp', precos: [] });
      expect(por('Igual')).toMatchObject({ situacao: 'igual', motivo: null });
      expect(por('Diferente')).toMatchObject({ situacao: 'preco', motivo: 'precoDiferente' });
      expect(por('Grátis')).toMatchObject({ situacao: 'igual', motivo: null });
      // "Usar o preço do app" recusa: não há preço lá.
      expect(precosParaUsar(linhas, [{ chave: por('Sem preço')!.chave, preco: 25, regemId: 'p1' }]).recusas[0].motivo).toMatch(/sem preço no app/);
    }
  });
  it('"sem a marca": bate pelo código com UM produto sem "Está no <app>" — vem antes do preço; inativo diz o motivo; repetido e opção nunca', () => {
    const linhas = comparar({
      canal: 'ifood',
      tipo: 'item',
      doApp: [
        app({ id: 'i0', pdv: '10', nome: 'Batata', precos: [22], pausado: true }),
        app({ id: 'i1', pdv: '11', nome: 'Kids', precos: [30] }),
        app({ id: 'i2', pdv: '12', nome: 'Wrap', precos: [25] }),
        app({ id: 'i3', pdv: '13', nome: 'Onion', precos: [19.9] }),
      ],
      doRegem: [
        // Preço diferente E sem a marca: a marca vem primeiro (sem ela nada do Regem chega ao app).
        regem({ id: 'p1', nome: 'Batata frita', codigo: ' 10 ', preco: 20, marcado: false }),
        regem({ id: 'p2', nome: 'Kids', codigo: '11', preco: 30, marcado: false, ativo: false }),
        regem({ id: 'p3', nome: 'Wrap', codigo: '12', marcado: false }),
        regem({ id: 'p4', nome: 'Wrap (cópia)', codigo: '12', marcado: false }),
        regem({ id: 'p5', nome: 'Onion', codigo: '13', preco: 19.9 }),
      ],
      ignorados: new Set(['pdv:11']),
    });
    const por = (n: string) => linhas.find((l) => l.nome === n)!;
    expect(por('Batata')).toMatchObject({ situacao: 'semMarca', motivo: null, chave: 'pdv:10', pdv: '10', pausado: true, regem: { id: 'p1', preco: 20, ativo: true } });
    // O "Ignorar" vale também aqui (a chave é a mesma); o motivo fica.
    expect(por('Kids')).toMatchObject({ situacao: 'ignorada', motivo: 'inativoNoRegem' });
    expect(por('Wrap')).toMatchObject({ situacao: 'naoLiga', motivo: 'repetidoNoRegem' });
    expect(por('Onion')).toMatchObject({ situacao: 'igual' });
    expect(linhas.map((l) => l.situacao)).toEqual(['naoLiga', 'semMarca', 'igual', 'ignorada']);
    expect(pendentes(linhas)).toBe(2);
    // Nas opções não há a marca "Está no": nunca "sem a marca".
    const opcoes = comparar({ canal: 'ifood', tipo: 'opcao', doApp: [app({ id: 'o1', pdv: 'A1', nome: 'Bacon', precos: [6] })], doRegem: [regem({ id: 'op1', nome: 'Bacon', codigo: 'A1', preco: 6, marcado: false })], ignorados: ign });
    expect(opcoes[0]).toMatchObject({ situacao: 'igual' });
  });
  it('"marcar pelo código": só "sem a marca" com o produto ativo; o preço do app só quando é UM; a pausa como o app está', () => {
    const linhas = comparar({
      canal: '99food',
      tipo: 'item',
      doApp: [
        app({ id: '20', pdv: '20', nome: 'Batata', precos: [22], pausado: true }),
        app({ id: '21', pdv: '21', nome: 'Combo', grupos: ['A', 'B'], precos: [40, 42] }),
        app({ id: '22', pdv: '22', nome: 'Kids', precos: [30] }),
        app({ id: '23', pdv: '23', nome: 'Onion', precos: [19.9] }),
        app({ id: '24', pdv: '24', nome: 'Sem preço', precos: [] }),
      ],
      doRegem: [
        regem({ id: 'p1', nome: 'Batata frita', codigo: '20', preco: 20, marcado: false }),
        regem({ id: 'p2', nome: 'Combo', codigo: '21', marcado: false }),
        regem({ id: 'p3', nome: 'Kids', codigo: '22', preco: 30, marcado: false, ativo: false }),
        regem({ id: 'p4', nome: 'Onion', codigo: '23', preco: 19.9 }),
        regem({ id: 'p5', nome: 'Sem preço', codigo: '24', preco: 8, marcado: false }),
      ],
      ignorados: ign,
    });
    const r = paraMarcar(linhas, ['pdv:20', 'pdv:21', 'pdv:22', 'pdv:23', 'pdv:24', 'pdv:99', 'pdv:20']);
    expect(r.marcar).toEqual([
      { chave: 'pdv:20', regemId: 'p1', nome: 'Batata frita', pdv: '20', precoDoApp: 22, pausadoNoApp: true },
      { chave: 'pdv:21', regemId: 'p2', nome: 'Combo', pdv: '21', precoDoApp: null, pausadoNoApp: false },
      { chave: 'pdv:24', regemId: 'p5', nome: 'Sem preço', pdv: '24', precoDoApp: null, pausadoNoApp: false },
    ]);
    expect(r.recusas).toEqual([
      { chave: 'pdv:22', motivo: '"Kids" está inativo no Regem: ative o produto antes de marcar.' },
      { chave: 'pdv:23', motivo: '"Onion" não está na situação "Sem a marca".' },
      { chave: 'pdv:99', motivo: 'Não está na última leitura do app — leia de novo.' },
    ]);
  });
  it('opções: preços diferentes nos grupos; sem código = chave pelo id do app; nunca "só no Regem"', () => {
    const linhas = comparar({
      canal: '99food',
      tipo: 'opcao',
      doApp: [app({ id: 'A01', pdv: 'A01', nome: 'Bacon extra', grupos: ['G1', 'G2'], precos: [6, 6.5, 6] }), app({ id: 'o9', pdv: null, nome: 'Ao ponto', precos: [0] })],
      doRegem: [regem({ id: 'op1', nome: 'Bacon extra', codigo: 'A01', preco: 6 }), regem({ id: 'op2', nome: 'Cheddar', codigo: 'C01', preco: 4 })],
      ignorados: ign,
    });
    expect(linhas).toHaveLength(2);
    expect(linhas.find((l) => l.nome === 'Bacon extra')).toMatchObject({ situacao: 'preco', motivo: 'precosDiferentesNosGrupos', precos: [6, 6.5] });
    expect(linhas.find((l) => l.nome === 'Ao ponto')).toMatchObject({ situacao: 'naoLiga', motivo: 'semCodigo', chave: 'app:o9' });
  });

  // INT-R1-42 (auditoria de Integrações, rodada 1 refeita, 03/12/2026): dois "Combo" sem código no iFood, em categorias
  // diferentes (R$ 24 e R$ 32), tinham a mesma chave `nome:combo` — ignorar a primeira linha escondia as duas.
  describe('INT-R1-42 — cada linha tem a SUA chave: ignorar uma nunca esconde outra', () => {
    const doisCombos = [
      app({ id: 'i0', pdv: null, nome: 'Combo', grupos: ['Combos'], precos: [24] }),
      app({ id: 'i1', pdv: null, nome: 'Combo', grupos: ['Promoções'], precos: [32] }),
    ];
    const conferir = (doApp: DoApp[], ignorados: Set<string>) => comparar({ canal: 'ifood', tipo: 'item', doApp, doRegem: [], ignorados });

    it('dois "Combo" sem código em categorias diferentes: chaves diferentes, e ignorar a primeira esconde só ela', () => {
      const antes = conferir(doisCombos, new Set());
      const chaves = antes.map((l) => l.chave);
      expect(new Set(chaves).size).toBe(2);
      const daPrimeira = antes.find((l) => l.precos[0] === 24)!.chave;
      expect(daPrimeira).toBe('nome:combos|combo');
      const depois = conferir(doisCombos, new Set([daPrimeira]));
      expect(depois.find((l) => l.precos[0] === 24)).toMatchObject({ situacao: 'ignorada' });
      // Antes: as duas "ignoradas" (a mesma chave `nome:combo`).
      expect(depois.find((l) => l.precos[0] === 32)).toMatchObject({ situacao: 'naoLiga', motivo: 'semCodigo' });
      expect(pendentes(depois)).toBe(1);
    });

    it('o controle do PDF: nomes diferentes, cada um com a sua chave (como antes)', () => {
      const linhas = conferir([doisCombos[0], app({ ...doisCombos[1], nome: 'Combo família' })], new Set(['nome:combos|combo']));
      expect(linhas.filter((l) => l.situacao === 'ignorada')).toHaveLength(1);
    });

    it('o mesmo código com o mesmo nome em duas categorias é UMA linha (mig 610); o mesmo nome na MESMA categoria sem código: ainda uma chave por linha', () => {
      // Antes da mig 610 eram duas linhas "código repetido no app" (`pdv:500|combo|combos` e `…|promocoes`). Agora é o mesmo
      // item em duas categorias do app = um produto do Regem com "Também aparece em" (VC-9): uma linha, a chave do código, as
      // duas categorias e os dois preços. O "Ignorar" gravado pela chave de antes não a esconde — o motivo dele (o código
      // repetido) deixou de existir, e a linha volta para a loja decidir de novo.
      const repetido = conferir(
        [
          app({ id: 'i0', pdv: '500', nome: 'Combo', grupos: ['Combos'], precos: [24] }),
          app({ id: 'i1', pdv: '500', nome: 'Combo', grupos: ['Promoções'], precos: [32] }),
        ],
        new Set(['pdv:500|combo|combos']),
      );
      expect(repetido.map((l) => [l.chave, l.situacao, l.grupos, l.precos])).toEqual([['pdv:500', 'soApp', ['Combos', 'Promoções'], [24, 32]]]);
      const gemeos = conferir(
        [
          app({ id: 'i0', pdv: null, nome: 'Combo', grupos: ['Combos'], precos: [24] }),
          app({ id: 'i1', pdv: null, nome: 'Combo', grupos: ['Combos'], precos: [32] }),
        ],
        new Set(['nome:combos|combo#2', 'nome:combos|combo']),
      );
      // Rodada 2: gêmeos que a origem não deixa distinguir são AMBÍGUOS — nenhum "Ignorar" vale para eles.
      expect(gemeos.map((l) => [l.situacao, l.ambigua])).toEqual([
        ['naoLiga', true],
        ['naoLiga', true],
      ]);
    });

    // INT-R1-42, rodada 2 (04/12/2026): o desempate `#2` colidia com o texto do item e mudava de dono com a ordem da leitura.
    it('PDF da rodada 2: dois "Combo" sem código (R$ 24 e R$ 32) e um "Combo#2" (R$ 44) na mesma categoria — nada esconde o item errado', () => {
      const leitura = [
        app({ id: 'i0', pdv: null, nome: 'Combo', grupos: ['Combos'], precos: [24] }),
        app({ id: 'i1', pdv: null, nome: 'Combo', grupos: ['Combos'], precos: [32] }),
        app({ id: 'i2', pdv: null, nome: 'Combo#2', grupos: ['Combos'], precos: [44] }),
      ];
      const linhas = conferir(leitura, new Set());
      // Uma chave por linha, e a do "Combo#2" não imita o desempate (`#` escapado).
      expect(new Set(linhas.map((l) => l.chave)).size).toBe(3);
      const doCombo2 = linhas.find((l) => l.precos[0] === 44)!;
      expect(doCombo2).toMatchObject({ chave: 'nome:combos|combo%232' });
      expect(doCombo2.ambigua).toBeUndefined();
      // Os dois "Combo" são ambíguos: as chaves deles (`#1`, `#2`) não se ignoram — nem a que antes era a do de R$ 32.
      const comTudoIgnorado = conferir(leitura, new Set(linhas.map((l) => l.chave).concat('nome:combos|combo#2', 'nome:combos|combo')));
      expect(comTudoIgnorado.find((l) => l.precos[0] === 24)).toMatchObject({ situacao: 'naoLiga', ambigua: true });
      expect(comTudoIgnorado.find((l) => l.precos[0] === 32)).toMatchObject({ situacao: 'naoLiga', ambigua: true });
      // Ignorar o "Combo#2" pela chave dele esconde SÓ ele (antes: o de R$ 32 também).
      const soOCombo2 = conferir(leitura, new Set([doCombo2.chave]));
      expect(soOCombo2.filter((l) => l.situacao === 'ignorada').map((l) => l.precos[0])).toEqual([44]);
      // Com a ordem dos homônimos invertida na releitura, nenhuma chave passa a esconder o outro.
      const invertida = conferir([leitura[1], leitura[0], leitura[2]], new Set(['nome:combos|combo#2', 'nome:combos|combo#1']));
      expect(invertida.filter((l) => l.situacao === 'ignorada')).toEqual([]);
    });

    it('o "Ignorar" gravado que a leitura nova tornou ambíguo sai (a escolha se refaz); o que segue único fica', () => {
      const umSo = [app({ id: 'i0', pdv: null, nome: 'Combo', grupos: ['Combos'], precos: [24] })];
      const doisAgora = [...umSo, app({ id: 'i1', pdv: null, nome: 'Combo', grupos: ['Combos'], precos: [32] })];
      const gravadas = ['nome:combos|combo', 'nome:combo', 'nome:bebidas|suco', 'nome:combos|combo#2'];
      expect(ignoradosAmbiguos('item', umSo, gravadas)).toEqual([]);
      // Agora são dois: a chave deles e a antiga (`nome:combo`) saem; o "Suco" (outra linha) e o `#2` de antes (que nada mais
      // casa) não são desta regra.
      expect(ignoradosAmbiguos('item', doisAgora, gravadas)).toEqual(['nome:combos|combo', 'nome:combo']);
      // Dois "Combo" em categorias diferentes: a chave nova de cada um é única (fica); a antiga, que apontava para os dois, sai.
      const categorias = [umSo[0], app({ id: 'i1', pdv: null, nome: 'Combo', grupos: ['Promoções'], precos: [32] })];
      expect(ignoradosAmbiguos('item', categorias, ['nome:combos|combo', 'nome:combo'])).toEqual(['nome:combo']);
    });

    it('o "Ignorar" gravado antes (chave antiga): vale se aponta para UMA linha (e a linha leva a chave gravada, para o "Desfazer"); com duas, não esconde nenhuma', () => {
      const sozinho = conferir([doisCombos[0]], new Set(['nome:combo']));
      expect(sozinho[0]).toMatchObject({ situacao: 'ignorada', chave: 'nome:combo' });
      const ambiguo = conferir(doisCombos, new Set(['nome:combo']));
      expect(ambiguo.map((l) => l.situacao)).toEqual(['naoLiga', 'naoLiga']);
      // O de código repetido também.
      const repetidoAntigo = conferir(
        [app({ id: 'i0', pdv: '500', nome: 'Combo', grupos: ['Combos'], precos: [24] }), app({ id: 'i1', pdv: '500', nome: 'Combo da casa', grupos: ['Combos'], precos: [30] })],
        new Set(['pdv:500|combo']),
      );
      expect(repetidoAntigo.find((l) => l.nome === 'Combo')).toMatchObject({ situacao: 'ignorada', chave: 'pdv:500|combo' });
      expect(repetidoAntigo.find((l) => l.nome === 'Combo da casa')).toMatchObject({ situacao: 'naoLiga' });
    });
  });

  describe('(r3) as chaves que escondem a MESMA linha, para o "Desfazer" (pela identidade, nunca pela ordem das categorias)', () => {
    const ms = (id: string, nome: string, grupo: string) => app({ id, pdv: 'MS1', nome, grupos: [grupo], precos: [18] });
    // Juntada: o Milk-shake em Bebidas e em Sobremesas, e o de morango com o mesmo código (o código leva o nome na chave).
    const juntada = [ms('i0', 'Milk-shake', 'Bebidas'), ms('i1', 'Milk-shake', 'Sobremesas'), ms('i2', 'Milk-shake|morango', 'Bebidas')];

    it('a chave de qualquer categoria, em qualquer ordem, acha as outras da mesma linha; a de outro nome nunca entra', () => {
      for (const leitura of [juntada, [juntada[1], juntada[0], juntada[2]], [juntada[1], juntada[2]]]) {
        const mesma = chavesDaMesmaLinha('item', leitura, 'pdv:MS1|milk-shake|bebidas');
        expect(['pdv:MS1|milk-shake', 'pdv:MS1|milk-shake|bebidas', 'pdv:MS1|milk-shake|sobremesas', 'pdv:MS1|milk-shake|acai'].every(mesma)).toBe(true);
        // A do morango (com o `|` escapado na nova; a de antes, sem escapar, começa igual — e é de outra linha).
        expect(mesma('pdv:MS1|milk-shake%7Cmorango')).toBe(false);
        expect(mesma('pdv:MS1|milk-shake|morango')).toBe(false);
        expect(mesma('pdv:MS2|milk-shake')).toBe(false);
      }
    });

    it('o item duplicado no app de verdade (o mesmo nome repetido na mesma categoria): cada aparição é uma linha — só a chave pedida', () => {
      const duplicada = [ms('i0', 'Milk-shake', 'Bebidas'), ms('i1', 'Milk-shake', 'Bebidas'), app({ id: 'i2', pdv: 'AC1', nome: 'Açaí', grupos: ['Sobremesas'] }), ms('i3', 'Milk-shake', 'Sobremesas')];
      const mesma = chavesDaMesmaLinha('item', duplicada, 'pdv:MS1|milk-shake|bebidas');
      expect(mesma('pdv:MS1|milk-shake|bebidas')).toBe(true);
      expect(mesma('pdv:MS1|milk-shake|sobremesas')).toBe(false);
      expect(mesma('pdv:MS1|milk-shake')).toBe(false);
      // Fora da leitura (o item saiu do app): só a própria.
      expect(chavesDaMesmaLinha('item', [], 'pdv:MS1|milk-shake|bebidas')('pdv:MS1|milk-shake|sobremesas')).toBe(false);
    });
  });
});

describe('as ações', () => {
  const linhas = comparar({
    canal: 'ifood',
    tipo: 'item',
    doApp: [
      app({ id: 'i0', pdv: '1', nome: 'A', precos: [29.9] }),
      app({ id: 'i1', pdv: '2', nome: 'B', precos: [10] }),
      app({ id: 'i2', pdv: '3', nome: 'C', precos: [12] }),
      app({ id: 'i3', pdv: '4', nome: 'D', precos: [5, 6] }),
    ],
    doRegem: [
      regem({ id: 'p1', nome: 'A no Regem', codigo: '1', preco: 32.9 }),
      regem({ id: 'p2', nome: 'B', codigo: '2', preco: 10 }),
      regem({ id: 'p3', nome: 'C', codigo: '3', preco: null }),
      regem({ id: 'p4', nome: 'D', codigo: '4', preco: 5.5 }),
    ],
    ignorados: new Set(),
  });
  it('"usar o preço do app": só preço diferente (ou em branco) com UM preço no app; o resto volta com o motivo', () => {
    const r = precosParaUsar(linhas, [
      { chave: 'pdv:1', preco: 29.9, regemId: 'p1' },
      { chave: 'pdv:3', preco: 12, regemId: 'p3' },
      { chave: 'pdv:2', preco: 10, regemId: 'p2' },
      { chave: 'pdv:4', preco: 5, regemId: 'p4' },
      { chave: 'pdv:9', preco: 1, regemId: 'p9' },
    ]);
    expect(r.usar).toEqual([
      { chave: 'pdv:1', regemId: 'p1', nome: 'A no Regem', pdv: '1', de: 32.9, para: 29.9 },
      { chave: 'pdv:3', regemId: 'p3', nome: 'C', pdv: '3', de: null, para: 12 },
    ]);
    expect(r.recusas.map((x) => x.chave)).toEqual(['pdv:2', 'pdv:4', 'pdv:9']);
    expect(r.recusas[1].motivo).toMatch(/preços diferentes nos grupos/);
    expect(r.recusas[2].motivo).toMatch(/leia de novo/);
  });
  it('INT-R1-59: a tela confirmou R$ 24 e a leitura de agora diz R$ 32 — nada grava; a recusa leva o valor de agora para confirmar de novo', () => {
    const agora = comparar({
      canal: 'ifood',
      tipo: 'item',
      doApp: [app({ id: 'i0', pdv: '7', nome: 'Combo', precos: [32] })],
      doRegem: [regem({ id: 'p7', nome: 'Combo', codigo: '7', preco: 20 })],
      ignorados: new Set(),
    });
    // Antes: o servidor gravava os R$ 32 da leitura de agora e a tela dizia "R$ 24".
    const r = precosParaUsar(agora, [{ chave: 'pdv:7', preco: 24, regemId: 'p7' }]);
    expect(r.usar).toEqual([]);
    expect(r.recusas).toEqual([
      expect.objectContaining({ chave: 'pdv:7', codigo: 'PRECO_MUDOU', precoAgora: 32, regemAgora: 20, motivo: expect.stringMatching(/mudou para R\$\s?32,00/) }),
    ]);
    // O que a tela mostrou é o que está lá: grava o valor aprovado (o "de" é o do Regem de agora).
    expect(precosParaUsar(agora, [{ chave: 'pdv:7', preco: 32, regemId: 'p7' }]).usar).toEqual([{ chave: 'pdv:7', regemId: 'p7', nome: 'Combo', pdv: '7', de: 20, para: 32 }]);
  });
  it('INT-R1-77: a tela aprovou R$ 25 para o Hambúrguer A (código 101) e o 101 passou ao Hambúrguer B — nada grava, a recusa diz o produto de agora', () => {
    const app101 = [app({ id: 'i0', pdv: '101', nome: 'Hambúrguer', precos: [25] })];
    const antes = comparar({
      canal: 'ifood',
      tipo: 'item',
      doApp: app101,
      doRegem: [regem({ id: 'pA', nome: 'Hambúrguer A', codigo: '101', preco: 19 }), regem({ id: 'pB', nome: 'Hambúrguer B', codigo: '102', preco: 14 })],
      ignorados: new Set(),
    });
    const de101 = (ls: typeof antes) => ls.find((l) => l.chave === 'pdv:101');
    expect(de101(antes)).toMatchObject({ situacao: 'preco', regem: { id: 'pA' } });
    // O cadastro muda: A libera o 101 e o B fica com ele. A chave da linha continua `pdv:101`, o preço do app continua R$ 25.
    const agora = comparar({
      canal: 'ifood',
      tipo: 'item',
      doApp: app101,
      doRegem: [regem({ id: 'pA', nome: 'Hambúrguer A', codigo: '100', preco: 19 }), regem({ id: 'pB', nome: 'Hambúrguer B', codigo: '101', preco: 14 })],
      ignorados: new Set(),
    });
    expect(de101(agora)).toMatchObject({ situacao: 'preco', regem: { id: 'pB' } });
    // A confirmação que a tela mandou (a linha do A): antes gravava R$ 25 no B.
    const r = precosParaUsar(agora, [{ chave: 'pdv:101', preco: 25, regemId: 'pA' }]);
    expect(r.usar).toEqual([]);
    expect(r.recusas).toEqual([
      expect.objectContaining({
        chave: 'pdv:101',
        codigo: 'PRODUTO_MUDOU',
        regemIdAgora: 'pB',
        regemNomeAgora: 'Hambúrguer B',
        motivo: expect.stringMatching(/agora é de "Hambúrguer B" no Regem, não do produto que você confirmou/),
      }),
    ]);
    // O código que não liga mais a produto nenhum: também nada grava.
    const semProduto = comparar({ canal: 'ifood', tipo: 'item', doApp: app101, doRegem: [regem({ id: 'pA', nome: 'Hambúrguer A', codigo: '100', preco: 19 })], ignorados: new Set() });
    expect(precosParaUsar(semProduto, [{ chave: 'pdv:101', preco: 25, regemId: 'pA' }]).recusas).toEqual([
      expect.objectContaining({ codigo: 'PRODUTO_MUDOU', regemIdAgora: null, motivo: expect.stringMatching(/não liga mais ao produto que você confirmou/) }),
    ]);
    // Confirmado de novo para o B (a tela releu): grava no B, que é o que a pessoa viu.
    expect(precosParaUsar(agora, [{ chave: 'pdv:101', preco: 25, regemId: 'pB' }]).usar).toEqual([
      { chave: 'pdv:101', regemId: 'pB', nome: 'Hambúrguer B', pdv: '101', de: 14, para: 25 },
    ]);
  });
  it('INT-R1-86: a prévia do "Ligar" e a gravação pela mesma função — R$ 14 e disponível vistos × R$ 22 e pausado agora', () => {
    expect(previaDoLigar({ pdv: '909', precos: [14], pausado: false })).toEqual({ pdv: '909', preco: 14, pausado: false });
    // Preços diferentes nos grupos (ou nenhum): o do Regem fica — a prévia diz "sem um preço único".
    expect(previaDoLigar({ pdv: '909', precos: [14, 16], pausado: true })).toEqual({ pdv: '909', preco: null, pausado: true });
    expect(previaDoLigar({ pdv: '909', precos: [], pausado: false })).toEqual({ pdv: '909', preco: null, pausado: false });
    const vista = { pdv: '909', preco: 14, pausado: false };
    expect(previaMudou(vista, { pdv: '909', preco: 14, pausado: false })).toEqual([]);
    expect(previaMudou(vista, { pdv: '909', preco: 14.0000001, pausado: false })).toEqual([]); // em centavos
    expect(previaMudou(vista, { pdv: '909', preco: 22, pausado: true })).toEqual(['preco', 'pausa']);
    expect(previaMudou(vista, { pdv: '909', preco: null, pausado: false })).toEqual(['preco']);
    expect(previaMudou(vista, { pdv: '910', preco: 14, pausado: false })).toEqual(['codigo']);
  });
  it('quando ler: o botão sempre (menos segundos depois de ler); sozinha, 1 vez por dia e não logo depois de um erro', () => {
    const agora = new Date('2026-11-11T15:00:00Z');
    const ha = (ms: number) => new Date(agora.getTime() - ms);
    expect(precisaLer({ pediu: true, lidoEm: null, erroEm: null, agora })).toBe(true);
    expect(precisaLer({ pediu: true, lidoEm: ha(10_000), erroEm: null, agora })).toBe(false);
    expect(precisaLer({ pediu: true, lidoEm: ha(31_000), erroEm: ha(1_000), agora })).toBe(true);
    expect(precisaLer({ pediu: false, lidoEm: null, erroEm: null, agora })).toBe(true);
    expect(precisaLer({ pediu: false, lidoEm: ha(23 * 3_600_000), erroEm: null, agora })).toBe(false);
    expect(precisaLer({ pediu: false, lidoEm: ha(24 * 3_600_000), erroEm: null, agora })).toBe(true);
    expect(precisaLer({ pediu: false, lidoEm: null, erroEm: ha(5 * 60_000), agora })).toBe(false);
    expect(precisaLer({ pediu: false, lidoEm: null, erroEm: ha(16 * 60_000), agora })).toBe(true);
  });
});
