import { createHash } from 'node:crypto';
import { diaDaSemana, somarDias } from '../perfil-cliente/calendario-regra';
import {
  arredondar, contextoDe, dataDoDia, diaDaProva, DIAS_AO_VIVO, DIAS_DA_PROVA, efeitoDaChuva, MINIMO_DA_PROVA, MINIMO_DE_VEZES, oQueJaSei, parecidos, parteDoDia, pioresDias, porqueFora,
  prever, quantoFalta, refazer, resumir, SEMANAS, semanaPassada, situacaoDaConta, VERSAO_DA_CONTA,
  type DataDaLoja, type DataMedida, type DiaDaProva, type DiaDaSemanaSabido, type DiaDoItem, type DiaParecido, type LojaDoPreparo, type Marca, type Medida, type Previsao, type Prova, type SerieDoItem, type SituacaoDaConta,
} from './dias-parecidos';
import type { DiaContado, ItemLido } from './preparo.leitura';
import { custaCaro, folgaDeFabrica, tempoMedido, type OrdemMedida, type Tempo } from './quanto-fazer';
import type { QuemUsa } from './receita-do-preparo';

// A CONTA DO DIA DE UMA LOJA, inteira — só conta, sem banco. É o que não muda durante o dia: os dias parecidos, a previsão de hoje e a de
// amanhã, os 60 dias refeitos e o que já se mediu ao vivo. O que muda a toda hora (o que tem pronto, as ordens, o que a pessoa disse) entra
// depois, em `lista-do-preparo.ts`.

export type PrevisaoGravada = { item: string; dia: string; previsto: number };
export type LeituraDaLoja = {
  hoje: string;
  itens: readonly ItemLido[];
  /** Quanto custa 1 unidade do item, em centavos; sem a chave, a ficha está sem custo. */
  custo: ReadonlyMap<string, number>;
  /** Os itens medidos pela venda dos pratos, e não pelo que saiu do estoque. */
  pelaReceita: ReadonlySet<string>;
  saidas: ReadonlyMap<string, ReadonlyMap<string, number>>;
  pedidos: Map<string, number>;
  primeiroDia: string | null;
  fechados: ReadonlySet<string>;
  datas: ReadonlyMap<string, readonly DataDaLoja[]>;
  chuva: { dias: ReadonlySet<string>; deSempre: boolean };
  comChuvaEDatas: boolean;
  contados: readonly DiaContado[];
  /** Os pedidos até uma hora e no dia inteiro, nos dias de que a conta precisa. */
  ritmo: (ate: string) => ReadonlyMap<string, { ate: number; total: number }>;
  tempos: ReadonlyMap<string, readonly OrdemMedida[]>;
  gravadas: readonly PrevisaoGravada[];
  quemUsa: ReadonlyMap<string, readonly QuemUsa[]>;
};

export type DiaMedido = DiaDaProva & {
  /** A previsão é a que ficou gravada naquela manhã; falso, a conta foi refeita. */
  gravada: boolean;
};
export type ContaDoItem = ItemLido & {
  pelaReceita: boolean;
  /** O primeiro dia em que saiu, dentro do que se leu. */
  desdeQuando: string;
  folgaDeFabrica: number;
  custaCaro: boolean;
  tempo: Tempo | null;
  parecidos: DiaParecido[];
  previsao: Previsao | null;
  amanha: Previsao | null;
  falta: { vistos: number; faltam: number; valeEm: string } | null;
  semanaPassada: { dia: string; saiu: number } | null;
  conta: SituacaoDaConta;
  prova: Prova;
  /** A mesma prova olhando só 4 semanas para trás. */
  provaDe4: Prova;
  aoVivo: Prova;
  /** O dia em que o teste ao vivo acaba, se a loja abrir todos os dias até lá. */
  emTesteAte: string | null;
  ultimos: DiaMedido[];
  /** Quanto precisava por dia no começo dos 60 dias e quanto precisa agora. */
  ritmo: { deDia: string; antes: number; agora: number } | null;
  quemUsa: QuemUsa[];
};
export type DiaRuim = { dia: string; erro: number; itens: number; porque: string | null };
export type ContaDaLoja = {
  hoje: string;
  /** A loja não abre hoje: avisou nos horários, ou não abriu em nenhum desses dias da semana. */
  fechada: { motivo: 'avisou' | 'nunca_abre' } | null;
  amanhaFechada: boolean;
  primeiroDia: string | null;
  semana: { olhei: number; valem: number };
  chuva: (Medida & { vale: boolean }) | null;
  chuvaDeSempre: boolean;
  dataDeHoje: DataMedida | null;
  dataDeAmanha: DataMedida | null;
  /** As datas que uma pessoa mandou contar, de hoje em diante: é por aqui que ela desfaz. */
  mandouContar: { dia: string; id: string }[];
  sei: DiaDaSemanaSabido[];
  itens: ContaDoItem[];
  piores: DiaRuim[];
};

