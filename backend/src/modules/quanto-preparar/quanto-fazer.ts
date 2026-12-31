import { arredondar, familiaDaUnidade, type SituacaoDaConta } from './dias-parecidos';

// QUANTO FAZER, E A QUE HORAS COMEÇAR — só conta, sem banco (QP-6, QP-7, QP-9 e QP-10 do protótipo).
//
// Parte do que deve sair (`dias-parecidos.ts`), soma a folga, tira o que já existe e sobe para o tamanho da receita. O que não se sabe
// aparece assim: sem o tempo medido não há hora de começar, e sem saber quanto tem pronto a tela pergunta.

// ─── A folga de cada item (QP-6) ─────────────────────────────────────────────

/**
 * A FOLGA DE FÁBRICA, num lugar só: o que dura pouco e custa caro leva menos. `[confirmar com a cozinha]` — são os números do desenho,
 * e a loja muda item por item. `caro` compara o custo de 1 unidade, ou de 1 kg ou litro, em centavos.
 */
export const FOLGA_DE_FABRICA = {
  /** Dura até tantos dias: a folga do que custa caro e a do que custa pouco, em %. A primeira linha que servir. */
  linhas: [
    { ateDias: 1, caro: 5, barato: 5 },
    { ateDias: 3, caro: 5, barato: 10 },
    { ateDias: Infinity, caro: 10, barato: 15 },
  ],
  /** Sem a validade na ficha técnica, vale a de 3 dias. */
  semValidade: 3,
  caro: { porUnidade: 350, porQuiloOuLitro: 2000 },
} as const;
export const FOLGA_MAXIMA = 50;

export type Durabilidade = { validadeDias: number | null; custoCentavos: number | null; unidade: string };
/** Sem custo, o item é tratado como caro: na dúvida, menos folga. */
export function custaCaro({ custoCentavos, unidade }: Pick<Durabilidade, 'custoCentavos' | 'unidade'>): boolean {
  if (custoCentavos === null || custoCentavos <= 0) return true;
  const familia = familiaDaUnidade(unidade);
  const { porUnidade, porQuiloOuLitro } = FOLGA_DE_FABRICA.caro;
  if (familia === 'inteira') return custoCentavos >= porUnidade;
  return custoCentavos * (familia === 'miuda' ? 1000 : 1) >= porQuiloOuLitro;
}
export function folgaDeFabrica(d: Durabilidade): number {
  const dura = d.validadeDias ?? FOLGA_DE_FABRICA.semValidade;
  const linha = FOLGA_DE_FABRICA.linhas.find((l) => dura <= l.ateDias)!;
  return custaCaro(d) ? linha.caro : linha.barato;
}
/** O ajuste da empresa "X% em tudo" vence; com "de cada item", vale a da pessoa e, sem ela, a de fábrica. */
export const folgaDoItem = (emTudo: number | null, daPessoa: number | null, fabrica: number): number => emTudo ?? daPessoa ?? fabrica;

// ─── Quanto fazer (QP-7) ─────────────────────────────────────────────────────

export type Pronto = {
  /** O que está pronto agora; nulo = não se sabe (o item não tem o estoque controlado e ninguém disse). */
  tem: number | null;
  /** O que já saiu hoje: já estava pronto, e a previsão é do dia inteiro. */
  saiuHoje: number;
  /** O que as ordens abertas de hoje ainda vão entregar. */
  aCaminho: number;
};
export type Fazer = {
  folga: number;
  /** O que falta antes de subir para a receita; negativo quando sobra. */
  falta: number;
  quantidade: number;
};

/** O teto de um quociente decimal, sem o erro do binário: 1,5 ÷ 0,5 é 3, e nunca 4 (V157, a mesma folga de `unidadesQueCabem`). */
const teto = (q: number): number => Math.ceil(q - Math.max(1e-9, Math.abs(q) * 1e-12));
/** 12 algarismos: tira o ruído do binário da quantidade que a pessoa lê. */
const limpa = (x: number): number => Number(x.toPrecision(12));

/** `passo`: quanto a receita rende, na unidade do item. Meia receita não se faz: a conta sobe para a receita inteira. */
export function quantoFazer(previsto: number, folgaPct: number, pronto: Pronto, passo: number): Fazer {
  const folga = (previsto * folgaPct) / 100;
  const falta = previsto + folga - (pronto.tem ?? 0) - pronto.saiuHoje - pronto.aCaminho;
  return { folga, falta, quantidade: falta <= 0 || passo <= 0 ? 0 : limpa(Math.max(0, teto(falta / passo)) * passo) };
}

// ─── A hora de começar (QP-9) ────────────────────────────────────────────────

/** Quantas ordens encerradas bastam para medir quanto demora. */
export const MINIMO_DE_ORDENS = 3;
export type OrdemMedida = { quantidade: number; minutos: number };
export type Tempo = { base: number; cada: number; ordens: number };

/**
 * Quanto demora para ficar pronto, pelas ordens que a cozinha iniciou e concluiu. Com quantidades diferentes, a reta que melhor passa por
 * elas (o preparo e mais tanto por unidade); senão, o tempo do meio. Com menos de 3, nulo: nenhum tempo é inventado.
 */
