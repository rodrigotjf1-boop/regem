import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import type { ComprasParaAvisar, Lidos } from '../compras-prontas/compras-para-avisar';
import type { ComprasParaAvisarService } from '../compras-prontas/compras-para-avisar.service';
import { linhas, listaPg, semOsDados, semTabela } from '../compras-prontas/compras-prontas.comum';
import { situacoesDasCompras, TIPOS_DAS_COMPRAS, type DaEmpresa } from './mister-avisos-compras';
import { comoEsta } from './mister-avisos-fiscal';
import type { Situacao } from './mister-avisos.regras';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';

// AS COMPRAS para a volta dos avisos (as regras estão em `mister-avisos-compras.ts`). Os fatos vêm da área das compras (`ComprasParaAvisarService`),
// que não conhece o Mister. O que não deu para ler agora fica como está: não fecha nem lembra (V37).

const logger = new Logger('MisterAvisos');
/** Nenhum aviso das compras depende de um mais velho do que isto, a não ser o que continua aberto. */
const DIAS_QUE_CONTAM = 10;

export async function situacoesDasComprasNaVolta(
  db: DrizzleDB,
  compras: ComprasParaAvisarService | undefined,
  soEmpresas: readonly string[] | undefined,
  agora: Date,
): Promise<Situacao[]> {
  if (!compras) return [];
  const so = soEmpresas?.length ? soEmpresas : null;
  try {
    const lidas = await compras.ler(so, agora);
    if (!lidas) return []; // as compras prontas estão desligadas: o que estava aberto fecha, sem mensagem
    const vistos = await jaAvisados(db, so, agora);
    const empresas = new Set([...Object.values(lidas).flatMap((l: Lidos<{ tenantId: string }> | null) => l?.itens.map((x) => x.tenantId) ?? []), ...vistos.map((a) => a.tenantId)]);
    return [...empresas].flatMap((t) => situacoesDasCompras(t, daEmpresa(lidas, t), vistos.filter((a) => a.tenantId === t), agora));
  } catch (e) {
    if (!semTabela(e)) logger.warn(`as compras: não li nesta volta — ${semOsDados(e)}`);
    return (await jaAvisados(db, so, agora)).filter((a) => a.aberto).map((a) => comoEsta(a.tenantId, a));
  }
}

function daEmpresa(c: ComprasParaAvisar, t: string): DaEmpresa {
  const de = <T extends { tenantId: string }>(l: Lidos<T> | null): T[] | null => (!l || l.naoLidas.includes(t) ? null : l.itens.filter((x) => x.tenantId === t));
  return { pedidos: de(c.pedidos), precos: de(c.precos), cobrancas: de(c.cobrancas), creditos: de(c.creditos), mandadas: de(c.mandadas), atrasos: de(c.atrasos) };
}

/** Os abertos, por mais antigos que sejam, e os destes dias. Do fechado só interessa de que assunto era, onde se conta e se alguém respondeu. */
async function jaAvisados(db: DrizzleDB, empresas: readonly string[] | null, agora: Date): Promise<VistoDaEmpresa[]> {
  return linhas(
    await db.execute(sql`
      select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, situacao = 'aberto' as aberto, titulo, detalhe,
             case when situacao = 'aberto' then coalesce(dados, '{}'::jsonb)
                  else jsonb_strip_nulls(jsonb_build_object('assunto', dados -> 'assunto', 'grupo', dados -> 'grupo', 'respondidoEm', dados -> 'respondidoEm')) end as dados,
             to_char(aberto_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "abertoEm"
        from mister_aviso
       where tipo in (${sql.join(TIPOS_DAS_COMPRAS.map((t) => sql`${t}`), sql`, `)}) ${empresas ? sql`and tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``}
         and (situacao = 'aberto' or aberto_em > ${agora.toISOString()}::timestamptz - make_interval(days => ${DIAS_QUE_CONTAM}::int))`),
  );
}
