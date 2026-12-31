import { sql } from 'drizzle-orm';
import { dataNoFuso } from '../../common/data';
import type { DrizzleDB } from '../../db/drizzle.module';
import { conflito, cortar, instante, linhas, proximoNumero, UUID } from './campanhas.comum';
import { falaDeBebida, NORMAS, oQueSegura, type AchadoDaLei } from './o-que-a-lei-nao-deixa';

// A CAMPANHA ESCRITA À MÃO QUE A LEI NÃO DEIXA MANDAR (CV2). A tela de Campanhas pergunta aqui antes da primeira gravação. Segurada, a campanha não
// existe e ninguém recebe: o texto fica em Delivery › Marketing › Propostas, com o motivo, a norma e um texto que dá para mandar, e quem escreveu
// recebe a mesma explicação (409 `CAMPANHA_SEGURADA`). Só funções: o módulo das campanhas não importa o da peça.

/** Sem saber quem a pessoa queria alcançar pelo produto, a proposta vai a quem pediu nos últimos dias. */
export const DIAS_DO_PUBLICO_LIVRE = 90;

/**
 * O primeiro motivo que segura estes textos. A campanha escrita à mão vai a um segmento, que não sabe a idade de ninguém: a bebida é segurada
 * mesmo quando o texto diz que é só para maiores, porque dizer não escolhe quem recebe.
 */
export function oQueSeguraNaCampanha(texto: string, saiEm: string): AchadoDaLei | null {
  const [achado] = oQueSegura(texto, { saiEm });
  if (achado) return achado;
  if (!falaDeBebida(texto)) return null;
  return {
    regra: 'bebida', nivel: 'segura', trecho: '', motivo: 'No WhatsApp, propaganda de bebida é só para maior de 18 anos.', troca: texto.trim(),
    como: 'Mandar só a quem disse que tem 18 anos ou mais.', lei: NORMAS.bebida,
  };
}

export async function segurarPelaLei(
  db: DrizzleDB, c: { tenantId: string; unidadeId: string | null; quemId: string | null; saiEm: Date }, textos: readonly (string | null | undefined)[],
): Promise<void> {
  const dia = dataNoFuso(c.saiEm);
  for (const texto of textos) {
    const achado = texto?.trim() ? oQueSeguraNaCampanha(texto, dia) : null;
    if (!achado) continue;
    const id = await guardar(db, c, texto!.trim(), achado);
    throw conflito(`Segurei esta mensagem. ${achado.motivo} O texto que dá para mandar está em Delivery › Marketing › Propostas.`, 'CAMPANHA_SEGURADA', {
      id, trecho: achado.trecho, motivo: achado.motivo, troca: achado.troca, como: achado.como, lei: achado.lei,
    });
  }
}

/** A mesma mensagem, ainda segurada, é a mesma linha: quem toca de novo não enche a lista. */
async function guardar(db: DrizzleDB, c: { tenantId: string; unidadeId: string | null; quemId: string | null; saiEm: Date }, texto: string, achado: AchadoDaLei): Promise<string> {
  const t = sql`${c.tenantId}::uuid`;
  const quem = c.quemId && UUID.test(c.quemId) ? c.quemId : null;
  const loja = c.unidadeId && UUID.test(c.unidadeId) ? c.unidadeId : null;
  return db.transaction(async (tx) => {
    const numero = await proximoNumero(tx, c.tenantId);
    const [ja] = linhas(await tx.execute(sql`select id::text as id from campanha_proposta where tenant_id = ${t} and situacao = 'segurada' and mensagem = ${texto} limit 1`));
    if (ja) return ja.id as string;
    const [nova] = linhas(await tx.execute(sql`
      insert into campanha_proposta (tenant_id, unidade_id, numero, motivo, situacao, nome, mensagem, sai_em, publico, lei, so_maiores, criada_por, criada_por_nome)
      values (${t}, (select un.id from unidade un where un.id = ${loja}::uuid and un.tenant_id = ${t} and un.deleted_at is null), ${numero}, 'escrita', 'segurada',
              ${cortar(texto.split('\n')[0], 60)}, ${texto}, ${instante(c.saiEm.getTime())},
              ${JSON.stringify({ produtoIds: [], nome: 'Pediram', dias: DIAS_DO_PUBLICO_LIVRE })}::jsonb, ${JSON.stringify(achado)}::jsonb, ${falaDeBebida(texto)},
              ${quem}::uuid, (select p.nome from colaborador p where p.id = ${quem}::uuid and p.tenant_id = ${t}))
      returning id::text as id`));
    return nova.id as string;
  });
}
