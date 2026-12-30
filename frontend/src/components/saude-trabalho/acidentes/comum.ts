import type { ApiError } from '@/lib/api';
import type { AnotadoNoCaso, BotaoDoCaso, CasoNaTela, FazerNoCaso, LinhaNoCaso } from '@/lib/saude-acidentes';

/** O título da lista e o corpo do caso: para um deles volta o cursor quando o botão que abriu o diálogo sai com a gravação. */
export const TITULO_DOS_ACIDENTES = 'saude-acidentes-titulo';
export const CORPO_DO_CASO = 'saude-caso-corpo';

/** O que os diálogos do caso fazem, mais "Anotei errado", que só existe dentro do diálogo do número. */
export type NoCaso = FazerNoCaso | 'desfazer_numero';

/** O que todo diálogo do caso recebe. */
export interface PropsNoCaso {
  /** O caso como estava quando o diálogo abriu: o que mudou desde então, o servidor recusa e devolve o de agora. */
  c: CasoNaTela;
  /** A foto, o papel, qual dos textos prontos ou o texto da ação, conforme o que o botão faz. */
  alvo: string | null;
  linha: LinhaNoCaso | null;
  voltarPara: string;
  aoFechar: () => void;
  aoGravar: (r: Pick<AnotadoNoCaso, 'feito'> & Partial<Pick<AnotadoNoCaso, 'pendente' | 'caso'>>) => void;
  /** Verdadeiro: o que se via não vale mais, e a tela já cuidou disso. */
  aoErro: (e: ApiError) => boolean;
  /** Troca este diálogo por outro do mesmo caso. */
  aoAbrir: (fazer: NoCaso) => void;
}

/** Onde os dias parados se anotam, pelo caminho do menu. */
export const NO_PONTO = { texto: 'Pessoas › Gerenciamento de ponto', rota: '/pessoas' } as const;
export const rotaNoCaso = (b: BotaoDoCaso): string | null => (b.fazer === 'abrir_ponto' ? NO_PONTO.rota : null);
