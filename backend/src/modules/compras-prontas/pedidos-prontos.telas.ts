import { agoraNaLoja, type Agora, type Loja } from './compras-prontas.comum';
import type { DoEnvio } from './envio/envio.telas';
import { freteDaLinha, passouDaHora, soInteira, type ContaGuardada, type LinhaDoRascunho } from './pedidos-prontos';
import { DIAS_DE_ATRASO, type PedidoAberto } from './quanto-pedir';
import {
  acabaPorExtenso, contaPorExtenso, diaBr, diaPorExtenso, duraPorExtenso, embalagemPorExtenso, emLista, emReais, entregaPorExtenso, FALTAS, faltasDaConta,
  limitePorExtenso, quandoPorExtenso, quanto,
} from './quanto-pedir.textos';
import type { AvisoDoPlastico } from './plastico';
import type { LinhaLida, RascunhoLido } from './rascunhos.banco';

// O PEDIDO PRONTO COMO A PESSOA O VÊ: a linha da lista e a gaveta. Os textos saem todos daqui, no relógio da loja, e as telas só mostram.
// Quem não tem "Ver valores em R$" recebe os mesmos campos com o dinheiro nulo.

export type PedidoNaLista = {
  id: string;
  numero: number;
  versao: number;
  loja: { id: string; nome: string };
  fornecedor: { id: string; nome: string };
  /** O que vai no pedido, na ordem do nome. */
  produtos: string[];
  entrega: { dia: string; hora: string | null };
  limite: { dia: string; hora: string | null; passou: boolean; texto: string };
  totalCentavos: number | null;
  /** Quantos vão sem preço de nota: ficam fora do total. */
  semPreco: number;
  mexido: boolean;
  envio: DoEnvio;
};

export type ItemDoPedido = {
  itemId: string;
  nome: string;
  embalagens: number;
  /** O que a conta pede: diferente de `embalagens`, alguém mudou. */
  daConta: number;
  /** Só número inteiro: a caixa não vai pela metade. */
  inteira: boolean;
  /** "fardo de 12 latas"; sem embalagem no cadastro, "kg". */
  embalagem: string;
  /** "25 fardos" */
  quantidade: string;
  /** "300 latas", quando a embalagem não é a própria unidade do estoque. */
  noEstoque: string | null;
  tem: string;
  acaba: string;
  dura: string;
  conta: string;
  /** De onde o consumo veio, quando não foi só da venda. */
  saidas: string | null;
  avisos: string[];
  quemMudou: string | null;
  marca: string | null;
  /** As opções, quando o produto tem mais de uma. */
  marcas: string[];
  precoCentavos: number | null;
  totalCentavos: number | null;
  /** O frete que veio com o preço da cotação: soma no total do pedido, e não no do produto. */
  freteCentavos: number | null;
};

export type PedidoNaGaveta = Omit<PedidoNaLista, 'fornecedor' | 'produtos'> & {
  situacao: string;
  /** Tem produto no preço de uma cotação: não há conta do Regem para onde voltar. */
  daCotacao: boolean;
  /** Por que não dá mais para mexer nele; nulo com ele aberto. */
  fechado: string | null;
  /** O pedido em Estoque › Pedidos que nasceu dele. */
  listaId: string | null;
  fornecedor: { id: string; nome: string; contato: string | null; telefone: string | null; email: string | null };
  /** "Chega em quarta, 13/01, às 09:00. A entrega seguinte é em quarta, 20/01." */
  chega: string;
  /** Quando a conta foi feita: "hoje, às 07:00". */
  contaEm: string;
  /** Quem mudou as quantidades por último, e quando. */
  quemMexeu: { nome: string | null; quando: string } | null;
  eventos: string[];
  /** O que a lei do lugar não deixa entregar ao cliente, entre o que vai neste pedido. */
  plastico: AvisoDoPlastico | null;
  itens: ItemDoPedido[];
};

const dinheiro = (centavos: number | null, ver: boolean): number | null => (ver ? centavos : null);
const vao = (r: RascunhoLido): LinhaLida[] => r.linhas.filter((l) => l.embalagens > 0);

