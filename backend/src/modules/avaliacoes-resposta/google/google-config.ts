import { googleDasAvaliacoes } from '../../../common/avaliacoes-com-resposta';
import { chaveSegredosDisponivel } from '../../../common/cifra-segredo';

// O ACESSO AO PERFIL DA EMPRESA NO GOOGLE. O aplicativo é um só, da DMS, e a credencial dele mora no serviço da nuvem
// (`GOOGLE_AVALIACOES_CLIENT_ID` e `GOOGLE_AVALIACOES_CLIENT_SECRET`): a loja nunca a vê. O Google só abre a porta das avaliações depois de
// aprovar o pedido da DMS; até lá, a tela diz "Esperando o Google liberar" e a lista sai com o cardápio e o iFood.

export type SituacaoDoGoogle = 'esperando' | 'liberado';

/** Ver o perfil da loja, ler e responder às avaliações. O Google não tem permissão menor que esta. */
export const PERMISSAO_DO_GOOGLE = 'https://www.googleapis.com/auth/business.manage';

export interface CredencialDoGoogle {
  cliente: string;
  segredo: string;
}
export function credencialDoGoogle(env: NodeJS.ProcessEnv = process.env): CredencialDoGoogle | null {
  const [cliente, segredo] = [env.GOOGLE_AVALIACOES_CLIENT_ID, env.GOOGLE_AVALIACOES_CLIENT_SECRET].map((v) => String(v ?? '').trim());
  return cliente && segredo ? { cliente, segredo } : null;
}

/** A credencial está posta, e há a chave que cifra o acesso de cada loja. */
export const googlePronto = (env: NodeJS.ProcessEnv = process.env): boolean => credencialDoGoogle(env) !== null && chaveSegredosDisponivel();
/** A chave ligada E tudo pronto: só assim o Regem fala com o Google. */
export const googleNoAr = (env: NodeJS.ProcessEnv = process.env): boolean => googleDasAvaliacoes(env) && googlePronto(env);

/** Para onde o Google devolve a pessoa: a página da tela, que chama a rota com o login dela. */
export const voltaDoGoogle = (env: NodeJS.ProcessEnv = process.env): string =>
  `${String(env.APP_URL || 'https://app.dmsregem.com').trim().replace(/\/+$/, '')}/integracoes/google/volta`;
