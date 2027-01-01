// CLIENTE DA PORTA DA IA DO DONO (`backend/src/modules/ia-do-dono`; fase VI3, mig 655). Só na nuvem, e fechada até o teste de segurança: fechada, toda
// rota responde "não existe", e é assim que a tela sabe. Os corpos levam só os campos que a porta lê, e o `npm run check:ia-do-dono` compara.
import { api, ApiError } from './api';
import { semFraseInterna } from './api-lucro';
import {
  consultaDasConsultas, type AjusteDaIa, type Assunto, type AutorizacaoNaTela, type ConsultasDaTela, type FiltroDasConsultas, type Ia, type PedidoDaIa, type Porta, type QuadroDoPresidente,
} from './ia-do-dono';

const BASE = '/ia-do-dono';

async function pedir<T>(chamada: Promise<unknown>): Promise<T> {
  try {
    return (await chamada) as T;
  } catch (e) {
    throw semFraseInterna(e); // sem texto do servidor, a tela diz o que não deu
  }
}
const no = (id: string) => encodeURIComponent(id);
const incompleta = () => new Error('A resposta veio incompleta.');

async function quadro(): Promise<Porta> {
  let q: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    q = await pedir(api.get(BASE));
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return { fechada: true };
    throw e;
  }
  // Mora numa tela que é de todos: a resposta fora do formato vale como falha, e não derruba o resto.
  if (q?.presidente === true && Array.isArray(q.ligacoes) && Array.isArray(q.pessoas) && Array.isArray(q.pedidos) && q.ajuste && typeof q.hoje === 'string') return q;
  if (q?.presidente === false && Array.isArray(q.pedidas)) return q;
  throw incompleta();
}

export const apiIaDoDono = {
  quadro,
  /** A página do PIN de aprovação, lida na hora de cada diálogo. */
  pin: async (): Promise<QuadroDoPresidente['pin']> => {
    const q = await quadro();
    if (!('pin' in q) || !q.pin) throw incompleta();
    return q.pin;
  },
  consultas: async (f: FiltroDasConsultas): Promise<ConsultasDaTela> => {
    const c = await pedir<ConsultasDaTela | null>(api.get(`${BASE}/consultas${consultaDasConsultas(f)}`));
    if (!c || !Array.isArray(c.itens) || !Array.isArray(c.ligacoes) || !c.semana?.por || !c.contagem) throw incompleta();
    return c;
  },

  /** `id` nasce na tela: a mesma tentativa, mandada duas vezes, cria uma ligação só. O endereço vem uma vez. */
  criar: (l: { id: string; ia: Ia; pessoaId: string; assuntos: Assunto[]; entendi: boolean; pin: string }) =>
    pedir<{ id: string; endereco: string | null; repetida: boolean; ate: string }>(api.post(`${BASE}/ligacoes`, { id: l.id, ia: l.ia, pessoaId: l.pessoaId, assuntos: l.assuntos, entendi: l.entendi, pin: l.pin })),
  mudar: (id: string, m: { assuntos: Assunto[]; versao: number; pin: string }) =>
    pedir<{ id: string; assuntos: Assunto[]; versao: number }>(api.patch(`${BASE}/ligacoes/${no(id)}`, { assuntos: m.assuntos, versao: m.versao, pin: m.pin })),
  renovar: (id: string, r: { versao: number; pin: string }) => pedir<{ id: string; ate: string; versao: number }>(api.post(`${BASE}/ligacoes/${no(id)}/renovar`, { versao: r.versao, pin: r.pin })),
  /** O motivo só da que passou do limite: a que parou pelo código de entrada não tem o que explicar. */
  religar: (id: string, r: { porque: 'pergunta' | 'tarefa' | null; versao: number; pin: string }) =>
    pedir<{ id: string; versao: number; ligarDeNovo: boolean }>(api.post(`${BASE}/ligacoes/${no(id)}/religar`, { ...(r.porque ? { porque: r.porque } : {}), versao: r.versao, pin: r.pin })),
  /** Sem PIN e sem versão: parar nunca é difícil. */
  desligar: (id: string) => pedir<{ id: string; desligada: true }>(api.post(`${BASE}/ligacoes/${no(id)}/desligar`, {})),

  /** Os três valores vão juntos, com a versão lida. O PIN só quando a venda da 99 passa a entrar. */
  ajustar: (a: AjusteDaIa & { pin?: string }) =>
    pedir<AjusteDaIa>(api.patch(`${BASE}/ajustes`, { valeDias: a.valeDias, limiteHora: a.limiteHora, venda99: a.venda99, versao: a.versao, ...(a.pin ? { pin: a.pin } : {}) })),

  /** O gerente pede; quem liga é o presidente. */
  pedir: (ia: Ia) => pedir<{ pedido: true; repetido: boolean }>(api.post(`${BASE}/pedidos`, { ia })),
  agoraNao: (id: string) => pedir<{ id: string; situacao: 'agora_nao' }>(api.post(`${BASE}/pedidos/${no(id)}/agora-nao`, {})),

  /** A página de autorizar: o pedido da IA vai no corpo, inteiro, para o servidor conferir. */
  lerPedido: (p: PedidoDaIa) => pedir<AutorizacaoNaTela>(api.post(`${BASE}/autorizar/ler`, { ...p })),
  responder: (p: PedidoDaIa, resposta: 'autorizar' | 'nao') => pedir<{ irPara: string }>(api.post(`${BASE}/autorizar`, { ...p, resposta })),
};
