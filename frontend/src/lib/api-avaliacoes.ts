// CLIENTE DA API DAS AVALIAÇÕES COM RESPOSTA (fases RC1 e RC2; mig 647). Só existe na nuvem, e só com a peça ligada (`avaliacoes_com_resposta`, em
// `/modulos/meus`): sem ela, toda rota recusa com `AVALIACOES_INDISPONIVEL`. A chamada, o prazo e a sessão são os do cliente da cozinha. Os
// corpos levam só os campos que a porta lê (`backend/src/modules/avaliacoes-resposta/dto/avaliacoes.dto.ts`).
import { consulta, enviar, pedir } from './api-cozinha';
import type {
  AvaliacaoAberta,
  Conferida,
  DecisaoDoMotivo,
  FiltrosDaLista,
  MotivoDeNaoResponder,
  MotivoQueSeRepete,
  PerfisDaConta,
  TelaDasAvaliacoes,
  VoltaDoGoogle,
} from './avaliacoes';
import type { PinDaPagina } from './mister-link';

const BASE = '/avaliacoes';
const id = encodeURIComponent;
/** Escrever espera a IA; publicar espera o iFood ou o Google responder. */
const PRAZO_LONGO = 60_000;
const mandar = <T>(caminho: string, corpo: unknown, prazo?: number) => enviar<T>('POST', `${BASE}${caminho}`, corpo, prazo ? { prazo } : {});

export const apiAvaliacoes = {
  tela: (f: FiltrosDaLista, limite: number) => pedir<TelaDasAvaliacoes>(`${BASE}${consulta({ ...f, limite: String(limite) })}`),
  uma: (avaliacao: string) => pedir<AvaliacaoAberta>(`${BASE}/${id(avaliacao)}`),
  /** Que PIN esta pessoa digita, com a frase secreta dela. */
  pin: () => pedir<PinDaPagina>(`${BASE}/aprovacao`),

  conferir: (avaliacao: string, texto: string) => mandar<Conferida>(`/${id(avaliacao)}/conferir`, { texto }),
  escrever: (avaliacao: string) => mandar<AvaliacaoAberta>(`/${id(avaliacao)}/escrever`, {}, PRAZO_LONGO),
  publicar: (avaliacao: string, corpo: { pedido: string; versao: number; texto: string; pin: string }) => mandar<AvaliacaoAberta>(`/${id(avaliacao)}/publicar`, corpo, PRAZO_LONGO),
  naoResponder: (avaliacao: string, corpo: { versao: number; motivo: MotivoDeNaoResponder }) => mandar<AvaliacaoAberta>(`/${id(avaliacao)}/nao-responder`, corpo),

  /** O motivo que se repete: o recado à equipe, ou "Agora não". `diz`: o que foi feito, como o servidor conta. */
  decidirMotivo: (corpo: { lojaId: string | null; motivo: string; decisao: DecisaoDoMotivo }) => mandar<{ motivos: MotivoQueSeRepete[]; diz: string }>('/motivos/decidir', corpo),

  /** "Tentar de novo": o lugar volta a ser lido na próxima volta da rotina. */
  lerDeNovo: (lugar: 'ifood' | 'google') => mandar<{ vaiLer: boolean }>('/ler', { lugar }),

  google: {
    ligar: (lojaId: string) => mandar<{ url: string }>('/google/ligar', { lojaId }),
    concluir: (volta: { code?: string; state?: string; error?: string; iss?: string }) => mandar<VoltaDoGoogle>('/google/concluir', volta, PRAZO_LONGO),
    perfis: (lojaId: string) => pedir<PerfisDaConta>(`${BASE}/google/perfis${consulta({ lojaId })}`, { prazo: PRAZO_LONGO }),
    escolher: (corpo: { lojaId: string; perfil: string }) => mandar<{ ligada: boolean; lojaId: string; loja: string; perfil: string }>('/google/escolher', corpo, PRAZO_LONGO),
    desligar: (lojaId: string) => mandar<{ ligada: boolean; lojaId: string; loja: string }>('/google/desligar', { lojaId }, PRAZO_LONGO),
  },
};
