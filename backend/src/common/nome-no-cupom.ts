// O NOME DE QUEM ATENDEU, NO PAPEL DO CLIENTE (pedido do dono, 26/12/2026: "nos cupons dos clientes está saindo o nome completo do
// operador, isso é importante remover, sair só o login, que é tipo um apelido"; ERR-2024). O papel sai da loja com o cliente: vai o
// login da pessoa. Os papéis internos do caixa (sangria, fechamento, cancelamento) seguem com o nome — é por ele que se confere.

/**
 * O apelido de quem atendeu: o login (`colaborador.usuario`). Sem login, ou com um que não é apelido (e-mail, número de telefone ou
 * de documento), o primeiro nome. Nunca o nome completo. Sem nada, `null` (a linha não sai).
 */
export function apelidoNoCupom(pessoa: { usuario?: string | null; nome?: string | null } | null | undefined): string | null {
  const login = String(pessoa?.usuario ?? '').trim();
  if (login && !login.includes('@') && !/^[\d\s().+-]+$/.test(login)) return login;
  return String(pessoa?.nome ?? '').trim().split(/\s+/)[0] || null;
}
