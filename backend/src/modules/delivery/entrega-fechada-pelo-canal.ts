import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import { servidorDaLojaCalado } from '../../common/edge-ativo';
import { modoEntrega } from '../entregador/modo-entrega';
import { enviadoHaPouco, gravarEnvio } from './pedido-envio';
import { centavosDevidosNaPorta, nadaAReceberNaPorta } from './valor-na-porta';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ENTREGA QUE O APLICATIVO DÁ POR TERMINADA ANTES DE A LOJA RECEBER O DINHEIRO (ERR-2110, 30/12/2026).
//
// O QUE ACONTECIA. O iFood avisa "concluído" minutos depois de o cliente receber; a Anota AI, sozinha, umas quatro horas depois; a 99 e
// o Cardápio Web, quando fecham o pedido lá. O Regem concluía o dele junto — também o que o cliente paga em dinheiro, cartão ou vale
// na porta. Só que o dinheiro ainda estava com o entregador, que acerta as comandas no fim do expediente: quando o atendimento ia
// finalizar, o pedido já estava fechado, sem forma conferida e fora do caixa de entregas. O dinheiro entrava na gaveta e o fechamento
// não o esperava (sobra); e, se o entregador não o trouxesse, nada acusava a falta. Na loja-piloto, 41 pedidos em oito dias.
//
// A REGRA. O aplicativo sabe que o cliente RECEBEU; que a loja recebeu, só a loja sabe. A entrega feita pelo entregador da loja, com
// valor a receber na porta, vira "entregue" — a mesma situação de quando o entregador confirma no app dele, que o Painel mostra como
// "Entregue · conferir", o acerto do entregador lista e o "Fechar turno" cobra — e só conclui no "Finalizar", com a forma e no caixa.
// Continua concluindo sozinho o que não tem o que conferir: o pago, o que saiu de graça, a entrega feita pelo entregador da
// plataforma (que recebe por ela) e a loja que não usa o caixa de entregas, onde ninguém teria como finalizar.

/** A ação com que o Regem diz ao canal que a entrega terminou. O iFood não tem: quem conclui lá é ele. */
const ACAO_DE_FIM: Readonly<Record<string, string>> = { anotaai: 'finalizar', '99food': 'delivered', cardapio_web: 'delivered' };
/** A marca, no diário do pedido (`pedido_envio`), de que o canal já deu a entrega por terminada. */
export const ACAO_FIM_PELO_CANAL = 'fim_pelo_canal';
/** O "concluído" que volta do canal até este tempo depois de a loja o mandar é o eco dela (a Anota AI repete a situação a cada consulta). */
const MINUTOS_DO_ECO = 24 * 60;
/** Sem caixa de entregas aberto há mais que isto, a loja não o usa. */
const DIAS_DO_CAIXA_DE_ENTREGAS = 30;

/** O que o Regem faz com o "concluído" que veio do canal. */
export type FimPeloCanal =
  /** Nada a conferir: conclui. */
  | 'concluido'
  /** O cliente recebeu, e a loja ainda vai receber do entregador. */
  | 'entregue'
  /** A loja já está cuidando dele: nada muda. */
  | 'ignorado'
  /** A loja está sem sinal e pode já tê-lo finalizado: o canal repete o aviso depois. */
  | 'adiado';

/** Entrega feita pelo entregador da loja, com valor a receber na porta (a régua do acerto, `ehComandaDoAcerto`). */
export function entregaAReceberDaLoja(p: any): boolean {
  const modo = modoEntrega(p ?? {});
  return (modo === 'propria_loja' || modo === 'propria_canal') && !nadaAReceberNaPorta(p) && centavosDevidosNaPorta(p?.total, p?.pagamentos, p) > 0;
}

/** A loja confere o que o entregador traz: tem o caixa de entregas aberto, ou o abriu há pouco. "Da loja ou sem loja" (V4). */
async function usaOCaixaDeEntregas(db: DrizzleDB, tenantId: string, unidadeId: string | null): Promise<boolean> {
  const r: any = await db.execute(sql`
    select exists (select 1 from caixa_sessao s
                    where s.tenant_id = ${tenantId} and s.origem = 'delivery'
                      ${unidadeId ? sql`and (s.unidade_id = ${unidadeId} or s.unidade_id is null)` : sql``}
                      and (s.status = 'aberta' or s.aberta_em >= now() - make_interval(days => ${DIAS_DO_CAIXA_DE_ENTREGAS}))) as usa`);
  return (r.rows ?? r)[0]?.usa === true;
}

/**
 * O que fazer com o "concluído" do canal para este pedido (a linha do banco, ainda não concluída nem cancelada). Só lê. A leitura que
 * falha LANÇA: o aviso fica sem confirmação e o canal repete — nunca o "concluído" por não ter conseguido perguntar.
 */
export async function fimPeloCanal(db: DrizzleDB, tenantId: string, p: any): Promise<FimPeloCanal> {
  // Sem venda no Regem (o pedido que a loja nunca aceitou aqui), não há o que receber no caixa.
  if (!p?.comandaId || !entregaAReceberDaLoja(p)) return 'concluido';
  if (!(await usaOCaixaDeEntregas(db, tenantId, p.unidadeId ?? null))) return 'concluido';
  if (p.status === 'entregue') return 'ignorado'; // já espera a conferência
  // A loja finalizou agora e mandou o canal finalizar: este aviso é o eco, e o "concluído" dela, com o dinheiro no caixa, está subindo.
  const acao = ACAO_DE_FIM[String(p.canal)];
  if (acao && (await enviadoHaPouco(db, tenantId, p.id, String(p.canal), acao, MINUTOS_DO_ECO))) return 'ignorado';
  // Sem sinal, a loja pode já ter finalizado: gravado aqui por cima, o "entregue" desceria mais novo e desfaria o que ela fez.
  if (await servidorDaLojaCalado(db, tenantId, p.unidadeId ?? null)) return 'adiado';
  return 'entregue';
}

/** Guarda no diário do pedido que o canal já deu a entrega por terminada. Nunca lança. */
export const marcarFimPeloCanal = (db: DrizzleDB, tenantId: string, p: { id: string; canal: unknown }): Promise<void> =>
  gravarEnvio(db, {
    tenantId,
    pedidoId: p.id,
    destino: String(p.canal),
    acao: ACAO_FIM_PELO_CANAL,
    resultado: 'nao_enviado',
    motivo: 'falta a loja conferir o pagamento com o entregador e finalizar',
  });

/**
 * O "Finalizar" da loja num pedido que o canal já terminou: não há o que dizer a ele. Sem isto, a 99 e o Cardápio Web recusavam o
 * "entregue" repetido e o Painel acendia a faixa de envio que falhou. Vale nesta máquina (o diário não sincroniza): quem fala com o
 * canal é a nuvem, que é quem recebeu o aviso dele.
 */
export async function canalJaTerminou(db: DrizzleDB, tenantId: string, p: { id: string; canal: unknown }, acao: string): Promise<boolean> {
  if (ACAO_DE_FIM[String(p.canal)] !== acao) return false;
  try {
    const r: any = await db.execute(sql`
      select 1 from pedido_envio
       where tenant_id = ${tenantId} and pedido_id = ${p.id} and destino = ${String(p.canal)} and acao = ${ACAO_FIM_PELO_CANAL}
       limit 1`);
    return (r.rows ?? r).length > 0;
  } catch {
    return false; // sem a tabela não há como saber: envia, como sempre
  }
}
