import { parcelaDaChave } from './tef.service';

// FIN-R10-01 (auditoria do Financeiro, rodada 10): a reserva da cobrança por parcela lê a VENDA e a PARCELA da chave que o PDV monta —
// `<chave da venda>:p<posição da parte>:<tentativa>` (`chaveDaCobranca` em `frontend/src/lib/balcao.ts`; o `check-balcao.mjs` confere
// o mesmo formato). A chave de outro formato (PDV antigo) não tem parcela: só a chave inteira deduplica, como antes.
describe('a venda e a parcela da chave da cobrança (FIN-R10-01)', () => {
  const venda = '3f1c9a2e-7b4d-4c1a-9e8f-0a1b2c3d4e5f';

  it('a chave do PDV: a venda e a posição da parte, qualquer que seja a tentativa', () => {
    expect(parcelaDaChave(`${venda}:p0:a1b2c3d4`)).toEqual({ venda, parte: 0 });
    expect(parcelaDaChave(`${venda}:p1:abaDois02`)).toEqual({ venda, parte: 1 });
    expect(parcelaDaChave(`${venda}:p12:x`)).toEqual({ venda, parte: 12 });
  });

  it('sem o formato (PDV antigo, lixo, outro tipo): sem parcela', () => {
    for (const chave of ['chave-antiga-12345', `${venda}:x1:abc`, `${venda}:p:abc`, `${venda}:p123:abc`, 'curta', '', null, undefined, 42, `${venda}:p1:`])
      expect(parcelaDaChave(chave as any)).toBeNull();
  });
});
