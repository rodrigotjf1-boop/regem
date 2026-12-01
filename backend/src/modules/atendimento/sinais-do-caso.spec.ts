import { TRIAGEM_PADRAO } from '../../common/triagem';
import { mensagensSeguidas, sinalDasMensagensSeguidas, sinaisDoPedido } from './sinais-do-caso';

// OS SINAIS QUE O REGEM CONFERE SOZINHO (T1b da triagem — Q2; protótipo `mockups/regem-triagem-atendimento.html`) — as regras
// puras. A leitura do banco e a soma ao caso estão em `atendimento-fila-pg.spec.ts`.

const t0 = new Date('2026-12-01T23:00:00Z');
const seg = (s: number) => new Date(t0.getTime() + s * 1000);
const entrada = (s: number) => ({ direcao: 'entrada' as const, texto: 'oi?', em: seg(s) });
const saida = (s: number) => ({ direcao: 'saida' as const, texto: 'Já vejo', em: seg(s) });

describe('mensagens seguidas (TR-12)', () => {
  it('conta as que chegaram depois da última resposta, dentro da janela', () => {
    expect(mensagensSeguidas([entrada(-100), saida(-90), entrada(-60), entrada(-30), entrada(0)], t0, 2)).toBe(3);
    // a que veio antes da resposta não conta; a que passou da janela também não
    expect(mensagensSeguidas([entrada(-200), entrada(-60), entrada(-30)], t0, 2)).toBe(2);
  });
  it('as que chegam com até 3 s uma da outra são a mesma fala (a junção)', () => {
    expect(mensagensSeguidas([entrada(-60), entrada(-59), entrada(-57), entrada(-20), entrada(-1)], t0, 2)).toBe(3);
    expect(mensagensSeguidas([entrada(-10), entrada(-8), entrada(-6), entrada(-4)], t0, 2)).toBe(1);
  });
  it('alguém respondeu no meio: recomeça a conta', () => {
    expect(mensagensSeguidas([entrada(-80), entrada(-60), saida(-50), entrada(-10)], t0, 2)).toBe(1);
  });
  it('o sinal só com o número dos ajustes (3 em 2 min no padrão)', () => {
    expect(sinalDasMensagensSeguidas([entrada(-60), entrada(-30)], t0, TRIAGEM_PADRAO)).toBeNull();
    expect(sinalDasMensagensSeguidas([entrada(-60), entrada(-30), entrada(0)], t0, TRIAGEM_PADRAO)).toMatchObject({
      codigo: 'mensagens_seguidas',
      nivel: 2,
      texto: '3 mensagens seguidas sem resposta',
    });
    // a loja que pede 5 em 3 minutos
    const a = { ...TRIAGEM_PADRAO, mensagensSeguidas: 5, janelaMin: 3 };
    expect(sinalDasMensagensSeguidas([entrada(-170), entrada(-120), entrada(-60), entrada(-30), entrada(0)], t0, a)?.codigo).toBe('mensagens_seguidas');
    expect(sinalDasMensagensSeguidas([entrada(-200), entrada(-120), entrada(-60), entrada(-30), entrada(0)], t0, a)).toBeNull();
  });
});

describe('o pedido ligado ao caso', () => {
  const pedido = (o: Record<string, unknown> = {}) => ({
    status: 'confirmado',
    tipo: 'entrega',
    canal: 'cardapio',
    raw: {},
    criadoEm: new Date(t0.getTime() - 70 * 60_000),
    ...o,
  });
  const prazo = { prometidoMin: 50, toleranciaMin: 10, lojaAvisouOAtraso: false };

  it('passou da previsão + a tolerância (a régua do aviso automático): Muito urgente', () => {
    // entrou há 70 min, a loja promete 50 e tolera 10: passou 20 min
    expect(sinaisDoPedido(pedido(), { prazo, textos: [], agora: t0 })).toEqual([
      { codigo: 'pedido_atrasado', nivel: 2, texto: 'O pedido passou 20 min da previsão' },
    ]);
    // dentro da tolerância, nada
    expect(sinaisDoPedido(pedido({ criadoEm: new Date(t0.getTime() - 55 * 60_000) }), { prazo, textos: [], agora: t0 })).toEqual([]);
    // sem o tempo da loja, sem atraso (não inventar); o pedido que acabou, nada
    expect(sinaisDoPedido(pedido(), { prazo: null, textos: [], agora: t0 })).toEqual([]);
    expect(sinaisDoPedido(pedido({ status: 'entregue' }), { prazo, textos: [], agora: t0 })).toEqual([]);
  });

  it('a conversa fala de alergia com o pedido ainda na cozinha: Muito urgente; depois que saiu, não', () => {
    const textos = ['Motivo: a cliente avisou que o filho tem alergia a camarão'];
    const recente = { criadoEm: new Date(t0.getTime() - 5 * 60_000) };
    expect(sinaisDoPedido(pedido(recente), { prazo, textos, agora: t0 }).map((s) => s.codigo)).toEqual(['alergia_com_pedido']);
    expect(sinaisDoPedido(pedido({ ...recente, status: 'novo' }), { prazo, textos: ['ele é ALÉRGICO'], agora: t0 }).map((s) => s.codigo)).toEqual([
      'alergia_com_pedido',
    ]);
    expect(sinaisDoPedido(pedido({ ...recente, status: 'despachado' }), { prazo, textos, agora: t0 })).toEqual([]);
    expect(sinaisDoPedido(pedido(recente), { prazo, textos: ['quero trocar a bebida'], agora: t0 })).toEqual([]);
    expect(sinaisDoPedido(null, { prazo, textos, agora: t0 })).toEqual([]);
  });
});
