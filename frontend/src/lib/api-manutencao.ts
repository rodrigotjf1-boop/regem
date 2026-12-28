// CLIENTE DA API DA MANUTENÇÃO PREVENTIVA (fase M1; protótipo `mockups/regem-manutencao-preventiva.html`): a agenda, os aparelhos e os
// ajustes. Os pedidos de manutenção continuam no `api.ts`. As chamadas são as da cozinha (`api-cozinha.ts`): cada uma tem prazo, roda também no
// servidor da loja, e a que não teve resposta se repete com o mesmo id, sem entrar duas vezes.
import { consulta, enviar, pedir, PRAZO_DA_FOTO } from './api-cozinha';
import type {
  AjustesNaTela,
  corpoDaProposta,
  corpoDoAparelhoMudado,
  corpoDoAparelhoNovo,
  corpoDoFeito,
  corpoDosAjustes,
  corpoDoServicoMudado,
  corpoDoServicoNovo,
  Gravado,
  LeituraDaEtiqueta,
  TarefaAchada,
  TelaDaAgenda,
  TelaDasOpcoes,
  TelaDoAparelho,
  TelaDosAparelhos,
  TelaDoServico,
  TelaDoTurno,
} from './manutencao';

const id = encodeURIComponent;
/** Toda gravação leva a versão que a pessoa viu: alguém mudou no meio, o servidor avisa e nada entra por cima. */
type ComVersao = { versao: string };

export const apiManutencao = {
  // Tarefas › Manutenção › Agenda, e o bloco de Tarefas
  agenda: () => pedir<TelaDaAgenda>('/manutencao/agenda'),
  turno: () => pedir<TelaDoTurno>('/manutencao/agenda/turno'),
  opcoes: (lojaId?: string | null) => pedir<TelaDasOpcoes>(`/manutencao/agenda/opcoes${consulta({ lojaId })}`),
  servico: (s: string) => pedir<TelaDoServico>(`/manutencao/agenda/${id(s)}`),
  incluirServico: (corpo: ReturnType<typeof corpoDoServicoNovo>) => enviar<Gravado>('POST', '/manutencao/agenda', corpo),
  mudarServico: (s: string, corpo: NonNullable<ReturnType<typeof corpoDoServicoMudado>> | ReturnType<typeof corpoDaProposta> | (ComVersao & ({ emUso: boolean } | { tem: number }))) =>
    enviar<Gravado>('PUT', `/manutencao/agenda/${id(s)}`, corpo),
  feito: (s: string, corpo: ReturnType<typeof corpoDoFeito>) => enviar<Gravado>('POST', `/manutencao/agenda/${id(s)}/feito`, corpo),
  falha: (s: string, corpo: ComVersao & { id: string; dia: string; nota?: string }) => enviar<Gravado>('POST', `/manutencao/agenda/${id(s)}/falha`, corpo),
  desfazer: (s: string, corpo: ComVersao & { id: string; registroId: string; motivo: string }) => enviar<Gravado>('POST', `/manutencao/agenda/${id(s)}/desfazer`, corpo),

  // Tarefas › Manutenção › Aparelhos
  aparelhos: () => pedir<TelaDosAparelhos>('/manutencao/aparelhos'),
  aparelho: (a: string) => pedir<TelaDoAparelho>(`/manutencao/aparelhos/${id(a)}`),
  incluirAparelho: (corpo: ReturnType<typeof corpoDoAparelhoNovo>) => enviar<Gravado>('POST', '/manutencao/aparelhos', corpo),
  mudarAparelho: (a: string, corpo: NonNullable<ReturnType<typeof corpoDoAparelhoMudado>> | (ComVersao & { emUso: boolean })) => enviar<Gravado>('PUT', `/manutencao/aparelhos/${id(a)}`, corpo),
  parada: (a: string, corpo: ComVersao & { id: string; tipo: 'parou' | 'voltou'; dia: string; nota?: string }) => enviar<Gravado>('POST', `/manutencao/aparelhos/${id(a)}/parada`, corpo),
  mudarDeLoja: (a: string, corpo: ComVersao & { id: string; lojaId: string; nome?: string }) => enviar<Gravado>('POST', `/manutencao/aparelhos/${id(a)}/loja`, corpo),
  lerEtiqueta: (arquivo: File) => pedir<LeituraDaEtiqueta>('/manutencao/aparelhos/etiqueta', { metodo: 'POST', arquivo, prazo: PRAZO_DA_FOTO }),
  /** A foto do "já foi feito" sobe antes da anotação, que leva só o endereço dela. */
  subirFoto: (arquivo: File) => pedir<{ url: string }>('/midia/upload', { metodo: 'POST', arquivo, prazo: PRAZO_DA_FOTO }),

  // Configurações › Manutenção
  ajustes: (lojaId?: string | null) => pedir<AjustesNaTela>(`/manutencao/ajustes${consulta({ lojaId })}`),
  procurar: (q: { lojaId?: string; busca?: string }) => pedir<{ itens: TarefaAchada[]; temMais: boolean }>(`/manutencao/ajustes/procurar${consulta(q)}`),
  mudarAjustes: (corpo: NonNullable<ReturnType<typeof corpoDosAjustes>>) => enviar<AjustesNaTela>('PUT', '/manutencao/ajustes', corpo),
};
