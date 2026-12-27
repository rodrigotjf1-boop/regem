// QUEM RECEBEU, QUEM ABRIU E QUEM CONFIRMOU (PC-4, PC-9 e PC-10): a conta sobre os links mandados, os recibos e as correções de um mês. Funções puras: a
// lista das partes, a gaveta, os meses, a cobrança e a página do escritório perguntam aqui, e a resposta é uma só (V74).
import { cuidaDe, PARTES, partesDe, type Cuida, type EstadoDaParte, type ParteId } from './pacote.partes';

/** Por que um link parou: cinco códigos errados, outro no lugar dele, o contato ou o que a pessoa cuida mudou, ou ela saiu da lista. */
export type PorQueParou = 'erros' | 'outro' | 'contato' | 'cuida' | 'removida';
export const ABERTURAS_NO_MAXIMO = 10;

/** Um link que foi a uma pessoa. */
export type Envio = {
  id: string;
  pessoaId: string;
  tipo: 'mes' | 'outro' | 'correcao';
  correcaoId: string | null;
  partes: ParteId[];
  em: Date;
  valeAte: string;
  venceu: boolean;
  parado: PorQueParou | null;
  paradoEm: Date | null;
  aberturas: number;
  /** A última vez em que ele foi aberto. */
  abriuEm: Date | null;
  /** A pessoa pediu outro, na página, porque este não abre mais. */
  pediuOutroEm: Date | null;
  /** A pessoa, como está hoje na lista. */
  nome: string;
  cuida: Cuida;
  naLista: boolean;
};
export type Recibo = { pessoaId: string; correcaoId: string | null; em: Date };
export type Correcao = { id: string; numero: number; em: Date };
/** Uma linha que mudou depois do envio. Sem `correcaoId`: ainda não foi mandada. `quem`: o nome, lido na hora. */
export type Mudou = {
  id: string; parte: ParteId; chave: string; lojaId: string | null; pessoaId: string | null; quem: string | null; oQue: string; antes: string; depois: string; efeito: string | null; vistaEm: Date;
  correcaoId: string | null;
};
export type Historico = { envios: Envio[]; recibos: Recibo[]; correcoes: Correcao[]; mudancas: Mudou[] };

export type SituacaoDoLink = 'vale' | 'venceu' | 'esgotou' | 'parou' | 'trocado';
export function situacaoDoLink(e: Pick<Envio, 'parado' | 'venceu' | 'aberturas'>): SituacaoDoLink {
  if (e.parado) return e.parado === 'erros' ? 'parou' : 'trocado';
  if (e.venceu) return 'venceu';
  return e.aberturas >= ABERTURAS_NO_MAXIMO ? 'esgotou' : 'vale';
}

export type QuemRecebeu = {
  id: string;
  nome: string;
  cuida: Cuida;
  naLista: boolean;
  /** As partes que já foram a ela e ela ainda cuida. */
  partes: ParteId[];
  /** Tudo o que já foi a ela neste mês. */
  recebeu: ParteId[];
  /** O último link. */
  envio: Envio;
  desde: Date;
  aberturas: number;
  abriuEm: Date | null;
  confirmouEm: Date | null;
  /** As correções das partes dela, com o dia em que ela confirmou cada uma. */
  correcoes: (Correcao & { confirmouEm: Date | null })[];
  /** O que ainda falta ela confirmar. Quem saiu da lista não deve mais nada. */
  espera: 'mes' | 'correcao' | null;
};

const maisNova = (L: readonly (Date | null)[]): Date | null => L.reduce((m, d) => (d && (!m || d > m) ? d : m), null);

