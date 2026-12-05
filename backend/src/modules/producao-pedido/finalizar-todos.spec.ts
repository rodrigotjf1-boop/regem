import { randomUUID } from 'node:crypto';
import { ProducaoPedidoController } from './producao-pedido.controller';
import { LIMITE_DO_FINALIZAR, lerPedidoDoFinalizar } from './finalizar-todos';
import { fluxoDaLoja, motivoSemProximaEtapa, proximaEtapa } from '../../common/etapas-do-kds';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Auditoria do KDS, PROMPT ÚNICO, rodada 1 (03/12/2026) — frente A, sem banco:
//  • KDS-R1-51: 501 cartões no "Finalizar todos" — a rota cortava em 500 calada (o 501º ficava em preparo, fora da resposta);
//    agora recusa ANTES de avançar qualquer um, e a tela manda em partes (o `check:kds` confere a tela);
//  • KDS-R1-43: o corpo da tela de hoje (`cartoes` com a etapa, a estação e a revisão vistas) — V158, cada recusa com o motivo;
//  • KDS-R1-44: a próxima etapa pela ordem fixa, parando na seguinte que a loja usa.
const uuids = (n: number) => Array.from({ length: n }, () => randomUUID());
const visto = (id = randomUUID(), o: Record<string, unknown> = {}) => ({ id, de: 'recebido', destino: null, revisao: null, ...o });

describe('KDS-R1-51: o limite do "Finalizar todos" é dito, nunca cortado calado', () => {
  const user: any = { tenantId: randomUUID(), colaboradorId: randomUUID(), categoria: 'gerente' };
  const rota = () => {
    const chamadas: any[] = [];
    const ctl = new ProducaoPedidoController({ limparFila: async (...a: any[]) => (chamadas.push(a), { ok: true }) } as any);
    return { ctl, chamadas };
  };

  it('501 ids: 400 antes de qualquer avanço (antes: o serviço recebia 500 e o 501º sumia da resposta)', async () => {
    const { ctl, chamadas } = rota();
    expect(() => ctl.limpar(user, null, { ids: uuids(LIMITE_DO_FINALIZAR + 1) })).toThrow(/São 501 cartões; o "Finalizar todos" leva no máximo 500/);
    expect(chamadas).toHaveLength(0);
  });

  it('501 cartões vistos: o mesmo 400; 500 passam inteiros ao serviço, com o que a tela viu', async () => {
    const { ctl, chamadas } = rota();
    const muitos = uuids(LIMITE_DO_FINALIZAR + 1).map((id) => visto(id));
    expect(() => ctl.limpar(user, null, { ids: muitos.map((c) => c.id), cartoes: muitos })).toThrow(/no máximo 500/);
    const quinhentos = muitos.slice(0, LIMITE_DO_FINALIZAR);
    await ctl.limpar(user, null, { ids: quinhentos.map((c) => c.id), cartoes: quinhentos });
    expect(chamadas).toHaveLength(1);
    const opts = chamadas[0][2];
    expect(opts.ids).toHaveLength(LIMITE_DO_FINALIZAR);
    expect(opts.vistos).toHaveLength(LIMITE_DO_FINALIZAR);
    expect(opts.vistos[499]).toEqual(quinhentos[499]);
  });

  it('o Mister (sem lista) e a tela antiga (só ids) seguem como antes', async () => {
    const { ctl, chamadas } = rota();
    await ctl.limpar(user, null, { setorId: 'x' });
    const ids = uuids(3);
    await ctl.limpar(user, null, { ids });
    expect(chamadas[0][2]).toMatchObject({ ids: undefined, vistos: undefined, setorId: 'x' });
    expect(chamadas[1][2]).toMatchObject({ ids, vistos: undefined });
  });
});

