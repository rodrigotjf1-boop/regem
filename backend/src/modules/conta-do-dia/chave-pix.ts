import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { decifrar } from '../../common/cifra-segredo';
import { pixMascarado } from '../admissao/mascaras';
import { linhas, type ContaLida } from './conta-lida';
import { CHAVE_NAO_ABRE, CHAVE_NAO_CONFERIDA, chaveRecusada, semChavePix } from './textos-da-conta';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CHAVE PIX DA ADMISSÃO, só mascarada (frente 3 da contratação, fase 8; CLT, art. 464: o pagamento vai para a pessoa). A chave
// aberta não sai desta função: a tela, o recibo, o lançamento e o histórico levam a máscara; log e auditoria, nem ela.

const log = new Logger('ContaDoDiaPix');

export interface ChaveDoPagamento {
  /** "ana***@***.com"; nulo sem chave (ou com a que não abre). */
  mascara: string | null;
  /** Por que não dá para lançar; nulo = dá. */
  recusa: string | null;
  /** O aviso que não trava (a chave ainda não conferida). */
  aviso: string | null;
}

export async function lerChavePix(exec: any, c: Pick<ContaLida, 'tenantId' | 'colaboradorId' | 'admissaoId' | 'nome' | 'sexo'>): Promise<ChaveDoPagamento> {
  const [x] = linhas(
    await exec.execute(sql`
      select dp.pix_tipo, dp.pix_chave_cifrada,
             (select a.pix_conferencia from admissao a where a.id = ${c.admissaoId}::uuid and a.tenant_id = dp.tenant_id) as conferencia
        from colaborador_dados_pessoais dp
       where dp.colaborador_id = ${c.colaboradorId}::uuid and dp.tenant_id = ${c.tenantId}::uuid`),
  );
  if (!x?.pix_chave_cifrada) return { mascara: null, recusa: semChavePix(c.nome, c.sexo), aviso: null };
  let mascara: string | null;
  try {
    mascara = pixMascarado(x.pix_tipo, decifrar(String(x.pix_chave_cifrada)));
  } catch {
    log.warn(`a chave Pix guardada da admissão ${c.admissaoId ?? '(sem admissão)'} não abriu.`);
    return { mascara: null, recusa: CHAVE_NAO_ABRE, aviso: null };
  }
  if (!mascara) return { mascara: null, recusa: semChavePix(c.nome, c.sexo), aviso: null };
  if (x.conferencia === 'recusado') return { mascara, recusa: chaveRecusada(c.nome, c.sexo), aviso: null };
  return { mascara, recusa: null, aviso: x.conferencia === 'ok' ? null : CHAVE_NAO_CONFERIDA };
}
