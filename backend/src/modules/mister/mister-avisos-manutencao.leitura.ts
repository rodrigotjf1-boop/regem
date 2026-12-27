import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { servidorDaLojaParadoHa } from '../../common/edge-ativo';
import type { DrizzleDB } from '../../db/drizzle.module';
import { linhas, listaPg } from '../contas-a-pagar/contas.comum';
import { semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import type { ManutencaoParaAvisarService } from '../manutencao/manutencao-para-avisar.service';
import { comoEsta } from './mister-avisos-fiscal';
import { situacoesDaManutencao, TIPOS_DA_MANUTENCAO } from './mister-avisos-manutencao';
import type { Situacao } from './mister-avisos.regras';
import { DIAS_PARA_REABRIR } from './mister-canal-pausado';
import { semTabela, type VistoDaEmpresa } from './mister-fiscal-avisos.service';

// AS MANUTENÇÕES NA HORA para a volta dos avisos (as regras estão em `mister-avisos-manutencao.ts`). O que chegou à hora vem da área da
// manutenção (`ManutencaoParaAvisarService`), que não conhece o Mister. O que não deu para ler fica como está: não fecha nem lembra (V37).

const logger = new Logger('MisterAvisos');
const DIA_MS = 86_400_000;

export async function situacoesDaManutencaoNaVolta(
  db: DrizzleDB,
  manutencao: ManutencaoParaAvisarService | undefined,
  soEmpresas: readonly string[] | undefined,
  agora: Date,
): Promise<Situacao[]> {
  if (!manutencao) return [];
  const so = soEmpresas?.length ? soEmpresas : null;
  try {
    const { naHora, naoLidos } = await manutencao.ler(so, agora.getTime());
    const lidos = [...naHora, ...naoLidos];
    if (!lidos.length) return [];
    const vistos = await jaAvisados(db, [...new Set(lidos.map((s) => s.tenantId))], lidos.map((s) => s.servicoId), agora);
    const montar = (paradas: ReadonlySet<string>) => situacoesDaManutencao({ naHora, vistos, paradas, agora: agora.getTime(), reabreDias: DIAS_PARA_REABRIR });
    const primeira = montar(new Set());
    const paradas = await queNaoEnviam(db, primeira.comNovidade);
    const semLer = new Set(naoLidos.map((s) => s.servicoId));
    return [
      ...(paradas.size ? montar(paradas) : primeira).situacoes,
      ...vistos.filter((a) => a.aberto && semLer.has(String(a.dados.servicoId))).map((a) => comoEsta(a.tenantId, a)),
    ];
  } catch (e) {
    if (!semTabela(e)) logger.warn(`a agenda de manutenção: não li nesta volta — ${semOsDados(e)}`);
    return (await jaAvisados(db, so, [], agora)).filter((a) => a.aberto).map((a) => comoEsta(a.tenantId, a));
  }
}

/** Os abertos, por mais antigos que sejam (há manutenção que fica meses por fazer), os destes serviços e os de hoje, que contam no limite. */
async function jaAvisados(db: DrizzleDB, empresas: readonly string[] | null, servicos: readonly string[], agora: Date): Promise<VistoDaEmpresa[]> {
  const ha = (dias: number) => sql`${new Date(agora.getTime() - dias * DIA_MS).toISOString()}::timestamptz`;
  return linhas(
    await db.execute(sql`
      select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, situacao = 'aberto' as aberto, titulo, detalhe,
             coalesce(dados, '{}'::jsonb) as dados, to_char(aberto_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "abertoEm"
        from mister_aviso
       where tipo in (${sql.join(TIPOS_DA_MANUTENCAO.map((t) => sql`${t}`), sql`, `)}) ${empresas ? sql`and tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``}
         and (situacao = 'aberto' or aberto_em > ${ha(2)} or (aberto_em > ${ha(120)} and dados ->> 'servicoId' = any(${listaPg(servicos)}::text[])))`),
  );
}

/** As lojas com o servidor parado. Sem conseguir perguntar, também espera: um aviso falso é pior que um aviso alguns minutos depois. */
async function queNaoEnviam(db: DrizzleDB, lojas: readonly { tenantId: string; lojaId: string }[]): Promise<Set<string>> {
  const paradas = new Set<string>();
  for (const { tenantId, lojaId } of lojas) {
    try {
      if ((await servidorDaLojaParadoHa(db, tenantId, lojaId)) !== null) paradas.add(lojaId);
    } catch (e) {
      if (semTabela(e)) continue;
      logger.warn(`a agenda de manutenção: não sei se o servidor da loja ${lojaId} está parado — ${semOsDados(e)}`);
      paradas.add(lojaId);
    }
  }
  return paradas;
}
