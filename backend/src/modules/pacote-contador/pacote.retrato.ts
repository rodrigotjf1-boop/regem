// O RETRATO DE CADA PARTE: o que o pacote guarda dela no dia em que o mês é montado e no dia em que ele vai. É dele que a tela mostra um mês já mandado,
// que os arquivos se refazem e que a comparação parte (PC-9). Funções puras: quem lê e grava é `pacote.guardado.ts`.
//
//  • O conteúdo e as linhas se guardam cifrados: neles há nome, hora de batida e valor.
//  • As linhas do ponto são quase o espelho inteiro. Passada a comparação, fica de cada pessoa só o total do mês e uma marca do que estava escrito.
import { createHash } from 'node:crypto';
import { cifrar, decifrar } from '../../common/cifra-segredo';
import type { CupomDoAtacarejo } from './fontes/compra';
import type { Congelado } from './pacote-arquivos.service';
import type { MesLido } from './pacote-fontes.service';
import { avisosDaPagina } from './pacote.composicao';
import { comACorrecao, oQueMudou, type LinhaGuardada, type Mudanca, type Numeros } from './pacote.correcao';
import type { Composta } from './pacote.fatos';
import type { ParteId } from './pacote.partes';
import type { SemNota } from './pacote.soma';
import { horasEscritas, nomes, quantos } from './pacote.textos';

export type Conteudo = Pick<Composta, 'faltas' | 'secoes' | 'acao'> & {
  /** O que a página do escritório avisa sobre esta parte. */
  avisos: string[];
  /** Só nas notas emitidas: as vendas sem nota, pelo motivo. */
  semNota: SemNota[];
  /** O que os arquivos refeitos levam, além das notas: os eventos, os números inutilizados e os cupons por foto. */
  eventos: string[];
  inutilizacoes: string[];
  cupons: CupomDoAtacarejo[];
};
/** `resumidas`: do ponto, só o total de cada pessoa. */
export type Linhas = { resumidas: boolean; linhas: LinhaGuardada[] };
export type Retrato = Pick<Composta, 'id' | 'ligada' | 'vai'> & {
  quantasFaltas: number;
  conteudo: Conteudo;
  /** O que se compara depois do envio. Nulo no mês que ainda não foi: ali não há com o que comparar. */
  linhas: Linhas | null;
  /** As notas oficiais que o arquivo leva, pelo id. */
  notas: string[];
};

export function retratar(c: Composta, lido: Pick<MesLido, 'recorte' | 'fatos' | 'detalhes'>, comLinhas: boolean): Retrato {
  const { fatos, detalhes, recorte } = lido;
  const oficiais = c.id === 'emitidas' ? detalhes.notas?.oficiais : undefined;
  const compra = c.id === 'compra' ? detalhes.compra : null;
  return {
    id: c.id, ligada: c.ligada, vai: c.vai, quantasFaltas: c.faltas.length,
    conteudo: {
      faltas: c.faltas, secoes: c.secoes, acao: c.acao, avisos: avisosDaPagina({ [c.id]: fatos[c.id] }, 'tudo', recorte),
      semNota: c.id === 'emitidas' && fatos.emitidas?.ligada ? fatos.emitidas.fatos.semNota : [],
      eventos: oficiais?.eventos ?? [], inutilizacoes: oficiais?.inutilizacoes ?? [], cupons: compra?.cupons ?? [],
    },
    linhas: comLinhas && c.ligada ? { resumidas: false, linhas: c.linhas } : null,
    notas: oficiais?.notas ?? compra?.oficiais ?? [],
  };
}

export const fechar = (v: Conteudo | Linhas): string => cifrar(JSON.stringify(v));
export const abrir = <T extends Conteudo | Linhas>(guardado: string): T => JSON.parse(decifrar(guardado)) as T;

/** As listas do dia do envio, de volta como quem refaz os arquivos as pede. */
export function congeladoDe(mes: string, empresa: string, partes: readonly Omit<Retrato, 'linhas'>[]): Congelado {
  const de = (id: ParteId): Omit<Retrato, 'linhas'> | undefined => partes.find((p) => p.id === id && p.ligada);
  const [nf, compra] = [de('emitidas'), de('compra')];
  return {
    mes, empresa,
    emitidas: nf ? { notas: nf.notas, eventos: nf.conteudo.eventos, inutilizacoes: nf.conteudo.inutilizacoes } : null,
    compra: compra ? { oficiais: compra.notas, cupons: compra.conteudo.cupons } : null,
  };
}

