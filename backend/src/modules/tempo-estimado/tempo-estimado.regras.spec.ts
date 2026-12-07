import { medidasDaLoja } from '../../common/tempo-estimado-niveis';
import {
  aprenderLoja,
  calcularFoto,
  decidirEpisodios,
  entregaReal,
  fimDoPedido,
  horarioDaUltimaHora,
  medirLoja,
  modoDoPedido,
  percentil,
  prazoDaSombra,
  preparoEsperado,
  resumirHoras,
  type Aprendizado,
  type MedidasDaLoja,
  type PedidoDaLoja,
} from './tempo-estimado.regras';

// As regras do tempo estimado (F1, modo sombra) com LOJAS INVENTADAS em cada fase de vida (seção 4.9 do plano): nenhum
// número aqui é de loja de verdade.

const MIN = 60_000;
const DIA = 24 * 60 * MIN;
const FUSO = 'America/Sao_Paulo';
// Segunda, 07/12/2026, 21h00 em Brasília.
const AGORA = new Date('2026-12-08T00:00:00.000Z');

function pedido(criadoEm: Date, preparoMin: number | null, o: Partial<PedidoDaLoja> = {}): PedidoDaLoja {
  return {
    canal: 'cardapio',
    tipo: 'entrega',
    modo: 'loja',
    status: 'concluido',
    criadoEm,
    fimCozinha: preparoMin == null ? null : new Date(criadoEm.getTime() + preparoMin * MIN),
    entregueEm: null,
    concluidoEm: null,
    agendado: false,
    ...o,
  };
}

/** `n` pedidos a cada `intervaloMin` a partir de `inicio`; o preparo pela carga teórica do grupo (os que entraram em 30 min). */
function grupo(inicio: Date, n: number, intervaloMin: number, preparo: (carga: number) => number, o: Partial<PedidoDaLoja> = {}): PedidoDaLoja[] {
  const teto = Math.ceil(30 / intervaloMin);
  return Array.from({ length: n }, (_, i) => pedido(new Date(inicio.getTime() + i * intervaloMin * MIN), preparo(Math.min(i + 1, teto)), o));
}

/** O instante de um dia ANTES de AGORA às `hora` de Brasília (−3). */
const diasAtras = (dias: number, hora: number, minuto = 0) =>
  new Date(Date.UTC(2026, 11, 7 - dias, hora + 3, minuto, 0));

/** Uma loja inventada com `semanas` de vida: noites calmas, sextas médias e sábados cheios (o preparo sobe com a carga). */
function lojaInventada(semanas: number, o: { comEntregador?: boolean; preparoBase?: number } = {}): { pedidos: PedidoDaLoja[]; primeiro: Date } {
  const base = o.preparoBase ?? 12;
  const pedidos: PedidoDaLoja[] = [];
  const dias = semanas * 7 + 1;
  for (let d = dias; d >= 1; d--) {
    const dia = diasAtras(d, 18);
    const ds = dia.getUTCDay(); // 21h UTC = 18h em Brasília: mesmo dia
    // Toda noite: 12 pedidos, um a cada 15 min (carga 1 a 2).
    const calmos = grupo(dia, 12, 15, () => base);
    if (o.comEntregador) {
      // O app do entregador: entregue 12 min depois de sair (o balcão gravaria igual ao concluído — aqui não).
      for (const p of calmos) p.entregueEm = new Date(p.fimCozinha!.getTime() + 12 * MIN);
    }
    pedidos.push(...calmos);
    if (ds === 5) {
      // Sexta: 18 a cada 5 min (carga 6, das 21h30 às 22h55) e 30 a cada 2,5 min (carga 12, das 23h30), separados por mais de 30 min.
      pedidos.push(...grupo(diasAtras(d, 21, 30), 18, 5, () => base));
      pedidos.push(...grupo(diasAtras(d, 23, 30), 30, 2.5, () => base));
    }
    if (ds === 6) {
      // Sábado: 45 a cada 2 min (carga 15) — da carga 15 em diante a cozinha leva o dobro.
      pedidos.push(...grupo(diasAtras(d, 21, 30), 45, 2, (c) => (c >= 15 ? base * 2 : base)));
    }
  }
  return { pedidos, primeiro: pedidos[0].criadoEm };
}

