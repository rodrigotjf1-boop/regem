// CLIENTE DA API DE QUEM TEVE PROBLEMA (fase RC3; mig 662). Só existe na nuvem, com a peça ligada (`avaliacoes_com_resposta`, em `/modulos/meus`),
// e só para o presidente e o gerente da loja. O id é o do pedido. Os corpos levam só os campos que a porta lê
// (`backend/src/modules/avaliacoes-resposta/problemas/problemas.dto.ts`).
import { consulta, enviar, pedir } from './api-cozinha';
import type { AjustesDasAvaliacoes, ValoresDosAjustes } from './avaliacoes-ajustes';
import type { PinDaPagina } from './mister-link';
import type { FiltrosDosProblemas, PorQueNaoMandar, ProblemaAberto, RespostaDaCozinha, TelaDosProblemas, Trocas } from './problemas';

const BASE = '/quem-teve-problema';
const id = encodeURIComponent;
/** Mandar espera o WhatsApp responder. */
const PRAZO_LONGO = 60_000;
const mandar = <T>(caminho: string, corpo: unknown, prazo?: number) => enviar<T>('POST', `${BASE}${caminho}`, corpo, prazo ? { prazo } : {});

export interface ParaMandar {
  pedido: string;
  versao: number;
  texto: string;
  brinde: string;
  marca: string;
  paga: boolean;
  /** Só quando um brinde vai junto. */
  pin?: string;
}

export const apiProblemas = {
  tela: (f: FiltrosDosProblemas, limite: number) => pedir<TelaDosProblemas>(`${BASE}${consulta({ ...f, limite: String(limite) })}`),
  um: (pedido: string) => pedir<ProblemaAberto>(`${BASE}/${id(pedido)}`),
  brindes: (pedido: string) => pedir<Trocas>(`${BASE}/${id(pedido)}/brindes`),
  /** Que PIN esta pessoa digita, com a frase secreta dela. */
  pin: () => pedir<PinDaPagina>(`${BASE}/aprovacao`),

  conferir: (pedido: string, corpo: { versao: number; resposta: RespostaDaCozinha }) => mandar<ProblemaAberto>(`/${id(pedido)}/conferir`, corpo),
  naoMandar: (pedido: string, corpo: { versao: number; motivo: PorQueNaoMandar }) => mandar<ProblemaAberto>(`/${id(pedido)}/nao-mandar`, corpo),
  voltarAtras: (pedido: string, versao: number) => mandar<ProblemaAberto>(`/${id(pedido)}/voltar-atras`, { versao }),
  esperar: (pedido: string, versao: number) => mandar<ProblemaAberto>(`/${id(pedido)}/esperar`, { versao }),
  pedirFoto: (pedido: string, versao: number) => mandar<ProblemaAberto>(`/${id(pedido)}/pedir-foto`, { versao }, PRAZO_LONGO),
  pedirAoPresidente: (pedido: string, versao: number) => mandar<ProblemaAberto>(`/${id(pedido)}/pedir-ao-presidente`, { versao }),
  mandar: (pedido: string, corpo: ParaMandar) => mandar<ProblemaAberto>(`/${id(pedido)}/mandar`, corpo, PRAZO_LONGO),
  chegou: (pedido: string, corpo: { versao: number; chegou: boolean }) => mandar<ProblemaAberto>(`/${id(pedido)}/chegou`, corpo),

  limite: (corpo: { caso: number; diasPorCliente: number; dia: number; mes: number; versao: number; pin: string }) => mandar<{ versao: number }>('/limite', corpo),
  /** Os ajustes da peça inteira, só do presidente. Salvar leva só o que mudou. */
  ajustes: () => pedir<AjustesDasAvaliacoes>('/avaliacoes-ajustes'),
  salvarAjustes: (corpo: Partial<ValoresDosAjustes>) => enviar<AjustesDasAvaliacoes>('POST', '/avaliacoes-ajustes', corpo),
  /** Pede à Meta que libere o texto da mensagem paga. */
  modelo: () => mandar<{ modelo: string }>('/modelo', {}, PRAZO_LONGO),
};
