// QUEM PODE CHAMAR A API PELO NAVEGADOR, E O QUE A TELA CONSEGUE LER DA RESPOSTA (CORS). A tela e a API moram em endereços diferentes
// (`app.` e `api.` na nuvem; :3001 e :3002 no servidor da loja). O navegador entrega a resposta, mas esconde da página todo cabeçalho que a
// API não libera pelo nome: sem `Content-Disposition` aqui, o arquivo que a pessoa baixa perde o nome que o servidor deu (ERR-1994).
import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';

/**
 * Os cabeçalhos da resposta que a tela lê. Tela que passar a ler outro entra aqui: o `cors.spec.ts` compara com o código dela. O que a tela
 * MANDA (`Authorization`, `x-unidade-id`, a sessão da página do contador em `x-pacote-sessao`) não tem lista: sem `allowedHeaders`, a API
 * libera o que o navegador perguntar no pedido prévio. Quem puser a lista um dia tem de pôr todos.
 */
export const CABECALHOS_QUE_A_TELA_LE = ['Content-Disposition'];

/**
 * Com a lista separada por vírgula (a nuvem), só aqueles endereços, e com o cookie da sessão. O '*' (o servidor da loja, onde o endereço
 * varia de loja para loja) libera qualquer origem, e por isso vai SEM `credentials`: lá a sessão é o cabeçalho `Authorization`. Sem a
 * variável (o PC de quem desenvolve), qualquer origem.
 */
export function opcoesDeCors(corsOrigin: string | undefined): CorsOptions {
  const exposedHeaders = [...CABECALHOS_QUE_A_TELA_LE];
  if (!corsOrigin) return { origin: true, credentials: true, exposedHeaders };
  if (corsOrigin.trim() === '*') return { origin: true, exposedHeaders };
  return { origin: corsOrigin.split(',').map((o) => o.trim()), credentials: true, exposedHeaders };
}
