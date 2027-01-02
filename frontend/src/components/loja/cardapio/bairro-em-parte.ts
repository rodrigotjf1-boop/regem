import { numeroDoWhatsapp } from '@/lib/endereco-do-caso';

// O BAIRRO QUE A LOJA ATENDE SÓ EM PARTE (o dono, 02/01/2027). A loja escreve isso no nome do bairro ("Ramos (Parcial Consultar area)"),
// e o cliente escolhia, pagava e só depois a equipe via que a rua ficava fora. O servidor reconhece a marca e manda `soEmParte` com o nome
// limpo; aqui o cliente lê o aviso antes de pagar e tem o caminho para confirmar. Regra pura, sem React.

export type BairroDoMenu = { id: string; nome: string; taxa: number; soEmParte?: boolean; nomeCurto?: string };

/** O bairro como o cliente lê: sem a marca do cadastro no nome. */
export const comNomeCurto = <B extends BairroDoMenu>(b: B): B => (b.soEmParte && b.nomeCurto ? { ...b, nome: b.nomeCurto } : b);

/** Na lista: "Ramos (só uma parte)". */
export const bairroNaLista = (b: BairroDoMenu): string => (b.soEmParte ? `${b.nome} (só uma parte)` : b.nome);

export const AVISO_EM_PARTE = 'Confirme o seu endereço com a loja antes de pagar.';
export const tituloEmParte = (b: BairroDoMenu): string => `Entregamos só em parte de ${b.nome}`;

/** A conversa com a loja já com a pergunta escrita. Sem o WhatsApp da loja: null (o aviso fica sem o botão). */
export function linkParaConfirmar(whatsapp: unknown, b: BairroDoMenu, rua: unknown, numero: unknown): string | null {
  const fone = numeroDoWhatsapp(whatsapp == null ? '' : String(whatsapp));
  if (!fone) return null;
  const endereco = [rua, numero].map((v) => String(v ?? '').trim()).filter(Boolean).join(', ');
  const texto = endereco ? `Oi! Vocês entregam neste endereço? ${endereco}, ${b.nome}` : `Oi! Moro em ${b.nome}. Vocês entregam no meu endereço?`;
  return `https://wa.me/${fone}?text=${encodeURIComponent(texto)}`;
}
