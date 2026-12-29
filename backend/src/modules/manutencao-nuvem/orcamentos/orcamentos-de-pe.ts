import { registrosQueValem } from '../../manutencao/manutencao-contas';
import { type AparelhoLido, lerAparelhos, lerRegistros, lerServicos, type RegistroLido, type ServicoLido } from '../../manutencao/manutencao-dados';
import { contar } from '../../manutencao/manutencao-tela';
import { type Executor, naoAchei } from '../../manutencao/manutencao.comum';
import { historiaDe, type HistoriaDoAparelho, lerAnotacoes, lerPedidosTerminados } from '../consertos/consertos.leitura';
import { acharAparelho, acharServico, type LojaNaNuvem } from '../manutencao-nuvem.comum';
import { lerOrcamentos, type OrcamentoLido } from './orcamentos.leitura';
import { aindaVale, type Feito, oQueDoAparelho, oQueDoServico } from './orcamentos.regras';

// O ORÇAMENTO COM O QUE SE ORÇA: o serviço da agenda ou o aparelho, e se ele ainda está de pé. A gaveta, a porta que manda, "O que pede você", o
// aviso e o Mister leem daqui, e por isso nunca discordam sobre qual orçamento ainda vale.

/** O que se orça: um serviço da agenda, ou o conserto de um aparelho. */
export interface DeQue {
  que: 'servico' | 'aparelho';
  id: string;
  nome: string;
  loja: LojaNaNuvem;
  emUso: boolean;
  /** As vezes em que foi feito: é o que encerra o orçamento. */
  feitos: Feito[];
  /** O que a empresa lê, até alguém mudar. */
  oQue: string;
  /** Até quando: a data da agenda, enquanto ela não chegou. */
  ate: string | null;
  /** Quem fez a última vez, e quem costuma fazer. */
  fez: string | null;
  costuma: string | null;
}

export interface OrcamentoDePe {
  o: OrcamentoLido;
  de: DeQue;
  /** Aberto, e ninguém anotou o serviço feito depois do pedido. */
  vale: boolean;
}

/** Anotações por serviço: só importam as do dia do pedido em diante, que são as mais novas. */
const ANOTACOES = 40;

export function deServico(servico: ServicoLido, registros: readonly RegistroLido[], loja: LojaNaNuvem): DeQue {
  const feitos = registrosQueValem(registros)
    .filter((r) => r.tipo === 'feito')
    .sort((a, b) => b.dia.localeCompare(a.dia) || b.em - a.em);
  const { proxima } = contar(servico, registros, loja, null).estado;
  return {
    que: 'servico',
    id: servico.id,
    nome: servico.nome,
    loja,
    emUso: servico.emUso && servico.aparelhoEmUso,
    feitos: feitos.map(({ dia, em }) => ({ dia, em })),
    oQue: oQueDoServico(servico),
    ate: proxima && proxima > loja.hoje ? proxima : null,
    fez: servico.empresa ? (feitos[0]?.quemFez ?? null) : null,
    costuma: servico.empresa ? servico.empresaNome : null,
  };
}

export const deAparelho = (aparelho: AparelhoLido, historia: HistoriaDoAparelho, loja: LojaNaNuvem): DeQue => ({
  que: 'aparelho',
  id: aparelho.id,
  nome: aparelho.nome,
  loja,
  emUso: aparelho.emUso,
  feitos: historia.consertos.map(({ dia, em }) => ({ dia, em })),
  oQue: oQueDoAparelho(aparelho),
  ate: null,
  fez: null,
  costuma: null,
});

/** Um só, pelo id, também o que está fora de uso. `travar` segura a linha do serviço, ou a do aparelho, até o fim da transação. */
export async function lerDeQue(
  ex: Executor,
  tenantId: string,
  lojas: readonly LojaNaNuvem[],
  d: { servicoId?: string | null; aparelhoId?: string | null },
  travar = false,
): Promise<DeQue> {
  if (d.servicoId) {
    const { servico, loja } = await acharServico(ex, tenantId, lojas, d.servicoId, travar);
    return deServico(servico, (await lerRegistros(ex, tenantId, [servico.id], ANOTACOES, false)).get(servico.id) ?? [], loja);
  }
  const { aparelho, loja } = await acharAparelho(ex, tenantId, lojas, String(d.aparelhoId), travar);
  const anotacoes = (await lerAnotacoes(ex, tenantId, [aparelho.id])).get(aparelho.id) ?? [];
  return deAparelho(aparelho, historiaDe(anotacoes, await lerPedidosTerminados(ex, tenantId, [aparelho.id]), loja.relogio), loja);
}

const comOQueVale = (o: OrcamentoLido, de: DeQue): OrcamentoDePe => ({ o, de, vale: aindaVale(o, de.feitos, de.loja.relogio) });

export const naoAcheiOOrcamento = () => naoAchei('Orçamento não encontrado.', 'ORCAMENTO_NAO_ENCONTRADO');

/** O orçamento, se é de uma das lojas que a pessoa vê. `travar` = até o fim da transação. */
export async function acharOrcamento(ex: Executor, tenantId: string, lojas: readonly LojaNaNuvem[], id: string, travar = false): Promise<OrcamentoDePe> {
  const [o] = await lerOrcamentos(ex, tenantId, lojas.map((l) => l.id), { id, travar });
  if (!o) throw naoAcheiOOrcamento();
  return comOQueVale(o, await lerDeQue(ex, tenantId, lojas, o));
}

/** Os que ainda valem nestas lojas, do serviço e do aparelho em uso, na ordem em que foram pedidos. */
export async function lerOrcamentosDePe(ex: Executor, tenantId: string, lojas: readonly LojaNaNuvem[]): Promise<OrcamentoDePe[]> {
  const ids = lojas.map((l) => l.id);
  const abertos = (await lerOrcamentos(ex, tenantId, ids, { abertos: true })).sort((a, b) => a.criadoEm - b.criadoEm);
  if (!abertos.length) return [];
  const loja = (id: string) => lojas.find((l) => l.id === id)!;
  const de = new Map<string, DeQue>();

  const comServico = new Set(abertos.flatMap((o) => o.servicoId ?? []));
  if (comServico.size) {
    const servicos = (await lerServicos(ex, tenantId, ids)).filter((s) => comServico.has(s.id));
    const registros = await lerRegistros(ex, tenantId, servicos.map((s) => s.id), ANOTACOES, false);
    for (const s of servicos) de.set(s.id, deServico(s, registros.get(s.id) ?? [], loja(s.lojaId)));
  }
  const comAparelho = new Set(abertos.flatMap((o) => o.aparelhoId ?? []));
  if (comAparelho.size) {
    const aparelhos = (await lerAparelhos(ex, tenantId, ids)).filter((a) => a.emUso && comAparelho.has(a.id));
    const doAparelho = aparelhos.map((a) => a.id);
    const anotacoes = await lerAnotacoes(ex, tenantId, doAparelho);
    const terminados = await lerPedidosTerminados(ex, tenantId, doAparelho);
    for (const a of aparelhos) {
      const onde = loja(a.lojaId);
      de.set(a.id, deAparelho(a, historiaDe(anotacoes.get(a.id) ?? [], terminados.filter((p) => p.aparelhoId === a.id), onde.relogio), onde));
    }
  }
  return abertos.flatMap((o) => {
    const d = de.get(String(o.servicoId ?? o.aparelhoId));
    const comEle = d && comOQueVale(o, d);
    return comEle?.vale ? [comEle] : [];
  });
}
