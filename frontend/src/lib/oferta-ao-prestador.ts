// O PEDIDO OFERECIDO AO MEI PRESTADOR (frente 5 da contratação; protótipo `mockups/regem-contratacao-intermitente.html`, aba
// "Entregadores"): os tipos da resposta do servidor e as frases da tela. O MEI não é mandado: a loja oferece, ele aceita ou recusa
// no app, e recusar não tem efeito nenhum — nenhuma tela conta recusa. A situação (e a hora em que a oferta vence) vem pronta do
// servidor: a tela nunca decide sozinha que ela venceu (V74, V144).
import type { EntregadorParaDespacho } from './acerto-entregador';
import { dataHoraNaLoja } from './hoje-na-loja';

export type SituacaoDaOferta = 'aberta' | 'aceita' | 'recusada' | 'vencida' | 'cancelada';
export interface Oferta {
  id: string;
  pedidoId: string;
  colaboradorId: string;
  nome: string;
  situacao: SituacaoDaOferta;
  oferecidaEm: string;
  venceEm: string;
  respondidaEm: string | null;
  /** Quem vai no lugar dele, quando ele mandou o substituto. */
  substituto: string | null;
  motivo: string | null;
}
/** `semConexao`: o servidor da loja não falou com a nuvem — a lista vazia não quer dizer "sem oferta" (V37). */
export type RespostaDasOfertas = { ofertas: Oferta[]; semConexao?: boolean };
/** A resposta no formato combinado; fora dele é "não li" (ERR-1828): o Painel guarda a última leitura, nunca cai. */
export function ofertasNoFormato(r: unknown): RespostaDasOfertas {
  if (!Array.isArray((r as RespostaDasOfertas | null)?.ofertas)) throw new Error('A resposta do servidor veio fora do formato esperado.');
  return r as RespostaDasOfertas;
}
export const MAX_PEDIDOS_POR_LEITURA = 50;

export const ehMei = (e: Pick<EntregadorParaDespacho, 'vinculo'>): boolean => e.vinculo === 'mei';

/** "20h41" — a hora do servidor, no relógio da loja. */
export function horaDaOferta(instante: string | null | undefined): string {
  const t = dataHoraNaLoja(instante, { hour: '2-digit', minute: '2-digit' });
  return /^\d{2}:\d{2}$/.test(t) ? t.replace(':00', 'h').replace(':', 'h') : '';
}
const as = (instante: string | null | undefined): string => {
  const h = horaDaOferta(instante);
  return h ? ` às ${h}` : '';
};
const primeiro = (nome: string): string => nome.trim().split(/\s+/)[0] || 'o MEI';

const VINCULO: Record<string, string> = {
  intermitente: 'intermitente',
  mei: 'MEI prestador',
  clt: 'CLT',
  horista: 'horista',
  diarista: 'diarista',
  pj: 'prestador de serviço',
  autonomo: 'autônomo',
};

/** A linha de quem não é MEI: "intermitente · na loja · a loja escolhe quem leva"; sem o vínculo (servidor antigo), a de sempre. */
export function apoioDoEntregador(e: EntregadorParaDespacho, emRota: string): string {
  const v = VINCULO[String(e.vinculo ?? '')];
  if (!v) return emRota;
  return `${v} · ${emRota}${e.vinculo === 'intermitente' ? ' · a loja escolhe quem leva' : ''}`;
}

