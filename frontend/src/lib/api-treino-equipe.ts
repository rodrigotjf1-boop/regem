// CLIENTE DA API DOS TREINOS (fase ST3; mig 663): as aulas de 2 minutos, os ajustes delas e a aula de quem trabalha. Só existe na nuvem, e só
// com o recurso ligado: sem ele, a porta recusa com `TREINO_INDISPONIVEL`, e a leitura da própria pessoa volta vazia.
import { consulta, enviar, pedir } from './api-cozinha';
import type { AbaDosTreinos, AjustesDoTreino, AulaNaGaveta, AulaRespondida, AulasParaMim, OrigemDaAula, ProcedimentosDaLoja, TextoDaAula, ValoresDoTreino } from './treino-equipe';

const BASE = '/treino-equipe';
const id = encodeURIComponent;
/** A IA escreve em até um minuto, e a resposta só vem depois. */
const PRAZO_DA_ESCRITA = 75_000;
const mandar = <T>(caminho: string, corpo: unknown, prazo?: number) => enviar<T>('POST', `${BASE}${caminho}`, corpo, prazo ? { prazo } : {});

type DaLoja = { lojaId: string };
type ComVersao = DaLoja & { versao: number };

export const apiTreino = {
  aba: () => pedir<AbaDosTreinos>(BASE),
  procedimentos: (lojaId: string) => pedir<ProcedimentosDaLoja>(`${BASE}/procedimentos${consulta({ lojaId })}`),
  aula: (aula: string, lojaId: string) => pedir<AulaNaGaveta>(`${BASE}/aulas/${id(aula)}${consulta({ lojaId })}`),
  nova: (corpo: DaLoja & { id: string; origem: OrigemDaAula; procedimentoId: string }) => mandar<AulaNaGaveta>('/aulas', corpo),
  mudarTexto: (aula: string, corpo: ComVersao & TextoDaAula) => mandar<AulaNaGaveta>(`/aulas/${id(aula)}/texto`, corpo),
  escrever: (aula: string, corpo: ComVersao) => mandar<AulaNaGaveta>(`/aulas/${id(aula)}/escrever`, corpo, PRAZO_DA_ESCRITA),
  /** `mesmoAssim`: a pessoa leu o que a aula diz e o procedimento não diz. */
  mandar: (aula: string, corpo: ComVersao & { marca: string; pessoas: string[]; novos: boolean; mesmoAssim?: boolean }) => mandar<AulaNaGaveta>(`/aulas/${id(aula)}/mandar`, corpo),
  lembrar: (aula: string, corpo: DaLoja) => mandar<AulaNaGaveta>(`/aulas/${id(aula)}/lembrar`, corpo),
  tirar: (aula: string, corpo: ComVersao) => mandar<{ tirada: true }>(`/aulas/${id(aula)}/tirar`, corpo),

  ajustes: (lojaId?: string | null) => pedir<AjustesDoTreino>(`${BASE}/ajustes${consulta({ lojaId })}`),
  mudarAjustes: (corpo: ComVersao & Partial<ValoresDoTreino>) => mandar<AjustesDoTreino>('/ajustes', corpo),

  /** A aula de quem entrou: só dentro do turno. */
  paraMim: () => pedir<AulasParaMim>(`${BASE}/para-mim`),
  responder: (corpo: { aulaId: string; resposta: string }) => mandar<AulaRespondida>('/para-mim/responder', corpo),
};
