/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  DEMANDA,
  FAIXAS_DE_CARGA,
  FORA_DO_PADRAO,
  REGUAS,
  SOMBRA,
  VIRADA,
  faixaDaCarga,
  medidaPronta,
  medidasDaLoja,
  type Medida,
} from '../../common/tempo-estimado-niveis';
import { modoEntrega } from '../entregador/modo-entrega';
import { AJUSTES_DO_TEMPO_PADRAO, extraDaChuvaQueEntra, prazoDaConta, type AjustesDoTempo } from '../../common/tempo-estimado-ajustes';

// AS REGRAS DO TEMPO ESTIMADO AUTOMÁTICO — F1, medir e guardar em modo sombra (`docs/plano-tempo-estimado.md`, seções 4.1 a
// 4.5 e 4.9; mig 560). Tudo aqui é puro (sem banco): a rotina da nuvem (`tempo-estimado.service.ts`) lê os pedidos com as
// colunas mínimas, chama estas funções e grava. Os testes usam lojas INVENTADAS em cada fase de vida — nunca dado real.
//
// As três medidas (4.1): o PREPARO (do pedido até pronto ou saiu — o "saiu" é o relógio confiável; o KDS quase não é tocado),
// o TRAJETO (de saiu a entregue, só a entrega da LOJA e só com a hora real — o app do entregador ou o concluído do iFood) e a
// CARGA (pedidos que entraram nos 30 min anteriores, todos os canais, sem cancelados e agendados). Mediana, não média (D2): um
// pedido esquecido aberto não puxa o número.

const MIN = 60_000;
const DIA = 24 * 60 * MIN;
const SEMANA = 7 * DIA;
const FUSO_PADRAO = 'America/Sao_Paulo';

// ── estatística ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** O percentil `p` (0 a 1) com interpolação, como o `percentile_cont` do Postgres; uma casa decimal. Sem valores, null. */
export function percentil(valores: readonly number[], p: number): number | null {
  const v = valores.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const pos = (v.length - 1) * Math.min(1, Math.max(0, p));
  const i = Math.floor(pos);
  const r = i + 1 < v.length ? v[i] + (v[i + 1] - v[i]) * (pos - i) : v[i];
  return Math.round(r * 10) / 10;
}

export const mediana = (v: readonly number[]) => percentil(v, 0.5);

// ── o pedido ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type ModoDoPedido = 'loja' | 'plataforma' | 'retirada';

/** Quem entrega, pela regra ÚNICA (`entregador/modo-entrega.ts`), a partir dos três campos do `raw` que ela lê. */
export function modoDoPedido(p: { tipo: unknown; canal: unknown; entregaPor?: unknown; tipo99?: unknown; modo99?: unknown }): ModoDoPedido {
  const raw: any = { delivery: { deliveredBy: p.entregaPor ?? undefined } };
  if (p.tipo99 != null && p.tipo99 !== '') raw.delivery_type = p.tipo99;
  if (p.modo99 != null && p.modo99 !== '') raw.fulfillment_mode = p.modo99;
  const m = modoEntrega({ tipo: p.tipo, canal: p.canal, raw });
  return m === 'retirada' ? 'retirada' : m === 'logistica_canal' ? 'plataforma' : 'loja';
}

export type PedidoDaLoja = {
  canal: string;
  /** entrega | retirada (outros tipos, como o consumo no local, só entram na carga). */
  tipo: string;
  modo: ModoDoPedido;
  status: string;
  criadoEm: Date;
  /** `least(pronto_em, despachado_em)` — o fim da cozinha. */
  fimCozinha: Date | null;
  entregueEm: Date | null;
  concluidoEm: Date | null;
  /** Agendado ou encomenda: tem horário próprio, fica fora das medidas. */
  agendado: boolean;
  /** A promessa gravada (`pedido_prazo`), para os atrasados de agora. */
  prometidoAte?: Date | null;
};

const FINAIS = new Set(['entregue', 'concluido', 'cancelado']);
const fora = (p: PedidoDaLoja) => p.status === 'cancelado' || p.agendado;

/** O tempo de preparo do pedido (min), se estiver dentro do que conta; senão null. */
export function preparoDe(p: PedidoDaLoja): number | null {
  if (!p.fimCozinha) return null;
  const min = (p.fimCozinha.getTime() - p.criadoEm.getTime()) / MIN;
  return min >= REGUAS.preparoValido[0] && min <= REGUAS.preparoValido[1] ? min : null;
}