/** Um aprendizado pronto (todas as medidas), com a curva e o padrão dados. */
function aprendizadoPronto(o: Partial<Aprendizado> = {}): Aprendizado {
  const { nivel, medidas } = medidasDaLoja({
    semanas: 8,
    preparoN: 2000,
    trajetoN: 400,
    curvaMenorFaixa: { n: 200, rotulo: '20 a 29' },
    horariosComPadrao: 100,
    horasChuva: 0,
  });
  return {
    nivel,
    medidas,
    semanas: 8,
    primeiroPedidoEm: new Date(AGORA.getTime() - 70 * DIA),
    preparoN: 2000,
    preparoNormalMin: 12,
    curva: [
      { de: 0, ate: 4, n: 300, p50: 12, p80: 18 },
      { de: 5, ate: 9, n: 600, p50: 12, p80: 19 },
      { de: 10, ate: 14, n: 500, p50: 13, p80: 20 },
      { de: 15, ate: 19, n: 400, p50: 18, p80: 30 },
      { de: 20, ate: 29, n: 200, p50: 32, p80: 45 },
      { de: 30, ate: null, n: 3, p50: 50, p80: 50 },
    ],
    pontoVirada: 15,
    trajetoN: 400,
    trajetoNormalMin: 12,
    trajetoPorHora: { '21': 13 },
    padrao: {},
    picoPedidosHora: null,
    horasChuva: 0,
    ...o,
  };
}

const medidas = (o: Partial<MedidasDaLoja> = {}): MedidasDaLoja => ({
  carga: 5,
  ultimaHora: 10,
  emAndamento: 4,
  atrasados: 0,
  preparoPorCanal: { cardapio: [11, 12, 12, 13] },
  trajeto: [10, 12, 14],
  ...o,
});

describe('percentil (como o percentile_cont)', () => {
  it('interpola e arredonda a uma casa; vazio = null', () => {
    expect(percentil([10, 20], 0.5)).toBe(15);
    expect(percentil([1, 2, 3, 4], 0.9)).toBe(3.7);
    expect(percentil([], 0.5)).toBeNull();
  });
});

describe('quem entrega e a hora real da entrega (L1)', () => {
  it('modoDoPedido segue a regra única do modo-entrega', () => {
    expect(modoDoPedido({ tipo: 'entrega', canal: 'ifood', entregaPor: 'IFOOD' })).toBe('plataforma');
    expect(modoDoPedido({ tipo: 'entrega', canal: 'ifood', entregaPor: 'MERCHANT' })).toBe('loja');
    expect(modoDoPedido({ tipo: 'entrega', canal: '99food', tipo99: '1' })).toBe('plataforma');
    expect(modoDoPedido({ tipo: 'entrega', canal: '99food', tipo99: '2' })).toBe('loja');
    expect(modoDoPedido({ tipo: 'retirada', canal: 'cardapio' })).toBe('retirada');
    expect(modoDoPedido({ tipo: 'entrega', canal: 'anotaai' })).toBe('loja');
  });

  const entrou = diasAtras(1, 20);
  it('o app do entregador (só entregue_em) é a entrega; o balcão (entregue = concluído) não é', () => {
    const app = pedido(entrou, 12, { entregueEm: new Date(entrou.getTime() + 25 * MIN), concluidoEm: new Date(entrou.getTime() + 90 * MIN) });
    expect(entregaReal(app)).toEqual({ em: app.entregueEm, fonte: 'entregador' });
    const balcao = pedido(entrou, 12, { entregueEm: new Date(entrou.getTime() + 25 * MIN), concluidoEm: new Date(entrou.getTime() + 25 * MIN) });
    expect(entregaReal(balcao)).toBeNull();
  });

  it('o concluído do iFood vale só de 1 a 60 min depois de sair', () => {
    const ok = pedido(entrou, 12, { canal: 'ifood', concluidoEm: new Date(entrou.getTime() + 30 * MIN) });
    expect(entregaReal(ok)?.fonte).toBe('ifood_concluido');
    const tarde = pedido(entrou, 12, { canal: 'ifood', concluidoEm: new Date(entrou.getTime() + 180 * MIN) });
    expect(entregaReal(tarde)).toBeNull();
    // O concluído de outro canal (o fechamento do Anota Aí, por exemplo) não é a entrega.
    expect(entregaReal(pedido(entrou, 12, { canal: 'anotaai', concluidoEm: new Date(entrou.getTime() + 30 * MIN) }))).toBeNull();
  });

  it('na retirada, o fim é a hora em que ficou pronto', () => {
    const r = pedido(entrou, 15, { tipo: 'retirada', modo: 'retirada' });
    expect(entregaReal(r)).toBeNull();
    expect(fimDoPedido(r)).toEqual({ em: r.fimCozinha, fonte: 'pronto' });
  });
});

