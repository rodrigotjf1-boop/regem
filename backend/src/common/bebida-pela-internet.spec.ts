import {
  bebidaNoCardapio, bebidaParaOAtendente, DIA_DA_REGRA_DA_BEBIDA, type DadosDaBebida, diasAteOUltimoDia, ehBebidaAlcoolica, lembraBebidaAlcoolica, lerEscolha, oQueONomeDiz,
  pedeBebidaAlcoolica, recusaDaBebida, ULTIMO_DIA_DA_BEBIDA,
} from './bebida-pela-internet';

// A BEBIDA ALCOÓLICA PELA INTERNET: a virada do dia no relógio da loja, a escolha e o que o cadastro diz de cada produto.

const SP = 'America/Sao_Paulo';
const MANAUS = 'America/Manaus';
const ACRE = 'America/Rio_Branco';

describe('a data', () => {
  it('o último dia é 17/03/2027, e a regra começa no seguinte', () => {
    expect([ULTIMO_DIA_DA_BEBIDA, DIA_DA_REGRA_DA_BEBIDA]).toEqual(['2027-03-17', '2027-03-18']);
  });

  it('às 23:59 de 17/03 ainda vende; às 00:00 de 18/03 já saiu, no relógio da loja', () => {
    const antes = new Date('2027-03-18T02:59:59Z');
    const depois = new Date('2027-03-18T03:00:00Z');
    expect(bebidaNoCardapio('tirar', antes, SP)).toBe('vende');
    expect(bebidaNoCardapio('tirar', depois, SP)).toBe('fora');
    expect(bebidaNoCardapio('retirada', antes, SP)).toBe('vende');
    expect(bebidaNoCardapio('retirada', depois, SP)).toBe('so_retirada');
    // A mesma hora em Manaus e no Acre ainda é 17/03.
    expect(bebidaNoCardapio('tirar', depois, MANAUS)).toBe('vende');
    expect(bebidaNoCardapio('tirar', new Date('2027-03-18T04:00:00Z'), MANAUS)).toBe('fora');
    expect(bebidaNoCardapio('tirar', new Date('2027-03-18T04:59:59Z'), ACRE)).toBe('vende');
    expect(bebidaNoCardapio('tirar', new Date('2027-03-18T05:00:00Z'), ACRE)).toBe('fora');
    // Sem o fuso, e com um que não existe: o da operação.
    expect(bebidaNoCardapio('tirar', depois, null)).toBe('fora');
    expect(bebidaNoCardapio('tirar', antes, 'Lugar/Nenhum')).toBe('vende');
  });

  it('sem escolha, e com "continuar vendendo", nada sai sozinho', () => {
    const muitoDepois = new Date('2028-01-01T12:00:00Z');
    expect(bebidaNoCardapio(null, muitoDepois, SP)).toBe('vende');
    expect(bebidaNoCardapio('seguir', muitoDepois, SP)).toBe('vende');
    expect([lerEscolha('tirar'), lerEscolha('TIRAR'), lerEscolha(''), lerEscolha(null)]).toEqual(['tirar', null, null, null]);
  });

  it('os dias que faltam, contados no relógio da loja', () => {
    expect(diasAteOUltimoDia(new Date('2027-01-11T14:10:00Z'), SP)).toBe(65); // o HOJE do protótipo
    expect(diasAteOUltimoDia(new Date('2027-03-18T02:59:00Z'), SP)).toBe(0);
    expect(diasAteOUltimoDia(new Date('2027-03-18T03:00:00Z'), SP)).toBe(-1);
  });
});

const p = (nome: string, o: Partial<DadosDaBebida> = {}): DadosDaBebida => ({ nome, alcool: null, resposta: null, ...o });

describe('o nome só faz perguntar', () => {
  it('sem ninguém ter respondido, a que tem cara de bebida alcoólica falta marcar', () => {
    for (const n of [
      'Cerveja long neck', 'Cerveja Pilsen 600 ml', 'Chope 300 ml', 'Vinho da casa, garrafa', 'Vinho da casa, taça', 'Caipirinha de limão', 'Caipiroska de morango', 'Gin tônica', 'IPA da casa',
      'Heineken 330ml', 'Malzbier', 'Batida de morango', 'Batida de coco', 'Dose de cachaça', 'Balde de cerveja com batata', 'Whisky 12 anos', 'Licor de jabuticaba', 'Aperol Spritz', 'Saquê',
      'Combo 2 cervejas', 'Bebida alcoólica do dia', 'Espumante brut',
    ])
      expect([n, ehBebidaAlcoolica(p(n))]).toEqual([n, 'falta']);
  });

  it('a que diz que não tem, a que não é e a comida não viram pergunta', () => {
    for (const n of [
      'Cerveja sem álcool', 'Heineken 0,0', 'Cerveja zero álcool 350 ml', 'Caldo de cana', 'Ginger ale', 'Água tônica', 'Frango na cerveja', 'Molho de vinho', 'Filé ao molho de vinho', 'Risoto ao vinho branco',
      'Costelinha ao bourbon', 'Burger com molho bourbon', 'Vinagre de vinho tinto', 'Copo para chopp 300 ml', 'Suco de uva integral', 'Coca-Cola lata', 'Guaraná long neck 250 ml', 'Frango caipira', 'Milkshake de morango',
      'Bombom de licor', 'Bolo de cachaça', 'Mate gelado', 'Kombucha', 'Batata frita', 'Ovo caipira', 'X-bacon', 'Sour cream', 'Pão de queijo', '',
    ])
      expect([n, ehBebidaAlcoolica(p(n))]).toEqual([n, 'nao']);
  });

  it('o nome que pode ser as duas coisas pergunta: a comida que vem com a bebida', () => {
    for (const n of ['Burger + chopp', 'Burger com cerveja', 'Porção de batata e chope', 'Pizza com vinho', 'Combo burger chope']) {
      expect([n, oQueONomeDiz(n)]).toEqual([n, 'as_duas']);
      expect([n, ehBebidaAlcoolica(p(n)), ehBebidaAlcoolica(p(n, { alcool: 'sim' }))]).toEqual([n, 'falta', 'falta']);
    }
  });

  it('o código fiscal e o grupo também perguntam, e nunca respondem', () => {
    expect(ehBebidaAlcoolica(p('Vila Velha 600', { ncm: '2203.00.00' }))).toBe('falta');
    expect(ehBebidaAlcoolica(p('Vila Velha 600', { grupo: 'Cervejas especiais' }))).toBe('falta');
    expect(ehBebidaAlcoolica(p('Vila Velha 600', { grupo: 'Bebidas' }))).toBe('nao');
    expect(ehBebidaAlcoolica(p('Coca-Cola', { ncm: '22021000', grupo: 'Bebidas' }))).toBe('nao');
  });
});

