import { arredondarEstoque, chaveUnidade, unidadesDoProduto, type Conversao } from '../../common/conversao-unidade';
import { diaDaSemana, diasEntre, somarDias } from '../perfil-cliente/calendario-regra';
import { medirEfeito } from '../perfil-cliente/efeito-do-evento';

// QUANTO PEDIR DE CADA INSUMO (CF-5): o que a loja usa de hoje até a véspera da entrega SEGUINTE do fornecedor, mais o mínimo, menos o
// que tem e o que já está pedido, arredondado para cima na embalagem. Só contas, sem banco: quem lê é `consumo-do-insumo.leitura.ts`.
//
// O pedido de agora chega na próxima entrega e tem de durar até a outra. Por isso a conta olha duas entregas à frente: completar o
// mínimo não sabe que domingo ninguém entrega.
//
// Toda quantidade aqui está na UNIDADE DO ESTOQUE (a do saldo, do mínimo e da baixa). A embalagem só entra no arredondamento.

/** Seis casas: cabe o grama e o mililitro, e some o resto da conta em ponto flutuante (V157). */
export const arred = (n: number): number => Math.round(n * 1e6) / 1e6;

// ─── Quando o fornecedor entrega ────────────────────────────────────────────

/** `dias`: 0 = domingo … 6 = sábado. As horas são 'HH:MM', no relógio da loja. */
export type Entrega = { dias: readonly number[]; entregaAs: string | null; pedeAte: string | null };

export type Quando = {
  /** A entrega que ainda dá para pedir. */
  chega: string;
  /** A entrega seguinte: a véspera dela é o último dia que este pedido cobre. */
  volta: string;
  /** Mande até este dia (a véspera de `chega`)… */
  limiteDia: string;
  /** …e esta hora; nulo = até o fim do dia. */
  limiteHora: string | null;
};

/** O primeiro dia de entrega DEPOIS de `depoisDe`; nulo sem nenhum dia marcado. */
export function proximaEntrega(dias: readonly number[], depoisDe: string): string | null {
  for (let i = 1; i <= 7; i++) {
    const d = somarDias(depoisDe, i);
    if (dias.includes(diaDaSemana(d))) return d;
  }
  return null;
}

/** A entrega que ainda dá tempo de pedir: passou a hora de hoje, é a outra. `agora` no relógio da loja. */
export function quandoPedir(e: Entrega, agora: { dia: string; hora: string }): Quando | null {
  let chega = proximaEntrega(e.dias, agora.dia);
  if (!chega) return null;
  if (somarDias(chega, -1) === agora.dia && e.pedeAte && agora.hora >= e.pedeAte) chega = proximaEntrega(e.dias, chega) as string;
  return { chega, volta: proximaEntrega(e.dias, chega) as string, limiteDia: somarDias(chega, -1), limiteHora: e.pedeAte };
}

// ─── Quanto a loja usa por dia ──────────────────────────────────────────────

/** O que saiu de UM insumo em cada dia da loja (venda e produção; a perda fica de fora), e o que já saiu hoje. */
export type Consumo = { porDia: ReadonlyMap<string, number>; hoje: number };

export type Base = {
  hoje: string;
  /** 2, 4 ou 8 semanas atrás de hoje (Configurações › Compras). */
  semanas: number;
  /** Os dias de jogo e de feriado que já passaram. */
  comEvento: ReadonlySet<string>;
  /** Os dias de loja fechada que a loja cadastrou. O que passou não diz quanto se usa, e no que vem nada sai. */
  fechados?: ReadonlySet<string>;
};

export type Uso = {
  /** A média de cada dia da semana (0 = domingo). */
  porDia: readonly number[];
  /** Quantos dias entraram na conta: com poucos, a tela avisa. */
  dias: number;
  /** Os dias da semana em que TODOS os olhados tinham evento: a média já traz o efeito dele, e nada se soma por cima. */
  jaTemEvento: ReadonlySet<number>;
};

