import { BadRequestException, ConflictException } from '@nestjs/common';
import { fraseDosAtrasados, servidoresAtrasados } from '../../common/servidores-da-empresa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O VÍNCULO do cadastro do colaborador (`colaborador.vinculo`, enum `tipo_vinculo`) e as regras da frente 2 da contratação
// (protótipo da contratação intermitente, aba Admissão, linhas 2334–2340; plano CI-2 e CI-9):
//  - `intermitente` é novo (mig 582) e só grava com os servidores das lojas na versão que conhece o valor do enum — senão a
//    linha não desce à loja (o enum do servidor antigo não tem o valor);
//  - `diarista` sai do cadastro novo: para a contabilidade da loja, a empresa não pode contratar diarista. Quem já está como
//    diarista fica como está (salvar de novo com o mesmo valor passa);
//  - quem já é CLT não vira intermitente (CI-2): mudar o contrato pede o acordo do empregado e não pode prejudicar ele (CLT,
//    art. 468). O caminho ao contrário existe: o intermitente passa a CLT por termo aditivo (CI-9).
// Todo caminho que grava o vínculo passa por aqui: o criar e o editar de Cadastros › Colaboradores e o "Contratar" da
// admissão (que cria o colaborador pelo `criarNaTransacao`).

/** A versão do servidor da loja que traz a mig 582 (o valor `intermitente` do enum `tipo_vinculo`). */
export const VERSAO_MINIMA_INTERMITENTE = '1.30.22';

export const VINCULOS_DO_CADASTRO = ['clt', 'intermitente', 'horista', 'diarista', 'pj', 'autonomo'] as const;

export const MSG_DIARISTA =
  'Diarista saiu do cadastro novo: para a contabilidade da loja, a empresa não pode contratar diarista. Escolha CLT, intermitente, horista, prestador de serviço ou autônomo.';

export const MSG_CLT_NAO_VIRA_INTERMITENTE =
  'Quem já é CLT na empresa não vira intermitente (CI-2): mudar o contrato pede o acordo do empregado e não pode prejudicar ele (CLT, art. 468). O caminho ao contrário existe: o intermitente passa a CLT por termo aditivo.';

/**
 * A regra pura da troca de vínculo. `antes` = o gravado (null no criar); `depois` = o pedido (undefined = não muda).
 * Devolve o motivo da recusa ou null. Não confere os servidores (isso lê o banco — `conferirVinculo`).
 */
export function recusaDoVinculo(
  antes: string | null,
  depois: string | undefined,
): { status: 400 | 409; mensagem: string } | null {
  if (depois === undefined || depois === antes) return null;
  if (depois === 'diarista') return { status: 400, mensagem: MSG_DIARISTA };
  if (antes === 'clt' && depois === 'intermitente') return { status: 409, mensagem: MSG_CLT_NAO_VIRA_INTERMITENTE };
  return null;
}

/** A frase do 409 do intermitente com o servidor da loja atrasado. */
export function msgIntermitenteAtrasado(atrasados: Parameters<typeof fraseDosAtrasados>[0]): string {
  return `O vínculo intermitente precisa do servidor da loja atualizado: ${fraseDosAtrasados(atrasados, VERSAO_MINIMA_INTERMITENTE)}.`;
}

/**
 * Confere a troca de vínculo antes da gravação: a regra pura e, quando o vínculo PASSA a ser intermitente, os servidores das
 * lojas da empresa. `conn` = a conexão de quem chama (o `tx` dentro de uma transação — V136). Lança 400/409 com o motivo.
 */
export async function conferirVinculo(
  conn: any,
  tenantId: string,
  antes: string | null,
  depois: string | undefined,
): Promise<void> {
  const recusa = recusaDoVinculo(antes, depois);
  if (recusa) {
    throw recusa.status === 400 ? new BadRequestException(recusa.mensagem) : new ConflictException(recusa.mensagem);
  }
  if (depois === 'intermitente' && antes !== 'intermitente') {
    const atrasados = await servidoresAtrasados(conn, tenantId, VERSAO_MINIMA_INTERMITENTE);
    if (atrasados.length) throw new ConflictException(msgIntermitenteAtrasado(atrasados));
  }
}
