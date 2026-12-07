/* eslint-disable @typescript-eslint/no-explicit-any */
import { MINIMO_AGORA, MINIMO_NORMAL } from '../modules/cardapio/tempo-de-espera';

// AS RÉGUAS DO TEMPO ESTIMADO AUTOMÁTICO, NUM ARQUIVO SÓ (seção 4.9 do `docs/plano-tempo-estimado.md` — dica do dono de
// 06/12/2026: "em lojas novas isso vai se apresentar com o tempo, então temos que ter esses códigos para a análise que o
// Regem vai fazer e gerenciar depois de um tempo de loja em funcionamento"). O código é o MESMO para todas as lojas; cada
// análise tem a sua régua de "pronta", medida por loja, e enquanto não está pronta vale a anterior (no começo, o tempo
// configurado). A rotina, a tela, o atendente e o Mister leem as réguas DAQUI (V74).
//
// Os níveis (refeitos toda segunda com as 8 semanas mais recentes — a loja que muda reaprende sozinha):
//   0 · começo — grava tudo, não publica nada (vale o configurado)
//   1 · medida recente — 20 pedidos com o preparo medido no histórico; na foto, 4 que saíram nos últimos 45 min
//   2 · trajeto medido — 30 entregas com a hora real nas últimas 4 semanas
//   3 · curva da carga — 4 semanas e 30 pedidos em cada faixa de carga que a loja usa
//   4 · padrão da semana — 8 semanas, com pedido em pelo menos 3 semanas no horário
//   5 · chuva aprendida — 20 horas de chuva com entregas medidas
// Cada medida vale quando ESTÁ pronta (a curva serve mesmo sem o trajeto medido); o `nivel` da loja é a sequência pronta.

export const REGUAS = {
  /** Nível 1: os que saíram na janela recente (a régua de `tempo-de-espera.ts`) e o histórico mínimo. */
  recentePedidos: MINIMO_AGORA,
  recenteJanelaMin: 45,
  historicoPedidos: MINIMO_NORMAL,
  /** Nível 2: entregas com a hora real nas últimas semanas; na foto, as dos últimos 90 min. */
  trajetoEntregas: 30,
  trajetoSemanas: 4,
  trajetoRecente: 3,
  trajetoJanelaMin: 90,
  /** Nível 3: semanas de histórico e pedidos em cada faixa de carga usada (as que somam 95% dos pedidos). */
  curvaSemanas: 4,
  curvaPorFaixa: 30,
  curvaFaixasUsadas: 0.95,
  /** Nível 4: semanas de histórico e semanas com pedido no horário para ele ter padrão. */
  padraoSemanas: 8,
  padraoSemanasNoHorario: 3,
  /** Nível 5: horas de chuva com entregas medidas. */
  chuvaHoras: 20,
  /** As janelas das medidas. */
  cargaJanelaMin: 30,
  historicoSemanas: 8,
  /** O que conta como tempo de preparo (até pronto ou saiu) e de trajeto (saiu → entregue), em minutos. */
  preparoValido: [1, 120] as const,
  trajetoValido: [1, 60] as const,
} as const;

/** As faixas de carga (pedidos que entraram nos 30 min anteriores) da curva. A última não tem teto. */
export const FAIXAS_DE_CARGA: readonly (readonly [number, number | null])[] = [
  [0, 4],
  [5, 9],
  [10, 14],
  [15, 19],
  [20, 29],
  [30, null],
];

/** Em que faixa cai uma carga (índice de `FAIXAS_DE_CARGA`). */
export function faixaDaCarga(carga: number): number {
  const c = Math.max(0, Math.floor(Number(carga) || 0));
  const i = FAIXAS_DE_CARGA.findIndex(([de, ate]) => c >= de && (ate == null || c <= ate));
  return i < 0 ? FAIXAS_DE_CARGA.length - 1 : i;
}

/**
 * O ponto de virada: a primeira faixa (com pedidos que bastem) em que o preparo passa do da carga baixa por pelo menos
 * `viradaMin` minutos E `viradaFator` vezes. Na loja que nunca enche, nenhuma faixa passa — "alta demanda" não acontece.
 */
export const VIRADA = { viradaMin: 4, viradaFator: 1.3 } as const;

/** Atraso fora do padrão: o preparo recente acima do esperado por pelo menos o maior entre 8 min e 50% (seção 4.5). */
export const FORA_DO_PADRAO = { minimoMin: 8, fator: 0.5, leiturasParaAbrir: 2, leiturasParaFechar: 2 } as const;

/** Demanda fora do normal (nível 4): acima dos 90% do horário E +50% (e +3 pedidos); abaixo dos 10% num horário de pico. */
export const DEMANDA = { acimaFator: 1.5, acimaMinimo: 3, picoFracao: 0.75, picoMinimo: 4 } as const;

/**
 * Os padrões do prazo para a loja sem ajustes (os ajustes por loja moram em `tempo_loja_ajuste`, mig 561 — a régua e o leitor
 * em `tempo-estimado-ajustes.ts`): a margem do dono (D3: 15, de 5 a 30), o mínimo (o tempo configurado − 10; sem ele, 20), o
 * máximo (90) e o extra da chuva (10).
 */
export const PRAZO = { margemMin: 15, minimoAbaixoDoConfigurado: 10, minimoSemConfigurado: 20, maximoMin: 90, extraChuvaMin: 10 } as const;

