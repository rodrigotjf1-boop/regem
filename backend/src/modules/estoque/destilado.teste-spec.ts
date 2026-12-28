import { randomUUID } from 'node:crypto';
import { dvModulo11 } from '../fiscal/chave';

// As peças dos testes do destilado (mig 635). Nada aqui é de verdade: o CNPJ é o dos exemplos, a chave nasce do número pedido.

export const CNPJ_DO_EXEMPLO = '11222333000181';
/** O exemplo oficial da Receita Federal para o CNPJ com letras. */
export const CNPJ_COM_LETRAS = '12ABC34501DE35';

/** Uma chave de 44 posições com o dígito certo. */
export function chaveDeTeste(numero: number, o: { cnpj?: string; modelo?: string } = {}): string {
  const base = `352612${o.cnpj ?? CNPJ_DO_EXEMPLO}${o.modelo ?? '55'}001${String(numero).padStart(9, '0')}1${String(numero * 7).padStart(8, '0').slice(-8)}`;
  return base + String(dvModulo11(base));
}
/** A mesma chave com o último número trocado: o dígito não fecha. */
export const comDigitoErrado = (chave: string): string => chave.slice(0, 43) + String((Number(chave[43]) + 1) % 10);

/** O endereço de uma foto que esta empresa mandou. */
export const fotoDeTeste = (tenantId: string): string => `https://armazem.exemplo/midia/${tenantId}/${randomUUID()}.jpg`;

export interface ProvaDeTeste {
  chave: string;
  fotoLacre: string;
  fotoRotulo: string;
  lote: string;
  pessoas: string[];
}
export const provaDeTeste = (tenantId: string, numero: number, pessoas: string[], o: Partial<ProvaDeTeste> = {}): ProvaDeTeste => ({
  chave: chaveDeTeste(numero), fotoLacre: fotoDeTeste(tenantId), fotoRotulo: fotoDeTeste(tenantId), lote: `L-${numero}`, pessoas, ...o,
});
