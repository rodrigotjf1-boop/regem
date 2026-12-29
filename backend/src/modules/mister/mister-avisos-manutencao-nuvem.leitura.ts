import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import { semOsDados, semTabela } from '../compras-prontas/compras-prontas.comum';
import { linhas, listaPg } from '../manutencao/manutencao.comum';
import { empresasParaAvisar, lerParaAvisar, type ParaAvisar } from '../manutencao-nuvem/pede/para-avisar';
import { naHoraDaManutencao, situacoesDeUmaEmpresa, TIPOS_DA_MANUTENCAO_NA_NUVEM } from './mister-avisos-manutencao-nuvem';
import type { Situacao } from './mister-avisos.regras';
import { DIAS_PARA_REABRIR } from './mister-canal-pausado';

// O QUE A PARTE DA NUVEM DA MANUTENÇÃO TEM A AVISAR, para a volta dos avisos (M4; as regras estão em `mister-avisos-manutencao-nuvem.ts`). A
// leitura é a mesma de "O que pede você", umas quinze consultas por empresa: a volta é a cada minuto, e cada empresa é lida a cada cinco.
//
//  • A empresa que não usa esta parte nem é lida.
//  • O que não deu para ler continua como está: o aviso aberto volta igual, e a volta não o fecha (V37).

/** O que cada empresa tinha a avisar na última leitura. `avisos` nulo: não deu para ler, e ela espera a vez dela. */
export type MemoriaDaManutencao = Map<string, { em: number; avisos: ParaAvisar[] | null }>;

const RELER_EM_MS = 5 * 60_000;
const EMPRESAS_POR_VOLTA = 20;
const logger = new Logger('MisterAvisosDaManutencao');

type Visto = Situacao & { aberto: boolean };

export async function situacoesDaManutencaoNaNuvem(db: DrizzleDB, memoria: MemoriaDaManutencao, soEmpresas: readonly string[] | undefined, quando: Date): Promise<Situacao[]> {
  const so = soEmpresas?.length ? soEmpresas : null;
  const agora = quando.getTime();
  let empresas: string[];
  try {
    empresas = await empresasParaAvisar(db, so, agora);
  } catch (e) {
    if (semTabela(e)) return []; // o banco sem a 641 ainda
    logger.warn(`manutenção: não consegui ler; os avisos abertos continuam como estão (${semOsDados(e)})`);
    return osAbertos(await lerVistos(db, so, agora));
  }
  if (!empresas.length) return [];
  const vistos = new Map<string, Visto[]>(empresas.map((t) => [t, []]));
  for (const v of await lerVistos(db, empresas, agora)) vistos.get(v.tenantId)?.push(v);

  // A leitura de antes da hora não serve para mandar na hora: o que foi anotado nesse meio tempo sairia mesmo assim.
  const velha = (t: string): boolean => {
    const m = memoria.get(t);
    return !m || agora - m.em >= RELER_EM_MS || (m.avisos ?? []).some((a) => naHoraDaManutencao(a, agora) && !naHoraDaManutencao(a, m.em));
  };
  const lidaEm = (t: string): number => memoria.get(t)?.em ?? 0;
  for (const t of empresas.filter(velha).sort((a, b) => lidaEm(a) - lidaEm(b)).slice(0, EMPRESAS_POR_VOLTA)) memoria.set(t, { em: agora, avisos: await daEmpresa(db, t, agora) });

  return empresas.flatMap((tenantId) => {
    const dela = vistos.get(tenantId)!;
    const avisos = velha(tenantId) ? null : memoria.get(tenantId)!.avisos;
    if (!avisos) return osAbertos(dela);
    const chaves = (abertas: boolean): Set<string> => new Set(dela.filter((v) => v.aberto === abertas).map((v) => v.chave));
    return situacoesDeUmaEmpresa({ tenantId, avisos, abertas: chaves(true), respondidas: chaves(false), agora });
  });
}

/** Os abertos na forma em que a volta os renova: devolvidos assim, eles não mudam. */
const osAbertos = (vistos: readonly Visto[]): Situacao[] => vistos.filter((v) => v.aberto).map(({ aberto: _, ...s }) => s);

/** Os abertos, e os que alguém respondeu por um botão há pouco: a volta reabre calada o que fechou nesses dias, e a resposta não se pergunta de novo. */
async function lerVistos(db: DrizzleDB, empresas: readonly string[] | null, agora: number): Promise<Visto[]> {
  const desde = new Date(agora - DIAS_PARA_REABRIR * 86_400_000).toISOString();
  return linhas(
    await db.execute(sql`
      select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, titulo, detalhe, situacao = 'aberto' as aberto,
             coalesce(dados, '{}'::jsonb) - 'marcoAnterior' - 'cientes' as dados
        from mister_aviso
       where tipo in (${sql.join(TIPOS_DA_MANUTENCAO_NA_NUVEM.map((t) => sql`${t}`), sql`, `)}) ${empresas ? sql`and tenant_id = any(${listaPg(empresas)}::uuid[])` : sql``}
         and (situacao = 'aberto' or (dados ->> 'respondidoEm' is not null and aberto_em > ${desde}::timestamptz))`),
  ).map((v) => ({ ...v, unidadeId: v.unidadeId ?? null, detalhe: v.detalhe ?? '' }) as Visto);
}

/** O que esta empresa tem a avisar agora. Nulo: não deu para ler, e as outras seguem. */
async function daEmpresa(db: DrizzleDB, tenantId: string, agora: number): Promise<ParaAvisar[] | null> {
  try {
    return await lerParaAvisar(db, tenantId, agora);
  } catch (e) {
    logger.warn(`manutenção: não li uma empresa nesta volta; os avisos abertos dela continuam como estão (${semOsDados(e)})`);
    return null;
  }
}
