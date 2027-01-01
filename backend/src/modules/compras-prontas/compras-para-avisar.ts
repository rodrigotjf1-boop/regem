import type { Loja } from './compras-prontas.comum';
import type { Canal } from './envio/envio';
import type { Resposta } from './envio/envio.banco';
import type { Acao } from './envio/envio.telas';
import type { PrecoParaAvisar } from './precos.service';

// O QUE AS COMPRAS TÊM A AVISAR: os fatos de cada aviso, como o `ComprasParaAvisarService` os lê e o Mister os recebe. Só tipos e regra.

const MINUTO = 60_000;
/** Quantos dias depois de chegar ainda se avisa do que veio diferente, e do preço da nota. */
export const DIAS_DA_ENTREGA = 3;
export const DIAS_DO_PRECO = 2;
/** O limite antes desta hora é de madrugada: o pedido sai na noite de antes, com a loja aberta. */
export const FIM_DA_MADRUGADA = '07:00';

/** `naoLidas`: as empresas em que não deu para ler agora. O item delas pode existir. */
export interface Lidos<T> { itens: T[]; naoLidas: string[] }
interface DaLoja { tenantId: string; loja: Loja }

/** O pedido pronto que sai hoje (ou nesta madrugada), ou que a gerência pediu ao presidente. */
export interface PedidoParaMandar extends DaLoja {
  id: string; numero: number; versao: number; fornecedor: string; limiteDia: string; limiteHora: string | null;
  /** A mensagem como sairia agora: as linhas do aviso são as dela. */
  texto: string;
  eventos: string[];
  centavos: number;
  /** Quantos produtos vão sem preço de nota: o valor não os conta. */
  semPreco: number;
  /** O que impede de mandar, e onde se resolve; nulo: nada que se saiba antes de saber quem manda. */
  falta: string | null;
  /** O que um gerente desta loja faz com ele agora, e por quê. */
  gerente: { acao: Acao; porque: string | null };
  pediu: { em: string; nome: string | null } | null;
}
export interface PrecoQueMudou extends DaLoja, PrecoParaAvisar {}
export interface CobrancaPronta extends DaLoja {
  /** O rascunho da mensagem ao fornecedor. */
  id: string; numero: number; versao: number; fornecedor: string; contato: string | null; centavos: number; conferidaEm: string;
  diferencas: { id: string; versao: number; oQue: string; conferiu: string | null; conferidaEm: string; comFoto: boolean }[];
}
export interface CreditoQueNaoVeio extends DaLoja {
  id: string; versao: number; fornecedor: string; contato: string | null; titulo: string; produto: string; centavos: number | null; entregouDepois: string;
  rascunho: { id: string; numero: number } | null;
}
export type TipoMandado = 'pedido' | 'cotacao' | 'cobranca' | 'licenca' | 'hora' | 'contato';
export interface MensagemMandada extends DaLoja {
  id: string; tipo: TipoMandado; numero: number; fornecedorId: string; fornecedor: string; contato: string | null; telefone: string | null; canal: Canal;
  /** Na cotação, qual é ela e o que se cotou. */
  cotacaoId: string | null; produto: string | null;
  mandadaEm: string; responderAte: string | null; semResposta: boolean; resposta: RespostaDele | null;
}
export interface EntregaQueAtrasa extends DaLoja {
  fornecedorId: string; fornecedor: string; entregaEm: string; combinadaAs: string; pedeAs: string; atrasos: number; de: number; mediaMin: number;
}

/** A licença sanitária de quem vende alimento à loja, a 30 dias ou menos de vencer, ou vencida há pouco. `loja`: a da última entrega dele. */
export interface LicencaQueVence extends DaLoja {
  id: string; fornecedorId: string; fornecedor: string; validade: string;
  /** Negativo: já venceu. */
  dias: number;
  /** O dia em que a loja pediu a nova, se ela ainda não chegou. */
  pedidaEm: string | null;
}

/** Cada assunto com a sua leitura: nulo, ela falhou inteira. */
export interface ComprasParaAvisar {
  pedidos: Lidos<PedidoParaMandar> | null;
  precos: Lidos<PrecoQueMudou> | null;
  cobrancas: Lidos<CobrancaPronta> | null;
  creditos: Lidos<CreditoQueNaoVeio> | null;
  mandadas: Lidos<MensagemMandada> | null;
  atrasos: Lidos<EntregaQueAtrasa> | null;
  licencas: Lidos<LicencaQueVence> | null;
}

// ─── A resposta dele ─────────────────────────────────────────────────────────

/** Mensagens com menos disto entre uma e outra são a mesma resposta: no WhatsApp ela chega aos pedaços. */
const MESMA_RESPOSTA = 30 * MINUTO;
/** Só se conta a resposta depois que ele para de escrever. */
const PAROU_DE_ESCREVER = 2 * MINUTO;

/** `em`: a primeira mensagem desta resposta, que é o nome dela. */
export interface RespostaDele { em: string; ultimaEm: string; texto: string; parou: boolean }

/** A última resposta que chegou pelo WhatsApp da loja; a que uma pessoa anotou ela já conhece. */
export function respostaDele(respostas: readonly Resposta[], agora: Date): RespostaDele | null {
  const dele = respostas.filter((r) => !r.quem).sort((a, b) => (a.em < b.em ? -1 : 1));
  if (!dele.length) return null;
  let i = dele.length - 1;
  while (i > 0 && Date.parse(dele[i].em) - Date.parse(dele[i - 1].em) <= MESMA_RESPOSTA) i--;
  const ultimaEm = dele[dele.length - 1].em;
  return { em: dele[i].em, ultimaEm, texto: dele.slice(i).map((r) => r.texto).join('\n'), parou: agora.getTime() - Date.parse(ultimaEm) >= PAROU_DE_ESCREVER };
}
