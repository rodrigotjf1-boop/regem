import { somarDias } from '../../common/data';
import { diaDaSemanaDe } from '../../common/horario-da-data';
import { diasEntre } from '../../common/regras-escala';
import { caixaDiaADia, type SaldoComEntradas } from '../agenda-obrigacoes/dinheiro-da-agenda';
import { normalizarNome } from '../contas-a-pagar/quem-recebe';
import { anteciparAoBanco, pascoa, semBanco } from '../perfil-cliente/calendario-regra';
import { ehCompra, fimDoAperto, menorSaldo, semanasDoCaixa, type DiaPrevisto, type MenorSaldo, type SaidaPrevista, type SemanaDoCaixa } from './caixa.regras';
import { custoDoDinheiro, type TaxasDoDinheiro } from './credito';
import type { OQueEntra } from './entradas-do-caixa';
import { comMudancas, type Mudanca } from './saidas-do-caixa';

// "E SE…" (CX-6) — o caixa refeito com cada saída: mudar o dia de uma compra, tirar metade da retirada depois, antecipar o cartão e, só para
// comparar, o limite do banco. Funções puras, em centavos inteiros. Aqui nada se muda, se pede nem se antecipa: só se faz a conta.

/** Um saldo que se conhece: o do extrato de uma conta, com as lojas que recebem nela, ou o que a pessoa digitou, da empresa inteira. */
export type SaldoDoCaixa = { lojas: readonly string[] | null; centavos: number; em: string };
export type BaseDoCaixa = {
  hoje: string;
  ate: string;
  saldos: readonly SaldoDoCaixa[];
  entra: OQueEntra;
  saidas: readonly SaidaPrevista[];
  minimoCentavos: number;
};
/** O dinheiro do cartão que vem antes, e os dias em que ele deixa de cair. */
export type Antecipacao = { dia: string; centavos: number; custoCentavos: number; volta: ReadonlyMap<string, number> };
export type Previsao = { dias: DiaPrevisto[]; semanas: SemanaDoCaixa[]; menor: MenorSaldo };

/** A conta inteira, como está ou com as mudanças. */
export function prever(b: BaseDoCaixa, o: { mudancas?: readonly Mudanca[]; antecipa?: Antecipacao | null } = {}): Previsao {
  const contas: SaldoComEntradas[] = b.saldos.map((s) => ({
    saldoCentavos: s.centavos, saldoEm: s.em, entradas: (dia) => (b.entra.get(dia) ?? []).reduce((t, p) => t + (!s.lojas || s.lojas.includes(p.lojaId) ? p.centavos : 0), 0),
  }));
  const a = o.antecipa;
  if (a) contas.push({ saldoCentavos: 0, saldoEm: somarDias(b.hoje, -1), entradas: (dia) => (dia === a.dia ? a.centavos - a.custoCentavos : 0) - (a.volta.get(dia) ?? 0) });
  const { dias } = caixaDiaADia({ hoje: b.hoje, ate: b.ate, contas, saidas: comMudancas(b.saidas, o.mudancas ?? []), entraNoDia: true, todosOsDias: true });
  return { dias, semanas: semanasDoCaixa(dias, b.minimoCentavos), menor: menorSaldo(dias) };
}

export const CHAVES_DO_ESE = ['compra-1', 'compra-2', 'retirada', 'juntas', 'cartao', 'limite'] as const;
export type ChaveDoEse = (typeof CHAVES_DO_ESE)[number];
/** Uma saída que muda de dia, com o que a tela e a data combinada precisam saber dela. */
export type MudancaDoEse = Mudanca & { alvo: SaidaPrevista };
export type OpcaoDoEse = {
  chave: ChaveDoEse;
  mudancas: MudancaDoEse[];
  antecipa: Antecipacao | null;
  /** Nulo: custa, e falta a taxa da semana para dizer quanto. */
  custoCentavos: number | null;
  /** O dia mais baixo do aperto, com ela. No limite do banco, o mesmo: ele só cobre. */
  pior: MenorSaldo;
  resolve: boolean;
};
export type OQueResolve = { fim: string; baixo: MenorSaldo; opcoes: OpcaoDoEse[] };

