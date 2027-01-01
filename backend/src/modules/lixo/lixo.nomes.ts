// OS NOMES DO LIXO: as listas fechadas e os caminhos das telas. Sem nenhum `import`, de propósito: a lista das peças do Mister os lê ao nascer, e o
// resto desta pasta usa o relógio do Mister. Um `import` aqui fecha a volta, e uma das duas pontas nasce vazia.

export const ONDE_FICA_O_LIXO = 'Estoque › Desperdício';
export const ROTA_DO_LIXO = '/operacao?aba=desperdicio&parte=lixo';
/** No alto da tela, acima das partes: "O que sobrou hoje?". */
export const ROTA_DA_SOBRA = '/operacao?aba=desperdicio';
export const ROTA_DAS_DOACOES = '/operacao?aba=desperdicio&parte=doacoes';

/** O que se pergunta na conversa: o que foi no mês, o que vence antes de ser usado, e o que sobrou hoje. */
export const ASSUNTOS_DO_LIXO = ['mes', 'vence', 'sobra'] as const;
/** Para onde foi o que sobrou, com as palavras da conversa. */
export const DESTINOS_DA_SOBRA = ['lixo', 'guardado', 'nada'] as const;

export const ACOES_DO_LIXO = ['lixo_sobra', 'lixo_primeiro', 'lixo_testar'] as const;
export const AVISOS_DO_LIXO = ['lixo_vence', 'lixo_sobrou'] as const;
