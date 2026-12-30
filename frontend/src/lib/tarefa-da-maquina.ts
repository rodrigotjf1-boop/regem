// A TAREFA DA MÁQUINA SEM O TREINO (SST-8): o que o servidor manda junto da tarefa. A do moedor, da serra fita ou do amaciador não cai para quem
// não tem o treino da máquina: nasce sem dono, e a resposta diz por quê e quem pode recebê-la. A frase chega pronta (`tarefa-da-maquina.ts`, no
// servidor). Sem a saúde e segurança ligada, no servidor da loja e em toda outra tarefa, `treino` não vem, e a tela é a de sempre.
import { ApiError } from './api';

export interface PessoaDaTarefa {
  id: string;
  nome: string;
}
export interface TreinoDaTarefa {
  /** "Téo não tem o treino do moedor. Quem tem o treino e está no turno: Ana." */
  porque: string;
  /** Quem tem o treino e está no turno: a quem dá para passar. */
  quem: PessoaDaTarefa[];
}

const ehPessoa = (x: unknown): x is PessoaDaTarefa => typeof (x as PessoaDaTarefa | null)?.id === 'string' && typeof (x as PessoaDaTarefa).nome === 'string';

/** O `treino` de uma tarefa. Nulo: não veio, ou veio fora do formato — a tela das tarefas é a operação do dia e não para por ele (ERR-2062). */
export function treinoDe(tarefa: unknown): TreinoDaTarefa | null {
  const t = (tarefa as { treino?: { porque?: unknown; quem?: unknown } | null } | null | undefined)?.treino;
  if (typeof t?.porque !== 'string' || !t.porque) return null;
  return { porque: t.porque, quem: Array.isArray(t.quem) ? t.quem.filter(ehPessoa) : [] };
}

/** A edição que daria a tarefa a quem não tem o treino: nada mudou, e o texto do servidor diz por quê. Nulo: a falha é outra. */
export function recusaDoTreino(e: unknown): (TreinoDaTarefa & { texto: string }) | null {
  if (!(e instanceof ApiError) || e.code !== 'SEM_TREINO') return null;
  return { ...(treinoDe(e.details) ?? { porque: e.message, quem: [] }), texto: e.message };
}
