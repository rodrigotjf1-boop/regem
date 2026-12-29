import { somarDias } from '../../../common/data';
import { diasParados } from '../../dados-da-loja/dados.regras';
import { diaDaSemana } from '../../perfil-cliente/calendario-regra';
import { diasEntre, somarMeses } from '../../vencimento-regras/vencimento-regras';

// OS PRAZOS DA DISTRIBUIDORA QUANDO A LUZ QUEIMA UM APARELHO (Manutenção, M3; protótipo `mockups/regem-manutencao-preventiva.html`, MT-9 a
// MT-11). Função pura e única: a tela do caso, a lista, o texto pronto, o aviso e a conversa com o Mister leem daqui (V74).
//
// A NORMA: Resolução Normativa ANEEL 1.000/2021, lida em 28/12/2026 no texto compilado que a Cemig publica (arquivo de agosto de 2025).
//  • art. 599: vale para a conta de luz em baixa tensão (grupo B). A comida perdida não se pede por aqui, e o § 2º diz que a distribuidora
//    continua respondendo por ela;
//  • art. 602: até 5 anos da queda para pedir. Pedido feito em até 90 dias: ela não pode exigir a nota da compra (§ 1º);
//  • art. 613: olhar o aparelho em até 1 dia útil, se ele guarda comida ou remédio; em até 10 dias, os outros. Conta do pedido;
//  • arts. 614 e 615: passado o prazo da vistoria, ou depois dela, a loja conserta sem pedir autorização;
//  • art. 617: responder em 15 dias (30, se o pedido saiu mais de 90 dias depois da queda), da vistoria ou, sem ela, do pedido;
//  • art. 618: consertar, trocar ou pagar em 20 dias, da resposta ou do fim do prazo da resposta, o que vier primeiro;
//  • art. 619: enquanto falta um papel que é da loja, os dois últimos prazos param;
//  • art. 656: o dia do começo não conta e o do fim conta; se um dos dois cai em fim de semana ou feriado, passa para o próximo dia útil.
// Depois de agosto de 2025, a Resolução 1.137/2025 (art. 19) tirou o inciso VIII do art. 621: nenhum prazo mudou.
//
// AS REGRAS QUE MORAM AQUI:
//  • NENHUMA DATA INVENTADA. Sem o dia do pedido, a conta é a do pedido feito HOJE, e sai marcada (`seFosseHoje`). A resposta contada de
//    uma vistoria que ainda não aconteceu sai marcada também (`suposta`).
//  • NA DÚVIDA, O DIA MAIS TARDE PARA ELES. Dizer cedo demais que "o prazo passou" faria a loja consertar antes da hora e perder o pedido:
//    o pedido feito no sábado começa na segunda, e o Carnaval e Corpus Christi não contam como dia útil.
//  • O FERIADO DA CIDADE [confirmar com a distribuidora]: a norma fala em "feriado", sem dizer se o da cidade entra. A data sai sem ele, e
//    o dia em que o prazo cairia com ele vai ao lado (`podeSer`). Enquanto a dúvida não passa, ninguém diz que o prazo venceu.
//  • Os prazos DA LOJA (os 90 dias e os 5 anos) nunca são empurrados para a frente: o último dia seguro é o da conta seca.

/** De onde saem as datas, e o dia em que o texto foi lido. Vai junto de cada prazo na tela. */
export const NORMA_DA_LUZ = {
  nome: 'Resolução 1.000/2021 da ANEEL',
  lidaEm: '2026-12-28',
  fonte: 'https://www.cemig.com.br/wp-content/uploads/2025/08/ren20211000.pdf',
} as const;

/** Art. 613: olhar o que guarda comida ou remédio (dia útil) e o resto (dias corridos). */
export const VISTORIA_DO_QUE_GUARDA_COMIDA = 1;
export const VISTORIA_DOS_OUTROS = 10;
/** Art. 617: responder o pedido feito até 90 dias da queda, e o feito depois. */
export const RESPOSTA = 15;
export const RESPOSTA_DO_PEDIDO_TARDIO = 30;
/** Art. 618: consertar, trocar ou pagar. */
export const PAGAMENTO = 20;
/** Art. 602, § 1º: pedindo até aqui, a nota da compra não pode ser exigida. */
export const SEM_NOTA_FISCAL = 90;
/** Art. 602: até quando dá para pedir. */
export const MESES_PARA_PEDIR = 60;
/** Art. 619: o papel que é da loja, parado por mais que isto, deixa a distribuidora negar. */
export const PAPEL_PARADO_DEMAIS = 90;
/** Art. 618, § 1º, II: a correção é só do pagamento em dinheiro, e só do tempo que passou do prazo. */
export const SE_ATRASAREM = 'Se passarem do prazo, o valor pago em dinheiro é corrigido pelo IPCA (art. 618, § 1º, da mesma norma).';

/** O tempo em que faltou um papel que é da loja. `ate` nulo = ainda falta. */
export interface Pausa {
  de: string;
  ate: string | null;
}

