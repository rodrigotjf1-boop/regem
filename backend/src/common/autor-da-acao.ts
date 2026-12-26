import type { AuthUser } from '../auth/auth-user';

// QUEM FEZ, na hora de gravar. A sessão de suporte da DMS (F9) tem o id `sup:<técnico>`, que não é de colaborador nenhum: posto
// numa coluna `uuid`, o banco recusa a gravação inteira. A linha fica sem o id e com o nome de quem agiu.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Quem = Partial<Pick<AuthUser, 'colaboradorId' | 'nome' | 'suporte'>>;

/** O id do colaborador que fez; nulo quando foi o técnico da DMS (ou ninguém). */
export const idDoAutor = (user: Quem): string | null => (typeof user.colaboradorId === 'string' && UUID.test(user.colaboradorId) ? user.colaboradorId : null);

/** O nome de quem fez, para a linha e a trilha. O técnico da DMS aparece como suporte, nunca como alguém da loja. */
export function nomeDoAutor(user: Quem): string | null {
  if (user.suporte) return user.suporte.nome ? `Suporte da DMS (${user.suporte.nome})` : 'Suporte da DMS';
  return user.nome ?? null;
}