/**
 * Cada dia da semana com a média do mesmo dia nas semanas de trás. O dia sem venda conta zero; o de jogo ou feriado fica de fora,
 * porque o efeito dele se soma à parte. Insumo que começou a sair no meio da janela conta a partir do primeiro dia: antes, ele não
 * existia na loja. Nulo = nada saiu na janela.
 */
export function usoPorDia(c: Consumo, b: Base): Uso | null {
  const inicio = somarDias(b.hoje, -7 * b.semanas);
  let primeiro: string | null = null;
  let saiu = 0;
  for (const [dia, n] of c.porDia) {
    if (!(n > 0) || dia >= b.hoje) continue;
    if (!primeiro || dia < primeiro) primeiro = dia;
    if (dia >= inicio) saiu += n;
  }
  if (!primeiro || !(saiu > 0)) return null;

  const comum = Array.from({ length: 7 }, () => ({ soma: 0, dias: 0 }));
  const evento = Array.from({ length: 7 }, () => ({ soma: 0, dias: 0 }));
  for (let d = primeiro > inicio ? primeiro : inicio; d < b.hoje; d = somarDias(d, 1)) {
    if (b.fechados?.has(d)) continue;
    const onde = (b.comEvento.has(d) ? evento : comum)[diaDaSemana(d)];
    onde.soma += c.porDia.get(d) ?? 0;
    onde.dias += 1;
  }
  const usados = comum.map((x, w) => (x.dias ? x : evento[w]));
  const dias = usados.reduce((n, x) => n + x.dias, 0);
  if (!dias) return null;
  // Dia da semana que ainda não passou nenhuma vez (o insumo começou há pouco): vale a média dos que passaram.
  const geral = usados.reduce((n, x) => n + x.soma, 0) / dias;
  return {
    porDia: usados.map((x) => arred(x.dias ? x.soma / x.dias : geral)),
    dias,
    jaTemEvento: new Set(comum.flatMap((x, w) => (!x.dias && evento[w].dias ? [w] : []))),
  };
}

/** A média da semana inteira: o quanto a loja usa por dia, sem olhar período nenhum. */
export const mediaDaSemana = (u: Uso): number => arred(u.porDia.reduce((a, b) => a + b, 0) / 7);

// ─── O jogo e o feriado ─────────────────────────────────────────────────────

/** `parecidos`: os dias em que um evento assim já aconteceu, todos antes de hoje. */
export type Evento = { dia: string; nome: string; tipo: 'jogo' | 'feriado'; parecidos: readonly string[] };
export type Extra = { dia: string; nome: string; tipo: Evento['tipo']; quanto: number; vezes: number };

/** Base suficiente: ao menos dois dias parecidos medidos, cada um contra 3 dias comuns da mesma semana (`medirEfeito`). */
export const VEZES_PARA_CONTAR = 2;
/** Os mais recentes dizem mais: até quatro. */
export const PARECIDOS_OLHADOS = 4;
/** Os dias parecidos que a conta olha, e a leitura do consumo traz. */
export const ultimosParecidos = (parecidos: readonly string[], hoje: string): string[] =>
  [...new Set(parecidos)].filter((d) => d < hoje).sort().slice(-PARECIDOS_OLHADOS);
/** Abaixo disto a diferença é do dia a dia, e não do evento. */
const ALTA_MINIMA = 0.05;

/**
 * Quanto cada evento do período soma. É a alta medida nos dias parecidos aplicada à média do dia da semana em que ele cai: o jogo de
 * quarta e o de domingo não vendem igual. Só soma, nunca tira. Dois eventos no mesmo dia: vale o maior, não os dois.
 */
