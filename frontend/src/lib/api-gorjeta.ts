// CLIENTE DA API DA GORJETA DO MÊS (mig 636), pela mesma porta dos prazos das pessoas (`api-prazos-pessoas.ts`). Os corpos levam só os campos
// que o servidor lê (V100, V158 — `backend/src/modules/prazos-pessoas/dto/gorjeta.dto.ts`). Quem fecha, confere ou manda devolve a `versao` do que
// viu, e todo toque leva o `pedido`, a chave dele. Só na nuvem.
import { chamar, comConsulta, enviar, nomeNoCabecalho, pedir, type Toque } from './api-prazos-pessoas';
import type { CorpoDaRegra, GorjetaGravada, GorjetaNaTela, MinhaGorjeta, PerguntaMandada, PlanilhaMandada, QualPergunta, RecadoDaGorjeta, RegraGravada, RegraNaTela } from './gorjeta';

const BASE = '/prazos-pessoas/gorjeta';
const doFechamento = (id: string, acao: string): string => `${BASE}/${encodeURIComponent(id)}/${acao}`;

/** `fora`: quem o presidente deixou de fora neste mês, por falta do ponto. */
export interface QualMes { mes?: string; loja?: string; fora?: readonly string[] }
interface DaLojaNoMes extends Toque { loja: string; mes: string }

export const apiGorjeta = {
  ver: ({ mes, loja, fora }: QualMes = {}) => pedir<GorjetaNaTela>(comConsulta(BASE, { mes, loja, fora: fora?.join(',') })),
  conferi: (c: DaLojaNoMes) => enviar<GorjetaGravada>(`${BASE}/conferi`, c),
  fechar: (c: DaLojaNoMes & { fora: readonly string[]; pin: string }) => enviar<GorjetaGravada>(`${BASE}/fechar`, c),
  reabrir: (id: string, c: { motivo: string; pedido: string }) => enviar<GorjetaGravada>(doFechamento(id, 'reabrir'), c),
  folha: (id: string, c: { foi: boolean; pedido: string }) => enviar<GorjetaGravada>(doFechamento(id, 'folha'), c),
  mandar: (id: string, c: Toque & { pin: string }) => enviar<PlanilhaMandada>(doFechamento(id, 'mandar'), c),
  planilha: async ({ loja, mes, fora }: { loja: string; mes: string; fora?: readonly string[] }): Promise<{ blob: Blob; nome: string }> => {
    const res = await chamar(comConsulta(`${BASE}/planilha`, { loja, mes, fora: fora?.join(',') }));
    return { blob: await res.blob(), nome: nomeNoCabecalho(res.headers.get('Content-Disposition')) ?? 'gorjeta.xlsx' };
  },

  regra: (loja: string) => pedir<RegraNaTela>(comConsulta(`${BASE}/regra`, { loja })),
  confirmarRegra: (c: Toque & CorpoDaRegra & { loja: string }) => enviar<RegraGravada>(`${BASE}/regra`, c),

  recado: (q: QualPergunta) => pedir<RecadoDaGorjeta>(comConsulta(`${BASE}/recado`, { ...q })),
  mandarRecado: (c: QualPergunta & Toque & { texto: string; pin: string }) => enviar<PerguntaMandada>(`${BASE}/recado`, c),

  /** A parte de quem está com a sessão aberta. Não há como pedir a de outra pessoa. */
  minha: () => pedir<MinhaGorjeta>('/minha-gorjeta'),
};
