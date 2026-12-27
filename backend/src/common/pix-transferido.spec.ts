import { formaDoCaixa, naoEntraNoCaixa } from './forma-do-caixa';
import { normalizarFormaPagamento } from './formas-pagamento-normaliza';
import { conferenciaDoPixTransferido, conferirPixTransferido, ehPixTransferido, PAGADOR_MAX_LETRAS, PIX_TRANSFERIDO } from './pix-transferido';

// O PIX TRANSFERIDO (pedido do dono, 27/12/2026): vai direto para a conta do dono, com o comprovante visto, e não entra no caixa.

const recusa = (f: () => unknown) => {
  try {
    f();
    return null;
  } catch (e: any) {
    return { status: e.getStatus?.(), code: e.getResponse?.()?.code };
  }
};
const SEM_CONFERENCIA = { status: 400, code: 'PIX_TRANSFERIDO_SEM_CONFERENCIA' };

describe('a forma', () => {
  it('é reconhecida pelo nome em qualquer grafia, e o Pix comum não é ela', () => {
    expect(['Pix transferido', 'pix transferido', 'PIX_TRANSFERIDO', ' pix  transferido '].map(ehPixTransferido)).toEqual(Array(4).fill(true));
    expect(['Pix', 'pix', 'transferencia', 'Pix transferido na loja', '', null, undefined].map(ehPixTransferido)).toEqual(Array(7).fill(false));
  });

  it('no caixa tem chave própria, fora do Pix da maquininha e fora da conta do turno', () => {
    expect(['Pix transferido', 'pix_transferido'].map(formaDoCaixa)).toEqual([PIX_TRANSFERIDO, PIX_TRANSFERIDO]);
    expect(formaDoCaixa('Pix')).toBe('pix');
    expect(['pix_transferido', 'pix', 'dinheiro', 'online'].map(naoEntraNoCaixa)).toEqual([true, false, false, false]);
    expect(normalizarFormaPagamento('Pix transferido')).toEqual({ tipo: 'pix_transferido', label: 'Pix transferido' });
    expect(normalizarFormaPagamento('Pix').tipo).toBe('pix');
  });
});

describe('a conferência de quem recebe', () => {
  it('pede o comprovante visto e a resposta do dono, no valor exato', () => {
    for (const ruim of [undefined, null, 'sim', [], {}, { viuComprovante: 'true', donoConfirmou: true }, { viuComprovante: false, donoConfirmou: true }, { viuComprovante: true }, { viuComprovante: true, donoConfirmou: 'nao' }])
      expect([ruim, recusa(() => conferenciaDoPixTransferido('Pix transferido', ruim))]).toEqual([ruim, SEM_CONFERENCIA]);
    expect(recusa(() => conferenciaDoPixTransferido('Pix transferido', { viuComprovante: true, donoConfirmou: false, pagador: 7 }))).toEqual(SEM_CONFERENCIA);
    expect(recusa(() => conferenciaDoPixTransferido('Pix transferido', { viuComprovante: true, donoConfirmou: false, pagador: 'x'.repeat(PAGADOR_MAX_LETRAS + 1) }))).toEqual(SEM_CONFERENCIA);
  });

  it('o que vai para o livro do caixa não leva quem pagou nem campo a mais; o nome sai à parte', () => {
    expect(conferenciaDoPixTransferido('Pix transferido', { viuComprovante: true, donoConfirmou: false, pagador: '  Marina   de Teste ', cpf: '1' })).toEqual({
      conferencia: { viuComprovante: true, donoConfirmou: false },
      pagador: 'Marina de Teste',
    });
    expect(conferenciaDoPixTransferido('pix transferido', { viuComprovante: true, donoConfirmou: true, pagador: ' ' })?.pagador).toBeNull();
  });

  it('em outra forma, a conferência que vier não é gravada', () => {
    expect(conferenciaDoPixTransferido('Pix', { viuComprovante: true, donoConfirmou: true })).toBeNull();
  });
});

describe('as partes de um recebimento', () => {
  const banco = (ligado: boolean) => {
    const db = { consultas: 0, execute: async () => (db.consultas++, { rows: ligado ? [{ ok: 1 }] : [] }) };
    return db;
  };
  const vista = { viuComprovante: true, donoConfirmou: true };

  it('sem Pix transferido, nem consulta o cadastro', async () => {
    const db = banco(false);
    expect(await conferirPixTransferido(db, 't', [{ forma: 'Dinheiro' }, { forma: undefined }])).toEqual([null, null]);
    expect(db.consultas).toBe(0);
  });

  it('com ele, só passa com a forma ligada pelo dono: senão alguém tiraria dinheiro da contagem só pelo nome', async () => {
    const partes = [{ forma: 'Dinheiro' }, { forma: 'Pix transferido', conferencia: vista }];
    expect(await conferirPixTransferido(banco(true), 't', partes)).toEqual([null, { conferencia: vista, pagador: null }]);
    await expect(conferirPixTransferido(banco(false), 't', partes)).rejects.toMatchObject({ response: { code: 'PIX_TRANSFERIDO_DESLIGADO' } });
  });
});
