import { lerEstacoes } from '../../common/fluxo-kds';

// A VIA DE PRODUÇÃO QUE ESPERAVA O KDS E O PEDIDO ANDOU POR OUTRO CAMINHO (pedido do dono, 26/12/2026 — ERR-2021).
//
// Quando a via é adiada na chegada (a retirada "na entrega" com um KDS que imprime, ou "adiar até o KDS"), quem imprime é o KDS,
// na etapa em que ele está armado. O "Pronto" dado no Painel do Delivery ou no PDV › Retirada fechava a etapa dos cartões sem
// ninguém tocar no KDS, e o "Entregar" fechava o cartão pelo gatilho da mig 330: a via nunca saía — na noite de 25/12, 14 das 45
// retiradas ficaram sem ela, com o lanche pronto e a cozinha sem saber de quem era.
//
// Aqui fica só a ESCOLHA: quais KDS armados o cartão ainda ia encontrar. Quem monta e grava é o serviço, com a mesma ficha da etapa.

const ORDEM: Record<string, number> = { recebido: 0, preparo: 1, pronto: 2, entregue: 3 };
const ordem = (etapa: string | null | undefined) => ORDEM[String(etapa ?? '')] ?? -1;

/** Um KDS que imprime ao avançar: a etapa em que ele imprime e se é o de despacho. */
export type KdsQueImprime = { id: string; etapa: string | null; escopo: string | null };

/**
 * Os KDS armados que o cartão ainda ia encontrar até a etapa `ate`, o de despacho primeiro (é a via do pacote).
 *  · `caminho` = a corrente a partir do KDS em que o cartão está (ele e os próximos); null = o cartão sem destino, que aparece em
 *    todas as telas do canal;
 *  · o KDS por onde o cartão já passou não conta: ele imprimiu na passagem, se estava armado;
 *  · no KDS em que o cartão está, só as etapas DEPOIS da situação dele (a que passou já imprimiu); nos seguintes, todas.
 */
export function kdsQueAindaImprimiriam(
  cartao: { status: string; destinoEquipamentoId?: string | null; estacoes?: unknown },
  armados: KdsQueImprime[],
  caminho: string[] | null,
  ate: 'pronto' | 'entregue',
): KdsQueImprime[] {
  const passados = new Set(lerEstacoes(cartao.estacoes).map((e) => e.kds));
  return armados
    .filter((k) => {
      if (passados.has(k.id) || (caminho && !caminho.includes(k.id))) return false;
      const etapa = ordem(k.etapa);
      if (etapa < 0 || etapa > ordem(ate)) return false;
      const aqui = !caminho || k.id === cartao.destinoEquipamentoId;
      return !aqui || etapa > ordem(cartao.status);
    })
    .sort((a, b) => Number(b.escopo === 'despacho') - Number(a.escopo === 'despacho'));
}
