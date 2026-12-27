import { chaveDePessoa } from './a-pessoa';

describe('de quem é o telefone', () => {
  it('o mesmo número escrito de vários jeitos dá uma chave só; o que não é de uma pessoa não dá nenhuma', () => {
    const jeitos = ['11987654321', '1187654321', '+55 (11) 98765-4321', '+55 11 8765-4321', '0055 11 98765 4321', '011987654321'];
    expect(new Set(jeitos.map(chaveDePessoa))).toEqual(new Set(['11987654321']));
    expect(chaveDePessoa('(11) 3123-4567')).toBe('1131234567');
    // A central do aplicativo, o de enfeite, o curto, o vazio e o que fica no lugar do apagado.
    expect(['0800 700 0800', '(11) 99999-9999', '11 98888-8888', '4004-1234', '', null, 'apagado ghij'].map(chaveDePessoa)).toEqual([null, null, null, null, null, null, null]);
  });
});
