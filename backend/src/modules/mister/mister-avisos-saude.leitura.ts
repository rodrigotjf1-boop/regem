import { Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import { listaPg, semTabela } from '../contas-a-pagar/contas.comum';
import { prazosDasPessoasDisponivel, prazosParaEla } from '../prazos-pessoas/prazos-pessoas.comum';
import { avisosDaSaude, type AvisoDaSaude } from '../saude-trabalho/avisos-da-saude';
import { linhas, oErro, saudeESegurancaDisponivel } from '../saude-trabalho/saude-trabalho.comum';
import { lerEquipeDaSaude } from '../saude-trabalho/saude-trabalho.leitura';
import { AVISOS_DA_SAUDE, naHoraDeAvisar, situacaoDaSaude } from './mister-avisos-saude';
import type { Situacao } from './mister-avisos.regras';

// AS SITUAÇÕES DA SAÚDE E SEGURANÇA para a volta dos avisos (SS1; as regras estão em `mister-avisos-saude.ts`). A equipe é a mesma leitura
// da tela, umas doze consultas por empresa. A volta é a cada minuto, e as datas mudam uma vez por dia: cada empresa que ligou o aviso é
// lida a cada cinco minutos, e o que ela tinha a avisar fica na memória.
//
// O que não deu para ler continua como está: o aviso aberto volta igual, e a volta não o fecha (V37).

/** O que cada empresa tinha a avisar na última leitura. `avisos` nulo: não deu para ler, e ela espera a vez dela. */
export type MemoriaDaSaude = Map<string, { em: Date; avisos: AvisoDaSaude[] | null }>;

const RELER_EM_MS = 5 * 60_000;
const EMPRESAS_POR_VOLTA = 20;
const logger = new Logger('MisterAvisosDaSaude');

type SoEmpresas = (col: string) => SQL;

export async function situacoesDaSaude(db: DrizzleDB, memoria: MemoriaDaSaude, so: SoEmpresas, agora: Date): Promise<Situacao[]> {
  if (!saudeESegurancaDisponivel()) return [];
  let empresas: string[];
  try {
    empresas = await comOAvisoLigado(db, so);
  } catch (e) {
    if (semTabela(e)) return []; // o banco sem a 632 ainda
    logger.warn(`saúde e segurança: não consegui ler; os avisos abertos continuam como estão (${oErro(e)})`);
    return osAbertos(db, so);
  }
  if (!empresas.length) return [];
  const abertos = await osAbertos(db, so);

  // A leitura de antes das 9h não serve para mandar às 9h: uma data anotada nesse meio tempo sairia mesmo assim.
  const velha = (id: string): boolean => {
    const m = memoria.get(id);
    return !m || agora.getTime() - m.em.getTime() >= RELER_EM_MS || (m.avisos ?? []).some((a) => naHoraDeAvisar(agora, a.fuso) && !naHoraDeAvisar(m.em, a.fuso));
  };
  const lidaEm = (id: string): number => memoria.get(id)?.em.getTime() ?? 0;
  for (const id of empresas.filter(velha).sort((a, b) => lidaEm(a) - lidaEm(b)).slice(0, EMPRESAS_POR_VOLTA)) memoria.set(id, { em: agora, avisos: await daEmpresa(db, id, agora) });

  return empresas.flatMap((id) => {
    const dela = abertos.filter((s) => s.tenantId === id);
    const avisos = velha(id) ? null : memoria.get(id)!.avisos;
    if (!avisos) return dela;
    return avisos.flatMap((a) => situacaoDaSaude(id, a, dela.find((s) => s.chave === a.chave), agora) ?? []);
  });
}

async function comOAvisoLigado(db: DrizzleDB, so: SoEmpresas): Promise<string[]> {
  const lidas = await db.execute(sql`
    select aj.tenant_id::text as id from sst_ajuste aj join empresa emp on emp.id = aj.tenant_id and emp.deleted_at is null
     where aj.lembrar ${so('aj.tenant_id')} order by 1`);
  return linhas(lidas).map((l) => l.id);
}

/**
 * Destas empresas, as em que o exame sai por aqui: a peça, o ajuste e o aviso ligados. Nelas, o aviso da rescisão não fala do exame de saída
 * (`mister-prazos-avisos.service.ts`). A leitura que falha sobe: sem saber, quem pergunta espera a volta seguinte.
 */
export async function ondeASaudeAvisa(db: DrizzleDB, empresas: readonly string[]): Promise<ReadonlySet<string>> {
  if (!saudeESegurancaDisponivel() || !empresas.length) return new Set();
  try {
    const lidas = await db.execute(sql`
      select aj.tenant_id::text as id from sst_ajuste aj
       where aj.lembrar and aj.tenant_id = any(${listaPg(empresas)}::uuid[])
         and not exists (select 1 from mister_aviso_regra r where r.tenant_id = aj.tenant_id and r.tipo = 'saude_lembrete' and not r.ligado)`);
    return new Set(linhas(lidas).map((l) => String(l.id)));
  } catch (e) {
    if (semTabela(e)) return new Set();
    throw e;
  }
}

/** Os avisos abertos, na forma em que a volta os renova: devolvidos assim, eles não mudam. */
async function osAbertos(db: DrizzleDB, so: SoEmpresas): Promise<Situacao[]> {
  const tipos = sql.join(AVISOS_DA_SAUDE.map((t) => sql`${t}`), sql`, `);
  const lidos = await db.execute(sql`
    select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, titulo, detalhe, coalesce(dados, '{}'::jsonb) - 'marcoAnterior' - 'cientes' as dados
      from mister_aviso where situacao = 'aberto' and tipo in (${tipos}) ${so('tenant_id')}`);
  return linhas(lidos).map((l) => ({ ...l, unidadeId: l.unidadeId ?? null })) as Situacao[];
}

/** O que esta empresa tem a avisar agora. Nulo: não deu para ler. */
async function daEmpresa(db: DrizzleDB, tenantId: string, agora: Date): Promise<AvisoDaSaude[] | null> {
  try {
    const equipe = await lerEquipeDaSaude(db, { tenantId, unidade: null, presidente: true }, agora);
    const naRescisao = equipe.sairam.length > 0 && prazosDasPessoasDisponivel();
    return avisosDaSaude(equipe, naRescisao ? { gerenteVe: await prazosParaEla(db, { tenantId, categoria: 'gerente' }) } : null);
  } catch (e) {
    logger.warn(`saúde e segurança: não li uma empresa nesta volta; os avisos abertos dela continuam como estão (${oErro(e)})`);
    return null;
  }
}