describe('KDS-R1-43: o corpo do "Finalizar todos" (V158)', () => {
  it('a tela de hoje: ids e cartões vistos (etapa viva, estação uuid ou nula, revisão do conteúdo)', () => {
    const a = visto(randomUUID(), { de: 'preparo', destino: randomUUID(), revisao: '2026-12-03T22:00:00.123Z' });
    const b = visto();
    expect(lerPedidoDoFinalizar({ ids: [a.id, b.id], cartoes: [a, b] })).toEqual({ ids: [a.id, b.id], cartoes: [a, b] });
    expect(lerPedidoDoFinalizar({ cartoes: [b] })).toEqual({ ids: [b.id], cartoes: [b] });
    expect(lerPedidoDoFinalizar({})).toEqual({});
    expect(lerPedidoDoFinalizar({ ids: [] })).toEqual({ ids: [] });
  });

  it.each([
    ['ids que não é lista (antes: valia como "a fila inteira")', { ids: 'abc' }, /lista de cartões .* é inválida/],
    ['id que não é uuid', { ids: ['abc'] }, /Cartão inválido/],
    ['cartões que não é lista', { cartoes: {} }, /lista de cartões .* é inválida/],
    ['cartão sem id', { cartoes: [{ de: 'recebido', destino: null, revisao: null }] }, /Cartão inválido/],
    ['cartão repetido', { cartoes: [visto('6f1c2b8e-1d2a-4c3b-9e4f-5a6b7c8d9e0f'), visto('6f1c2b8e-1d2a-4c3b-9e4f-5a6b7c8d9e0f')] }, /repetido/],
    ['etapa morta ou desconhecida', { cartoes: [visto(randomUUID(), { de: 'entregue' })] }, /Etapa do cartão inválida/],
    ['estação que não é uuid', { cartoes: [visto(randomUUID(), { destino: 'chapa' })] }, /Estação do cartão inválida/],
    ['estação ausente', { cartoes: [{ id: randomUUID(), de: 'recebido', revisao: null }] }, /Estação do cartão inválida/],
    ['revisão torta', { cartoes: [visto(randomUUID(), { revisao: 'ontem' })] }, /Revisão do cartão inválida/],
    ['revisão ausente', { cartoes: [{ id: randomUUID(), de: 'recebido', destino: null }] }, /Revisão do cartão inválida/],
    ['ids que não conferem com os cartões', { ids: [randomUUID()], cartoes: [visto()] }, /não confere/],
  ])('recusa (400) %s', (_nome, corpo, motivo) => {
    expect(() => lerPedidoDoFinalizar(corpo)).toThrow(motivo);
  });
});

describe('KDS-R1-44: a próxima etapa pela ordem fixa (a mesma regra do botão da tela)', () => {
  it('o cartão numa etapa que a loja desligou sai para a seguinte ligada; o fim é o fim', () => {
    const semPreparo = fluxoDaLoja({ usaPreparo: false, usaEntregue: true });
    expect(semPreparo).toEqual(['recebido', 'pronto', 'entregue']);
    expect(proximaEtapa(semPreparo, 'preparo')).toBe('pronto'); // antes: "Pedido já concluído." e preso
    expect(proximaEtapa(semPreparo, 'recebido')).toBe('pronto');
    const tudo = fluxoDaLoja({});
    expect(tudo).toEqual(['recebido', 'preparo', 'pronto', 'entregue']);
    expect(proximaEtapa(tudo, 'recebido')).toBe('preparo');
    expect(proximaEtapa(tudo, 'pronto')).toBe('entregue');
    expect(proximaEtapa(fluxoDaLoja({ usaEntregue: false }), 'pronto')).toBeNull();
    expect(proximaEtapa(tudo, 'entregue')).toBeNull();
    expect(proximaEtapa(tudo, 'cancelado')).toBeNull();
    expect(motivoSemProximaEtapa('pronto')).toBe('Pedido já concluído.');
    expect(motivoSemProximaEtapa('cancelado')).toMatch(/etapa que o KDS não conhece/);
  });
});
