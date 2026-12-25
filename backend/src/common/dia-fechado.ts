/* eslint-disable @typescript-eslint/no-explicit-any */
import { aberturaDeAgora, aberturasDoDia, agoraEmSaoPaulo, especialDaData, somarDias, type DiaEspecialDoHorario } from './horario-da-data';

// O PEDIDO DO APLICATIVO NO DIA FECHADO (ERR-1939, 24/12/2026).
//
// O dia especial "Fechada" fecha o cardápio e o atendente, e a rotina pausa o iFood e a 99. Quando a pausa não pega lá, o pedido
// entra do mesmo jeito: naquela noite três pedidos do iFood chegaram com a loja fechada e foram aceitos sozinhos. Aqui está a
// regra ÚNICA (V74) de "este pedido caiu num dia fechado?", para quem aceita, quem recusa e quem avisa. Funções puras: quem
// chama lê o horário da loja e os dias especiais dela, já filtrados pelo tipo do pedido (`especiaisDoTipo`).
//
// Na dúvida, NÃO recusa: recusar cancela o pedido do cliente no aplicativo e não tem volta. Sem a hora em que o pedido nasceu, sem
// conseguir ler o horário marcado de um agendado, ou com a devolução incerta, quem decide é a equipe.

type Semana = readonly any[] | null | undefined;
type Especiais = readonly DiaEspecialDoHorario[] | null | undefined;

/**
 * `dia` é a data a que o momento pertence ("AAAA-MM-DD"); num período (24/12 a 26/12), a do momento, não a do começo.
 * `pausarCanais`: neste dia a loja quis os aplicativos pausados.
 */
export type DiaFechado = { id?: string; dia: string; nome: string; pausarCanais: boolean };

const valida = (d: Date | null | undefined): d is Date => !!d && !isNaN(d.getTime());

/**
 * Neste dia especial a loja fecha E quer o iFood, a 99 e a Anota AI pausados? A MESMA régua de quem pausa os aplicativos
 * (`DiasEspeciaisPausaService`, V74): sem a chave, vale ligada (o padrão do banco); e o dia que fecha SÓ a retirada nunca pausa —
 * a gaveta nem mostra a chave, e a loja está aberta para a entrega, com gente para decidir.
 */
export const fechaOsAplicativos = (e: DiaEspecialDoHorario): boolean =>
  e.funcionamento === 'fechada' && e.pausarCanais !== false && e.conjunto !== 'retirada';

/** O dia especial "Fechada" que cobre a data; "Outro horário", "Horário normal" ou nenhum = null. */
function fechadoNaData(especiais: Especiais, dia: string): DiaFechado | null {
  const e = especialDaData(especiais, dia);
  if (e?.funcionamento !== 'fechada') return null;
  return { ...(e.id ? { id: e.id } : {}), dia, nome: e.nome, pausarCanais: fechaOsAplicativos(e) };
}

/** Nesta hora da madrugada, a abertura de `dia` pelo horário da SEMANA ainda estaria valendo? (ela vira a meia-noite) */
function naMadrugadaDe(semana: Semana, dia: string, hhmm: string): boolean {
  const daSemana = aberturasDoDia(semana, [], dia);
  return daSemana !== 'dia_inteiro' && daSemana.some((a) => a.fecha <= a.abre && hhmm <= a.fecha);
}

/**
 * O dia especial "Fechada" a que o momento pertence, ou null. A madrugada é do dia em que a abertura COMEÇOU (a regra de
 * `horario-da-data.ts`), numa loja que vai até as 00:30:
 *  • 00:10 de 24/12 fechado, com a véspera aberta: null — ainda é o fim do dia 23;
 *  • 00:10 de 01/01 com 31/12 fechado: 31/12 — é a madrugada que o dia fechado cortou, mesmo com 01/01 normal (ou também fechado);
 *  • meio-dia de 01/01: null — a loja só não abriu ainda.
 * Sem horário da semana cadastrado, não há madrugada de ontem: vale o próprio dia, das 00:00 às 23:59.
 */