/** Sobe rápido, desce devagar (D9): sobe quando a conta passa 5 acima; desce com 2 leituras seguidas 5 abaixo e 15 min do último. */
export const SOMBRA = { passoMin: 5, leiturasParaDescer: 2, intervaloParaDescerMin: 15 } as const;

export type ChaveDaMedida = 'medida_recente' | 'trajeto' | 'curva' | 'padrao' | 'chuva';

export type Medida = {
  chave: ChaveDaMedida;
  nivel: 1 | 2 | 3 | 4 | 5;
  pronta: boolean;
  /** O que a loja tem e o que precisa, para a tela ("3 de 8 semanas"). */
  tem: number;
  precisa: number;
  unidade: 'pedidos' | 'entregas' | 'semanas' | 'horas';
  /** O que falta, em uma frase ("faltam 12 entregas com a hora de entrega"); null quando pronta. */
  falta: string | null;
};

/** O que a loja tem para cada medida — saído das 8 semanas de pedidos (`aprenderLoja`). */
export type ResumoParaNiveis = {
  semanas: number;
  preparoN: number;
  trajetoN: number;
  /** A faixa de carga usada com MENOS pedidos (a que segura a curva): os pedidos dela e o rótulo ("15 a 19"). */
  curvaMenorFaixa: { n: number; rotulo: string } | null;
  horariosComPadrao: number;
  horasChuva: number;
};

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** As medidas da loja, cada uma com "pronta" ou o que falta, e o nível (a sequência pronta, de 1 em diante). */
export function medidasDaLoja(r: ResumoParaNiveis): { nivel: number; medidas: Medida[] } {
  const semanas = Math.max(0, Math.floor(r.semanas));
  const m: Medida[] = [];

  const recente = r.preparoN >= REGUAS.historicoPedidos;
  m.push({
    chave: 'medida_recente',
    nivel: 1,
    pronta: recente,
    tem: r.preparoN,
    precisa: REGUAS.historicoPedidos,
    unidade: 'pedidos',
    falta: recente ? null : `faltam ${plural(REGUAS.historicoPedidos - r.preparoN, 'pedido', 'pedidos')} com o tempo de preparo medido`,
  });

  const trajeto = r.trajetoN >= REGUAS.trajetoEntregas;
  m.push({
    chave: 'trajeto',
    nivel: 2,
    pronta: trajeto,
    tem: r.trajetoN,
    precisa: REGUAS.trajetoEntregas,
    unidade: 'entregas',
    falta: trajeto
      ? null
      : `faltam ${plural(REGUAS.trajetoEntregas - r.trajetoN, 'entrega', 'entregas')} com a hora de entrega nas últimas ${REGUAS.trajetoSemanas} semanas`,
  });

  const curvaSemanas = semanas >= REGUAS.curvaSemanas;
  const curvaFaixas = !!r.curvaMenorFaixa && r.curvaMenorFaixa.n >= REGUAS.curvaPorFaixa;
  m.push({
    chave: 'curva',
    nivel: 3,
    pronta: curvaSemanas && curvaFaixas,
    tem: curvaSemanas ? (r.curvaMenorFaixa?.n ?? 0) : semanas,
    precisa: curvaSemanas ? REGUAS.curvaPorFaixa : REGUAS.curvaSemanas,
    unidade: curvaSemanas ? 'pedidos' : 'semanas',
    falta: !curvaSemanas
      ? `${semanas} de ${REGUAS.curvaSemanas} semanas`
      : curvaFaixas
        ? null
        : r.curvaMenorFaixa
          ? `faltam ${plural(REGUAS.curvaPorFaixa - r.curvaMenorFaixa.n, 'pedido', 'pedidos')} com ${r.curvaMenorFaixa.rotulo} pedidos em 30 min`
          : `faltam pedidos com o tempo de preparo medido`,
  });

  const padraoSemanas = semanas >= REGUAS.padraoSemanas;
  const padrao = padraoSemanas && r.horariosComPadrao > 0;
  m.push({
    chave: 'padrao',
    nivel: 4,
    pronta: padrao,
    tem: semanas,
    precisa: REGUAS.padraoSemanas,
    unidade: 'semanas',
    falta: padrao ? null : padraoSemanas ? 'nenhum horário com pedido em 3 semanas' : `${semanas} de ${REGUAS.padraoSemanas} semanas`,
  });

  const chuva = r.horasChuva >= REGUAS.chuvaHoras;
  m.push({
    chave: 'chuva',
    nivel: 5,
    pronta: chuva,
    tem: r.horasChuva,
    precisa: REGUAS.chuvaHoras,
    unidade: 'horas',
    falta: chuva ? null : `faltam ${plural(REGUAS.chuvaHoras - r.horasChuva, 'hora', 'horas')} de chuva com entregas medidas`,
  });

  let nivel = 0;
  for (const x of m) {
    if (!x.pronta) break;
    nivel = x.nivel;
  }
  return { nivel, medidas: m };
}

/** A medida está pronta? (lida da lista gravada em `tempo_loja_aprendizado.medidas`; o que não veio = não está). */
export function medidaPronta(medidas: unknown, chave: ChaveDaMedida): boolean {
  return Array.isArray(medidas) && medidas.some((x: any) => x && x.chave === chave && x.pronta === true);
}
