// CLIENTE DA API DAS AUTORIZAÇÕES DO MISTER (`backend/src/modules/mister/autorizacoes`; mig 651). Só nuvem e desligada de fábrica: a tela só chama
// isto depois de `/modulos/meus` dizer `mister_autorizacoes`. Os corpos levam só os campos que a porta lê (V100, V158), e o `npm run
// check:autorizacoes` compara.
import { api } from './api';
import { semFraseInterna } from './api-lucro';
import {
  consultaDaFrase, corpoDaAssinatura, type AjustesDasAutorizacoes, type AjustesLidos, type AutorizacaoAberta, type Escolha, type FraseParaAssinar, type TelaDasAutorizacoes, type TelaDeDar, type TelaDoSozinho,
  type TipoDeAutorizacao,
} from './autorizacoes';

const BASE = '/mister/autorizacoes';

async function pedir<T>(chamada: Promise<unknown>): Promise<T> {
  try {
    return (await chamada) as T;
  } catch (e) {
    // A falha de dentro não tem frase para a pessoa: sem texto, cada tela diz o que não deu.
    throw semFraseInterna(e);
  }
}
const ler = <T>(caminho: string) => pedir<T>(api.get(`${BASE}${caminho}`));
const mandar = <T>(caminho: string, corpo: Record<string, unknown> = {}) => pedir<T>(api.post(`${BASE}${caminho}`, corpo));
const no = (id: string) => encodeURIComponent(id);
/** O motivo em branco não vai. */
const comMotivo = (motivo: string) => (motivo.trim() ? { motivo: motivo.trim() } : {});

export type PorqueNaoEra = 'estoque_errado' | 'nao_queria' | 'outro';

export const apiAutorizacoes = {
  tela: () => ler<TelaDasAutorizacoes>(''),
  uma: (id: string) => ler<AutorizacaoAberta>(`/${no(id)}`),
  /** "Dar uma": o que se autoriza, onde ainda não vale e o que ele confere. */
  dar: () => ler<TelaDeDar>('/dar'),
  /** A frase com o que a pessoa escolheu, a impressão dela e a página do PIN. */
  frase: (e: Escolha) => ler<FraseParaAssinar>(`/frase?${consultaDaFrase(e)}`),
  sozinho: () => ler<TelaDoSozinho>('/sozinho'),
  ajustes: () => ler<AjustesLidos>('/ajustes'),
  /** Só o que mudou. */
  salvarAjustes: (mudou: Partial<AjustesDasAutorizacoes>) => pedir<AjustesLidos>(api.patch(`${BASE}/ajustes`, mudou)),

  /** `id` nasce na tela: a mesma tentativa, mandada duas vezes, assina uma vez só. */
  assinar: (e: Escolha, assinatura: { id: string; marca: string; pin: string }) => mandar<{ id: string; ate: string; texto: string }>('', corpoDaAssinatura(e, assinatura)),
  parar: (id: string, motivo: string) => mandar<{ parou: string[]; texto: string }>(`/${no(id)}/parar`, comMotivo(motivo)),
  pararTodas: (motivo: string) => mandar<{ parou: string[]; texto: string }>('/parar-todas', comMotivo(motivo)),
  naoDestaVez: (id: string) => mandar<{ texto: string }>(`/${no(id)}/nao-desta-vez`),
  /** `pausar`: só no produto que voltou. */
  naoEra: (usoId: string, porque: PorqueNaoEra, pausar?: boolean) =>
    mandar<{ parou: boolean; pausou: string[]; naoPausou: string[]; texto: string }>(`/usos/${no(usoId)}/nao-era`, { porque, ...(pausar ? { pausar } : {}) }),
  /** O gerente pede ao presidente. */
  pedir: ({ tipo, loja, porque }: { tipo: TipoDeAutorizacao; loja: string; porque: string }) => mandar<{ texto: string }>('/pedir', { tipo, loja, ...(porque.trim() ? { porque: porque.trim() } : {}) }),
  /** Ao que o Mister ofereceu, ou ao que o gerente pediu. Sem loja, é a oferta da empresa inteira. */
  agoraNao: (o: { de: 'mister' | 'gerente'; tipo: TipoDeAutorizacao; loja?: string; quando: 'depois' | 'nunca' }) =>
    mandar<{ texto: string }>('/agora-nao', { de: o.de, tipo: o.tipo, ...(o.loja ? { loja: o.loja } : {}), quando: o.quando }),
};