describe('medirLoja — a foto de agora (4.1)', () => {
  it('carga = os que entraram nos 30 min; cancelado e agendado ficam fora', () => {
    const m = medirLoja(
      [
        pedido(new Date(AGORA.getTime() - 10 * MIN), null, { status: 'confirmado' }),
        pedido(new Date(AGORA.getTime() - 29 * MIN), null, { status: 'confirmado' }),
        pedido(new Date(AGORA.getTime() - 31 * MIN), null, { status: 'confirmado' }),
        pedido(new Date(AGORA.getTime() - 5 * MIN), null, { status: 'cancelado' }),
        pedido(new Date(AGORA.getTime() - 5 * MIN), null, { status: 'confirmado', agendado: true }),
      ],
      AGORA,
    );
    expect(m.carga).toBe(2);
    expect(m.ultimaHora).toBe(3);
    expect(m.emAndamento).toBe(3);
  });

  it('atrasados = em andamento que passaram da promessa; pronto para retirar não conta', () => {
    const passou = new Date(AGORA.getTime() - 5 * MIN);
    const m = medirLoja(
      [
        pedido(new Date(AGORA.getTime() - 60 * MIN), null, { status: 'confirmado', prometidoAte: passou }),
        pedido(new Date(AGORA.getTime() - 60 * MIN), 20, { status: 'pronto', tipo: 'retirada', modo: 'retirada', prometidoAte: passou }),
        pedido(new Date(AGORA.getTime() - 20 * MIN), null, { status: 'confirmado', prometidoAte: new Date(AGORA.getTime() + 20 * MIN) }),
      ],
      AGORA,
    );
    expect(m.atrasados).toBe(1);
  });

  it('o preparo da janela de 45 min, por canal; o trajeto só da entrega da loja', () => {
    const e1 = new Date(AGORA.getTime() - 50 * MIN); // saiu 38 min atrás
    const m = medirLoja(
      [
        pedido(e1, 12, { canal: 'ifood', entregueEm: new Date(e1.getTime() + 25 * MIN) }),
        pedido(new Date(AGORA.getTime() - 100 * MIN), 12, { canal: 'ifood' }), // saiu há 88 min: fora da janela
        pedido(new Date(AGORA.getTime() - 40 * MIN), 15, { canal: 'anotaai', modo: 'plataforma', entregueEm: new Date(AGORA.getTime() - 5 * MIN) }),
      ],
      AGORA,
    );
    expect(m.preparoPorCanal).toEqual({ ifood: [12], anotaai: [15] });
    expect(m.trajeto).toEqual([13]);
  });
});

