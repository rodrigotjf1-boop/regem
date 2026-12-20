// O ANEXO QUE DESCE COMO BLOB (o recibo e o comprovante da conta do dia — contratação, frente 3, fase 8). O servidor exige a
// sessão (ou o código do link): um `<a href>` não leva nenhum dos dois, então a tela lê o arquivo e o entrega ao navegador
// por um endereço local. O `baixar-arquivo.ts` é outro caso: a planilha que a API devolve em base64.

/** O nome que o servidor deu ao arquivo (`attachment; filename="…"`); nulo quando o cabeçalho não chega à tela. */
export function nomeDoAnexo(cabecalho: string | null): string | null {
  const m = /filename="([^"]+)"/.exec(cabecalho ?? '');
  return m ? m[1] : null;
}

/** Entrega o arquivo ao navegador (o endereço local some depois de o download começar). */
export function baixarAnexo(blob: Blob, nome: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = nome;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** "recibo-19-01-2027.pdf" — o nome do recibo pelo dia do turno ("2027-01-19" ou "ter., 19/01/2027"), como o servidor dá. */
export function nomeDoRecibo(dia: string | null | undefined): string {
  const s = String(dia ?? '');
  const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(s);
  const br = /(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  if (iso) return `recibo-${iso[3]}-${iso[2]}-${iso[1]}.pdf`;
  return br ? `recibo-${br[1]}-${br[2]}-${br[3]}.pdf` : 'recibo.pdf';
}