function comum(r: RascunhoLido, agora: Agora, ver: boolean, envio: DoEnvio) {
  const passou = passouDaHora(r, agora);
  return {
    id: r.id,
    numero: r.numero,
    versao: r.versao,
    loja: r.loja,
    entrega: { dia: r.entregaEm, hora: r.entregaAs },
    limite: { dia: r.limiteDia, hora: r.limiteHora, passou, texto: limitePorExtenso(r, agora.dia, passou) },
    totalCentavos: dinheiro(r.totalCentavos, ver),
    semPreco: vao(r).filter((l) => l.precoCentavos === null).length,
    mexido: r.mexido,
    envio,
  };
}

type DaLoja = Pick<Loja, 'fuso'>;
/** Um instante gravado, no relógio da loja: "hoje, às 07:00". */
export const quandoNaLoja = (em: string, loja: DaLoja, instante: Date): string =>
  quandoPorExtenso(agoraNaLoja(loja.fuso, new Date(em)), agoraNaLoja(loja.fuso, instante).dia);

export const naLista = (r: RascunhoLido, loja: DaLoja, instante: Date, ver: boolean, envio: DoEnvio): PedidoNaLista => ({
  ...comum(r, agoraNaLoja(loja.fuso, instante), ver, envio),
  fornecedor: { id: r.fornecedor.id, nome: r.fornecedor.nome },
  produtos: vao(r).map((l) => l.nome),
});

export const naGaveta = (r: RascunhoLido, loja: DaLoja, instante: Date, ver: boolean, envio: DoEnvio, plastico: AvisoDoPlastico | null = null): PedidoNaGaveta => ({
  ...comum(r, agoraNaLoja(loja.fuso, instante), ver, envio),
  fornecedor: r.fornecedor,
  situacao: r.situacao,
  daCotacao: temCotado(r.linhas),
  fechado: porQueFechou(r),
  listaId: r.listaId,
  chega: entregaPorExtenso({ chega: r.entregaEm, volta: r.seguinteEm }, r.entregaAs),
  contaEm: quandoNaLoja(r.contaEm, loja, instante),
  quemMexeu: r.mexidoEm ? { nome: r.mexidoPorNome, quando: quandoNaLoja(r.mexidoEm, loja, instante) } : null,
  eventos: eventosPorExtenso(r.linhas),
  plastico,
  itens: r.linhas.map((l) => itemDaGaveta(l, ver)),
});

function itemDaGaveta(l: LinhaLida, ver: boolean): ItemDoPedido {
  const { conta, extras, dias, saidas, naoContados, unidade } = l.conta;
  const e = conta.embalagem;
  return {
    itemId: l.itemId,
    nome: l.nome,
    embalagens: l.embalagens,
    daConta: l.embalagensDaConta,
    inteira: soInteira(e),
    embalagem: embalagemPorExtenso(e, unidade),
    quantidade: quanto(l.embalagens, e.unidade),
    noEstoque: e.fator === 1 ? null : quanto(l.quantidade, unidade),
    tem: quanto(Math.max(0, conta.saldo), unidade),
    acaba: acabaPorExtenso(conta),
    dura: duraPorExtenso(conta),
    conta: contaPorExtenso(conta, extras),
    saidas: saidasPorExtenso(saidas, unidade),
    avisos: [
      ...cotadoPorExtenso(l, ver),
      ...faltasDaConta(conta, dias).filter((f) => f !== 'sem_preco' || (ver && !l.conta.cotado)).map((f) => FALTAS[f]),
      ...naoContados.map((p) => naoContado(p, unidade)),
    ],
    quemMudou: l.embalagens !== l.embalagensDaConta ? l.mexidoPorNome : null,
    marca: l.marca,
    marcas: l.marcas.length > 1 ? l.marcas : [],
    precoCentavos: dinheiro(l.precoCentavos, ver),
    totalCentavos: dinheiro(l.precoCentavos === null ? null : Math.round(l.embalagens * l.precoCentavos), ver),
    freteCentavos: dinheiro(freteDaLinha(l) || null, ver),
  };
}

