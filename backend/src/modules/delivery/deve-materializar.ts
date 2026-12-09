import { sql, type SQL } from 'drizzle-orm';
import { pedidoExterno } from '../../db/schema';

// Regra ÚNICA de "este pedido pode virar produção agora?" no EDGE.
//
// Existe porque o processador do edge materializava TODO pedido `novo` a cada 15s —
// inclusive o do totem em DINHEIRO, que é "a pagar no balcão". O cupom do totem diz
// "pague no caixa para ser produzido", e a cozinha começava antes do pagamento.
// O `ingest` da nuvem respeita isso (`naoAutoAceitar`), mas o processador do edge roda
// depois, em outro ciclo, e não sabia da regra.
//
// A configuração "produzir só depois do pagamento" é da loja e vale para o DINHEIRO. O
// pagamento ELETRÔNICO não tem escolha: o pedido de cartão/PIX fica RETIDO enquanto a
// maquininha cobra, e não existe "cobra depois" com maquininha. Antes a regra olhava só
// canal e `pago` — com a loja em "produzir ao aceitar", o retido de cartão ia para a
// cozinha em 15s, com o cliente ainda na frente da maquininha (ver ERR-091).
export type PedidoParaMaterializar = {
  canal?: string | null;
  pago?: boolean | null;
  formaPagamento?: string | null;
  // Pagamento ONLINE do nosso cardápio (mig do Pix) e sinal da encomenda: enquanto esperam, nada de cozinha.
  statusPagamento?: string | null;
  sinalStatus?: string | null;
};

/**
 * A MESMA regra de `deveMaterializar` para o TOTEM "a pagar", escrita para a LEITURA dos processadores (V84; INT-R1-09 da
 * auditoria de Integrações, 28/11/2026). O servidor da loja e o resgate da nuvem pegavam os 50 `novo` mais antigos e só depois
 * pulavam o totem que espera pagamento: com 50 totens a pagar na frente (dinheiro de loja que "produz só depois de pagar", ou
 * o retido de cartão/PIX), o iFood pago atrás deles nunca era aceito. Aqui o totem que não pode ir à cozinha fica FORA da
 * consulta: canal totem, não pago, e (forma não dinheiro — o retido — ou a empresa produz só depois do pagamento). A
 * configuração é a de `DeliveryService.totemAposPagamento` (linha da empresa em `delivery_config`; sem linha = depois de pagar).
 * Quem mudar uma das duas muda a outra — `deve-materializar.spec.ts` confere caso a caso.
 */
export function sqlForaOTotemAPagar(): SQL {
  return sql`not (
    lower(coalesce(${pedidoExterno.canal}, '')) = 'totem'
    and ${pedidoExterno.pago} is not true
    and (
      lower(btrim(coalesce(${pedidoExterno.formaPagamento}, 'dinheiro'))) <> 'dinheiro'
      or coalesce((select dc.totem_producao_apos_pagamento from delivery_config dc
                    where dc.tenant_id = ${pedidoExterno.tenantId} and dc.unidade_id is null limit 1), true)
    )
  )`;
}

/**
 * O pedido que ainda ESPERA O PAGAMENTO ONLINE e nunca foi aceito — o Pix ou o cartão do nosso cardápio, ou o sinal da
 * encomenda — AINDA NÃO CHEGOU À LOJA (pedido do dono, 07/12/2026: o pedido nº 22 aparecia "Em análise" no painel do
 * Delivery, com o som de pedido novo, antes de o Pix cair). É a regra de `deveMaterializar` e de
 * `DeliveryService.aguardandoPagamentoOnline`, escrita para a LEITURA: o painel do Delivery (e o que o Mister lê dele), o aviso
 * de pedido parado e as contagens escondem o pedido até o pagamento entrar. O que vence sem pagar (o prazo do Pix cancela em
 * 10 min, `expirarPixNaoPagos`) também fica de fora: nunca esteve na loja. A hora do aceite (`confirmado_em`, gravada na
 * reserva do aceite) separa o pedido JÁ aceito que espera um Pix NOVO (a forma de pagamento trocada para "Pix agora", o
 * adicional): esse está na loja e continua aparecendo. Verdadeiro = ainda não chegou.
 * `tabela`: o nome ou o apelido de `pedido_externo` na consulta — só texto fixo do código, nunca dado de fora.
 */
export function sqlEsperaOPagamentoOnline(tabela = 'pedido_externo'): SQL {
  if (!/^[a-z_][a-z0-9_]*$/.test(tabela)) throw new Error(`apelido de tabela inválido: ${tabela}`);
  const t = sql.raw(tabela);
  return sql`(${t}.status in ('novo', 'cancelado') and ${t}.confirmado_em is null and ${t}.pago is not true
    and (coalesce(${t}.status_pagamento, '') = 'aguardando' or coalesce(${t}.sinal_status, '') = 'pendente'))`;
}

/**
 * Os canais em que o pagamento online que o pedido espera é do CANAL, não do Regem (INT-R1-70): o Pix automático do Cardápio
 * Web entra `status_pagamento = 'aguardando'` e segue a régua acima (fora do painel, sem aceite), mas quem o confirma, o vence
 * (`abandoned`) e cancela o pedido é o canal. O prazo de 10 minutos do Pix do Regem (`expirarPixNaoPagos`) não vale para eles:
 * cancelar aqui mandaria o "cancel" ao canal de um pedido que o cliente ainda pode pagar lá.
 */
export const CANAIS_COM_O_PAGAMENTO_NO_CANAL = ['cardapio_web'] as const;

export function deveMaterializar(
  pedido: PedidoParaMaterializar,
  totemProduzAposPagamento: boolean,
): boolean {
  // Pix/cartão online (ou o sinal) ainda não pago: espera — quando aprova, a linha desce paga e este ciclo materializa.
  // Antes o servidor da loja aceitava todo pedido "novo" em 15 s, com o cliente ainda pagando (auditoria do KDS, 11/11/2026).
  if (pedido.statusPagamento === 'aguardando' || pedido.sinalStatus === 'pendente') return false;
  const canal = (pedido.canal ?? '').toLowerCase();
  const ehTotemAPagar = canal === 'totem' && pedido.pago !== true;
  if (!ehTotemAPagar) return true;
  // Pedido de totem sem forma gravada é o de dinheiro de antes do retido: segue a loja.
  const forma = (pedido.formaPagamento ?? 'dinheiro').trim().toLowerCase();
  if (forma !== 'dinheiro') return false;
  return !totemProduzAposPagamento;
}
