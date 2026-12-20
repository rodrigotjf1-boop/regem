import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { CODIGO_PEDIDO_EM_ALTERACAO } from '../pedido-trava/pedido-trava';
import {
  aceiteEmAndamento,
  consultaDasOfertas,
  corpoDaDisponibilidade,
  corpoDaOferta,
  corpoDaOfertaDaLoja,
  corpoDaResposta,
  corpoDoCancelamentoDaLoja,
  corpoDoSubstituto,
  disponivelNaTela,
  type LinhaDaOferta,
  MOTIVO_CLIENTE_ALTERANDO,
  MOTIVO_NAO_CONFIRMOU,
  MOTIVO_OUTRO_FICOU,
  MOTIVO_PEDIDO_CANCELADO,
  MOTIVO_SAINDO,
  MOTIVO_SAIU_COM_OUTRO,
  MOTIVO_VOLTOU_A_PRODUCAO,
  motivoDoDespacho,
  ofertaParaALoja,
  ofertaParaOApp,
  recusaDoPedido,
  situacaoDaOferta,
} from './oferta-ao-prestador';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO OFERECIDO AO MEI PRESTADOR — as regras puras (frente 5 da contratação, CI-10). O caminho inteiro, com o banco e o
// despacho de verdade, está na `oferta-ao-prestador-pg.spec.ts`.
const EU = randomUUID();
const OUTRO = randomUUID();
const linha = (o: Partial<LinhaDaOferta> = {}): LinhaDaOferta => ({
  id: randomUUID(),
  pedidoId: randomUUID(),
  colaboradorId: EU,
  nome: 'Elias Costa',
  situacao: 'aberta',
  motivo: null,
  substitutoId: null,
  substituto: null,
  oferecidaEm: '2026-12-20T23:41:00.000Z',
  venceEm: '2026-12-20T23:46:00.000Z',
  respondidaEm: null,
  venceu: false,
  saindoHaMuito: false,
  faltamSegundos: 120.4,
  recente: true,
  pedidoStatus: 'pronto',
  pedidoEntregadorId: null,
  pedidoUnidadeId: null,
  numero: 318,
  bairro: 'Jardim',
  ...o,
});
const recusou = (f: () => unknown): string => {
  try {
    f();
  } catch (e) {
    expect(e).toBeInstanceOf(BadRequestException);
    return String((e as Error).message);
  }
  throw new Error('não recusou');
};