export function diaFechadoDoMomento(semana: Semana, especiais: Especiais, momento: Date): DiaFechado | null {
  if (!valida(momento)) return null;
  // Aberta naquele momento (a abertura de hoje, ou a de ontem que ainda não fechou): não é dia fechado.
  if (aberturaDeAgora(semana, especiais, momento)) return null;
  const { dia, hhmm } = agoraEmSaoPaulo(momento);
  const ontem = somarDias(dia, -1);
  const deOntem = fechadoNaData(especiais, ontem);
  if (deOntem && naMadrugadaDe(semana, ontem, hhmm)) return deOntem;
  return fechadoNaData(especiais, dia);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A loja RECUSA o pedido do aplicativo no dia fechado? (`RECUSAR_PEDIDO_EM_DIA_FECHADO`: os ids das lojas, separados por vírgula
 * ou espaço.) Vazia ou ausente = nenhuma, que é o de fábrica. O que não é um id de loja é ignorado — "1" ou "todas" não ligam
 * ninguém por engano: ligar é loja por loja.
 */
export function lojaRecusaNoDiaFechado(unidadeId: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  const loja = String(unidadeId ?? '').trim().toLowerCase();
  if (!UUID.test(loja)) return false;
  return String(env.RECUSAR_PEDIDO_EM_DIA_FECHADO ?? '')
    .split(/[\s,]+/)
    .some((id) => id.toLowerCase() === loja);
}

/** Os canais em que o Regem sabe cancelar o pedido, com o nome do PEDIDO (`pedido_externo.canal`): a 99 é `99food`, não `food99`. */
export const CANAIS_QUE_RECUSAM = ['ifood', '99food', 'anotaai'] as const;

/** O motivo que vai ao aplicativo com a recusa. */
export const MOTIVO_DO_DIA_FECHADO = 'Loja fechada';

/** O código dele na 99 (Order API › Cancel Order): "loja fechada no dia". O 1080, o dos outros cancelamentos, é "outro motivo". */
export const CODIGO_NA_99_DO_DIA_FECHADO = 1020;

/**
 * O pedido que o REGEM recusou no dia fechado: nasceu cancelado, sem venda — o cancelamento tem a mesma hora da entrada. O que a
 * loja cancelou depois escrevendo "Loja fechada" tem outra hora, e não é este. Aceita a linha do Drizzle ou as mesmas colunas lidas
 * por SQL, com a data em texto ISO.
 */
export function recusadoNoDiaFechado(p: any): boolean {
  if (p?.status !== 'cancelado' || p.comandaId || p.motivoCancelamento !== MOTIVO_DO_DIA_FECHADO || !p.canceladoEm) return false;
  return new Date(p.canceladoEm).getTime() === new Date(p.criadoEm).getTime();
}

export type PedidoParaODiaFechado = {
  canal: string;
  /** Já pago no aplicativo? O que não se sabe conta como pago (só a Anota AI olha). */
  pago: boolean | null | undefined;
  /** Quando o pedido nasceu no canal (`horaDoPedidoNoCanal`); null = o canal não disse. */
  nasceuEm: Date | null;
  /** O horário marcado; null = o pedido é para agora. */
  agendadoPara: Date | null;
  /** O canal diz que o pedido é agendado. Só faz diferença com `agendadoPara` nulo: o horário marcado não deu para ler. */
  agendado?: boolean;
  semana: Semana;
  especiais: Especiais;
  /** Quando o dia ficou como está (a última mudança dele): o pedido feito antes disso entrou com a loja aberta. */
  marcadoEm?: Date | null;
};

/**
 * O pedido caiu num dia fechado e a loja pode recusá-lo? O dia, o nome dele ("Véspera de Natal") e o `id` da linha, ou null = segue
 * como sempre. O agendado decide pelo horário MARCADO: o pedido feito no dia fechado para o dia seguinte vale, e o feito ontem para
 * o dia fechado, não. Se a loja LIGOU a recusa (`lojaRecusaNoDiaFechado`) e se a equipe reabriu o canal naquele dia
 * (`delivery/canal-reaberto-no-dia.ts`) são outras perguntas.
 */
export function recusaDoDiaFechado(p: PedidoParaODiaFechado): { id?: string; dia: string; nome: string } | null {
  if (!(CANAIS_QUE_RECUSAM as readonly string[]).includes(p.canal)) return null;
  // Na Anota AI, a devolução do que já foi pago não está confirmada: vai para a equipe.
  if (p.canal === 'anotaai' && p.pago !== false) return null;
  if (!valida(p.nasceuEm)) return null;
  if (p.agendado && !p.agendadoPara) return null;
  // O cliente pediu com a loja aberta: o dia só foi marcado como fechado depois. Quem decide é a equipe.
  if (valida(p.marcadoEm) && p.nasceuEm < p.marcadoEm) return null;
  // Um horário marcado que não é data (`new Date('…')` inválida) cai no `valida` de `diaFechadoDoMomento`: não recusa.
  const fechado = diaFechadoDoMomento(p.semana, p.especiais, p.agendadoPara ?? p.nasceuEm);
  // Com "Pausar o iFood e a 99" desligado, a loja quis seguir recebendo pelos aplicativos naquele dia.
  return fechado?.pausarCanais ? { ...(fechado.id ? { id: fechado.id } : {}), dia: fechado.dia, nome: fechado.nome } : null;
}
