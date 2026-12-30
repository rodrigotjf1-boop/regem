import { ehServidorLocal } from './modo';

// AS AVALIAÇÕES COM RESPOSTA (fases RC1 e RC2; protótipo `mockups/regem-avaliacoes-e-clientes.html`; mig 647) vistas de fora do módulo
// delas, que só sobe na nuvem. As duas chaves nascem desligadas, e quem liga é a DMS, no serviço da nuvem:
//
//  • `AVALIACOES_COM_RESPOSTA=1`  a peça: a lista de todos os lugares e a resposta com o PIN. Sem ela, Delivery › Avaliações e a Central
//    ficam como sempre foram;
//  • `GOOGLE_AVALIACOES=1`        o Google, que só libera o acesso depois de aprovar o pedido da DMS. Sem ela, a lista sai com o cardápio
//    e o iFood, e a tela diz "Esperando o Google liberar".
//
// No servidor da loja nenhuma das duas existe: a credencial do iFood e a do Google moram na nuvem.

const ligada = (v: string | undefined): boolean => ['1', 'true', 'sim'].includes(String(v ?? '').trim().toLowerCase());

export const avaliacoesComResposta = (env: NodeJS.ProcessEnv = process.env): boolean => !ehServidorLocal() && ligada(env.AVALIACOES_COM_RESPOSTA);

export const googleDasAvaliacoes = (env: NodeJS.ProcessEnv = process.env): boolean => avaliacoesComResposta(env) && ligada(env.GOOGLE_AVALIACOES);
