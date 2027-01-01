import { cabecalhosAviso, conferirAviso, lerChave, type CabecalhosAviso } from '../../../dms/integracao-dms';

// A ASSINATURA DO ENVIO (Padrão DMS, §9 e §15.6) — pura. A conta do HMAC é a do pacote comum; aqui só se diz qual é a chave.
//
// O segredo é o da própria ligação, o que o sistema já manda no cabeçalho `DMS-Ligacao` (`dms_lg_regem_<43 letras>_<6 letras>`). As 43 letras são 32 bytes em
// base64url: esses bytes são a chave do HMAC, e `whsec_` + o base64 deles é o mesmo segredo na forma que `cabecalhosAviso` usa.
//
// O Regem guarda só a impressão da ligação, e não o segredo: por isso ele confere com o que veio no mesmo pedido, depois de a ligação ter sido reconhecida.
// O que a assinatura garante é o corpo e a hora: um pedido mexido no caminho, ou guardado e mandado de novo mais tarde, não entra.

const FORMA = /^dms_lg_[a-z]+_([A-Za-z0-9_-]{43})_[A-Za-z0-9_-]{6}$/;

/** O segredo da ligação na forma `whsec_`. Nulo: não é uma ligação. */
export function segredoDaLigacao(ligacao: unknown): string | null {
  if (typeof ligacao !== 'string' || !lerChave(ligacao)) return null;
  const m = FORMA.exec(ligacao);
  return m ? `whsec_${Buffer.from(m[1], 'base64url').toString('base64')}` : null;
}

/** Os três cabeçalhos do envio. Quem manda faz esta mesma conta; aqui ela serve às provas e ao contrato. */
export function assinarEnvio(ligacao: string, numero: string, corpo: string, agora?: Date): CabecalhosAviso {
  const segredo = segredoDaLigacao(ligacao);
  if (!segredo) throw new TypeError('A ligação não tem a forma dms_lg_.');
  return cabecalhosAviso(segredo, numero, corpo, agora);
}

const um = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** A assinatura confere com o corpo como ele chegou, e tem no máximo 5 minutos? */
export function envioAssinado(ligacao: unknown, cabecalhos: Record<string, unknown>, corpo: Buffer | string | undefined, agora: Date): boolean {
  const segredo = segredoDaLigacao(ligacao);
  if (!segredo || corpo === undefined) return false;
  return conferirAviso(
    segredo,
    { 'webhook-id': um(cabecalhos['webhook-id']), 'webhook-timestamp': um(cabecalhos['webhook-timestamp']), 'webhook-signature': um(cabecalhos['webhook-signature']) },
    typeof corpo === 'string' ? corpo : corpo.toString('utf8'),
    agora,
  );
}