describe('aprenderLoja — os níveis de cada loja ao longo da vida (4.9)', () => {
  it('loja no dia 1: nível 0, tudo "aprendendo" com o que falta', () => {
    const hoje = grupo(new Date(AGORA.getTime() - 3 * 60 * MIN), 5, 15, () => 12);
    const a = aprenderLoja({ pedidos: hoje, agora: AGORA, primeiroPedidoEm: hoje[0].criadoEm, fuso: FUSO });
    expect(a.nivel).toBe(0);
    expect(a.semanas).toBe(0);
    expect(a.medidas[0]).toMatchObject({ chave: 'medida_recente', pronta: false, falta: 'faltam 15 pedidos com o tempo de preparo medido' });
    expect(a.medidas.find((m) => m.chave === 'curva')?.falta).toBe('0 de 4 semanas');
    expect(a.pontoVirada).toBeNull();
  });

  it('loja com 2 semanas, sem o app do entregador: nível 1 (medida recente), trajeto e curva aprendendo', () => {
    const l = lojaInventada(2);
    const a = aprenderLoja({ pedidos: l.pedidos, agora: AGORA, primeiroPedidoEm: l.primeiro, fuso: FUSO });
    expect(a.nivel).toBe(1);
    expect(a.medidas.find((m) => m.chave === 'trajeto')?.falta).toBe('faltam 30 entregas com a hora de entrega nas últimas 4 semanas');
    expect(a.medidas.find((m) => m.chave === 'curva')?.falta).toBe('2 de 4 semanas');
    expect(a.preparoNormalMin).toBe(12);
  });

  it('loja com 5 semanas e o app do entregador: nível 3 — a curva e o ponto de virada DELA', () => {
    const l = lojaInventada(5, { comEntregador: true });
    const a = aprenderLoja({ pedidos: l.pedidos, agora: AGORA, primeiroPedidoEm: l.primeiro, fuso: FUSO });
    expect(a.nivel).toBe(3);
    expect(a.trajetoNormalMin).toBe(12);
    expect(a.curva.find((f) => f.de === 15)).toMatchObject({ p50: 24 });
    expect(a.pontoVirada).toBe(15);
    expect(a.medidas.find((m) => m.chave === 'padrao')?.falta).toBe('5 de 8 semanas');
    // A carga de 16 espera o preparo da faixa 15 a 19; a de 3, o da faixa mais baixa.
    expect(preparoEsperado(a.curva, 16)).toBe(24);
    expect(preparoEsperado(a.curva, 3)).toBe(12);
  });

  it('loja com 9 semanas: nível 4 — o padrão da semana, com o sábado cheio como horário de pico', () => {
    const l = lojaInventada(9, { comEntregador: true });
    const a = aprenderLoja({ pedidos: l.pedidos, agora: AGORA, primeiroPedidoEm: l.primeiro, fuso: FUSO });
    expect(a.semanas).toBe(8);
    expect(a.nivel).toBe(4);
    // Sábado (6), a hora centrada nas 22h00 (meia hora 44): os 45 pedidos das 21h30 às 23h00 → ~30 na hora.
    const sabado = a.padrao['6-44'];
    expect(sabado).toBeDefined();
    expect(sabado[1]).toBeGreaterThanOrEqual(25);
    expect(a.picoPedidosHora).not.toBeNull();
    expect(a.medidas.find((m) => m.chave === 'chuva')?.falta).toBe('faltam 20 horas de chuva com entregas medidas');
  });

  it('dia especial (feriado, jogo) fica fora do padrão', () => {
    const l = lojaInventada(9, { comEntregador: true });
    const sabados = new Set<string>();
    for (let d = 1; d <= 63; d++) {
      const x = diasAtras(d, 12);
      if (x.getUTCDay() === 6) sabados.add(x.toISOString().slice(0, 10));
    }
    const a = aprenderLoja({ pedidos: l.pedidos, agora: AGORA, primeiroPedidoEm: l.primeiro, fuso: FUSO, diasEspeciais: sabados });
    expect(a.padrao['6-44']).toBeUndefined();
  });

  it('loja pequena que nunca enche: curva pronta, SEM ponto de virada — "alta demanda" não acontece', () => {
    const pedidos: PedidoDaLoja[] = [];
    for (let d = 42; d >= 1; d--) pedidos.push(...grupo(diasAtras(d, 19), 8, 20, () => 14));
    const a = aprenderLoja({ pedidos, agora: AGORA, primeiroPedidoEm: pedidos[0].criadoEm, fuso: FUSO });
    expect(a.medidas.find((m) => m.chave === 'curva')?.pronta).toBe(true);
    expect(a.pontoVirada).toBeNull();
    const f = calcularFoto({ medidas: medidas({ carga: 25 }), aprendizado: a, configuradoMin: 40, anterior: null, agora: AGORA, fuso: FUSO });
    expect(f.regime).toBe('normal');
    expect(f.sinais).not.toContain('alta_demanda');
  });

  it('loja que mudou: só as 8 semanas recentes contam (a cozinha nova reaprende sozinha)', () => {
    const pedidos: PedidoDaLoja[] = [];
    for (let d = 84; d > 56; d--) pedidos.push(...grupo(diasAtras(d, 19), 10, 15, () => 30)); // antes da reforma
    for (let d = 56; d >= 1; d--) pedidos.push(...grupo(diasAtras(d, 19), 10, 15, () => 11)); // depois
    const a = aprenderLoja({ pedidos, agora: AGORA, primeiroPedidoEm: pedidos[0].criadoEm, fuso: FUSO });
    expect(a.preparoNormalMin).toBe(11);
  });
});

