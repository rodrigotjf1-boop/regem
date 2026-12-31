import { ehServidorLocal } from './modo';

// QUANTO PREPARAR (fases QP1 e QP2 do protótipo `mockups/regem-quanto-preparar.html`, QP-1 a QP-13; mig 653, só nuvem) — a CHAVE.
//
// O módulo que refaz a conta dos dias parecidos, guarda a previsão da manhã e abre as ordens é `modules/quanto-preparar`, e só sobe na
// NUVEM. Quem sobe também no servidor da loja (os módulos ligados, Pedidos de produção) lê só esta chave.
//
// DESLIGADA (o padrão), nada muda: Tarefas › Pedidos de produção tem as três partes de sempre, e nenhuma rotina lê a venda.

/** Ligada NESTA instalação? Só na nuvem e só com `QUANTO_PREPARAR=1` (o dono liga). No servidor da loja é sempre não. */
export const quantoPrepararLigado = (): boolean => !ehServidorLocal() && process.env.QUANTO_PREPARAR === '1';
