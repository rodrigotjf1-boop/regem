import { horaCurta } from '@/components/convocacao/situacao';
import type { Tom } from '@/components/ui/lista';
import type { ContaVista, DuvidaDaConta, SexoDaPessoa, SituacaoDaConta } from '@/lib/api-conta-do-dia';

// As situações da conta do dia (protótipo `mockups/regem-contratacao-intermitente.html`, aba "Conta do dia", C:32–38), o tom do
// selo de cada uma e as poucas palavras que a TELA escreve sozinha: as do diálogo de lançar, que mudam com a hora digitada.
// Todo o resto vem escrito do servidor.

/** A ordem das fichas na tela. */
export const SITUACOES_DA_CONTA: SituacaoDaConta[] = ['esperando_ponto', 'marcacao_faltando', 'para_conferir', 'conferida', 'paga', 'recibo_confirmado'];
export const ROTULO_DA_SITUACAO: Record<SituacaoDaConta, string> = {
  esperando_ponto: 'Esperando o ponto',
  marcacao_faltando: 'Marcação faltando',
  para_conferir: 'Para conferir',
  conferida: 'Conferida',
  paga: 'Paga',
  recibo_confirmado: 'Recibo confirmado',
};

/** O que pede alguém chama a atenção (a dúvida da pessoa também); a conta fechada é ok; as outras, neutras. */
export function tomDaConta(s: SituacaoDaConta, duvidaAberta = false): Tom {
  if (duvidaAberta || s === 'marcacao_faltando' || s === 'para_conferir') return 'aviso';
  return s === 'recibo_confirmado' ? 'ok' : 'neutro';
}

/** A dúvida que espera a resposta: a última, se ninguém respondeu (elas vêm na ordem do tempo). */
export function duvidaEmAberto(c: Pick<ContaVista, 'duvidas'>): DuvidaDaConta | null {
  const ultima = c.duvidas[c.duvidas.length - 1];
  return ultima && !ultima.resposta ? ultima : null;
}

const DIAS = ['dom.', 'seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.'];
/** "2027-01-20T10:30" → { dia: "qua., 20/01", hora: "10h30" } — a parede da loja, sem passar por fuso. */
export function diaEHora(local: string): { dia: string; hora: string } {
  const [data, hora] = local.split('T');
  const semana = DIAS[new Date(`${data}T12:00:00Z`).getUTCDay()] ?? '';
  return { dia: `${semana}, ${data.slice(8, 10)}/${data.slice(5, 7)}`, hora: horaCurta(hora) };
}

/** "à Ana" / "ao Igor" / "para Igor" (sem o sexo na ficha, o Regem não adivinha). */
export const aQuem = (nome: string, sexo: SexoDaPessoa) => `${sexo === 'F' ? 'à' : sexo === 'M' ? 'ao' : 'para'} ${nome}`;
/** "da Ana" / "do Igor" / "de Igor". */
export const deQuem = (nome: string, sexo: SexoDaPessoa) => `${sexo === 'F' ? 'da' : sexo === 'M' ? 'do' : 'de'} ${nome}`;
/** "dela" / "dele" / "de Igor". */
export const dessaPessoa = (nome: string, sexo: SexoDaPessoa) => (sexo === 'F' ? 'dela' : sexo === 'M' ? 'dele' : `de ${nome}`);