/** A linha do MEI no "Quem leva?" e se dá para oferecer a ele agora. */
export function opcaoDoMei(
  e: EntregadorParaDespacho,
  o: { varios: boolean; lida: 'lendo' | 'erro' | 'pronto'; oferta: Oferta | null },
): { pode: boolean; apoio: string } {
  if (o.varios) return { pode: false, apoio: 'ofereça um pedido por vez' };
  const dele = o.oferta?.colaboradorId === e.id ? o.oferta : null;
  if (dele?.situacao === 'aberta') return { pode: false, apoio: `oferecido${as(dele.oferecidaEm)} · esperando a resposta` };
  if (dele?.situacao === 'recusada') return { pode: false, apoio: `recusou este pedido${as(dele.respondidaEm)}` };
  if (o.oferta?.situacao === 'aberta') return { pode: false, apoio: `o pedido está oferecido a ${primeiro(o.oferta.nome)}: espere a resposta` };
  if (o.lida === 'lendo') return { pode: false, apoio: 'lendo se o pedido já foi oferecido…' };
  if (e.disponivel === false) return { pode: false, apoio: 'indisponível agora · quem liga e desliga isso é o próprio MEI, no app' };
  if (o.lida === 'erro' || e.disponivel == null) return { pode: false, apoio: 'não deu para ler se está disponível' };
  const pasta = e.pasta === 'vencido' ? ' · documento vencido na pasta' : e.pasta === 'falta' ? ' · falta documento na pasta' : '';
  return { pode: true, apoio: `disponível · o pedido é oferecido; ele aceita ou recusa${pasta}` };
}

export const rotuloDeOferecer = (nome: string): string => `Oferecer a ${primeiro(nome)}`;
export const rotuloEsperando = (nome: string): string => `Esperando ${primeiro(nome)}`;

/** A faixa do "Quem leva?" para cada situação da oferta. */
export function faixaDaOferta(o: Oferta, numero: string): { tom: 'ok' | 'aviso' | 'info'; titulo: string; linhas: string[] } {
  const nome = primeiro(o.nome);
  switch (o.situacao) {
    case 'aberta':
      return {
        tom: 'info',
        titulo: `Oferecido a ${nome}${as(o.oferecidaEm)}`,
        linhas: [
          'Esperando a resposta no app. O aceite fica gravado no pedido.',
          `Vale até ${horaDaOferta(o.venceEm)}, e o app do entregador precisa estar aberto no celular.`,
          'Pode fechar esta janela: a oferta continua, e o Painel mostra a resposta. Despachar com outra pessoa acaba com a oferta.',
        ],
      };
    case 'aceita':
      return {
        tom: 'ok',
        titulo: `${nome} aceitou${as(o.respondidaEm)}`,
        linhas: [`O ${numero} saiu com ${o.substituto ? `${o.substituto}, no lugar de ${nome}` : nome}. O aceite fica gravado no pedido.`],
      };
    case 'recusada':
      return { tom: 'info', titulo: `${nome} recusou${as(o.respondidaEm)}`, linhas: ['Recusar não tem efeito nenhum para o MEI. Escolha quem leva.'] };
    case 'vencida':
      return { tom: 'aviso', titulo: `${nome} não respondeu até ${horaDaOferta(o.venceEm)}`, linhas: ['A oferta acabou. Ofereça de novo ou escolha outra pessoa.'] };
    default:
      return { tom: 'aviso', titulo: `A oferta a ${nome} acabou`, linhas: [o.motivo ?? 'Escolha quem leva.'] };
  }
}

/** No cartão do pedido pendente do Painel; nulo = nada a mostrar (aceita: o pedido já saiu; cancelada: a loja já sabe). */
export function ofertaNoPedido(o: Oferta | undefined): { esperando: boolean; texto: string } | null {
  if (!o) return null;
  const nome = primeiro(o.nome);
  if (o.situacao === 'aberta') return { esperando: true, texto: `Oferecido a ${nome}${as(o.oferecidaEm)} · vale até ${horaDaOferta(o.venceEm)}` };
  if (o.situacao === 'recusada') return { esperando: false, texto: `${nome} recusou${as(o.respondidaEm)} · escolha quem leva` };
  if (o.situacao === 'vencida') return { esperando: false, texto: `${nome} não respondeu até ${horaDaOferta(o.venceEm)} · escolha quem leva` };
  return null;
}
