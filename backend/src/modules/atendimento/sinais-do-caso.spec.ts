import { TRIAGEM_PADRAO } from '../../common/triagem';
import type { PrazoDoPedido } from '../../common/prazo-do-pedido';
import {
  NA_PORTA_M,
  distanciaM,
  mensagensSeguidas,
  sinalDasMensagensSeguidas,
  sinaisDaCobranca,
  sinaisDoEntregador,
  sinaisDoPedido,
} from './sinais-do-caso';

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
  // O prazo é DE CADA pedido (o `prazoParaOAcompanhar` lê a entrada dele): a loja promete 50 min e tolera 10.
  const prazoDo = (p: { criadoEm: unknown } | null): PrazoDoPedido => {
    const entrou = p?.criadoEm instanceof Date ? p.criadoEm : t0;
    return {
      prometidoMin: 50,
      prometidoAte: new Date(entrou.getTime() + 50 * 60_000),
      fonte: 'loja',
      toleranciaMin: 10,
      lojaAvisouOAtraso: false,
      avisaSozinhoSeAtrasar: false,
      cozinhaCheia: false,
      chovendo: false,
    };
  };
  const sinais = (p: ReturnType<typeof pedido> | null, textos: string[]) => sinaisDoPedido(p, { prazo: prazoDo(p), textos, agora: t0 });

  it('passou da previsão + a tolerância (a régua do aviso automático): Muito urgente', () => {
    // entrou há 70 min, a loja promete 50 e tolera 10: passou 20 min
    expect(sinais(pedido(), [])).toEqual([{ codigo: 'pedido_atrasado', nivel: 2, texto: 'O pedido passou 20 min da previsão' }]);
    // dentro da tolerância, nada
    expect(sinais(pedido({ criadoEm: new Date(t0.getTime() - 55 * 60_000) }), [])).toEqual([]);
    // sem o tempo da loja, sem atraso (não inventar); o pedido que acabou, nada
    expect(sinaisDoPedido(pedido(), { prazo: null, textos: [], agora: t0 })).toEqual([]);
    expect(sinais(pedido({ status: 'entregue' }), [])).toEqual([]);
  });

  it('a conversa fala de alergia com o pedido ainda na cozinha: Muito urgente; depois que saiu, não', () => {
    const textos = ['Motivo: a cliente avisou que o filho tem alergia a camarão'];
    const recente = { criadoEm: new Date(t0.getTime() - 5 * 60_000) };
    expect(sinais(pedido(recente), textos).map((s) => s.codigo)).toEqual(['alergia_com_pedido']);
    expect(sinais(pedido({ ...recente, status: 'novo' }), ['ele é ALÉRGICO']).map((s) => s.codigo)).toEqual(['alergia_com_pedido']);
    expect(sinais(pedido({ ...recente, status: 'despachado' }), textos)).toEqual([]);
    expect(sinais(pedido(recente), ['quero trocar a bebida'])).toEqual([]);
    expect(sinais(null, textos)).toEqual([]);
  });
});