describe('calcularFoto — o prazo de agora em modo sombra (4.3) e as regras (4.5)', () => {
  it('loja no dia 1 (sem aprendizado): sem conta — vale o configurado', () => {
    const f = calcularFoto({ medidas: medidas(), aprendizado: null, configuradoMin: 40, anterior: null, agora: AGORA, fuso: FUSO });
    expect(f).toMatchObject({ nivel: 0, regime: 'sem_dados', prazoCalculadoMin: null, prazoSombraMin: null, motivo: null, sinais: [] });
  });

  it('demanda baixa com a cozinha rápida: a medida de agora + trajeto + 15 (o prazo DIMINUI)', () => {
    const f = calcularFoto({
      medidas: medidas({ carga: 4, preparoPorCanal: { cardapio: [9, 10, 10, 11] }, trajeto: [9, 10, 11] }),
      aprendizado: aprendizadoPronto(),
      configuradoMin: 40,
      anterior: null,
      agora: AGORA,
      fuso: FUSO,
    });
    expect(f.preparoUsadoMin).toBe(10);
    expect(f.trajetoMin).toBe(10);
    expect(f.trajetoFonte).toBe('recente');
    expect(f.prazoCalculadoMin).toBe(35);
    expect(f.regime).toBe('normal');
  });

  it('alta demanda: a curva antecipa a fila (o maior entre o recente e o esperado), motivo "muitos pedidos"', () => {
    const f = calcularFoto({
      medidas: medidas({ carga: 22, preparoPorCanal: { cardapio: [14, 15, 15, 16], ifood: [15, 16] } }),
      aprendizado: aprendizadoPronto(),
      configuradoMin: 40,
      anterior: null,
      agora: AGORA,
      fuso: FUSO,
    });
    expect(f.regime).toBe('alta');
    expect(f.preparoEsperadoMin).toBe(32);
    expect(f.preparoUsadoMin).toBe(32);
    expect(f.prazoCalculadoMin).toBe(60); // 32 + 12 + 15 = 59 → 60
    expect(f.sinais).toContain('alta_demanda');
    expect(f.motivo).toBe('muitos_pedidos');
  });

  it('o prazo fica entre o mínimo (configurado − 10) e o máximo (90)', () => {
    const rapido = calcularFoto({
      medidas: medidas({ preparoPorCanal: { cardapio: [2, 2, 2, 2] }, trajeto: [3, 3, 3] }),
      aprendizado: aprendizadoPronto(),
      configuradoMin: 40,
      anterior: null,
      agora: AGORA,
      fuso: FUSO,
    });
    expect(rapido.prazoCalculadoMin).toBe(30);
    const lento = calcularFoto({
      medidas: medidas({ preparoPorCanal: { cardapio: [80, 90, 95, 100] }, trajeto: [40, 45, 50] }),
      aprendizado: aprendizadoPronto(),
      configuradoMin: 40,
      anterior: null,
      agora: AGORA,
      fuso: FUSO,
    });
    expect(lento.prazoCalculadoMin).toBe(90);
  });

  it('chuva + trajeto medido: o extra da chuva só cobre o que as entregas recentes ainda não mostram (não conta duas vezes)', () => {
    // 21h na loja: o normal da hora é 13 min de trajeto (trajetoPorHora). Preparo 12, margem 15, extra da chuva 10.
    const foto = (trajeto: number[], chuva: 'sim' | 'nao') =>
      calcularFoto({ medidas: medidas({ trajeto }), aprendizado: aprendizadoPronto(), configuradoMin: 40, anterior: null, agora: AGORA, fuso: FUSO, chuva });
    // Começo da chuva: as entregas recentes ainda são as do seco (12 ≤ 13) — o extra entra inteiro: 12 + 12 + 10 + 15 = 49 → 50.
    expect(foto([10, 12, 14], 'sim').prazoCalculadoMin).toBe(50);
    expect(foto([10, 12, 14], 'nao').prazoCalculadoMin).toBe(40);
    // As entregas já 7 min mais lentas (20 × 13): entram só 3 da chuva — 12 + 20 + 3 + 15 = 50 → 50 (antes: 57 → 60).
    expect(foto([19, 20, 21], 'sim').prazoCalculadoMin).toBe(50);
    // 12 min mais lentas (25 × 13): a medida já tem a chuva inteira — o mesmo prazo que sem a marca (52 → 55; antes: 62 → 65).
    expect(foto([23, 25, 27], 'sim').prazoCalculadoMin).toBe(55);
    expect(foto([23, 25, 27], 'sim').prazoCalculadoMin).toBe(foto([23, 25, 27], 'nao').prazoCalculadoMin);
    // A foto guarda o que ENTROU (mig 561): a margem e o extra da chuva depois do que o trajeto já mostra — a tela "Como fica
    // agora" e a faixa do painel mostram esses números, não o ajuste cru.
    const pares = (f: ReturnType<typeof foto>) => [f.margemMin, f.chuvaExtraMin];
    expect(pares(foto([10, 12, 14], 'sim'))).toEqual([15, 10]);
    expect(pares(foto([19, 20, 21], 'sim'))).toEqual([15, 3]);
    expect(pares(foto([23, 25, 27], 'sim'))).toEqual([15, 0]);
    expect(pares(foto([10, 12, 14], 'nao'))).toEqual([15, 0]);
  });

  it('sem conta (loja no dia 1): a margem e o extra da chuva ficam vazios na foto', () => {
    const f = calcularFoto({ medidas: medidas(), aprendizado: null, configuradoMin: 40, anterior: null, agora: AGORA, fuso: FUSO, chuva: 'sim' });
    expect([f.prazoCalculadoMin, f.margemMin, f.chuvaExtraMin]).toEqual([null, null, null]);
  });

  it('chuva + cozinha cheia: a demanda e a chuva SOMAM, até o máximo', () => {
    const foto = (carga: number, chuva: 'sim' | 'nao', preparo = [14, 15, 15, 16]) =>
      calcularFoto({ medidas: medidas({ carga, preparoPorCanal: { cardapio: preparo } }), aprendizado: aprendizadoPronto(), configuradoMin: 40, anterior: null, agora: AGORA, fuso: FUSO, chuva });
    expect(foto(22, 'nao').prazoCalculadoMin).toBe(60); // 32 (curva) + 12 + 15 = 59 → 60
    expect(foto(22, 'sim').prazoCalculadoMin).toBe(70); // + 10 da chuva = 69 → 70
    expect(foto(35, 'sim', [60, 62, 64, 66]).prazoCalculadoMin).toBe(90); // 63 + 12 + 10 + 15 = 100 → o máximo
  });

  it('sem o trajeto medido: o estimado (configurado − preparo normal, no mínimo 10)', () => {
    const { medidas: semTrajeto } = medidasDaLoja({ semanas: 8, preparoN: 500, trajetoN: 3, curvaMenorFaixa: { n: 100, rotulo: '0 a 4' }, horariosComPadrao: 10, horasChuva: 0 });
    const f = calcularFoto({
      medidas: medidas({ trajeto: [] }),
      aprendizado: aprendizadoPronto({ medidas: semTrajeto, nivel: 1 }),
      configuradoMin: 40,
      anterior: null,
      agora: AGORA,
      fuso: FUSO,
    });
    expect(f.trajetoFonte).toBe('estimado');
    expect(f.trajetoMin).toBe(28);
  });

  it('atraso fora do padrão (como num dia em que TODOS os canais ficaram lentos com pouca demanda)', () => {
    const f = calcularFoto({
      medidas: medidas({ carga: 5, preparoPorCanal: { ifood: [30, 31, 29], anotaai: [35, 40, 38], '99food': [33, 36] } }),
      aprendizado: aprendizadoPronto(),
      configuradoMin: 40,
      anterior: null,
      agora: AGORA,
      fuso: FUSO,
    });
    expect(f.sinais).toContain('atraso_fora_padrao');
    expect(f.sinais.some((s) => s.startsWith('medida_suspeita'))).toBe(false);
    expect(f.motivo).toBe('cozinha_lenta');
  });

  it('medida suspeita (como num dia em que só UM canal marcou "saiu" tarde): não é atraso e não entra no prazo', () => {
    const f = calcularFoto({
      medidas: medidas({ carga: 5, preparoPorCanal: { ifood: [11, 12, 12], '99food': [13, 12], anotaai: [60, 65, 70] } }),
      aprendizado: aprendizadoPronto(),
      configuradoMin: 40,
      anterior: null,
      agora: AGORA,
      fuso: FUSO,
    });
    expect(f.sinais).toEqual(['medida_suspeita:anotaai']);
    expect(f.preparoN).toBe(5);
    expect(f.preparoUsadoMin).toBe(12);
    expect(f.motivo).toBeNull();
  });

  it('loja de um canal só, lenta: atraso fora do padrão (não há outro canal para desmentir)', () => {
    const f = calcularFoto({
      medidas: medidas({ preparoPorCanal: { cardapio: [30, 32, 35, 31] } }),
      aprendizado: aprendizadoPronto(),
      configuradoMin: 40,
      anterior: null,
      agora: AGORA,
      fuso: FUSO,
    });
    expect(f.sinais).toContain('atraso_fora_padrao');
  });

  it('padrão da semana: demanda acima do normal e pouco pedido no pico', () => {
    const chave = horarioDaUltimaHora(AGORA, FUSO);
    const acima = calcularFoto({
      medidas: medidas({ ultimaHora: 15 }),
      aprendizado: aprendizadoPronto({ padrao: { [chave]: [2, 5, 8] }, picoPedidosHora: 15 }),
      configuradoMin: 40,
      anterior: null,
      agora: AGORA,
      fuso: FUSO,
    });
    expect(acima.sinais).toContain('demanda_acima');
    const abaixo = calcularFoto({
      medidas: medidas({ ultimaHora: 3 }),
      aprendizado: aprendizadoPronto({ padrao: { [chave]: [10, 20, 28] }, picoPedidosHora: 15 }),
      configuradoMin: 40,
      anterior: null,
      agora: AGORA,
      fuso: FUSO,
    });
    expect(abaixo.sinais).toContain('demanda_abaixo_pico');
  });
});

