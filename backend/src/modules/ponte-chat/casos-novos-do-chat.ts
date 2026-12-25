import { sql } from 'drizzle-orm';
import { conferirSinaisDoCasoNovo } from '../atendimento/sinais-do-caso';
import { chaveSql } from './casos-do-chat';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CASO NOVO DO CHAT TOCA NA TELA UMA VEZ, JÁ COM O NÍVEL CERTO (24/12/2026). Os casos do chat do iFood e da 99 nascem em
// `casosDoChat`, dentro da transação que grava a fala; depois do commit, quem abriu chama aqui: o Regem confere os sinais do
// pedido e da conversa (a mesma régua do WhatsApp) e só então avisa a tela, o app de atendimento e o gerente.

/** As falas do cliente que contam para os sinais: as da conversa nas últimas 3 horas (a alergia pode ter vindo antes da última). */
const HORAS_DA_CONVERSA = 3;

const linhas = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));

/** As falas recentes do cliente de cada caso (id do caso → textos), numa leitura só. Nunca rejeita. */
async function falasDosCasos(db: any, tenantId: string, novos: readonly any[]): Promise<Map<string, string[]>> {
  const conversas = novos
    .filter((n) => n?.id && n?.canal && n?.detalhe?.chat?.chave)
    .map((n) => ({ id: n.id, canal: n.canal, chave: n.detalhe.chat.chave }));
  if (!conversas.length) return new Map();
  try {
    const r = linhas(
      await db.execute(sql`
        select g.id::text as id, array_agg(m.texto order by m.criado_em) as textos
          from jsonb_to_recordset(${JSON.stringify(conversas)}::jsonb) as g(id uuid, canal text, chave text)
          join chat_plataforma_msg m on m.tenant_id = ${tenantId}::uuid and m.canal = g.canal and m.direcao = 'entrada'
               and m.autor = 'cliente' and m.criado_em > now() - make_interval(hours => ${HORAS_DA_CONVERSA}::int)
               and ${chaveSql('m')} = g.chave
         group by g.id`),
    );
    return new Map(r.map((x) => [String(x.id), (x.textos ?? []) as string[]]));
  } catch {
    return new Map();
  }
}

/**
 * Os casos que `casosDoChat` acabou de abrir (`novos`, as linhas dele): confere os sinais e avisa a tela, um aviso por caso.
 * Depois do commit de quem abriu. Nunca rejeita (V3): sem os sinais, o caso toca do mesmo jeito.
 */
export async function avisarCasosNovos(
  db: any,
  emitir: ((evento: string, dados: any) => unknown) | undefined,
  tenantId: string,
  novos: readonly any[],
): Promise<void> {
  if (!novos.length) return;
  const falas = await falasDosCasos(db, tenantId, novos);
  for (const chamado of novos) {
    await conferirSinaisDoCasoNovo(db, tenantId, chamado?.id, {
      pedidoId: chamado?.pedido_id ?? null,
      textos: falas.get(String(chamado?.id)) ?? [chamado?.detalhe?.mudancaPeloApp?.pedido ?? chamado?.mensagem],
    });
    emitir?.('atendimento.novo', { tenantId, chamado });
  }
}
