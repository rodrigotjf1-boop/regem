import { diaDaSemana, somarDias } from '../perfil-cliente/calendario-regra';
import { medirEfeito, REFERENCIA } from '../perfil-cliente/efeito-do-evento';

// QUANTO VAI SAIR HOJE, PELOS DIAS PARECIDOS — só conta, sem banco (QP-2, QP-3, QP-4 e QP-5 do protótipo).
//
//  • PARECIDO: o mesmo dia da semana, nas últimas 8 semanas. Ficam de fora a loja fechada (que não é zero), a data com nome, a noite com
//    previsão de chuva e o dia que uma pessoa tirou. Com menos de 3, a resposta é "ainda não dá", e quantos faltam;
//  • VENDA NÃO É PROCURA: no dia em que o item acabou antes de a loja fechar, a conta completa o que faltou pela parte do dia que costuma
//    sair até aquela hora. Sem essa medida, o dia fica de fora: ele não ensina a conta a fazer menos;
//  • A CHUVA E AS DATAS só entram depois que a loja viveu aquilo 3 vezes, pela mesma conta do "mexe na sua loja?" (`medirEfeito`);
//  • NADA DO FUTURO: a conta de um dia só lê o que veio antes dele. É o que faz os 60 dias refeitos valerem como prova.

/** Muda quando a conta muda: a previsão gravada diz por qual versão saiu, e o teste ao vivo de uma não vale para a outra. */
export const VERSAO_DA_CONTA = 1;
export const SEMANAS: number = REFERENCIA.semanas;
export const MINIMO_DE_DIAS: number = REFERENCIA.minimoDeDias;
/** Quantas vezes a loja tem de ter vivido a chuva ou a data (QP-4). */
export const MINIMO_DE_VEZES = 3;
/** Os dias refeitos na prova, os mínimos para ela valer e os dias ao vivo antes de oferecer a ordem (QP-5). */
export const DIAS_DA_PROVA = 60;
export const MINIMO_DA_PROVA = 14;
export const DIAS_AO_VIVO = 14;
/** O erro que ainda é acerto, na tela do previsto e do real. */
export const ACERTO = 0.1;
/**
 * Quanto do dia tem de ter passado para dar para completar o resto. Quem acabou às 18h20, com 5% do dia, viraria 20 vezes o que saiu, e um
 * dia só puxaria a média de 8 semanas: abaixo da metade é chute, e o dia fica de fora da conta e da prova.
 */
export const MENOR_PARTE = 0.5;

export type DiaDoItem = {
  /** O que saiu, na unidade do item. */
  saiu: number;
  /** A hora em que acabou, no relógio da loja; nula quando durou o dia inteiro. */
  acabouAs: string | null;
  /** A parte do dia que costuma sair até a hora em que acabou (0 a 1); nula quando não dá para saber. */
  parte: number | null;
  /** O dia em que se soube que acabou cedo; sem ele, soube-se no próprio dia. */
  sabidoEm?: string;
};

/** O que saiu de um item, dia a dia. O dia aberto que não está no mapa valeu zero. */
export type SerieDoItem = {
  id: string;
  unidade: string;
  /** O primeiro dia em que o item saiu. */
  desde: string;
  dias: ReadonlyMap<string, DiaDoItem>;
};

export type DataDaLoja = {
  nome: string;
  /** As vezes da mesma família medem o efeito uma da outra. */
  familia: string;
};

export type Marca = {
  tipo: 'fora' | 'contar';
  dia: string;
  /** Só deste item; nulo, da loja inteira. */
  itemId: string | null;
  motivo: string;
  /** O dia em que alguém contou: a conta de um dia não usa o que só se soube depois. */
  sabidoEm: string;
};

export type LojaDoPreparo = {
  /** Os pedidos de cada dia, de qualquer canal. É o que diz se a chuva e a data mexem com a loja. */
  pedidos: Map<string, number>;
  primeiroDia: string | null;
  fechados: ReadonlySet<string>;
  datas: ReadonlyMap<string, readonly DataDaLoja[]>;
  /** Os dias que tinham previsão de chuva na véspera. */
  chuva: ReadonlySet<string>;
  marcas: readonly Marca[];
  /** O ajuste "Contar com a chuva e as datas". Desligado, o dia de chuva vale como um dia comum e nenhuma data muda a conta. */
  comChuvaEDatas: boolean;
};

export type MotivoDeFora = 'fechada' | 'tirado' | 'data' | 'chuva' | 'acabou';
export type ForaDaConta = { tipo: MotivoDeFora; nome: string };

