import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import { linhas, listaPg, semOsDados, semTabela } from '../compras-prontas/compras-prontas.comum';
import type { DeQueContas } from '../lucro-do-prato/contas-para-avisar';
import type { ContasParaAvisar } from '../lucro-do-prato/contas-para-avisar.service';
import type { LucroParaAvisarService } from '../lucro-do-prato/lucro-para-avisar.service';
import { comoEstavam, PARTE_DO_AVISO, situacoesDasTaxas, TIPOS_DAS_TAXAS } from './mister-avisos-taxas';
import type { Situacao } from './mister-avisos.regras';
import { DIAS_PARA_REABRIR } from './mister-canal-pausado';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';

// AS TAXAS, O VALE E AS CONTAS DE CONSUMO, para a volta dos avisos (as regras em `mister-avisos-taxas.ts`). Os fatos e o texto vêm de `LucroParaAvisarService`, que
// não conhece o Mister. Só das empresas com alguém ligado a ele. O que não deu para ler agora fica como está: não fecha nem manda outra (V37), cada parte por si.

const logger = new Logger('MisterAvisos');
const DIA_MS = 86_400_000;

export async function situacoesDasTaxasNaVolta(db: DrizzleDB, lucro: LucroParaAvisarService | undefined, soEmpresas: readonly string[] | undefined, agora: Date): Promise<Situacao[]> {
  if (!lucro) return [];
  const so = soEmpresas?.length ? soEmpresas : null;
  try {
    const lidas = await lucro.contas(so, agora);
    if (!lidas) return []; // desligado: o que estava aberto fecha, sem mensagem
    const vistos = await jaAvisados(db, so, agora);
    const itens = Object.values(lidas).flatMap((l) => l?.itens ?? []);
    const empresas = await comAlguemLigado(db, [...new Set([...itens, ...vistos].map((x) => x.tenantId))]);
    return empresas.flatMap((t) => {
      const dela = vistos.filter((v) => v.tenantId === t);
      return [
        ...situacoesDasTaxas({ tenantId: t, avisos: itens.filter((a) => a.tenantId === t), vistos: dela, agora, reabreDias: DIAS_PARA_REABRIR }),
        ...comoEstavam(t, dela.filter((v) => naoLi(lidas, v))),
      ];
    });
  } catch (e) {
    if (semTabela(e)) return [];
    logger.warn(`as taxas e as contas de consumo: não li nesta volta, e os avisos abertos continuam como estão — ${semOsDados(e)}`);
    return (await jaAvisados(db, so, agora)).flatMap((v) => comoEstavam(v.tenantId, [v]));
  }
}

/** A parte deste aviso não foi lida para esta empresa. O gravado sem parte conhecida segue a régua dos outros: fecha. */
function naoLi(lidas: ContasParaAvisar, v: VistoDaEmpresa): boolean {
  const parte = PARTE_DO_AVISO[v.dados?.de as DeQueContas];
  return !!parte && (!lidas[parte] || lidas[parte]!.naoLidas.includes(v.tenantId));
}

async function comAlguemLigado(db: DrizzleDB, empresas: readonly string[]): Promise<string[]> {
  if (!empresas.length) return [];
  return linhas(
    await db.execute(sql`
      select distinct g.tenant_id::text as id from mister_vinculo g join empresa emp on emp.id = g.tenant_id and emp.deleted_at is null
       where g.ligado_em is not null and g.telefone is not null and g.tenant_id = any(${listaPg(empresas)}::uuid[]) order by 1`),
  ).map((l) => String(l.id));
}

/** Os abertos, por mais antigos que sejam, e os que abriram há pouco. */
async function jaAvisados(db: DrizzleDB, empresas: readonly string[] | null, agora: Date): Promise<VistoDaEmpresa[]> {
  return linhas(
    await db.execute(sql`
      select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, situacao = 'aberto' as aberto, titulo, detalhe,
             coalesce(dados, '{}'::jsonb) as dados, to_char(aberto_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "abertoEm"
        from mister_aviso
       where tipo in (${sql.join(TIPOS_DAS_TAXAS.map((t) => sql`${t}`), sql`, `)}) ${empresas ? sql`and tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``}
         and (situacao = 'aberto' or aberto_em > ${new Date(agora.getTime() - (DIAS_PARA_REABRIR + 1) * DIA_MS).toISOString()}::timestamptz)`),
  ) as VistoDaEmpresa[];
}
