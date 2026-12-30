import { ehServidorLocal } from './modo';

// O CAIXA DOS PRÓXIMOS DIAS (fases CX1 e CX2 do protótipo `mockups/regem-caixa-e-contratos.html`; mig 648, só nuvem) — a CHAVE.
//
// O módulo (`modules/caixa-90-dias`) só sobe na nuvem. Quem precisa saber se ele está ligado e não pode importá-lo (ERR-321) lê daqui.

/** O caixa de 90 dias está ligado NESTA instalação? Só na nuvem e só com `CAIXA_90_DIAS=1` (o dono liga). Desligado, nada muda. */
export const caixa90DiasLigado = (): boolean => !ehServidorLocal() && process.env.CAIXA_90_DIAS === '1';
