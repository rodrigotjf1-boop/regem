import { api } from '@/lib/api';

// Gestão do catálogo › o totem (GoGeM), TT-3 e TT-10 do protótipo `regem-catalogo-totem-tv.html`: depois de gravar no
// Regem (a pausa do canal 'gogem', o nome, a descrição ou o preço), a tela publica no totem na hora. A gravação já foi
// feita: o que der errado aqui NÃO desfaz nada — vira "guardado no Regem" com o motivo e o "Tentar de novo" (o GoGeM lê o
// Regem a cada 5 min). Nunca lança.

export type PublicacaoNoTotem = { publicado: boolean; frase: string; semConexao: boolean };

export async function publicarNoTotemDaTela(produtoIds: string[]): Promise<PublicacaoNoTotem> {
  try {
    const r = await api.publicarNoTotem(produtoIds);
    if (r && typeof r.publicado === 'boolean' && typeof r.frase === 'string' && r.frase.trim())
      return { publicado: r.publicado, frase: r.frase, semConexao: r.semConexao === true };
    return { publicado: false, frase: 'Guardado no Regem. A resposta do servidor veio incompleta; o totem pega na próxima leitura, em até 5 min.', semConexao: false };
  } catch (e) {
    const motivo = e instanceof Error && e.message ? ` (${e.message})` : '';
    return { publicado: false, frase: `Guardado no Regem, mas não deu para publicar agora${motivo}. O totem pega na próxima leitura, em até 5 min.`, semConexao: false };
  }
}

/** "às 14:05" — a hora do PC da loja, para a célula dizer quando publicou ou guardou. */
export const horaDaPublicacao = () => new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
