import { TIPOS_DE_EQUIPAMENTO } from '../cozinha/cozinha-contas';
import { NOME_DO_TIPO as NOME_NA_COZINHA } from '../cozinha/cozinha-textos';
import type { Prazo } from './manutencao-contas';

// OS APARELHOS E OS SERVIÇOS QUE A LOJA PODE ESCOLHER, com o prazo de cada um e DE ONDE ELE VEIO (MT-3).
//
//  • Um prazo só entra aqui como REFERÊNCIA, com o nome de quem a escreveu e o endereço: nunca é lei, e a tela diz isso.
//  • O prazo que é regra da cidade ou do estado não mora aqui: vem de `vencimento_regra`, com a norma e o dia da conferência (a DMS muda
//    pelo console). Aqui só se diz QUAL regra procurar.
//  • O que o manual diz, só a pessoa sabe: ela escreve o número, e a origem é "Manual do fabricante".
//  • Moto e carro ficam de fora (MT-14).

// ───────────────────────────────────────────── os aparelhos ─────────────────────────────────

/** Os quatro da cozinha são os mesmos das medidas (um cadastro só); os outros só têm manutenção. */
export const TIPOS_DE_APARELHO = [...TIPOS_DE_EQUIPAMENTO, 'ar', 'coifa', 'fritadeira', 'fogao', 'moedor', 'outro'] as const;
export type TipoDeAparelho = (typeof TIPOS_DE_APARELHO)[number];
export const ehTipoDeAparelho = (v: unknown): v is TipoDeAparelho => (TIPOS_DE_APARELHO as readonly unknown[]).includes(v);
/** O tipo que outra versão do Regem gravou, e que esta não conhece, vale como "outro": o aparelho aparece do mesmo jeito. */
export const tipoConhecido = (v: unknown): TipoDeAparelho => (ehTipoDeAparelho(v) ? v : 'outro');

export const NOME_DO_TIPO: Record<TipoDeAparelho, string> = {
  ...NOME_NA_COZINHA,
  ar: 'Ar-condicionado',
  coifa: 'Coifa e duto',
  fritadeira: 'Fritadeira',
  fogao: 'Fogão, chapa ou forno',
  moedor: 'Moedor, serra fita ou amaciador',
  outro: 'Outro aparelho',
};
export const pedePotencia = (tipo: TipoDeAparelho): boolean => tipo === 'ar';

// ───────────────────────────────────────────── os serviços ──────────────────────────────────

export interface Referencia {
  prazo: Prazo;
  nome: string;
  url: string;
}

export interface ServicoDoCatalogo {
  chave: string;
  que: string;
  /** O nome na agenda quando não é de um aparelho da lista. Nulo = só existe num aparelho cadastrado. */
  nome: string | null;
  /** De que aparelhos. Vazio = de nenhum: é da loja. Nulo = de qualquer um. */
  tipos: readonly TipoDeAparelho[] | null;
  empresa: boolean;
  /** Com quantos dias de folga uma empresa costuma precisar ser chamada. Nulo = a equipe faz: vale a folga do ajuste da loja. */
  folga: number | null;
  referencia: Referencia | null;
  /** O tipo da regra por cidade ou estado (`vencimento_regra`). */
  regra: string | null;
  /** O que a origem diz quando quem escolheu o número foi a loja. */
  daLoja: string;
  /** O tipo do papel que este serviço deixa (`TIPOS_DE_PAPEL`, em Vencimentos). A agenda só aponta para lá (MT-2). */
  papel: string | null;
  quandoEncher: boolean;
  /** O que acontece quando o prazo não dá. Nulo = não se anota. */
  falha: string | null;
  vez: readonly [string, string];
  /** O que a foto do "já foi feito" mostra. */
  foto: string;
  dica: string | null;
}

export const A_LOJA_ESCOLHEU = 'A loja escolheu';
export const DO_MANUAL = 'Manual do fabricante';

/** O contrato da limpeza das cozinhas dos quartéis do Corpo de Bombeiros do Rio de Janeiro: caixa de gordura e exaustão. */
const DOS_BOMBEIROS_DO_RIO = 'https://intranet.cbmerj.rj.gov.br/sistemas/download_edital/1615/2021100410353808c36e8ef4e9fee326d5490d419874f42.pdf';

const FOTO_DO_LAUDO = 'Foto do laudo ou do certificado';
const FOTO_DO_RECIBO = 'Foto do recibo';
const FOTO_DE_COMO_FICOU = 'Foto de como ficou';

const DE_FABRICA = {
  nome: null,
  empresa: false,
  folga: null,
  referencia: null,
  regra: null,
  daLoja: A_LOJA_ESCOLHEU,
  papel: null,
  quandoEncher: false,
  falha: null,
  vez: ['vez', 'vezes'],
  foto: FOTO_DE_COMO_FICOU,
  dica: null,
} satisfies Omit<ServicoDoCatalogo, 'chave' | 'que' | 'tipos'>;

