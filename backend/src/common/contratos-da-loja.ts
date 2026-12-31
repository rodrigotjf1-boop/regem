import { ehServidorLocal } from './modo';

// OS CONTRATOS DA LOJA (fases CX3 e CX4 do protótipo `mockups/regem-caixa-e-contratos.html`; mig 660, só nuvem) — a CHAVE.
//
// O módulo (`modules/contratos-da-loja`) só sobe na nuvem. Quem precisa saber se ele está ligado e não pode importá-lo (ERR-321) lê daqui.

/** Os contratos da loja estão ligados NESTA instalação? Só na nuvem e só com `CONTRATOS_DA_LOJA=1` (o dono liga). Desligados, nada muda. */
export const contratosDaLojaLigado = (): boolean => !ehServidorLocal() && process.env.CONTRATOS_DA_LOJA === '1';
