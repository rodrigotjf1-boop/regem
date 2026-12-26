import { faltaNoEndereco, ruaEscrita } from './endereco-da-entrega';

// A regra do endereço digitado no cardápio online (ERR-2008): seis pedidos saíram da loja-piloto só com "R" ou "T". A tela tem a
// mesma regra (`frontend/src/components/loja/cardapio/endereco-da-entrega.ts`), comparada caso a caso no `npm run check:etapas`.
// O pedido recusado antes de existir: `entrega-fora-da-area-pg.spec.ts`.

describe('endereço da entrega do cardápio (ERR-2008)', () => {
  it.each(['R', 'T', 'r', ' R ', 'R.', 'G', 'É', 'Rua', 'RUA', 'Av', 'Av.', 'Avenida da', 'Travessa', 'Rua do', 'Praça', '-', '', null, undefined])(
    'a rua %p não tem nome',
    (rua) => expect(ruaEscrita(rua)).toBe(false),
  );

  it.each(['Rua G', 'R. T', 'Rua E', 'Rua 12', '16', 'R 7', 'Penha', 'Av. Brasil', 'Rua da Paz', 'Travessa São José', 'Estrada do Portela', 'Rua Ó'])(
    'a rua %p tem nome',
    (rua) => expect(ruaEscrita(rua)).toBe(true),
  );

  it('diz o que falta: a rua, o nome dela e o número (ou o complemento, na casa sem número)', () => {
    expect(faltaNoEndereco({ rua: ' ', numero: '10' })).toEqual({ campo: 'rua', mensagem: 'Informe a rua' });
    expect(faltaNoEndereco({ rua: 'R', numero: '10' })).toEqual({ campo: 'rua', mensagem: 'Escreva o nome da rua completo' });
    expect(faltaNoEndereco({ rua: 'Rua das Flores' })).toMatchObject({ campo: 'numero' });
    expect(faltaNoEndereco({ rua: 'Rua das Flores', numero: ' ', referencia: ' ' })).toMatchObject({ campo: 'numero' });
    expect(faltaNoEndereco({ rua: 'Rua das Flores', numero: '10' })).toBeNull();
    expect(faltaNoEndereco({ rua: 'Rua das Flores', referencia: 'Lote 7, portão azul' })).toBeNull();
  });
});
