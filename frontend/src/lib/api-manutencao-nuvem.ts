// CLIENTE DA API DA MANUTENÇÃO QUE É SÓ DA NUVEM (fases M2 e M3; protótipo `mockups/regem-manutencao-preventiva.html`): quanto cada aparelho já
// custou, os orçamentos e "Queimou com a luz". No servidor da loja estas rotas nem existem: quem chama confere `NA_LOJA` antes. A agenda, os
// aparelhos e o "já foi feito" continuam no `api-manutencao.ts`. Cada chamada tem prazo, e a que não teve resposta se repete com o mesmo id.
import { consulta, enviar, pedir } from './api-cozinha';
import type { corpoDoEnvio, Mandado } from './envio-ao-fornecedor';
import type { Gravado } from './manutencao';
import type {
  AjustesDaNuvemNaTela,
  corpoDaResposta,
  corpoDoCaso,
  corpoDoConserto,
  corpoDoConsertoAntes,
  corpoDoOrcamento,
  corpoDoPasso,
  corpoDoPrecoDeUmNovo,
  corpoDoQueJaTem,
  corpoDosAjustesDaNuvem,
  corpoDosDados,
  Decisao,
  DeQue,
  EmpresasAchadas,
  OrcamentoDoServico,
  PedeNaTela,
  PreviaDoOrcamento,
  TelaDaLuz,
  TelaDoCaso,
  TelaDoCasoNovo,
  TelaDoConserto,
  TelaDoOrcamento,
  TelaDoOrcamentoNovo,
  TelaDosConsertos,
} from './manutencao-nuvem';
import type { PinDaPagina } from './mister-link';

/** Esta tela saiu do servidor da loja: lá, a manutenção tem a agenda e os aparelhos, e o resto se abre pelo Regem na nuvem. */
export const NA_LOJA = process.env.NEXT_PUBLIC_EDGE === '1';

const id = encodeURIComponent;
const BASE = '/manutencao-nuvem';
type ComVersao = { versao: number };

export const apiManutencaoNuvem = {
  // Tarefas › Manutenção › Agenda
  pede: () => pedir<PedeNaTela>(`${BASE}/pede`),

  // Tarefas › Manutenção › Aparelhos
  consertos: () => pedir<TelaDosConsertos>(`${BASE}/consertos`),
  conserto: (a: string) => pedir<TelaDoConserto>(`${BASE}/consertos/${id(a)}`),
  anotarConserto: (a: string, corpo: ReturnType<typeof corpoDoConserto>) => enviar<Gravado>('POST', `${BASE}/consertos/${id(a)}/conserto`, corpo),
  precoDeUmNovo: (a: string, corpo: ReturnType<typeof corpoDoPrecoDeUmNovo>) => enviar<Gravado>('POST', `${BASE}/consertos/${id(a)}/preco-de-um-novo`, corpo),
  decidir: (a: string, corpo: { id: string; versao: string; decisao: Decisao; pct: number }) => enviar<Gravado>('POST', `${BASE}/consertos/${id(a)}/decisao`, corpo),
  desfazerAnotacao: (a: string, corpo: { id: string; versao: string; anotacaoId: string }) => enviar<Gravado>('POST', `${BASE}/consertos/${id(a)}/desfazer`, corpo),

  // Os orçamentos
  orcamentoNovo: (de: { que: DeQue; id: string }) => pedir<TelaDoOrcamentoNovo>(`${BASE}/orcamentos/novo${consulta(de.que === 'servico' ? { servicoId: de.id } : { aparelhoId: de.id })}`),
  empresas: (busca?: string) => pedir<EmpresasAchadas>(`${BASE}/orcamentos/empresas${consulta({ busca })}`),
  orcamentoDoServico: (s: string) => pedir<OrcamentoDoServico>(`${BASE}/orcamentos/do-servico/${id(s)}`),
  orcamento: (o: string) => pedir<TelaDoOrcamento>(`${BASE}/orcamentos/${id(o)}`),
  pedirOrcamento: (corpo: ReturnType<typeof corpoDoOrcamento> | ReturnType<typeof corpoDoQueJaTem>) => enviar<Gravado>('POST', `${BASE}/orcamentos`, corpo),
  previa: (o: string, empresas: readonly string[]) => enviar<PreviaDoOrcamento>('POST', `${BASE}/orcamentos/${id(o)}/previa`, { empresas }),
  mandar: (o: string, corpo: ReturnType<typeof corpoDoEnvio>) => enviar<Mandado>('POST', `${BASE}/orcamentos/${id(o)}/mandar`, corpo),
  pin: () => pedir<PinDaPagina>(`${BASE}/orcamentos/pin`),
  /** Não se sabe se foi: a pessoa conferiu com a empresa. */
  resolverEnvio: (o: string, corpo: { envioId: string; recebeu: boolean }) => enviar<Mandado>('POST', `${BASE}/orcamentos/${id(o)}/resolver`, corpo),
  anotarResposta: (o: string, corpo: ReturnType<typeof corpoDaResposta>) => enviar<Gravado>('POST', `${BASE}/orcamentos/${id(o)}/resposta`, corpo),
  /** Nulo desfaz a escolha. */
  escolher: (o: string, corpo: ComVersao & { empresaId: string | null }) => enviar<Gravado>('POST', `${BASE}/orcamentos/${id(o)}/escolher`, corpo),
  encerrar: (o: string, corpo: ComVersao) => enviar<Gravado>('POST', `${BASE}/orcamentos/${id(o)}/encerrar`, corpo),

  // Queimou com a luz
  luz: () => pedir<TelaDaLuz>(`${BASE}/luz`),
  casoNovo: (aparelhoId: string) => pedir<TelaDoCasoNovo>(`${BASE}/luz/novo${consulta({ aparelhoId })}`),
  responderDaQueda: (q: string, corpo: ComVersao & { resposta: 'nada_parou' | 'nao_foi_luz' }) => enviar<Gravado>('POST', `${BASE}/luz/quedas/${id(q)}/resposta`, corpo),
  abrirCaso: (corpo: ReturnType<typeof corpoDoCaso>) => enviar<Gravado>('POST', `${BASE}/luz/casos`, corpo),
  caso: (c: string) => pedir<TelaDoCaso>(`${BASE}/luz/casos/${id(c)}`),
  mudarCaso: (c: string, corpo: NonNullable<ReturnType<typeof corpoDosDados>> | (ComVersao & { comida: string[] })) => enviar<Gravado>('PUT', `${BASE}/luz/casos/${id(c)}`, corpo),
  passo: (c: string, corpo: ReturnType<typeof corpoDoPasso> | ReturnType<typeof corpoDoConsertoAntes>) => enviar<Gravado>('POST', `${BASE}/luz/casos/${id(c)}/passo`, corpo),
  desfazerPasso: (c: string, corpo: ComVersao & { id: string; passoId: string }) => enviar<Gravado>('POST', `${BASE}/luz/casos/${id(c)}/desfazer`, corpo),

  // Configurações › Manutenção
  ajustes: (lojaId?: string | null) => pedir<AjustesDaNuvemNaTela>(`${BASE}/ajustes${consulta({ lojaId })}`),
  mudarAjustes: (corpo: NonNullable<ReturnType<typeof corpoDosAjustesDaNuvem>>) => enviar<AjustesDaNuvemNaTela>('PUT', `${BASE}/ajustes`, corpo),
};
