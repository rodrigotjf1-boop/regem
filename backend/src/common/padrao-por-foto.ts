import { ehServidorLocal } from './modo';

// O PADRÃO POR FOTO (fase OL1; mig 654) visto de fora do módulo dele, que só sobe na nuvem: a chave que liga a foto certa e a comparação. O
// servidor da loja não lê a chave: o que liga a conferência da foto repetida lá é a linha que a nuvem deriva e que desce pelo sync (`foto_certa`).

/** Nasce desligada: quem liga é a DMS, com `PADRAO_POR_FOTO=1` no serviço da nuvem. No servidor da loja é sempre "não". */
export function padraoPorFotoDisponivel(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = String(env.PADRAO_POR_FOTO ?? '').trim().toLowerCase();
  return !ehServidorLocal() && (v === '1' || v === 'true' || v === 'sim');
}
