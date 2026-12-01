// A PAUSA DO CANCELAMENTO PEDIDO PELO CLIENTE (C12 da Q3 — `mockups/regem-cancelamento-pelo-cliente.html`, aprovado em
// 30/11/2026). A trava é a do pedido em alteração (mig 517); ela se reconhece pelo "quer", que é o MESMO texto do servidor
// (`backend/src/common/cancelamento-pelo-cliente.ts`, `QUER_CANCELAR`). O prazo dela é técnico (12 h — "sem prazo" na
// decisão CP-4): a tela nunca mostra "até HH:MM" nessa pausa.
export const QUER_CANCELAR = 'Cancelar o pedido';

export const ehPausaDeCancelar = (quer: unknown): boolean => String(quer ?? '').trim() === QUER_CANCELAR;
