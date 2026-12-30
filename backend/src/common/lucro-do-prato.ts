import { ehServidorLocal } from './modo';

// LUCRO DE CADA PRATO (fases LP1 e LP2 do protótipo `mockups/regem-lucro-do-prato-e-taxas.html`, LP-1 a LP-8 e LP-14; mig 645, só
// nuvem) — a CHAVE.
//
// O módulo que faz a conta, muda o preço com a prévia e o PIN e percebe o custo que mudou na nota é `modules/lucro-do-prato`, e só sobe
// na NUVEM. Quem sobe também no servidor da loja não importa aquele módulo (ERR-321): lê só esta chave.
//
// DESLIGADA (o padrão), nada muda: a aba "Lucro de cada prato" não aparece em Delivery › Gestão do catálogo, o aviso não existe no
// Mister, e nenhuma rotina lê custo nem venda. O lápis de "Produtos e preços" e a calculadora de preço são os de sempre.

/** Ligada NESTA instalação? Só na nuvem e só com `LUCRO_DO_PRATO=1` (o dono liga). No servidor da loja é sempre não. */
export const lucroDoPratoLigado = (): boolean => !ehServidorLocal() && process.env.LUCRO_DO_PRATO === '1';
