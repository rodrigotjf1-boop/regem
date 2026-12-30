import { ehServidorLocal } from './modo';

// A LOJA CERTA EM TODOS OS APLICATIVOS (fases AP1 e AP2 do protótipo `mockups/regem-lojas-nos-aplicativos.html`; mig 646, só nuvem) — a
// CHAVE.
//
// O módulo que compara o iFood, a 99, o totem e a TV com o cadastro, guarda o que está errado e arruma pelos serviços de sempre é
// `modules/lojas-nos-aplicativos`, e só sobe na NUVEM. Quem sobe também no servidor da loja lê só esta chave (ERR-321).
//
// DESLIGADA (o padrão), nada muda: a aba "Arrumar nos aplicativos" e os ajustes dela não aparecem, nenhuma rotina lê aplicativo nenhum, e o
// "⏸ Pausar" do Painel do Delivery é o de sempre, ligada ou não.

/** Ligada NESTA instalação? Só na nuvem e só com `LOJAS_NOS_APLICATIVOS=1` (o dono liga). No servidor da loja é sempre não. */
export const lojasNosAplicativosLigado = (): boolean => !ehServidorLocal() && process.env.LOJAS_NOS_APLICATIVOS === '1';
