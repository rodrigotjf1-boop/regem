// A referência de uma foto que ESTA empresa enviou: o endereço que o envio de mídia devolve, na nuvem e no servidor da loja. Outro endereço não
// vira prova de nada, nem é aberto pelo servidor (V68).

const ARQUIVO_DE_FOTO = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(jpg|png|webp|gif)$/i;

export function ehFotoDaEmpresa(ref: unknown, tenantId: string): ref is string {
  if (typeof ref !== 'string' || ref.length > 500) return false;
  try {
    const u = new URL(ref);
    if (!['http:', 'https:'].includes(u.protocol) || u.search || u.hash || u.username) return false;
    const partes = u.pathname.split('/');
    return partes[partes.length - 2] === tenantId && ARQUIVO_DE_FOTO.test(partes[partes.length - 1] ?? '');
  } catch {
    return false;
  }
}
