import { sql } from 'drizzle-orm';
import { linhas, type Executor } from '../compras-prontas.comum';
import type { CotacaoLida, TextoDaCotacao } from '../cotacao/cotacao.banco';
import { quantoSeCota } from '../cotacao/cotacao.textos';
import { marcasDoPedido, oQueVai, type MarcaEscolhida } from '../pedido-que-vai';
import { totalDasLinhas } from '../pedidos-prontos';
import { embalagensPorExtenso, emLista } from '../quanto-pedir.textos';
import type { LinhaLida, RascunhoLido } from '../rascunhos.banco';
import { conferirTextoDaCotacao, conferirTextoDoPedido } from './envio';
import { assuntoDaCotacao, assuntoDoPedido, oQueCota, quemPede, textoDaCotacao, textoDoPedido } from './envio.textos';

// A MENSAGEM DE UM RASCUNHO, montada com o que o banco tem agora: a mesma na tela, antes de mandar, e na reserva, com o rascunho travado.

/** `licenca`: o recado ao fornecedor (a licença, outra hora de entrega, o aviso ao contato antigo). */
export type TipoDaMensagem = 'pedido' | 'cotacao' | 'cobranca' | 'licenca';

export type Mensagem = {
  tipo: TipoDaMensagem;
  rascunhoId: string;
  numero: number;
  versao: number;
  fornecedor: { id: string; nome: string };
  assunto: string;
  texto: string;
  arquivo: string;
  /** As do modelo da Meta: quem recebe, quem pede e o que é. */
  variaveis: string[];
  /** O que conta no teto do dia; nulo: a mensagem não compra nada. */
  valorCentavos: number | null;
  /** Os produtos sem preço de nota: o valor deles ninguém sabe. */
  semPreco: string[];
  /** A marca de cada produto, para o pedido que nasce depois de a mensagem ir. */
  marcas: ReadonlyMap<string, string>;
  /** Os que têm duas marcas ou mais e nenhuma escolhida: a pessoa escolhe antes. */
  semMarca: LinhaLida[];
  /** Na cobrança: o crédito que se pede, e o que vai junto ("A foto e o número da nota"). */
  credito?: { valorCentavos: number; vaiJunto: string };
  /** As fotos que vão com ela: anexo no e-mail, dentro do PDF no WhatsApp. */
  fotos?: { ref: string; titulo: string }[];
  /** Por que este texto não pode ir; nulo: pode. */
  conferir: (escrito: string) => string | null;
};

/** "Burger da Praça, loja Centro": quem o fornecedor lê que está pedindo. */
export async function lerQuemPede(ex: Executor, tenantId: string, loja: string): Promise<string> {
  const [e] = linhas(await ex.execute(sql`select nome from empresa where id = ${tenantId}::uuid`));
  return quemPede(String(e?.nome ?? ''), loja);
}

export function mensagemDoPedido(r: RascunhoLido, de: string, escolhidas: readonly MarcaEscolhida[]): Mensagem {
  const vao = oQueVai(r);
  const { marcas, faltam } = marcasDoPedido(vao, escolhidas);
  const partes = {
    numero: r.numero, de, fornecedor: r.fornecedor.nome, contato: r.fornecedor.contato, entregaEm: r.entregaEm, entregaAs: r.entregaAs,
    linhas: vao.map((l) => ({ nome: l.nome, marca: marcas.get(l.itemId) ?? null, quanto: embalagensPorExtenso(l.embalagens, l.conta.conta.embalagem, l.conta.unidade) })),
  };
  const texto = textoDoPedido(partes);
  return {
    tipo: 'pedido',
    rascunhoId: r.id,
    numero: r.numero,
    versao: r.versao,
    fornecedor: { id: r.fornecedorId, nome: r.fornecedor.nome },
    assunto: assuntoDoPedido(partes),
    texto,
    arquivo: `pedido-de-compra-${r.numero}.pdf`,
    variaveis: [r.fornecedor.contato || r.fornecedor.nome, de, `o pedido de compra nº ${r.numero}`],
    valorCentavos: totalDasLinhas(vao),
    semPreco: vao.filter((l) => l.precoCentavos === null).map((l) => l.nome),
    marcas,
    semMarca: faltam,
    conferir: (escrito) => {
      const { faltam: tirou, sobram: pos } = conferirTextoDoPedido(texto, escrito);
      if (!tirou.length && !pos.length) return null;
      return [
        'O produto e a quantidade mudam no pedido, não no texto.',
        ...(tirou.length ? [`Falta: ${emLista(tirou)}.`] : []),
        ...(pos.length ? [`Não está no pedido: ${emLista(pos)}.`] : []),
      ].join(' ');
    },
  };
}

/** O mesmo texto a cada fornecedor. Só pergunta: não tem valor, e o teto do dia não entra. */
export function mensagemDaCotacao(c: CotacaoLida, t: TextoDaCotacao, de: string): Mensagem {
  const partes = { de, quanto: quantoSeCota(c), produto: c.item.nome, medida: c.medida.unidade };
  return {
    tipo: 'cotacao',
    rascunhoId: t.id,
    numero: t.numero,
    versao: t.versao,
    fornecedor: { id: t.fornecedor.id, nome: t.fornecedor.nome },
    assunto: assuntoDaCotacao(de),
    texto: textoDaCotacao(partes),
    arquivo: `pedido-de-preco-${t.numero}.pdf`,
    variaveis: [t.fornecedor.contato || t.fornecedor.nome, de, `o pedido de preço nº ${t.numero}`],
    valorCentavos: null,
    semPreco: [],
    marcas: new Map(),
    semMarca: [],
    conferir: (escrito) =>
      conferirTextoDaCotacao(oQueCota(partes), escrito) ? null : `Deixe "${oQueCota(partes)}" no texto: a comparação só vale com todos cotando a mesma coisa.`,
  };
}
