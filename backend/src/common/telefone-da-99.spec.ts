import { contatoDa99 } from './telefone-da-99';
import { adaptarDidiFood } from '../modules/delivery/adapters';

// O CONTATO DO CLIENTE DA 99 (o dono, 02/12/2026): até 30/11 o `phone` era o celular do cliente; desde 01/12 vem igual ao
// `virtual_phone_number` (o número da 99 que funciona com o localizador). E o `calling_code` já vem com o "+" — o pedido
// gravava "++55 21…" desde agosto. Os números abaixo são de mentira, no formato que a 99 manda.
const ATE_30_11 = { calling_code: '+55', phone: '21987654321', virtual_phone_number: '02133334444', locator: '12345678', uid: 'u-1' };
const DESDE_01_12 = { calling_code: '+55', phone: '02133334444', virtual_phone_number: '02133334444', locator: '12345678', uid: 'u-1' };

describe('o contato do cliente da 99', () => {
  it('até 30/11: o celular do cliente, com um "+" só; o virtual e o localizador também', () => {
    expect(contatoDa99({ receive_address: ATE_30_11 })).toEqual({
      celular: '+55 21987654321',
      virtual: '+55 2133334444',
      localizador: '12345678',
    });
  });

  it('desde 01/12: o phone igual ao virtual não é celular — fica o virtual (sem o 0) com o localizador', () => {
    expect(contatoDa99({ receive_address: DESDE_01_12 })).toEqual({ celular: null, virtual: '+55 2133334444', localizador: '12345678' });
    // Igual mesmo com o zero só num dos dois.
    expect(contatoDa99({ receive_address: { ...DESDE_01_12, phone: '2133334444' } }).celular).toBeNull();
  });

  it('não é celular: começa com 0, mascarado, curto ou vazio', () => {
    expect(contatoDa99({ receive_address: { calling_code: '+55', phone: '00016007722' } }).celular).toBeNull();
    expect(contatoDa99({ receive_address: { calling_code: '+55', phone: '219****4321' } }).celular).toBeNull();
    expect(contatoDa99({ receive_address: { calling_code: '+55', phone: '4321' } }).celular).toBeNull();
    expect(contatoDa99({ receive_address: {} })).toEqual({ celular: null, virtual: null, localizador: null });
    expect(contatoDa99(null)).toEqual({ celular: null, virtual: null, localizador: null });
  });

  it('a retirada da doc: só o número virtual de 8 dígitos (4020…) e sem o phone — o número nacional, sem DDD nem país', () => {
    expect(contatoDa99({ receive_address: { calling_code: '+55', virtual_phone_number: '40202499', locator: '' } })).toEqual({
      celular: null,
      virtual: '40202499',
      localizador: null,
    });
  });

  it('o código do país com ou sem o "+" (e sem ele, o do Brasil); o raw guardado como texto também', () => {
    expect(contatoDa99({ receive_address: { ...ATE_30_11, calling_code: '55' } }).celular).toBe('+55 21987654321');
    expect(contatoDa99({ receive_address: { ...ATE_30_11, calling_code: undefined } }).celular).toBe('+55 21987654321');
    expect(contatoDa99(JSON.stringify({ receive_address: ATE_30_11 })).celular).toBe('+55 21987654321');
  });

  it('o pedido da 99 no Regem: o celular com um "+" só; sem o celular, o número virtual', () => {
    expect(adaptarDidiFood({ order_id: '1', receive_address: ATE_30_11 }).clienteTelefone).toBe('+55 21987654321');
    expect(adaptarDidiFood({ order_id: '2', receive_address: DESDE_01_12 }).clienteTelefone).toBe('+55 2133334444');
    expect(adaptarDidiFood({ order_id: '3', receive_address: { calling_code: '+55' } }).clienteTelefone).toBeUndefined();
  });
});
