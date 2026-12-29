import { conflito, naoAchei } from '../compras-prontas.comum';

// As recusas das diferenças e das mensagens da entrega, com o motivo em `code`. Cada uma mora num lugar só: a porta, a prévia e o envio dizem a mesma.

/** A cobrança ou o recado já saiu, foi trocado por outro ou ficou sem nada dentro. */
export function exigirAberta(situacao: string, quantas: number): void {
  if (situacao !== 'aberto' || !quantas) throw conflito('Esta mensagem não está mais aberta. Volte à lista e confira a situação de agora.', 'MENSAGEM_FECHADA');
}

export const naoAcheiADiferenca = () => naoAchei('Esta diferença não existe mais. O recebimento dela pode ter sido corrigido.', 'DIFERENCA_NAO_ENCONTRADA');
