import { ehServidorLocal } from './modo';

// O CAIXA CONFERIDO (fase OL2; mig 654) visto de fora do módulo dele, que só sobe na nuvem: a chave que liga os turnos fora do comum, só para o
// presidente.

/** Nasce desligada: quem liga é a DMS, com `CAIXA_CONFERIDO=1` no serviço da nuvem. No servidor da loja é sempre "não". */
export function caixaConferidoDisponivel(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = String(env.CAIXA_CONFERIDO ?? '').trim().toLowerCase();
  return !ehServidorLocal() && (v === '1' || v === 'true' || v === 'sim');
}