/** Uma linha por pessoa, na ordem em que o pacote foi a cada uma. */
export function quemRecebeu(h: Historico): QuemRecebeu[] {
  const porPessoa = new Map<string, Envio[]>();
  for (const e of [...h.envios].sort((a, b) => a.em.getTime() - b.em.getTime())) porPessoa.set(e.pessoaId, [...(porPessoa.get(e.pessoaId) ?? []), e]);
  const recibo = (pessoaId: string, correcaoId: string | null): Date | null => h.recibos.find((r) => r.pessoaId === pessoaId && r.correcaoId === correcaoId)?.em ?? null;
  return [...porPessoa].map(([id, envios]) => {
    const envio = envios[envios.length - 1];
    const recebeu = PARTES.filter((p) => envios.some((e) => e.partes.includes(p)));
    const partes = recebeu.filter((p) => cuidaDe(envio.cuida, p));
    const correcoes = h.correcoes
      .filter((c) => h.mudancas.some((m) => m.correcaoId === c.id && partes.includes(m.parte)))
      .sort((a, b) => a.numero - b.numero)
      .map((c) => ({ ...c, confirmouEm: recibo(id, c.id) }));
    const confirmouEm = recibo(id, null);
    const espera = !envio.naLista || !partes.length ? null : !confirmouEm ? 'mes' : correcoes.some((c) => !c.confirmouEm) ? 'correcao' : null;
    return {
      id, nome: envio.nome, cuida: envio.cuida, naLista: envio.naLista, partes, recebeu, envio, desde: envios[0].em, aberturas: envios.reduce((s, e) => s + e.aberturas, 0),
      abriuEm: maisNova(envios.map((e) => e.abriuEm)), confirmouEm, correcoes, espera,
    };
  });
}

/** `novas`: ela ainda não recebeu neste mês, e mandar pede o PIN. `nunca`: não foram a ninguém, e o que está guardado delas é do dia do envio. */
export type PartesDoLink = { partes: ParteId[]; novas: ParteId[]; nunca: ParteId[] };
/** O que vai no próximo link de uma pessoa: o que ela cuida hoje, das partes do mês que têm de onde sair. */
export function partesDoLink(h: Pick<Historico, 'envios'>, ligadas: readonly ParteId[], pessoa: { id: string; cuida: Cuida }): PartesDoLink {
  const partes = partesDe(pessoa.cuida, ligadas);
  const foi = (L: readonly Envio[], p: ParteId): boolean => L.some((e) => e.partes.includes(p));
  const aEla = h.envios.filter((e) => e.pessoaId === pessoa.id);
  return { partes, novas: partes.filter((p) => !foi(aEla, p)), nunca: partes.filter((p) => !foi(h.envios, p)) };
}

/** Esta pessoa já confirmou esta parte, com as correções dela? */
const confirmou = (q: QuemRecebeu, h: Historico, parte: ParteId): boolean =>
  !!q.confirmouEm && q.correcoes.every((c) => c.confirmouEm || !h.mudancas.some((m) => m.correcaoId === c.id && m.parte === parte));

/** As linhas que mudaram e ainda não foram ao escritório. `loja`: para o gerente, só as da loja dele. */
export const aMandar = (h: Pick<Historico, 'mudancas'>, loja: string | null = null): Mudou[] => h.mudancas.filter((m) => !m.correcaoId && (!loja || m.lojaId === loja));

/** O que o envio diz de uma parte. */
export function noEnvio(parte: ParteId, h: Historico, loja: string | null = null): Pick<EstadoDaParte, 'mandada' | 'recebida' | 'mudou'> {
  const quem = quemRecebeu(h).filter((q) => q.recebeu.includes(parte));
  const esperam = quem.some((q) => q.naLista && q.partes.includes(parte) && !confirmou(q, h, parte));
  return { mandada: quem.length > 0, recebida: !esperam && quem.some((q) => confirmou(q, h, parte)), mudou: aMandar(h, loja).some((m) => m.parte === parte) };
}

/** O recibo do mês, numa palavra: ainda não foi, alguém não confirmou, ou todos confirmaram. */
export type SituacaoDoMes = 'a_mandar' | 'esperando' | 'recebido';
export function situacaoDoMes(mandado: boolean, h: Historico): SituacaoDoMes {
  if (!mandado) return 'a_mandar';
  const quem = quemRecebeu(h);
  return quem.some((q) => q.espera) || !quem.some((q) => q.confirmouEm) ? 'esperando' : 'recebido';
}
