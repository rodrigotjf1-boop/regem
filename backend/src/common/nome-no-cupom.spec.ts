import { apelidoNoCupom } from './nome-no-cupom';

// ERR-2024 (26/12/2026): o cupom do cliente dizia "Operador: <nome completo>". Nomes fictícios.
describe('apelidoNoCupom', () => {
  it('sai o login da pessoa', () => {
    expect(apelidoNoCupom({ usuario: 'aninha', nome: 'Ana Fictícia da Silva' })).toBe('aninha');
    expect(apelidoNoCupom({ usuario: ' caixa2 ', nome: 'Ana Fictícia da Silva' })).toBe('caixa2');
  });

  it('sem login, ou com e-mail, telefone ou documento no lugar dele: só o primeiro nome, nunca o completo', () => {
    for (const usuario of [null, undefined, '', '  ', 'ana@exemplo.invalid', '00000000000', '(00) 00000-0000', '000.000.000-00'])
      expect(apelidoNoCupom({ usuario, nome: '  Ana Fictícia da Silva ' })).toBe('Ana');
  });

  it('sem pessoa ou sem nome: a linha não sai', () => {
    expect([apelidoNoCupom(null), apelidoNoCupom(undefined), apelidoNoCupom({ usuario: null, nome: ' ' })]).toEqual([null, null, null]);
  });
});