describe('a situação da oferta é uma conta só', () => {
  it('aberta: no prazo, com o pedido esperando para sair; o prazo que passou é "vencida" mesmo sem a rotina', () => {
    expect(situacaoDaOferta(linha())).toEqual({ situacao: 'aberta', motivo: null });
    expect(situacaoDaOferta(linha({ pedidoStatus: 'confirmado' })).situacao).toBe('aberta');
    expect(situacaoDaOferta(linha({ venceu: true }))).toEqual({ situacao: 'vencida', motivo: null });
  });

  it('o pedido que saiu, foi cancelado ou ficou com outro fecha a oferta na hora, com o motivo', () => {
    for (const pedidoStatus of ['despachado', 'entregue', 'concluido'])
      expect(situacaoDaOferta(linha({ pedidoStatus, pedidoEntregadorId: OUTRO }))).toEqual({ situacao: 'cancelada', motivo: MOTIVO_SAIU_COM_OUTRO });
    expect(situacaoDaOferta(linha({ pedidoStatus: 'despachado', pedidoEntregadorId: null })).motivo).toBe(MOTIVO_SAIU_COM_OUTRO);
    expect(situacaoDaOferta(linha({ pedidoStatus: 'cancelado' }))).toEqual({ situacao: 'cancelada', motivo: MOTIVO_PEDIDO_CANCELADO });
    expect(situacaoDaOferta(linha({ pedidoEntregadorId: OUTRO }))).toEqual({ situacao: 'cancelada', motivo: MOTIVO_OUTRO_FICOU });
    // O motivo do pedido vale mais que o prazo: a loja precisa saber por que a oferta acabou.
    expect(situacaoDaOferta(linha({ venceu: true, pedidoStatus: 'cancelado' })).motivo).toBe(MOTIVO_PEDIDO_CANCELADO);
  });

  it('ele saiu com o pedido lendo o QR, sem tocar em "Aceitar": a oferta é aceita', () => {
    expect(situacaoDaOferta(linha({ pedidoStatus: 'despachado', pedidoEntregadorId: EU }))).toEqual({ situacao: 'aceita', motivo: null });
    expect(situacaoDaOferta(linha({ pedidoStatus: 'concluido', pedidoEntregadorId: EU, venceu: true })).situacao).toBe('aceita');
  });

  it('o aceite em andamento aparece aberto, sem a marca na tela; depois de 2 minutos sem a saída, "não se confirmou"', () => {
    const saindo = linha({ situacao: 'aceita', motivo: MOTIVO_SAINDO, respondidaEm: '2026-12-20T23:42:00.000Z' });
    expect(aceiteEmAndamento(saindo)).toBe(true);
    expect(situacaoDaOferta(saindo)).toEqual({ situacao: 'aberta', motivo: null });
    // Com o aceite em andamento, o prazo da resposta não vence mais nada.
    expect(situacaoDaOferta({ ...saindo, venceu: true }).situacao).toBe('aberta');
    expect(situacaoDaOferta({ ...saindo, saindoHaMuito: true })).toEqual({ situacao: 'cancelada', motivo: MOTIVO_NAO_CONFIRMOU });
    expect(situacaoDaOferta({ ...saindo, saindoHaMuito: true, pedidoStatus: 'despachado', pedidoEntregadorId: EU }).situacao).toBe('aceita');
    expect(JSON.stringify([ofertaParaALoja(saindo), ofertaParaOApp(saindo, 'Loja')])).not.toContain(MOTIVO_SAINDO);
  });

  it('a respondida fica como está; a aceita só muda se o pedido voltou para a produção', () => {
    expect(situacaoDaOferta(linha({ situacao: 'recusada', respondidaEm: 'x', venceu: true }))).toEqual({ situacao: 'recusada', motivo: null });
    expect(situacaoDaOferta(linha({ situacao: 'cancelada', motivo: 'm', pedidoStatus: 'despachado', pedidoEntregadorId: EU }))).toEqual({
      situacao: 'cancelada',
      motivo: 'm',
    });
    expect(situacaoDaOferta(linha({ situacao: 'aceita', pedidoStatus: 'despachado', pedidoEntregadorId: EU })).situacao).toBe('aceita');
    // Outro terminou a entrega (a troca de entregador): ele aceitou mesmo assim.
    expect(situacaoDaOferta(linha({ situacao: 'aceita', pedidoStatus: 'concluido', pedidoEntregadorId: OUTRO })).situacao).toBe('aceita');
    expect(situacaoDaOferta(linha({ situacao: 'aceita', pedidoStatus: 'confirmado' }))).toEqual({ situacao: 'cancelada', motivo: MOTIVO_VOLTOU_A_PRODUCAO });
  });
});

describe('o que sai para a tela e para o app', () => {
  it('a loja recebe só o que a tela mostra; a vencida traz a hora do prazo', () => {
    const o = linha();
    expect(ofertaParaALoja(o)).toEqual({
      id: o.id,
      pedidoId: o.pedidoId,
      colaboradorId: EU,
      nome: 'Elias Costa',
      situacao: 'aberta',
      oferecidaEm: o.oferecidaEm,
      venceEm: o.venceEm,
      respondidaEm: null,
      substituto: null,
      motivo: null,
    });
    expect(ofertaParaALoja(linha({ venceu: true })).respondidaEm).toBe(o.venceEm);
    expect(ofertaParaALoja(linha({ situacao: 'aceita', respondidaEm: 'r', substituto: 'Breno Sá', pedidoStatus: 'despachado', pedidoEntregadorId: EU }))).toMatchObject({
      situacao: 'aceita',
      respondidaEm: 'r',
      substituto: 'Breno Sá',
    });
  });

  it('o app recebe a loja, o bairro e os segundos que faltam — sem o cliente nem o endereço', () => {
    const o = ofertaParaOApp(linha(), 'Burger da Praça · Centro');
    expect(o).toMatchObject({ numero: 318, retirar: 'Burger da Praça · Centro', enderecos: 1, bairro: 'Jardim', situacao: 'aberta', faltamSegundos: 120 });
    expect(Object.keys(o).sort()).toEqual(
      ['bairro', 'enderecos', 'faltamSegundos', 'id', 'motivo', 'numero', 'pedidoId', 'respondidaEm', 'retirar', 'situacao', 'substituto', 'venceEm'].sort(),
    );
    expect(ofertaParaOApp(linha({ faltamSegundos: -3 }), 'x').faltamSegundos).toBe(0);
    expect(ofertaParaOApp(linha({ venceu: true, faltamSegundos: 9 }), 'x').faltamSegundos).toBe(0);
  });

  it('a disponibilidade é só do MEI: nos outros vínculos é nula, e "não li" também é nulo, nunca "indisponível"', () => {
    expect(disponivelNaTela('mei', true)).toBe(true);
    expect(disponivelNaTela('mei', false)).toBe(false);
    expect(disponivelNaTela('mei', undefined)).toBeNull();
    for (const v of ['clt', 'intermitente', 'pj', 'autonomo', null, undefined]) expect(disponivelNaTela(v, true)).toBeNull();
  });
});