export function extrasDosEventos(c: Consumo, uso: Uso, eventos: readonly Evento[], b: Base): Extra[] {
  const primeiro = [...c.porDia.keys()].sort()[0] ?? null;
  const fechou = (dia: string) => !!b.fechados?.has(dia);
  const foraDaMedia = new Set([...b.comEvento, ...(b.fechados ?? [])]);
  const doDia = new Map<string, Extra>();
  for (const e of eventos) {
    const semana = diaDaSemana(e.dia);
    if (fechou(e.dia) || uso.jaTemEvento.has(semana)) continue;
    const parecidos = ultimosParecidos(e.parecidos, b.hoje).filter((d) => !fechou(d));
    const m = medirEfeito(parecidos, c.porDia as Map<string, number>, foraDaMedia, primeiro);
    if (m.vezes < VEZES_PARA_CONTAR || m.variacao === null || m.variacao < ALTA_MINIMA) continue;
    const quanto = arred(uso.porDia[semana] * m.variacao);
    if (quanto > (doDia.get(e.dia)?.quanto ?? 0)) doDia.set(e.dia, { dia: e.dia, nome: e.nome, tipo: e.tipo, quanto, vezes: m.vezes });
  }
  return [...doDia.values()].sort((x, y) => (x.dia < y.dia ? -1 : 1));
}

// ─── A embalagem ────────────────────────────────────────────────────────────

export type Embalagem = {
  unidade: string;
  /** Quantas unidades do estoque ela traz. */
  fator: number;
  /** `cadastro`: das conversões do produto. `propria`: o estoque já conta em embalagens. `sem`: ninguém disse; arredonda para o inteiro. */
  origem: 'cadastro' | 'propria' | 'sem';
};

const MEDIDAS = ['kg', 'grama', 'litro', 'ml'];
/** Peso, volume e o que é contado solto: não dizem como o fornecedor vende. */
const NAO_E_EMBALAGEM = [...MEDIDAS, 'unidade', 'porcao', 'fatia'];
export const ehMedidaSolta = (unidade: string): boolean => NAO_E_EMBALAGEM.includes(chaveUnidade(unidade));
const cabeInteira = (q: number, fator: number) => q > 0 && Math.abs(q / fator - Math.round(q / fator)) < 1e-6 && Math.round(q / fator) > 0;

/**
 * Em que embalagem se compra, pelas conversões do cadastro ("1 fardo = 12 lata"). Com mais de uma, a maior que explica as últimas
 * compras (até 3, na unidade do estoque); sem compra que decida, a menor, que erra por menos. Sem nenhuma, a quantidade sai na medida
 * do estoque, e a tela diz que falta a embalagem.
 */
export function embalagemDaCompra(unidadeDoEstoque: string, conversoes: Conversao[], ultimasCompras: readonly number[] = []): Embalagem {
  const maiores = unidadesDoProduto(unidadeDoEstoque, conversoes).filter((u) => u.fator > 1 + 1e-9);
  const embalagens = maiores.filter((u) => !ehMedidaSolta(u.unidade)).sort((a, b) => b.fator - a.fator);
  if (embalagens.length) {
    const compras = ultimasCompras.filter((q) => q > 0).slice(0, 3);
    const certa = compras.length ? embalagens.find((e) => compras.every((q) => cabeInteira(q, e.fator))) : undefined;
    const e = certa ?? embalagens[embalagens.length - 1];
    return { unidade: e.unidade, fator: arredondarEstoque(e.fator), origem: 'cadastro' };
  }
  if (!ehMedidaSolta(unidadeDoEstoque)) return { unidade: unidadeDoEstoque, fator: 1, origem: 'propria' };
  // Guardado em grama ou ml: compra-se pelo quilo ou pelo litro, e é para ele que se arredonda.
  const medida = maiores.find((u) => MEDIDAS.includes(chaveUnidade(u.unidade)));
  return medida ? { ...medida, origem: 'sem' } : { unidade: unidadeDoEstoque, fator: 1, origem: 'sem' };
}

