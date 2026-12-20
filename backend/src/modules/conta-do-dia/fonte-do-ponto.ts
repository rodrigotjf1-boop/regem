import { Logger } from '@nestjs/common';
import type { CartaoDoDia, FonteDoDia, PontoOficialLeitura } from '../../common/ponto-oficial-leitura';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DE ONDE VÊM AS BATIDAS DO DIA (frente 3 da contratação, fase 8). O ÚNICO lugar da conta do dia que fala com o ponto oficial, e
// só pelo contrato (`common/ponto-oficial-leitura.ts`): nunca pelas tabelas `secullum_*`. Cada dia é de uma fonte só — a Secullum
// ou o ponto do Regem — pela mesma regra do fechamento do ponto.
//
// A leitura que falha é "não li" (V37): a fonte nula ou o cartão `nao_lido`. Nunca vira "sem batida", e o dia que é da Secullum
// nunca é calculado pelas marcações do Regem. Sem rede: o contrato só lê o banco. Chamado FORA da transação da conta (o contrato
// usa a conexão dele — V136).

const log = new Logger('ContaDoDiaPonto');
const NAO_LIDO: CartaoDoDia = { situacao: 'nao_lido', lidoEm: null, batidas: [], horas: null };
const motivo = (e: any) => String(e?.code ?? e?.message ?? e).slice(0, 200);

/** A fonte do dia do turno na loja; nulo = não deu para ler. */
export async function fonteDoDiaDaConta(ponto: PontoOficialLeitura, tenantId: string, unidadeId: string, dia: string): Promise<FonteDoDia | null> {
  try {
    return await ponto.fonteDoDia(tenantId, unidadeId, dia);
  } catch (e) {
    log.warn(`a fonte do ponto do dia não foi lida (a conta espera): ${motivo(e)}`);
    return null;
  }
}

/** O cartão tratado do dia pela Secullum; a falha = `nao_lido`. */
export async function cartaoDoDiaDaConta(ponto: PontoOficialLeitura, tenantId: string, colaboradorId: string, dia: string): Promise<CartaoDoDia> {
  try {
    return await ponto.cartaoDoDia(tenantId, colaboradorId, dia);
  } catch (e) {
    log.warn(`o cartão do dia não foi lido na Secullum (a conta espera): ${motivo(e)}`);
    return NAO_LIDO;
  }
}

/** A pessoa NÃO está na Secullum: só com a lista lida e o CPF fora dela. A falha ou a lista nunca lida = falso ("não li"). */
export async function foraDaSecullum(ponto: PontoOficialLeitura, tenantId: string, unidadeId: string, cpf: string | null): Promise<boolean> {
  const doc = String(cpf ?? '').replace(/\D/g, '');
  if (doc.length !== 11) return false;
  try {
    const r = await ponto.funcionarioNaSecullum(tenantId, unidadeId, doc);
    return r.existe === false && r.lidoEm !== null;
  } catch (e) {
    log.warn(`a lista de pessoas da Secullum não foi lida: ${motivo(e)}`);
    return false;
  }
}

/** O que se leu do ponto do dia, antes da transação da conta. */
export type LeituraDoPonto =
  | { fonte: null }
  | { fonte: 'regem' }
  | { fonte: 'secullum'; cartao: CartaoDoDia; fora: boolean };

export async function lerPontoDoDia(
  ponto: PontoOficialLeitura,
  c: { tenantId: string; unidadeId: string; colaboradorId: string; lojaDaPessoa: string | null; cpf: string | null; data: string },
): Promise<LeituraDoPonto> {
  const fonte = await fonteDoDiaDaConta(ponto, c.tenantId, c.unidadeId, c.data);
  if (fonte !== 'secullum') return { fonte };
  // O cartão se acha pela loja do CADASTRO da pessoa: se ela não é a do turno, o cartão lido não é o deste turno.
  if (c.lojaDaPessoa !== c.unidadeId) return { fonte, cartao: NAO_LIDO, fora: false };
  const cartao = await cartaoDoDiaDaConta(ponto, c.tenantId, c.colaboradorId, c.data);
  const fora = cartao.situacao === 'nao_lido' && (await foraDaSecullum(ponto, c.tenantId, c.unidadeId, c.cpf));
  return { fonte, cartao, fora };
}
