import { empresaEContador, lerAdvogado, mensagemPronta, type MensagemPronta } from '../governo/governo.comum';
import type { Caso, Nomes } from './caso';
import type { Executor } from './fiscalizacao.comum';
import { recadoParaQuemResponde } from './fiscalizacao.frases';

// QUEM RESPONDE ao órgão: o advogado e a contabilidade que a empresa já cadastrou (Vencimentos › Certidões e Financeiro). Nenhum outro cadastro nasce aqui.
// O recado fica pronto, e quem manda é a pessoa: o Regem não escreve sozinho para o advogado de ninguém.

export interface QuemResponde extends Nomes {
  whatsapp: { advogado: string | null; contadora: string | null };
}

export async function lerQuemResponde(ex: Executor, tenantId: string): Promise<QuemResponde> {
  const advogado = await lerAdvogado(ex, tenantId);
  const { contador } = await empresaEContador(ex, tenantId);
  return { advogado: advogado?.escritorio ?? null, contadora: contador?.nome ?? null, whatsapp: { advogado: advogado?.whatsapp ?? null, contadora: contador?.whatsapp ?? null } };
}

/** O recado pronto para quem responde este papel. Nulo quando quem responde é a própria loja, ou quando não há o que mandar. */
export function recadoPronto(c: Caso, q: QuemResponde): MensagemPronta | null {
  if (c.papel !== 'papel' || c.responde === 'loja' || c.entregueDia || c.encerradoDia) return null;
  const quem = c.responde;
  return mensagemPronta(quem === 'advogado' ? 'advogado' : 'contador', q[quem], q.whatsapp[quem], recadoParaQuemResponde(c));
}
