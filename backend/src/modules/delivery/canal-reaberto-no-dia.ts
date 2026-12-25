/* eslint-disable @typescript-eslint/no-explicit-any */
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import { pausaCanal } from '../../db/schema';
import type { DiaEspecialDoHorario } from '../../common/horario-da-data';
import { equipeReabriuNoDia, pausaRecusadaComALojaFechada } from '../../common/pausa-do-canal';
import { lerReaberturas, pausaApareceuNoIfood, reabriuNaqueleDia } from '../../common/reabertura-do-canal';
import type { Food99Service } from '../integracoes/food99/food99.service';
import type { OrzuniPausaService } from '../orzuni/orzuni-pausa.service';

// A EQUIPE REABRIU O CANAL NESTE DIA FECHADO? (ERR-1939, 24/12/2026)
//
// Perguntado só quando a loja recusaria o pedido (`DeliveryService.recusaPeloDiaFechado`): cancelar o pedido do cliente não tem volta, e
// a loja que a equipe reabriu atende. Da resposta mais barata para a mais cara:
//  1. a LINHA da pausa (`equipeReabriuNoDia`), ou a pausa que o aplicativo recusou porque a loja já estava fechada lá: o pedido desse
//     mesmo aplicativo só chega depois de alguém a abrir;
//  2. a NOITE (`lerReaberturas`): a linha é uma só, e a pausa de 30 minutos das 20:00 apaga que a equipe reabriu às 19:00;
//  3. o APLICATIVO agora: quem reabre no Gestor de Pedidos do iFood não avisa ninguém, e a conferência só olha lá de minutos em minutos.

/** Quanto o pedido espera a resposta dos aplicativos, ao todo (V106): a 99 repete o aviso quando a resposta passa de 6 segundos. */
export const PRAZO_NO_APLICATIVO_MS = 4_000;

export interface PedidoDoDiaFechado {
  tenantId: string;
  unidadeId: string;
  /** O canal do PEDIDO (`pedido_externo.canal`): a 99 é `99food` aqui e `food99` na pausa. */
  canal: string;
  nasceuEm: Date;
  /** A hora que decide o dia: a marcada, no agendado; a em que ele nasceu, nos outros. */
  momento: Date;
  /** O dia fechado ("AAAA-MM-DD"). */
  dia: string;
  semana: readonly any[];
  especiais: readonly DiaEspecialDoHorario[];
}

/** De onde se lê cada aplicativo na hora; ausente = não dá para ler. As duas leituras nunca rejeitam. */
export interface Aplicativos {
  orzuni?: Pick<OrzuniPausaService, 'situacaoAgora'>;
  food99?: Pick<Food99Service, 'situacaoAgora'>;
}

const PAUSA_DO_CANAL: Record<string, string> = { ifood: 'ifood', '99food': 'food99' };
const REABRIU = 'a equipe reabriu o canal neste dia';

/**
 * O porquê de o pedido ENTRAR (vai para o log), ou null: nada diz que a loja reabriu, e a recusa vale. Pode rejeitar (o banco): quem
 * chama não recusa o que não conseguiu conferir.
 */
export async function canalReabertoNoDia(db: DrizzleDB, aplicativos: Aplicativos, p: PedidoDoDiaFechado): Promise<string | null> {
  const doPedido = PAUSA_DO_CANAL[p.canal] ?? null;
  // A Anota AI não tem pausa pelo Regem: quem reabriu o iFood ou a 99 naquele dia está na loja, e atende.
  const canais = doPedido ? [doPedido] : Object.values(PAUSA_DO_CANAL);
  const pausas = await db
    .select()
    .from(pausaCanal)
    .where(and(eq(pausaCanal.tenantId, p.tenantId), or(eq(pausaCanal.unidadeId, p.unidadeId), isNull(pausaCanal.unidadeId)), inArray(pausaCanal.canal, canais)));
  if (pausas.some((x) => equipeReabriuNoDia(x, p.dia, p.momento, p.semana, p.especiais))) return REABRIU;

  const valiam = pausas.filter((x) => x.ate && x.ate > p.nasceuEm); // com o pedido já feito
  if (valiam.some((x) => x.canal === doPedido && pausaRecusadaComALojaFechada(x))) return 'a loja estava fechada no aplicativo, e alguém a abriu';

  const reaberturas = await lerReaberturas(db, [p.tenantId], p.nasceuEm);
  if (reabriuNaqueleDia(reaberturas, { tenantId: p.tenantId, unidadeId: p.unidadeId, canais }, p.dia, p.semana, p.especiais)) return REABRIU;

  const la = await Promise.all(
    valiam
      .filter((x) => x.externoSituacao === 'aplicada')
      .map(async (x) => ({ doPedido: x.canal === doPedido, esta: await noPrazo(comoEstaNoAplicativo(db, aplicativos, p, x)) })),
  );
  if (la.some((x) => x.esta === 'reaberta')) return 'a pausa do Regem não está mais no aplicativo';
  // Com a pausa certa no aplicativo dele, este pedido nem teria chegado: sem a resposta de lá, ele entra. A do outro aplicativo não
  // diz nada deste pedido.
  return la.some((x) => x.doPedido && x.esta === 'nao_li') ? 'o aplicativo não respondeu se a pausa do Regem ainda está lá' : null;
}

/** `nao_reabriu` = a pausa segue lá, ou nunca pegou; `reaberta` = ela estava lá e não está mais; `nao_li` = não deu para saber. */
type ComoEsta = 'nao_reabriu' | 'reaberta' | 'nao_li';

async function comoEstaNoAplicativo(db: DrizzleDB, { orzuni, food99 }: Aplicativos, p: PedidoDoDiaFechado, x: typeof pausaCanal.$inferSelect): Promise<ComoEsta> {
  if (x.canal === 'food99') {
    const loja = await food99?.situacaoAgora(p.tenantId, p.unidadeId);
    if (!loja) return 'nao_li';
    return loja.estado === 'aberta' ? 'reaberta' : 'nao_reabriu';
  }
  const pausas = (await orzuni?.situacaoAgora(p.tenantId, p.unidadeId))?.pausas;
  if (!pausas || !x.externoId) return 'nao_li';
  if (pausas.some((i: any) => i?.id != null && String(i.id) === x.externoId)) return 'nao_reabriu'; // mesmo com outro horário: ninguém a tirou
  // A que nunca apareceu na lista não pegou, e ninguém a tirou: é para o pedido dela que a recusa existe.
  const apareceu = await pausaApareceuNoIfood(db, { tenantId: p.tenantId, id: x.id, pausadoEm: x.pausadoEm, idNoIfood: x.externoId }, p.nasceuEm);
  return apareceu ? 'reaberta' : 'nao_reabriu';
}

function noPrazo(leitura: Promise<ComoEsta>): Promise<ComoEsta> {
  let relogio: NodeJS.Timeout | undefined;
  const prazo = new Promise<ComoEsta>((resolver) => {
    relogio = setTimeout(() => resolver('nao_li'), PRAZO_NO_APLICATIVO_MS);
  });
  return Promise.race([leitura, prazo]).finally(() => clearTimeout(relogio));
}
