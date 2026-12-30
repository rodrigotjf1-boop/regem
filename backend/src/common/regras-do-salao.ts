import { ehServidorLocal } from './modo';

// AS REGRAS DO SALÃO (fases ST1 e ST2; migs 649 e 658) vistas de fora do módulo delas, que só sobe na nuvem: a chave que liga a peça. O
// servidor da loja não lê a chave: o que liga o aviso da conta lá é a linha que a nuvem deriva e que desce pelo sync (`salao_na_conta`).

/** Nasce desligada: quem liga é a DMS, com `REGRAS_DO_SALAO=1` no serviço da nuvem. No servidor da loja não existe. */
export function regrasDoSalaoDisponivel(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = String(env.REGRAS_DO_SALAO ?? '').trim().toLowerCase();
  return !ehServidorLocal() && (v === '1' || v === 'true' || v === 'sim');
}
