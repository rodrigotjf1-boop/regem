import { io, type Socket } from 'socket.io-client';
import { apiBase, getColaboradorDaSessao, getJwt, getUnidadeAtual } from './api';
import { origemDoTempoReal } from './origem-api';
import { VERSAO_DA_TELA } from './versao-da-tela';
import { TransporteCompartilhado, type Ouvintes } from './transporte-compartilhado';

// Origem do WebSocket = base da API sem o sufixo /api/v1, pela MESMA regra do `apiBase()` e resolvida na hora de
// conectar (no navegador). Antes tinha conta própria (`NEXT_PUBLIC_API_URL ?? nuvem`), vazia no servidor da loja: o KDS
// de lá nunca conectava ao tempo real (origem-api.ts, auditoria do KDS de 20/10/2026).
const rtUrl = () => origemDoTempoReal(apiBase());

// Edge (LAN/HTTP): sessão por JWT no handshake. Nuvem: cookie httpOnly (withCredentials).
const EH_EDGE = process.env.NEXT_PUBLIC_EDGE === '1';

// Sem forçar o transporte: o socket.io negocia (long-polling → upgrade p/ WebSocket).
// Importante atrás de proxy (EasyPanel) que possa não ter upgrade de WS configurado.

// Painel/gestor (web): JWT da sessão (edge/Bearer) ou, na nuvem sem JWT, o cookie
// httpOnly vai no handshake via withCredentials — o gateway lê os dois. `unidade` = a loja em uso (o seletor do
// presidente): o servidor põe o socket na sala dela — quem tem loja fixa fica na dele, o pedido é ignorado (auditoria do
// KDS, 11/11/2026: o KDS nunca recebia os alertas da loja).
export function connectAsGestor(): Socket {
  return io(rtUrl(), { auth: { jwt: getJwt() ?? undefined, unidade: getUnidadeAtual() ?? undefined }, withCredentials: !EH_EDGE });
}

// Device (KDS / Terminal): autentica com o token do equipamento. Leva a versão da tela (o ícone do servidor mostra).
export function connectAsDevice(token: string): Socket {
  return io(rtUrl(), { auth: { token, ...(VERSAO_DA_TELA ? { versao: VERSAO_DA_TELA } : {}) } });
}

// Tela de senhas (mig 337): o id e o segredo do pareamento. O servidor a põe só na sala dela, que recebe só
// "senhas:mudou" — a TV relê o quadro pela rota com o segredo. Sem cookie: ela não tem sessão.
export function connectAsTela(id: string, segredo: string): Socket {
  return io(rtUrl(), { auth: { tela: { id, segredo }, ...(VERSAO_DA_TELA ? { versao: VERSAO_DA_TELA } : {}) }, withCredentials: false });
}

// A CONEXÃO DO GESTOR COMPARTILHADA NA ABA (DES-R1-15): as peças que só OUVEM avisos (o alerta do Atendimento e os
// avisos do Mister, no Shell, e o painel do Delivery) usam uma conexão só por identidade, em vez de uma cada uma —
// `lib/transporte-compartilhado.ts`. O `connectAsGestor` continua igual para quem precisa do socket próprio (o KDS ouve
// o `connect`/`disconnect` dele; mesas e totem).
type IdentidadeDoGestor = { origem: string; jwt: string | undefined; sessao: string; loja: string | undefined };
// A credencial: o JWT (servidor da loja e o Bearer de reserva) ou, na nuvem, a sessão do cookie httpOnly — que o JS não lê;
// a pessoa da sessão (`/auth/me` guardado) muda quando outra pessoa entra.
function identidadeDoGestor(): IdentidadeDoGestor {
  const jwt = getJwt() ?? undefined;
  return { origem: rtUrl(), jwt, sessao: jwt ? '' : `cookie:${getColaboradorDaSessao() ?? ''}`, loja: getUnidadeAtual() ?? undefined };
}
const conexaoDoGestor = new TransporteCompartilhado<IdentidadeDoGestor, Socket>({
  vaga: (id) => `${id.origem}|/`, // o namespace é sempre o "/"
  chave: (id) => JSON.stringify([id.jwt ?? '', id.sessao, id.loja ?? '']),
  // O mesmo aperto de mão do `connectAsGestor`, com os valores da identidade (a chave e o socket nunca divergem).
  criar: (id) => io(id.origem, { auth: { jwt: id.jwt, unidade: id.loja }, withCredentials: !EH_EDGE }),
});
// A loja trocada (seletor) ou a sessão trocada noutra aba: a conexão passa para a identidade de agora (V97).
let vigiando = false;
function vigiarIdentidade() {
  if (vigiando || typeof window === 'undefined') return;
  vigiando = true;
  const conferir = () => conexaoDoGestor.conferir(identidadeDoGestor());
  window.addEventListener('regem:unidade', conferir);
  window.addEventListener('storage', conferir);
}

/**
 * Ouve eventos do tempo real como gestor pela conexão compartilhada da aba. Devolve a função que retira SÓ estes ouvintes
 * (chamar no desmontar); a conexão fecha quando sai a última peça.
 */
export function ouvirComoGestor(ouvintes: Ouvintes): () => void {
  vigiarIdentidade();
  return conexaoDoGestor.ouvir(identidadeDoGestor(), ouvintes);
}

export type { Socket };