export type DiaParecido = {
  dia: string;
  saiu: number;
  acabouAs: string | null;
  parte: number | null;
  /** O que a loja precisou: o que saiu ou, no dia que acabou cedo, o dia completado. Nulo quando não dá para saber. */
  precisou: number | null;
  fora: ForaDaConta | null;
};

export type Medida = { vezes: number; variacao: number };
export type Ajuste = Medida & { nome: string; soma: number };
export type Previsao = {
  /** Os dias que entraram na média. */
  n: number;
  media: number;
  chuva: Ajuste | null;
  data: Ajuste | null;
  valor: number;
};

/** A loja, com as contas de efeito já feitas: elas se repetem de item em item. */
export type ContextoDaConta = { loja: LojaDoPreparo; medidas: Map<string, Medida | null> };
export const contextoDe = (loja: LojaDoPreparo): ContextoDaConta => ({ loja, medidas: new Map() });

// ─── A quantidade ────────────────────────────────────────────────────────────

const PESO_OU_VOLUME = new Set(['kg', 'quilo', 'quilos', 'l', 'lt', 'litro', 'litros']);
const MIUDO = new Set(['g', 'gr', 'grama', 'gramas', 'ml', 'mililitro', 'mililitros']);
export type FamiliaDaUnidade = 'inteira' | 'miuda' | 'grande';
export function familiaDaUnidade(unidade: string): FamiliaDaUnidade {
  const u = unidade.trim().toLowerCase();
  if (PESO_OU_VOLUME.has(u)) return 'grande';
  return MIUDO.has(u) ? 'miuda' : 'inteira';
}

/** A quantidade do jeito que se conta: a unidade e o grama, inteiros; o quilo e o litro, com uma casa (três, abaixo de 1). */
export function arredondar(quantidade: number, unidade: string): number {
  if (familiaDaUnidade(unidade) !== 'grande') return Math.round(quantidade);
  const casas = Math.abs(quantidade) >= 1 ? 10 : 1000;
  return Math.round(quantidade * casas) / casas;
}

// ─── O que cada dia ensina ───────────────────────────────────────────────────

const VAZIO: DiaDoItem = { saiu: 0, acabouAs: null, parte: null };

/** O dia como se conhecia na véspera de `paraODia`: o "acabou cedo" que alguém só contou depois ainda não existia. */
function comoSeSabia(serie: SerieDoItem, dia: string, paraODia: string | null): DiaDoItem {
  const d = serie.dias.get(dia) ?? VAZIO;
  return paraODia !== null && (d.sabidoEm ?? dia) >= paraODia ? { ...VAZIO, saiu: d.saiu } : d;
}

/**
 * Quanto a loja precisou naquele dia: no que acabou cedo, completa o que faltou. Nulo quando acabou e não há como completar: não se mediu a
 * parte do dia que costuma sair até ali, ou ela é menor que `MENOR_PARTE`.
 */
export function precisou(serie: SerieDoItem, dia: string, paraODia: string | null = null): number | null {
  const d = comoSeSabia(serie, dia, paraODia);
  if (d.acabouAs === null) return d.saiu;
  if (d.parte === null || d.parte < MENOR_PARTE) return null;
  return arredondar(d.saiu / d.parte, serie.unidade);
}

const conhecida = (m: Marca, paraODia: string): boolean => m.sabidoEm < paraODia;

/** Por que um dia não serve de exemplo para `paraODia`. A loja fechada vence tudo; depois, o que uma pessoa contou. */
export function porqueFora(loja: LojaDoPreparo, dia: string, paraODia: string, itemId: string | null): ForaDaConta | null {
  if (loja.fechados.has(dia)) return { tipo: 'fechada', nome: 'A loja não abriu' };
  const marca = loja.marcas.find((m) => m.tipo === 'fora' && m.dia === dia && (m.itemId === null || m.itemId === itemId) && conhecida(m, paraODia));
  if (marca) return { tipo: 'tirado', nome: marca.motivo };
  const data = loja.datas.get(dia)?.[0];
  if (data) return { tipo: 'data', nome: data.nome };
  if (loja.comChuvaEDatas && loja.chuva.has(dia)) return { tipo: 'chuva', nome: 'Tinha previsão de chuva' };
  return null;
}