/** Só os itens que saíram nas últimas 8 semanas: o que a loja deixou de fazer não aparece. */
const saiuHaPouco = (dias: ReadonlyMap<string, number> | undefined, hoje: string): boolean => {
  if (!dias) return false;
  const desde = somarDias(hoje, -7 * SEMANAS);
  for (const d of dias.keys()) if (d >= desde && d < hoje) return true;
  return false;
};

const marcasDe = (contados: readonly DiaContado[]): Marca[] =>
  contados.flatMap((d) => (d.tipo === 'acabou' ? [] : [{ tipo: d.tipo, dia: d.dia, itemId: d.itemId, motivo: d.motivo, sabidoEm: d.sabidoEm }]));

export function lojaDaLeitura(l: Pick<LeituraDaLoja, 'pedidos' | 'primeiroDia' | 'fechados' | 'datas' | 'chuva' | 'contados' | 'comChuvaEDatas'>): LojaDoPreparo {
  return {
    pedidos: l.pedidos, primeiroDia: l.primeiroDia, fechados: l.fechados, datas: l.datas, chuva: l.chuva.dias, comChuvaEDatas: l.comChuvaEDatas,
    marcas: marcasDe(l.contados),
  };
}

/** O que saiu do item, dia a dia, com o que se sabe dos dias em que ele acabou cedo. O dia de hoje ainda não terminou, e não entra. */
export function serieDoItem(item: Pick<ItemLido, 'id' | 'unidade'>, l: LeituraDaLoja, loja: LojaDoPreparo): SerieDoItem {
  const dias = new Map<string, DiaDoItem>();
  let desde = l.hoje;
  for (const [dia, saiu] of l.saidas.get(item.id) ?? []) {
    if (dia >= l.hoje) continue;
    if (dia < desde) desde = dia;
    dias.set(dia, { saiu: arredondar(saiu, item.unidade), acabouAs: null, parte: null });
  }
  for (const d of l.contados) {
    if (d.tipo !== 'acabou' || d.itemId !== item.id || d.hora === null || d.dia < desde || d.dia >= l.hoje) continue;
    dias.set(d.dia, { saiu: dias.get(d.dia)?.saiu ?? 0, acabouAs: d.hora, parte: parteDoDia(l.ritmo(d.hora), d.dia, loja), sabidoEm: d.sabidoEm });
  }
  return { id: item.id, unidade: item.unidade, desde, dias };
}

const DUAS_SEMANAS = 14;
/** A média por dia aberto de um pedaço da prova, para dizer se o item vem subindo. */
function ritmoDaProva(dias: readonly DiaDaProva[], unidade: string): ContaDoItem['ritmo'] {
  if (dias.length < 2 * DUAS_SEMANAS) return null;
  const media = (l: readonly DiaDaProva[]) => arredondar(l.reduce((s, d) => s + d.precisou, 0) / l.length, unidade);
  return { deDia: dias[0].dia, antes: media(dias.slice(0, DUAS_SEMANAS)), agora: media(dias.slice(-DUAS_SEMANAS)) };
}

