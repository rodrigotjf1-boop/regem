// O MOTIVO DA NOTA (RC1; protótipo `mockups/regem-avaliacoes-e-clientes.html`, "O que eu conferi"): o que o cliente escreveu ao lado da hora
// de cada passo do pedido. Puro. Sem a hora de um passo, ele não aparece e nada se conclui dele: o Regem não dá palpite.

export const MOTIVOS = ['murcha', 'faltou', 'atraso', 'frio', 'elogio', 'outro'] as const;
export type Motivo = (typeof MOTIVOS)[number];
export const NOME_DO_MOTIVO: Readonly<Record<Motivo, string>> = {
  murcha: 'Batata murcha', faltou: 'Faltou algo', atraso: 'Atraso', frio: 'Chegou frio', elogio: 'Elogio', outro: 'Outro',
};

const liso = (t: unknown): string =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');

/** Do mais específico para o mais geral: "a batata veio murcha e fria" é a batata. "Não faltou nada" e "não atrasou" não contam. */
const PELO_TEXTO: readonly [Motivo, RegExp][] = [
  ['murcha', /\b(?:batata|fritas?)\b[^.!?]{0,40}\b(?:murch\w+|mole|moles|mucha|encharcad\w+|sem crocancia)\b|\b(?:murch\w+|moles?)\b[^.!?]{0,20}\b(?:batata|fritas?)\b/],
  ['faltou', /(?<!\bnao |\bnada |\bnunca )\b(?:falt(?:ou|aram|ando|a(?! de (?:educacao|respeito|atencao|cuidado|ar|higiene)))|esquec(?:eram|eu|ido))\b|\b(?:veio|vieram|chegou|mandaram|entregaram) sem\b|\bnao (?:veio|vieram|mandaram|colocaram|entregaram)\b/],
  ['frio', /\b(?:fri[oa]s?|gelad[oa]s?|morn[oa]s?)\b(?! da cozinha)/],
  ['atraso', /(?<!\bnao |\bnunca |\bsem )\b(?:atras(?:ou|ad[oa]s?|aram|o|os)|demor(?:ou|ad[oa]s?|aram|a|ando)|esper(?:ei|amos|ando)|lent[oa]s?)\b|\b\d{2,3} ?min(?:utos?)?\b[^.!?]{0,30}\b(?:esper|para chegar|pra chegar)/],
];
/** Os motivos que o cliente marca no formulário do cardápio ("O que pesou?"), quando o texto não diz. */
const PELO_QUE_PESOU: readonly [string, Motivo][] = [['Pedido completo', 'faltou'], ['Temperatura', 'frio'], ['Tempo de entrega', 'atraso']];
/** A bebida gelada é elogio, e "frio" pode ser o tempo. */
const NAO_E_FRIO = /\b(?:cerveja|bebida|refri\w*|suco|chopp?|agua|sorvete|acai|milk ?shake)\b[^.!?]{0,20}\bgelad[oa]s?\b|\bbem gelad[oa]s?\b|\bdia frio\b|\bnao (?:chegou|veio|estava) fri[oa]\b/;

/** A nota boa conta como elogio, a não ser que o texto aponte um problema: "bom, mas a batata veio murcha" é a batata. */
export function motivoDa(a: { nota: number | null; texto: string | null; pesou?: readonly string[] | null }): Motivo {
  const t = liso(a.texto);
  for (const [motivo, re] of PELO_TEXTO) if (re.test(t) && !(motivo === 'frio' && NAO_E_FRIO.test(t))) return motivo;
  const nota = a.nota ?? 0;
  if (nota > 0 && nota <= 3) for (const [peso, motivo] of PELO_QUE_PESOU) if (a.pesou?.includes(peso)) return motivo;
  return nota >= 5 ? 'elogio' : 'outro';
}

/** A hora de cada passo do pedido, em milissegundos, e o fuso da loja para escrevê-la. */
export interface PassosDoPedido {
  criadoEm: number | null;
  prontoEm: number | null;
  saiuEm: number | null;
  entregueEm: number | null;
  /** Até quando o cliente ouviu que chegaria (`pedido_prazo`, mig 560). */
  prometidoAte?: number | null;
  retirada?: boolean;
}

/** Uma espera de mais de 6 horas é hora anotada errado (o pedido concluído no dia seguinte), e não espera. */
const TETO_DE_MINUTOS = 6 * 60;
/** A partir daqui a comida esfria na rua. */
const RUA_DEMORADA = 25;
const minutos = (de: number | null | undefined, ate: number | null | undefined): number | null => {
  if (de == null || ate == null || ate < de) return null;
  const m = Math.floor((ate - de) / 60_000);
  return m <= TETO_DE_MINUTOS ? m : null;
};
const emMinutos = (m: number): string => `${m} ${m === 1 ? 'minuto' : 'minutos'}`;

/** Quanto o pedido ficou pronto, esperando sair. Nulo sem as duas horas. */
export const esperaPronta = (p: PassosDoPedido): number | null => (p.retirada ? null : minutos(p.prontoEm, p.saiuEm));
/** Quantos minutos depois do combinado o pedido chegou. Nulo quando falta uma das horas, ou quando chegou antes. */
export const atrasoDe = (p: PassosDoPedido): number | null => minutos(p.prometidoAte, p.entregueEm) || null;

/**
 * O que se conferiu no pedido: `[hora, o que aconteceu]`, só os passos com hora. A espera entra quando passa de 5 minutos: antes disso é o
 * tempo de embalar, e dizer "saiu 1 minuto depois" não ajuda ninguém.
 */
export function fatosDoPedido(p: PassosDoPedido, horaDe: (ms: number) => string): [string, string][] {
  const fatos: [string, string][] = [];
  const espera = esperaPronta(p);
  const rua = p.retirada ? null : minutos(p.saiuEm, p.entregueEm);
  if (p.criadoEm != null) fatos.push([horaDe(p.criadoEm), 'O pedido entrou']);
  if (p.prontoEm != null) fatos.push([horaDe(p.prontoEm), 'Ficou pronto']);
  if (p.saiuEm != null && !p.retirada) fatos.push([horaDe(p.saiuEm), espera !== null && espera > 5 ? `Saiu, ${emMinutos(espera)} depois` : 'Saiu para entrega']);
  if (p.entregueEm != null) {
    const depois = p.prometidoAte != null && p.entregueEm > p.prometidoAte ? minutos(p.prometidoAte, p.entregueEm) : null;
    fatos.push([
      horaDe(p.entregueEm),
      depois ? `${p.retirada ? 'Foi retirado' : 'Foi entregue'}, ${emMinutos(depois)} depois do combinado` : rua !== null && rua >= RUA_DEMORADA ? `Foi entregue, ${emMinutos(rua)} depois` : p.retirada ? 'Foi retirado' : 'Foi entregue',
    ]);
  }
  return fatos;
}

/** O motivo numa frase, com a hora de verdade. Vazio quando a hora de um passo falta: aí o Regem não diz o motivo. */
export function porQue(motivo: Motivo, p: PassosDoPedido): string {
  const espera = esperaPronta(p);
  if ((motivo === 'murcha' || motivo === 'frio') && espera !== null && espera >= 10) return `Ficou ${emMinutos(espera)} pronto, esperando`;
  const rua = p.retirada ? null : minutos(p.saiuEm, p.entregueEm);
  if (motivo === 'frio' && rua !== null && rua >= RUA_DEMORADA) return `Ficou ${emMinutos(rua)} na rua`;
  const atraso = motivo === 'atraso' ? atrasoDe(p) : null;
  return atraso ? `Chegou ${emMinutos(atraso)} depois do combinado` : '';
}
