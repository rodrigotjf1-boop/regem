import { diaDaSemanaDe } from '../../common/horario-da-data';
import type { DiaDoCaixa, SaidaDoCaixa } from '../agenda-obrigacoes/dinheiro-da-agenda';

// O CAIXA DOS PRÓXIMOS DIAS (protótipo `mockups/regem-caixa-e-contratos.html`, CX-1 a CX-9) — o que é cada coisa, a semana e a situação dela.
// Funções puras, em centavos inteiros. A conta dia a dia é a MESMA da agenda de impostos (`caixaDiaADia`), com o horizonte maior: aqui ela só
// se divide em semanas.

export const DIAS_DO_CAIXA = [30, 60, 90] as const;
/** A previsão guardada, o aviso e o "E se…" olham sempre os 90 dias; a tela mostra os que a pessoa escolheu. */
export const HORIZONTE = 90;
/** De quantas semanas sai a média do que entra e do que se compra. */
export const SEMANAS_DA_MEDIA = 8;
/** Com menos que isto de venda, não há média que sirva. */
export const MINIMO_DE_SEMANAS = 4;

// ─── O que sai ─────────────────────────────────────────────────────────────────────────

/**
 * De onde veio cada saída. Conta de verdade é só a lançada (e a da agenda de impostos com o valor certo): o resto é previsão, e a tela diz
 * qual é qual.
 */
export const DE_ONDE = ['lancada', 'recorrente', 'agenda', 'todo_mes', 'contrato', 'costume', 'pedido', 'orcamento', 'caixa'] as const;
export type DeOnde = (typeof DE_ONDE)[number];
export const ROTULO_DE_ONDE: Record<DeOnde, string> = {
  lancada: 'Já em Contas a pagar',
  recorrente: 'Se repetem em Contas a pagar',
  agenda: 'Da agenda de impostos',
  todo_mes: 'Contas de todo mês, pelo último valor',
  contrato: 'Dos contratos da loja',
  costume: 'Compras pelo costume',
  pedido: 'Pedidos que ainda não chegaram',
  orcamento: 'Orçamentos escolhidos na manutenção',
  caixa: 'Gastos do caixa pelo costume',
};

export type SaidaPrevista = SaidaDoCaixa & {
  /** A mesma enquanto a saída existir: é por ela que o "E se…" e a data combinada acham o que mudar. */
  chave: string;
  deOnde: DeOnde;
  /** Ainda não é conta, ou é e o valor é uma estimativa. */
  previsao: boolean;
  lojaId: string | null;
  fornecedorId: string | null;
  /** O dia em que a compra chega, quando a saída é uma compra. */
  entrega: string | null;
  /** O dia de antes, quando a pessoa combinou outro. Na parte que ficou, é o próprio dia dela: já mudou, e não se oferece de novo. */
  mudouDe: string | null;
};
/** Só a conta com o valor dela não é previsão: a lançada, e a da agenda quando a guia ou a folha já disse quanto. */
export const ehPrevisao = (deOnde: DeOnde, estimado: boolean): boolean => estimado || !(deOnde === 'lancada' || deOnde === 'agenda');
/** O que ainda vai ser comprado: é o que se combina com o fornecedor. */
export const ehCompra = (s: Pick<SaidaPrevista, 'deOnde'>): boolean => s.deOnde === 'costume' || s.deOnde === 'pedido';

export type DiaPrevisto = DiaDoCaixa<SaidaPrevista>;

// ─── As semanas ────────────────────────────────────────────────────────────────────────

export type SituacaoDaSemana = 'falta' | 'aperta' | 'folga';
export const situacaoDoSaldo = (menorCentavos: number, minimoCentavos: number): SituacaoDaSemana =>
  menorCentavos < 0 ? 'falta' : menorCentavos < minimoCentavos ? 'aperta' : 'folga';

export type MenorSaldo = { dia: string; centavos: number };
/** O dia mais baixo. No empate, o que vem antes. */
export const menorSaldo = (dias: readonly Pick<DiaPrevisto, 'dia' | 'saldoCentavos'>[]): MenorSaldo => {
  const m = dias.reduce((a, d) => (d.saldoCentavos < a.saldoCentavos ? d : a));
  return { dia: m.dia, centavos: m.saldoCentavos };
};

