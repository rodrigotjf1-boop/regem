import { calcular, PROMO_PADRAO, type Calculo, type CanalCalc, type VendasDaLoja } from '../../common/calculadora-preco';
import type { Taxas } from '../conferencia/taxas.regras';

// QUANTO SOBRA DE CADA PRATO EM CADA LUGAR (29/12/2026; `mockups/regem-lucro-do-prato-e-taxas.html`, LP-2 a LP-4 e LP-8). Só contas:
// nada aqui lê o banco nem o relógio, e todo dinheiro é centavo inteiro.
//
// A conta É a da calculadora de preço (`common/calculadora-preco.ts`): preço, menos o custo da ficha, as taxas do lugar, o imposto, a
// embalagem e a entrega. O salão e o cardápio digital não têm comissão: para eles as taxas são só o que a forma de pagamento custa, e a
// conta sai da MESMA função. Cada parte vira centavo uma vez, e a sobra é o preço menos as partes que a pessoa lê: a soma fecha na tela.

/** Os quatro lugares em que um prato tem preço, na ordem da tela. */
export const LUGARES = ['balcao', 'cardapio', 'ifood', '99food'] as const;
export type Lugar = (typeof LUGARES)[number];
export type PorLugar<T> = Record<Lugar, T>;

export const TEXTO_DO_LUGAR: PorLugar<{ nome: string; onde: string }> = {
  balcao: { nome: 'Salão e balcão', onde: 'no salão' },
  cardapio: { nome: 'Cardápio digital', onde: 'no cardápio digital' },
  ifood: { nome: 'iFood', onde: 'no iFood' },
  '99food': { nome: '99', onde: 'na 99' },
};

/** O mesmo valor nos quatro lugares, um por um. */
export const porLugar = <T>(de: (lugar: Lugar) => T): PorLugar<T> => ({ balcao: de('balcao'), cardapio: de('cardapio'), ifood: de('ifood'), '99food': de('99food') });

/** O custo de um prato, em centavos: a ficha (com a embalagem do salão, se ela tem) e o que a embalagem da entrega acrescenta. */
export type CustoDoPrato = { ficha: number; embalagem: number };

/** O que a conta de uma loja usa: as taxas e a margem dela, os números das vendas e o que a forma de pagamento custa (em %). */
export type TaxasDosLugares = { taxas: Taxas; vendas: VendasDaLoja | null; pagamento: { balcao: number; cardapio: number } };

/** A conta de UM prato em UM lugar, em centavos. `sobra` = `preco` − `custo` − `taxa` − `imposto` − `entrega`, sempre. */
export type Conta = { preco: number; custo: number; taxa: number; imposto: number; entrega: number; sobra: number };

/** Reais → centavos. O `toFixed` tira o ruído do ponto flutuante (R$ 1,005 é 100,5 centavos, não 100,49999). */
export const emCentavos = (reais: number): number => Math.round(Number((reais * 100).toFixed(6)));

/** As taxas de quem vende sem aplicativo: nenhuma comissão, só a média do que cada forma de pagamento custa. */
function semAplicativo(t: Taxas, pagamento: number): Taxas {
  const cenario = { com: 0, pag: pagamento, taxaFixa: 0 };
  return { ...t, ifood: { plano: 'loja', baseComissao: 'loja', parteNaEntrega: 0, loja: cenario, app: cenario }, geral: { ...t.geral, antecipa: false } };
}

/** O cálculo da calculadora para este prato neste lugar. Serve a vários preços sem refazer (`com`). */
export function calculoNoLugar(lugar: Lugar, custo: CustoDoPrato, t: TaxasDosLugares): Calculo {
  const base = { custo: custo.ficha / 100, emb: custo.embalagem / 100 };
  if (lugar === 'balcao') return calcular({ ...base, emb: 0, semEntrega: true }, 'ifood', 'loja', semAplicativo(t.taxas, t.pagamento.balcao), t.vendas, PROMO_PADRAO);
  if (lugar === 'cardapio') return calcular(base, 'ifood', 'loja', semAplicativo(t.taxas, t.pagamento.cardapio), t.vendas, PROMO_PADRAO);
  const canal: CanalCalc = lugar;
  return calcular(base, canal, t.taxas[canal].plano, t.taxas, t.vendas, PROMO_PADRAO);
}

/** A conta, em centavos, de um preço dentro do cálculo já montado. */
export function contaDoPreco(k: Calculo, custo: CustoDoPrato, preco: number): Conta {
  const r = k.com(preco / 100);
  const taxa = emCentavos(r.comissao + r.pagamento + r.antecipacao);
  const imposto = emCentavos(r.imposto);
  const entrega = emCentavos(k.fixo - custo.ficha / 100);
  return { preco, custo: custo.ficha, taxa, imposto, entrega, sobra: preco - custo.ficha - taxa - imposto - entrega };
}

