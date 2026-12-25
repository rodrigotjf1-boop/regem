import { BadGatewayException, BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { REQUIRE_PERM } from '../../auth/require-perm.decorator';
import { DeliveryController } from '../delivery/delivery.controller';
import type { PedidoDaNuvem, RespostaDaNuvem, Transporte } from '../edge/chamada-a-nuvem';
import { RecadosDaEntregaController } from './recados-da-entrega.controller';
import {
  RecadosDaEntregaService,
  conferirCorpoDoVisto,
  conferirCorpoDoVistoDaLoja,
  recadoDaLinha,
  unidadeDaConsulta,
} from './recados-da-entrega.service';
import { RoboPedidoService } from '../cardapio/robo-pedido.service';
import { RoboPedidoController } from '../cardapio/robo-pedido.controller';
import { AtendenteFerramentasService } from '../atendente/atendente-ferramentas.service';
import {
  QUER_FALAR,
  RECADO_MAX,
  conferirCorpoDoRecado,
  mensagemDoRecado,
  pedidoQueOClienteDisse,
  recadoLimpo,
  textoDoRecado,
  type MotivoDoRecado,
} from './recado-da-entrega';
import {
  agendadoAindaPorVir,
  agendadoDoPedido,
  destinoDoRecado,
  itensParaOAtendente,
  pagamentoParaOAtendente,
  pedidoParaOAtendente,
  respostaDoRobo,
  type PedidoDoRobo,
} from './robo-do-chat';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O chat do iFood e da 99 como o WhatsApp (Q9 — `mockups/regem-chat-ponte-como-whatsapp.html`, CH-1 a CH-8): as regras sem
// banco — o pedido inteiro que a IA lê, o destino do recado e as frases que voltam à IA. O caminho com o banco (gravar,
// repetir, dois pedidos) e a tela da loja estão no `robo-do-chat-pg.spec.ts` (a spec que já aplica a cadeia da ponte — ERR-451).

const UUID = '11111111-2222-4333-8444-555555555555';

describe('Q9 — para onde vai o recado (destinoDoRecado, a regra única do campo e da ferramenta)', () => {
  it('saiu com o entregador da loja marcado → o app dele; sem marcado (a Eclética, CH-4) ou antes de sair → a tela da loja', () => {
    expect(destinoDoRecado({ status: 'despachado', modo: 'propria_canal', entregadorId: UUID })).toEqual({ vaiPara: 'entregador', naoDa: null });
    expect(destinoDoRecado({ status: 'despachado', modo: 'propria_canal', entregadorId: null })).toEqual({ vaiPara: 'loja', naoDa: null });
    expect(destinoDoRecado({ status: 'despachado', modo: 'propria_canal', entregadorId: 'x' })).toEqual({ vaiPara: 'loja', naoDa: null });
    for (const status of ['novo', 'confirmado', 'pronto'])
      expect(destinoDoRecado({ status, modo: 'propria_canal', entregadorId: UUID })).toEqual({ vaiPara: 'loja', naoDa: null });
  });
  it('não dá: dois pedidos (CH-8) vem antes de tudo; encerrado; retirada; entregador da plataforma', () => {
    expect(destinoDoRecado({ status: 'despachado', modo: 'propria_canal', entregadorId: UUID, doisPedidos: true }).naoDa).toBe('dois_pedidos');
    for (const status of ['entregue', 'concluido', 'cancelado', 'qualquer'])
      expect(destinoDoRecado({ status, modo: 'propria_canal' })).toEqual({ vaiPara: null, naoDa: 'pedido_encerrado' });
    expect(destinoDoRecado({ status: 'pronto', modo: 'retirada' }).naoDa).toBe('retirada');
    expect(destinoDoRecado({ status: 'despachado', modo: 'logistica_canal', entregadorId: UUID }).naoDa).toBe('entregador_da_plataforma');
  });
});

describe('Q9 — o pedido inteiro que a IA lê (CH-1, CH-5, CH-6)', () => {
  it('os itens em uma linha: quantidade, o que veio junto e a observação; até 20, o resto contado', () => {
    expect(
      itensParaOAtendente([
        { descricao: 'X-Salada', quantidade: 1, complementos: 'Batata frita', observacao: 'sem cebola' },
        { descricao: 'Coca-Cola lata', quantidade: 2 },
        { quantidade: 1 },
      ]),
    ).toBe('1× X-Salada (Batata frita) — obs.: sem cebola; 2× Coca-Cola lata');
    expect(itensParaOAtendente(JSON.stringify([{ nome: 'Açaí 500 ml', quantidade: 1.5 }]))).toBe('1,5× Açaí 500 ml');
    const muitos = Array.from({ length: 23 }, (_, i) => ({ descricao: `Item ${i + 1}`, quantidade: 1 }));
    expect(itensParaOAtendente(muitos)).toMatch(/1× Item 20; e mais 3 itens$/);
    for (const nada of [null, undefined, 'texto', [], [{}]]) expect(itensParaOAtendente(nada)).toBeNull();
  });

  it('o pagamento pela MESMA conta do entregador (calcularCobranca): pago pelo app, a pagar com troco, só a forma', () => {
    expect(pagamentoParaOAtendente({ pagamentos: [{ rotulo: 'Crédito online', valor: 52.9, prepago: true }], total: 52.9 }, { canal: 'ifood', retirada: false })).toBe(
      'Pago pelo app do iFood (nada a pagar na entrega)',
    );
    expect(
      pagamentoParaOAtendente({ pagamentos: [{ rotulo: 'Dinheiro', valor: 52.9 }], total: 52.9, trocoPara: 100 }, { canal: '99food', retirada: false }),
    ).toBe('A pagar na entrega: Dinheiro R$ 52,90 — troco para R$ 100,00 (R$ 47,10 de troco)');
    expect(pagamentoParaOAtendente({ pagamentos: [{ rotulo: 'Cartão', valor: 30 }], total: 30 }, { canal: 'ifood', retirada: true })).toBe(
      'A pagar na retirada: Cartão R$ 30,00',
    );
    // sem o detalhe e não quitado: só a forma — nunca um valor que o Regem não sabe
    expect(pagamentoParaOAtendente({ formaPagamento: 'Cartão na entrega', total: 40 }, { canal: 'ifood', retirada: false })).toBe('Forma de pagamento: Cartão na entrega');
    expect(pagamentoParaOAtendente({ total: 40 }, { canal: 'ifood', retirada: false })).toBeNull();
    expect(pagamentoParaOAtendente({ pago: true, total: 40 }, { canal: '99food', retirada: false })).toBe('Pago pelo app da 99 (nada a pagar na entrega)');
  });

  it('o agendado (coluna ou o SCHEDULED do iFood) ainda por vir: "agendado para hoje às 19:30", nunca "em preparo"', () => {
    const agora = new Date('2026-12-09T20:00:00Z'); // 17:00 em São Paulo
    const as1930 = new Date('2026-12-09T22:30:00Z');
    expect(agendadoDoPedido({ agendamento: as1930.toISOString(), canal: '99food' })?.toISOString()).toBe(as1930.toISOString());
    expect(agendadoDoPedido({ agendamento: null, canal: '99food', raw: { orderTiming: 'SCHEDULED' } })).toBeNull();
    expect(agendadoDoPedido({ agendamento: null, canal: 'ifood', raw: '{não é json' })).toBeNull();
    expect(agendadoAindaPorVir({ status: 'confirmado', agendadoPara: as1930 }, agora)).toBe('hoje às 19:30');
    expect(agendadoAindaPorVir({ status: 'pronto', agendadoPara: as1930 }, agora)).toBeNull(); // já começou
    expect(agendadoAindaPorVir({ status: 'novo', agendadoPara: new Date('2026-12-09T19:00:00Z') }, agora)).toBeNull(); // passou
    const p: PedidoDoRobo = { status: 'confirmado', despachadoEm: null, modo: 'propria_canal', cliente: 'Ana Souza', canal: 'ifood', agendadoPara: as1930 };
    // ERR-1985: a hora marcada é a da entrega (ou da retirada) — a frase diz isso, e não só que a loja começa perto dela.
    expect(respostaDoRobo(p, '19h50', agora)).toBe('Oi, Ana! Seu pedido está agendado: a entrega está marcada para hoje às 19:30. A loja começa a preparar mais perto da hora.');
    const a = pedidoParaOAtendente(p, '1234', '19h50', {}, agora);
    expect(a.situacao).toBe('agendado: a entrega está marcada para hoje às 19:30 (a loja começa a preparar mais perto da hora)');
    const naLoja: PedidoDoRobo = { ...p, modo: 'retirada' };
    expect(respostaDoRobo(naLoja, null, agora)).toBe('Oi, Ana! Seu pedido está agendado: a retirada está marcada para hoje às 19:30. A loja começa a preparar mais perto da hora.');
    expect(pedidoParaOAtendente(naLoja, '1234', null, {}, agora).situacao).toBe('agendado: a retirada está marcada para hoje às 19:30 (a loja começa a preparar mais perto da hora)');
    expect(a.agendadoPara).toBe('hoje às 19:30');
    expect(a.prometidoAte).toBeNull(); // o agendado não tem "vai atrasar?" pela hora da entrada
  });

  it('o pedido do chat: itens, pagamento, motivo do cancelamento só no cancelado, recado e dois pedidos; nunca telefone', () => {
    const agora = new Date('2026-12-09T23:30:00Z');
    const base: PedidoDoRobo = { status: 'despachado', despachadoEm: '2026-12-09T23:05:00Z', modo: 'propria_canal', cliente: 'Ana', canal: '99food' };
    const detalhe = {
      itens: [{ descricao: 'X-Bacon', quantidade: 1 }],
      pagamentos: [{ rotulo: 'Dinheiro', valor: 40 }],
      total: 40,
      trocoPara: 50,
      motivoCancelamento: 'Cliente desistiu',
      entregadorId: null,
      doisPedidos: true,
      telefone: '5521999990000',
    } as any;
    const a = pedidoParaOAtendente(base, '1234', '20h32', detalhe, agora);
    expect(a).toMatchObject({
      itens: '1× X-Bacon',
      pagamento: 'A pagar na entrega: Dinheiro R$ 40,00 — troco para R$ 50,00 (R$ 10,00 de troco)',
      motivoCancelamento: null,
      recadoVaiPara: null, // dois pedidos: a ferramenta pergunta qual antes
      doisPedidos: true,
    });
    expect(JSON.stringify(a)).not.toContain('5521999990000');
    const um = pedidoParaOAtendente(base, '1234', '20h32', { ...detalhe, doisPedidos: false }, agora);
    expect(um.recadoVaiPara).toBe('loja'); // a Eclética: sem entregador marcado
    expect(pedidoParaOAtendente(base, '1234', '20h32', { ...detalhe, doisPedidos: false, entregadorId: UUID }, agora).recadoVaiPara).toBe('entregador');
    const cancelado = pedidoParaOAtendente({ ...base, status: 'cancelado' }, '1234', null, detalhe, agora);
    expect(cancelado).toMatchObject({ motivoCancelamento: 'Cliente desistiu', pagamento: null, prometidoAte: null, atrasadoMin: null });
  });
});

describe('Q9 — a ferramenta do recado: o corpo, o texto e as frases que voltam à IA', () => {
  it('o corpo só com os campos da ferramenta (V158): o resto 400 com o nome; o tipo errado 400', () => {
    expect(conferirCorpoDoRecado({ recado: 'Moro nos fundos', querFalar: false, pedido: '' })).toEqual({ recado: 'Moro nos fundos', querFalar: false, pedido: '' });
    expect(conferirCorpoDoRecado({ querFalar: true, pedido: 1234, instancia: 'chat:x' })).toEqual({ recado: '', querFalar: true, pedido: '1234' });
    expect(conferirCorpoDoRecado(undefined)).toEqual({ recado: '', querFalar: false, pedido: '' });
    const recusa = (b: unknown) => {
      try {
        conferirCorpoDoRecado(b);
      } catch (e) {
        expect(e).toBeInstanceOf(BadRequestException);
        return (e as BadRequestException).message;
      }
      throw new Error('aceitou');
    };
    expect(recusa({ recado: 'x', telefone: '5521999990000', pedidoId: UUID })).toBe('Campos que o recado não aceita: telefone, pedidoId.');
    expect(recusa({ recado: 12 })).toContain('recado');
    expect(recusa({ querFalar: 'true' })).toContain('querFalar');
    expect(recusa({ pedido: { id: 1 } })).toContain('pedido');
    expect(recusa('texto')).toBe('Corpo do recado inválido.');
    expect(recusa([1])).toBe('Corpo do recado inválido.');
  });

  it('o recado limpo e o texto que vai: uma linha, até o máximo; "quer falar" junto (CH-3)', () => {
    expect(recadoLimpo('  Moro   nos\nfundos ')).toBe('Moro nos fundos');
    expect(recadoLimpo('a'.repeat(RECADO_MAX + 50))).toHaveLength(RECADO_MAX);
    expect(recadoLimpo(42)).toBe('');
    expect(textoDoRecado('', true)).toBe(QUER_FALAR);
    expect(textoDoRecado('Estou na portaria', true)).toBe(`${QUER_FALAR} Estou na portaria`);
    expect(textoDoRecado('Estou na portaria', false)).toBe('Estou na portaria');
  });

  it('CH-8: o pedido que o cliente disse entre os dele — número igual, ou o único com o mesmo final (3+ dígitos)', () => {
    const dele = [
      { id: 'a', numero: '1234' },
      { id: 'b', numero: '5678' },
    ];
    expect(pedidoQueOClienteDisse(dele, 'é o #1234')?.id).toBe('a');
    expect(pedidoQueOClienteDisse(dele, '678')?.id).toBe('b');
    expect(pedidoQueOClienteDisse(dele, '78')).toBeNull(); // curto demais para escolher pelo final
    expect(pedidoQueOClienteDisse(dele, '9999')).toBeNull();
    expect(pedidoQueOClienteDisse(dele, '')).toBeNull();
    expect(pedidoQueOClienteDisse([{ id: 'a', numero: '11234' }, { id: 'b', numero: '21234' }], '1234')).toBeNull(); // dois finais iguais
  });

  it('as frases à IA (V131): "avisei" só no ok; cada recusa com o motivo e "sem acrescentar"/"não diga que avisou"', () => {
    const ctx = { numero: '1234', canal: 'ifood', status: 'entregue', pedidos: ['1234', '5678'] };
    expect(mensagemDoRecado({ ok: true, foiPara: 'entregador', jaEstava: false }, ctx)).toBe(
      'Recado gravado e enviado ao app do entregador do pedido #1234. Diga ao cliente que você avisou o entregador — não prometa resposta nem horário.',
    );
    expect(mensagemDoRecado({ ok: true, foiPara: 'loja', jaEstava: false }, ctx)).toContain('Recado gravado na tela da loja, no pedido #1234');
    expect(mensagemDoRecado({ ok: true, foiPara: 'loja', jaEstava: true }, ctx)).toContain('já estava na tela da loja');
    const naoDiz: MotivoDoRecado[] = ['sem_pedido', 'dois_pedidos', 'pedido_nao_achado'];
    for (const m of naoDiz) expect(mensagemDoRecado({ ok: false, motivo: m }, ctx)).toContain('não diga que avisou');
    for (const m of ['pedido_encerrado', 'retirada', 'entregador_da_plataforma'] as MotivoDoRecado[])
      expect(mensagemDoRecado({ ok: false, motivo: m }, ctx)).toContain('sem acrescentar outro motivo');
    expect(mensagemDoRecado({ ok: false, motivo: 'dois_pedidos' }, ctx)).toContain('(#1234 e #5678)');
    expect(mensagemDoRecado({ ok: false, motivo: 'pedido_encerrado' }, ctx)).toContain('O pedido #1234 já foi entregue');
    expect(mensagemDoRecado({ ok: false, motivo: 'pedido_encerrado' }, { ...ctx, status: 'cancelado' })).toContain('foi cancelado');
    expect(mensagemDoRecado({ ok: false, motivo: 'entregador_da_plataforma' }, { ...ctx, canal: '99food' })).toContain('pelo app da 99');
    expect(mensagemDoRecado({ ok: false, motivo: 'sem_recado' })).toContain('querFalar = true');
    // nenhuma frase cita telefone ou contato do entregador
    for (const m of ['sem_recado', 'sem_pedido', 'dois_pedidos', 'pedido_nao_achado', 'pedido_encerrado', 'retirada', 'entregador_da_plataforma'] as MotivoDoRecado[])
      expect(mensagemDoRecado({ ok: false, motivo: m }, ctx)).not.toMatch(/telefone|whatsapp|\d{4}-\d{4}/i);
  });
});

describe('Q9 — a porta do recado (rota, controlador e executor): as recusas antes de qualquer leitura', () => {
  const SEGREDO = 'segredo-do-robo-teste';
  let antes: string | undefined;
  beforeAll(() => {
    antes = process.env.BOT_RESOLVER_SECRET;
    process.env.BOT_RESOLVER_SECRET = SEGREDO;
  });
  afterAll(() => {
    if (antes === undefined) delete process.env.BOT_RESOLVER_SECRET;
    else process.env.BOT_RESOLVER_SECRET = antes;
  });
  // O banco é um objeto vazio: qualquer leitura quebraria com TypeError — as recusas abaixo provam que vêm antes.
  const servico = new RoboPedidoService({} as any, {} as any, {} as any, {} as any);

  it('a rota: senha errada 401; chave que não é do chat 404; campo a mais 400 — tudo antes do banco', async () => {
    await expect(servico.recadoDaEntrega('errada', 'chat:x', { recado: 'x' })).rejects.toBeInstanceOf(UnauthorizedException);
    for (const instancia of ['teste:abc', 'cm:abc', 'minha-instancia', ''])
      await expect(servico.recadoDaEntrega(SEGREDO, instancia, { recado: 'x' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(servico.recadoDaEntrega(SEGREDO, `chat:${UUID}`, { recado: 'x', telefone: '5521999990000' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(servico.recadoDaEntrega(SEGREDO, `chat:${UUID}`, { recado: 'x', querFalar: 'sim' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('o controlador: a chave da URL (ou do corpo) e a senha do cabeçalho vão ao serviço; o corpo vai inteiro para a conferência', async () => {
    const chamadas: any[] = [];
    const ctl = new RoboPedidoController({ recadoDaEntrega: async (...a: any[]) => chamadas.push(a) } as any);
    await ctl.recadoDaEntrega({ recado: 'Moro nos fundos', querFalar: false, pedido: '' }, { instancia: `chat:${UUID}` }, ' segredo ');
    await ctl.recadoDaEntrega({ recado: 'x', instancia: `chat:${UUID}` }, {}, undefined);
    expect(chamadas).toEqual([
      ['segredo', `chat:${UUID}`, { recado: 'Moro nos fundos', querFalar: false, pedido: '' }],
      ['', `chat:${UUID}`, { recado: 'x', instancia: `chat:${UUID}` }],
    ]);
  });

  it('o executor da IA: no chat, só as ferramentas do chat; o recado só no chat (o nome que chegou por outro caminho)', async () => {
    const executor = new AtendenteFerramentasService({} as any);
    const conversa = (instancia: string) => ({ instancia, phoneNumberId: '', de: instancia, nome: 'Ana', cardapioToken: 'tok', ficha: '' });
    const recusa = { ok: false, dados: { erro: 'Esta ferramenta não serve nesta conversa: use só as da lista.' } };
    expect(await executor.executar('registrar_pedido', {}, conversa(`chat:${UUID}`))).toEqual(recusa);
    expect(await executor.executar('link_personalizado', {}, conversa(`chat:${UUID}`))).toEqual(recusa);
    expect(await executor.executar('recado_para_a_entrega', { recado: 'x', querFalar: false, pedido: '' }, conversa('minha-instancia'))).toEqual(recusa);
    expect(await executor.executar('recado_para_a_entrega', {}, conversa('teste:abc'))).toEqual(recusa);
  });
});

// F2b — o recado na tela da loja, sem banco: os corpos das rotas (V158), a linha que a tela recebe e o servidor da loja que pede
// à nuvem (V37: a leitura nunca rejeita lá — "não li" não é "vazio"; o "Visto" diz o motivo de verdade).
describe('Q9 F2b — o recado na tela da loja (sem banco)', () => {
  const U = '11111111-2222-4333-8444-555555555555';
  const R = '66666666-7777-4888-8999-aaaaaaaaaaaa';
  const resposta = (status: number, j: unknown): RespostaDaNuvem => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => j,
    text: async () => JSON.stringify(j),
  });
  // O serviço com a nuvem falsa (o transporte que o `chamarANuvem` usa) e um banco que não pode ser tocado no servidor da loja.
  function noServidorDaLoja(responder: (url: string, p: PedidoDaNuvem) => Promise<RespostaDaNuvem>) {
    const chamadas: Array<{ url: string; p: PedidoDaNuvem }> = [];
    const banco = new Proxy({}, { get: () => () => Promise.reject(new Error('o servidor da loja não lê a tabela só da nuvem')) });
    const s = new RecadosDaEntregaService(banco as any);
    const transporte: Transporte = async (url, p) => {
      chamadas.push({ url, p });
      return responder(url, p);
    };
    (s as any).transporteDaNuvem = transporte;
    return { s, chamadas };
  }
  const user = { colaboradorId: U, tenantId: R, categoria: 'gerente' } as any;
  const antes = { EDGE_MODE: process.env.EDGE_MODE, CLOUD_API: process.env.CLOUD_API, SYNC_TOKEN: process.env.SYNC_TOKEN };
  beforeEach(() => {
    process.env.EDGE_MODE = 'true';
    process.env.CLOUD_API = 'https://nuvem.teste/api/v1/';
    process.env.SYNC_TOKEN = 'token-do-servidor';
  });
  afterAll(() => {
    for (const [k, v] of Object.entries(antes)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('os corpos: o "Visto" da tela vem vazio; o do servidor da loja só com id, unidade, atorId e atorPerfil', () => {
    expect(() => conferirCorpoDoVisto(undefined)).not.toThrow();
    expect(() => conferirCorpoDoVisto({})).not.toThrow();
    expect(() => conferirCorpoDoVisto({ id: R })).toThrow('Campos que o "Visto" não aceita: id.');
    expect(() => conferirCorpoDoVisto('x')).toThrow(BadRequestException);
    expect(conferirCorpoDoVistoDaLoja({ id: R, unidade: U, atorId: U, atorPerfil: 'gerente' })).toEqual({ id: R, unidade: U, atorId: U, atorPerfil: 'gerente' });
    expect(conferirCorpoDoVistoDaLoja({ id: R })).toEqual({ id: R, unidade: null, atorId: null, atorPerfil: 'execucao' });
    expect(() => conferirCorpoDoVistoDaLoja({ id: R, atorNome: 'Ana' })).toThrow('Campos que o "Visto" não aceita: atorNome.');
    expect(() => conferirCorpoDoVistoDaLoja({ id: 'abc' })).toThrow(NotFoundException);
    expect(() => conferirCorpoDoVistoDaLoja({ id: R, unidade: 'todas' })).toThrow('Loja inválida.');
    expect(() => conferirCorpoDoVistoDaLoja({ id: R, atorId: 7 })).toThrow(BadRequestException);
    expect(() => conferirCorpoDoVistoDaLoja([R])).toThrow(BadRequestException);
    expect(unidadeDaConsulta(U)).toBe(U);
    expect(unidadeDaConsulta([U, R])).toBe(U);
    expect(unidadeDaConsulta('todas')).toBeNull();
    expect(unidadeDaConsulta(undefined)).toBeNull();
  });

  it('a linha que a tela recebe: o instante como instante, o número sem vazio, "quer falar" só com true', () => {
    expect(
      recadoDaLinha({ id: R, pedidoId: U, numero: '', canal: '99food', texto: 'Casa 2', querFalar: 't', criadoEm: new Date('2026-12-09T23:10:00Z') }),
    ).toEqual({ id: R, pedidoId: U, numero: null, canal: '99food', texto: 'Casa 2', querFalar: false, criadoEm: '2026-12-09T23:10:00.000Z' });
    expect(recadoDaLinha({ id: R, pedidoId: U, numero: 4821, canal: 'ifood', texto: 'x', querFalar: true, criadoEm: '2026-12-09T20:11:00-03:00' })).toMatchObject({
      numero: '4821',
      querFalar: true,
      criadoEm: '2026-12-09T23:11:00.000Z',
    });
  });

  it('o servidor da loja lê na nuvem com o token e a empresa de quem está logado; a falha vira "não li", nunca a lista vazia calada', async () => {
    const linha = { id: R, pedidoId: U, numero: '4821', canal: 'ifood', texto: 'Portão azul', querFalar: false, criadoEm: '2026-12-09T23:11:00.000Z' };
    const ok = noServidorDaLoja(async () => resposta(200, { lido: true, recados: [linha] }));
    expect(await ok.s.abertos(user, U)).toEqual({ lido: true, recados: [linha] });
    expect(ok.chamadas).toHaveLength(1);
    expect(ok.chamadas[0].url).toBe(`https://nuvem.teste/api/v1/delivery/recados-da-entrega-da-loja?unidade=${U}`);
    expect(ok.chamadas[0].p).toMatchObject({ method: 'GET', headers: { 'x-sync-token': 'token-do-servidor', 'x-regem-empresa': R } });
    // todas as lojas (presidente): sem a consulta
    await ok.s.abertos(user, null);
    expect(ok.chamadas[1].url).toBe('https://nuvem.teste/api/v1/delivery/recados-da-entrega-da-loja');

    const naoLi = { lido: false, recados: [], motivo: 'Os recados do cliente não foram lidos agora (sem conexão com a nuvem).' };
    expect(await noServidorDaLoja(async () => resposta(500, { message: 'falhou' })).s.abertos(user, U)).toEqual(naoLi);
    expect(await noServidorDaLoja(async () => resposta(403, { message: 'outra empresa' })).s.abertos(user, U)).toEqual(naoLi);
    expect(await noServidorDaLoja(async () => resposta(200, { nada: true })).s.abertos(user, U)).toEqual(naoLi);
    expect(
      await noServidorDaLoja(async () => {
        throw new Error('fetch failed');
      }).s.abertos(user, U),
    ).toEqual(naoLi);
    delete process.env.SYNC_TOKEN;
    const semToken = noServidorDaLoja(async () => resposta(200, { lido: true, recados: [] }));
    expect(await semToken.s.abertos(user, U)).toEqual(naoLi);
    expect(semToken.chamadas).toEqual([]);
  });

  it('o "Visto" no servidor da loja vai à nuvem com quem marcou; a recusa dela volta com o motivo; sem resposta, 502 (não repete o envio)', async () => {
    const feito = { ok: true, id: R, jaEstava: false, vistoEm: '2026-12-09T23:12:00.000Z', vistoPor: 'Ana' };
    const ok = noServidorDaLoja(async () => resposta(200, feito));
    expect(await ok.s.visto(user, U, R, {})).toEqual(feito);
    expect(ok.chamadas[0].url).toBe('https://nuvem.teste/api/v1/delivery/recados-da-entrega-da-loja/visto');
    expect(ok.chamadas[0].p).toMatchObject({ method: 'POST', headers: { 'x-sync-token': 'token-do-servidor', 'x-regem-empresa': R } });
    expect(JSON.parse(String(ok.chamadas[0].p.body))).toEqual({ id: R, unidade: U, atorId: U, atorPerfil: 'gerente' });

    await expect(noServidorDaLoja(async () => resposta(404, { message: 'Recado não encontrado.' })).s.visto(user, U, R, {})).rejects.toThrow(
      new NotFoundException('Recado não encontrado.'),
    );
    await expect(noServidorDaLoja(async () => resposta(400, { message: 'Loja inválida.' })).s.visto(user, U, R, {})).rejects.toThrow('Loja inválida.');
    const caiu = noServidorDaLoja(async () => {
      throw new Error('fetch failed');
    });
    await expect(caiu.s.visto(user, U, R, {})).rejects.toBeInstanceOf(BadGatewayException);
    expect(caiu.chamadas).toHaveLength(1);
    // a recusa da forma vem ANTES de ir à nuvem
    const nada = noServidorDaLoja(async () => resposta(200, feito));
    await expect(nada.s.visto(user, U, R, { quem: 'x' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(nada.s.visto(user, U, 'abc', {})).rejects.toBeInstanceOf(NotFoundException);
    expect(nada.chamadas).toEqual([]);
  });

  it('as rotas do servidor da loja são só da nuvem; as da tela pedem a mesma permissão da lista do Painel', () => {
    const p = RecadosDaEntregaController.prototype as any;
    expect(Reflect.getMetadata(CLOUD_ONLY, p.abertosDaLoja)).toBe(true);
    expect(Reflect.getMetadata(CLOUD_ONLY, p.vistoDaLoja)).toBe(true);
    expect(Reflect.getMetadata(CLOUD_ONLY, p.abertos)).toBeUndefined();
    expect(Reflect.getMetadata(CLOUD_ONLY, p.visto)).toBeUndefined();
    expect(Reflect.getMetadata('path', p.abertos)).toBe('recados-da-entrega');
    expect(Reflect.getMetadata('path', p.visto)).toBe('recados-da-entrega/:id/visto');
    expect(Reflect.getMetadata('path', p.abertosDaLoja)).toBe('recados-da-entrega-da-loja');
    expect(Reflect.getMetadata('path', p.vistoDaLoja)).toBe('recados-da-entrega-da-loja/visto');
    // a MESMA permissão da lista do Painel (V75): quem vê os pedidos vê os recados deles
    const doPainel = Reflect.getMetadata(REQUIRE_PERM, (DeliveryController.prototype as any).pedidos);
    expect(doPainel).toEqual({ modulo: 'delivery', acao: undefined });
    expect(Reflect.getMetadata(REQUIRE_PERM, p.abertos)).toEqual(doPainel);
    expect(Reflect.getMetadata(REQUIRE_PERM, p.visto)).toEqual(doPainel);
  });
});
