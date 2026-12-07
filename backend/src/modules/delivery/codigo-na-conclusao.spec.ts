import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  concluirPulaOCodigo,
  pedeCodigoNaEntrega,
  presidenteConcluiSemCodigo,
  RECUSA_SEM_CODIGO,
  RECUSA_SEM_CODIGO_NO_BALCAO,
  semOCodigoDeEntrega,
} from './codigo-na-conclusao';
import { DeliveryController, quemConclui } from './delivery.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CÓDIGO DE ENTREGA NA CONCLUSÃO PELA TELA (pedido do dono, 07/12/2026 — "eu finalizei o pedido mesmo sem o código de
// finalização. Deixar isso possível somente para o presidente; quando gerente logado ao tentar finalizar pedido cardápio sem
// código pedir senha gerência; se for atendente só consegue finalizar com a senha de um gerente"). A regra pura e a rota; o
// caminho inteiro contra o Postgres está em `codigo-na-conclusao-pg.spec.ts`.

const IFOOD_LOJA = { delivery: { deliveredBy: 'MERCHANT' } };
const IFOOD_PLATAFORMA = { delivery: { deliveredBy: 'IFOOD' } };

describe('quem pede o código do cliente na entrega', () => {
  it.each([
    ['o cardápio do Regem com o código', { canal: 'cardapio', tipo: 'entrega', codigoEntrega: '7391' }, true],
    ['o pedido manual com o código (com espaço)', { canal: 'manual', tipo: 'entrega', codigoEntrega: ' 7391 ' }, true],
    ['a loja sem o código (mig 348)', { canal: 'cardapio', tipo: 'entrega', codigoEntrega: null }, false],
    ['o código em branco', { canal: 'cardapio', tipo: 'entrega', codigoEntrega: '   ' }, false],
    ['a retirada (com código gravado)', { canal: 'cardapio', tipo: 'retirada', codigoEntrega: '7391' }, false],
    ['o iFood entregue pela loja (o código do app do iFood)', { canal: 'ifood', tipo: 'entrega', raw: IFOOD_LOJA }, true],
    ['o iFood entregue pelo entregador do iFood', { canal: 'ifood', tipo: 'entrega', raw: IFOOD_PLATAFORMA }, false],
    ['a 99 entregue pela loja', { canal: '99food', tipo: 'entrega', raw: { delivery_type: 2 } }, true],
    ['a 99 entregue pela 99', { canal: '99food', tipo: 'entrega', raw: { delivery_type: 1 } }, false],
    ['a retirada da 99', { canal: '99food', tipo: 'entrega', raw: { fulfillment_mode: 1 } }, false],
  ])('%s → %s', (_nome, pedido, pede) => {
    expect(pedeCodigoNaEntrega(pedido as any)).toBe(pede);
  });

  it('só o pedido EM ROTA pula o código ao concluir (o entregue já conferiu; antes de sair não conclui)', () => {
    const base = { canal: 'cardapio', tipo: 'entrega', codigoEntrega: '7391' };
    expect(concluirPulaOCodigo({ ...base, status: 'despachado' })).toBe(true);
    for (const status of ['entregue', 'pronto', 'confirmado', 'concluido', 'cancelado', undefined])
      expect(concluirPulaOCodigo({ ...base, status } as any)).toBe(false);
  });
});

describe('quem conclui o pedido em rota sem o código', () => {
  const emRota = { status: 'despachado', canal: 'cardapio', tipo: 'entrega', codigoEntrega: '7391' };

  it('o presidente conclui (e a conclusão vai para a auditoria); sem "quem" (as rotinas internas), segue livre', () => {
    expect(presidenteConcluiSemCodigo(emRota, { colaboradorId: 'p1', nivel: 'presidente' })).toBe(true);
    expect(presidenteConcluiSemCodigo(emRota, null)).toBe(false);
    expect(presidenteConcluiSemCodigo(emRota, undefined)).toBe(false);
  });

  it.each(['gerente', 'supervisao', 'execucao', 'suporte', null])('o nível %s recebe 403 com o código CODIGO_DE_ENTREGA', (nivel) => {
    let erro: any;
    try {
      presidenteConcluiSemCodigo(emRota, { colaboradorId: 'c1', nivel });
    } catch (e) {
      erro = e;
    }
    expect(erro).toBeInstanceOf(ForbiddenException);
    expect(erro.getResponse()).toEqual(RECUSA_SEM_CODIGO);
  });

  it('o "Entregar" do balcão recusa com a frase do balcão (que aponta o Finalizar do painel)', () => {
    expect(() => presidenteConcluiSemCodigo(emRota, { colaboradorId: 'g1', nivel: 'gerente' }, RECUSA_SEM_CODIGO_NO_BALCAO)).toThrow(
      RECUSA_SEM_CODIGO_NO_BALCAO.message,
    );
  });

  it('o que não pede o código (ou já foi entregue) conclui por qualquer um', () => {
    const gerente = { colaboradorId: 'g1', nivel: 'gerente' };
    expect(presidenteConcluiSemCodigo({ ...emRota, codigoEntrega: null }, gerente)).toBe(false);
    expect(presidenteConcluiSemCodigo({ ...emRota, status: 'entregue' }, gerente)).toBe(false);
    expect(presidenteConcluiSemCodigo({ ...emRota, canal: 'ifood', raw: IFOOD_PLATAFORMA, codigoEntrega: null }, gerente)).toBe(false);
  });

  it('o quadro não leva o código do cliente (e não mexe no pedido lido)', () => {
    const lido = { id: 'p1', status: 'despachado', codigoEntrega: '7391', clienteNome: 'Bia' };
    expect(semOCodigoDeEntrega(lido)).toEqual({ id: 'p1', status: 'despachado', clienteNome: 'Bia' });
    expect(lido.codigoEntrega).toBe('7391');
  });
});