/** O que a conta precisa saber de um caso. Os dias são os do calendário da loja. */
export interface CasoNaConta {
  caiu: string;
  /** Guarda comida ou remédio: a vistoria é em 1 dia útil. */
  guardaComida: boolean;
  /** O dia em que a loja pediu; nulo = ainda não pediu. */
  pedido: string | null;
  /** O dia em que vieram olhar; nulo = ninguém veio, ou ninguém anotou. */
  vistoria: string | null;
  resposta: { dia: string; disse: 'sim' | 'nao' } | null;
  /** O dia em que consertaram, trocaram ou pagaram. */
  pago: string | null;
  pausas?: readonly Pausa[];
}

export interface PrazoDela {
  /** O último dia dela. Nulo = a conta está parada, à espera de um papel que é da loja. */
  ate: string | null;
  /** Se o feriado da cidade não contar para ela, o prazo vai até este dia. Nulo = não muda. */
  podeSer: string | null;
  artigo: string;
  dias: number;
  uteis: boolean;
  /** De que dia a conta sai. */
  conta: 'pedido' | 'vistoria' | 'resposta';
  /** A conta supõe algo que ainda não aconteceu (a vistoria no último dia, a resposta no último dia). */
  suposta: boolean;
  /** Desde quando falta o papel da loja, com o prazo parado. */
  paradoDesde: string | null;
}

export interface PrazosDaLuz {
  /** O pedido ainda não foi feito: as datas são as de quem pedir hoje. */
  seFosseHoje: boolean;
  vistoria: PrazoDela;
  resposta: PrazoDela;
  /** Nulo = disseram não: nada a pagar. */
  pagamento: PrazoDela | null;
  /** Pedindo até este dia, a nota fiscal da compra não pode ser exigida. */
  semNotaFiscal: string;
  /** O último dia para pedir. */
  ultimoDia: string;
  /** O pedido saiu (ou sairia hoje) depois dos 90 dias: eles têm 30 para responder e podem pedir a nota da compra. */
  tardio: boolean;
}

// ───────────────────────────────────────────── o dia útil deles ─────────────────────────────

/** O próprio dia, se tem expediente; senão, o próximo que tem. */
function comExpediente(dia: string, parados: ReadonlySet<string>): string {
  let d = dia;
  // Nunca passa de uma ou duas semanas; o teto só não deixa um calendário estragado girar para sempre.
  for (let i = 0; i < 60; i++) {
    const semana = diaDaSemana(d);
    if (semana !== 0 && semana !== 6 && !parados.has(d)) return d;
    d = somarDias(d, 1);
  }
  return d;
}

/** Quantos dias de folga o calendário olha além do prazo (feriados emendados e as pausas). */
const ALEM = 60;

/** O último dia de `dias` a partir de `de` (art. 656): o começo não conta, o fim conta, e os dois caem em dia útil. */
function vence(de: string, dias: number, uteis: boolean, extra: number, daCidade: readonly string[]): string {
  const parados = diasParados(somarDias(de, -1), somarDias(de, dias + extra + ALEM), daCidade);
  let d = comExpediente(de, parados);
  if (!uteis) return comExpediente(somarDias(d, dias + extra), parados);
  for (let n = 0; n < dias; n++) d = comExpediente(somarDias(d, 1), parados);
  return d;
}

/**
 * O último dia com os dias em que faltou um papel da loja (art. 619): cada pausa empurra o fim pelo tempo que durou, e a que não acabou para
 * a conta. O papel pedido depois que o prazo já tinha passado não para mais nada.
 */
function venceComPausas(de: string, dias: number, uteis: boolean, pausas: readonly Pausa[], daCidade: readonly string[]): { ate: string; desde: string | null } {
  let extra = 0;
  let ate = vence(de, dias, uteis, 0, daCidade);
  for (const p of [...pausas].sort((a, b) => (a.de < b.de ? -1 : a.de > b.de ? 1 : 0))) {
    if (p.de > ate) break;
    if (p.ate === null) return { ate, desde: p.de };
    if (p.ate <= de) continue;
    extra += Math.max(0, diasEntre(p.de < de ? de : p.de, p.ate));
    ate = vence(de, dias, uteis, extra, daCidade);
  }
  return { ate, desde: null };
}

// ───────────────────────────────────────────── os prazos ───────────────────────────────

/** O dia em que se pode dizer que o prazo dela passou: com o feriado da cidade em dúvida, o mais tarde dos dois. Nulo = parado. */
export const limiteDe = (p: PrazoDela): string | null => (p.ate === null ? null : (p.podeSer ?? p.ate));
/** O prazo dela já passou? Com a conta parada, nunca. */
export const venceu = (p: PrazoDela, hoje: string): boolean => {
  const limite = limiteDe(p);
  return limite !== null && hoje > limite;
};