describe('com a marca "contém álcool"', () => {
  it('a bebida é bebida, e a comida com álcool nunca sai do cardápio por ela', () => {
    const tem = { alcool: 'sim' as const };
    for (const n of ['Cerveja long neck', 'Caipirinha de limão', 'Vinho da casa, taça', 'Dose de cachaça']) expect([n, ehBebidaAlcoolica(p(n, tem))]).toEqual([n, 'sim']);
    for (const n of ['Burger bourbon', 'Smash Kentucky', 'Frango na cerveja', 'Costela ao barbecue', 'Pudim de licor', 'Sorvete de rum com passas']) expect([n, ehBebidaAlcoolica(p(n, tem))]).toEqual([n, 'nao']);
    // Sem nome que diga, o grupo e o código dizem; sem nada, alguém responde.
    expect(ehBebidaAlcoolica(p('Especial da casa', { ...tem, grupo: 'Drinques' }))).toBe('sim');
    expect(ehBebidaAlcoolica(p('Especial da casa', { ...tem, grupo: 'Hambúrgueres' }))).toBe('nao');
    expect(ehBebidaAlcoolica(p('Especial da casa', { ...tem, ncm: '22087000' }))).toBe('sim');
    expect(ehBebidaAlcoolica(p('Especial da casa', { ...tem, grupo: 'Bebidas' }))).toBe('falta');
    expect(ehBebidaAlcoolica(p('Especial da casa', tem))).toBe('falta');
  });

  it('a resposta da pessoa vence o nome, a marca e o código', () => {
    expect(ehBebidaAlcoolica(p('Cerveja long neck', { alcool: 'sim', resposta: false }))).toBe('nao');
    expect(ehBebidaAlcoolica(p('Especial da casa', { resposta: true }))).toBe('sim');
    expect(ehBebidaAlcoolica(p('Burger com cerveja', { alcool: 'sim', resposta: false }))).toBe('nao');
    expect(ehBebidaAlcoolica(p('Cerveja long neck', { alcool: 'nao', ncm: '22030000' }))).toBe('nao');
  });

  it('a "Cerveja sem álcool" lembra a bebida, e entra na lista quando alguém respondeu', () => {
    expect(lembraBebidaAlcoolica({ nome: 'Cerveja sem álcool' })).toBe(true);
    expect(lembraBebidaAlcoolica({ nome: 'Frango na cerveja' })).toBe(false);
    expect(lembraBebidaAlcoolica({ nome: 'Coca-Cola', grupo: 'Bebidas' })).toBe(false);
  });
});

describe('o que o cliente pede ao atendente', () => {
  it.each(['cerveja', 'uma cerveja', '2 cervejas long neck', 'quero um chope', 'vinho tinto', 'caipirinha de limão', 'balde de cerveja com batata', 'gin tônica', 'malzbier', 'batida de vodka'])('"%s" é bebida alcoólica', (t) => {
    expect(pedeBebidaAlcoolica(t)).toBe(true);
  });
  it.each([
    'cerveja sem álcool', 'heineken 0.0', 'cerveja zero álcool', 'caldo de cana', 'ginger ale', 'frango na cerveja', 'molho de vinho', 'batida de morango', 'água tônica',
    'burger bourbon', 'refrigerante', 'suco de uva', '', null, undefined,
  ])('"%s" não é', (t) => {
    expect(pedeBebidaAlcoolica(t)).toBe(false);
  });
});

describe('o que se escreve', () => {
  it('a recusa diz qual e o que fazer', () => {
    expect(recusaDaBebida('fora', ['Cerveja long neck', 'Vinho da casa', 'Cerveja long neck'])).toBe(
      'Cerveja long neck e Vinho da casa: bebida alcoólica é só na loja, para maiores de 18 anos. Tire do pedido para continuar.',
    );
    expect(recusaDaBebida('so_retirada', ['Chope'])).toBe('Chope: bebida alcoólica é só para retirar na loja, com documento com foto. Tire do pedido ou escolha retirar.');
  });

  it('o atendente só ouve falar disso quando a regra vale nesta loja, e nunca diz que acabou', () => {
    expect(bebidaParaOAtendente('vende')).toBe('');
    for (const como of ['fora', 'so_retirada'] as const) {
      const t = bebidaParaOAtendente(como);
      expect(t).toContain('maior');
      expect(t).toMatch(/Nunca escreva que ela acabou/);
      expect(t).toMatch(/resto/);
    }
  });
});