describe('a rota: quem conclui vem do token, e o corpo da entrega sem código só leva a senha (V158)', () => {
  const gerente: any = { tenantId: 't1', colaboradorId: 'c1', categoria: 'gerente' };
  const servico = () => ({
    finalizar: jest.fn(async () => ({})),
    avancar: jest.fn(async () => ({})),
    entregarBalcao: jest.fn(async () => ({})),
    confirmarEntregaSemCodigo: jest.fn(async () => ({ ok: true })),
  });
  const controller = (s: any) => new DeliveryController(s, {} as any, {} as any);
  const ID = '0b7e1c2a-3f4d-4e5f-8a9b-0c1d2e3f4a5b';

  it('quemConclui: o nível é a categoria do token (o guarda a relê do perfil); sem ela, nulo', () => {
    expect(quemConclui(gerente)).toEqual({ colaboradorId: 'c1', nivel: 'gerente' });
    expect(quemConclui({ tenantId: 't1' } as any)).toEqual({ colaboradorId: null, nivel: null });
  });

  it('finalizar: um "quem" no corpo não vira presidente — os campos passam um a um', async () => {
    const s = servico();
    await controller(s).finalizar(gerente, 'p1', { forma: 'pix', quem: { colaboradorId: 'x', nivel: 'presidente' } } as any);
    expect(s.finalizar).toHaveBeenCalledWith('t1', 'c1', 'p1', {
      forma: 'pix',
      valorRecebido: undefined,
      pagamentos: undefined,
      quem: { colaboradorId: 'c1', nivel: 'gerente' },
    });
  });

  it('avançar e o "Entregar" do balcão também levam quem conclui pelo token', async () => {
    const s = servico();
    await controller(s).avancar(gerente, 'p1', { quem: { nivel: 'presidente' } });
    expect((s.avancar.mock.calls[0] as any[])[2].quem).toEqual({ colaboradorId: 'c1', nivel: 'gerente' });
    await controller(s).entregar(gerente, 'p1', null, { quem: { nivel: 'presidente' } });
    expect((s.entregarBalcao.mock.calls[0] as any[])[4].quem).toEqual({ colaboradorId: 'c1', nivel: 'gerente' });
  });

  it('entregue-sem-codigo: a senha (ou nada) passa; outro campo, lista ou senha que não é texto → 400 sem chamar o serviço', async () => {
    const s = servico();
    const c = controller(s);
    await c.entregueSemCodigo(gerente, ID, { senha: 'senha-do-gerente' });
    expect(s.confirmarEntregaSemCodigo).toHaveBeenLastCalledWith('t1', { colaboradorId: 'c1', nivel: 'gerente' }, ID, 'senha-do-gerente');
    await c.entregueSemCodigo({ ...gerente, categoria: 'presidente' }, ID, {});
    expect(s.confirmarEntregaSemCodigo).toHaveBeenLastCalledWith('t1', { colaboradorId: 'c1', nivel: 'presidente' }, ID, null);
    await c.entregueSemCodigo({ ...gerente, categoria: 'presidente' }, ID, undefined);
    expect(s.confirmarEntregaSemCodigo).toHaveBeenLastCalledWith('t1', { colaboradorId: 'c1', nivel: 'presidente' }, ID, null);
    s.confirmarEntregaSemCodigo.mockClear();
    for (const corpo of [
      { senha: 'x', quem: { nivel: 'presidente' } },
      { nivel: 'presidente' },
      ['senha'],
      'senha',
      { senha: 1234 },
      { senha: 'x'.repeat(201) },
    ]) {
      expect(() => c.entregueSemCodigo(gerente, ID, corpo)).toThrow(BadRequestException);
    }
    expect(s.confirmarEntregaSemCodigo).not.toHaveBeenCalled();
  });
});
