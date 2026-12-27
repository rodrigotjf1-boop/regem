// O PIX TRANSFERIDO nas telas (pedido do dono, 27/12/2026; protótipo `mockups/regem-caixa-que-bate.html`, PX-1 a PX-8): o cliente manda
// o Pix direto para a chave do dono, quando a maquininha trava ou não gera o QR Code. Quem atende olha o comprovante e diz se o dono já
// confirmou. O dinheiro não passa pela loja: não entra na contagem do turno. As mesmas regras do servidor (`common/pix-transferido.ts`),
// que confere de novo antes de gravar.

/** O tipo no cadastro das formas. */
export const PIX_TRANSFERIDO = 'pix_transferido';
export const NOME_DO_PIX_TRANSFERIDO = 'Pix transferido';
export const PAGADOR_MAX_LETRAS = 80;

/** Pelo nome fixo do cadastro, como o servidor reconhece: "Pix transferido", "pix_transferido". */
export const ehPixTransferido = (forma: unknown): boolean =>
  /^pix transferido$/i.test(String(forma ?? '').replace(/[\s_-]+/g, ' ').trim());

/** O que quem recebe marcou na janela. `donoConfirmou` nulo = ainda não respondeu à pergunta. */
export type ConferenciaDoPix = { viuComprovante: boolean; donoConfirmou: boolean | null; pagador: string };
export const CONFERENCIA_VAZIA: ConferenciaDoPix = { viuComprovante: false, donoConfirmou: null, pagador: '' };

/** O que falta para receber; vazio = pode. */
export function faltaNaConferencia(c: ConferenciaDoPix): string {
  if (!c.viuComprovante) return 'Olhe o comprovante no celular do cliente para continuar.';
  if (c.donoConfirmou === null) return 'Diga se o dono confirmou que caiu na conta.';
  return '';
}

export type ConferenciaEnviada = { viuComprovante: true; donoConfirmou: boolean; pagador?: string };

/** O recebimento de um pedido como a API o lê: a forma única (com o valor trazido, no dinheiro) ou as partes. */
export type CorpoDoRecebimento = {
  forma?: string;
  valorRecebido?: number;
  pagamentos?: { forma: string; valor: number; conferencia?: ConferenciaEnviada }[];
  conferencia?: ConferenciaEnviada;
};

/** O que vai ao servidor. O nome só onde a tela o pede: no pedido, quem paga já é o cliente dele. */
export function conferenciaParaEnviar(c: ConferenciaDoPix, comNome: boolean): ConferenciaEnviada {
  const pagador = comNome ? c.pagador.replace(/\s+/g, ' ').trim() : '';
  return { viuComprovante: true, donoConfirmou: c.donoConfirmou === true, ...(pagador ? { pagador } : {}) };
}

/** As partes do pagamento com a conferência em cada uma que é Pix transferido. As outras vão como estavam. */
export function comAConferencia<T extends { forma: string }>(partes: T[], c: ConferenciaDoPix, comNome: boolean): (T & { conferencia?: ConferenciaEnviada })[] {
  return partes.map((p) => (ehPixTransferido(p.forma) ? { ...p, conferencia: conferenciaParaEnviar(c, comNome) } : p));
}

// ── A lista do dono (`financeiro/pix-transferido`; quem decide a situação é o servidor, `pix-transferido.lista.ts`) ──
export type RespostaDoPix = 'caiu' | 'nao_caiu' | 'devolvido';
export interface PixRecebido {
  id: string;
  em: string;
  valorCentavos: number;
  onde: string;
  loja: string | null;
  cliente: string | null;
  recebidoPor: string | null;
  donoConfirmouNaHora: boolean;
  situacao: 'esperando' | 'devolver' | 'confirmado' | 'devolvido' | 'nao_caiu';
  grupo: 'esperando' | 'confirmado' | 'nao_caiu';
  respondidoEm: string | null;
  versao: number;
}
export interface ListaDoPix {
  dias: number;
  totalCentavos: number;
  linhas: PixRecebido[];
}

/** O selo da linha. "Confirmado na hora" é a palavra de quem recebeu; "Caiu na conta", a do dono. */
export function seloDoPix(l: Pick<PixRecebido, 'situacao' | 'respondidoEm'>): { texto: string; tom: 'ok' | 'aviso' | 'critico' | 'neutro' } {
  switch (l.situacao) {
    case 'esperando':
      return { texto: 'Esperando você', tom: 'aviso' };
    case 'devolver':
      return { texto: 'Devolver ao cliente', tom: 'critico' };
    case 'devolvido':
      return { texto: 'Devolvido ao cliente', tom: 'neutro' };
    case 'nao_caiu':
      return { texto: 'Não caiu', tom: 'critico' };
    default:
      return { texto: l.respondidoEm ? 'Caiu na conta' : 'Confirmado na hora', tom: 'ok' };
  }
}

/** "recebido por Bia · viu o comprovante" / "… · disse que o dono confirmou na hora" / "… · venda cancelada depois". */
export function comoFoiRecebido(l: Pick<PixRecebido, 'situacao' | 'recebidoPor' | 'donoConfirmouNaHora'>): string {
  const cancelada = l.situacao === 'devolver' || l.situacao === 'devolvido';
  return [
    l.recebidoPor ? `recebido por ${l.recebidoPor}` : null,
    cancelada ? 'venda cancelada depois' : l.donoConfirmouNaHora ? 'disse que o dono confirmou na hora' : 'viu o comprovante',
  ].filter(Boolean).join(' · ');
}

type AcaoDoPix = { resposta: RespostaDoPix; texto: string; principal?: boolean };
const CAIU: AcaoDoPix = { resposta: 'caiu', texto: 'Caiu na conta', principal: true };
const NAO_CAIU: AcaoDoPix = { resposta: 'nao_caiu', texto: 'Não caiu' };

/** Os botões da linha. O que já tem resposta fica só com "Mudar" (lista vazia); `mudando` traz as outras respostas. */
export function acoesDoPix(l: Pick<PixRecebido, 'situacao' | 'respondidoEm'>, mudando: boolean): AcaoDoPix[] {
  if (l.situacao === 'esperando') return [CAIU, NAO_CAIU];
  // A venda foi cancelada: ou o dono devolve, ou o Pix nunca chegou e não há o que devolver.
  if (l.situacao === 'devolver') return [{ resposta: 'devolvido', texto: 'Já devolvi', principal: true }, NAO_CAIU];
  if (!mudando) return [];
  if (l.situacao === 'nao_caiu') return [CAIU];
  if (l.situacao === 'devolvido') return [{ resposta: 'caiu', texto: 'Ainda não devolvi' }];
  return l.respondidoEm ? [NAO_CAIU] : [CAIU, NAO_CAIU];
}