/** Quantas embalagens cobrem o que falta. 0,3 ÷ 0,1 dá 3 (e não 4): o resto da divisão não vira mais uma caixa (V157). */
export function embalagensQueCobrem(falta: number, fator: number): number {
  if (!(falta > 0) || !(fator > 0)) return 0;
  const q = falta / fator;
  return Math.max(0, Math.ceil(q - Math.max(1e-9, Math.abs(q) * 1e-12)));
}

// ─── O que já está pedido ───────────────────────────────────────────────────

/** Um pedido aberto que traz o insumo. `esperado`: o dia combinado. `daLoja`: falso no pedido sem loja de uma empresa com várias. */
export type PedidoAberto = { listaId: string; nome: string; quantidade: number; esperado: string; daLoja: boolean };
export type JaPedido = {
  quanto: number;
  /** Os que a conta não usou, para a pessoa resolver: esperar por eles deixaria a loja sem o produto. */
  naoContados: PedidoAberto[];
};

/** Um pedido atrasado há mais que isto não vem mais: alguém recebeu sem lançar, ou o fornecedor não entregou. */
export const DIAS_DE_ATRASO = 7;

/** O que chega a tempo de servir: até a véspera de `volta`. O pedido para depois dela não entra, nem precisa de aviso. */
export function jaPedidoAte(pedidos: readonly PedidoAberto[], hoje: string, volta: string): JaPedido {
  const velho = somarDias(hoje, -DIAS_DE_ATRASO);
  const vale = (p: PedidoAberto) => p.daLoja && p.esperado >= velho;
  return {
    quanto: arred(pedidos.filter((p) => vale(p) && p.esperado < volta).reduce((n, p) => n + p.quantidade, 0)),
    naoContados: pedidos.filter((p) => p.quantidade > 0 && !vale(p)),
  };
}

// ─── A conta ────────────────────────────────────────────────────────────────

export type Entrada = {
  hoje: string;
  quando: Quando;
  consumo: Consumo;
  uso: Uso | null;
  extras: readonly Extra[];
  /** Os dias em que a loja não abre: neles, nada sai. */
  fechados?: ReadonlySet<string>;
  saldo: number;
  minimo: number;
  /** Pedido em aberto, e o que outro rascunho mexido já promete: nada se pede duas vezes (V148). */
  jaPedido: number;
  embalagem: Embalagem;
  /** Reais por unidade do estoque, da última nota; nulo sem nenhuma. */
  preco: number | null;
};

export type Conta = {
  /** De hoje à véspera da entrega seguinte. */
  dias: number;
  /** A véspera: o último dia que o pedido cobre. */
  ate: string;
  /** Os dias do período em que a loja não abre; sem nenhum, não vem. */
  fechados?: string[];
  /** A média dos dias do período em que a loja abre (e não a da semana inteira): vezes os dias, é a soma de baixo. */
  usaPorDia: number | null;
  /** O que já saiu hoje… */
  jaSaiuHoje: number;
  /** …e o que ainda sai até lá, sem ele. */
  usaAte: number;
  extra: number;
  minimo: number;
  /** O saldo gravado; abaixo de zero conta como zero (falta lançar alguma entrada: ninguém tem menos que nada). */
  saldo: number;
  jaPedido: number;
  falta: number;
  embalagem: Embalagem;
  embalagens: number;
  quantidade: number;
  /** O preço de uma embalagem e o total da linha, em centavos. */
  precoCentavos: number | null;
  totalCentavos: number | null;
  /** O primeiro dia que o saldo não cobre; nulo sem uso gravado, ou se dura mais que o horizonte. */
  acabaEm: string | null;
  /** Dias inteiros que o saldo cobre. */
  dura: number | null;
};

/** Até onde se olha para dizer quando acaba. */
export const HORIZONTE = 90;

/** O preço da embalagem em centavos: o custo da unidade do estoque vezes o que ela traz. */
export const precoDaEmbalagem = (preco: number | null, fator: number): number | null =>
  preco !== null && preco > 0 ? Math.round(arred(preco * fator) * 100) : null;

