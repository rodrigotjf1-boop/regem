import { createHmac, timingSafeEqual } from 'node:crypto';
import { VERSAO_DA_FICHA, type CampoLido } from './ficha';

// LEITOR DE DOCUMENTOS (LD1) — O SELO DO CAMPO LIDO. A leitura não grava nada: a ficha vai à tela, a pessoa confere e manda de
// volta com o papel. O selo é a prova, por campo, de que aquele valor, com aquela página e aquele trecho, saiu da leitura DESTE
// arquivo nesta empresa. Campo sem selo que confere não é recusado: vale como preenchido à mão, sem trecho e sem "lido duas
// vezes" — é o que a trilha e a gaveta mostram.

export interface OndeFoiLido {
  tenantId: string;
  /** O resumo do arquivo que a leitura viu. */
  sha256: string;
  tipo: string;
}
export type CampoSelado = Pick<CampoLido, 'chave' | 'partes' | 'pagina' | 'clausula' | 'trecho' | 'duasVezes' | 'noArquivo'>;

/** A chave dos selos: derivada do segredo do servidor com um rótulo próprio, para uma assinatura daqui não valer em outro lugar. */
function chave(): Buffer | null {
  const s = (process.env.JWT_SECRET ?? '').trim();
  return s ? createHmac('sha256', s).update('regem:leitura-do-papel:v1').digest() : null;
}

const conta = (k: Buffer, onde: OndeFoiLido, c: CampoSelado): Buffer =>
  createHmac('sha256', k)
    .update(
      JSON.stringify([
        onde.tenantId,
        onde.sha256,
        onde.tipo,
        VERSAO_DA_FICHA,
        c.chave,
        // O navegador pode devolver as partes em outra ordem.
        Object.keys(c.partes)
          .sort()
          .map((p) => [p, c.partes[p]]),
        c.pagina,
        c.clausula,
        c.trecho,
        c.duasVezes,
        c.noArquivo,
      ]),
    )
    .digest();

/** O selo do campo que a leitura acabou de dar. `null` sem o segredo do servidor (aí tudo o que voltar vale como digitado). */
export function selar(onde: OndeFoiLido, c: CampoSelado): string | null {
  const k = chave();
  return k ? conta(k, onde, c).toString('base64url') : null;
}

/** O campo que voltou é o mesmo que a leitura deu? */
export function seloConfere(onde: OndeFoiLido, c: CampoSelado, selo: unknown): boolean {
  const k = chave();
  if (!k || typeof selo !== 'string' || !/^[\w-]{20,80}$/.test(selo)) return false;
  const esperado = conta(k, onde, c);
  const veio = Buffer.from(selo, 'base64url');
  return veio.length === esperado.length && timingSafeEqual(veio, esperado);
}
