// As listas e os caminhos que o pedido à IA do Mister lê ao carregar (CX5). Este arquivo não importa nada, de propósito: os outros desta pasta chegam, pela
// agenda de obrigações, às regras do Mister, que leem este. Com o laço, a lista chegaria lá ainda sem existir.

/** O que foi uma retirada de sócio. */
export const O_QUE_E_A_RETIRADA = ['pro_labore', 'lucro', 'adiantamento', 'conta_da_empresa'] as const;
export type OQueEARetirada = (typeof O_QUE_E_A_RETIRADA)[number];

/** O que se pergunta do caixa. */
export const ASSUNTOS_DO_CAIXA = ['caixa', 'limite', 'emprestimo', 'retiradas'] as const;
export type AssuntoDoCaixa = (typeof ASSUNTOS_DO_CAIXA)[number];

export const ONDE_FICA = 'Financeiro › Contas a pagar › Caixa dos próximos dias';
export const ONDE_FICA_O_CUSTO = 'Financeiro › Contas a pagar › Quanto custa o dinheiro';
export const ONDE_FICAM_AS_RETIRADAS = `${ONDE_FICA}, em "Retiradas dos sócios"`;
