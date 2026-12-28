// A PAUSA PARA CONFERIR O ENDEREÇO (28/12/2026; mig 652). O pedido do Anota AI que parece fora da área de entrega entra com um aviso
// na cozinha por 10 minutos, enquanto a equipe confere. A trava é a do pedido em alteração (mig 517); ela se reconhece pelo "quer",
// que é o MESMO texto do servidor (`backend/src/common/conferir-endereco.ts`). Passou a hora sem resposta, o pedido segue sozinho.
export const QUER_CONFERIR_ENDERECO = 'Conferir o endereço antes de fazer: parece fora da área de entrega';

export const ehPausaDoEndereco = (quer: unknown): boolean => String(quer ?? '').trim() === QUER_CONFERIR_ENDERECO;
