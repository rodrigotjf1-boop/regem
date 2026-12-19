import { cifrar, decifrar } from '../../common/cifra-segredo';

// A CREDENCIAL DA SECULLUM GUARDADA (mig 588; D-AG-83). O e-mail e a senha do usuário da integração e o token ficam CIFRADOS pela
// chave de segredos da NUVEM (`cifra-segredo`, AES-256-GCM): a senha nunca volta para a tela, nem para o log, nem para resposta
// nenhuma. O cifrado leva a EMPRESA dentro (LIC-350): a credencial de uma empresa copiada para a linha de outra não abre.

export class CredencialQueNaoAbre extends Error {
  constructor() {
    super('A credencial guardada da Secullum não abre neste servidor.');
    this.name = 'CredencialQueNaoAbre';
  }
}

export function cifrarCredencial(tenantId: string, usuario: string, senha: string): string {
  return cifrar(JSON.stringify({ t: tenantId, u: usuario, s: senha }));
}

export function abrirCredencial(tenantId: string, cifrada: string): { usuario: string; senha: string } {
  let j: { t?: unknown; u?: unknown; s?: unknown };
  try {
    j = JSON.parse(decifrar(cifrada));
  } catch {
    throw new CredencialQueNaoAbre();
  }
  if (j?.t !== tenantId || typeof j.u !== 'string' || typeof j.s !== 'string') throw new CredencialQueNaoAbre();
  return { usuario: j.u, senha: j.s };
}

export function cifrarToken(tenantId: string, token: string): string {
  return cifrar(JSON.stringify({ t: tenantId, k: token }));
}

/** O token guardado, ou nulo se não abre ou é de outra empresa (aí se entra de novo). */
export function abrirToken(tenantId: string, cifrado: string | null): string | null {
  if (!cifrado) return null;
  try {
    const j = JSON.parse(decifrar(cifrado));
    return j?.t === tenantId && typeof j.k === 'string' && j.k ? j.k : null;
  } catch {
    return null;
  }
}
