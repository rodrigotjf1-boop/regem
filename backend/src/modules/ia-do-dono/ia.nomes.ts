// OS NOMES DOS ASSISTENTES E DA IA DO DONO: as listas fechadas e os caminhos das telas. Sem nenhum `import`, de propósito: a lista das peças do Mister os
// lê ao nascer, e o resto desta pasta usa serviços que dependem dele. Um `import` aqui fecha a volta, e uma das duas pontas nasce vazia.

export const ONDE_FICA_A_IA = 'Configurações › Aplicativos conectados';
export const ROTA_DA_IA = '/integracoes?parte=ia';
export const ROTA_DO_QUE_ELA_LEU = '/integracoes?parte=lidas';
export const ONDE_FICA_A_VITRINE = 'Delivery › Configurações › Integrações › Assistentes de IA';
export const ROTA_DA_VITRINE = '/delivery/configuracoes?aba=integracoes&ver=assistentes';

/** O que se pergunta na conversa. `ligar`: como se liga uma IA, e o endereço dela, que nunca vai pelo WhatsApp. */
export const ASSUNTOS_DA_VITRINE = ['vitrine', 'google', 'ligar'] as const;
/** E das IAs ligadas, só o presidente. */
export const ASSUNTOS_DAS_LIGACOES = ['ligacoes', 'leituras'] as const;

export const IAS_DITAS = ['claude', 'chatgpt'] as const;
/** O que o gerente pede ao presidente, com o nome que a pessoa usa. */
export const ITENS_DITOS = ['horario', 'feriado', 'telefone', 'endereco', 'descricao', 'alergenos'] as const;

export const AVISOS_DA_IA_LIGADA = ['ia_ligada_parou', 'ia_ligada_vencendo'] as const;
