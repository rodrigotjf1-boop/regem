/* eslint-disable @typescript-eslint/no-explicit-any */
import { type SQL, sql } from 'drizzle-orm';
import { ehEmpresaDeAvaliacao } from './avaliacao-do-atendente';

// O APP DO ENTREGADOR ESTÁ LIGADO AGORA? (ERR-1943, 25/12/2026.) O aviso ao entregador (mig 391) era gravado e o atendente
// dizia "já avisei o entregador" — com o app de nenhum entregador aberto: em seis semanas, 28 avisos gravados e nenhum visto.
// Gravar no app não é avisar. A régua é a do dono para o aviso de chegada (03/12/2026 — "se não estiver ligado, então não tem
// aviso; estiver ligado e em rota, pela lógica o app está em uso"): o app em rota manda a posição a cada 10–12 s, e a posição
// "ao vivo" é a dos últimos 10 minutos. A MESMA para o aviso de chegada, o "avisei o entregador" do atendente (WhatsApp e chat
// do iFood/99) e a tela do caso (V74).
// Sem a permissão de localização no celular o app não manda posição e conta como desligado: o recado fica no app do mesmo
// jeito, e quem confere é a equipe — o lado seguro, nunca "avisei" sem saber.

/** A posição "ao vivo" do entregador: a dos últimos N minutos (a mesma da previsão de chegada e do rastreio). */
export const MINUTOS_DO_GPS_AO_VIVO = 10;

/** O entregador "usa o app neste turno": alguma posição dele nestas últimas horas. */
export const HORAS_DO_APP_NO_TURNO = 12;

/**
 * SQL (boolean): o app do entregador da coluna `entregador` está ligado agora. A empresa de avaliação não tem celular: lá o
 * entregador simulado está sempre com o app aberto (a loja onde ele é usado — é o que os casos dela medem).
 */
export const appDoEntregadorLigadoSql = (tenantId: string, entregador: SQL): SQL =>
  ehEmpresaDeAvaliacao(tenantId)
    ? sql`true`
    : sql`(exists (select 1 from entregador_posicao app
                    where app.colaborador_id = ${entregador} and app.tenant_id = ${tenantId}::uuid
                      and app.atualizado_em >= now() - make_interval(mins => ${MINUTOS_DO_GPS_AO_VIVO})))`;

/**
 * ESTE entregador usou o app neste turno? É a pergunta da hora da SAÍDA (ERR-1950): a posição da viagem só começa com o pedido na
 * rua, então o "ligado agora" ainda não responde. Decide se o "saiu" pode prometer o segundo aviso ("quando ele estiver vindo até
 * você, avisamos por aqui"): quem dispara esse aviso é ele, no app. O engano para o lado do "não" não custa nada (o aviso sai do
 * mesmo jeito, sem ter sido prometido); o do "sim" deixa o cliente esperando. Sem entregador, sem a tabela ou com falha: não.
 * Nunca rejeita.
 */
export async function entregadorUsaOAppNoTurno(db: any, tenantId: string, entregadorId: unknown): Promise<boolean> {
  const id = String(entregadorId ?? '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
  if (ehEmpresaDeAvaliacao(tenantId)) return true;
  try {
    const r: any = await db.execute(sql`
      select exists(select 1 from entregador_posicao
                     where colaborador_id = ${id}::uuid and tenant_id = ${tenantId}::uuid
                       and atualizado_em >= now() - make_interval(hours => ${HORAS_DO_APP_NO_TURNO})) as usa`);
    return (r?.rows ?? r ?? [])[0]?.usa === true;
  } catch {
    return false;
  }
}