describe('a hora do padrão para a última hora', () => {
  it('segunda 21h00 → a hora centrada nas 20h30 (meia hora 41); 00h10 de terça → a de 23h30 da segunda', () => {
    expect(horarioDaUltimaHora(AGORA, FUSO)).toBe('1-41');
    expect(horarioDaUltimaHora(new Date('2026-12-08T03:10:00.000Z'), FUSO)).toBe('1-47');
  });
});

describe('prazoDaSombra — sobe rápido, desce devagar (D9)', () => {
  const ant = (o: Partial<{ calc: number; sombra: number; desdeMin: number }>) => ({
    instante: new Date(AGORA.getTime() - 5 * MIN),
    sinais: [],
    prazoCalculadoMin: o.calc ?? 40,
    prazoSombraMin: o.sombra ?? 40,
    prazoSombraDesde: new Date(AGORA.getTime() - (o.desdeMin ?? 30) * MIN),
  });

  it('a primeira leitura publica a conta', () => {
    expect(prazoDaSombra(45, null, AGORA)).toEqual({ min: 45, desde: AGORA });
  });

  it('sobe na hora (mesmo logo depois de uma mudança)', () => {
    expect(prazoDaSombra(50, ant({ sombra: 40, desdeMin: 5 }), AGORA).min).toBe(50);
  });

  it('desce só com duas leituras abaixo e 15 min desde a última mudança', () => {
    expect(prazoDaSombra(35, ant({ sombra: 45, calc: 45 }), AGORA).min).toBe(45); // só uma leitura abaixo
    expect(prazoDaSombra(35, ant({ sombra: 45, calc: 35, desdeMin: 10 }), AGORA).min).toBe(45); // pouco tempo
    expect(prazoDaSombra(35, ant({ sombra: 45, calc: 35, desdeMin: 20 }), AGORA)).toEqual({ min: 35, desde: AGORA });
  });

  it('sem conta, nada (vale o configurado)', () => {
    expect(prazoDaSombra(null, ant({}), AGORA)).toEqual({ min: null, desde: null });
  });
});