/**
 * Todas as datas de um caso, no dia `hoje` da loja. `feriadosDaCidade`: os que a loja marcou na Escala. A mesma conta nos quatro momentos do
 * desenho: para pedir, esperando a vistoria, ninguém veio, disseram não.
 */
export function prazosDaDistribuidora(c: CasoNaConta, hoje: string, feriadosDaCidade: readonly string[] = []): PrazosDaLuz {
  const seFosseHoje = !c.pedido;
  const pedido = c.pedido ?? hoje;
  const tardio = diasEntre(c.caiu, pedido) > SEM_NOTA_FISCAL;
  const pausas = c.pausas ?? [];

  const prazo = (de: string, dias: number, uteis: boolean, para: boolean, resto: Pick<PrazoDela, 'artigo' | 'conta' | 'suposta'>): PrazoDela => {
    // A vistoria não para: o art. 619 só fala da resposta e do pagamento.
    const quais = para ? pausas : [];
    const sem = venceComPausas(de, dias, uteis, quais, []);
    const com = feriadosDaCidade.length ? venceComPausas(de, dias, uteis, quais, feriadosDaCidade) : sem;
    const paradoDesde = sem.desde ?? com.desde;
    return {
      ...resto,
      dias,
      uteis,
      ate: paradoDesde === null ? sem.ate : null,
      podeSer: paradoDesde === null && com.ate !== sem.ate ? com.ate : null,
      paradoDesde,
    };
  };

  const vistoria = prazo(pedido, c.guardaComida ? VISTORIA_DO_QUE_GUARDA_COMIDA : VISTORIA_DOS_OUTROS, c.guardaComida, false, {
    artigo: 'art. 613',
    conta: 'pedido',
    suposta: false,
  });

  // Vieram: conta da vistoria. Ninguém veio e o prazo passou: conta do pedido. Ainda dá tempo de virem: supõe o último dia.
  const semVistoria = !c.vistoria && venceu(vistoria, hoje);
  const daResposta = c.vistoria ?? (semVistoria ? pedido : (limiteDe(vistoria) ?? pedido));
  const resposta = prazo(daResposta, tardio ? RESPOSTA_DO_PEDIDO_TARDIO : RESPOSTA, false, true, {
    artigo: 'art. 617',
    conta: semVistoria ? 'pedido' : 'vistoria',
    suposta: !c.vistoria && !semVistoria,
  });

  // Conta da resposta ou do fim do prazo dela, o que vier primeiro. Sem a resposta, supõe o último dia.
  const fimDaResposta = limiteDe(resposta);
  const doPagamento = c.resposta && (fimDaResposta === null || c.resposta.dia < fimDaResposta) ? c.resposta.dia : fimDaResposta;
  const pagamento =
    c.resposta?.disse === 'nao'
      ? null
      : doPagamento === null
        ? { ate: null, podeSer: null, artigo: 'art. 618', dias: PAGAMENTO, uteis: false, conta: 'resposta' as const, suposta: true, paradoDesde: resposta.paradoDesde }
        : prazo(doPagamento, PAGAMENTO, false, true, { artigo: 'art. 618', conta: 'resposta', suposta: !c.resposta });

  return {
    seFosseHoje,
    vistoria,
    resposta,
    pagamento,
    semNotaFiscal: somarDias(c.caiu, SEM_NOTA_FISCAL),
    ultimoDia: somarMeses(c.caiu, MESES_PARA_PEDIR),
    tardio,
  };
}

// ───────────────────────────────────────────── em que momento o caso está ───────────────────────

/**
 * Os quatro do desenho (`pedir`, `vistoria`, `passou`, `negou`) e os que vêm entre eles: esperando a resposta, a resposta que não veio, o
 * pagamento que falta, o que venceu, e o fim.
 */
export const MOMENTOS_DO_CASO = ['pedir', 'vistoria', 'passou', 'resposta', 'sem_resposta', 'negou', 'pagar', 'sem_pagamento', 'fim'] as const;
export type MomentoDoCaso = (typeof MOMENTOS_DO_CASO)[number];

export function momentoDoCaso(c: CasoNaConta & { fim?: string | null }, p: PrazosDaLuz, hoje: string): MomentoDoCaso {
  if (c.fim || c.pago) return 'fim';
  if (!c.pedido) return 'pedir';
  if (c.resposta?.disse === 'nao') return 'negou';
  if (c.resposta) return p.pagamento && venceu(p.pagamento, hoje) ? 'sem_pagamento' : 'pagar';
  if (venceu(p.resposta, hoje)) return 'sem_resposta';
  if (c.vistoria) return 'resposta';
  return venceu(p.vistoria, hoje) ? 'passou' : 'vistoria';
}

/** A loja pode consertar sem pedir autorização (arts. 614 e 615): vieram olhar, ou o prazo da vistoria passou. */
export const podeConsertar = (c: Pick<CasoNaConta, 'pedido' | 'vistoria'>, p: PrazosDaLuz, hoje: string): boolean =>
  !!c.vistoria || (!!c.pedido && venceu(p.vistoria, hoje));