export type SemanaDoCaixa = {
  /** O primeiro dia dela: hoje, na primeira; a segunda-feira, nas outras. */
  id: string;
  ate: string;
  dias: DiaPrevisto[];
  entraCentavos: number;
  saiCentavos: number;
  menor: MenorSaldo;
  situacao: SituacaoDaSemana;
};

/** De hoje ao domingo, e depois de segunda a domingo. A última acaba no fim da conta. */
export function semanasDoCaixa(dias: readonly DiaPrevisto[], minimoCentavos: number): SemanaDoCaixa[] {
  const semanas: SemanaDoCaixa[] = [];
  let desta: DiaPrevisto[] = [];
  const soma = (f: (d: DiaPrevisto) => number): number => desta.reduce((s, d) => s + f(d), 0);
  dias.forEach((d, i) => {
    desta.push(d);
    if (diaDaSemanaDe(d.dia) !== 0 && i < dias.length - 1) return;
    const menor = menorSaldo(desta);
    semanas.push({
      id: desta[0].dia, ate: d.dia, dias: desta, entraCentavos: soma((x) => x.entraCentavos), saiCentavos: soma((x) => x.saiCentavos), menor,
      situacao: situacaoDoSaldo(menor.centavos, minimoCentavos),
    });
    desta = [];
  });
  return semanas;
}

/**
 * O aperto que se quer resolver: de hoje até o fim da última semana seguida em que falta dinheiro, a partir da primeira. É o pior dia DELE
 * que as saídas mudam: o de outro aperto, lá na frente, se resolve quando chegar perto. Nulo: não falta em semana nenhuma.
 */
export function fimDoAperto(semanas: readonly Pick<SemanaDoCaixa, 'ate' | 'situacao'>[]): string | null {
  const i = semanas.findIndex((s) => s.situacao === 'falta');
  if (i < 0) return null;
  let fim = i;
  while (semanas[fim + 1]?.situacao === 'falta') fim++;
  return semanas[fim].ate;
}

/**
 * O aperto que vale um aviso: o primeiro trecho de semanas seguidas em falta em que, no dia mais baixo, falta pelo menos `aPartirDe`. `desde`
 * é o primeiro dia dele em que a falta chega a esse valor: é até lá que dá tempo de resolver.
 */
export function apertoDeAvisar(semanas: readonly Pick<SemanaDoCaixa, 'dias' | 'situacao'>[], aPartirDeCentavos: number): { desde: string; baixo: MenorSaldo } | null {
  for (let i = 0; i < semanas.length; i++) {
    const trecho: DiaPrevisto[] = [];
    for (; semanas[i]?.situacao === 'falta'; i++) trecho.push(...semanas[i].dias);
    const desde = trecho.find((d) => -d.saldoCentavos >= aPartirDeCentavos)?.dia;
    if (desde) return { desde, baixo: menorSaldo(trecho) };
  }
  return null;
}

// ─── Os ajustes ────────────────────────────────────────────────────────────────────────

export const AVISAR_ANTES = [7, 10, 15] as const;
export const SO_SE_FALTAR = [300_000, 500_000, 1_000_000] as const;
/** O mínimo que o dono quer manter na conta: até R$ 1 milhão. */
export const MAIOR_MINIMO = 100_000_000;

export type AjusteDoCaixa = {
  dias: (typeof DIAS_DO_CAIXA)[number];
  avisarAntes: (typeof AVISAR_ANTES)[number];
  minimoCentavos: number;
  soSeFaltarCentavos: (typeof SO_SE_FALTAR)[number];
  /** Contar as compras que se repetem. Desligado, sai só o que já é conta. */
  costume: boolean;
  perguntarRetirada: boolean;
  avisarJuro: boolean;
  lembrarRegistrato: boolean;
};
export const AJUSTE_DE_FABRICA: AjusteDoCaixa = {
  dias: 90, avisarAntes: 10, minimoCentavos: 300_000, soSeFaltarCentavos: 300_000, costume: true, perguntarRetirada: true, avisarJuro: true, lembrarRegistrato: true,
};
