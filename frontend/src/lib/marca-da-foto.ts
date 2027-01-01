// A IMPRESSÃO DA IMAGEM (fase OL1, OL-11; mig 654): 256 bits que a tela tira da foto da tarefa antes de fechar. Com ela, a mesma foto gravada de
// novo pelo celular, com outro tamanho, ainda é a mesma. Quem compara é o servidor (`backend/src/common/foto-repetida.ts`), na nuvem e na loja sem
// internet. A foto não sai daqui: só os 64 números vão juntos.
//
// A imagem em cinza, com 17 colunas e 16 linhas; cada ponto comparado com o vizinho da direita. A diferença pequena não conta: numa foto lisa ou
// escura, quem decidiria o bit seria o ruído da câmera.
// Sem importações: o `check:padrao-por-foto` transpila este arquivo sozinho.

const COLUNAS = 17;
const LINHAS = 16;
/** Cada ponto é a média de um quadrado de 8 × 8: a foto maior e a menor chegam ao mesmo valor. */
const LADO = 8;
export const LARGURA_DA_AMOSTRA = COLUNAS * LADO;
export const ALTURA_DA_AMOSTRA = LINHAS * LADO;
/** De 255. */
const DIFERENCA_MINIMA = 3;

/** `pixels`: vermelho, verde, azul e transparência, da esquerda para a direita, na medida da amostra. */
export function impressaoDosPixels(pixels: ArrayLike<number>): string {
  const cinza = (coluna: number, linha: number): number => {
    let soma = 0;
    for (let y = 0; y < LADO; y++)
      for (let x = 0; x < LADO; x++) {
        const i = ((linha * LADO + y) * LARGURA_DA_AMOSTRA + coluna * LADO + x) * 4;
        soma += pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114;
      }
    return soma / (LADO * LADO);
  };
  let hex = '';
  for (let linha = 0; linha < LINHAS; linha++) {
    const valores = Array.from({ length: COLUNAS }, (_, c) => cinza(c, linha));
    for (let c = 0; c < COLUNAS - 1; c += 4) {
      const bits = [0, 1, 2, 3].reduce((n, k) => n | (valores[c + k] - valores[c + k + 1] > DIFERENCA_MINIMA ? 8 >> k : 0), 0);
      hex += bits.toString(16);
    }
  }
  return hex;
}

/** Nula quando o navegador não abre a foto: a tarefa segue, e a conferência fica só com a impressão do arquivo. */
export async function impressaoDaImagem(arquivo: Blob): Promise<string | null> {
  try {
    const imagem = await createImageBitmap(arquivo);
    const tela = document.createElement('canvas');
    tela.width = LARGURA_DA_AMOSTRA;
    tela.height = ALTURA_DA_AMOSTRA;
    const c = tela.getContext('2d', { willReadFrequently: true });
    if (!c || !imagem.width || !imagem.height) return null;
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    c.drawImage(imagem, 0, 0, LARGURA_DA_AMOSTRA, ALTURA_DA_AMOSTRA);
    imagem.close?.();
    return impressaoDosPixels(c.getImageData(0, 0, LARGURA_DA_AMOSTRA, ALTURA_DA_AMOSTRA).data);
  } catch {
    return null;
  }
}

/** O que vai junto de cada foto da tarefa quando a empresa confere a repetida. */
export interface MarcaDaFoto {
  foto: string;
  arquivo: string;
  imagem: string | null;
}
