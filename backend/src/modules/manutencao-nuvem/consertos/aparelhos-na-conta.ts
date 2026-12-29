import type { AparelhoLido } from '../../manutencao/manutencao-dados';
import { ditoDe } from '../../manutencao/manutencao-tela';
import type { AparelhoDito } from '../../manutencao/manutencao-textos';
import type { Executor } from '../../manutencao/manutencao.comum';
import { lerCasosAbertos } from '../luz/casos.leitura';
import type { LojaNaNuvem } from '../manutencao-nuvem.comum';
import { lerOrcamentos, type OrcamentoLido } from '../orcamentos/orcamentos.leitura';
import { aindaVale, type OrcamentoDeAgora, orcamentoDeAgora } from '../orcamentos/orcamentos.regras';
import { type AnotacaoLida, historiaDe, type HistoriaDoAparelho, lerAnotacoes, lerPedidosTerminados, lerVezesForaNoMes, type PedidoTerminado } from './consertos.leitura';
import { type ContaDaTroca, contaDaTroca, inicioDosDoisAnos, type PorqueRepete, repeteDefeito, type SituacaoNaNuvem, situacaoNaNuvem } from './conta-da-troca';

/** Um aparelho com a história dele e a conta feita: é o que a lista, a ficha, "O que pede você", o aviso e o Mister leem. */
export interface AparelhoNaConta {
  aparelho: AparelhoLido;
  loja: LojaNaNuvem;
  /** A garantia e o que falta na ficha, como a M1 os vê. */
  dito: AparelhoDito;
  historia: HistoriaDoAparelho;
  /** O orçamento aberto que ainda vale. */
  orcamento: OrcamentoLido | null;
  agora: OrcamentoDeAgora | null;
  conta: ContaDaTroca;
  /** Quantas vezes saiu da faixa de temperatura neste mês. */
  fora: number;
  repete: PorqueRepete | null;
  situacao: SituacaoNaNuvem;
  /** A conta chegou ao limite da loja, e ninguém decidiu ainda (ou passou do que era quando decidiu). */
  pergunta: boolean;
  /** O caso da queda de luz que ainda corre. */
  casoId: string | null;
}

/**
 * A decisão ainda responde à conta de agora? "Vou consertar" vale até a conta passar do que era. "Vou trocar" vale até alguém anotar outro
 * conserto: um orçamento a mais, com o novo a caminho, não faz a pergunta voltar.
 */
export function decisaoResponde(h: Pick<HistoriaDoAparelho, 'decisao' | 'consertos'>, conta: Pick<ContaDaTroca, 'pct'>): boolean {
  const d = h.decisao;
  if (!d) return false;
  if ((conta.pct ?? 0) <= d.pct) return true;
  return d.decisao === 'trocar' && !h.consertos.some((c) => c.em > d.em);
}

/** O que se leu de um aparelho, com a conta feita. `orcamentos` e `terminados` podem trazer os dos outros: só os dele contam. */
export function naConta(x: {
  aparelho: AparelhoLido;
  loja: LojaNaNuvem;
  anotacoes: readonly AnotacaoLida[];
  terminados: readonly PedidoTerminado[];
  orcamentos: readonly OrcamentoLido[];
  fora: number;
  casoId: string | null;
}): AparelhoNaConta {
  const { aparelho, loja } = x;
  const historia = historiaDe(x.anotacoes, x.terminados.filter((p) => p.aparelhoId === aparelho.id), loja.relogio);
  const orcamento = x.orcamentos.find((o) => o.aparelhoId === aparelho.id && aindaVale(o, historia.consertos, loja.relogio)) ?? null;
  const agora = orcamentoDeAgora(orcamento, loja.relogio);
  const conta = contaDaTroca(historia.consertos, agora, historia.novo, loja.nuvem.limitePct, loja.hoje);
  const repete = repeteDefeito(conta, x.fora);
  const dito = ditoDe(aparelho, loja.hoje);
  return {
    aparelho,
    loja,
    dito,
    historia,
    orcamento,
    agora,
    conta,
    fora: x.fora,
    repete,
    situacao: situacaoNaNuvem(dito.situacao, repete),
    pergunta: conta.chegou && !decisaoResponde(historia, conta),
    casoId: x.casoId,
  };
}

/** `tudo`: a história inteira de cada um (a ficha). Sem isso, só os dois anos da conta (a lista e os avisos). */
export async function lerNaConta(
  ex: Executor,
  tenantId: string,
  lojas: readonly LojaNaNuvem[],
  aparelhos: readonly AparelhoLido[],
  agora: number,
  tudo = false,
): Promise<AparelhoNaConta[]> {
  if (!aparelhos.length) return [];
  const ids = aparelhos.map((a) => a.id);
  const maisAntigo = lojas.map((l) => l.relogio.instante(inicioDosDoisAnos(l.hoje), '00:00')).reduce((a, b) => Math.min(a, b), agora);
  const anotacoes = await lerAnotacoes(ex, tenantId, ids);
  const terminados = await lerPedidosTerminados(ex, tenantId, ids, tudo ? null : maisAntigo);
  const orcamentos = await lerOrcamentos(ex, tenantId, lojas.map((l) => l.id), { aparelhos: ids, abertos: true });
  const fora = await lerVezesForaNoMes(ex, tenantId, lojas, aparelhos, agora);
  const casos = await lerCasosAbertos(ex, tenantId, ids);
  return aparelhos.map((aparelho) =>
    naConta({
      aparelho,
      loja: lojas.find((l) => l.id === aparelho.lojaId)!,
      anotacoes: anotacoes.get(aparelho.id) ?? [],
      terminados,
      orcamentos,
      fora: fora.get(aparelho.id) ?? 0,
      casoId: casos.get(aparelho.id) ?? null,
    }),
  );
}