/** Os mesmos dias da semana antes de `dia`, do mais novo ao mais velho, com o que ficou de fora e por quê. */
export function parecidos(serie: SerieDoItem, loja: LojaDoPreparo, dia: string, semanas = SEMANAS): DiaParecido[] {
  const lista: DiaParecido[] = [];
  for (let k = 1; k <= semanas; k++) {
    const d = somarDias(dia, -7 * k);
    if (d < serie.desde) break;
    const { saiu, acabouAs, parte } = comoSeSabia(serie, d, dia);
    const valor = precisou(serie, d, dia);
    const semMedida: ForaDaConta | null = valor === null ? { tipo: 'acabou', nome: 'Acabou cedo, e não sei quanto faltou' } : null;
    lista.push({ dia: d, saiu, acabouAs, parte, precisou: valor, fora: porqueFora(loja, d, dia, serie.id) ?? semMedida });
  }
  return lista;
}

// ─── A chuva e as datas ──────────────────────────────────────────────────────

/** Os dias que não servem de comparação para medir um efeito em `paraODia`. */
function diasSemExemplo(loja: LojaDoPreparo, paraODia: string): Set<string> {
  const dias = new Set<string>([...loja.fechados, ...loja.datas.keys(), ...(loja.comChuvaEDatas ? loja.chuva : [])]);
  for (const m of loja.marcas) if (m.tipo === 'fora' && m.itemId === null && conhecida(m, paraODia)) dias.add(m.dia);
  return dias;
}

function medir(c: ContextoDaConta, chave: string, dias: () => string[], paraODia: string): Medida | null {
  const guardada = `${chave}|${paraODia}`;
  const antes = c.medidas.get(guardada);
  if (antes !== undefined) return antes;
  const e = medirEfeito(dias(), c.loja.pedidos, diasSemExemplo(c.loja, paraODia), c.loja.primeiroDia);
  const medida = e.variacao === null ? null : { vezes: e.vezes, variacao: e.variacao };
  c.medidas.set(guardada, medida);
  return medida;
}

/** O que a chuva mudou nesta loja, só com as vezes de antes de `paraODia`. A chuva em dia de data ou de loja fechada não mede nada. */
export function efeitoDaChuva(c: ContextoDaConta, paraODia: string): Medida | null {
  const { loja } = c;
  return medir(c, 'chuva', () => [...loja.chuva].filter((d) => d < paraODia && !loja.fechados.has(d) && !loja.datas.has(d)).sort(), paraODia);
}

export function efeitoDaData(c: ContextoDaConta, familia: string, paraODia: string): Medida | null {
  const { loja } = c;
  const dias = () => [...loja.datas].filter(([d, datas]) => d < paraODia && !loja.fechados.has(d) && datas.some((x) => x.familia === familia)).map(([d]) => d).sort();
  return medir(c, `data:${familia}`, dias, paraODia);
}

/** A pessoa mandou contar a data que a loja viveu poucas vezes. */
const mandouContar = (loja: LojaDoPreparo, dia: string): boolean => loja.marcas.some((m) => m.tipo === 'contar' && m.dia === dia);

/** `podeContar`: a loja já viveu a data, e menos vezes do que a conta pede. Com o ajuste das datas desligado, mandar contar não mudaria nada. */
export type DataMedida = Medida & { nome: string; vale: boolean; podeContar: boolean };
/** Das datas do dia, a que a loja mais viveu: duas datas no mesmo dia não se somam. */
export function dataDoDia(c: ContextoDaConta, dia: string): DataMedida | null {
  let melhor: DataMedida | null = null;
  for (const d of c.loja.datas.get(dia) ?? []) {
    const m = efeitoDaData(c, d.familia, dia) ?? { vezes: 0, variacao: 0 };
    if (melhor && m.vezes <= melhor.vezes) continue;
    const bastante = m.vezes >= MINIMO_DE_VEZES || (m.vezes > 0 && mandouContar(c.loja, dia));
    melhor = { ...m, nome: d.nome, vale: c.loja.comChuvaEDatas && bastante, podeContar: c.loja.comChuvaEDatas && !bastante && m.vezes > 0 };
  }
  return melhor;
}

/** Quanto deve sair no dia. Nula com menos de 3 dias parecidos: nenhum número é inventado. */
export function prever(serie: SerieDoItem, c: ContextoDaConta, dia: string, semanas = SEMANAS): Previsao | null {
  const bons = parecidos(serie, c.loja, dia, semanas).filter((p) => !p.fora);
  if (bons.length < MINIMO_DE_DIAS) return null;
  const media = bons.reduce((s, p) => s + (p.precisou ?? 0), 0) / bons.length;
  let valor = media;
  let chuva: Ajuste | null = null;
  let data: Ajuste | null = null;
  const daChuva = c.loja.comChuvaEDatas && c.loja.chuva.has(dia) ? efeitoDaChuva(c, dia) : null;
  if (daChuva && daChuva.vezes >= MINIMO_DE_VEZES) {
    chuva = { ...daChuva, nome: 'Previsão de chuva', soma: valor * daChuva.variacao };
    valor += chuva.soma;
  }
  const daData = dataDoDia(c, dia);
  if (daData?.vale) {
    data = { vezes: daData.vezes, variacao: daData.variacao, nome: daData.nome, soma: valor * daData.variacao };
    valor += data.soma;
  }
  return { n: bons.length, media, chuva, data, valor };
}