/**
 * A hora REAL da entrega (L1 do plano), com a fonte: o "entregue" do app do entregador (ele grava só `entregue_em`; o balcão e
 * o fechamento gravam `entregue_em` IGUAL ao `concluido_em` — não é a entrega) ou o concluído do iFood (a loja confere o código
 * de entrega e o iFood conclui). Só se cair de 1 a 60 min depois de a cozinha terminar — fora disso, o dado não serve.
 */
export function entregaReal(p: PedidoDaLoja): { em: Date; fonte: 'entregador' | 'ifood_concluido' } | null {
  if (p.tipo !== 'entrega' || p.modo === 'retirada' || !p.fimCozinha) return null;
  const fim = p.fimCozinha.getTime();
  const serve = (d: Date | null): d is Date => {
    if (!d) return false;
    const min = (d.getTime() - fim) / MIN;
    return min >= REGUAS.trajetoValido[0] && min <= REGUAS.trajetoValido[1];
  };
  if (p.entregueEm && (!p.concluidoEm || p.entregueEm.getTime() !== p.concluidoEm.getTime()) && serve(p.entregueEm)) {
    return { em: p.entregueEm, fonte: 'entregador' };
  }
  if (p.canal === 'ifood' && p.status === 'concluido' && serve(p.concluidoEm)) return { em: p.concluidoEm, fonte: 'ifood_concluido' };
  return null;
}

/** O fim do pedido para medir a promessa: a entrega real; na retirada, a hora em que ficou pronto. */
export function fimDoPedido(p: PedidoDaLoja): { em: Date; fonte: 'entregador' | 'ifood_concluido' | 'pronto' } | null {
  if (p.tipo === 'retirada' || p.modo === 'retirada') return p.fimCozinha ? { em: p.fimCozinha, fonte: 'pronto' } : null;
  return entregaReal(p);
}

// ── a foto de agora (4.1) ────────────────────────────────────────────────────────────────────────────────────────────────

export type MedidasDaLoja = {
  carga: number;
  ultimaHora: number;
  emAndamento: number;
  atrasados: number;
  /** Os tempos de preparo (min) que terminaram na janela recente, por canal. */
  preparoPorCanal: Record<string, number[]>;
  /** Os tempos de trajeto (min) das entregas da loja na janela recente. */
  trajeto: number[];
};

/** As medidas de agora a partir dos pedidos recentes da loja (as últimas 4 h e meia bastam). */
export function medirLoja(pedidos: readonly PedidoDaLoja[], agora: Date): MedidasDaLoja {
  const t = agora.getTime();
  const m: MedidasDaLoja = { carga: 0, ultimaHora: 0, emAndamento: 0, atrasados: 0, preparoPorCanal: {}, trajeto: [] };
  for (const p of pedidos) {
    if (fora(p)) continue;
    const entrou = p.criadoEm.getTime();
    if (entrou > t) continue;
    if (entrou > t - REGUAS.cargaJanelaMin * MIN) m.carga++;
    if (entrou > t - 60 * MIN) m.ultimaHora++;
    if (!FINAIS.has(p.status)) {
      m.emAndamento++;
      // Pronto para retirar não está atrasado (falta o cliente buscar), como no acompanhar do atendente.
      const prontoParaRetirar = p.tipo === 'retirada' && !!p.fimCozinha;
      if (!prontoParaRetirar && p.prometidoAte && p.prometidoAte.getTime() < t) m.atrasados++;
    }
    const prep = preparoDe(p);
    if (prep != null && p.fimCozinha!.getTime() <= t && p.fimCozinha!.getTime() > t - REGUAS.recenteJanelaMin * MIN) {
      (m.preparoPorCanal[p.canal] ??= []).push(prep);
    }
    if (p.modo === 'loja') {
      const e = entregaReal(p);
      if (e && e.em.getTime() <= t && e.em.getTime() > t - REGUAS.trajetoJanelaMin * MIN) {
        m.trajeto.push((e.em.getTime() - p.fimCozinha!.getTime()) / MIN);
      }
    }
  }
  return m;
}

// ── fuso da loja ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const formatadores = new Map<string, Intl.DateTimeFormat>();

function formatador(fuso: string): Intl.DateTimeFormat {
  const chave = fuso || FUSO_PADRAO;
  let f = formatadores.get(chave);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-CA', { timeZone: chave, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    } catch {
      // Fuso gravado que não existe: o da operação (como `dataNoFusoDaLoja`).
      f = formatador(FUSO_PADRAO);
    }
    formatadores.set(chave, f);
  }
  return f;
}