export const SERVICOS: readonly ServicoDoCatalogo[] = [
  {
    ...DE_FABRICA,
    chave: 'gordura',
    que: 'Limpeza',
    nome: 'Caixa de gordura',
    tipos: [],
    empresa: true,
    folga: 10,
    referencia: { prazo: { n: 90, u: 'dia' }, nome: 'Referência dos bombeiros do Rio: até 3 meses', url: DOS_BOMBEIROS_DO_RIO },
    falha: 'entupiu',
    vez: ['limpeza', 'limpezas'],
    foto: FOTO_DO_RECIBO,
    dica: 'A regra nacional pede a limpeza de tempos em tempos, sem dizer o número.',
  },
  {
    ...DE_FABRICA,
    chave: 'duto',
    que: 'Limpeza do duto, com laudo',
    nome: 'Coifa e duto',
    tipos: ['coifa'],
    empresa: true,
    folga: 20,
    referencia: { prazo: { n: 6, u: 'mes' }, nome: 'Referência dos bombeiros do Rio: até 6 meses', url: DOS_BOMBEIROS_DO_RIO },
    regra: 'coifa',
    papel: 'coifa',
    vez: ['limpeza', 'limpezas'],
    foto: FOTO_DO_LAUDO,
    dica: 'O filtro e a calha, que são de todo dia, continuam em Checklist & registros.',
  },
  {
    ...DE_FABRICA,
    chave: 'termometro',
    que: 'Calibração, com certificado',
    nome: 'Termômetro espeto',
    tipos: [],
    empresa: true,
    folga: 30,
    regra: 'termometro',
    daLoja: 'A loja escolheu: a regra nacional não dá número',
    papel: 'termometro',
    vez: ['calibração', 'calibrações'],
    foto: FOTO_DO_LAUDO,
  },
  {
    ...DE_FABRICA,
    chave: 'oleo',
    que: 'Chamar a coleta',
    nome: 'Óleo usado',
    tipos: [],
    empresa: true,
    folga: 7,
    papel: null,
    quandoEncher: true,
    vez: ['coleta', 'coletas'],
    foto: FOTO_DO_RECIBO,
    dica: 'Óleo nunca vai para o ralo. Guarde o recibo da coleta.',
  },
  {
    ...DE_FABRICA,
    chave: 'ar_filtro',
    que: 'Lavar os filtros',
    nome: 'Ar-condicionado',
    tipos: ['ar'],
    vez: ['lavagem', 'lavagens'],
  },
  {
    ...DE_FABRICA,
    chave: 'ar_limpeza',
    que: 'Limpeza geral',
    nome: 'Ar-condicionado',
    tipos: ['ar'],
    empresa: true,
    folga: 30,
    regra: 'pmoc',
    papel: 'pmoc',
    falha: 'deu problema',
    vez: ['limpeza', 'limpezas'],
    foto: FOTO_DO_LAUDO,
  },
  {
    ...DE_FABRICA,
    chave: 'degelo',
    que: 'Tirar o gelo e limpar',
    tipos: ['gelo', 'frio'],
    falha: 'encheu de gelo',
    vez: ['limpeza', 'limpezas'],
  },
  {
    ...DE_FABRICA,
    chave: 'moedor',
    que: 'Conferir a proteção e a parada',
    tipos: ['moedor'],
    daLoja: 'A loja escolheu: a norma das máquinas pede a proteção sempre no lugar, sem dizer de quanto em quanto tempo conferir',
    vez: ['conferência', 'conferências'],
  },
  {
    ...DE_FABRICA,
    chave: 'revisao',
    que: 'Revisão do técnico',
    tipos: null,
    empresa: true,
    folga: 15,
    falha: 'quebrou',
    vez: ['revisão', 'revisões'],
    foto: FOTO_DO_RECIBO,
  },
  { ...DE_FABRICA, chave: 'outro', que: '', nome: '', tipos: null, falha: 'deu problema' },
];

const PELA_CHAVE = new Map(SERVICOS.map((s) => [s.chave, s]));
/** A chave que outra versão do Regem gravou, e que esta não conhece, vale como "outro serviço", com o nome que está gravado. */
export const servicoDaChave = (chave: string): ServicoDoCatalogo => PELA_CHAVE.get(chave) ?? PELA_CHAVE.get('outro')!;
export const ehServico = (chave: unknown): chave is string => typeof chave === 'string' && PELA_CHAVE.has(chave);

/** O serviço serve a este aparelho? `null` = não é de um aparelho: só o que tem nome próprio. */
export const serveAoAparelho = (s: ServicoDoCatalogo, tipo: TipoDeAparelho | null): boolean =>
  tipo === null ? s.nome !== null : s.tipos === null || s.tipos.includes(tipo);
