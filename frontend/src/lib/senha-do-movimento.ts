// A SENHA DE QUEM LIBERA na sangria e no suprimento (pedido do dono, 23/12/2026: "pedidos de sangria e suprimentos não tinha
// onde colocar a senha, feitos pelos perfis de execução"). Antes o campo só aparecia na sangria do perfil com
// `sangria_pede_senha`: o suprimento do perfil Execução (sem o caixa livre) era recusado com "requer autorização de um gerente"
// e não havia onde digitar a senha. Agora quem decide é o SERVIDOR, pela mesma regra da gravação (`pedeSenhaNoCaixa`), e manda
// no turno (`caixa.pedeSenha`); esta função só escolhe o que vale.

export type TipoDoMovimento = 'sangria' | 'suprimento';
export type PedeSenhaDoTurno = { sangria?: boolean; suprimento?: boolean } | null | undefined;

/**
 * O diálogo do movimento mostra o campo "Senha de quem libera"?
 * - o turno do servidor diz (`pedeSenha`) → vale ele;
 * - o servidor da loja antes do `.zip` (sem `pedeSenha`): a regra do login — só a sangria do perfil com `sangria_pede_senha`,
 *   nunca o presidente (o servidor antigo recusa o suprimento sem lugar para a senha, como antes);
 * - e o tipo que o servidor recusou pedindo a senha (`pediuNaRecusa`: o perfil mudou depois de a tela abrir) mostra o campo.
 */
export function movimentoPedeSenha(
  tipo: TipoDoMovimento,
  o: { doTurno: PedeSenhaDoTurno; categoria: string | null | undefined; permissoes: unknown; pediuNaRecusa?: Partial<Record<TipoDoMovimento, boolean>> },
): boolean {
  if (o.pediuNaRecusa?.[tipo]) return true;
  if (o.doTurno && typeof o.doTurno === 'object' && typeof o.doTurno[tipo] === 'boolean') return o.doTurno[tipo] === true;
  if (o.categoria === 'presidente') return false;
  return tipo === 'sangria' && (o.permissoes as { sangria_pede_senha?: unknown } | null | undefined)?.sangria_pede_senha === true;
}

/** A recusa do servidor que pede a senha ("Informe a senha de autorização."): a tela mostra o campo em vez de só recusar. */
export const recusaPedeSenha = (mensagem: string): boolean => /senha de autoriza/i.test(mensagem);