export const contaNoLugar = (lugar: Lugar, preco: number, custo: CustoDoPrato, t: TaxasDosLugares): Conta =>
  contaDoPreco(calculoNoLugar(lugar, custo, t), custo, preco);

/**
 * A conta de um lugar com várias lojas: a média pela venda de cada uma (sem venda, a média simples). O custo e as taxas são de cada
 * loja, então a média serve para olhar; o que sobrou no período é a soma exata de cada loja, nunca média × quantidade.
 */
export function contaMedia(partes: readonly { conta: Conta; vendeu: number }[]): Conta {
  if (partes.length === 1) return partes[0].conta;
  const vendeu = partes.reduce((n, p) => n + p.vendeu, 0);
  const peso = (p: { vendeu: number }) => (vendeu > 0 ? p.vendeu / vendeu : 1 / partes.length);
  const media = (campo: 'preco' | 'custo' | 'taxa' | 'imposto' | 'entrega') => Math.round(partes.reduce((n, p) => n + p.conta[campo] * peso(p), 0));
  const [preco, custo, taxa, imposto, entrega] = [media('preco'), media('custo'), media('taxa'), media('imposto'), media('entrega')];
  return { preco, custo, taxa, imposto, entrega, sobra: preco - custo - taxa - imposto - entrega };
}

// ── o prato inteiro ───────────────────────────────────────────────────────────────────────────────

/** Um lugar do prato: a conta, o que vendeu lá no período e o que sobrou (a soma de cada loja). */
export type NoLugar = { lugar: Lugar; conta: Conta; vendeu: number; sobrou: number };

export type ResumoDoPrato = {
  /** O que vendeu nos lugares que têm conta: é a base da média. */
  comConta: number;
  sobrou: number;
  /** Quanto deixa cada um, em média. Sem venda no período, a média simples dos lugares. Não arredondada: é ela que decide o tipo. */
  media: number;
  /** Onde deixa menos e onde deixa mais. */
  pior: Lugar;
  melhor: Lugar;
  /** Algum lugar em que a loja perde. */
  perde: boolean;
};

/** O resumo de um prato com conta em pelo menos um lugar. */
export function resumir(lugares: readonly NoLugar[]): ResumoDoPrato {
  const porSobra = [...lugares].sort((a, b) => a.conta.sobra - b.conta.sobra || LUGARES.indexOf(a.lugar) - LUGARES.indexOf(b.lugar));
  const maior = porSobra[porSobra.length - 1].conta.sobra;
  const comConta = lugares.reduce((n, l) => n + l.vendeu, 0);
  const sobrou = lugares.reduce((n, l) => n + l.sobrou, 0);
  return {
    comConta,
    sobrou,
    media: comConta > 0 ? sobrou / comConta : lugares.reduce((n, l) => n + l.conta.sobra, 0) / lugares.length,
    pior: porSobra[0].lugar,
    // Empate em cima: o primeiro da ordem da tela (o salão).
    melhor: porSobra.find((l) => l.conta.sobra === maior)!.lugar,
    perde: lugares.some((l) => l.conta.sobra < 0),
  };
}

// ── os quatro tipos (LP-4) ─────────────────────────────────────────────────────────────────────────

/** Com menos do que isto no grupo, comparar um prato com os outros não diz nada. */
export const MINIMO_NO_GRUPO = 3;
/** O corte da venda: 70% da parte igual de cada item do grupo. */
export const PARTE_DA_VENDA = 0.7;

export type Corte = { venda: number; sobra: number };
export type SemCorte = { semCorte: 'poucos' | 'sem_venda'; pratos: number };

/**
 * O corte de um grupo. Entra só o prato COM custo: o que falta não vale zero, nem na soma nem na quantidade de itens (LP-3). `vendeu` é
 * toda a venda do prato; `comConta`, a dos lugares que têm conta (é por ela que a sobra se pesa).
 */
export function corteDoGrupo(pratos: readonly { vendeu: number; comConta: number; sobrou: number }[]): Corte | SemCorte {
  if (pratos.length < MINIMO_NO_GRUPO) return { semCorte: 'poucos', pratos: pratos.length };
  const vendeu = pratos.reduce((n, p) => n + p.vendeu, 0);
  const comConta = pratos.reduce((n, p) => n + p.comConta, 0);
  if (!(vendeu > 0) || !(comConta > 0)) return { semCorte: 'sem_venda', pratos: pratos.length };
  return { venda: (PARTE_DA_VENDA * vendeu) / pratos.length, sobra: pratos.reduce((n, p) => n + p.sobrou, 0) / comConta };
}

export const TIPOS = ['preju', 'vs', 'sp', 'pp', 'custo', 'vb', 'sem_tipo'] as const;
export type Tipo = (typeof TIPOS)[number];