/** O primeiro dia, dali em diante, que já terá 3 parecidos. A data e a chuva que já se sabe que vêm não contam como mais um visto. */
function quandoVale(loja: LojaDoPreparo, dia: string, vistos: number): string {
  let d = dia;
  for (let n = vistos; n < MINIMO_DE_DIAS; d = somarDias(d, 7)) if (!porqueFora(loja, d, dia, null)) n++;
  return d;
}

/** Para quem ainda não tem 3 dias parecidos: quantos já viu, quantos faltam e a partir de quando dá. */
export function quantoFalta(serie: SerieDoItem, loja: LojaDoPreparo, dia: string): { vistos: number; faltam: number; valeEm: string } {
  const vistos = parecidos(serie, loja, dia).filter((p) => !p.fora).length;
  return { vistos, faltam: Math.max(0, MINIMO_DE_DIAS - vistos), valeEm: quandoVale(loja, dia, vistos) };
}

// ─── A prova: esta conta contra repetir a semana passada ─────────────────────

export type DiaDaProva = {
  dia: string;
  previsto: number;
  precisou: number;
  /** O que saiu na última vez em que a loja abriu no mesmo dia da semana: é o que faria quem repete a semana passada. */
  semanaPassada: number;
  acabouAs: string | null;
};
export type Prova = {
  /** Os dias medidos. */
  n: number;
  /** O erro médio desta conta e o de repetir a semana passada, sobre o que a loja precisou. */
  conta: number;
  semana: number;
  /** Quanto a conta erra por dia, na unidade do item. */
  porDia: number;
};

/** O que saiu na última vez do mesmo dia da semana. A loja fechada na semana passada empurra para a anterior: fechada não é zero. */
export function semanaPassada(serie: SerieDoItem, loja: LojaDoPreparo, dia: string): { dia: string; saiu: number } | null {
  for (let k = 1; k <= SEMANAS; k++) {
    const d = somarDias(dia, -7 * k);
    if (d < serie.desde) return null;
    if (!loja.fechados.has(d)) return { dia: d, saiu: (serie.dias.get(d) ?? VAZIO).saiu };
  }
  return null;
}

/**
 * Um dia da prova. `gravado` nulo refaz a conta só com o que se sabia na véspera; preenchido, é a previsão gravada naquela manhã. O dia
 * fechado, o que ainda não tinha 3 parecidos e o que acabou sem se saber quanto faltou não medem nada.
 */
export function diaDaProva(serie: SerieDoItem, c: ContextoDaConta, dia: string, gravado: number | null = null, semanas = SEMANAS): DiaDaProva | null {
  if (c.loja.fechados.has(dia)) return null;
  const antes = semanaPassada(serie, c.loja, dia);
  if (!antes) return null;
  const previsto = gravado ?? prever(serie, c, dia, semanas)?.valor ?? null;
  const real = precisou(serie, dia);
  if (previsto === null || real === null) return null;
  return { dia, previsto, precisou: real, semanaPassada: antes.saiu, acabouAs: serie.dias.get(dia)?.acabouAs ?? null };
}

/** Os últimos 60 dias refeitos, do mais velho ao mais novo. */
export function refazer(serie: SerieDoItem, c: ContextoDaConta, hoje: string, semanas = SEMANAS): DiaDaProva[] {
  const dias: DiaDaProva[] = [];
  for (let i = DIAS_DA_PROVA; i >= 1; i--) {
    const d = diaDaProva(serie, c, somarDias(hoje, -i), null, semanas);
    if (d) dias.push(d);
  }
  return dias;
}

export const SEM_PROVA: Prova = { n: 0, conta: 0, semana: 0, porDia: 0 };
export function resumir(dias: readonly DiaDaProva[]): Prova {
  let [conta, semana, total] = [0, 0, 0];
  for (const d of dias) {
    conta += Math.abs(d.previsto - d.precisou);
    semana += Math.abs(d.semanaPassada - d.precisou);
    total += d.precisou;
  }
  // Sessenta dias sem sair nada não provam conta nenhuma.
  if (!dias.length || total <= 0) return SEM_PROVA;
  return { n: dias.length, conta: conta / total, semana: semana / total, porDia: conta / dias.length };
}

