import type { ApiError } from '@/lib/api';
import type { BotaoDaLoja, DialogosDaLoja, FazerNaLoja, LinhaDaLoja, LojaNaTela } from '@/lib/saude-loja';

/** O alto da parte e o corpo da gaveta: para um deles volta o cursor quando o botão que abriu o diálogo sai com a gravação. */
export const TITULO_DA_LOJA = 'saude-loja-titulo';
export const CORPO_DO_ITEM = 'saude-item-corpo';

/** O que todo diálogo da loja recebe. `alvo`: a ação, a nomeação, o texto ou "moedor/<pessoa>", conforme o que o botão faz. */
export interface PropsNaLoja {
  l: LojaNaTela;
  d: DialogosDaLoja;
  alvo: string | null;
  linha: LinhaDaLoja | null;
  voltarPara: string;
  aoFechar: () => void;
  /** Sem a loja na resposta, a tela lê de novo. `aviso`: o que não deu no mesmo toque. */
  aoGravar: (r: { feito: string; loja?: LojaNaTela }, aviso?: string) => void;
  /** Verdadeiro: o que se via não vale mais, e a tela já cuidou disso. */
  aoErro: (e: ApiError) => boolean;
}

/** O botão que só leva a outra tela do Regem. */
const PARA: Partial<Record<FazerNaLoja, (alvo: string | null) => string | null>> = {
  abrir_papel: (id) => id && `/vencimentos?papel=${encodeURIComponent(id)}`,
  abrir_aparelhos: () => '/manutencao?parte=aparelhos',
  abrir_documento: () => '/docs',
  // O endereço vem do servidor: só vale o de dentro do Regem.
  abrir_texto: (rota) => (rota && /^\/(?!\/)/.test(rota) ? rota : null),
};
export const rotaNaLoja = (b: BotaoDaLoja): string | null => PARA[b.fazer]?.(b.alvo) ?? null;
