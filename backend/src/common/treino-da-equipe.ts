import { ehServidorLocal } from './modo';

// O TREINO DA EQUIPE (fase ST3; mig 663) visto de fora do módulo dele, que só sobe na nuvem: a chave que liga as aulas de 2 minutos.

/** Nasce desligada: quem liga é a DMS, com `TREINO_DA_EQUIPE=1` no serviço da nuvem. No servidor da loja não existe. */
export function treinoDaEquipeDisponivel(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = String(env.TREINO_DA_EQUIPE ?? '').trim().toLowerCase();
  return !ehServidorLocal() && (v === '1' || v === 'true' || v === 'sim');
}