export function contaDoInsumo(e: Entrada): Conta {
  const { hoje, uso, quando } = e;
  const dias = diasEntre(hoje, quando.volta);
  const extraDe = new Map(e.extras.map((x) => [x.dia, x.quanto]));
  const fechados = Array.from({ length: dias }, (_, i) => somarDias(hoje, i)).filter((dia) => e.fechados?.has(dia));
  const base = (dia: string) => (e.fechados?.has(dia) ? 0 : (uso?.porDia[diaDaSemana(dia)] ?? 0));
  const jaSaiu = Math.max(0, e.consumo.hoje);
  /** O que ainda falta sair em cada dia. O de hoje desconta o que já saiu: a conta vale às 7h e às 17h. */
  const aindaSai = (dia: string) => {
    const comum = dia === hoje ? Math.max(0, base(dia) - jaSaiu) : base(dia);
    const tudo = base(dia) + (extraDe.get(dia) ?? 0);
    return { comum, extra: (dia === hoje ? Math.max(0, tudo - jaSaiu) : tudo) - comum };
  };

  let usaAte = 0;
  let extra = 0;
  let diaCheio = 0;
  for (let i = 0; i < dias; i++) {
    const s = aindaSai(somarDias(hoje, i));
    usaAte += s.comum;
    extra += s.extra;
    diaCheio += base(somarDias(hoje, i));
  }
  usaAte = arred(usaAte);
  extra = arred(extra);

  const falta = arred(usaAte + extra + e.minimo - Math.max(0, e.saldo) - e.jaPedido);
  const embalagens = embalagensQueCobrem(falta, e.embalagem.fator);
  const precoCentavos = precoDaEmbalagem(e.preco, e.embalagem.fator);

  let dura: number | null = null;
  if (uso) {
    let resta = Math.max(0, e.saldo);
    for (let i = 0; i <= HORIZONTE && dura === null; i++) {
      const s = aindaSai(somarDias(hoje, i));
      resta = arred(resta - s.comum - s.extra);
      if (resta < 0) dura = i;
    }
  }

  return {
    dias,
    ate: somarDias(quando.volta, -1),
    ...(fechados.length ? { fechados } : {}),
    usaPorDia: uso ? arred(diaCheio / Math.max(1, dias - fechados.length)) : null,
    jaSaiuHoje: arred(jaSaiu),
    usaAte,
    extra,
    minimo: e.minimo,
    saldo: e.saldo,
    jaPedido: e.jaPedido,
    falta,
    embalagem: e.embalagem,
    embalagens,
    quantidade: arredondarEstoque(embalagens * e.embalagem.fator),
    precoCentavos,
    totalCentavos: precoCentavos === null ? null : embalagens * precoCentavos,
    acabaEm: dura === null ? null : somarDias(hoje, dura),
    dura,
  };
}

// ─── De quem se compra ──────────────────────────────────────────────────────

/** `compras`: o fornecedor de cada compra recente, da mais nova para a mais antiga. */
export type DeQuem = { principal: string | null; ligados: readonly string[]; compras: readonly string[] };

/**
 * O fornecedor de costume, um só: o principal do cadastro; sem ele, de quem mais se comprou (empate: o mais recente); sem compra, o
 * único ligado ao produto. Dois ligados e nenhuma compra: ninguém sabe, e o insumo não entra em rascunho nenhum.
 */
export function fornecedorDeCostume(d: DeQuem): string | null {
  if (d.principal) return d.principal;
  const vezes = new Map<string, number>();
  for (const f of d.compras) vezes.set(f, (vezes.get(f) ?? 0) + 1);
  let melhor: string | null = null;
  for (const [f, n] of vezes) if (!melhor || n > (vezes.get(melhor) as number)) melhor = f;
  return melhor ?? (d.ligados.length === 1 ? d.ligados[0] : null);
}
