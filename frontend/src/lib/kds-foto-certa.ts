// A FOTO CERTA NA TELA DA COZINHA (OL-10; mig 654): o aviso "Foto certa: Vitrine" traz o endereço da foto no `ref`, e a foto só abre no toque. Sem
// internet, o texto do aviso basta: ele já diz o que conferir. O servidor da loja que ainda não conhece este aviso não manda o `ref`, e ele aparece
// como os outros, com o "Ciente".
// Sem importações: o `check:padrao-por-foto` compara o começo do `ref` com o do servidor (`backend/src/modules/kds/alerta-kds.ts`).
export const FOTO_CERTA = 'foto-certa:';

/** O endereço da foto deste aviso; nulo = não é um aviso com foto. */
export function fotoDoAviso(ref: unknown): string | null {
  if (typeof ref !== 'string' || !ref.startsWith(FOTO_CERTA)) return null;
  try {
    const u = new URL(ref.slice(FOTO_CERTA.length));
    return ['http:', 'https:'].includes(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}
