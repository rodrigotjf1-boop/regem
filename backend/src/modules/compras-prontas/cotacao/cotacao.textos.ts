import { diaPorExtenso, embalagensPorExtenso, emLista, emReais, quanto } from '../quanto-pedir.textos';
import { embalagemDaMedida, type Comparacao, type ComPreco, type Cotada } from './cotacao';

// O QUE A PESSOA LÊ NA COTAÇÃO. O nome do fornecedor vai sempre sem artigo: o cadastro não diz se é "o" ou "a".

const dias = (n: number): string => `${n} ${n === 1 ? 'dia' : 'dias'}`;

export const relacao = (deCostume: boolean, vendeu: number): string =>
  deCostume ? 'O de sempre' : vendeu === 0 ? 'Nunca vendeu para você' : `Já vendeu ${vendeu} ${vendeu === 1 ? 'vez' : 'vezes'}`;

export const fretePorExtenso = (centavos: number | null): string => (centavos === null ? 'Não disse o frete' : centavos === 0 ? 'Sem frete' : `Frete de ${emReais(centavos)}`);
export const pagaPorExtenso = (n: number | null): string => (n === null ? 'Não disse' : n === 0 ? 'À vista' : `Em ${dias(n)}`);
export const atrasoPorExtenso = (n: number | null): string | null =>
  n === null ? null : n === 0 ? 'No dia em que acaba' : n > 0 ? `${dias(n)} depois de acabar` : `${dias(-n)} antes de acabar`;

/** "40 kg", "5 caixas de 12 latas": quanto se pede, na medida da pergunta. */
export const quantoSeCota = (c: Cotada): string =>
  embalagensPorExtenso(Math.round((c.quantidade / c.medida.fator) * 1000) / 1000, embalagemDaMedida(c.medida), c.unidade);
/** "Queijo Muçarela, 40 kg" */
export const oQueSeCota = (produto: string, c: Cotada): string => `${produto}, ${quantoSeCota(c)}`;

/** De onde saiu a quantidade que o diálogo já traz. */
export const DO_PEDIDO_PRONTO = (numero: number): string => `É o que está no pedido pronto nº ${numero}.`;
export const DE_UMA_SEMANA = 'É o que a loja usa em uma semana.';

// ─── A faixa em cima da comparação ───────────────────────────────────────────

/** `falta`: alguém ainda responde, ou alguém ainda anota. `info`: o que a comparação diz. */
export type Faixa = { tom: 'falta' | 'info'; titulo: string; texto: string };

export type QuemFalta = {
  /** Nenhuma mensagem saiu ainda: o que se digita para mandar. */
  frase: string | null;
  /** Quem não respondeu, e o dia em que a mensagem foi. */
  esperando: readonly { nome: string; dia: string }[];
  /** Respondeu, e ninguém anotou o preço. */
  semPreco: readonly string[];
};

const foi = (n: number, um: string, mais: string): string => (n === 1 ? um : mais);

export function faixaDaCotacao(q: QuemFalta, c: Comparacao, produto: string, acabaEm: string | null): Faixa | null {
  if (q.frase) return { tom: 'falta', titulo: 'Falta mandar', texto: `O texto está pronto. Para mandar, digite "${q.frase}".` };
  if (q.esperando.length) {
    const n = q.esperando.length;
    const [um] = q.esperando;
    return {
      tom: 'falta',
      titulo: foi(n, 'Falta 1 resposta', `Faltam ${n} respostas`),
      texto: n === 1 ? `${um.nome} ainda não respondeu à mensagem de ${diaPorExtenso(um.dia)}.` : `${emLista(q.esperando.map((e) => e.nome))} ainda não responderam.`,
    };
  }
  if (q.semPreco.length) {
    const n = q.semPreco.length;
    return {
      tom: 'falta',
      titulo: foi(n, 'Falta anotar 1 preço', `Falta anotar ${n} preços`),
      texto: `${emLista(q.semPreco)} ${foi(n, 'respondeu', 'responderam')}. Anote o preço para comparar.`,
    };
  }
  return oQueAComparacaoDiz(c, produto, acabaEm);
}

