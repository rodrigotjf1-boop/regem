import type { Agora, CasoContado, EstadoDoPapel, Orgao, Responde } from './fiscalizacao.regras';

// UM CASO, como o banco conta (`casos.leitura.ts`) e como as frases falam dele (`fiscalizacao.frases.ts`). Só o tipo: nada aqui lê nem escreve.

/** A decisão que encerra. "Pediram mais papéis" abre outro prazo: não encerra, e fica só na história. */
export type Decisao = 'aceita' | 'multa';

/** O desconto que o papel oferece a quem paga logo. */
export interface DescontoDoPapel {
  porcento: number;
  ate: string | null;
  desiste: boolean;
}

export interface Caso extends CasoContado {
  /** Zero = o papel existe em Vencimentos (ou na caixa), e ninguém mexeu no caso ainda. */
  versao: number;
  papel: EstadoDoPapel;
  papelId: string | null;
  mandadoId: string | null;
  visitaId: string | null;
  lojaId: string;
  loja: string;
  orgao: Orgao;
  /** O nome que a pessoa escreveu, quando não é nenhum dos da lista. */
  orgaoNome: string | null;
  numero: string | null;
  assunto: string | null;
  caixaDia: string | null;
  /** Em centavos. */
  multa: number | null;
  desconto: DescontoDoPapel | null;
  protocolo: string | null;
  entreguePor: Responde | null;
  decisao: Decisao | null;
  decisaoValor: number | null;
  /** O papel foi encerrado porque a multa foi paga (Vencimentos). */
  multaPaga: boolean;
  /** Quantas vezes já se respondeu e o órgão pediu de novo: zero no primeiro prazo. */
  rodada: number;
  /** O dia e a hora da loja, agora. */
  agora: Agora;
  /** Os feriados que a loja marcou. */
  feriados: readonly string[];
}

/** Os nomes de quem responde, como estão no cadastro. Sem o nome, a frase diz "ao advogado", "à contabilidade". */
export interface Nomes {
  advogado: string | null;
  contadora: string | null;
}
