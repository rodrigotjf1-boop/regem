// OS NOMES DO ENTREGADOR DE FORA: as listas fechadas e os caminhos das telas. Sem nenhum `import`, de propósito: a lista das peças do Mister os lê ao
// nascer, e o resto desta pasta usa serviços que dependem dele. Um `import` aqui fecha a volta, e uma das duas pontas nasce vazia.

export const ONDE_SE_LEVA = 'Delivery › Painel';
export const ROTA_DE_QUEM_LEVA = '/delivery/quem-leva';
export const ONDE_FICAM_AS_CORRIDAS = 'Delivery › Entregadores › De fora';
export const ROTA_DAS_CORRIDAS = '/delivery/entregadores?parte=defora';
export const ONDE_FICA_O_CUSTO = 'Delivery › Relatórios de entrega › De fora';
export const ROTA_DO_CUSTO = '/delivery/relatorios?parte=defora';
export const ONDE_FICAM_OS_AJUSTES = 'Delivery › Configurações › Entregador de fora';
export const ROTA_DOS_AJUSTES = '/delivery/configuracoes?aba=defora';

/** `sozinho`: se o Mister já chama sem perguntar, e o que falta para isso. */
export const ASSUNTOS_DO_DE_FORA = ['agora', 'corridas', 'custo', 'sozinho'] as const;
export const SEMANAS_DITAS = ['4', '8', '12'] as const;
/** Os serviços de entrega, quando a pessoa escolhe um. */
export const SERVICOS_DITOS = ['ifood', 'lalamove'] as const;

/** Chamar é do presidente, com o PIN. O gerente pede a ele. */
export const CHAMAR_DE_FORA = 'fora_chamar';
export const ACOES_DO_DE_FORA = [CHAMAR_DE_FORA, 'fora_pedir', 'fora_esperar', 'fora_recusar'] as const;

/** O pedido pronto que ninguém leva a tempo, o que o gerente pediu, e a corrida que não levou (ou de que não se sabe). */
export const AVISOS_DO_DE_FORA = ['pedido_sem_quem_leve', 'pediram_de_fora', 'corrida_de_fora'] as const;