describe('por que o despacho recusou, dito a ele e à loja', () => {
  it('a frase do Painel vira o motivo, sem o nome do colega nem "a tela vai atualizar"', () => {
    expect(motivoDoDespacho({ code: CODIGO_PEDIDO_EM_ALTERACAO, message: 'x' }, 'Libere o pedido')).toBe(MOTIVO_CLIENTE_ALTERANDO);
    expect(motivoDoDespacho({ code: 'JA_TEM_QUEM_LEVA', message: 'Carlos leu o QR' }, 'Carlos leu o QR')).toBe(MOTIVO_OUTRO_FICOU);
    expect(motivoDoDespacho('O pedido mudou de etapa', 'O pedido mudou de etapa')).toBe(MOTIVO_NAO_CONFIRMOU);
    expect(motivoDoDespacho({ code: 'QUALQUER' }, 'x'.repeat(500))).toHaveLength(300);
  });
});

describe('o que pode ser oferecido', () => {
  it('em produção ou pronto, de entrega, sem ninguém com ele', () => {
    expect(recusaDoPedido({ status: 'pronto', tipo: 'entrega', canal: 'cardapio' })).toBeNull();
    expect(recusaDoPedido({ status: 'confirmado', tipo: 'entrega', canal: 'cardapio' })).toBeNull();
  });
  it.each([
    [{ status: 'pronto', tipo: 'retirada' }, 400, 'NAO_E_ENTREGA'],
    [{ status: 'novo', tipo: 'entrega' }, 409, 'PEDIDO_NAO_ACEITO'],
    [{ status: 'cancelado', tipo: 'entrega' }, 409, 'PEDIDO_CANCELADO'],
    [{ status: 'despachado', tipo: 'entrega', entregadorNome: 'Carlos' }, 409, 'PEDIDO_JA_SAIU'],
    [{ status: 'concluido', tipo: 'entrega' }, 409, 'PEDIDO_JA_SAIU'],
    [{ status: 'pronto', tipo: 'entrega', entregadorId: OUTRO, entregadorNome: 'Carlos' }, 409, 'JA_TEM_QUEM_LEVA'],
  ])('%j é recusado com %i %s', (p, status, code) => {
    expect(recusaDoPedido({ canal: 'cardapio', ...p })).toMatchObject({ status, code });
  });
  it('o pedido que saiu diz com quem, quando há nome', () => {
    expect(recusaDoPedido({ status: 'despachado', tipo: 'entrega', canal: 'cardapio', entregadorNome: 'Carlos' })?.message).toBe('O pedido já tinha saído com Carlos.');
    expect(recusaDoPedido({ status: 'despachado', tipo: 'entrega', canal: 'cardapio' })?.message).toBe('O pedido já tinha saído.');
  });
});

