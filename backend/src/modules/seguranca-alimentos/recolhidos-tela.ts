import { emLista, quanto } from '../compras-prontas/quanto-pedir.textos';
import { diaInteiro } from '../cozinha/cozinha-textos';
import type { RelogioDaLoja } from '../cozinha/cozinha-contas';
import type { OndeVai } from './onde-vai.leitura';
import {
  compradoEm, etiquetasNaoUsar, naLoja, NOME_DA_RESPOSTA, NOME_DO_RECOLHIDO, RESPOSTAS_DO_LOTE, topoDoRecolhido, type Faixa, type RespostaDoLote, type SituacaoDoRecolhido, type Sobra,
} from './recolhidos-contas';
import type { RecolhidoLido } from './recolhidos.leitura';

// "RECOLHIDOS QUE A LOJA COMPROU", em palavras (protótipo `mockups/regem-seguranca-dos-alimentos.html`, "Quando dá problema"). Sem banco: do
// que foi lido (`recolhidos.leitura.ts`) ao que a tela escreve. A tela não faz conta nem formata data.
//
// A LISTA ABERTA NÃO DIZ o motivo nem o lote: os dois estão na resolução, e a tela manda a pessoa ler lá. O destino do que é do lote
// recolhido quem diz é o fabricante.

export interface LinhaDoRecolhido {
  id: string;
  nome: string;
  marca: string;
  /** "Recolhimento voluntário". */
  disse: string;
  publicado: string;
  naLoja: string;
  comprado: string;
  situacao: SituacaoDoRecolhido;
  situacaoNome: string;
}

/** Quem começou, quando a lista diz: a própria empresa avisou (voluntário) ou a Anvisa mandou. */
export const recolhimentoDito = (medida: string): string => (/volunt[aá]ri/i.test(medida) ? 'Recolhimento voluntário' : 'Recolhimento');
const compradoDito = (r: RecolhidoLido): string => (r.compras.length ? compradoEm(r.compras) : 'A compra não está mais no sistema');

export const linhaDoRecolhido = (r: RecolhidoLido): LinhaDoRecolhido => ({
  id: r.id, nome: r.naLoja.nome, marca: r.naLoja.marca, disse: recolhimentoDito(r.medida), publicado: diaInteiro(r.publicadoEm), naLoja: naLoja(r.naLoja.sobra, r.naLoja.unidade), comprado: compradoDito(r),
  situacao: r.naLoja.situacao, situacaoNome: NOME_DO_RECOLHIDO[r.naLoja.situacao],
});

// ─── A resolução ─────────────────────────────────────────────────────────────

const comTracos = (dia: string): string => dia.split('-').reverse().join('-');
/**
 * As resoluções da Anvisa que falam de recolhimento no Diário Oficial do dia da publicação (Seção 1). A lista aberta não traz o endereço da
 * resolução, e a busca do Diário não acha pelo número do processo: pelo dia, acha (conferido em 29/12/2026 com uma resolução de 2023).
 */
export const noDiarioOficial = (publicadoEm: string): string => {
  const dia = comTracos(publicadoEm);
  return `https://www.in.gov.br/consulta/-/buscar/dou?q=Anvisa+recolhimento&s=do1&exactDate=personalizado&publishFrom=${dia}&publishTo=${dia}&sortType=0`;
};

// ─── A gaveta ────────────────────────────────────────────────────────────────

export interface ConferenciaNaTela {
  id: string;
  quando: string;
  quem: string;
  resposta: RespostaDoLote;
  respostaNome: string;
  lote: string | null;
  foto: string | null;
}
export interface GavetaDoRecolhido {
  id: string;
  nome: string;
  marca: string;
  loja: { id: string; nome: string };
  situacao: SituacaoDoRecolhido;
  situacaoNome: string;
  topo: Faixa;
  anvisa: { quando: string; medida: string; empresa: string | null; produtos: string[]; processo: string; diario: string };
  compra: { de: string; em: string; sobra: string; lotes: string | null };
  onde: OndeVai;
  /** O que fazer, enquanto ninguém conferiu. */
  passos: { titulo: string; texto: string }[];
  respostas: { id: RespostaDoLote; nome: string; efeito: string }[];
  /** Da mais nova à mais antiga. */
  conferencias: ConferenciaNaTela[];
  pode: { conferir: boolean; etiquetas: number | null };
  versao: string;
}

