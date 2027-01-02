import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { AtendenteFerramentasService } from '../atendente/atendente-ferramentas.service';
import { RoboPedidoController } from '../cardapio/robo-pedido.controller';
import { RoboPedidoService } from '../cardapio/robo-pedido.service';
import { type MotivoDaCozinha, conferirCorpoDoRecadoACozinha, mensagemDaCozinha } from './recado-da-cozinha';
import { type PedidoDoRobo, destinoDaCozinha, pedidoParaOAtendente } from './robo-do-chat';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O recado do cliente à COZINHA pelo chat do iFood e da 99 (CH-9 a CH-11 do `mockups/regem-chat-ponte-como-whatsapp.html`), sem
// banco: para onde ele vai, o corpo da ferramenta, as frases que voltam à IA e a porta. O caminho inteiro — o cartão, a via, a tela
// da loja — está no `robo-do-chat-pg.spec.ts`.

const UUID = '11111111-2222-4333-8444-555555555555';

describe('CH-9 e CH-10 — para onde vai o recado (destinoDaCozinha, a regra única do campo e da ferramenta)', () => {
  const vai = (p: Partial<Parameters<typeof destinoDaCozinha>[0]>) => destinoDaCozinha({ status: 'confirmado', modo: 'propria_canal', ...p });

  it('sendo feito → a cozinha; pronto → a tela da loja', () => {
    for (const status of ['novo', 'confirmado']) expect(vai({ status })).toEqual({ vaiPara: 'cozinha', naoDa: null });
    expect(vai({ status: 'pronto' })).toEqual({ vaiPara: 'loja', naoDa: null });
  });
  it('quem entrega não importa enquanto a comida está na loja: entregador do iFood e retirada também vão à cozinha', () => {
    for (const modo of ['propria_canal', 'logistica_canal', 'retirada'] as const) expect(vai({ modo }).vaiPara).toBe('cozinha');
  });
  it('saiu para entrega → não dá; a retirada "despachada" ainda está no balcão → a tela da loja', () => {
    for (const modo of ['propria_canal', 'logistica_canal'] as const) expect(vai({ status: 'despachado', modo })).toEqual({ vaiPara: null, naoDa: 'ja_saiu' });
    expect(vai({ status: 'despachado', modo: 'retirada' })).toEqual({ vaiPara: 'loja', naoDa: null });
  });
  it('acabou, dois pedidos do cliente ou a loja que deixa a mudança com a equipe → não dá, cada um com o motivo', () => {
    for (const status of ['entregue', 'concluido', 'cancelado', 'qualquer']) expect(vai({ status })).toEqual({ vaiPara: null, naoDa: 'pedido_encerrado' });
    expect(vai({ doisPedidos: true, status: 'cancelado' }).naoDa).toBe('dois_pedidos');
    expect(vai({ mudaPedido: false })).toEqual({ vaiPara: null, naoDa: 'com_a_equipe' });
    // o ajuste nasce ligado: só o `false` gravado desliga
    for (const mudaPedido of [true, null, undefined]) expect(vai({ mudaPedido }).vaiPara).toBe('cozinha');
    // o motivo de verdade vem antes do ajuste: o que já saiu não é "com a equipe"
    expect(vai({ mudaPedido: false, status: 'despachado' }).naoDa).toBe('ja_saiu');
  });
  it('o campo que a IA lê sai da mesma regra', () => {
    const p: PedidoDoRobo = { status: 'confirmado', despachadoEm: null, modo: 'propria_canal', cliente: 'Ana Souza', canal: 'ifood' };
    const lido = (o: Partial<PedidoDoRobo>, d: any = {}) => pedidoParaOAtendente({ ...p, ...o }, '1234', null, d).recadoParaACozinha;
    expect(lido({})).toBe('cozinha');
    expect(lido({ status: 'pronto' })).toBe('loja');
    expect(lido({ status: 'despachado' })).toBeNull();
    expect(lido({}, { mudaPedido: false })).toBeNull();
    expect(lido({}, { doisPedidos: true })).toBeNull();
    expect(pedidoParaOAtendente(p, '1234', null, { mudancaPedidaNoApp: 'Às 20:41 o cliente pediu…' }).mudancaPedidaNoApp).toBe('Às 20:41 o cliente pediu…');
    expect(pedidoParaOAtendente(p, '1234', null, {}).mudancaPedidaNoApp).toBeNull();
  });
});

