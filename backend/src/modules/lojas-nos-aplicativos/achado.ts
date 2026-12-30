// O QUE ESTÁ ERRADO EM CADA APLICATIVO (AP1): o que é um achado, como ele se arruma e em que ordem aparece. Funções puras.

/** Os lugares que podem ficar diferentes do cadastro. O cardápio digital é o próprio Regem: não tem de quem divergir. */
export const APLICATIVOS = ['ifood', '99food', 'gogem', 'regemboard'] as const;
export type Aplicativo = (typeof APLICATIVOS)[number];
export type Lugar = Aplicativo | 'cardapio';
export const ehAplicativo = (v: unknown): v is Aplicativo => APLICATIVOS.includes(v as Aplicativo);

/** O nome sozinho, e com "no" ou "na" no meio da frase. */
export const NOME: Readonly<Record<Lugar, string>> = { ifood: 'iFood', '99food': '99', cardapio: 'Cardápio digital', gogem: 'Totem', regemboard: 'TV' };
export const NA_FRASE: Readonly<Record<Lugar, string>> = { ...NOME, cardapio: 'cardápio digital', gogem: 'totem' };
export const NO: Readonly<Record<Lugar, string>> = { ifood: 'no iFood', '99food': 'na 99', cardapio: 'no cardápio digital', gogem: 'no totem', regemboard: 'na TV' };
export const O: Readonly<Record<Lugar, string>> = { ifood: 'o iFood', '99food': 'a 99', cardapio: 'o cardápio digital', gogem: 'o totem', regemboard: 'a TV' };
/** A 99 e a TV são "ela". */
export const ehEla = (l: Lugar): boolean => l === '99food' || l === 'regemboard';

/** Do mais grave ao que pode esperar: é a ordem da lista. */
export const ASSUNTOS = ['fora_de_venda', 'loja_fechada', 'sem_estoque', 'voltou', 'preco', 'horario', 'foto', 'tv', 'feriado'] as const;
export type Assunto = (typeof ASSUNTOS)[number];

/**
 * `aberto`: pede alguém. `espera`: foi pausado à mão com o produto em falta, e só vira erro se seguir pausado depois que ele voltar.
 * `proposito`: a pessoa disse que é assim mesmo. `mudei`: ela disse que já mudou no Portal, e o Regem ainda não conferiu.
 */
export type Situacao = 'aberto' | 'espera' | 'proposito' | 'mudei' | 'resolvido';

/** O que se viu dos dois lados quando o achado foi olhado pela última vez. Dinheiro em centavos, instante em ISO. */
export type Visto = {
  nome?: string;
  /** Quando acabou, voltou ou foi pausado no Regem. Nulo: não se sabe a hora. */
  desde?: string | null;
  /** Por que o produto não vende no Regem: acabou, foi tirado de venda, ou alguém pausou aquele canal. */
  porque?: 'estoque' | 'tirado' | 'canal';
  noRegem?: number;
  noApp?: number;
  /** A linha do produto em "Conferir com os apps", para mandar o preço por lá. */
  chave?: string;
  dia?: string;
  /** Loja fechada: a hora em que devia ter aberto, como ela está lá, e a venda de costume nesse turno. */
  deviaAbrir?: string;
  la?: 'fechada' | 'pausada' | 'fora_do_horario' | 'indisponivel';
  motivoLa?: string | null;
  ateLa?: string | null;
  vendeNoTurno?: number | null;
  /** Horário da semana: a frase da diferença e a faixa de cada dia diferente. */
  frase?: string;
  dias?: DiaDiferente[];
  perdidos?: number | null;
  /** TV: a última vez que ela leu o Regem. */
  leuEm?: string;
  /** Dia especial: o que ele muda, e se a loja fechou e o iFood seguiu aberto. */
  fechaTudo?: boolean;
  abre?: string | null;
  fecha?: string | null;
  fechaDeSempre?: string | null;
  ate?: string | null;
  seguiuAberta?: boolean;
  /** O Regem pausa os aplicativos sozinho nesse dia? */
  pausoSozinho?: boolean;
};
export type DiaDiferente = { dia: number; loja: string | null; app: string | null };

export type Achado = {
  aplicativo: Aplicativo;
  assunto: Assunto;
  /** O id do produto, a data do dia especial, `loja` ou `semana`. */
  alvo: string;
  produtoId: string | null;
  situacao: 'aberto' | 'espera' | 'proposito';
  visto: Visto;
  /** A leitura que mostrou isto, em ISO: é ela que a tela diz. */
  leituraEm: string;
};
export type Guardado = Omit<Achado, 'situacao'> & {
  id: string;
  lojaId: string;
  situacao: Exclude<Situacao, 'resolvido'>;
  abertoEm: string;
  /** "É de propósito": até que dia (nulo = sempre), e quando a pessoa disse. */
  quietoAte: string | null;
  quietoEm: string | null;
  mudeiEm: string | null;
};

export const chaveDe = (a: Pick<Achado, 'aplicativo' | 'assunto' | 'alvo'>): string => `${a.aplicativo}|${a.assunto}|${a.alvo}`;

/** `toque`: arruma na hora. `pin`: com a prévia e o PIN. `portal`: o aplicativo só deixa mudar no Portal dele, e quem entra é a pessoa. */
export type Nivel = 'toque' | 'pin' | 'portal';
const NIVEL: Readonly<Record<Assunto, Nivel>> = {
  fora_de_venda: 'toque', loja_fechada: 'toque', sem_estoque: 'toque', voltou: 'toque', tv: 'toque',
  preco: 'pin', foto: 'pin',
  // O Orzuni lê o horário do iFood e não tem como gravá-lo: enquanto não tiver, ele se muda no Portal, como o feriado.
  horario: 'portal', feriado: 'portal',
};
export const nivelDo = (assunto: Assunto): Nivel => NIVEL[assunto];

/** O mesmo assunto do mesmo produto em vários lugares é uma linha só. Preço e horário são de um lugar: cada um tem a prévia dele. */
const JUNTA: ReadonlySet<Assunto> = new Set(['fora_de_venda', 'sem_estoque', 'voltou', 'foto']);
export function agrupar<T extends Guardado>(achados: readonly T[]): T[][] {
  const grupos = new Map<string, T[]>();
  for (const a of achados) {
    const lugar = JUNTA.has(a.assunto) ? '' : a.aplicativo;
    const k = [a.lojaId, a.assunto, a.alvo, lugar, a.situacao === 'proposito'].join('|');
    grupos.set(k, [...(grupos.get(k) ?? []), a]);
  }
  for (const g of grupos.values()) g.sort((a, b) => APLICATIVOS.indexOf(a.aplicativo) - APLICATIVOS.indexOf(b.aplicativo));
  return [...grupos.values()];
}

/** "iFood, 99 e totem". */
export const junta = (nomes: readonly string[]): string => (nomes.length < 2 ? nomes.join('') : `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`);
export const maiuscula = (t: string): string => (t.startsWith('iFood') ? t : t.charAt(0).toUpperCase() + t.slice(1));
export const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;
