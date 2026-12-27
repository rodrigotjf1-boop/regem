import { ehServidorLocal } from './modo';

// COMPRAS PRONTAS (fase F1 do protótipo `mockups/regem-compras-e-fornecedores.html`, CF-1 a CF-15; mig 623, só nuvem) — a CHAVE.
//
// O módulo que faz a conta do pedido, guarda o rascunho por fornecedor e compara os preços é `modules/compras-prontas`, e só sobe na
// NUVEM. Quem sobe também no servidor da loja (Pedidos, Fornecedores, Recebimento) não importa aquele módulo (ERR-321): lê só esta
// chave.
//
// DESLIGADA (o padrão), nada muda: Estoque › Pedidos sugere o que está abaixo do mínimo, como sempre, a aba Preços não aparece, e
// nenhuma rotina lê o estoque nem o arquivo da Conab.

/** Ligada NESTA instalação? Só na nuvem e só com `COMPRAS_PRONTAS=1` (o dono liga). No servidor da loja é sempre não. */
export const comprasProntasLigada = (): boolean => !ehServidorLocal() && process.env.COMPRAS_PRONTAS === '1';
