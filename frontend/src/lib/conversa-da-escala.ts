// A CONVERSA QUE ESCREVE AS REGRAS DA ESCALA (fase E4 da escala montada pela conversa; protótipo
// `mockups/regem-escala-pela-conversa.html`, "Montar pela conversa"; mig 606, só nuvem): os formatos do servidor
// (`GET /escala/conversa` e `POST /escala/entender`) e as contas da tela, sem React. A IA só escreve o cartão: o Regem confere, e a
// regra vale depois do "Está certo". A conversa fica na memória desta tela, nunca no aparelho.
import type { Forca, TipoDeRegra } from './regras-da-escala';

export type EstadoDaConversa = {
  loja: { id: string; nome: string };
  ligada: boolean;
  /** A empresa tem IA ligada (Mister › IA e uso)? */
  temIa: boolean;
  podeLigar: boolean;
  porDia: number;
  restam: number;
};

export type PropostaDeRegra = {
  tipo: TipoDeRegra;
  nomeDoTipo: string;
  params: Record<string, unknown>;
  resumo: string;
  forca: Forca;
  forcaFixa: boolean;
  valeDe: string | null;
  valeAte: string | null;
  frase: string | null;
  origem: 'conversa' | 'sugestao';
  jaVale: boolean;
};

export type LeituraDaConversa = {
  resposta: string;
  pergunta: string | null;
  periodo: { de: string; ate: string } | null;
  semEstas: { id: string; nome: string }[];
  propostas: PropostaDeRegra[];
  deixamDeValer: { id: string; versao: string; nomeDoTipo: string; resumo: string }[];
  cartoesQueSaem: string[];
  naoVirouRegra: { frase: string | null; motivo: string }[];
};

export type FalaDaConversa = { de: 'eu' | 'regem'; texto: string };

/** O preço de cada mensagem, ao lado do botão de ligar (EC-10): medido pela tabela de preços da IA, com o dólar a R$ 5,50. */
export const PRECO_DA_CONVERSA = 'Cada mensagem custa cerca de R$ 0,01; uma frase difícil, que precisa de duas leituras, até uns R$ 0,20.';
/** O tamanho de uma mensagem (o mesmo do servidor). */
export const MAX_LETRAS_DA_MENSAGEM = 1500;

/** `C1`, `C2`…: o código que a IA usa para falar de um cartão ainda não guardado. */
export type CartaoDaRegra = PropostaDeRegra & { codigo: string; marcado: boolean; situacao: 'esperando' | 'guardado' | 'saiu' };
/** Uma regra que já vale e que a nova troca: ao guardar, ela é pausada (nada é apagado). */
export type CartaoDeTroca = { id: string; versao: string; nomeDoTipo: string; resumo: string; marcado: boolean; situacao: 'esperando' | 'guardado' | 'saiu' };
export type Guardado = { criadas: number; jaValiam: number; pausadas: number };
export type FalaDaPessoa = { n: number; de: 'eu'; texto: string };
export type FalaDoRegem = {
  n: number;
  de: 'regem';
  texto: string;
  pergunta: string | null;
  periodo: LeituraDaConversa['periodo'];
  semEstas: LeituraDaConversa['semEstas'];
  cartoes: CartaoDaRegra[];
  trocas: CartaoDeTroca[];
  naoVirouRegra: LeituraDaConversa['naoVirouRegra'];
  guardado: Guardado | null;
};
export type ItemDaConversa = FalaDaPessoa | FalaDoRegem;

const doRegem = (i: ItemDaConversa): i is FalaDoRegem => i.de === 'regem';

/** Junta a mensagem e a leitura dela: os cartões ganham o código seguinte, e os que a pessoa corrigiu saem. */
export function juntarLeitura(itens: ItemDaConversa[], texto: string, l: LeituraDaConversa): ItemDaConversa[] {
  let codigo = itens.filter(doRegem).reduce((n, i) => n + i.cartoes.length, 0);
  const saem = new Set(l.cartoesQueSaem);
  const n = itens.length;
  return [
    ...itens.map((i) =>
      doRegem(i) && i.cartoes.some((c) => saem.has(c.codigo) && c.situacao === 'esperando')
        ? { ...i, cartoes: i.cartoes.map((c) => (saem.has(c.codigo) && c.situacao === 'esperando' ? { ...c, situacao: 'saiu' as const, marcado: false } : c)) }
        : i,
    ),
    { n, de: 'eu', texto },
    {
      n: n + 1,
      de: 'regem',
      texto: l.resposta,
      pergunta: l.pergunta,
      periodo: l.periodo,
      semEstas: l.semEstas,
      cartoes: l.propostas.map((p) => ({ ...p, codigo: `C${++codigo}`, marcado: !p.jaVale, situacao: 'esperando' })),
      trocas: l.deixamDeValer.map((t) => ({ ...t, marcado: true, situacao: 'esperando' })),
      naoVirouRegra: l.naoVirouRegra,
      guardado: null,
    },
  ];
}