export function montarConta(l: LeituraDaLoja): ContaDaLoja {
  const { hoje } = l;
  const amanha = somarDias(hoje, 1);
  const loja = lojaDaLeitura(l);
  const contexto = contextoDe(loja);
  const refeitos: DiaDaProva[][] = [];
  const gravadas = new Map<string, Map<string, number>>();
  for (const g of l.gravadas) gravadas.set(g.item, (gravadas.get(g.item) ?? new Map()).set(g.dia, g.previsto));

  const itens = l.itens
    .filter((i) => saiuHaPouco(l.saidas.get(i.id), hoje))
    .map((i): ContaDoItem => {
      const serie = serieDoItem(i, l, loja);
      const dias = refazer(serie, contexto, hoje);
      refeitos.push(dias);
      const prova = resumir(dias);
      const daManha = gravadas.get(i.id) ?? new Map<string, number>();
      const vividos = [...daManha.keys()].filter((d) => d < hoje).sort();
      const aoVivo = resumir(vividos.flatMap((d) => diaDaProva(serie, contexto, d, daManha.get(d)!) ?? []));
      const conta = situacaoDaConta(prova, aoVivo);
      const previsao = prever(serie, contexto, hoje);
      const refeito = new Map(dias.map((d) => [d.dia, d]));
      const ultimos: DiaMedido[] = [];
      for (let k = 1; k <= 7; k++) {
        const dia = somarDias(hoje, -k);
        const gravado = daManha.get(dia) ?? null;
        const d = gravado === null ? refeito.get(dia) : diaDaProva(serie, contexto, dia, gravado);
        if (d) ultimos.push({ ...d, gravada: gravado !== null });
      }
      const custo = { validadeDias: i.validadeDias, custoCentavos: l.custo.get(i.id) ?? null, unidade: i.unidade };
      return {
        ...i, pelaReceita: l.pelaReceita.has(i.id), desdeQuando: serie.desde, folgaDeFabrica: folgaDeFabrica(custo), custaCaro: custaCaro(custo), tempo: tempoMedido(l.tempos.get(i.fichaId) ?? []),
        parecidos: parecidos(serie, loja, hoje), previsao, amanha: prever(serie, contexto, amanha), falta: previsao ? null : quantoFalta(serie, loja, hoje), semanaPassada: semanaPassada(serie, loja, hoje),
        conta, prova, provaDe4: resumir(refazer(serie, contexto, hoje, 4)), aoVivo, emTesteAte: conta === 'vivo' ? somarDias(hoje, DIAS_AO_VIVO - aoVivo.n) : null,
        ultimos, ritmo: ritmoDaProva(dias, i.unidade), quemUsa: [...(l.quemUsa.get(i.id) ?? [])],
      };
    });

  const sei = oQueJaSei(loja, hoje);
  const nuncaAbre = (dia: string) => sei.some((s) => s.fechada && s.diaDaSemana === diaDaSemana(dia));
  const olhados = Array.from({ length: SEMANAS }, (_, k) => somarDias(hoje, -7 * (k + 1))).filter((d) => loja.primeiroDia !== null && d >= loja.primeiroDia);
  const chuva = l.comChuvaEDatas && loja.chuva.has(hoje) ? (efeitoDaChuva(contexto, hoje) ?? { vezes: 0, variacao: 0 }) : null;
  const porqueRuim = (dia: string): string | null => porqueFora({ ...loja, comChuvaEDatas: true }, dia, hoje, null)?.nome ?? null;
  return {
    hoje, primeiroDia: l.primeiroDia, sei, itens,
    fechada: loja.fechados.has(hoje) ? { motivo: 'avisou' } : nuncaAbre(hoje) ? { motivo: 'nunca_abre' } : null,
    amanhaFechada: loja.fechados.has(amanha) || nuncaAbre(amanha),
    semana: { olhei: olhados.length, valem: olhados.filter((d) => !porqueFora(loja, d, hoje, null)).length },
    chuva: chuva && { ...chuva, vale: chuva.vezes >= MINIMO_DE_VEZES }, chuvaDeSempre: l.chuva.deSempre,
    dataDeHoje: dataDoDia(contexto, hoje), dataDeAmanha: dataDoDia(contexto, amanha),
    mandouContar: l.contados.filter((d) => d.tipo === 'contar' && d.dia >= hoje).map(({ dia, id }) => ({ dia, id })),
    piores: pioresDias(refeitos.filter((d) => d.length >= MINIMO_DA_PROVA)).map((d) => ({ ...d, porque: porqueRuim(d.dia) })),
  };
}

/** De onde a conta guardada saiu: mudou a versão, os ajustes ou o que alguém contou de um dia, e ela não serve mais. */
export function marcaDaConta(versaoDosAjustes: number, contados: readonly Pick<DiaContado, 'id' | 'em' | 'hora' | 'motivo'>[]): string {
  const dias = contados.map((d) => `${d.id}|${d.em}|${d.hora}|${d.motivo}`).sort().join('\n');
  return `${VERSAO_DA_CONTA}|${versaoDosAjustes}|${contados.length}|${createHash('sha256').update(dias).digest('hex').slice(0, 16)}`;
}

/** Os dias em que é preciso saber a que horas os pedidos chegaram: os 8 mesmos dias da semana antes de cada dia que acabou cedo. */
export function diasDoRitmo(contados: readonly DiaContado[], hoje: string): string[] {
  const dias = new Set<string>();
  const desde = somarDias(hoje, -(DIAS_DA_PROVA + 7 * SEMANAS));
  for (const d of contados) if (d.tipo === 'acabou' && d.dia >= desde) for (let k = 1; k <= SEMANAS; k++) dias.add(somarDias(d.dia, -7 * k));
  return [...dias].sort();
}
