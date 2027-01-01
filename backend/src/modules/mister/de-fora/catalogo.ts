import type { CatalogoDePropostas, NivelDeEfeito, Produto } from '../../../dms/integracao-dms';

// O CATÁLOGO FECHADO DAS SUGESTÕES DOS OUTROS SISTEMAS (Padrão DMS, §15.6) — só os nomes, sem banco e sem importar o Mister.
//
//  • O que cada sistema pode mandar e o que cada opção pode fazer mora AQUI e muda por PR. Preço, dinheiro, mensagem a cliente e cancelamento não estão nele,
//    e o `catalogo.spec.ts` trava a lista inteira de efeitos: o que entrar de novo reprova até alguém decidir.
//  • O nível é do efeito: a mesma ação pede a mesma prova, venha de qual sistema vier.
//  • Cada fato tem nome fechado. O que vem a mais fica de fora, da mensagem e da conversa.

/** Quem manda sugestão ao Mister, com o nome como a loja conhece. */
export const SISTEMAS = { orzuni: 'Orzuni', gogem: 'GoGeM', regemboard: 'RegeMBoard', regemcast: 'RegemCast' } as const satisfies Partial<Record<Produto, string>>;
export type SistemaDeFora = keyof typeof SISTEMAS;
export const SISTEMAS_DE_FORA = Object.keys(SISTEMAS) as SistemaDeFora[];
export const ehSistemaDeFora = (x: unknown): x is SistemaDeFora => typeof x === 'string' && Object.prototype.hasOwnProperty.call(SISTEMAS, x);

/** Com o artigo, no meio da frase: "o Orzuni". */
export const oSistema = (s: SistemaDeFora): string => `o ${SISTEMAS[s]}`;
export const doSistema = (s: SistemaDeFora): string => `do ${SISTEMAS[s]}`;

const EFEITOS = {
  /** Põe o item de volta no ar no iFood, pela fila do Orzuni: o mesmo que o botão da Gestão do catálogo. */
  religar_no_ifood: 'toque',
  /** Abre um pedido em Manutenção. */
  pedir_manutencao: 'toque',
  /** Só abre o RegemCast: aprovar é lá, e o Regem não aprova nada. */
  aprovar_no_regemcast: 'so_na_tela',
} as const satisfies Record<string, NivelDeEfeito>;
export type EfeitoDeFora = keyof typeof EFEITOS;
export const ehEfeitoDeFora = (x: unknown): x is EfeitoDeFora => typeof x === 'string' && Object.prototype.hasOwnProperty.call(EFEITOS, x);

/** O que um fato pode ser. `nome`: texto de fora, limpo e curto. `instante`: um dia ou uma hora em UTC. `motivo`: uma palavra da lista. */
export type FormaDoFato =
  | { forma: 'nome'; letras: number }
  | { forma: 'codigo' }
  | { forma: 'instante' }
  | { forma: 'inteiro'; ate: number }
  | { forma: 'motivo'; frases: Readonly<Record<string, string>> };
export type FatoDoTipo = FormaDoFato & { precisa?: true };

/** Por que o item saiu do ar, pelo que o iFood respondeu. A palavra fora da lista não aparece. */
const POR_QUE_O_ITEM = {
  pausado: 'está pausado no iFood',
  categoria_pausada: 'a categoria dele está pausada no iFood',
  sem_horario: 'o horário dele no iFood não vale agora',
  grupo_sem_opcao: 'um grupo obrigatório dele ficou sem opção no iFood',
  recusado: 'o iFood não aceitou o item como está',
} as const;
const POR_QUE_O_APARELHO = {
  sem_sinal: 'parou de dar sinal',
  desligado: 'foi desligado',
  travado: 'está ligado, mas travado',
  sem_internet: 'ficou sem internet',
} as const;
const DO_APARELHO = { aparelho_nome: { forma: 'nome', letras: 40, precisa: true }, desde: { forma: 'instante', precisa: true }, motivo: { forma: 'motivo', frases: POR_QUE_O_APARELHO } } as const;

type Definicao = {
  versao: number;
  /** Um sistema só: quem percebe é quem manda. */
  sistema: SistemaDeFora;
  efeitos: readonly EfeitoDeFora[];
  fatos: Readonly<Record<string, FatoDoTipo>>;
  /** O aviso do Mister. */
  aviso: string;
  /** Falso: a empresa inteira pode não ter loja (o RegemCast). */
  pedeLoja: boolean;
};