export function tempoMedido(ordens: readonly OrdemMedida[]): Tempo | null {
  const boas = ordens.filter((o) => o.minutos > 0 && o.quantidade > 0);
  if (boas.length < MINIMO_DE_ORDENS) return null;
  const n = boas.length;
  const mediaQ = boas.reduce((s, o) => s + o.quantidade, 0) / n;
  const mediaM = boas.reduce((s, o) => s + o.minutos, 0) / n;
  const varia = boas.reduce((s, o) => s + (o.quantidade - mediaQ) ** 2, 0);
  if (new Set(boas.map((o) => o.quantidade)).size >= MINIMO_DE_ORDENS) {
    const cada = boas.reduce((s, o) => s + (o.quantidade - mediaQ) * (o.minutos - mediaM), 0) / varia;
    const base = mediaM - cada * mediaQ;
    // A reta que desce, ou que começa antes do zero, é acaso de poucas ordens.
    if (cada >= 0 && base >= 0) return { base, cada, ordens: n };
  }
  const minutos = boas.map((o) => o.minutos).sort((a, b) => a - b);
  return { base: n % 2 ? minutos[(n - 1) / 2] : (minutos[n / 2 - 1] + minutos[n / 2]) / 2, cada: 0, ordens: n };
}

export const minutosDe = (hora: string): number => Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5));
const dois = (n: number): string => String(n).padStart(2, '0');
export const horaDe = (minutos: number): string => `${dois(Math.floor(minutos / 60))}:${dois(minutos % 60)}`;

/** A hora de começar, de 5 em 5 minutos. Nula sem a hora de ficar pronto, sem o tempo medido ou quando teria de ter começado ontem. */
export function comecarAs(prontoAte: string | null, tempo: Tempo | null, quantidade: number): string | null {
  if (!prontoAte || !tempo || quantidade <= 0) return null;
  const minuto = Math.floor((minutosDe(prontoAte) - tempo.base - tempo.cada * quantidade) / 5) * 5;
  return minuto < 0 ? null : horaDe(minuto);
}

// ─── A situação de cada linha ────────────────────────────────────────────────

/** `abrir`: a lista oferece a ordem; `mostra`: a conta aparece, e a pessoa decide; `cedo`: ainda não dá; `tem`: já tem pronto. */
export type SituacaoDoPreparo = 'abrir' | 'mostra' | 'cedo' | 'tem' | 'aberta';
export const ORDEM_DAS_SITUACOES: Record<SituacaoDoPreparo, number> = { abrir: 0, mostra: 1, cedo: 2, tem: 3, aberta: 4 };

/** Uma régua só, da tela e do servidor. `receita`: a ficha rende na unidade do item, e a ordem dá entrada nele. */
export function situacaoDoPreparo(o: { temOrdem: boolean; fazer: Fazer | null; conta: SituacaoDaConta; receita: boolean }): SituacaoDoPreparo {
  if (o.temOrdem) return 'aberta';
  if (!o.fazer) return 'cedo';
  if (o.receita && !o.fazer.quantidade) return 'tem';
  return o.receita && o.conta === 'oferece' ? 'abrir' : 'mostra';
}

/** Primeiro o que pede a pessoa; dentro disso, o que começa mais cedo. O nome e o id fecham a ordem (V168). */
export function porOrdemDeComecar<T extends { situacao: SituacaoDoPreparo; comecarAs: string | null; prontoAte: string | null; nome: string; id: string }>(a: T, b: T): number {
  const hora = (x: T) => x.comecarAs ?? x.prontoAte ?? '99:99';
  const compara = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
  return ORDEM_DAS_SITUACOES[a.situacao] - ORDEM_DAS_SITUACOES[b.situacao] || compara(hora(a), hora(b)) || compara(a.nome, b.nome) || compara(a.id, b.id);
}

// ─── O que tirar do freezer, para amanhã ─────────────────────────────────────

export type NoFreezer = {
  /** Quanto vai em 1 unidade de cada item que deve sair amanhã, com o que deve sair dele e a folga. */
  usos: readonly { porUnidade: number; previsto: number; folga: number }[];
  /** O que já está descongelado, e o tamanho do pacote. */
  tem: number;
  pacote: number;
};
/** Em pacotes fechados: pacote aberto não volta para o freezer. */
export function pacotesParaTirar(g: NoFreezer): number {
  if (g.pacote <= 0) return 0;
  const precisa = teto(g.usos.reduce((s, u) => s + (u.previsto + u.folga) * u.porUnidade, 0) - g.tem);
  return Math.max(0, teto(precisa / g.pacote));
}

/** A quantidade que a pessoa escreveu para a ordem: positiva, na precisão do item, dentro do que cabe numa ordem. */
export function quantidadeDaPessoa(valor: number, unidade: string): number | null {
  if (!Number.isFinite(valor) || valor <= 0 || valor > 100_000) return null;
  const q = familiaDaUnidade(unidade) === 'grande' ? limpa(Math.round(valor * 1000) / 1000) : arredondar(valor, unidade);
  return q > 0 ? q : null;
}