/** Na Quarta de Cinzas o banco só abre ao meio-dia, e o cartão pode cair à tarde: não serve de dia novo para um pagamento. */
export const ehCinzas = (dia: string): boolean => somarDias(pascoa(Number(dia.slice(0, 4))), -46) === dia;
const ehRetirada = (s: SaidaPrevista): boolean => /\b(retiradas?|pro ?labore|socios?)\b/.test(normalizarNome(s.nome));

/** Quantos dias antes do pior dia uma compra ainda ajuda, e até quantos depois dele ela pode ir. */
const DIAS_ANTES = 5;
const DIAS_DEPOIS = 6;
const RETIRADA_VAI_PARA = [14, 21, 28] as const;
/** Antecipa-se de mil em mil reais. */
const DE_MIL_EM_MIL = 100_000;

/** Nulo: não falta dinheiro em dia nenhum, e não há o que resolver. */
export function oQueResolve(b: BaseDoCaixa, antes: Previsao, taxas: TaxasDoDinheiro): OQueResolve | null {
  const fim = fimDoAperto(antes.semanas);
  if (!fim) return null;
  const noAperto = (p: Previsao): MenorSaldo => menorSaldo(p.dias.filter((d) => d.dia <= fim));
  const baixo = noAperto(antes);
  const jaFaltava = new Set(antes.dias.filter((d) => d.saldoCentavos < 0).map((d) => d.dia));
  const com = (o: { mudancas?: readonly Mudanca[]; antecipa?: Antecipacao }): Pick<OpcaoDoEse, 'pior' | 'resolve'> => {
    const p = prever(b, o);
    const pior = noAperto(p);
    return { pior, resolve: pior.centavos >= 0 && !p.dias.some((d) => d.saldoCentavos < 0 && !jaFaltava.has(d.dia)) };
  };
  const maiores = (L: readonly SaidaPrevista[]): SaidaPrevista[] => [...L].sort((x, y) => y.centavos - x.centavos || (x.dia > y.dia ? -1 : 1));
  /** O primeiro dia que resolve; se nenhum resolve, o que deixa o pior dia menos ruim. Se nem isso melhora, não é uma saída. */
  const mudando = (chave: ChaveDoEse, alvo: SaidaPrevista | undefined, centavos: number, dias: readonly string[]): OpcaoDoEse[] => {
    if (!alvo) return [];
    const feitas = dias.map((para): OpcaoDoEse => ({ chave, mudancas: [{ chave: alvo.chave, para, centavos, alvo }], antecipa: null, custoCentavos: 0, ...com({ mudancas: [{ chave: alvo.chave, para, centavos }] }) }));
    const melhor = feitas.find((f) => f.resolve) ?? feitas.reduce<OpcaoDoEse | null>((m, f) => (!m || f.pior.centavos > m.pior.centavos ? f : m), null);
    return melhor && melhor.pior.centavos > baixo.centavos ? [melhor] : [];
  };

  const compras = maiores(b.saidas.filter((s) => ehCompra(s) && !s.mudouDe && s.dia > b.hoje && s.dia <= baixo.dia && s.dia >= somarDias(baixo.dia, -DIAS_ANTES)));
  const daCompra = (chave: ChaveDoEse, alvo: SaidaPrevista | undefined): OpcaoDoEse[] => {
    const dias: string[] = [];
    if (alvo) for (let d = somarDias(alvo.dia, 1); d <= somarDias(baixo.dia, DIAS_DEPOIS) && d <= b.ate; d = somarDias(d, 1)) if (diaDaSemanaDe(d) !== 0 && !semBanco(d) && !ehCinzas(d)) dias.push(d);
    return mudando(chave, alvo, alvo?.centavos ?? 0, dias);
  };
  const compra1 = daCompra('compra-1', compras[0]);
  const compra2 = compra1.some((c) => c.resolve) ? [] : daCompra('compra-2', compras[1]);
  const [retirada] = maiores(b.saidas.filter((s) => ehRetirada(s) && !s.paga && !s.mudouDe && s.dia >= b.hoje && s.dia <= baixo.dia));
  const daRetirada = mudando('retirada', retirada, Math.floor((retirada?.centavos ?? 0) / 2), RETIRADA_VAI_PARA.map((n) => somarDias(retirada?.dia ?? b.hoje, n)).filter((d) => d <= b.ate));

  const [uma, outra] = [...compra1, ...daRetirada, ...compra2];
  const asDuas = uma && outra ? [...uma.mudancas, ...outra.mudancas] : null;
  const cartao = comCartao(b, baixo, taxas.antecipar);
  const opcoes: OpcaoDoEse[] = [
    ...compra1, ...compra2, ...daRetirada,
    ...(asDuas ? [{ chave: 'juntas' as const, mudancas: asDuas, antecipa: null, custoCentavos: 0, ...com({ mudancas: asDuas }) }] : []),
    ...(cartao ? [{ chave: 'cartao' as const, mudancas: [], antecipa: cartao, custoCentavos: taxas.antecipar === undefined ? null : cartao.custoCentavos, ...com({ antecipa: cartao }) }] : []),
    { chave: 'limite', mudancas: [], antecipa: null, custoCentavos: doLimite(antes.dias.filter((d) => d.dia <= fim), taxas.especial), pior: baixo, resolve: false },
  ];
  return { fim, baixo, opcoes: opcoes.map((o, i) => ({ o, i })).sort((x, y) => (pesa(x.o) === pesa(y.o) ? x.i - y.i : pesa(x.o) - pesa(y.o))).map(({ o }) => o) };
}
/** Do mais barato ao mais caro. O que não se sabe quanto custa vai para o fim. */
const pesa = (o: OpcaoDoEse): number => o.custoCentavos ?? Infinity;