const TIPOS = {
  'cardapio.item_fora_do_ar': {
    versao: 1, sistema: 'orzuni', efeitos: ['religar_no_ifood'], aviso: 'item_fora_do_ar', pedeLoja: true,
    fatos: { produto_codigo: { forma: 'codigo', precisa: true }, produto_nome: { forma: 'nome', letras: 60, precisa: true }, desde: { forma: 'instante', precisa: true }, motivo: { forma: 'motivo', frases: POR_QUE_O_ITEM } },
  },
  'totem.parado': { versao: 1, sistema: 'gogem', efeitos: ['pedir_manutencao'], aviso: 'totem_parado', pedeLoja: true, fatos: DO_APARELHO },
  'tv.parada': { versao: 1, sistema: 'regemboard', efeitos: ['pedir_manutencao'], aviso: 'tv_parada', pedeLoja: true, fatos: DO_APARELHO },
  'campanha.espera_aprovacao': {
    versao: 1, sistema: 'regemcast', efeitos: ['aprovar_no_regemcast'], aviso: 'campanha_espera', pedeLoja: false,
    fatos: {
      campanha_nome: { forma: 'nome', letras: 60, precisa: true }, pessoas: { forma: 'inteiro', ate: 10_000_000, precisa: true },
      custo_estimado_centavos: { forma: 'inteiro', ate: 100_000_000_00 }, vence_em: { forma: 'instante' }, desde: { forma: 'instante' },
    },
  },
} as const satisfies Record<string, Definicao>;

export type TipoDeFora = keyof typeof TIPOS;
export const TIPOS_DE_FORA = Object.keys(TIPOS) as TipoDeFora[];
export const ehTipoDeFora = (x: unknown): x is TipoDeFora => typeof x === 'string' && Object.prototype.hasOwnProperty.call(TIPOS, x);
export const doTipo = (t: TipoDeFora): Definicao => TIPOS[t];
export type AvisoDeFora = (typeof TIPOS)[TipoDeFora]['aviso'];
export const AVISOS_DE_FORA = TIPOS_DE_FORA.map((t) => TIPOS[t].aviso) as AvisoDeFora[];
export const tipoDoAviso = (a: AvisoDeFora): TipoDeFora => TIPOS_DE_FORA.find((t) => TIPOS[t].aviso === a)!;
export const ehAvisoDeFora = (x: unknown): x is AvisoDeFora => (AVISOS_DE_FORA as readonly unknown[]).includes(x);
export const nivelDoEfeito = (e: EfeitoDeFora): NivelDeEfeito => EFEITOS[e];

/** O mesmo catálogo, na forma que o pacote comum confere. */
export const CATALOGO_DE_FORA: CatalogoDePropostas = {
  tipos: Object.fromEntries(TIPOS_DE_FORA.map((t) => [t, { versao: TIPOS[t].versao, produtos: [TIPOS[t].sistema], efeitos: TIPOS[t].efeitos }])),
  efeitos: EFEITOS,
};

/** Onde se aprova a campanha. O endereço é do código: nunca o que veio na sugestão. */
export const ENDERECO_DO_REGEMCAST = 'https://cast.dmsregem.com/campanhas/para-aprovar';

// ─── Os nomes que a conversa usa ─────────────────────────────────────────────

/** A consulta é uma só para os quatro. */
export const FERRAMENTA_DE_FORA = 'ver_outros_sistemas' as const;
export const ASSUNTOS_DE_FORA = ['tudo', 'ifood', 'totem', 'tv', 'campanha'] as const;
export type AssuntoDeFora = (typeof ASSUNTOS_DE_FORA)[number];
export const TIPO_DO_ASSUNTO: Record<Exclude<AssuntoDeFora, 'tudo'>, TipoDeFora> = {
  ifood: 'cardapio.item_fora_do_ar', totem: 'totem.parado', tv: 'tv.parada', campanha: 'campanha.espera_aprovacao',
};
export const ACOES_DE_FORA = ['sugestao_religar', 'sugestao_manutencao', 'sugestao_deixar'] as const;
export type AcaoDeFora = (typeof ACOES_DE_FORA)[number];

export const ONDE_FICAM_AS_SUGESTOES = 'Mister › Para você';
export const ROTA_DAS_SUGESTOES = '/mister?parte=para-voce';
