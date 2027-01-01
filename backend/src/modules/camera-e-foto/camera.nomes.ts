// OS NOMES DA CONFERÊNCIA PELA FOTO E PELO CAIXA: as listas fechadas e os caminhos das telas. Sem nenhum `import`, de propósito: a lista das peças do
// Mister os lê ao nascer, e o resto desta pasta usa serviços que dependem dele. Um `import` aqui fecha a volta, e uma das duas pontas nasce vazia.

export const ONDE_FICAM_AS_FOTOS = 'Checklist & registros › Fotos';
export const ROTA_DAS_FOTOS = '/docs?aba=fotos';
export const ONDE_FICA_O_CAIXA = 'Relatórios › Cancelamentos de itens › Caixa e câmera';
export const ROTA_DO_CAIXA = '/vendas/remocoes?parte=caixa';

/** O que se pergunta das fotos na conversa. `comida`: se a comida da foto está boa, o que nunca se responde pela foto. */
export const ASSUNTOS_DAS_FOTOS = ['fotos', 'comida'] as const;
/** E do caixa, só o presidente. `quem`: quem estava no turno, o que nunca se responde por aqui. */
export const ASSUNTOS_DO_CAIXA = ['caixa', 'quem', 'video', 'ligar'] as const;

export const QUANDO_MANDAR = ['agora', 'turno'] as const;
export const MOTIVOS_DA_LINHA = ['devolveu', 'errado', 'desistiu', 'outro'] as const;
export const COMO_FICOU_A_CONVERSA = ['explicado', 'acompanha'] as const;

/** "Avisar o gerente": na primeira foto diferente, na terceira, ou só no resumo da semana. */
export const AVISAR_O_GERENTE = ['primeira', 'terceira', 'semana'] as const;
export type AvisarOGerente = (typeof AVISAR_O_GERENTE)[number];
/** O número que a regra do aviso guarda (Mister › Avisos e relatórios): a partir de quantas fotos diferentes ele sai. */
export const A_PARTIR_DE_QUANTAS_FOTOS = [1, 3] as const;
export const DE_FABRICA_NAS_FOTOS = 3;