describe('decidirEpisodios — quando abre e quando fecha (4.5)', () => {
  it('alta demanda abre na primeira leitura e fecha com duas leituras abaixo', () => {
    expect(decidirEpisodios(['alta_demanda'], null, []).abrir).toEqual([{ tipo: 'alta_demanda', canal: '' }]);
    const aberto = [{ id: 'e1', tipo: 'alta_demanda' as const, canal: '', normaisSeguidas: 0 }];
    expect(decidirEpisodios([], ['alta_demanda'], aberto)).toEqual({ abrir: [], fechar: [], seguir: [{ id: 'e1', normaisSeguidas: 1, comSinal: false }] });
    expect(decidirEpisodios([], [], [{ ...aberto[0], normaisSeguidas: 1 }]).fechar).toEqual(['e1']);
  });

  it('atraso fora do padrão só abre com DUAS leituras seguidas (sem a anterior, espera)', () => {
    expect(decidirEpisodios(['atraso_fora_padrao'], null, []).abrir).toEqual([]);
    expect(decidirEpisodios(['atraso_fora_padrao'], [], []).abrir).toEqual([]);
    expect(decidirEpisodios(['atraso_fora_padrao'], ['atraso_fora_padrao'], []).abrir).toEqual([{ tipo: 'atraso_fora_padrao', canal: '' }]);
  });

  it('medida suspeita é por canal e fecha quando o canal volta', () => {
    const d = decidirEpisodios(['medida_suspeita:anotaai'], ['medida_suspeita:anotaai'], []);
    expect(d.abrir).toEqual([{ tipo: 'medida_suspeita', canal: 'anotaai' }]);
    const aberto = [{ id: 's1', tipo: 'medida_suspeita' as const, canal: 'anotaai', normaisSeguidas: 0 }];
    expect(decidirEpisodios(['medida_suspeita:ifood'], [], aberto).fechar).toEqual(['s1']);
  });

  it('o sinal de volta zera as leituras normais; sinal desconhecido é ignorado', () => {
    const aberto = [{ id: 'e1', tipo: 'alta_demanda' as const, canal: '', normaisSeguidas: 1 }];
    expect(decidirEpisodios(['alta_demanda', 'outra_coisa'], [], aberto)).toEqual({
      abrir: [],
      fechar: [],
      seguir: [{ id: 'e1', normaisSeguidas: 0, comSinal: true }],
    });
  });
});

describe('resumirHoras — o resumo permanente por hora', () => {
  it('conta pelos pedidos que ENTRARAM na hora, com o atraso contra a promessa', () => {
    const h = new Date('2026-12-07T23:00:00.000Z'); // 20h em Brasília
    const ps = [
      { ...pedido(new Date(h.getTime() + 5 * MIN), 12), terminado: true, atrasoMin: 4 },
      { ...pedido(new Date(h.getTime() + 15 * MIN), 14), terminado: true, atrasoMin: -6 },
      { ...pedido(new Date(h.getTime() + 25 * MIN), null), terminado: false, atrasoMin: null },
      { ...pedido(new Date(h.getTime() + 70 * MIN), 12), terminado: true, atrasoMin: 9 }, // outra hora
      { ...pedido(new Date(h.getTime() + 30 * MIN), 12, { status: 'cancelado' }), terminado: true, atrasoMin: 30 },
    ];
    const [r] = resumirHoras(ps, [h], FUSO);
    expect(r).toMatchObject({ diaSemana: 1, horaLocal: 20, pedidos: 3, preparoN: 2, preparoMedianaMin: 13, comPromessa: 2, atrasados: 1 });
  });
});
