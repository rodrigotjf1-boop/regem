import { sql } from 'drizzle-orm';
import type { Tipo } from './catalogo';
import { hojeNa, linhas, listaPg, sqlInstante, type Executor, type Loja } from './comum';
import { DIAS_DO_HISTORICO } from './contas';
import { FORA_MAIS_DE_MIN, PARADA_MIN } from './fatos';

// QUANTAS VEZES ACONTECEU nos últimos 30 dias (SQ2): é sobre isto que a tela diz "com esse limite, 9 ainda viriam para você". Sai do
// registro de cada coisa, e do que a própria autorização já resolveu: o fato que ela tratou não some da conta.

const ids = (lojas: readonly Loja[]) => listaPg(lojas.map((l) => l.id));

const DO_REGISTRO: Readonly<Record<Exclude<Tipo, 'plano' | 'boleto' | 'de_fora'>, (tenantId: string, lojas: readonly Loja[]) => ReturnType<typeof sql>>> = {
  religar: (tenantId, lojas) => sql`
    select 'religar:' || a.unidade_id::text || ':' || a.produto_id::text || ':' || ${sqlInstante(sql`(a.visto ->> 'desde')::timestamptz`)} as chave, a.unidade_id, (a.visto ->> 'desde')::timestamptz as em
      from aplicativo_achado a
     where a.tenant_id = ${tenantId}::uuid and a.unidade_id = any(${ids(lojas)}::uuid[]) and a.assunto = 'voltou' and a.produto_id is not null
       and a.visto ->> 'porque' = 'estoque' and a.visto ->> 'desde' is not null`,
  impressao: (tenantId, lojas) => sql`
    select 'impressao:' || i.id::text as chave, i.unidade_id, i.primeira_em as em from vigia_incidente i
     where i.tenant_id = ${tenantId}::uuid and i.regra = 'impressora_parada' and i.evidencia ->> 'motivo' = 'sem_responder'
       and (i.unidade_id = any(${ids(lojas)}::uuid[]) or i.unidade_id is null)
       and coalesce(i.fechado_em, now()) - i.primeira_em >= make_interval(mins => ${PARADA_MIN}::int)`,
  teste: (tenantId, lojas) => sql`
    select 'teste:' || i.id::text as chave, i.unidade_id, i.fechado_em as em from vigia_incidente i
     where i.tenant_id = ${tenantId}::uuid and i.regra = 'impressora_parada' and i.situacao = 'recuperado' and i.evidencia ->> 'motivo' = 'sem_responder'
       and (i.unidade_id = any(${ids(lojas)}::uuid[]) or i.unidade_id is null)
       and i.fechado_em - i.primeira_em > make_interval(mins => ${FORA_MAIS_DE_MIN}::int)`,
  // A nota que passou dos 10 minutos esperando a resposta, uma vez cada uma.
  nota: (tenantId, lojas) => sql`
    select 'nota:' || n.id::text as chave, n.unidade_id, n.created_at as em from nota_fiscal n
     where n.tenant_id = ${tenantId}::uuid and not coalesce(n.simulada, false) and n.chave is not null
       and (n.unidade_id = any(${ids(lojas)}::uuid[]) or n.unidade_id is null)
       and (n.consultada_em >= n.created_at + interval '10 minutes' or (n.status = 'pendente' and n.created_at < now() - interval '10 minutes'))`,
};

/** Quantas vezes em cada dia (só os dias em que houve). O dia é o de cada loja. O que tem valor conta por ele: `boleto.ts` e `para-a-frase.ts`. */
export async function porDiaNoHistorico(tipo: Tipo, ex: Executor, tenantId: string, lojas: readonly Loja[], agora: Date): Promise<number[]> {
  if (tipo === 'plano' || tipo === 'boleto' || tipo === 'de_fora' || !lojas.length) return [];
  const desde = new Date(agora.getTime() - DIAS_DO_HISTORICO * 864e5).toISOString();
  const lidos = linhas(
    await ex.execute(sql`
      select distinct on (x.chave) x.chave, x.unidade_id::text as loja, x.em
        from (${DO_REGISTRO[tipo](tenantId, lojas)}
              union all
              select case when u.tipo = 'nota' then split_part(u.fato, ':', 1) || ':' || split_part(u.fato, ':', 2) else u.fato end, u.unidade_id, u.fato_em
                from mister_autorizacao_uso u
               where u.tenant_id = ${tenantId}::uuid and u.tipo = ${tipo} and u.unidade_id = any(${ids(lojas)}::uuid[])) x
       where x.em >= ${desde}::timestamptz and x.em <= ${agora.toISOString()}::timestamptz
       order by x.chave, x.em`),
  );
  const conta = new Map<string, number>();
  for (const l of lidos) {
    const loja = lojas.find((y) => y.id === l.loja) ?? (lojas.length === 1 && lojas[0].sozinha ? lojas[0] : null);
    if (!loja) continue;
    const dia = hojeNa(loja, new Date(l.em));
    conta.set(dia, (conta.get(dia) ?? 0) + 1);
  }
  return [...conta.values()];
}
