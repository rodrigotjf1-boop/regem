import { conflito, recusa } from './comum';
import { noMinuto, RITMO_PADRAO, viagem } from './contas';
import type { LojaLida, NaLista } from './lista.service';

// AS RÉGUAS QUE A TELA E A CONVERSA DIVIDEM (EF1 e EF4) — sem banco e sem rede. Moram fora dos serviços porque a avaliação do Mister também as usa, e dela não
// se pode alcançar quem chama a corrida, mexe no pedido ou move dinheiro: as listas de "nada paga" seguem as importações até o fim.

/** O pedido que nunca vai com o de fora, com o motivo que a pessoa lê. A mesma régua no preço, no pedido do gerente, no chamado e no "Esperar". */
export function motivoDeNaoChamar(n: NaLista): void {
  const { pedido: p, pronto } = n;
  if (n.situacao === 'chamada') throw conflito('Já tem um entregador de fora com este pedido.', 'JA_TEM_CORRIDA');
  if (pronto.receber) throw conflito('O cliente paga na porta. Este pedido só vai com os da casa.', 'A_RECEBER');
  if (pronto.deFora) throw conflito('Pedido de outro aplicativo não vai com o entregador de fora.', 'PEDIDO_DE_FORA');
  if (p.entregador) throw conflito(`O pedido já está com ${p.entregador.nome ?? 'um entregador da casa'}.`, 'JA_TEM_QUEM_LEVA');
  if (n.situacao === 'casa' && n.daCasa?.ok) throw conflito('Um entregador da casa chega a tempo neste pedido.', 'TEM_DA_CASA');
  if (n.falta === 'hora') throw conflito('Este pedido não tem hora prometida. Informe o tempo de entrega em Delivery › Configurações.', 'SEM_HORA');
  if (n.falta === 'distancia' || !n.ponto) throw conflito('O endereço deste pedido não foi achado no mapa.', 'SEM_PONTO');
  if (n.faltaDado.length) throw recusa(`Para um de fora levar, falta ${n.faltaDado.join(', ')}.`, 'FALTA_DADO', { falta: n.faltaDado });
}

/** O minuto em que esta pessoa da casa entrega este pedido. Nulo: não dá para saber. A mesma conta no "Esperar" da tela e no do Mister. */
export function quandoEntrega(l: Pick<LojaLida, 'ritmo'>, n: NaLista, e: LojaLida['pessoas'][number], agora: Date): number | null {
  if (n.daCasa?.quem === e.id) return n.daCasa.chega;
  return e.volta != null && n.pronto.km != null ? Math.max(noMinuto(agora), e.volta) + viagem(n.pronto.km, l.ritmo ?? RITMO_PADRAO) : null;
}