/** A página junta os avisos das partes de uma pessoa, na ordem delas. O que vale para duas aparece uma vez, no fim. */
export const avisosJuntos = (partes: readonly Pick<Retrato, 'conteudo'>[]): string[] => {
  const L = partes.flatMap((p) => p.conteudo.avisos);
  return L.filter((x, i) => L.lastIndexOf(x) === i);
};

// ─── O resumo do ponto ───────────────────────────────────────────────────────────────────

/** "8 h extras, 2 h 15 min da noite e 1 falta". */
function oMesEmNumeros(n: Numeros): string {
  const { extra = 0, noite = 0, falta = 0, atraso = 0 } = n;
  const L = [
    ...(extra ? [`${horasEscritas(extra)} extras`] : []), ...(noite ? [`${horasEscritas(noite)} da noite`] : []),
    ...(falta ? [quantos(falta, 'falta', 'faltas')] : []), ...(atraso ? [quantos(atraso, 'atraso', 'atrasos')] : []),
  ];
  return L.length ? nomes(L, 4) : 'Sem horas extras, faltas nem atrasos';
}

/** Uma linha por pessoa no lugar de uma por dia. As outras partes já são assim, e ficam como estão. */
export function resumir(parte: ParteId, L: readonly LinhaGuardada[]): LinhaGuardada[] {
  if (parte !== 'ponto') return [...L];
  const porPessoa = new Map<string, LinhaGuardada[]>();
  for (const l of L) porPessoa.set(l.p ?? '', [...(porPessoa.get(l.p ?? '') ?? []), l]);
  return [...porPessoa].map(([p, dias]) => {
    const total = (k: keyof Numeros): number => dias.reduce((s, d) => s + (d.n?.[k] ?? 0), 0);
    const n = { extra: total('extra'), noite: total('noite'), falta: total('falta'), atraso: total('atraso') };
    const m = createHash('sha256').update(JSON.stringify(dias.map((d) => [d.c, d.v, d.b ?? null, d.n ?? null]))).digest('hex').slice(0, 16);
    return { c: p, p, l: dias[0].l, o: 'o mês inteiro', v: oMesEmNumeros(n), n, m };
  });
}
export const resumidas = (parte: ParteId, l: Linhas): Linhas => (l.resumidas ? l : { resumidas: true, linhas: resumir(parte, l.linhas) });

// ─── O que mudou, contra o que foi ────────────────────────────────────────────────────────────────────

/** `pelaMetade`: as pessoas de quem a leitura de agora ainda não está inteira. */
export type DeAgora = { linhas: readonly LinhaGuardada[]; pelaMetade: ReadonlySet<string> };

/** As linhas de agora na mesma forma das que ficaram guardadas. O que a leitura não trouxe de quem está pela metade fica como foi: não ter lido não é ter mudado (V153). */
function naForma(parte: ParteId, foi: Linhas, { linhas, pelaMetade }: DeAgora): readonly LinhaGuardada[] {
  const agora = foi.resumidas ? resumir(parte, linhas) : linhas;
  const falta = (l: LinhaGuardada): boolean => !!l.p && pelaMetade.has(l.p);
  if (!pelaMetade.size) return agora;
  if (foi.resumidas) return [...agora.filter((l) => !falta(l)), ...foi.linhas.filter(falta)];
  const [foram, vieram] = [new Set(foi.linhas.map((l) => l.c)), new Set(agora.map((l) => l.c))];
  // Com batida ainda por ler, "nenhuma batida no mês" também é cedo para dizer: só entra a linha de um dia.
  return [...agora.filter((l) => !falta(l) || !!l.b || foram.has(l.c)), ...foi.linhas.filter((l) => falta(l) && !vieram.has(l.c))];
}

export const mudancasDesde = (parte: ParteId, foi: Linhas, agora: DeAgora): Mudanca[] => oQueMudou(parte, foi.linhas, naForma(parte, foi, agora));

/** O que passa a valer como "o que foi", depois de mandar a correção destas chaves. */
export const corrigidas = (parte: ParteId, foi: Linhas, agora: DeAgora, chaves: readonly string[]): Linhas =>
  ({ resumidas: foi.resumidas, linhas: comACorrecao(foi.linhas, naForma(parte, foi, agora), chaves) });