describe('T1c — o entregador e a cobrança (os sinais que faltavam da tabela)', () => {
  const destino = { lat: -22.83, lng: -43.28 };
  // ~100 m, ~400 m, ~500 m, ~1,5 km e ~2 km ao norte do endereço (0,0009° de latitude ≈ 100 m)
  const a400 = { lat: -22.8264, lng: -43.28 };
  const a1500 = { lat: -22.8165, lng: -43.28 };
  const a100 = { lat: -22.8291, lng: -43.28 };
  const a500 = { lat: -22.8255, lng: -43.28 };
  const a2km = { lat: -22.812, lng: -43.28 };
  const pos = (p: { lat: number; lng: number }, segAtras = 30) => ({ ...p, em: seg(-segAtras) });
  const naRua = { status: 'despachado', tipo: 'entrega' };
  const entregue = (minAtras: number) => ({ status: 'concluido', tipo: 'entrega', concluidoEm: new Date(t0.getTime() - minAtras * 60_000) });
  const falta = ['Motivo: veio faltando a batata'];

  it('a distância é a da cerca de chegada (haversine)', () => {
    expect(Math.round(distanciaM(destino, a100) / 10)).toBe(10);
    expect(Math.round(distanciaM(destino, a2km) / 100)).toBe(20);
  });

  it('entregador na porta (Imediato): o pedido na rua e a posição de até 3 min a até 150 m', () => {
    expect(sinaisDoEntregador(naRua, { posicao: pos(a100), destino, textos: [], agora: t0 })).toEqual([
      { codigo: 'entregador_na_porta', nivel: 1, texto: 'O entregador está a 100 m do endereço e o pedido não foi entregue' },
    ]);
    // longe, posição velha, sem endereço geocodificado, retirada: nada (não se adivinha)
    expect(sinaisDoEntregador(naRua, { posicao: pos(a500), destino, textos: [], agora: t0 })).toEqual([]);
    expect(sinaisDoEntregador(naRua, { posicao: pos(a100, 4 * 60), destino, textos: [], agora: t0 })).toEqual([]);
    expect(sinaisDoEntregador(naRua, { posicao: pos(a100), destino: null, textos: [], agora: t0 })).toEqual([]);
    expect(sinaisDoEntregador({ ...naRua, tipo: 'retirada' }, { posicao: pos(a100), destino, textos: [], agora: t0 })).toEqual([]);
    expect(NA_PORTA_M).toBe(150);
  });

  it('item faltando com o entregador ainda perto (Muito urgente): entregue há até 15 min, a até o "Entregador perto" da loja (padrão 500 m) e a conversa fala do item', () => {
    expect(sinaisDoEntregador(entregue(5), { posicao: pos(a400), destino, textos: falta, agora: t0 })).toEqual([
      { codigo: 'item_faltando_perto', nivel: 2, texto: 'O entregador ainda está a 400 m (entregou há 5 min)' },
    ]);
    // o ajuste da loja manda: a ~500 m passa do padrão (500); com "Entregador perto" em 2.000 m, ~1,5 km ainda é perto
    expect(sinaisDoEntregador(entregue(5), { posicao: pos(a500), destino, textos: falta, agora: t0 })).toEqual([]);
    expect(sinaisDoEntregador(entregue(5), { posicao: pos(a1500), destino, textos: falta, agora: t0, pertoM: 2000 }).map((s) => s.codigo)).toEqual(['item_faltando_perto']);
    expect(sinaisDoEntregador(entregue(5), { posicao: pos(a400), destino, textos: falta, agora: t0, pertoM: 300 })).toEqual([]);
    expect(sinaisDoEntregador({ ...entregue(5), status: 'entregue', entregueEm: new Date(t0.getTime() - 3 * 60_000) }, { posicao: pos(a400), destino, textos: ['o refri não veio'], agora: t0 }).map((s) => s.codigo)).toEqual(['item_faltando_perto']);
    // longe, entregue há mais de 15 min, a conversa fala de outra coisa: nada
    expect(sinaisDoEntregador(entregue(5), { posicao: pos(a2km), destino, textos: falta, agora: t0 })).toEqual([]);
    expect(sinaisDoEntregador(entregue(20), { posicao: pos(a400), destino, textos: falta, agora: t0 })).toEqual([]);
    expect(sinaisDoEntregador(entregue(5), { posicao: pos(a400), destino, textos: ['estava ótimo, obrigado'], agora: t0 })).toEqual([]);
    // na rua e a conversa fala do item: é "na porta" (perto) ou nada (longe) — o item faltando é DEPOIS de entregar
    expect(sinaisDoEntregador(naRua, { posicao: pos(a500), destino, textos: falta, agora: t0 })).toEqual([]);
  });

  it('cobrança em dobro (Imediato): a marca lida no banco', () => {
    expect(sinaisDaCobranca({ emDobro: true })).toEqual([{ codigo: 'cobranca_em_dobro', nivel: 1, texto: 'Dois pedidos iguais pagos antes, sem "São dois pedidos"' }]);
    expect(sinaisDaCobranca({ emDobro: false })).toEqual([]);
    expect(sinaisDaCobranca(null)).toEqual([]);
  });
});
