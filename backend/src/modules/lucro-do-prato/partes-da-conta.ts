import type { TipoDeConsumo } from '../vencimentos/leitor/leitor.regras';

// POR QUE A CONTA MUDOU (LP4). Duas contas lidas pelo leitor de documentos viram as partes da diferença: consumo, reajuste, bandeira e iluminação
// da rua. As partes somam SEMPRE a diferença, no centavo, e o que não dá para separar tem o nome disso: nunca vai para dentro de outra parte.
// Conta que não foi lida não entra: ela não vale zero.

export interface ContaDeConsumo {
  /** O primeiro dia do mês. */
  mes: string;
  dias: number;
  consumo: number;
  /** Nulo: a conta foi lida sem o valor. */
  centavos: number | null;
  /** O valor da bandeira escrito na conta de luz. Nulo: não veio. */
  bandeiraCentavos: number | null;
  /** A cor da bandeira, como a conta escreve. */
  bandeiraCor: string | null;
  /** A iluminação da rua, que a pessoa copia da conta. Nulo: ninguém disse. */
  iluminacaoCentavos: number | null;
}

export type ChaveDaParte = 'reajuste' | 'consumo' | 'bandeira' | 'iluminacao' | 'separar';
export interface ParteDaDiferenca {
  chave: ChaveDaParte;
  centavos: number;
}
/** O que falta para separar o resto: a bandeira ou a iluminação de uma das contas de luz; ou a conta não diz (água e gás cobram por faixa). */
export type FaltaParaSeparar = 'bandeira' | 'iluminacao' | 'faixas' | 'consumo';
export interface PorQueMudou {
  antes: ContaDeConsumo;
  agora: ContaDeConsumo;
  diferencaCentavos: number;
  partes: ParteDaDiferenca[];
  falta: FaltaParaSeparar[];
}

/** O que a conta cobra só pela energia: sem a bandeira e sem a iluminação da rua. Nulo quando falta uma delas. */
export const energiaDe = (c: ContaDeConsumo): number | null =>
  c.centavos === null || c.bandeiraCentavos === null || c.iluminacaoCentavos === null ? null : c.centavos - c.bandeiraCentavos - c.iluminacaoCentavos;

/**
 * As partes da diferença entre duas contas. Nulo: uma delas veio sem o valor, e não há diferença a explicar.
 *
 * Na luz, com a bandeira e a iluminação das duas contas: o consumo é a energia a mais pelo preço de antes, e o reajuste é o que a energia de
 * agora custou acima dele. Na água e no gás o preço muda com a faixa: o consumo sai pelo preço médio de antes, e o resto não dá para separar.
 */
export function porQueMudou(tipo: TipoDeConsumo, antes: ContaDeConsumo, agora: ContaDeConsumo): PorQueMudou | null {
  if (antes.centavos === null || agora.centavos === null) return null;
  const diferencaCentavos = agora.centavos - antes.centavos;
  const partes: ParteDaDiferenca[] = [];
  const falta: FaltaParaSeparar[] = [];
  const por = (chave: ChaveDaParte, centavos: number) => centavos !== 0 && partes.push({ chave, centavos });
  const peloPrecoDeAntes = (base: number): number => Math.round(((agora.consumo - antes.consumo) * base) / antes.consumo);

  if (tipo === 'luz') {
    const [a, b] = [energiaDe(antes), energiaDe(agora)];
    if (antes.bandeiraCentavos !== null && agora.bandeiraCentavos !== null) por('bandeira', agora.bandeiraCentavos - antes.bandeiraCentavos);
    else falta.push('bandeira');
    if (antes.iluminacaoCentavos !== null && agora.iluminacaoCentavos !== null) por('iluminacao', agora.iluminacaoCentavos - antes.iluminacaoCentavos);
    else falta.push('iluminacao');
    if (a !== null && b !== null) {
      if (antes.consumo > 0) {
        const consumo = peloPrecoDeAntes(a);
        por('consumo', consumo);
        por('reajuste', b - a - consumo);
      } else falta.push('consumo');
    }
  } else if (antes.consumo > 0) {
    por('consumo', peloPrecoDeAntes(antes.centavos));
    falta.push('faixas');
  } else falta.push('consumo');

  const resto = diferencaCentavos - partes.reduce((s, p) => s + p.centavos, 0);
  // A maior primeiro. O que não deu para separar fecha a lista.
  partes.sort((x, y) => Math.abs(y.centavos) - Math.abs(x.centavos));
  if (resto !== 0) partes.push({ chave: 'separar', centavos: resto });
  return { antes, agora, diferencaCentavos, partes, falta: resto !== 0 ? falta : [] };
}

/** Quanto o consumo por dia mudou, em %. Nulo: a conta de antes não teve consumo. */
export function mudancaPorDia(antes: Pick<ContaDeConsumo, 'dias' | 'consumo'>, agora: Pick<ContaDeConsumo, 'dias' | 'consumo'>): number | null {
  const base = antes.consumo / antes.dias;
  return base > 0 ? ((agora.consumo / agora.dias) / base - 1) * 100 : null;
}

const mesesAntes = (mes: string, n: number): string => {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 1 - n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
};
/** Com que conta comparar: a do mesmo mês do ano passado; sem ela, a mais nova dos três meses de antes. Mês sem conta não entra. */
export function contaParaComparar(contas: readonly ContaDeConsumo[], mes: string): ContaDeConsumo | null {
  const de = (m: string) => contas.find((c) => c.mes === m);
  return de(mesesAntes(mes, 12)) ?? de(mesesAntes(mes, 1)) ?? de(mesesAntes(mes, 2)) ?? de(mesesAntes(mes, 3)) ?? null;
}

// ─── No radar ────────────────────────────────────────────────────────────────

/**
 * A tarifa branca, numa simulação: que parte do consumo cai em cada horário e quanto o kWh custa nele, contra o preço de hoje. São as hipóteses do
 * desenho, para um jantar que cai no horário caro: o preço de cada distribuidora é outro, e a tela diz.
 */
export const HORARIOS_DA_TARIFA_BRANCA = [
  { nome: 'No horário caro, no começo da noite', parte: 18, preco: 190 },
  { nome: 'No do meio, uma hora antes e uma depois', parte: 12, preco: 125 },
  { nome: 'No barato, no resto do dia e no fim de semana', parte: 70, preco: 83 },
] as const;
export function tarifaBranca(energiaCentavos: number): { hojeCentavos: number; brancaCentavos: number; diferencaCentavos: number } {
  const peso = HORARIOS_DA_TARIFA_BRANCA.reduce((s, h) => s + h.parte * h.preco, 0);
  const brancaCentavos = Math.round((energiaCentavos * peso) / 10_000);
  return { hojeCentavos: energiaCentavos, brancaCentavos, diferencaCentavos: brancaCentavos - energiaCentavos };
}
