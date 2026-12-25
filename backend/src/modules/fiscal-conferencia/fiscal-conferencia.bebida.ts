// "A BEBIDA EM JANEIRO" (FR-9) — a bebida que perde, em 01/01/2027, o desconto do PIS e da Cofins no Simples. Funções puras.
//
// Até 2026, o contador separa a venda da bebida fria (o fabricante já pagou o PIS e a Cofins) e a loja não paga de novo. Em
// 01/01/2027 a separação acaba (LC 214/2025, art. 542). A conta daqui é a parte do DAS que volta a ser paga nessa venda: a venda do
// mês × a alíquota efetiva da loja × 15,50%. É só uma CONTA, para a conversa com o contador: nunca vira proposta de preço.
//
// A venda vem pronta do relatório de produtos (`RelatoriosService.rankingProdutos`): o total daqui é o de lá, produto por produto.
import { somarDias } from '../../common/data';
import { diaCurto } from '../../common/horario-da-data';
import { deInteiro, dividirHalfEven, paraInteiro, PARTE_CBS_E_IBS } from '../fiscal/ibscbs-simples';
import { fontesPorId } from './fiscal-conferencia.regras';
import { mesEscrito } from './fiscal-conferencia.textos';

/** O dia em que a separação do PIS e da Cofins acaba. */
export const INICIO_DA_REGRA_DA_BEBIDA = '2027-01-01';

export type SituacaoDaBebida = 'perde' | 'perguntar' | 'nao_tinha';

/**
 * A bebida pelo NCM: o refrigerante, o energético e o isotônico (2202) e a cerveja (2203) perdem o desconto. A água (2201) vai como
 * pergunta ao contador: a mineral natural não está na lista da lei, outras podem estar. O vinho e o destilado (2204 a 2208) nunca
 * tiveram. Fora disso, não é bebida.
 */
export function situacaoDaBebida(ncm: string | null | undefined): SituacaoDaBebida | null {
  const d = String(ncm ?? '').replace(/\D/g, '');
  if (/^220[23]/.test(d)) return 'perde';
  if (/^2201/.test(d)) return 'perguntar';
  return /^220[4-8]/.test(d) ? 'nao_tinha' : null;
}

const ROTULOS: Record<SituacaoDaBebida, string> = {
  perde: 'Perde o desconto', perguntar: 'Perguntar ao contador', nao_tinha: 'Não tinha',
};
const ORDEM: Record<SituacaoDaBebida, number> = { perde: 0, perguntar: 1, nao_tinha: 2 };

/** O mês até ontem; no dia 1º, o mês anterior inteiro. A resposta sempre diz qual foi. */
export function periodoDaVenda(hoje: string): { inicio: string; fim: string; texto: string } {
  const fim = somarDias(hoje, -1);
  const inicio = `${fim.slice(0, 8)}01`;
  return { inicio, fim, texto: inicio === fim ? `em ${diaCurto(fim)}` : `de ${inicio.slice(8, 10)} a ${diaCurto(fim)}` };
}

/** O imposto que a venda volta a pagar, em centavos: venda × efetiva ÷ 100 × 15,50%. Tudo em inteiros. */
export function impostoAMais(vendaCentavos: number, efetiva: string): number {
  // efetiva com 4 casas (× 10^4), em % (÷ 100) e a parte em % × 100 (÷ 10^4) → 10^10.
  return Number(dividirHalfEven(BigInt(vendaCentavos) * paraInteiro(efetiva, 4) * PARTE_CBS_E_IBS, 10_000_000_000n));
}

/** A venda de um grupo de lojas com a mesma alíquota (ou sem ela). */
export type VendaDoGrupo = {
  lojas: { id: string; nome: string }[];
  /** A alíquota efetiva do mês, em %. `null` = a loja ainda não tem a conta. */
  efetiva: string | null;
  /** O que o relatório de produtos devolve: o produto e o faturamento, em reais. */
  itens: { produtoId: string | null; faturamento: number | null }[];
};

export type ProdutoDaBebida = { id: string; nome: string; categoria: string | null; ncm: string | null };

const PORCENTO = `${deInteiro(PARTE_CBS_E_IBS, 2).replace('.', ',')}%`.replace('0%', '%');

