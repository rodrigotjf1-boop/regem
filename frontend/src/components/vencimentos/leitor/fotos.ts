import { apiLeitor } from '@/lib/api-leitor';
import { FOTO_NAO_ABRIU, medidaReduzida, pareceFoto } from '@/lib/foto-para-mandar';

// LEITOR DE DOCUMENTOS — as fotos das páginas. Cada uma vira um JPG que a leitura enxerga bem e que cabe no envio; mais de uma, o
// servidor junta num PDF só, na ordem, e é esse arquivo que se lê e se guarda.

export type FotoDoPapel = { arquivo: File; url: string };

/** O mesmo limite do servidor. Papel maior do que isso vem em PDF. */
export const MAX_FOTOS = 20;
export const LIMITE_DO_ARQUIVO = 10 * 1024 * 1024;
export const GRANDE_DEMAIS = 'O arquivo passa de 10 MB. Tire a foto de novo ou mande um PDF menor.';

const BOA = { lado: 2400, qualidade: 0.85 };
/** Muitas páginas juntas passariam do limite: aí todas vão menores. */
const MENOR = { lado: 1600, qualidade: 0.7 };
const FOLGA_DO_ENVIO = 9 * 1024 * 1024;

export const ehPdf = (a: { type?: string; name?: string }): boolean => a.type === 'application/pdf' || (!a.type && /\.pdf$/i.test(a.name ?? ''));
export const serveDeFoto = pareceFoto;

async function emJpeg(foto: Blob, { lado, qualidade }: typeof BOA): Promise<File> {
  const url = URL.createObjectURL(foto);
  try {
    const img = new Image();
    await new Promise<void>((ok, falhou) => {
      img.onload = () => ok();
      img.onerror = () => falhou(new Error(FOTO_NAO_ABRIU));
      img.src = url;
    });
    const { largura, altura } = medidaReduzida(img.naturalWidth, img.naturalHeight, lado);
    const tela = document.createElement('canvas');
    tela.width = largura;
    tela.height = altura;
    const ctx = tela.getContext('2d');
    if (!ctx) throw new Error(FOTO_NAO_ABRIU);
    // O PNG transparente ficaria preto.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, largura, altura);
    ctx.drawImage(img, 0, 0, largura, altura);
    const blob = await new Promise<Blob | null>((ok) => tela.toBlob(ok, 'image/jpeg', qualidade));
    if (!blob) throw new Error(FOTO_NAO_ABRIU);
    return new File([blob], 'papel.jpg', { type: 'image/jpeg' });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function novaFoto(arquivo: Blob): Promise<FotoDoPapel> {
  const foto = await emJpeg(arquivo, BOA);
  return { arquivo: foto, url: URL.createObjectURL(foto) };
}

/** As páginas do envio, na ordem. */
export async function paginasParaMandar(fotos: readonly FotoDoPapel[]): Promise<File[]> {
  const paginas = fotos.map((f) => f.arquivo);
  if (paginas.length === 1 || paginas.reduce((n, f) => n + f.size, 0) <= FOLGA_DO_ENVIO) return paginas;
  const menores: File[] = [];
  // Uma por vez: vinte fotos abertas juntas pesam no celular.
  for (const p of paginas) menores.push(await emJpeg(p, MENOR));
  return menores;
}

/** O arquivo que se lê e se guarda: a foto, ou as fotos num PDF só. */
export async function juntarAsFotos(fotos: readonly FotoDoPapel[]): Promise<File> {
  return fotos.length === 1 ? fotos[0].arquivo : apiLeitor.juntar(await paginasParaMandar(fotos));
}
