import { agoraNaLoja, type Loja } from '../compras-prontas.comum';
import { alertasDoTexto } from '../envio/alertas';
import { DE_PE } from '../envio/envio';
import type { EnvioLido, QuemRecebe } from '../envio/envio.banco';
import { envioNaTela, type EnvioNaTela } from '../envio/envio.telas';
import { fraseDeEnviar } from '../envio/envio.textos';
import { quandoNaLoja } from '../pedidos-prontos.telas';
import { diaBr, diaPorExtenso, embalagemPorExtenso, porUnidade, quanto } from '../quanto-pedir.textos';
import { comparar, embalagemDaMedida, medidaDeDentro, type Medida } from './cotacao';
import type { CotacaoLida, SituacaoDaCotacao, TextoDaCotacao } from './cotacao.banco';
import { atrasoPorExtenso, faixaDaCotacao, fretePorExtenso, oQueOlhar, oQueSeCota, pagaPorExtenso, porQueFechou, relacao, type Faixa } from './cotacao.textos';

// A COTAÇÃO COMO A PESSOA A VÊ: cada fornecedor com a mensagem, o que ele escreveu e o preço que alguém anotou, lado a lado. Só para quem vê
// valores.

/** O diálogo "Pedir cotação": o que se pede e a quem, antes de ela existir. */
export type ParaCotar = {
  produto: { id: string; nome: string };
  /** Já há uma aberta deste produto: é ela que a pessoa abre. */
  aberta: string | null;
  /** Em `unidade`; nula: ninguém sabe, e a pessoa diz. */
  quantidade: number | null;
  /** De onde ela saiu. */
  porque: string | null;
  unidade: string;
  /** "kg", "caixa de 12 latas" */
  embalagem: string;
  /** Só número inteiro. */
  inteira: boolean;
  /** "quinta, 14/01" */
  acaba: string | null;
  /** Quantos se escolhem (Configurações › Compras, "Cotar com"). */
  ate: number;
  /** Quem já vende o produto, o de sempre na frente. */
  fornecedores: { id: string; nome: string; relacao: string; marcado: boolean }[];
  /** Os outros do cadastro. */
  outros: { id: string; nome: string }[];
};

/** Falta mandar · a mensagem foi e ele não respondeu · respondeu, e falta anotar o preço · com o preço. */
export type SituacaoDoFornecedor = 'por_mandar' | 'esperando' | 'sem_preco' | 'com_preco';

export type PrecoNaCotacao = {
  /** Como foi anotado: volta ao formulário para corrigir. */
  precoCentavos: number;
  unidade: string;
  fator: number;
  freteCentavos: number | null;
  chegaEm: string | null;
  pagaDias: number | null;
  /** "o kg", "a caixa de 12 latas" */
  medida: string;
  totalCentavos: number;
  frete: string;
  /** "quinta, 14/01" */
  chega: string | null;
  /** "6 dias depois de acabar" */
  atraso: string | null;
  /** Verdadeiro: chega antes de acabar. Nulo: não se sabe. */
  aTempo: boolean | null;
  paga: string;
  /** "48 kg", quando a embalagem inteira traz mais do que se precisa. */
  vem: string | null;
  maisBarato: boolean;
  quem: string | null;
  quando: string;
};

export type FornecedorNaCotacao = {
  rascunhoId: string;
  numero: number;
  versao: number;
  fornecedor: { id: string; nome: string; telefone: string | null };
  relacao: string;
  novo: boolean;
  situacao: SituacaoDoFornecedor;
  envio: EnvioNaTela | null;
  escreveu: { quando: string; texto: string; quem: string | null; alertas: string[] }[];
  preco: PrecoNaCotacao | null;
};