/** `cedo`: poucos dias medidos; `mostra`: a semana passada erra menos; `vivo`: ganhou nos refeitos e falta ganhar ao vivo. */
export type SituacaoDaConta = 'cedo' | 'mostra' | 'vivo' | 'oferece';
export const ganha = (p: Prova): boolean => p.conta < p.semana;
export function situacaoDaConta(prova: Prova, aoVivo: Prova): SituacaoDaConta {
  if (prova.n < MINIMO_DA_PROVA) return 'cedo';
  if (!ganha(prova)) return 'mostra';
  if (aoVivo.n < DIAS_AO_VIVO) return 'vivo';
  return ganha(aoVivo) ? 'oferece' : 'mostra';
}

/** O erro de um dia: `parte` é o tamanho (sobre o que precisou); `lado`, para onde (precisou de mais ou de menos do que o previsto). */
export function erroDoDia(d: Pick<DiaDaProva, 'previsto' | 'precisou'>): { parte: number; lado: number } | null {
  if (d.precisou <= 0 || d.previsto <= 0) return null;
  return { parte: Math.abs(d.previsto - d.precisou) / d.precisou, lado: d.precisou / d.previsto - 1 };
}

/** Os dias em que a conta mais errou, pela média dos itens. É do dia, e nunca de quem estava nele. */
export function pioresDias(porItem: readonly (readonly DiaDaProva[])[], quantos = 3): { dia: string; erro: number; itens: number }[] {
  const dias = new Map<string, { soma: number; itens: number }>();
  for (const lista of porItem)
    for (const d of lista) {
      const e = erroDoDia(d);
      if (!e) continue;
      const x = dias.get(d.dia) ?? { soma: 0, itens: 0 };
      dias.set(d.dia, { soma: x.soma + e.parte, itens: x.itens + 1 });
    }
  return [...dias]
    .map(([dia, x]) => ({ dia, erro: x.soma / x.itens, itens: x.itens }))
    .sort((a, b) => b.erro - a.erro || (a.dia < b.dia ? 1 : -1))
    .slice(0, quantos);
}

// ─── A parte do dia que sai até uma hora ─────────────────────────────────────

/**
 * A parte dos pedidos que costuma chegar até a hora em que o item acabou, pelos mesmos dias da semana de antes: `ate` são os pedidos até
 * aquela hora, e `total`, os do dia. Com menos de 3 dias, ou com menos da metade do dia vista, não dá para completar: nula.
 */
export function parteDoDia(dias: ReadonlyMap<string, { ate: number; total: number }>, dia: string, loja: LojaDoPreparo): number | null {
  const partes: number[] = [];
  for (let k = 1; k <= SEMANAS; k++) {
    const d = somarDias(dia, -7 * k);
    const x = dias.get(d);
    if (x && x.total > 0 && !porqueFora(loja, d, dia, null)) partes.push(x.ate / x.total);
  }
  if (partes.length < MINIMO_DE_DIAS) return null;
  const media = partes.reduce((s, p) => s + p, 0) / partes.length;
  return media < MENOR_PARTE ? null : media;
}

// ─── A loja que acabou de começar ────────────────────────────────────────────

/** `fechada`: a loja não abriu em nenhum desses dias, e não há o que aprender. */
export type DiaDaSemanaSabido = { diaDaSemana: number; vistos: number; valeEm: string | null; fechada: boolean };
/** De segunda a domingo: quantos a loja já viveu sem data, chuva nem porta fechada, e a partir de quando a conta vale. */
export function oQueJaSei(loja: LojaDoPreparo, hoje: string): DiaDaSemanaSabido[] {
  return [1, 2, 3, 4, 5, 6, 0].map((dds) => {
    let proximo = hoje;
    while (diaDaSemana(proximo) !== dds) proximo = somarDias(proximo, 1);
    let [vistos, passaram, fechados] = [0, 0, 0];
    for (let k = 1; k <= SEMANAS; k++) {
      const d = somarDias(proximo, -7 * k);
      if (loja.primeiroDia === null || d < loja.primeiroDia) break;
      passaram++;
      if (loja.fechados.has(d)) fechados++;
      if (!porqueFora(loja, d, hoje, null)) vistos++;
    }
    const fechada = passaram >= 2 && fechados === passaram;
    return { diaDaSemana: dds, vistos, valeEm: fechada || vistos >= MINIMO_DE_DIAS ? null : quandoVale(loja, proximo, vistos), fechada };
  });
}
