import { ehServidorLocal } from './modo';

// O APLICATIVO DO MISTER (App F1, mig 674, só nuvem) — a CHAVE GERAL.
//
// O módulo (`modules/mister/app`) só sobe na nuvem. Quem precisa saber se ele está ligado e não pode importá-lo (ERR-321) lê daqui.

/**
 * O aplicativo do Mister está ligado NESTA instalação? Só na nuvem e só com `APP_DO_MISTER=1` (o dono liga). Desligado, ninguém entra
 * e nada muda no WhatsApp nem na tela. Ligado, cada empresa ainda precisa da liberação da DMS, no console.
 */
export const appDoMisterLigado = (): boolean => !ehServidorLocal() && process.env.APP_DO_MISTER === '1';