/** `sem_tipo`: o grupo é pequeno demais, ou nada dele vendeu. O prato tem a conta; só não tem com quem se comparar. */
export const TEXTO_DO_TIPO: Record<Tipo, { nome: string; fazer: string }> = {
  preju: { nome: 'Dá prejuízo', fazer: 'Subir o preço onde ele perde, ou baratear a ficha.' },
  vs: { nome: 'Vende muito, sobra pouco', fazer: 'Subir um pouco o preço, ou baratear a ficha.' },
  sp: { nome: 'Sobra bem, vende pouco', fazer: 'Pôr no alto do cardápio, com foto nova.' },
  pp: { nome: 'Vende pouco, sobra pouco', fazer: 'Mudar a receita ou deixar de oferecer. Quem tira é você.' },
  custo: { nome: 'Falta o custo', fazer: 'Completar a ficha técnica.' },
  vb: { nome: 'Vende e sobra bem', fazer: 'Não mexer. É ele que sustenta a loja.' },
  sem_tipo: { nome: 'Sem comparação', fazer: 'Olhar a conta de cada lugar.' },
};

/** O tipo de um prato que TEM conta. Perder em algum lugar vem antes de tudo, também no grupo que não tem corte. */
export function tipoDoPrato(p: { vendeu: number; media: number; perde: boolean }, corte: Corte | SemCorte): Tipo {
  if (p.perde) return 'preju';
  if ('semCorte' in corte) return 'sem_tipo';
  const vende = p.vendeu >= corte.venda;
  const sobra = p.media >= corte.sobra;
  return vende ? (sobra ? 'vb' : 'vs') : sobra ? 'sp' : 'pp';
}

/** A ordem da lista: o que pede ação primeiro; dentro do tipo, o mais vendido. O empate sai pelo id, para a ordem não mudar a cada leitura (V168). */
export function ordenarPratos<T extends { id: string; tipo: Tipo; vendeu: number }>(pratos: readonly T[]): T[] {
  return [...pratos].sort((a, b) => TIPOS.indexOf(a.tipo) - TIPOS.indexOf(b.tipo) || b.vendeu - a.vendeu || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// ── o preço que eu sugiro ────────────────────────────────────────────────────────────────────────

/** Acima disto, subir o preço de uma vez espanta o cliente: a saída é a ficha. */
export const SUBIDA_MAXIMA = 0.35;

/** O próximo preço a experimentar: terminado em ,90 quando a loja arredonda (a regra da calculadora); senão, o centavo seguinte. */
const proximoPreco = (preco: number, arredonda: boolean): number => (arredonda ? Math.floor((preco + 10) / 100) * 100 + 90 : preco + 1);

/**
 * O menor preço que faz o pior lugar deixar o que o melhor lugar do prato já deixa, sem passar do que o grupo deixa em média: subir mais
 * do que isso seria pedir ao cliente do aplicativo o que o do salão não paga. `null` = já deixa isso, ou precisaria subir demais.
 */
export function sugerirPreco(contaDe: (preco: number) => Conta, preco: number, alvo: number, arredonda: boolean): { preco: number; conta: Conta } | 'demais' | null {
  if (contaDe(preco).sobra >= alvo) return null;
  const teto = preco * (1 + SUBIDA_MAXIMA);
  for (let p = proximoPreco(preco, arredonda); p <= teto; p = proximoPreco(p, arredonda)) {
    const conta = contaDe(p);
    if (conta.sobra >= alvo) return { preco: p, conta };
  }
  return 'demais';
}

/** O que o pior lugar deveria deixar: o menor entre o melhor lugar do prato e a média do grupo. Só vale o que é maior que zero. */
export function alvoDaSobra(melhorSobra: number, corte: Corte | SemCorte): number | null {
  const candidatos = [melhorSobra, 'semCorte' in corte ? 0 : corte.sobra].filter((v) => v > 0);
  return candidatos.length ? Math.min(...candidatos) : null;
}

/** O que volta por mês se vender igual: a diferença de cada um, vezes o que vendeu lá em 30 dias. */
export const ganhoPorMes = (antes: Conta, depois: Conta, vendeu: number): number => Math.round((depois.sobra - antes.sobra) * vendeu);

// ── o reajuste do ano (LP-8) ───────────────────────────────────────────────────────────────────────

/** Um prato entra no reajuste do ano quando o preço não sobe há tantos meses. */
export const MESES_SEM_SUBIR = 12;
const DEGRAU = 50; // centavos

/** O preço com a inflação (em centésimos de por cento: 679 = 6,79%), nos 50 centavos mais perto. Nunca baixa: o que não chega ao degrau fica. */
export function reajustar(preco: number, centesimos: number): number {
  const novo = Math.round((preco * (10_000 + centesimos)) / 10_000 / DEGRAU) * DEGRAU;
  return novo > preco ? novo : preco;
}

/** Meses completos entre dois dias (AAAA-MM-DD): de 06/04 a 05/01 são 8, não 9. */
export function mesesCompletos(de: string, ate: string): number {
  const [a, b] = [de, ate].map((d) => d.split('-').map(Number));
  return (b[0] - a[0]) * 12 + (b[1] - a[1]) - (b[2] < a[2] ? 1 : 0);
}
