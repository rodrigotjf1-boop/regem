// OS NOMES DO PREPARO: as listas fechadas e o caminho da tela. Sem nenhum `import`, de propósito: a lista das peças do Mister os lê ao nascer, e o
// resto desta pasta usa o relógio do Mister. Um `import` aqui fecha a volta, e uma das duas pontas nasce vazia.

export const ONDE_FICA_O_PREPARO = 'Tarefas › Pedidos de produção';
export const ROTA_DO_PREPARO = '/ordens-producao';
/** O que se pergunta do preparo na conversa. */
export const ASSUNTOS_DO_PREPARO = ['lista', 'conta', 'erros'] as const;

export const MOTIVOS_DA_QUANTIDADE = ['Grupo ou excursão', 'Festa ou show perto', 'A loja vai fechar mais cedo', 'Outro motivo'] as const;
export const MOTIVOS_DO_DIA = ['Festa ou show perto', 'Promoção', 'Faltou outro produto'] as const;
/** O que chega ao presidente pelo WhatsApp: o resumo da semana, a lista todo dia ou nada. */
export const PRESIDENTE_RECEBE = ['semana', 'lista', 'nada'] as const;
