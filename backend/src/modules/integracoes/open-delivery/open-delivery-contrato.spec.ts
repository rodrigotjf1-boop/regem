import {
  CODIGOS_DO_CANCELAMENTO_OD,
  codigoDoCancelamentoOD,
  corpoDoCancelamentoOD,
  OpenDeliveryService,
  situacaoPeloUltimoEvento,
} from './open-delivery.service';
import { esperaDaConfirmacaoMs } from './confirmacao-pendente';
import { adaptarOpenDelivery, observacaoDoItemOpenDelivery } from '../../delivery/adapters';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O contrato do Delivery Direto (Open Delivery) nos pontos da auditoria de Integrações R1 refeita (03/12/2026), sem banco.
// Fontes: a spec oficial do Open Delivery 1.0.1 e 1.7.1 (abrasel-nacional.github.io/opendelivery, `openapi.yaml`) e a spec do
// Delivery Direto (deliverydireto.com.br/open-delivery-api/docs/openapi.yaml).

describe('INT-R1-47 — o corpo do requestCancellation', () => {
  it('leva os três campos obrigatórios (reason, code, mode); antes ia sem `mode` e com `code: OTHER` (fora da lista)', () => {
    const corpo = corpoDoCancelamentoOD('Loja fechada', 'MANUAL');
    expect(corpo).toEqual({ reason: 'Loja fechada', code: 'OUTSIDE_DELIVERY_HOURS', mode: 'MANUAL' });
    expect((CODIGOS_DO_CANCELAMENTO_OD as readonly string[]).includes('OTHER')).toBe(false);
  });

  it('`mode` só da lista (AUTO | MANUAL): outro valor não sai', () => {
    expect(corpoDoCancelamentoOD('x', 'AUTO').mode).toBe('AUTO');
    expect(() => corpoDoCancelamentoOD('x', 'manual' as any)).toThrow('fora da lista');
    expect(() => corpoDoCancelamentoOD('x', undefined as any)).toThrow('fora da lista');
  });

  it('motivo vazio vira o texto padrão (o `reason` é obrigatório)', () => {
    expect(corpoDoCancelamentoOD('  ', 'MANUAL').reason).toBe('Cancelado pela loja');
    expect(corpoDoCancelamentoOD(undefined, 'MANUAL').reason).toBe('Cancelado pela loja');
  });

  // Uma linha por código da lista oficial (V20): o motivo escrito na loja que leva a cada um.
  it.each([
    ['Erro no sistema', 'SYSTEMIC_ISSUES'],
    ['Pedido duplicado', 'DUPLICATE_APPLICATION'],
    ['Item indisponível', 'UNAVAILABLE_ITEM'],
    ['Sem entregador agora', 'RESTAURANT_WITHOUT_DELIVERY_PERSON'],
    ['Cardápio desatualizado', 'OUTDATED_MENU'],
    ['Fora da área de entrega', 'ORDER_OUTSIDE_THE_DELIVERY_AREA'],
    ['Cliente bloqueado por fraude', 'BLOCKED_CUSTOMER'],
    ['Loja fechada (autorizado por Gerente)', 'OUTSIDE_DELIVERY_HOURS'],
    ['Problema na cozinha', 'INTERNAL_DIFFICULTIES_OF_THE_RESTAURANT'],
    ['Endereço em área de risco', 'RISK_AREA'],
  ])('"%s" → %s', (motivo, codigo) => {
    expect(codigoDoCancelamentoOD(motivo)).toBe(codigo);
    expect(CODIGOS_DO_CANCELAMENTO_OD).toContain(codigo);
  });

  it('a lista do Regem tem os 10 códigos comuns da 1.1.1 à 1.7.1 (DELIVERY_PROBLEM fica de fora: não existe antes da 1.2.0)', () => {
    expect([...CODIGOS_DO_CANCELAMENTO_OD].sort()).toEqual(
      [
        'BLOCKED_CUSTOMER',
        'DUPLICATE_APPLICATION',
        'INTERNAL_DIFFICULTIES_OF_THE_RESTAURANT',
        'ORDER_OUTSIDE_THE_DELIVERY_AREA',
        'OUTDATED_MENU',
        'OUTSIDE_DELIVERY_HOURS',
        'RESTAURANT_WITHOUT_DELIVERY_PERSON',
        'RISK_AREA',
        'SYSTEMIC_ISSUES',
        'UNAVAILABLE_ITEM',
      ],
    );
  });

  it('o método devolve o resultado: true só com 2xx; 400 e a falha de transporte = false', async () => {
    const od: any = new OpenDeliveryService({} as any);
    od.logger = { warn: () => undefined };
    const corpos: any[] = [];
    let status = 202;
    od.req = async (_ig: any, _p: string, init: any) => (corpos.push(JSON.parse(init.body)), { status, ok: status < 300 });
    expect(await od.cancelar({}, 'o1', 'Loja fechada')).toBe(true);
    expect(corpos[0]).toEqual({ reason: 'Loja fechada', code: 'OUTSIDE_DELIVERY_HOURS', mode: 'MANUAL' }); // MANUAL é o padrão
    status = 400;
    expect(await od.cancelar({}, 'o1', 'Loja fechada', 'MANUAL')).toBe(false);
    od.req = async () => {
      throw new TypeError('fetch failed');
    };
    expect(await od.cancelar({}, 'o1', 'Loja fechada', 'MANUAL')).toBe(false);
  });
});