export const PASSOS_DO_RECOLHIDO = [
  { titulo: 'Separar', texto: 'Longe do que está em uso, com a etiqueta "NÃO USAR".' },
  { titulo: 'Fotografar o lote', texto: 'Eu leio, e você confere com a resolução.' },
  { titulo: 'É o lote recolhido?', texto: 'O destino quem diz é o fabricante.' },
  { titulo: 'Não é?', texto: 'Anoto quem conferiu, e o produto volta para a cozinha.' },
];

export function sobraDita(s: Sobra, unidade: string): string {
  if (s.quanto === null) return `Até ${quanto(s.ate, unidade)} no estoque. O sistema não separa por lote.`;
  return s.quanto > 0 ? quanto(s.quanto, unidade) : 'Nada';
}
const semRepetir = (xs: readonly string[]): string[] => [...new Set(xs)];

/** O que se faz com ele agora: conferir enquanto resta ou pode restar; a etiqueta, no que fica separado. */
export const pedeEtiqueta = (r: RecolhidoLido): boolean => (r.naLoja.situacao === 'confira' || r.naLoja.situacao === 'separado') && r.naLoja.sobra.quanto !== 0;

export function gavetaDoRecolhido(r: RecolhidoLido, loja: { id: string; nome: string }, onde: OndeVai, grava: boolean, relogio: RelogioDaLoja): GavetaDoRecolhido {
  const { naLoja: x } = r;
  const lotes = semRepetir(r.compras.flatMap((c) => (c.lotes ?? []).flatMap((l) => (l.codigo ? [l.codigo] : []))));
  return {
    id: r.id, nome: x.nome, marca: x.marca, loja: { id: loja.id, nome: loja.nome }, situacao: x.situacao, situacaoNome: NOME_DO_RECOLHIDO[x.situacao], topo: topoDoRecolhido(x),
    anvisa: { quando: diaInteiro(r.publicadoEm), medida: recolhimentoDito(r.medida), empresa: r.empresa, produtos: r.textos, processo: r.processo, diario: noDiarioOficial(r.publicadoEm) },
    compra: {
      de: emLista(semRepetir(r.compras.map((c) => c.fornecedor ?? 'fornecedor sem nome no sistema'))) || 'A compra não está mais no sistema',
      em: emLista(r.compras.map((c) => `${diaInteiro(c.dia)} (${quanto(c.quantidade, x.unidade)})`)) || 'A compra não está mais no sistema',
      sobra: sobraDita(x.sobra, x.unidade), lotes: lotes.length ? emLista(lotes) : null,
    },
    onde, passos: x.situacao === 'confira' ? PASSOS_DO_RECOLHIDO : [], respostas: RESPOSTAS_DO_LOTE.map((id) => ({ id, ...NOME_DA_RESPOSTA[id] })),
    conferencias: r.conferencias.map((c) => ({
      id: c.id, quando: `${diaInteiro(relogio.dia(c.em))}, às ${relogio.hora(c.em)}`, quem: c.quem, resposta: c.resposta, respostaNome: NOME_DA_RESPOSTA[c.resposta].nome, lote: c.lote, foto: c.fotoRef,
    })),
    pode: { conferir: grava && x.situacao !== 'acabou', etiquetas: grava && pedeEtiqueta(r) ? etiquetasNaoUsar(x.sobra, x.unidade) : null },
    versao: r.versao,
  };
}

/** A etiqueta "NÃO USAR": o que é, por quê e desde quando. O nome da loja sai no alto, como em toda etiqueta. */
export const etiquetaNaoUsar = (r: RecolhidoLido, hoje: string): string[] => [
  '@BNÃO USAR', `${r.naLoja.nome} ${r.naLoja.marca}`.trim(), `Recolhido em ${diaInteiro(r.publicadoEm)}`, `Separado em ${diaInteiro(hoje)}`,
];
