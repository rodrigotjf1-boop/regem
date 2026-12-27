// QUEM ESTÁ NA EQUIPE HOJE, pelo que o cadastro, o desligamento e a admissão dizem. Sem banco. É a mesma régua dos prazos das pessoas
// (`prazos-pessoas.leitura.ts`, `montarPessoa`): a spec com banco compara as duas listas (V74).

export interface Cadastro {
  status: string;
  excluida: boolean;
  /** O último dia de trabalho, do desligamento. */
  saiuEm: string | null;
  /** O acesso já foi encerrado por um desligamento. */
  encerrouOAcesso: boolean;
  /** A admissão mais nova feita pela Contratação. */
  admissao: { inicio: string | null; pronta: boolean } | null;
  /** A loja já disse a data de admissão, nos prazos das pessoas. */
  admissaoInformada: boolean;
}

export type NaEquipe =
  /** `voltouDe`: o fim do contrato anterior, de quem saiu e voltou. `sai`: o último dia já marcado, de quem ainda trabalha. */
  | { estado: 'trabalha'; voltouDe: string | null; sai: string | null }
  | { estado: 'saiu'; saiuEm: string }
  /** Com o acesso bloqueado e sem desligamento registrado: não dá para saber se ainda trabalha. */
  | { estado: 'bloqueada' }
  /** Excluída, ou uma admissão que ainda não chegou ao primeiro dia: essa é da Contratação. */
  | { estado: 'fora' };

export function comoEstaNaEquipe(c: Cadastro, hoje: string): NaEquipe {
  const vivo = !c.excluida && c.status === 'ativo';
  // Voltou: o acesso foi encerrado no fim do contrato e a loja o liberou de novo, ou há uma admissão mais nova que a saída.
  const voltou = c.saiuEm !== null && vivo && (c.encerrouOAcesso || (c.admissao?.inicio ?? '') > c.saiuEm);
  const aindaNaoSaiu = c.saiuEm !== null && vivo && c.saiuEm >= hoje;
  if (c.saiuEm !== null && !voltou && !aindaNaoSaiu) return { estado: 'saiu', saiuEm: c.saiuEm };
  if (!vivo) return { estado: c.excluida ? 'fora' : 'bloqueada' };
  // Para quem voltou, a admissão de antes da saída não diz nada.
  const a = c.admissao && !(voltou && (c.admissao.inicio ?? '') <= c.saiuEm!) ? c.admissao : null;
  if (a && !a.pronta && !(a.inicio && a.inicio <= hoje) && !c.admissaoInformada) return { estado: 'fora' };
  return { estado: 'trabalha', voltouDe: voltou ? c.saiuEm : null, sai: voltou ? null : c.saiuEm };
}
