import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { HORAS_PEDIDO_EM_ANDAMENTO, PedidoEmAndamentoError, Pessoa, acharAPessoa } from '../dados-da-loja/a-pessoa';
import { apagarPeloMapa } from '../dados-da-loja/apagar-pelo-mapa';
import { linhasDaLimpeza } from '../dados-da-loja/mapa-dos-dados';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * "ESQUECER" (LGPD) — a ÚNICA porta que apaga os dados de um cliente. Vale para o "Excluir conta" do cardápio e para o pedido de dados na
 * tela da loja (Configurações › Dados e câmeras).
 *
 * O QUE SAI é o que o mapa manda (`dados-da-loja/mapa-dos-dados.ts`), numa transação só: o cadastro, os endereços, a conversa, o cashback, os
 * pontos, os avisos, os pedidos não buscados e a decisão sobre a retirada (mig 629) saem; o pedido, a venda, o cartão da cozinha e o caso
 * ficam sem o nome, o telefone, o endereço e o recado. Quem é a pessoa: `dados-da-loja/a-pessoa.ts` (o telefone escrito de qualquer jeito; o
 * nome nunca).
 *
 * FICA, porque a lei manda guardar ou porque não é dado pessoal:
 *   - a NFC-e (`nota_fiscal`: XML autorizado com CPF, nome e endereço do destinatário, chave e protocolo) — é o documento fiscal, de guarda
 *     obrigatória (LGPD art. 16, I). Não é tocada;
 *   - o CPF/CNPJ que o cliente pediu NA NOTA (`documento_cliente`): é a identificação do consumidor que a emissão exige acima do limite da
 *     UF — sem ele, a nota daquela venda não poderia ser emitida de novo (rejeição, contingência). Sem nome e endereço a nota ainda sai
 *     (identificada só pelo documento, presencial);
 *   - a lista de quem pediu para não receber promoção — é ela que garante que a pessoa não recebe mais;
 *   - valores, itens, canal, status e datas do pedido — são o registro da venda (faturamento).
 *
 * PEDIDO EM ANDAMENTO segura a exclusão, e nada muda: a loja precisa do nome, do telefone e do endereço para entregar (execução do
 * contrato). Quem garante: a limpeza dos pedidos vem primeiro e pula o que está em andamento — se um ficou, tudo volta —, e a chave
 * estrangeira `pedido_externo.cliente_id → cliente`: o pedido que chegar ligado ao cadastro no mesmo instante segura o `delete` (23503).
 *
 * SERVIDOR DA LOJA: a limpeza é da nuvem e chega à loja pelo sincronismo de sempre. A janela de espelho do `pedido_externo` corre pelo
 * `updated_at` (a tabela não tem `created_at`), e o `update` daqui carimba o `updated_at` (gatilho da mig 095) — então até o pedido antigo
 * desce de novo, já limpo, e vence a cópia da loja pela "mais nova vence"; o que sai desce pelo `sync_exclusao` (mig 262). Um envio atrasado
 * da loja com a cópia antiga do pedido NÃO desfaz a limpeza: essa cópia ainda aponta para o cadastro apagado, e a nuvem recusa a linha pela
 * chave estrangeira (e recusa o cadastro de volta: "exclusão vence").
 */
export { HORAS_PEDIDO_EM_ANDAMENTO, PedidoEmAndamentoError };

/**
 * Tira os dados do cliente e apaga o cadastro, numa transação. Idempotente: cliente que já não existe devolve zero. Lança
 * `PedidoEmAndamentoError` (e não muda nada) se houver pedido em andamento ligado a ele.
 */
export async function esquecerCliente(
  db: any,
  tenantId: string,
  clienteId: string,
): Promise<{ pedidosAnonimizados: number; clienteApagado: boolean }> {
  return repetirNoImpasse(() =>
    db.transaction(async (tx: any) => {
      const p = await acharAPessoa(tx, tenantId, { clienteId }, { travar: true });
      if (!p) return { pedidosAnonimizados: 0, clienteApagado: false };
      const mudou = await esquecerNaTransacao(tx, p, 'cliente');
      return { pedidosAnonimizados: mudou.pedido_externo ?? 0, clienteApagado: true };
    }),
  );
}

/**
 * A mesma limpeza, na transação de quem chama e com a pessoa já achada e TRAVADA (`acharAPessoa`, `travar: true`). `de`: o que é dela como
 * cliente e, na tela da loja, também a ficha de vaga. Devolve quantas linhas de cada tabela mudaram.
 */
export const esquecerNaTransacao = (tx: any, p: Pessoa, ...de: ('cliente' | 'candidato')[]): Promise<Record<string, number>> =>
  apagarPeloMapa(tx, p, linhasDaLimpeza(...de));