/** A lista das bebidas vendidas, com a venda e o imposto a mais de cada uma, e os totais das que perdem. */
export function contaDaBebida(produtos: ProdutoDaBebida[], grupos: VendaDoGrupo[], hoje: string) {
  const porId = new Map(produtos.map((p) => [p.id, p]));
  const venda = new Map<string, { centavos: number; imposto: number }>();
  const semAliquota = new Set<string>();
  let perdemCentavos = 0;
  let impostoCentavos = 0;

  for (const g of grupos) {
    let doGrupo = 0;
    for (const i of g.itens) {
      const p = i.produtoId ? porId.get(i.produtoId) : undefined;
      const situacao = p && situacaoDaBebida(p.ncm);
      if (!p || !situacao) continue;
      const centavos = Math.round(Number(i.faturamento ?? 0) * 100);
      const antes = venda.get(p.id) ?? { centavos: 0, imposto: 0 };
      const imposto = situacao === 'perde' && g.efetiva ? impostoAMais(centavos, g.efetiva) : 0;
      venda.set(p.id, { centavos: antes.centavos + centavos, imposto: antes.imposto + imposto });
      if (situacao === 'perde') doGrupo += centavos;
    }
    perdemCentavos += doGrupo;
    // O total é a conta sobre a soma, não a soma dos arredondados de cada produto.
    if (g.efetiva) impostoCentavos += impostoAMais(doGrupo, g.efetiva);
    else if (doGrupo) for (const l of g.lojas) semAliquota.add(l.nome);
  }

  const semConta = [...semAliquota].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const itens = [...venda]
    .map(([id, v]) => {
      const p = porId.get(id)!;
      const situacao = situacaoDaBebida(p.ncm)!;
      return {
        id, nome: p.nome, categoria: p.categoria, ncm: String(p.ncm ?? '').replace(/\D/g, ''),
        situacao, rotulo: ROTULOS[situacao], vendaCentavos: v.centavos,
        impostoCentavos: situacao === 'perde' && !semConta.length ? v.imposto : null,
      };
    })
    .sort(
      (a, b) => ORDEM[a.situacao] - ORDEM[b.situacao] || b.vendaCentavos - a.vendaCentavos ||
        (a.nome < b.nome ? -1 : a.nome > b.nome ? 1 : a.id < b.id ? -1 : 1),
    );
  const jaVale = hoje >= INICIO_DA_REGRA_DA_BEBIDA;
  const periodo = periodoDaVenda(hoje);

  return {
    desde: INICIO_DA_REGRA_DA_BEBIDA,
    jaVale,
    titulo: 'A bebida em janeiro',
    texto: `Refrigerante, energético e cerveja ${jaVale ? 'perderam' : 'perdem'}, em 01/01${jaVale ? '/2027' : ''}, o desconto do PIS e da Cofins no Simples.`,
    fontes: fontesPorId(['AE-125']),
    periodo,
    perdem: {
      produtos: itens.filter((i) => i.situacao === 'perde').length,
      vendaCentavos: perdemCentavos,
      /** `null` quando uma loja com venda ainda não tem a alíquota do mês (`semAliquota`). */
      impostoCentavos: semConta.length ? null : impostoCentavos,
    },
    /** As lojas que venderam e ainda não têm a alíquota do Simples do mês. */
    semAliquota: semConta,
    conta: semConta.length
      ? `Falta a alíquota do Simples deste mês em ${semConta.join(', ')}: sem ela, não há a conta do imposto.`
      : `${PORCENTO} do DAS dessa venda. É uma conta aproximada; o contador confirma.`,
    itens,
    nota: {
      texto:
        'A água mineral, o vinho e o destilado não estão na lista da lei. O último DAS com a separação é o de dezembro, pago em ' +
        '20/01/2027. O ICMS já pago continua separado.',
      fontes: fontesPorId(['AE-189', 'AE-308']),
    },
    /** A pergunta pronta para o contador. */
    pergunta:
      `Em janeiro, a bebida perde a separação do PIS e da Cofins. Segue a venda de ${mesEscrito(periodo.fim)} por produto. O que muda ` +
      'no nosso DAS, e o que ainda se separa de ICMS? E a água, entra?',
  };
}