describe('a porta das rotas: só os campos que a tela e o app mandam (V158)', () => {
  const A = randomUUID();
  const B = randomUUID();

  it('oferecer', () => {
    expect(corpoDaOferta({ pedidoId: A.toUpperCase(), colaboradorId: B })).toEqual({ pedidoId: A, colaboradorId: B });
    expect(recusou(() => corpoDaOferta(undefined))).toBe('Pedido inválido.');
    expect(recusou(() => corpoDaOferta({ pedidoId: A }))).toBe('Entregador inválido.');
    expect(recusou(() => corpoDaOferta({ pedidoId: `${A}' or 1=1`, colaboradorId: B }))).toBe('Pedido inválido.');
    // Quem oferece é o login: o corpo da tela não escolhe.
    expect(recusou(() => corpoDaOferta({ pedidoId: A, colaboradorId: B, atorId: B }))).toContain('atorId');
    expect(recusou(() => corpoDaOferta([A, B]))).toContain('objeto');
  });

  it('do servidor da loja, com quem ofereceu', () => {
    expect(corpoDaOfertaDaLoja({ pedidoId: A, colaboradorId: B })).toEqual({ pedidoId: A, colaboradorId: B, atorId: null });
    expect(corpoDaOfertaDaLoja({ pedidoId: A, colaboradorId: B, atorId: A }).atorId).toBe(A);
    expect(corpoDoCancelamentoDaLoja({})).toEqual({ atorId: null });
    expect(corpoDoCancelamentoDaLoja(undefined)).toEqual({ atorId: null });
    expect(recusou(() => corpoDoCancelamentoDaLoja({ atorId: 'eu' }))).toBe('Quem cancelou inválido.');
    expect(recusou(() => corpoDoCancelamentoDaLoja({ motivo: 'x' }))).toContain('motivo');
  });

  it('a consulta: de 1 a 50 pedidos, sem repetir', () => {
    expect(consultaDasOfertas({ pedidos: `${A}, ${B},${A}` })).toEqual({ pedidos: [A, B] });
    expect(recusou(() => consultaDasOfertas({}))).toBe('Escolha os pedidos.');
    expect(recusou(() => consultaDasOfertas({ pedidos: ' ' }))).toBe('Escolha os pedidos.');
    expect(recusou(() => consultaDasOfertas({ pedidos: `${A},` }))).toBe('Pedido inválido.');
    expect(recusou(() => consultaDasOfertas({ pedidos: [A] }))).toBe('Escolha os pedidos.');
    expect(recusou(() => consultaDasOfertas({ pedidos: Array.from({ length: 51 }, () => randomUUID()).join(',') }))).toContain('Até 50');
    expect(recusou(() => consultaDasOfertas({ pedidos: A, tenant: B }))).toContain('tenant');
  });

  it('a disponibilidade e a resposta são true ou false de verdade: "false" em texto não liga nada (V15)', () => {
    expect(corpoDaDisponibilidade({ disponivel: false })).toEqual({ disponivel: false });
    for (const v of ['false', 0, null, undefined]) expect(recusou(() => corpoDaDisponibilidade({ disponivel: v }))).toContain('disponivel');
    expect(corpoDaResposta({ aceita: true })).toEqual({ aceita: true, substitutoId: null });
    expect(corpoDaResposta({ aceita: true, substitutoId: A })).toEqual({ aceita: true, substitutoId: A });
    expect(corpoDaResposta({ aceita: false, substitutoId: null })).toEqual({ aceita: false, substitutoId: null });
    for (const v of ['true', 1, undefined]) expect(recusou(() => corpoDaResposta({ aceita: v }))).toContain('aceita');
    expect(recusou(() => corpoDaResposta({ aceita: false, substitutoId: A }))).toBe('Recusar não leva substituto.');
    // A posição do celular não entra aqui: ele aceita de onde estiver.
    expect(recusou(() => corpoDaResposta({ aceita: true, lat: -22.9, lng: -43.1 }))).toContain('lat, lng');
  });

  it('quem vai no lugar dele: só o nome, de 3 a 80 letras', () => {
    expect(corpoDoSubstituto({ nome: '  Breno   Sá ' })).toEqual({ nome: 'Breno Sá' });
    for (const nome of ['', 'Jo', 'x'.repeat(81), 12, null]) expect(recusou(() => corpoDoSubstituto({ nome }))).toContain('3 a 80');
    expect(recusou(() => corpoDoSubstituto({ nome: 'Breno Sá', cpf: '1' }))).toContain('cpf');
  });

  it('todas as recusas são 400, nunca erro interno', () => {
    for (const f of [corpoDaOferta, corpoDaOfertaDaLoja, consultaDasOfertas, corpoDaDisponibilidade, corpoDaResposta, corpoDoSubstituto] as ((x: any) => unknown)[])
      for (const x of ['texto', 7, [], { nada: 1 }]) recusou(() => f(x));
  });
});