describe('INT-R1-41 — o estado do pedido no canal pelo `lastEvent` e a confirmação conferida', () => {
  // Uma linha por valor da lista oficial do `lastEvent` (spec do Delivery Direto, `OrderDetails.lastEvent`) — V20.
  it.each([
    ['CREATED', 'aguardando'],
    ['CONFIRMED', 'confirmado'],
    ['DISPATCHED', 'confirmado'],
    ['READY_FOR_PICKUP', 'confirmado'],
    ['PICKED_UP', 'confirmado'],
    ['DELIVERED', 'confirmado'],
    ['CONCLUDED', 'confirmado'],
    ['CANCELLED', 'cancelado'],
  ])('lastEvent %s → %s', (ev, situacao) => {
    expect(situacaoPeloUltimoEvento(ev)).toBe(situacao);
  });

  it('ausente ou fora da lista: não se conclui nada', () => {
    for (const v of [undefined, null, '', 'confirmed', 'CANCELLATION_REQUESTED', 7]) expect(situacaoPeloUltimoEvento(v)).toBe('nao_lida');
  });

  it('a confirmação devolve o que o canal respondeu: 202 aceito, 404 inexistente, 503/422/sem resposta = falhou', async () => {
    const od: any = new OpenDeliveryService({} as any);
    let r: any = { status: 202, ok: true };
    od.req = async () => r;
    expect(await od.confirmar({}, 'o1', '61')).toMatchObject({ resultado: 'aceito', status: 202 });
    r = { status: 404, ok: false };
    expect(await od.confirmar({}, 'o1', '61')).toMatchObject({ resultado: 'inexistente', status: 404 });
    r = { status: 503, ok: false };
    expect(await od.confirmar({}, 'o1', '61')).toMatchObject({ resultado: 'falhou', status: 503, motivo: 'HTTP 503' });
    r = { status: 422, ok: false };
    expect(await od.confirmar({}, 'o1', '61')).toMatchObject({ resultado: 'falhou', status: 422 });
    od.req = async () => {
      throw new TypeError('fetch failed');
    };
    expect(await od.confirmar({}, 'o1', '61')).toMatchObject({ resultado: 'falhou', status: null });
  });

  it('a espera entre as tentativas cresce até 10 min e nunca descarta', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 50].map(esperaDaConfirmacaoMs)).toEqual([30_000, 60_000, 120_000, 240_000, 480_000, 600_000, 600_000, 600_000]);
  });
});

describe('INT-R1-48 — a instrução de preparo do item', () => {
  it('o exemplo oficial: `specialInstructions: "Sem cebola"` vira a observação do item (antes: vazia)', () => {
    const n = adaptarOpenDelivery({ items: [{ name: 'X-Burger', quantity: 1, totalPrice: { value: 30 }, specialInstructions: 'Sem cebola' }] });
    expect(n.itens[0].observacao).toBe('Sem cebola');
  });

  it('os campos já aceitos continuam, sem repetir o mesmo texto; a opção entra com o nome', () => {
    expect(observacaoDoItemOpenDelivery({ observation: 'Bem passado' })).toBe('Bem passado');
    expect(observacaoDoItemOpenDelivery({ observations: 'Sem gelo' })).toBe('Sem gelo');
    expect(observacaoDoItemOpenDelivery({ specialInstructions: 'Sem cebola', observation: 'Sem cebola' })).toBe('Sem cebola');
    expect(observacaoDoItemOpenDelivery({ specialInstructions: 'Sem cebola', observation: 'Bem passado' })).toBe('Sem cebola · Bem passado');
    expect(observacaoDoItemOpenDelivery({ options: [{ name: 'Bacon', specialInstructions: 'crocante' }] })).toBe('Bacon: crocante');
    expect(observacaoDoItemOpenDelivery({ optionsGroups: [{ options: [{ name: 'Molho', specialInstructions: 'à parte' }] }] })).toBe('Molho: à parte');
  });

  it('sem texto nenhum: sem observação (nada de texto vazio)', () => {
    expect(observacaoDoItemOpenDelivery({})).toBeUndefined();
    expect(observacaoDoItemOpenDelivery({ specialInstructions: '   ', observation: null })).toBeUndefined();
  });
});