/** O que está marcado e ainda não foi guardado, numa fala. */
export const paraGuardar = (f: FalaDoRegem) => ({
  regras: f.cartoes.filter((c) => c.situacao === 'esperando' && c.marcado && !c.jaVale),
  trocas: f.trocas.filter((t) => t.situacao === 'esperando' && t.marcado),
});

/** Quantas regras da conversa ainda esperam o "Está certo" (a montagem não usa nenhuma delas). */
export const quantasEsperam = (itens: ItemDaConversa[]): number =>
  itens.filter(doRegem).reduce((n, f) => {
    const p = paraGuardar(f);
    return n + p.regras.length + p.trocas.length;
  }, 0);

/** O corpo do "Está certo": só o que a pessoa deixou marcado. */
export function corpoDoConjunto(f: FalaDoRegem) {
  const p = paraGuardar(f);
  return {
    regras: p.regras.map((c) => ({ tipo: c.tipo, params: c.params, forca: c.forca, valeDe: c.valeDe, valeAte: c.valeAte, frase: c.frase, origem: c.origem })),
    pausar: p.trocas.map((t) => ({ id: t.id, versao: t.versao })),
  };
}

/** Marca ou desmarca um cartão (pelo código) ou uma troca (pelo id da regra). */
export const marcar = (itens: ItemDaConversa[], n: number, qual: string, marcado: boolean): ItemDaConversa[] =>
  itens.map((i) =>
    i.n === n && doRegem(i)
      ? { ...i, cartoes: i.cartoes.map((c) => (c.codigo === qual ? { ...c, marcado } : c)), trocas: i.trocas.map((t) => (t.id === qual ? { ...t, marcado } : t)) }
      : i,
  );

/** Guardou: o que estava marcado fica "guardado"; o desmarcado sai. */
export const marcarGuardado = (itens: ItemDaConversa[], n: number, guardado: Guardado): ItemDaConversa[] =>
  itens.map((i) => {
    if (i.n !== n || !doRegem(i)) return i;
    const depois = (marcado: boolean) => (marcado ? ('guardado' as const) : ('saiu' as const));
    return {
      ...i,
      guardado,
      cartoes: i.cartoes.map((c) => (c.situacao === 'esperando' && !c.jaVale ? { ...c, situacao: depois(c.marcado) } : c)),
      trocas: i.trocas.map((t) => (t.situacao === 'esperando' ? { ...t, situacao: depois(t.marcado) } : t)),
    };
  });

const SITUACAO_PARA_A_IA = { esperando: 'ainda não guardado', guardado: 'guardado', saiu: 'dispensado' } as const;

/** As falas de antes como a IA as lê: a do Regem leva os cartões, com o código e a situação de cada um. */
export function falasDeAntes(itens: ItemDaConversa[], max = 12): FalaDaConversa[] {
  return itens.slice(-max).map((i) => {
    if (!doRegem(i)) return { de: 'eu', texto: i.texto };
    const cartoes = i.cartoes.map((c) => `${c.codigo} ${c.nomeDoTipo}: ${c.resumo} (${c.jaVale ? 'já valia' : SITUACAO_PARA_A_IA[c.situacao]})`);
    return { de: 'regem', texto: [i.texto, i.pergunta, cartoes.length ? 'Cartões:' : null, ...cartoes].filter(Boolean).join('\n') };
  });
}

/** O texto do botão que guarda. */
export function textoDoGuardar(regras: number, trocas: number): string {
  if (!regras) return trocas === 1 ? 'Está certo, pausar a regra' : `Está certo, pausar as ${trocas} regras`;
  return regras === 1 ? 'Está certo, guardar a regra' : `Está certo, guardar as ${regras} regras`;
}

/** O que aconteceu depois do "Está certo", numa frase. */
export function textoDoGuardado(g: Guardado): string {
  const partes = [
    g.criadas ? `${g.criadas} ${g.criadas === 1 ? 'regra guardada' : 'regras guardadas'}` : null,
    g.pausadas ? `${g.pausadas} ${g.pausadas === 1 ? 'pausada' : 'pausadas'}` : null,
    g.jaValiam ? `${g.jaValiam} já ${g.jaValiam === 1 ? 'valia' : 'valiam'}` : null,
  ].filter(Boolean);
  if (!partes.length) return 'Nada mudou: as regras já estavam assim.';
  return `${partes.join(', ').replace(/, ([^,]*)$/, ' e $1')}. A próxima montagem já usa.`;
}