export type CotacaoNaTela = {
  id: string;
  versao: number;
  situacao: SituacaoDaCotacao;
  /** Por que não dá mais para mexer nela; nulo com ela aberta. */
  fechada: string | null;
  loja: { id: string; nome: string };
  /** "Queijo Muçarela, 40 kg" */
  titulo: string;
  produto: { id: string; nome: string };
  /** "quinta, 14/01" */
  acaba: string | null;
  /** "hoje, às 07:00" */
  criada: { quando: string; quem: string | null };
  /** "27/01" */
  vale: string;
  /** Os textos que ainda não foram, e o que se digita para mandar. */
  porMandar: { ids: string[]; frase: string } | null;
  faixa: Faixa | null;
  olhar: { nome: string; texto: string }[];
  /** Em que medida se anota o preço. A primeira é a da pergunta. */
  medidas: { unidade: string; rotulo: string }[];
  /** Em "outra embalagem", o que se conta dentro dela: "kg". */
  dentro: string;
  fornecedores: FornecedorNaCotacao[];
};

export type ParaMostrar = {
  c: CotacaoLida;
  loja: Pick<Loja, 'fuso'>;
  agora: Date;
  /** O último envio de cada texto. */
  envios: ReadonlyMap<string, EnvioLido>;
  /** Quantas vezes cada fornecedor já vendeu. */
  recebem: ReadonlyMap<string, Pick<QuemRecebe, 'vendeu'>>;
  deCostume: string | null;
  /** Nulo também na cotação fechada: ela não espera mais nada. */
  acabaEm: string | null;
  medidas: readonly Medida[];
};

/** A mensagem dele ainda pode sair: não foi, não saiu, ou a Meta avisou que não chegou. */
export const podeIr = (t: Pick<TextoDaCotacao, 'situacao'>, ultimo: Pick<EnvioLido, 'situacao'> | undefined): boolean =>
  t.situacao !== 'descartado' && !(ultimo && DE_PE.includes(ultimo.situacao));

const respondeu = (t: TextoDaCotacao, e: EnvioLido | undefined): boolean => !!t.dados.colado || !!e?.respondidoEm;
const situacaoDe = (t: TextoDaCotacao, e: EnvioLido | undefined): SituacaoDoFornecedor =>
  t.dados.proposta ? 'com_preco' : respondeu(t, e) ? 'sem_preco' : e?.situacao === 'mandado' ? 'esperando' : 'por_mandar';

/** "caixa de 12 latas", "kg": uma medida, com o que ela traz na unidade do estoque. */
export const medidaPorExtenso = (m: Medida, unidade: string): string => embalagemPorExtenso(embalagemDaMedida(m), unidade);

