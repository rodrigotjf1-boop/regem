import { diasAtrasNaLoja, hojeNaLoja } from './hoje-na-loja';

// MISTER › JEITO E MEMÓRIA — O QUE ELE APRENDEU DE MIM (PV2b; protótipo `mockups/regem-mister-para-voce.html`, CP-8): os tipos do que o
// servidor responde em `/mister/perfil` e o que a tela escreve com eles. Quem confere cada linha é o servidor.

export type PerguntaDoComeco = 'hora' | 'preocupa' | 'mostra';
export type LinhaDita = { id: string; assunto: string; sobre: string; ordem: string; desde: string; conferir: boolean };
export type LinhaPercebida = { id: string; assunto: string; sobre: string; ordem: string; vezes: number; de: number; provaDesde: string; saiEm: string };
export type AssuntoConhecido = { area: string; respostas: number; aceitas: number; melhorHora: string | null; conhecido: boolean; progresso: number; frase: string };
export type MudancaDoPerfil = { id: string; assunto: string; texto: string; como: string; em: string; desfaz: boolean };
export type PerfilNaTela = {
  nivel: string;
  letras: number;
  cabem: number;
  assuntos: string[];
  sobres: { valor: string; nome: string }[];
  retrato: { texto: string; em: string } | null;
  perceber: { ligado: boolean; podeLigar: boolean; ultimaEm: string | null; falhouEm: string | null };
  disse: LinhaDita[];
  percebi: LinhaPercebida[];
  /** Nulo: a conta não respondeu agora, e isso é dito. */
  porAssunto: AssuntoConhecido[] | null;
  mudou: MudancaDoPerfil[];
  comeco: { pendente: PerguntaDoComeco | null; feitas: number };
};

/** O assunto que não é uma área da loja. */
export const JEITO_DE_FALAR = 'Jeito de falar';
export const PERGUNTAS_DO_COMECO = 3;

/** A resposta tem o formato do perfil? O que chegar diferente vira erro de leitura, nunca um perfil vazio. */
export function lerPerfil(v: unknown): PerfilNaTela {
  const p = v as PerfilNaTela | null;
  if (!p || !Array.isArray(p.disse) || !Array.isArray(p.percebi) || !Array.isArray(p.mudou) || !Array.isArray(p.assuntos) || !p.perceber || !p.comeco)
    throw new Error('Não consegui ler o que o Mister aprendeu.');
  return p;
}

/** "20/12", e com o ano quando não é o de agora. Recebe o dia ('AAAA-MM-DD') ou o instante; o dia é o da loja. */
export function diaMes(v: string, agora: Date = new Date()): string {
  const dia = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : hojeNaLoja(new Date(v));
  return `${dia.slice(8, 10)}/${dia.slice(5, 7)}${dia.slice(0, 4) === hojeNaLoja(agora).slice(0, 4) ? '' : `/${dia.slice(0, 4)}`}`;
}

/** "9 de 11 vezes, desde 20/12". */
export const quantasVezes = (l: Pick<LinhaPercebida, 'vezes' | 'de' | 'provaDesde'>, agora: Date = new Date()): string =>
  `${l.vezes} de ${l.de} ${l.de === 1 ? 'vez' : 'vezes'}, desde ${diaMes(l.provaDesde, agora)}`;

/** Quando a linha que ele percebeu sai sozinha: só perto do fim, para a pessoa ainda poder responder. */
export function saiLogo(saiEm: string, agora: Date = new Date()): string | null {
  return saiEm <= diasAtrasNaLoja(-14, agora) ? `sai em ${diaMes(saiEm, agora)} se você não responder` : null;
}

export interface Retrato {
  texto: string;
  notas: string[];
}
/** "Em poucas palavras": o resumo que ele escreveu de madrugada, ou por que ainda não há um. */
export function emPoucasPalavras(p: Pick<PerfilNaTela, 'retrato' | 'perceber' | 'disse' | 'percebi'>, agora: Date = new Date()): Retrato {
  const { ligado, podeLigar, ultimaEm, falhouEm } = p.perceber;
  const ondeLiga = podeLigar ? 'Você liga em "Perceber o meu jeito", em "O jeito do Mister", nesta mesma página.' : 'Quem liga é o presidente da empresa.';
  const notas: string[] = [];
  if (ligado && falhouEm)
    notas.push(`A leitura da madrugada de ${diaMes(falhouEm, agora)} não terminou. ${ultimaEm ? `O que está aqui é da madrugada de ${diaMes(ultimaEm, agora)}.` : 'Ele tenta de novo na próxima.'}`);
  if (p.retrato) {
    notas.unshift(`Escrito pelo Mister na madrugada de ${diaMes(p.retrato.em, agora)}, a partir das suas respostas. É só um resumo: o que vale são as linhas.`);
    if (!ligado) notas.push(`Ele não muda mais: perceber o seu jeito está desligado nesta empresa. ${ondeLiga}`);
    return { texto: p.retrato.texto, notas };
  }
  if (!ligado) return { texto: 'O Mister segue só o que você disser. Perceber o seu jeito pelas respostas está desligado nesta empresa.', notas: [ondeLiga] };
  notas.unshift('Ele faz uma pergunta por conversa, no máximo duas por dia, e escreve o resumo de madrugada. Cada assunto tem o seu ritmo.');
  return { texto: p.disse.length + p.percebi.length ? 'Ainda é cedo para um resumo.' : 'Ainda é cedo para dizer.', notas };
}

/** As áreas com alguma resposta, e os nomes das que ainda não têm nenhuma. */
export function separarAssuntos(l: readonly AssuntoConhecido[]): { com: AssuntoConhecido[]; sem: string[] } {
  return { com: l.filter((a) => a.respostas > 0), sem: l.filter((a) => a.respostas === 0).map((a) => a.area) };
}

/** "Financeiro, Estoque e Pessoas". */
export const emLista = (nomes: readonly string[]): string => (nomes.length > 1 ? `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}` : (nomes[0] ?? ''));

/** Há o que apagar? Sem nada dito, percebido, mudado nem contado, o botão não aparece. */
export const temOQueApagar = (p: PerfilNaTela): boolean =>
  p.disse.length + p.percebi.length + p.mudou.length + p.comeco.feitas > 0 || !!p.retrato || !p.porAssunto || p.porAssunto.some((a) => a.respostas > 0);