/** O juro do limite, um dia de cada vez, enquanto o saldo está no vermelho. */
function doLimite(dias: readonly DiaPrevisto[], taxa: number | undefined): number | null {
  if (taxa === undefined) return null;
  return dias.reduce((s, d) => s + (d.saldoCentavos < 0 ? custoDoDinheiro(-d.saldoCentavos, 1, taxa) : 0), 0);
}

/**
 * Antecipar só o que cobre a falta, no último dia de banco antes dela: as vendas no cartão feitas até aquele dia, que cairiam depois. Vem
 * primeiro a que cairia mais cedo, que é a mais barata. Nulo: não há venda no cartão que ajude.
 */
function comCartao(b: BaseDoCaixa, baixo: MenorSaldo, taxa = 0): Antecipacao | null {
  const dia = anteciparAoBanco(baixo.dia);
  if (dia < b.hoje) return null;
  const cairiam = [...b.entra].filter(([cai]) => cai > baixo.dia).sort(([x], [y]) => (x < y ? -1 : 1))
    .map(([cai, partes]) => ({ cai, centavos: partes.reduce((s, p) => s + (p.cartao && !p.debito && p.venda <= dia ? p.centavos : 0), 0) })).filter((x) => x.centavos > 0);
  const total = cairiam.reduce((s, x) => s + x.centavos, 0);
  if (!total) return null;
  const pegando = (centavos: number): Antecipacao => {
    const volta = new Map<string, number>();
    let [resta, custo] = [centavos, 0];
    for (const x of cairiam) {
      const parte = Math.min(resta, x.centavos);
      if (!parte) break;
      volta.set(x.cai, parte);
      custo += custoDoDinheiro(parte, diasEntre(dia, x.cai), taxa);
      resta -= parte;
    }
    return { dia, centavos, custoCentavos: custo, volta };
  };
  const falta = -baixo.centavos;
  let a = pegando(Math.min(total, Math.ceil(falta / DE_MIL_EM_MIL) * DE_MIL_EM_MIL));
  while (a.centavos < total && a.centavos - a.custoCentavos < falta) a = pegando(Math.min(total, a.centavos + DE_MIL_EM_MIL));
  return a;
}
