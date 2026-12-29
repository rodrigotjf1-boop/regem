import { ehServidorLocal } from './modo';

// QUANDO O FISCAL CHEGA (protótipo `mockups/regem-quando-o-fiscal-chega.html`; mig 633, só nuvem) — a CHAVE, numa função só.
//
// O módulo é `modules/fiscalizacao`, e só sobe na NUVEM. Vencimentos e os avisos do Mister sobem com ele ou sem ele: eles só leem esta chave.
// DESLIGADA (o padrão), nada muda: o auto de infração fica em Vencimentos como sempre, com a folga e o aviso de sempre.

/** A Fiscalização está ligada NESTA instalação? Só na nuvem e só com `FISCALIZACAO=1` (o dono liga). No servidor da loja é sempre não. */
export const fiscalizacaoLigada = (): boolean => !ehServidorLocal() && String(process.env.FISCALIZACAO ?? '').trim() === '1';