describe('a ferramenta do recado à cozinha: o corpo e as frases que voltam à IA', () => {
  it('o corpo só com os campos da ferramenta (V158): o resto 400 com o nome; o tipo errado 400', () => {
    expect(conferirCorpoDoRecadoACozinha({ recado: 'Sem cebola', item: 'X-Salada', pedido: '' })).toEqual({ recado: 'Sem cebola', item: 'X-Salada', pedido: '' });
    expect(conferirCorpoDoRecadoACozinha({ recado: 'x', pedido: 1234, instancia: 'chat:x' })).toEqual({ recado: 'x', item: '', pedido: '1234' });
    expect(conferirCorpoDoRecadoACozinha(undefined)).toEqual({ recado: '', item: '', pedido: '' });
    const recusa = (b: unknown) => {
      try {
        conferirCorpoDoRecadoACozinha(b);
      } catch (e) {
        expect(e).toBeInstanceOf(BadRequestException);
        return (e as BadRequestException).message;
      }
      throw new Error('aceitou');
    };
    expect(recusa({ recado: 'x', telefone: '5521999990000', pedidoId: UUID })).toBe('Campos que o recado não aceita: telefone, pedidoId.');
    expect(recusa({ recado: 12 })).toContain('recado');
    expect(recusa({ item: ['x'] })).toContain('item');
    expect(recusa({ pedido: { id: 1 } })).toContain('pedido');
    expect(recusa({ instancia: 1 })).toContain('instancia');
    for (const b of ['texto', [1]]) expect(recusa(b)).toBe('Corpo do recado inválido.');
  });

  it('"avisei a cozinha" só quando o recado está no cartão; senão, a loja — e nunca a promessa de que dá tempo', () => {
    const cozinha = mensagemDaCozinha({ ok: true, foiPara: 'cozinha', jaEstava: false }, { numero: '1234', status: 'confirmado' });
    expect(cozinha).toMatch(/^Recado gravado no cartão da cozinha, no pedido #1234\. Diga ao cliente que você avisou a cozinha — não prometa que ainda dá tempo\./);
    expect(mensagemDaCozinha({ ok: true, foiPara: 'cozinha', jaEstava: true }, { numero: '#1234' })).toContain('A cozinha já tinha esse recado, no pedido #1234.');
    const pronto = mensagemDaCozinha({ ok: true, foiPara: 'loja', jaEstava: false }, { numero: '1234', status: 'pronto' });
    expect(pronto).toContain('O pedido #1234 já está pronto: o recado foi para a tela da loja.');
    expect(pronto).toContain('ver se ainda dá — não prometa');
    // sendo feito, e a cozinha sem KDS ligado nem impressora: não diz que ela viu
    const semQuemVeja = mensagemDaCozinha({ ok: true, foiPara: 'loja', jaEstava: false }, { numero: '1234', status: 'confirmado' });
    expect(semQuemVeja).toContain('você avisou a loja — não diga que a cozinha já viu');
    expect(semQuemVeja).not.toContain('já está pronto');
    for (const m of [cozinha, pronto, semQuemVeja]) expect(m).toMatch(/não prometa|nem prometa/);
    // G8 de 02/01/2027 (ERR-2210): "você vai ver pela situação no app do iFood" se o tomate saiu. Não vê.
    for (const m of [cozinha, pronto, semQuemVeja]) expect(m).toContain('O aplicativo não mostra se o recado foi atendido: nunca diga que mostra.');
    expect(mensagemDaCozinha({ ok: false, motivo: 'ja_saiu' }, { numero: '1234' })).not.toContain('recado foi atendido');
  });

  it('cada recusa com o motivo exato e o que não acrescentar (V131)', () => {
    const ctx = { numero: '1234', status: 'entregue', pedidos: ['1234', '5678'] };
    const m = (motivo: MotivoDaCozinha, o: any = {}) => mensagemDaCozinha({ ok: false, motivo }, { ...ctx, ...o });
    expect(m('sem_recado')).toContain('Faltou o recado');
    expect(m('pedido_encerrado')).toContain('O pedido #1234 já foi entregue: a cozinha não tem mais o que mudar.');
    expect(m('pedido_encerrado', { status: 'cancelado' })).toContain('foi cancelado');
    expect(m('ja_saiu')).toContain('O pedido #1234 já saiu para entrega');
    expect(m('com_a_equipe')).toContain('chamar_atendente, tipo mudanca');
    expect(m('com_a_equipe')).toContain('não diga que avisou a cozinha');
    for (const x of ['pedido_encerrado', 'ja_saiu', 'com_a_equipe'] as MotivoDaCozinha[]) expect(m(x)).toContain('sem acrescentar outro motivo');
    expect(m('dois_pedidos')).toContain('(#1234 e #5678)');
    for (const x of ['sem_pedido', 'dois_pedidos', 'pedido_nao_achado'] as MotivoDaCozinha[]) expect(m(x)).toContain('não diga que avisou');
    for (const x of ['sem_recado', 'sem_pedido', 'dois_pedidos', 'pedido_nao_achado', 'pedido_encerrado', 'ja_saiu', 'com_a_equipe'] as MotivoDaCozinha[])
      expect(m(x)).not.toMatch(/telefone|whatsapp/i); // a plataforma proíbe contato
  });

  it('alergia: o recado vai, e a equipe também entra (CH-11)', () => {
    for (const foiPara of ['cozinha', 'loja'] as const)
      for (const status of ['confirmado', 'pronto']) {
        const t = mensagemDaCozinha({ ok: true, foiPara, jaEstava: false }, { numero: '1', status, saude: true });
        expect(t).toContain('chame também a equipe agora (chamar_atendente, tipo mudanca)');
        expect(t).toContain('não garanta que o pedido fica sem o ingrediente');
      }
    expect(mensagemDaCozinha({ ok: true, foiPara: 'cozinha', jaEstava: false }, { numero: '1' })).not.toContain('alergia');
  });
});

describe('a porta do recado à cozinha (rota, controlador e executor): as recusas antes de qualquer leitura', () => {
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
    await expect(servico.recadoDaCozinha('errada', `chat:${UUID}`, { recado: 'x' })).rejects.toBeInstanceOf(UnauthorizedException);
    for (const instancia of ['teste:abc', 'cm:abc', 'minha-instancia', ''])
      await expect(servico.recadoDaCozinha(SEGREDO, instancia, { recado: 'x' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(servico.recadoDaCozinha(SEGREDO, `chat:${UUID}`, { recado: 'x', telefone: '5521999990000' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('o controlador: a chave da URL (ou do corpo) e a senha do cabeçalho vão ao serviço; o corpo vai inteiro para a conferência', async () => {
    const chamadas: any[] = [];
    const ctl = new RoboPedidoController({ recadoDaCozinha: async (...a: any[]) => chamadas.push(a) } as any);
    await ctl.recadoDaCozinha({ recado: 'Sem cebola', item: 'X-Salada', pedido: '' }, { instancia: `chat:${UUID}` }, ' segredo ');
    await ctl.recadoDaCozinha({ recado: 'x', instancia: `chat:${UUID}` }, {}, undefined);
    expect(chamadas).toEqual([
      ['segredo', `chat:${UUID}`, { recado: 'Sem cebola', item: 'X-Salada', pedido: '' }],
      ['', `chat:${UUID}`, { recado: 'x', instancia: `chat:${UUID}` }],
    ]);
  });

  it('o executor da IA: a ferramenta só roda no chat, e chega à porta com a chave da conversa', async () => {
    const conversa = (instancia: string) => ({ instancia, phoneNumberId: '', de: instancia, nome: 'Ana', cardapioToken: 'tok', ficha: '' });
    const recusa = { ok: false, dados: { erro: 'Esta ferramenta não serve nesta conversa: use só as da lista.' } };
    const executor = new AtendenteFerramentasService({} as any);
    for (const instancia of ['minha-instancia', 'teste:abc']) expect(await executor.executar('recado_para_a_cozinha', { recado: 'x' }, conversa(instancia))).toEqual(recusa);
    const chamadas: any[] = [];
    (executor as any).pedido = { recadoDaCozinha: async (...a: any[]) => (chamadas.push(a), { ok: true, foiPara: 'cozinha' }) };
    const feito = await executor.executar('recado_para_a_cozinha', { recado: 'Sem cebola', item: 'X-Salada', pedido: '' }, conversa(`chat:${UUID}`));
    expect(feito).toMatchObject({ ok: true, dados: { ok: true, foiPara: 'cozinha' } });
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0].slice(0, 2)).toEqual([{ recado: 'Sem cebola', item: 'X-Salada', pedido: '' }, { instancia: `chat:${UUID}`, phoneNumberId: '' }]);
  });
});