/** O dia (AAAA-MM-DD), o minuto do dia (0 a 1439) e o dia da semana (0 = domingo) no fuso da loja. */
export function noRelogioDaLoja(d: Date, fuso: string): { dia: string; minuto: number; hora: number; diaSemana: number } {
  const partes: Record<string, string> = {};
  for (const x of formatador(fuso).formatToParts(d)) partes[x.type] = x.value;
  const dia = `${partes.year}-${partes.month}-${partes.day}`;
  const hora = Number(partes.hour) % 24;
  return { dia, minuto: hora * 60 + Number(partes.minute), hora, diaSemana: diaDaSemana(dia) };
}

const diaDaSemana = (dia: string) => new Date(`${dia}T12:00:00Z`).getUTCDay();

function somarDias(dia: string, n: number): string {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** A chave do horário no padrão da semana ("6-44" = sábado, a hora centrada nas 22h00). */
export const chaveDoHorario = (diaSemana: number, meiaHora: number) => `${diaSemana}-${meiaHora}`;

/**
 * O horário do padrão para "a última hora" de agora: a janela de 1 h do padrão é centrada na meia hora (das 21h30 às 22h30 na
 * chave das 22h00); a última hora (agora − 60 min até agora) é centrada em agora − 30 min — a meia hora mais perto dela.
 */
export function horarioDaUltimaHora(agora: Date, fuso: string): string {
  const r = noRelogioDaLoja(agora, fuso);
  let s = Math.round((r.minuto - 30) / 30);
  let dia = r.dia;
  if (s < 0) {
    s += 48;
    dia = somarDias(dia, -1);
  } else if (s > 47) {
    s -= 48;
    dia = somarDias(dia, 1);
  }
  return chaveDoHorario(diaDaSemana(dia), s);
}

// ── o que a loja aprende por semana (4.2, 4.5, 4.9) ──────────────────────────────────────────────────────────────────────

export type FaixaDaCurva = { de: number; ate: number | null; n: number; p50: number | null; p80: number | null };

export type Aprendizado = {
  nivel: number;
  medidas: Medida[];
  semanas: number;
  primeiroPedidoEm: Date | null;
  preparoN: number;
  preparoNormalMin: number | null;
  curva: FaixaDaCurva[];
  pontoVirada: number | null;
  trajetoN: number;
  trajetoNormalMin: number | null;
  /** A mediana do trajeto por hora do dia (só as horas com 5 entregas ou mais). */
  trajetoPorHora: Record<string, number>;
  /** Pedidos na hora centrada em cada meia hora de cada dia da semana: [p10, p50, p90] (só os horários com padrão). */
  padrao: Record<string, [number, number, number]>;
  picoPedidosHora: number | null;
  horasChuva: number;
};

const rotuloDaFaixa = (i: number) => {
  const [de, ate] = FAIXAS_DE_CARGA[i];
  return ate == null ? `${de} ou mais` : `${de} a ${ate}`;
};

/**
 * O que a loja aprendeu com as 8 semanas de pedidos: a curva carga → preparo e o ponto de virada, o preparo e o trajeto
 * normais, o padrão da semana e os níveis. `diasEspeciais` (feriado, jogo, evento — `calendario_loja_dia`) ficam fora do
 * padrão: não são o normal. `horasChuva` vem do resumo por hora (a chuva medida; na F1, nenhuma).
 */
export function aprenderLoja(e: {
  pedidos: readonly PedidoDaLoja[];
  agora: Date;
  primeiroPedidoEm: Date | null;
  fuso: string;
  diasEspeciais?: ReadonlySet<string>;
  horasChuva?: number;
}): Aprendizado {
  const t = e.agora.getTime();
  const inicio = t - REGUAS.historicoSemanas * SEMANA;
  const validos = e.pedidos
    .filter((p) => !fora(p) && p.criadoEm.getTime() > inicio && p.criadoEm.getTime() <= t)
    .slice()
    .sort((a, b) => a.criadoEm.getTime() - b.criadoEm.getTime());
  const primeiro = e.primeiroPedidoEm ?? validos[0]?.criadoEm ?? null;
  const semanas = primeiro ? Math.max(0, Math.min(REGUAS.historicoSemanas, Math.floor((t - primeiro.getTime()) / SEMANA))) : 0;

  // A carga na entrada de cada pedido: os que entraram nos 30 min anteriores, ele incluído (janela que anda).
  const cargas: number[] = new Array(validos.length);
  for (let i = 0, ini = 0; i < validos.length; i++) {
    const ti = validos[i].criadoEm.getTime();
    while (validos[ini].criadoEm.getTime() <= ti - REGUAS.cargaJanelaMin * MIN) ini++;
    cargas[i] = i - ini + 1;
  }

  // A curva carga → preparo (4.2).
  const porFaixa: number[][] = FAIXAS_DE_CARGA.map(() => []);
  const preparos: number[] = [];
  validos.forEach((p, i) => {
    const min = preparoDe(p);
    if (min == null) return;
    porFaixa[faixaDaCarga(cargas[i])].push(min);
    preparos.push(min);
  });
  const curva: FaixaDaCurva[] = FAIXAS_DE_CARGA.map(([de, ate], i) => ({
    de,
    ate,
    n: porFaixa[i].length,
    p50: percentil(porFaixa[i], 0.5),
    p80: percentil(porFaixa[i], 0.8),
  }));
  // As faixas que a loja USA: da carga mais baixa até somar 95% dos pedidos. A que tem menos pedidos segura a curva.
  const usadas: number[] = [];
  for (let i = 0, soma = 0; i < curva.length && preparos.length; i++) {
    if (soma >= REGUAS.curvaFaixasUsadas * preparos.length) break;
    if (!curva[i].n) continue;
    usadas.push(i);
    soma += curva[i].n;
  }
  const menor = usadas.reduce((a, i) => (a < 0 || curva[i].n < curva[a].n ? i : a), -1);

  // O trajeto normal: 8 semanas para a mediana e as horas; 4 semanas para a régua do nível 2.
  const corte4 = t - REGUAS.trajetoSemanas * SEMANA;
  const trajetos: number[] = [];
  let trajetoN = 0;
  const porHora: Record<string, number[]> = {};
  for (const p of validos) {
    if (p.modo !== 'loja') continue;
    const ent = entregaReal(p);
    if (!ent) continue;
    const min = (ent.em.getTime() - p.fimCozinha!.getTime()) / MIN;
    trajetos.push(min);
    if (ent.em.getTime() > corte4) trajetoN++;
    (porHora[String(noRelogioDaLoja(ent.em, e.fuso).hora)] ??= []).push(min);
  }
  const trajetoPorHora: Record<string, number> = {};
  for (const [h, v] of Object.entries(porHora)) if (v.length >= 5) trajetoPorHora[h] = mediana(v)!;

  // O padrão da semana (4.5): pedidos na hora centrada em cada meia hora, em cada dia de histórico (dias completos, sem os
  // especiais); o horário tem padrão com pedido em pelo menos 3 semanas.
  const contagem = new Map<string, number>();
  for (const p of validos) {
    const r = noRelogioDaLoja(p.criadoEm, e.fuso);
    const c = Math.ceil(r.minuto / 30);
    for (const s0 of [c - 1, c]) {
      let s = s0;
      let dia = r.dia;
      if (s < 0) {
        s += 48;
        dia = somarDias(dia, -1);
      } else if (s > 47) {
        s -= 48;
        dia = somarDias(dia, 1);
      }
      const k = `${dia}|${s}`;
      contagem.set(k, (contagem.get(k) ?? 0) + 1);
    }
  }
  const especiais = e.diasEspeciais ?? new Set<string>();
  const amostras = new Map<string, number[]>();
  if (primeiro) {
    const hoje = noRelogioDaLoja(e.agora, e.fuso).dia;
    let dia = somarDias(noRelogioDaLoja(new Date(Math.max(primeiro.getTime(), inicio)), e.fuso).dia, 1);
    for (let guarda = 0; dia < hoje && guarda < 70; guarda++, dia = somarDias(dia, 1)) {
      if (especiais.has(dia)) continue;
      const ds = diaDaSemana(dia);
      for (let s = 0; s < 48; s++) {
        const k = chaveDoHorario(ds, s);
        let l = amostras.get(k);
        if (!l) amostras.set(k, (l = []));
        l.push(contagem.get(`${dia}|${s}`) ?? 0);
      }
    }
  }
  const padrao: Record<string, [number, number, number]> = {};
  let maiorP50 = 0;
  for (const [k, v] of amostras) {
    if (v.filter((x) => x > 0).length < REGUAS.padraoSemanasNoHorario) continue;
    const p50 = percentil(v, 0.5)!;
    padrao[k] = [percentil(v, 0.1)!, p50, percentil(v, 0.9)!];
    if (p50 > maiorP50) maiorP50 = p50;
  }
  const picoPedidosHora = maiorP50 >= DEMANDA.picoMinimo ? Math.round(maiorP50 * DEMANDA.picoFracao * 10) / 10 : null;

  const horasChuva = Math.max(0, Math.floor(e.horasChuva ?? 0));
  const { nivel, medidas } = medidasDaLoja({
    semanas,
    preparoN: preparos.length,
    trajetoN,
    curvaMenorFaixa: menor >= 0 ? { n: curva[menor].n, rotulo: rotuloDaFaixa(menor) } : null,
    horariosComPadrao: Object.keys(padrao).length,
    horasChuva,
  });

  // O ponto de virada: só com a curva pronta. A base é a faixa mais baixa com pedidos que bastem.
  let pontoVirada: number | null = null;
  if (medidaPronta(medidas, 'curva')) {
    const b = curva.findIndex((f) => f.n >= REGUAS.curvaPorFaixa);
    const base = b >= 0 ? curva[b].p50 : null;
    if (base != null) {
      const limiar = Math.max(base + VIRADA.viradaMin, base * VIRADA.viradaFator);
      for (let i = b + 1; i < curva.length; i++) {
        const f = curva[i];
        if (f.n >= REGUAS.curvaPorFaixa && f.p50 != null && f.p50 >= limiar) {
          pontoVirada = f.de;
          break;
        }
      }
    }
  }

  return {
    nivel,
    medidas,
    semanas,
    primeiroPedidoEm: primeiro,
    preparoN: preparos.length,
    preparoNormalMin: mediana(preparos),
    curva,
    pontoVirada,
    trajetoN,
    trajetoNormalMin: mediana(trajetos),
    trajetoPorHora,
    padrao,
    picoPedidosHora,
    horasChuva,
  };
}

/** O preparo esperado pela curva para uma carga: a faixa dela, ou a mais perto ABAIXO com pedidos que bastem. */
export function preparoEsperado(curva: readonly FaixaDaCurva[] | null | undefined, carga: number): number | null {
  if (!curva?.length) return null;
  const i = faixaDaCarga(carga);
  for (let j = Math.min(i, curva.length - 1); j >= 0; j--) {
    if (curva[j].n >= REGUAS.curvaPorFaixa && curva[j].p50 != null) return curva[j].p50;
  }
  const primeira = curva.find((f) => f.n >= REGUAS.curvaPorFaixa && f.p50 != null);
  return primeira?.p50 ?? null;
}

// ── a conta de agora (4.3) e as regras da foto (4.5) ─────────────────────────────────────────────────────────────────────

export type Regime = 'normal' | 'alta' | 'sem_dados';
export type Motivo = 'muitos_pedidos' | 'cozinha_lenta';
export type Chuva = 'sim' | 'nao' | 'nao_sei';

export type FotoAnterior = {
  instante: Date;
  sinais: readonly string[];
  prazoCalculadoMin: number | null;
  prazoSombraMin: number | null;
  prazoSombraDesde: Date | null;
};

export type FotoDaLoja = {
  nivel: number;
  carga: number;
  emAndamento: number;
  atrasados: number;
  preparoN: number;
  preparoMin: number | null;
  preparoNormalMin: number | null;
  preparoEsperadoMin: number | null;
  preparoUsadoMin: number | null;
  trajetoN: number;
  trajetoMin: number | null;
  trajetoFonte: 'recente' | 'historico' | 'estimado' | null;
  regime: Regime;
  motivo: Motivo | null;
  sinais: string[];
  canais: Record<string, { n: number; min: number | null }>;
  ultimaHora: number;
  chuva: Chuva;
  prazoConfiguradoMin: number | null;
  prazoCalculadoMin: number | null;
  prazoSombraMin: number | null;
  prazoSombraDesde: Date | null;
  /** A margem e o extra da chuva que ENTRARAM na conta (mig 561): a faixa "Tempo agora" mostra a conta exata e as análises
   *  sabem com que ajuste cada prazo saiu. null = a foto não fez a conta. */
  margemMin: number | null;
  chuvaExtraMin: number | null;
};

/**
 * A foto da loja agora: o preparo (o recente; na carga alta, o maior entre ele e o esperado pela curva), o trajeto (o recente,
 * o da hora no histórico ou o estimado), o prazo (D1: preparo + trajeto + chuva + margem, de 5 em 5, entre o mínimo e o máximo), o
 * regime, as regras que acenderam e o prazo que publicaria (sobe rápido, desce devagar — D9). Nada aqui é publicado (F1).
 */
export function calcularFoto(e: {
  medidas: MedidasDaLoja;
  aprendizado: Aprendizado | null;
  configuradoMin: number | null;
  anterior: FotoAnterior | null;
  agora: Date;
  fuso: string;
  chuva?: Chuva;
  /** Os ajustes da loja (mig 561, F2b); sem eles, os padrões (D3: margem 15, mínimo do configurado, máximo 90, chuva +10). */
  ajustes?: AjustesDoTempo;
}): FotoDaLoja {
  const { medidas: m, aprendizado: a } = e;
  const pronta = (k: Parameters<typeof medidaPronta>[1]) => !!a && medidaPronta(a.medidas, k);
  const recentePronta = pronta('medida_recente');
  const curvaPronta = pronta('curva');
  const configurado = Number.isFinite(Number(e.configuradoMin)) && Number(e.configuradoMin) > 0 ? Number(e.configuradoMin) : null;
  const chuva: Chuva = e.chuva ?? 'nao_sei';

  const normal = recentePronta ? (a!.preparoNormalMin ?? null) : null;
  const esperado = curvaPronta ? preparoEsperado(a!.curva, m.carga) : null;
  const base = esperado ?? normal;

  // Os canais e a regra dos dois canais (o 09/11: um canal sozinho fora do padrão é medida suspeita, não a cozinha).
  const canais: FotoDaLoja['canais'] = {};
  for (const [c, v] of Object.entries(m.preparoPorCanal)) canais[c] = { n: v.length, min: mediana(v) };
  const limiar = base != null ? base + Math.max(FORA_DO_PADRAO.minimoMin, FORA_DO_PADRAO.fator * base) : null;
  const comDado = Object.entries(canais).filter(([, x]) => x.n >= 2 && x.min != null);
  const lentos = limiar == null ? [] : comDado.filter(([, x]) => x.min! >= limiar).map(([c]) => c);
  const normais = limiar == null ? [] : comDado.filter(([, x]) => x.min! < limiar).map(([c]) => c);
  const suspeito = lentos.length === 1 && normais.length >= 1 ? lentos[0] : null;

  // O preparo recente, sem o canal suspeito (a medida suspeita não entra no prazo).
  const amostras = Object.entries(m.preparoPorCanal)
    .filter(([c]) => c !== suspeito)
    .flatMap(([, v]) => v);
  const preparoMin = mediana(amostras);
  const recente = recentePronta && amostras.length >= REGUAS.recentePedidos ? preparoMin : null;
  // Com a carga no ponto de virada ou acima, o maior entre o recente e a curva: os que acabaram de sair ainda não mostram a
  // fila — a curva antecipa a subida (4.3). Abaixo do ponto de virada, a medida de AGORA manda: é o "tempo de preparo e sair"
  // da demanda baixa do pedido do dono (que baixa o prazo quando a cozinha está rápida). Sem a medida recente, a curva ou o normal.
  const alta = curvaPronta && a!.pontoVirada != null && m.carga >= a!.pontoVirada;
  const usado = recente != null ? (alta && esperado != null ? Math.max(recente, esperado) : recente) : (esperado ?? normal);

  // O trajeto: o recente e o histórico só com o trajeto medido (nível 2); antes, o estimado (configurado − preparo normal).
  let trajeto: number | null = null;
  let trajetoFonte: FotoDaLoja['trajetoFonte'] = null;
  // Quanto o trajeto medido agora passa do normal da hora: a lentidão que a chuva já pôs nas entregas recentes (desconta do
  // extra da chuva — `extraDaChuvaQueEntra`). Só existe com o trajeto recente.
  let lentidaoNoTrajeto = 0;
  if (pronta('trajeto')) {
    const recenteT = m.trajeto.length >= REGUAS.trajetoRecente ? mediana(m.trajeto) : null;
    const h = String(noRelogioDaLoja(e.agora, e.fuso).hora);
    const doHistorico = a!.trajetoPorHora?.[h] ?? a!.trajetoNormalMin ?? null;
    if (recenteT != null) {
      trajeto = recenteT;
      trajetoFonte = 'recente';
      if (doHistorico != null) lentidaoNoTrajeto = Math.max(0, recenteT - doHistorico);
    } else {
      trajeto = doHistorico;
      trajetoFonte = trajeto != null ? 'historico' : null;
    }
  }
  if (trajeto == null && configurado != null && normal != null) {
    trajeto = Math.max(10, configurado - normal);
    trajetoFonte = 'estimado';
  }

  let calculado: number | null = null;
  let margemUsada: number | null = null;
  let chuvaUsada: number | null = null;
  if (recentePronta && usado != null && trajeto != null) {
    const ajustes = e.ajustes ?? AJUSTES_DO_TEMPO_PADRAO;
    calculado = prazoDaConta({
      preparoMin: usado,
      trajetoMin: trajeto,
      chovendo: chuva === 'sim',
      ajustes,
      configuradoMin: configurado,
      lentidaoNoTrajetoMin: lentidaoNoTrajeto,
    });
    margemUsada = ajustes.margemMin;
    chuvaUsada = extraDaChuvaQueEntra(chuva === 'sim', ajustes.extraChuvaMin, lentidaoNoTrajeto);
  }

  const regime: Regime = alta ? 'alta' : recentePronta ? 'normal' : 'sem_dados';

  const sinais: string[] = [];
  if (regime === 'alta') sinais.push('alta_demanda');
  if (limiar != null && recente != null && recente >= limiar && (lentos.length >= 2 || (lentos.length === 1 && comDado.length === 1))) {
    sinais.push('atraso_fora_padrao');
  }
  if (suspeito) sinais.push(`medida_suspeita:${suspeito}`);
  if (pronta('padrao') && a!.padrao) {
    const pd = a!.padrao[horarioDaUltimaHora(e.agora, e.fuso)];
    if (pd) {
      const [p10, p50, p90] = pd;
      if (m.ultimaHora > p90 && m.ultimaHora >= Math.max(DEMANDA.acimaFator * p50, p50 + DEMANDA.acimaMinimo)) sinais.push('demanda_acima');
      const pico = a!.picoPedidosHora != null && p50 >= a!.picoPedidosHora && p50 >= DEMANDA.picoMinimo;
      if (pico && m.ultimaHora < p10) sinais.push('demanda_abaixo_pico');
    }
  }
  const motivo: Motivo | null = sinais.includes('alta_demanda') ? 'muitos_pedidos' : sinais.includes('atraso_fora_padrao') ? 'cozinha_lenta' : null;

  const sombra = prazoDaSombra(calculado, e.anterior, e.agora);
  return {
    nivel: a?.nivel ?? 0,
    carga: m.carga,
    emAndamento: m.emAndamento,
    atrasados: m.atrasados,
    preparoN: amostras.length,
    preparoMin,
    preparoNormalMin: normal,
    preparoEsperadoMin: esperado,
    preparoUsadoMin: usado != null ? Math.round(usado * 10) / 10 : null,
    trajetoN: m.trajeto.length,
    trajetoMin: trajeto != null ? Math.round(trajeto * 10) / 10 : null,
    trajetoFonte,
    regime,
    motivo,
    sinais,
    canais,
    ultimaHora: m.ultimaHora,
    chuva,
    prazoConfiguradoMin: configurado,
    prazoCalculadoMin: calculado,
    prazoSombraMin: sombra.min,
    prazoSombraDesde: sombra.desde,
    margemMin: margemUsada,
    chuvaExtraMin: chuvaUsada != null ? Math.round(chuvaUsada * 10) / 10 : null,
  };
}

/**
 * O prazo que PUBLICARIA (D9): sobe na hora em que a conta passa 5 min acima do publicado; desce só com duas leituras seguidas
 * 5 min abaixo e 15 min depois da última mudança. Subir não espera os 15 min: prometer menos do que a cozinha faz é o erro
 * caro. Sem conta (loja sem dados), nada — vale o configurado.
 */
export function prazoDaSombra(calculado: number | null, anterior: FotoAnterior | null, agora: Date): { min: number | null; desde: Date | null } {
  if (calculado == null) return { min: null, desde: null };
  if (!anterior || anterior.prazoSombraMin == null) return { min: calculado, desde: agora };
  const publicado = anterior.prazoSombraMin;
  if (calculado >= publicado + SOMBRA.passoMin) return { min: calculado, desde: agora };
  const desde = anterior.prazoSombraDesde ?? anterior.instante;
  const abaixoAgora = calculado <= publicado - SOMBRA.passoMin;
  const abaixoAntes = anterior.prazoCalculadoMin != null && anterior.prazoCalculadoMin <= publicado - SOMBRA.passoMin;
  if (abaixoAgora && abaixoAntes && agora.getTime() - desde.getTime() >= SOMBRA.intervaloParaDescerMin * MIN) {
    return { min: calculado, desde: agora };
  }
  return { min: publicado, desde };
}

// ── os episódios (4.5) ───────────────────────────────────────────────────────────────────────────────────────────────────

export type TipoDeEpisodio = 'alta_demanda' | 'demanda_acima' | 'demanda_abaixo_pico' | 'atraso_fora_padrao' | 'medida_suspeita';

/** Quantas leituras seguidas COM o sinal abrem e quantas SEM ele fecham cada tipo. */
export const LEITURAS_DO_EPISODIO: Record<TipoDeEpisodio, { abrir: number; fechar: number }> = {
  alta_demanda: { abrir: 1, fechar: 2 },
  atraso_fora_padrao: { abrir: FORA_DO_PADRAO.leiturasParaAbrir, fechar: FORA_DO_PADRAO.leiturasParaFechar },
  medida_suspeita: { abrir: 2, fechar: 1 },
  demanda_acima: { abrir: 1, fechar: 1 },
  demanda_abaixo_pico: { abrir: 1, fechar: 1 },
};

export type EpisodioAberto = { id: string; tipo: TipoDeEpisodio; canal: string; normaisSeguidas: number };

const doSinal = (s: string): { tipo: TipoDeEpisodio; canal: string } | null => {
  const [tipo, canal = ''] = s.split(':');
  return Object.prototype.hasOwnProperty.call(LEITURAS_DO_EPISODIO, tipo) ? { tipo: tipo as TipoDeEpisodio, canal } : null;
};
const sinalDe = (tipo: string, canal: string) => (canal ? `${tipo}:${canal}` : tipo);

/**
 * O que fazer com os episódios da loja nesta leitura: abrir (com as leituras seguidas que o tipo pede — a foto anterior só
 * conta se for a da volta anterior), seguir (zerando ou somando as leituras normais) e fechar.
 */
export function decidirEpisodios(
  atual: readonly string[],
  anterior: readonly string[] | null,
  abertos: readonly EpisodioAberto[],
): { abrir: { tipo: TipoDeEpisodio; canal: string }[]; fechar: string[]; seguir: { id: string; normaisSeguidas: number; comSinal: boolean }[] } {
  const agora = new Set(atual);
  const antes = new Set(anterior ?? []);
  const aberto = new Set(abertos.map((x) => sinalDe(x.tipo, x.canal)));
  const abrir: { tipo: TipoDeEpisodio; canal: string }[] = [];
  for (const s of agora) {
    const d = doSinal(s);
    if (!d || aberto.has(s)) continue;
    if (LEITURAS_DO_EPISODIO[d.tipo].abrir <= 1 || antes.has(s)) abrir.push(d);
  }
  const fechar: string[] = [];
  const seguir: { id: string; normaisSeguidas: number; comSinal: boolean }[] = [];
  for (const x of abertos) {
    if (agora.has(sinalDe(x.tipo, x.canal))) {
      seguir.push({ id: x.id, normaisSeguidas: 0, comSinal: true });
      continue;
    }
    const n = Math.max(0, x.normaisSeguidas) + 1;
    if (n >= (LEITURAS_DO_EPISODIO[x.tipo]?.fechar ?? 1)) fechar.push(x.id);
    else seguir.push({ id: x.id, normaisSeguidas: n, comSinal: false });
  }
  return { abrir, fechar, seguir };
}

// ── o resumo por hora (4.5) ──────────────────────────────────────────────────────────────────────────────────────────────

export type PedidoComPrazo = PedidoDaLoja & { atrasoMin?: number | null; terminado?: boolean };

export type ResumoDaHora = {
  hora: Date;
  diaSemana: number;
  horaLocal: number;
  pedidos: number;
  preparoN: number;
  preparoMedianaMin: number | null;
  preparoP90Min: number | null;
  trajetoN: number;
  trajetoMedianaMin: number | null;
  trajetoP90Min: number | null;
  comPromessa: number;
  atrasados: number;
};

/** O resumo de cada hora pedida (o começo da hora), pelos pedidos que ENTRARAM nela. */
export function resumirHoras(pedidos: readonly PedidoComPrazo[], horas: readonly Date[], fuso: string): ResumoDaHora[] {
  return horas.map((h) => {
    const ini = h.getTime();
    const daHora = pedidos.filter((p) => !fora(p) && p.criadoEm.getTime() >= ini && p.criadoEm.getTime() < ini + 60 * MIN);
    const preparos = daHora.map(preparoDe).filter((x): x is number => x != null);
    const trajetos: number[] = [];
    for (const p of daHora) {
      if (p.modo !== 'loja') continue;
      const ent = entregaReal(p);
      if (ent) trajetos.push((ent.em.getTime() - p.fimCozinha!.getTime()) / MIN);
    }
    const terminados = daHora.filter((p) => p.terminado && p.atrasoMin != null);
    const r = noRelogioDaLoja(h, fuso);
    return {
      hora: h,
      diaSemana: r.diaSemana,
      horaLocal: r.hora,
      pedidos: daHora.length,
      preparoN: preparos.length,
      preparoMedianaMin: mediana(preparos),
      preparoP90Min: percentil(preparos, 0.9),
      trajetoN: trajetos.length,
      trajetoMedianaMin: mediana(trajetos),
      trajetoP90Min: percentil(trajetos, 0.9),
      comPromessa: terminados.length,
      atrasados: terminados.filter((p) => Number(p.atrasoMin) > 0).length,
    };
  });
}
