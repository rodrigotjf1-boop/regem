import { somarDias } from '../../../common/data';
import { somarMeses } from '../../vencimento-regras/vencimento-regras';
import type { DataDoPapel } from './contas';
import { campoPronto, naOrdemDaFicha, type CampoLido, type Partes, type Pergunta } from './ficha';
import { DATAS_QUE_SEGUEM, familiaDoTipo } from './leitor.regras';
import { CAMPO_DA_LINHA, type ParaConferir } from './para-conferir';

// LEITOR DE DOCUMENTOS (LD1) — O ADITIVO. O papel que muda um contrato (um seguro, uma convenção) fica dentro dele: a lista, os
// avisos, a gaveta e a pergunta ao papel mostram o contrato com o que o aditivo mudou. Cada papel guarda só o que está escrito
// nele; o que VALE se junta aqui, na hora de mostrar — apagado o aditivo, volta o que era. As mesmas regras estão em SQL no
// `leitor.sql.ts`, e a spec com Postgres compara as duas. Puro.

/** Um papel do conjunto. O primeiro é o contrato; depois dele, os aditivos em uso, do mais antigo para o mais novo. */
export interface PapelDoConjunto {
  id: string;
  nome: string;
  venceEm: string | null;
  folgaDias: number;
  campos: readonly CampoLido[];
  perguntas: readonly Pergunta[];
  /** O que ainda pede conferência neste papel, pela chave do campo (`pede_por`). */
  pedePor: readonly string[];
  datas: readonly DataDoPapel[];
}

/** O que o aditivo mudou: o que valia antes dele e o que passou a valer. */
export interface Mudanca {
  chave: string;
  rotulo: string;
  antes: string | null;
  texto: string;
  /** Onde está escrito no aditivo. */
  onde: string | null;
}

export interface OQueVale {
  /** O aditivo de onde saem as datas. `null` = as do próprio contrato. */
  manda: PapelDoConjunto | null;
  venceEm: string | null;
  folgaDias: number;
  datas: DataDoPapel[];
  campos: CampoLido[];
  perguntas: Pergunta[];
  /** De que aditivo veio cada campo que não é mais o do contrato. */
  de: ReadonlyMap<string, PapelDoConjunto>;
  /** O que cada aditivo mudou, pelo id dele. */
  mudou: ReadonlyMap<string, Mudanca[]>;
  /** Os papéis (o id de cada um) que ainda têm o que conferir. */
  quemPede: ReadonlySet<string>;
}

/** O aditivo diz só o que muda nestes: a data-base, o dia do aluguel e a franquia que ele não cita continuam os do contrato. */
const PARTE_POR_PARTE = /^(?:vig|valor|reaj|seg|cob_.+)$/;
const escritas = (p: Partes): Partes => Object.fromEntries(Object.entries(p).filter(([, v]) => v !== null));
/** O fim escrito ou, sem ele, o começo mais os meses. */
const fimDoPrazo = (p: Partes): string | null =>
  typeof p.fim === 'string' ? p.fim : typeof p.inicio === 'string' && typeof p.meses === 'number' ? somarDias(somarMeses(p.inicio, p.meses), -1) : null;

function partesJuntas(chave: string, antes: Partes, agora: Partes): Partes {
  if (chave === 'prazo') {
    // O contrato continua começando onde começou; o aditivo diz até quando ele vai.
    const fim = fimDoPrazo(agora);
    return fim === fimDoPrazo(antes) ? antes : { ...agora, meses: null, inicio: antes.inicio ?? null, fim };
  }
  if (!PARTE_POR_PARTE.test(chave)) return agora;
  // A franquia em reais e a em por cento são uma coisa só: a nova troca as duas.
  const trocaAFranquia = (agora.franquiaValor ?? null) !== null || (agora.franquiaPorcento ?? null) !== null;
  const juntas: Partes = { ...antes, ...(trocaAFranquia ? { franquiaValor: null, franquiaPorcento: null } : {}), ...escritas(agora) };
  return chave === 'vig' ? { ...juntas, inicio: antes.inicio ?? juntas.inicio ?? null } : juntas;
}

