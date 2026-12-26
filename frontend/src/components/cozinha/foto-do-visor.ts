import { medidaReduzida, QUALIDADE_DA_FOTO } from '@/lib/foto-para-mandar';

/** O navegador não abriu a foto: quem mede escreve o número. */
export const NAO_ABRI_A_FOTO = 'Não consegui abrir esta foto. Tire outra, ou escreva o que o visor marca.';

/**
 * A FOTO DO VISOR antes de subir. A do celular pesa vários megas, e quem está na frente da geladeira não espera: vai um JPG com o lado
 * maior reduzido, como a foto da conversa (`components/whatsapp/mandar-foto.tsx`).
 */
export async function fotoReduzida(arquivo: File): Promise<File> {
  const endereco = URL.createObjectURL(arquivo);
  try {
    const img = await new Promise<HTMLImageElement>((ok, falhou) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => falhou(new Error(NAO_ABRI_A_FOTO));
      i.src = endereco;
    });
    const tela = document.createElement('canvas');
    const c = tela.getContext('2d');
    if (!c || !img.naturalWidth || !img.naturalHeight) throw new Error(NAO_ABRI_A_FOTO);
    const { largura, altura } = medidaReduzida(img.naturalWidth, img.naturalHeight);
    tela.width = largura;
    tela.height = altura;
    // O PNG com transparência viraria preto no JPG.
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, largura, altura);
    c.drawImage(img, 0, 0, largura, altura);
    const jpg = await new Promise<Blob | null>((ok) => tela.toBlob(ok, 'image/jpeg', QUALIDADE_DA_FOTO));
    if (!jpg) throw new Error(NAO_ABRI_A_FOTO);
    return new File([jpg], 'visor.jpg', { type: 'image/jpeg' });
  } finally {
    URL.revokeObjectURL(endereco);
  }
}
