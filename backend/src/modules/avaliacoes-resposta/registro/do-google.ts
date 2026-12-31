import { sql } from 'drizzle-orm';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import type { DrizzleDB } from '../../../db/drizzle.module';
import { diaDe, emMs, linhas, listaPg } from '../avaliacoes.comum';
import { motivoDa } from '../motivo-da-nota';
import { ehReclamacao, type ComoResolveu } from './registro.regras';

// O REGISTRO DO QUE VEIO DO GOOGLE (RC4). O Google deixa guardar o texto e a nota por 30 dias, e o registro do mês olha até dois meses para trás. O
// que fica é só da loja: o dia, o assunto por uma lista fixa e o que ela fez, com o dia. Nem o texto, nem a nota, nem quem escreveu.

type DaLoja = { tenantId: string; lojaId: string; perfil: string };

/** Depois de cada leitura: enquanto a avaliação está lá, o registro a acompanha; quando ela sai, ele fica como estava. */
export async function guardarNoRegistro(db: DrizzleDB, { tenantId, lojaId, perfil }: DaLoja): Promise<void> {
  await repetirNoImpasse(() => db.transaction(async (tx) => {
    // Trocaram o perfil ou desligaram no meio do caminho: o que foi lido não é mais desta loja.
    const [ligada] = linhas(await tx.execute(sql`
      select u.timezone as fuso from avaliacao_google g join unidade u on u.id = g.unidade_id
       where g.unidade_id = ${lojaId}::uuid and g.tenant_id = ${tenantId}::uuid and g.situacao = 'ligada' and g.perfil = ${perfil} for share of g`));
    if (!ligada) return;
    const lidas = linhas(await tx.execute(sql`
      select a.id::text as id, a.nota::float8 as nota, a.texto, ${emMs(sql`a.avaliada_em`)} as em, ${emMs(sql`a.respondida_em`)} as "respondidaEm", a.dispensada_motivo as motivo,
             ${emMs(sql`a.dispensada_em`)} as "dispensadaEm"
        from avaliacao_externa a where a.tenant_id = ${tenantId}::uuid and a.unidade_id = ${lojaId}::uuid and a.lugar = 'google' order by a.id`));
    const contam = lidas.flatMap((a) => {
      const motivo = motivoDa({ nota: a.nota, texto: a.texto });
      if (!ehReclamacao({ nota: a.nota, texto: a.texto, motivo })) return [];
      const como: ComoResolveu | null = a.respondidaEm != null ? 'respondida' : a.dispensadaEm == null ? null : a.motivo === 'falei' ? 'falei' : 'nao_respondeu';
      return [{ id: a.id as string, em: new Date(a.em).toISOString(), motivo, como, dia: como && diaDe(a.respondidaEm ?? a.dispensadaEm, ligada.fuso) }];
    });
    const contadas = new Set(contam.map((a) => a.id));
    const naoContam = lidas.map((a) => a.id as string).filter((id) => !contadas.has(id));
    // A pessoa mudou a nota para boa: não é mais reclamação.
    if (naoContam.length) await tx.execute(sql`delete from avaliacao_registro where tenant_id = ${tenantId}::uuid and avaliacao_id = any(${listaPg(naoContam)}::uuid[])`);
    if (contam.length)
      await tx.execute(sql`
        insert into avaliacao_registro as r (avaliacao_id, tenant_id, unidade_id, chegou_em, motivo, resolvida_dia, como)
        select x.id, ${tenantId}::uuid, ${lojaId}::uuid, x.em, x.motivo, x.dia, x.como
          from jsonb_to_recordset(${JSON.stringify(contam)}::jsonb) as x(id uuid, em timestamptz, motivo text, dia date, como text)
         order by x.id
        on conflict (avaliacao_id) do update set motivo = excluded.motivo, resolvida_dia = excluded.resolvida_dia, como = excluded.como
         where (r.motivo, r.resolvida_dia, r.como) is distinct from (excluded.motivo, excluded.resolvida_dia, excluded.como)`);
  }));
}
