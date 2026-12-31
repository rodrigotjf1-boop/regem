import { ehServidorLocal } from './modo';

// AS CAMPANHAS COM TETO (fases CV1 a CV3; protótipo `mockups/regem-campanhas-e-vagas.html`; mig 650) vistas de fora do módulo delas, que só
// sobe na nuvem. A chave nasce desligada, e quem liga é a DMS, no serviço da nuvem:
//
//  • `CAMPANHAS_COM_TETO=1`  a peça: a proposta da semana, o teto do mês e o resultado somado. Sem ela, Delivery › Marketing fica como
//    sempre foi.
//
// Ligada, nada muda sozinho: enquanto o presidente não escolher o teto, as campanhas e as automáticas saem como hoje. No servidor da loja a
// peça não existe: as mensagens de marketing saem pela nuvem.

const ligada = (v: string | undefined): boolean => ['1', 'true', 'sim'].includes(String(v ?? '').trim().toLowerCase());

export const campanhasComTeto = (env: NodeJS.ProcessEnv = process.env): boolean => !ehServidorLocal() && ligada(env.CAMPANHAS_COM_TETO);
