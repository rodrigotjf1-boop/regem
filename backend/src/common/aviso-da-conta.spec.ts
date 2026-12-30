import { avisosQueSeguiram } from './aviso-da-conta';

// O MOTIVO QUE VEM JUNTO DA VENDA: a venda vale mais que ele. O que não tem a forma sai calado, e nada aqui lança.
describe('avisosQueSeguiram', () => {
  it('um motivo por cobrança, numa linha só e com até 200 letras', () => {
    expect(avisosQueSeguiram([{ cobranca: 'couvert', motivo: '  Tem   show\nhoje ' }, { cobranca: 'balcao', motivo: 'x'.repeat(500) }])).toEqual([
      { cobranca: 'couvert', motivo: 'Tem show hoje' }, { cobranca: 'balcao', motivo: 'x'.repeat(200) },
    ]);
    expect(avisosQueSeguiram([{ cobranca: 'multa', motivo: 'Primeiro' }, { cobranca: 'multa', motivo: 'O último vale' }])).toEqual([{ cobranca: 'multa', motivo: 'O último vale' }]);
  });

  it.each([undefined, null, 'couvert', 7, {}, [null], ['couvert'], [{ cobranca: 'couvert' }], [{ cobranca: 'couvert', motivo: '  ' }], [{ cobranca: 'couvert', motivo: { a: 1 } }], [{ cobranca: 'precos', motivo: 'Não avisa' }]])(
    'o que não tem a forma sai calado: %j',
    (v) => expect(avisosQueSeguiram(v)).toEqual([]),
  );

  it('uma lista enorme não segura a venda: só as 20 primeiras são olhadas', () => {
    expect(avisosQueSeguiram([...Array.from({ length: 20 }, () => ({})), { cobranca: 'couvert', motivo: 'Tem show' }])).toEqual([]);
  });
});