export const temCotado = (linhas: readonly LinhaDoRascunho[]): boolean => linhas.some((l) => l.embalagens > 0 && !!l.conta.cotado);
const cotadoPorExtenso = (l: LinhaDoRascunho, ver: boolean): string[] => {
  const { cotado } = l.conta;
  if (!cotado) return [];
  const frete = freteDaLinha(l);
  return [`O preço é o da cotação de ${diaBr(cotado.em)}${ver && frete ? `, e o frete de ${emReais(frete)} entra no total` : ''}.`];
};

const naoContado = (p: PedidoAberto, unidade: string): string =>
  `Não contei o pedido "${p.nome}", de ${quanto(p.quantidade, unidade)} para ${diaBr(p.esperado)}: ` +
  `${p.daLoja ? `ele está atrasado há mais de ${DIAS_DE_ATRASO} dias` : 'ele está sem loja'}. Receba ou exclua em Estoque › Pedidos.`;

/** Só quando há o que explicar: a produção também usa o insumo, e a perda não entra na conta. */
function saidasPorExtenso(s: ContaGuardada['saidas'], unidade: string): string | null {
  if (!s.producao && !s.perda) return null;
  const usou = [s.venda ? `${quanto(s.venda, unidade)} na venda` : '', s.producao ? `${quanto(s.producao, unidade)} na produção` : ''].filter(Boolean);
  return [
    usou.length ? `No período olhado, saíram ${emLista(usou)}.` : '',
    s.perda ? `A perda de ${quanto(s.perda, unidade)} ficou fora da conta.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** "Domingo, 17/01, tem jogo (A x B). Pelos dias parecidos, somei 60 garrafas e 40 latas." */
export function eventosPorExtenso(linhas: readonly Pick<LinhaDoRascunho, 'conta'>[]): string[] {
  const eventos = new Map<string, { dia: string; nome: string; tipo: string; soma: Map<string, number> }>();
  for (const { conta } of linhas)
    for (const x of conta.extras) {
      const chave = `${x.dia}|${x.tipo}|${x.nome}`;
      const e = eventos.get(chave) ?? { dia: x.dia, nome: x.nome, tipo: x.tipo, soma: new Map<string, number>() };
      e.soma.set(conta.unidade, (e.soma.get(conta.unidade) ?? 0) + x.quanto);
      eventos.set(chave, e);
    }
  return [...eventos.values()]
    .sort((a, b) => (a.dia < b.dia ? -1 : 1))
    .map((e) => {
      const dia = diaPorExtenso(e.dia);
      const somei = emLista([...e.soma].sort(([, a], [, b]) => b - a).map(([un, n]) => quanto(Math.round(n * 10) / 10, un)));
      return `${dia.charAt(0).toUpperCase()}${dia.slice(1)}, ${e.tipo === 'jogo' ? 'tem jogo' : 'é feriado'} (${e.nome}). Pelos dias parecidos, somei ${somei}.`;
    });
}

export function porQueFechou(r: Pick<RascunhoLido, 'situacao' | 'fechadoPorNome' | 'listaId'>): string | null {
  switch (r.situacao) {
    case 'aberto':
      return null;
    case 'virou_pedido':
      if (!r.listaId) return 'O pedido que nasceu dele foi excluído. Se ainda faltar alguma coisa, sai outro pedido pronto, com outro número.';
      return `Já virou pedido${r.fechadoPorNome ? `: quem abriu foi ${r.fechadoPorNome}` : ''}. Ele está em Estoque › Pedidos.`;
    case 'enviado':
      return `Já foi enviado ao fornecedor.${r.listaId ? ' Ele está em Estoque › Pedidos.' : ''}`;
    case 'passou':
      return 'A hora de pedir para esta entrega passou.';
    case 'sem_itens':
      return 'Nada mais precisa ser pedido: o que tem dá até a entrega seguinte.';
    default:
      return r.fechadoPorNome
        ? `${r.fechadoPorNome} disse que não pede desta vez.`
        : 'Não vale mais: os dias de entrega do fornecedor mudaram, ou esta entrega já tem resposta.';
  }
}

/** A quantidade que não dá: "Refrigerante em lata: em fardo, só número inteiro." */
export const soInteiraPorExtenso = (l: LinhaLida): string => `${l.nome}: em ${l.conta.conta.embalagem.unidade}, só número inteiro.`;
