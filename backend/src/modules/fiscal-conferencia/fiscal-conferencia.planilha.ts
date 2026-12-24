// AS PLANILHAS QUE VÃO AO CONTADOR — pelo escritor comum (V99): o nome do produto é texto de outra pessoa.
import type { Codigos } from '../../common/codigos-fiscais';
import { escreverXlsx, type Celula } from '../../common/escrever-planilha';
import { normalizarBusca } from '../estoque/movimentacoes-busca';
import type { contaDaBebida } from './fiscal-conferencia.bebida';
import { CAMPOS, fontesPorId, regraNoEstado, type Achado } from './fiscal-conferencia.regras';
import { codigoEscrito, ncmComPontos } from './fiscal-conferencia.textos';

export type Anexo = { arquivo: string; mime: string; bytes: Buffer };
type Coluna = [titulo: string, largura: number];

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const anexo = (arquivo: string, planilha: string, colunas: Coluna[], linhas: Celula[][]): Anexo => ({
  arquivo, mime: XLSX, bytes: escreverXlsx([colunas.map(([titulo]) => titulo), ...linhas], { planilha, larguras: colunas.map(([, l]) => l) }),
});

// ─── Os códigos a conferir (FR-5) ────────────────────────────────────────────────────────────────────────────────────────

export type ProdutoNaPlanilha = {
  id: string;
  nome: string;
  codigo: string | null;
  categoria: string | null;
  codigos: Codigos;
  /** O que não confere, com o proposto. */
  proposta: Achado[];
};

const DOS_CODIGOS: Coluna[] = [
  ['Produto', 36], ['Código PDV', 12], ['Categoria', 20], ['O que conferir', 26], ['Hoje', 26], ['Proposto', 26],
  ['Resposta do contador (certo, ou qual é o código)', 34], ['Por quê', 70], ['Norma', 60],
  ...CAMPOS.map((c): Coluna => [`${c.curto} no cadastro`, 20]),
];

/**
 * Uma linha por código a conferir, com o de hoje, o proposto, a regra e a coluna em que ele responde, na ordem do nome. Sem a venda nem
 * o preço: ele não precisa, e a planilha sai do Regem.
 */
export function planilhaDoContador(produtos: ProdutoNaPlanilha[], dia: string): Anexo {
  const emOrdem = produtos
    .map((p) => ({ p, chave: normalizarBusca(p.nome) }))
    .sort((a, b) => (a.chave < b.chave ? -1 : a.chave > b.chave ? 1 : a.p.id < b.p.id ? -1 : 1));
  const linhas = emOrdem.flatMap(({ p }) =>
    p.proposta.map((a): Celula[] => {
      const regra = regraNoEstado(a.regra, a.ufs[0]);
      return [
        p.nome, p.codigo, p.categoria, CAMPOS.find((c) => c.chave === a.campo)!.rotulo, codigoEscrito(a.campo, a.de),
        a.para ? codigoEscrito(a.campo, a.para) : 'escolher', '',
        `${regra.titulo}. ${regra.porque}`, `${regra.norma} (${fontesPorId(regra.fontes).map((f) => f.nome).join('; ')})`,
        ...CAMPOS.map((c) => codigoEscrito(c.chave, p.codigos[c.chave])),
      ];
    }),
  );
  return anexo(`conferencia-fiscal-${dia}.xlsx`, 'Conferência fiscal', DOS_CODIGOS, linhas);
}

// ─── A bebida em janeiro (FR-9) ──────────────────────────────────────────────────────────────────────────────────────────

/** A venda de cada bebida, que acompanha a pergunta ao contador. Sem a conta do imposto: quem a faz é ele. */
export function planilhaDaBebida(conta: ReturnType<typeof contaDaBebida>): Anexo {
  const { inicio, fim, texto } = conta.periodo;
  return anexo(
    `bebidas-${inicio}-a-${fim}.xlsx`,
    'Bebidas vendidas',
    [['Bebida', 36], ['Categoria', 20], ['NCM', 14], [`Vendeu ${texto} (R$)`, 26], ['PIS e Cofins em janeiro', 24]],
    conta.itens.map((i) => [i.nome, i.categoria, ncmComPontos(i.ncm), i.vendaCentavos / 100, i.rotulo]),
  );
}
