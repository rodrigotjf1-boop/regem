import { identidadeDaLoja, type LinhaFiscal } from './identidade-da-loja';

// C6 do AG0: a razão social e o CNPJ da ficha "Informações da loja" do cardápio público.
describe('identidadeDaLoja — quem vende no cardápio', () => {
  const LOJA = 'loja-1';
  const filial: LinhaFiscal = { unidadeId: LOJA, ativo: true, cnpj: '11.444.777/0001-61', razaoSocial: 'Filial Centro Ltda' };
  const matriz: LinhaFiscal = { unidadeId: null, ativo: true, cnpj: '11222333000181', razaoSocial: 'Matriz Alimentos Ltda' };

  it('a configuração fiscal da loja vence a da empresa inteira', () => {
    expect(identidadeDaLoja([matriz, filial], LOJA, null)).toEqual({ razaoSocial: 'Filial Centro Ltda', cnpj: '11444777000161' });
  });

  it('sem a da loja, a da empresa inteira', () => {
    expect(identidadeDaLoja([matriz], LOJA, null)).toEqual({ razaoSocial: 'Matriz Alimentos Ltda', cnpj: '11222333000181' });
  });

  it('a ligada vem antes da desligada na mesma loja', () => {
    const desligada: LinhaFiscal = { ...filial, ativo: false, cnpj: '11222333000181', razaoSocial: 'Antiga Ltda' };
    expect(identidadeDaLoja([desligada, filial], LOJA, null).razaoSocial).toBe('Filial Centro Ltda');
  });

  it('CNPJ inválido na fiscal não sai; cai no documento do cardápio quando ele é CNPJ', () => {
    const errada: LinhaFiscal = { unidadeId: LOJA, ativo: true, cnpj: '11444777000100', razaoSocial: 'Sem inscrição Ltda' };
    expect(identidadeDaLoja([errada], LOJA, '11.222.333/0001-81')).toEqual({ razaoSocial: 'Sem inscrição Ltda', cnpj: '11222333000181' });
  });

  it('o CNPJ com letras sai em maiúscula e sem pontuação', () => {
    expect(identidadeDaLoja([], LOJA, '12.abc.345/01de-35')).toEqual({ razaoSocial: null, cnpj: '12ABC34501DE35' });
  });

  it('CPF nunca sai (dado pessoal do dono)', () => {
    expect(identidadeDaLoja([], LOJA, '529.982.247-25')).toEqual({ razaoSocial: null, cnpj: null });
    const comCpf: LinhaFiscal = { unidadeId: LOJA, ativo: true, cnpj: '52998224725', razaoSocial: 'Fulano' };
    expect(identidadeDaLoja([comCpf], LOJA, null).cnpj).toBeNull();
  });

  it('a filial não leva a razão social de outra inscrição', () => {
    const filialSemNome: LinhaFiscal = { ...filial, razaoSocial: '   ' };
    expect(identidadeDaLoja([matriz, filialSemNome], LOJA, null)).toEqual({ razaoSocial: null, cnpj: '11444777000161' });
  });

  it('nada cadastrado: os dois vazios', () => {
    expect(identidadeDaLoja([], null, null)).toEqual({ razaoSocial: null, cnpj: null });
    expect(identidadeDaLoja([], null, '')).toEqual({ razaoSocial: null, cnpj: null });
  });
});