/** Só o que a conta diz, sem escolher: quem escolhe é a pessoa. */
function oQueAComparacaoDiz(c: Comparacao, produto: string, acabaEm: string | null): Faixa | null {
  const { barato, aTempo, melhorATempo: melhor, comPreco } = c;
  if (comPreco.length < 2) return null;
  const chega = (p: ComPreco) => p.atraso !== null && p.atraso <= 0;
  if (barato && (!acabaEm || chega(barato))) {
    const de = comQuemCompara(c, barato);
    return { tom: 'info', titulo: `Mais barato: ${barato.nome}`, texto: `Sai ${emReais(diferenca(de, barato))} a menos que ${de.nome}${acabaEm ? ', e chega a tempo' : ''}.` };
  }
  if (!acabaEm) return null;
  const acaba = `${produto} acaba em ${diaPorExtenso(acabaEm)}`;
  if (melhor)
    return {
      tom: 'info',
      titulo: `Para chegar a tempo, ${melhor.deCostume ? 'o de sempre' : melhor.nome}`,
      texto:
        `${aTempo.length === 1 ? `Só ${melhor.nome} entrega a tempo` : `${melhor.nome} é o mais barato dos que entregam a tempo`}: ${acaba}.` +
        (barato ? ` Se der para esperar, ${barato.nome} sai ${emReais(diferenca(melhor, barato))} mais barato.` : ''),
    };
  const comDia = comPreco.filter((p) => p.atraso !== null);
  if (aTempo.length || comDia.length < comPreco.length) return null;
  const primeiro = comDia.reduce((a, b) => ((b.atraso as number) < (a.atraso as number) ? b : a));
  return { tom: 'info', titulo: 'Ninguém chega a tempo', texto: `${acaba}. Quem entrega antes é ${primeiro.nome}, em ${diaPorExtenso(primeiro.proposta.chegaEm as string)}.` };
}

const diferenca = (mais: ComPreco, menos: ComPreco): number => mais.conta.totalCentavos - menos.conta.totalCentavos;
/** Contra quem se diz a economia: o de sempre; sem ele na conta, o segundo menor total. */
const comQuemCompara = (c: Comparacao, barato: ComPreco): ComPreco => c.comPreco.find((p) => p.deCostume && p !== barato) ?? c.comPreco[1];

// ─── "O que olhar antes" ─────────────────────────────────────────────────────

/** Uma linha por fornecedor, com o que pesa a favor e contra: ela continua o nome dele. `unidade`: a do estoque, para o que vem a mais. */
export function oQueOlhar(c: Comparacao, quantidade: number, unidade: string): { nome: string; texto: string }[] {
  if (c.comPreco.length < 2) return [];
  const deCostume = c.comPreco.find((p) => p.deCostume);
  return c.comPreco.flatMap((p) => {
    const { chegaEm, pagaDias, freteCentavos } = p.proposta;
    const antes = deCostume && deCostume !== p && pagaDias !== null && deCostume.proposta.pagaDias !== null ? deCostume.proposta.pagaDias - pagaDias : 0;
    const [primeira, ...outras] = [
      c.barato === p
        ? `é o mais barato: ${emReais(diferenca(comQuemCompara(c, p), p))} a menos que ${comQuemCompara(c, p).nome}`
        : c.barato
          ? `custa ${emReais(diferenca(p, c.barato))} a mais que ${c.barato.nome}`
          : '',
      chegaEm === null ? 'não disse o dia da entrega' : p.atraso === null ? '' : p.atraso > 0 ? `só chega em ${diaPorExtenso(chegaEm)}, ${dias(p.atraso)} depois de acabar` : 'chega a tempo',
      freteCentavos === null ? 'não disse o frete, e o total pode subir' : '',
      p.conta.quantidade > quantidade ? `só vende inteiro: vêm ${quanto(p.conta.quantidade, unidade)}` : '',
      antes > 0 ? `pede o dinheiro ${dias(antes)} antes que ${(deCostume as ComPreco).nome}` : '',
      p.novo ? 'nunca vendeu para você' : '',
    ].filter(Boolean);
    return primeira ? [{ nome: p.nome, texto: [primeira, ...outras.map((f) => f[0].toUpperCase() + f.slice(1))].map((f) => `${f}.`).join(' ') }] : [];
  });
}

// ─── As recusas e os avisos ──────────────────────────────────────────────────

export function porQueFechou(c: { situacao: string; fechadaPorNome: string | null }): string | null {
  const quem = c.fechadaPorNome;
  switch (c.situacao) {
    case 'aberta':
      return null;
    case 'virou_pedido':
      return `Já virou pedido${quem ? `: quem escolheu foi ${quem}` : ''}. Ele está em Estoque › Pedidos.`;
    case 'encerrada':
      return `${quem ?? 'Alguém'} encerrou esta cotação.`;
    default:
      return 'A cotação venceu: o preço de duas semanas atrás não vale mais. Peça outra.';
  }
}
