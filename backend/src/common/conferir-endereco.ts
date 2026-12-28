// A PAUSA PARA CONFERIR O ENDEREÇO (o "sim" do dono de 28/12/2026; mig 652). O pedido de entrega do Anota AI que parece fora das
// áreas da loja entra com um aviso na cozinha por 10 minutos, enquanto uma pessoa confere. A trava é a do pedido em alteração
// (mig 517) e se reconhece pelo "quer", que é o MESMO texto da tela (`frontend/src/lib/pausa-do-endereco.ts`). O servidor da loja
// numa versão sem esta tela mostra o texto como veio: por isso ele se explica sozinho.
export const QUER_CONFERIR_ENDERECO = 'Conferir o endereço antes de fazer: parece fora da área de entrega';

export const ehTravaDeEndereco = (quer: unknown): boolean => String(quer ?? '').trim() === QUER_CONFERIR_ENDERECO;

/** Quanto a cozinha espera a conferência: passou, o pedido segue sozinho (2 em cada 3 avisos são endereço bom). */
export const MINUTOS_PARA_CONFERIR_O_ENDERECO = 10;

/** O tipo do caso no Atendimento. */
export const TIPO_FORA_DA_AREA = 'fora_da_area';