const comOAditivo = (tipo: string, antes: CampoLido | undefined, agora: CampoLido): CampoLido =>
  antes ? (campoPronto(tipo, agora.chave, partesJuntas(agora.chave, antes.partes, agora.partes), agora) ?? agora) : agora;

/** O que vale no contrato, com o que cada aditivo mudou por cima. Um papel sem aditivo é um conjunto de um só. */
export function oQueVale(tipo: string, conjunto: readonly PapelDoConjunto[]): OQueVale {
  const [contrato, ...aditivos] = conjunto;
  const manda = aditivos.filter((a) => a.venceEm).pop() ?? null;
  const campos = new Map<string, CampoLido>(contrato.campos.map((c) => [c.chave, c]));
  const perguntas = new Map<string, Pergunta>(contrato.perguntas.map((p) => [p.chave, p]));
  const de = new Map<string, PapelDoConjunto>();
  const mudou = new Map<string, Mudanca[]>();
  const doPapel = (p: PapelDoConjunto) => p.pedePor.map((chave) => ({ chave, papelId: p.id }));
  let pedem = doPapel(contrato);
  for (const a of aditivos) {
    const dele: Mudanca[] = [];
    for (const c of a.campos) {
      const antes = campos.get(c.chave);
      const agora = comOAditivo(tipo, antes, c);
      perguntas.delete(c.chave);
      // Repetiu o que já valia: nada mudou, e a página continua a do contrato.
      if (agora.texto === antes?.texto) continue;
      dele.push({ chave: c.chave, rotulo: agora.rotulo, antes: antes?.texto ?? null, texto: agora.texto, onde: c.onde });
      campos.set(c.chave, agora);
      de.set(c.chave, a);
    }
    for (const p of a.perguntas) perguntas.set(p.chave, p);
    mudou.set(a.id, dele);
    // O que um aditivo mais novo trouxe já não é mais o que os papéis de antes tinham para conferir.
    pedem = [...pedem.filter(({ chave }) => (chave === 'data' ? !a.venceEm : !a.campos.some((c) => c.chave === chave))), ...doPapel(a)];
  }
  const { venceEm, folgaDias, datas: asDele } = manda ?? contrato;
  const datas = new Map<string, DataDoPapel>(asDele.map((d) => [d.chave, d]));
  for (const p of conjunto) for (const d of p.datas) if (DATAS_QUE_SEGUEM.includes(d.chave)) datas.set(d.chave, d);
  const emOrdem = <T extends { chave: string }>(l: T[]): T[] => (familiaDoTipo(tipo) ? naOrdemDaFicha(tipo, l) : l);
  return {
    manda,
    venceEm,
    folgaDias,
    datas: [...datas.values()].sort((x, y) => (x.dia < y.dia ? -1 : x.dia > y.dia ? 1 : 0)),
    campos: emOrdem([...campos.values()]),
    perguntas: emOrdem([...perguntas.values()]),
    de,
    mudou,
    quemPede: new Set(pedem.map((p) => p.papelId)),
  };
}

/** Os campos que valem, sem a página do que veio de um aditivo: "Página 1" seria a do outro papel. */
export const semAPaginaDoAditivo = (v: Pick<OQueVale, 'campos' | 'de'>): CampoLido[] =>
  v.campos.map((c) => (v.de.has(c.chave) ? { ...c, pagina: null, clausula: null, onde: null } : c));

const SEMPRE_DO_PAPEL = ['ordem', 'paginas', 'suspeito'];
/** No aditivo, "Para conferir" mostra só o que sai dos campos dele: o resto está no contrato. */
export const soDoAditivo = (linhas: readonly ParaConferir[], chaves: readonly string[]): ParaConferir[] =>
  linhas.filter((l) => SEMPRE_DO_PAPEL.includes(l.chave) || chaves.includes(CAMPO_DA_LINHA[l.chave] ?? ''));
