// A BOLINHA E O NOME DA CONVERSA (26/12/2026): o nome do WhatsApp é o que a pessoa escreveu no perfil dela — só emoji, letras
// enfeitadas, ou um caractere que não se vê. Cortar o primeiro "caractere" partia o emoji em dois e a lista mostrava "�".

/** O que o Unicode conta como letra ou símbolo e não aparece na tela (espaços de enfeite do coreano e do braile). */
const NAO_SE_VE = /[\p{C}\p{Z}\u115F\u1160\u2800\u3164\uFFA0\uFE0E\uFE0F]/gu;

/** O nome, quando há nele algo que se veja; senão, vazio (a tela mostra o telefone). */
export function nomeVisivel(nome: string | null | undefined): string {
  const n = String(nome ?? '').trim();
  return n.replace(NAO_SE_VE, '') ? n : '';
}

/** A letra da bolinha: a primeira letra ou número do nome; sem nenhuma, o primeiro emoji inteiro; sem nome, o telefone; senão, "?". */
export function inicialDoNome(nome: string | null | undefined, telefone?: string | null): string {
  const n = nomeVisivel(nome) || String(telefone ?? '').trim();
  const visivel = n.replace(NAO_SE_VE, '');
  const letra = /[\p{L}\p{N}]/u.exec(visivel)?.[0] ?? [...visivel][0] ?? '?';
  return letra.toUpperCase();
}
