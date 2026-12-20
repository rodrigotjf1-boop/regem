import { Logger } from '@nestjs/common';
import { PONTO_SEM_RELOGIO, type CartaoDoDia, type PontoOficialLeitura } from '../../common/ponto-oficial-leitura';
import { cartaoDoDiaDaConta, fonteDoDiaDaConta, foraDaSecullum, lerPontoDoDia } from './fonte-do-ponto';

// DE ONDE VÊM AS BATIDAS DO DIA (contratação, frente 3, fase 8), pelo contrato do ponto oficial: a loja da Secullum (o cartão), a
// do ponto do Regem, o padrão sem relógio e a EXCEÇÃO — que vira "não li" (V37), nunca "sem batida", nem as marcações do Regem num
// dia que é da Secullum.

const LIDO: CartaoDoDia = {
  situacao: 'lido',
  lidoEm: new Date('2027-01-20T12:00:00Z'),
  batidas: [
    { tipo: 'entrada', instante: '2027-01-19T10:00:00-03:00' },
    { tipo: 'saida', instante: '2027-01-19T16:00:00-03:00' },
  ],
  horas: { normais: 360, noturnas: 0, extras: 0 },
};
const NAO_LIDO: CartaoDoDia = { situacao: 'nao_lido', lidoEm: null, batidas: [], horas: null };
const conta = { tenantId: 't-1', unidadeId: 'loja-a', colaboradorId: 'p-1', lojaDaPessoa: 'loja-a', cpf: '529.982.247-25', data: '2027-01-19' };

function ponto(o: Partial<PontoOficialLeitura> = {}): PontoOficialLeitura & { chamadas: string[] } {
  const chamadas: string[] = [];
  const p = {
    ...PONTO_SEM_RELOGIO,
    fonteDoDia: async () => 'secullum' as const,
    cartaoDoDia: async () => LIDO,
    funcionarioNaSecullum: async () => ({ existe: true, lidoEm: new Date() }),
    ...o,
  } as PontoOficialLeitura;
  return {
    chamadas,
    tipoDoRelogioDaLoja: p.tipoDoRelogioDaLoja,
    fonteDoDia: (...a) => (chamadas.push(`fonte ${a.join(' ')}`), p.fonteDoDia(...a)),
    cartaoDoDia: (...a) => (chamadas.push(`cartao ${a.join(' ')}`), p.cartaoDoDia(...a)),
    funcionarioNaSecullum: (...a) => (chamadas.push(`pessoa ${a.join(' ')}`), p.funcionarioNaSecullum(...a)),
  };
}
const quebra = () => Promise.reject(Object.assign(new Error('relation "secullum_loja_periodo" does not exist'), { code: '42P01' }));

describe('a fonte do ponto do dia', () => {
  beforeAll(() => void jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined));
  afterAll(() => jest.restoreAllMocks());

  it('a loja da Secullum: o cartão do dia do turno, pela pessoa', async () => {
    const p = ponto();
    expect(await lerPontoDoDia(p, conta)).toEqual({ fonte: 'secullum', cartao: LIDO, fora: false });
    expect(p.chamadas).toEqual(['fonte t-1 loja-a 2027-01-19', 'cartao t-1 p-1 2027-01-19']);
  });

  it('a loja do ponto do Regem e o padrão sem relógio: nem pergunta pelo cartão', async () => {
    const p = ponto({ fonteDoDia: async () => 'regem' });
    expect(await lerPontoDoDia(p, conta)).toEqual({ fonte: 'regem' });
    expect(p.chamadas).toHaveLength(1);
    expect(await lerPontoDoDia(PONTO_SEM_RELOGIO, conta)).toEqual({ fonte: 'regem' });
  });

  it('o cartão não lido: fora da Secullum só com a lista lida e o CPF fora dela', async () => {
    const semCartao = { cartaoDoDia: async () => NAO_LIDO };
    const fora = ponto({ ...semCartao, funcionarioNaSecullum: async () => ({ existe: false, lidoEm: new Date() }) });
    expect(await lerPontoDoDia(fora, conta)).toEqual({ fonte: 'secullum', cartao: NAO_LIDO, fora: true });
    expect(fora.chamadas[2]).toBe('pessoa t-1 loja-a 52998224725');
    // a lista nunca lida, a pessoa na lista, a lista que não respondeu e o cadastro sem CPF: "não li"
    for (const f of [async () => ({ existe: false, lidoEm: null }), async () => ({ existe: true, lidoEm: new Date() }), quebra])
      expect(await lerPontoDoDia(ponto({ ...semCartao, funcionarioNaSecullum: f }), conta)).toMatchObject({ fora: false });
    expect(await foraDaSecullum(fora, 't-1', 'loja-a', null)).toBe(false);
  });

  it('a pessoa cadastrada em outra loja: o cartão não é o deste turno — "não li", sem perguntar', async () => {
    const p = ponto();
    expect(await lerPontoDoDia(p, { ...conta, lojaDaPessoa: 'loja-b' })).toEqual({ fonte: 'secullum', cartao: NAO_LIDO, fora: false });
    expect(p.chamadas).toHaveLength(1);
  });

  it('a exceção vira "não li": a fonte nula (nunca "regem") e o cartão `nao_lido` (nunca "sem batida")', async () => {
    expect(await fonteDoDiaDaConta(ponto({ fonteDoDia: quebra }), 't-1', 'loja-a', '2027-01-19')).toBeNull();
    expect(await lerPontoDoDia(ponto({ fonteDoDia: quebra }), conta)).toEqual({ fonte: null });
    expect(await cartaoDoDiaDaConta(ponto({ cartaoDoDia: quebra }), 't-1', 'p-1', '2027-01-19')).toEqual(NAO_LIDO);
  });
});