export function cotacaoNaTela(p: ParaMostrar): CotacaoNaTela {
  const { c, loja, agora, envios } = p;
  const vendeu = (id: string) => p.recebem.get(id)?.vendeu ?? 0;
  const compara = comparar(
    c.quantidade, p.acabaEm,
    c.textos.map((t) => ({
      id: t.id, nome: t.fornecedor.nome, deCostume: t.fornecedor.id === p.deCostume, novo: vendeu(t.fornecedor.id) === 0, proposta: t.dados.proposta ?? null,
    })),
  );
  const diaDe = (e: EnvioLido) => agoraNaLoja(loja.fuso, new Date(e.reservadoEm)).dia;
  const assim = (s: SituacaoDoFornecedor) => c.textos.filter((t) => situacaoDe(t, envios.get(t.id)) === s);
  const vao = c.situacao === 'aberta' ? c.textos.filter((t) => podeIr(t, envios.get(t.id)) && situacaoDe(t, envios.get(t.id)) === 'por_mandar') : [];
  const frase = vao.length ? fraseDeEnviar(vao.map((t) => t.numero)) : null;

  return {
    id: c.id,
    versao: c.versao,
    situacao: c.situacao,
    fechada: porQueFechou(c),
    loja: c.loja,
    titulo: oQueSeCota(c.item.nome, c),
    produto: { id: c.item.id, nome: c.item.nome },
    acaba: p.acabaEm ? diaPorExtenso(p.acabaEm) : null,
    criada: { quando: quandoNaLoja(c.criadaEm, loja, agora), quem: c.criadaPorNome },
    vale: diaBr(agoraNaLoja(loja.fuso, new Date(c.venceEm)).dia),
    porMandar: frase ? { ids: vao.map((t) => t.id), frase } : null,
    faixa:
      c.situacao === 'aberta'
        ? faixaDaCotacao(
            {
              frase: vao.length === c.textos.length ? frase : null,
              esperando: assim('esperando').map((t) => ({ nome: t.fornecedor.nome, dia: diaDe(envios.get(t.id) as EnvioLido) })),
              semPreco: assim('sem_preco').map((t) => t.fornecedor.nome),
            },
            compara, c.item.nome, p.acabaEm,
          )
        : null,
    olhar: oQueOlhar(compara, c.quantidade, c.unidade),
    medidas: p.medidas.map((m) => ({ unidade: m.unidade, rotulo: porUnidade(medidaPorExtenso(m, c.unidade)) })),
    dentro: medidaDeDentro(c).unidade,
    fornecedores: c.textos.map((t): FornecedorNaCotacao => {
      const e = envios.get(t.id);
      const envio = e ? envioNaTela(e, loja, agora, true) : null;
      const { proposta, colado } = t.dados;
      const comPreco = compara.comPreco.find((x) => x.id === t.id);
      return {
        rascunhoId: t.id,
        numero: t.numero,
        versao: t.versao,
        fornecedor: { id: t.fornecedor.id, nome: t.fornecedor.nome, telefone: t.fornecedor.telefone },
        relacao: relacao(t.fornecedor.id === p.deCostume, vendeu(t.fornecedor.id)),
        novo: vendeu(t.fornecedor.id) === 0,
        situacao: situacaoDe(t, e),
        envio,
        escreveu: [
          ...(envio?.respostas ?? []),
          ...(colado ? [{ quando: quandoNaLoja(colado.em, loja, agora), texto: colado.texto, quem: colado.quem, alertas: alertasDoTexto(colado.texto) }] : []),
        ],
        preco:
          proposta && comPreco
            ? {
                precoCentavos: proposta.precoCentavos,
                unidade: proposta.unidade,
                fator: proposta.fator,
                freteCentavos: proposta.freteCentavos,
                chegaEm: proposta.chegaEm,
                pagaDias: proposta.pagaDias,
                medida: porUnidade(medidaPorExtenso(proposta, c.unidade)),
                totalCentavos: comPreco.conta.totalCentavos,
                frete: fretePorExtenso(proposta.freteCentavos),
                chega: proposta.chegaEm ? diaPorExtenso(proposta.chegaEm) : null,
                atraso: atrasoPorExtenso(comPreco.atraso),
                aTempo: comPreco.atraso === null ? null : comPreco.atraso <= 0,
                paga: pagaPorExtenso(proposta.pagaDias),
                vem: comPreco.conta.quantidade > c.quantidade ? quanto(comPreco.conta.quantidade, c.unidade) : null,
                maisBarato: compara.barato?.id === t.id,
                quem: proposta.quem,
                quando: quandoNaLoja(proposta.em, loja, agora),
              }
            : null,
      };
    }),
  };
}

// ─── A lista ─────────────────────────────────────────────────────────────────

export type CotacaoNaLista = {
  id: string;
  titulo: string;
  loja: { id: string; nome: string };
  /** "hoje, às 07:00" */
  quando: string;
  /** "2 de 3 com preço" */
  andamento: string;
};
export const cotacaoNaLista = (c: CotacaoLida, loja: Pick<Loja, 'fuso'>, agora: Date): CotacaoNaLista => ({
  id: c.id,
  titulo: oQueSeCota(c.item.nome, c),
  loja: c.loja,
  quando: quandoNaLoja(c.criadaEm, loja, agora),
  andamento: `${c.textos.filter((t) => t.dados.proposta).length} de ${c.textos.length} com preço`,
});
