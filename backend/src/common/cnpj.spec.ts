import {
  cnpjComLetras,
  cnpjComMascara,
  cnpjDoCampo,
  cnpjLimpo,
  cnpjsComLetrasNoTexto,
  cnpjValido,
  raizDoCnpj,
  temCnpjComLetrasNoTexto,
  trocarCnpjComLetrasNoTexto,
} from './cnpj';
import { cnpjValido as cnpjValidoDosValidadores, IsCnpj } from './validadores-br';
import { validateSync } from 'class-validator';

// O CNPJ com letras (alfanumérico — IN RFB 2.119/2022, alterada pela IN RFB 2.229/2024). O exemplo oficial da Receita
// ("Perguntas & Respostas — Novo CNPJ Alfanumérico"): 12.ABC.345/01DE-35. Os CNPJs de exemplo daqui são o oficial e
// números de teste (nenhum é de empresa real).
describe('CNPJ numérico e com letras (AG0, C4)', () => {
  it('o exemplo oficial da Receita fecha os dígitos, com e sem a pontuação, também em minúscula', () => {
    expect(cnpjValido('12.ABC.345/01DE-35')).toBe(true);
    expect(cnpjValido('12ABC34501DE35')).toBe(true);
    expect(cnpjValido('12.abc.345/01de-35')).toBe(true);
    expect(cnpjLimpo('12.abc.345/01de-35')).toBe('12ABC34501DE35');
  });

  it('os dígitos verificadores pela conta da Receita (ASCII − 48, pesos 2 a 9 da direita): 3 e 5 no exemplo', () => {
    expect(cnpjValido('12.ABC.345/01DE-30')).toBe(false);
    expect(cnpjValido('12.ABC.345/01DE-36')).toBe(false);
    expect(cnpjValido('12.ABC.345/01DE-45')).toBe(false);
    // Letra no lugar dos dígitos verificadores nunca vale.
    expect(cnpjValido('12.ABC.345/01DE-3A')).toBe(false);
  });

  it('o CNPJ só de números continua valendo, pela mesma conta', () => {
    expect(cnpjValido('11.222.333/0001-81')).toBe(true);
    expect(cnpjValido('11222333000181')).toBe(true);
    expect(cnpjValido('11.222.333/0001-82')).toBe(false);
    expect(cnpjValido('00000000000000')).toBe(false);
    expect(cnpjValido('AAAAAAAAAAAA00')).toBe(false);
    expect(cnpjValido('123')).toBe(false);
    expect(cnpjValido('')).toBe(false);
    expect(cnpjValido(null)).toBe(false);
  });

  it('o validador dos DTOs (`IsCnpj`) aceita o com letras e recusa o errado, com a mensagem nova', () => {
    expect(cnpjValidoDosValidadores('12.ABC.345/01DE-35')).toBe(true);
    class Dto {
      @IsCnpj()
      cnpj!: string;
    }
    const certo = Object.assign(new Dto(), { cnpj: '12.abc.345/01de-35' });
    expect(validateSync(certo)).toHaveLength(0);
    const errado = Object.assign(new Dto(), { cnpj: '12.ABC.345/01DE-36' });
    const [erro] = validateSync(errado);
    expect(Object.values(erro.constraints ?? {})).toContain('CNPJ inválido (confira os números e as letras).');
  });

  it('o com letras se distingue do só de números; a máscara e a raiz valem para os dois', () => {
    expect(cnpjComLetras('12.ABC.345/01DE-35')).toBe(true);
    expect(cnpjComLetras('11.222.333/0001-81')).toBe(false);
    expect(cnpjComLetras('12.ABC.345/01DE-36')).toBe(false); // com letras, mas não fecha
    expect(cnpjComMascara('12abc34501de35')).toBe('12.ABC.345/01DE-35');
    expect(cnpjComMascara('11222333000181')).toBe('11.222.333/0001-81');
    expect(cnpjComMascara('123')).toBe('123');
    expect(raizDoCnpj('12.ABC.345/01DE-35')).toBe('12ABC345');
    expect(raizDoCnpj('11.222.333/0001-81')).toBe('11222333');
    expect(raizDoCnpj('123')).toBe('');
  });

  it('o campo lido por máquina (foto, certificado): com o rótulo, a pontuação e a minúscula', () => {
    expect(cnpjDoCampo('CNPJ: 12.ABC.345/01DE-35')).toBe('12ABC34501DE35');
    expect(cnpjDoCampo('cnpj nº 12.abc.345/01de-35')).toBe('12ABC34501DE35');
    expect(cnpjDoCampo('11.222.333/0001-81')).toBe('11222333000181');
    expect(cnpjDoCampo('CNPJ 11.222.333/0001-81')).toBe('11222333000181');
    expect(cnpjDoCampo('não li')).toBe('');
  });

  it('no texto: acha o com letras (com e sem pontuação), diz se fecha e deixa o numérico para os outros', () => {
    const { achados, resto } = cnpjsComLetrasNoTexto('fornecedor 12.ABC.345/01DE-35, outro 12abc34501de36 e 11.222.333/0001-81');
    expect(achados).toEqual([
      { cnpj: '12ABC34501DE35', valido: true },
      { cnpj: '12ABC34501DE36', valido: false },
    ]);
    expect(resto).toContain('11.222.333/0001-81');
    expect(resto).not.toContain('ABC');
    expect(trocarCnpjComLetrasNoTexto('CNPJ 12.ABC.345/01DE-35 e 12ABC34501DE36', () => '<cnpj>')).toBe('CNPJ <cnpj> e 12ABC34501DE36');
    expect(temCnpjComLetrasNoTexto('pague ao 12ABC34501DE35')).toBe(true);
    expect(temCnpjComLetrasNoTexto('pague ao 12ABC34501DE36')).toBe(false);
    // Palavra comprida que termina em número não é CNPJ quando não fecha os dígitos.
    expect(temCnpjComLetrasNoTexto('pedido12345678')).toBe(false);
  });
});
