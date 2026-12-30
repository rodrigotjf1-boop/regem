import { Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import { listaPg, semTabela } from '../contas-a-pagar/contas.comum';
import { lerPapeisDoCaso } from '../pacote-contador/pacote-avulso.service';
import { prazosDasPessoasDisponivel, prazosParaEla } from '../prazos-pessoas/prazos-pessoas.comum';
import { lerCasos } from '../saude-trabalho/acidentes.leitura';
import { avisoDoAcidente } from '../saude-trabalho/aviso-do-acidente';
import { avisosDaLoja } from '../saude-trabalho/avisos-da-loja';
import { avisosDaSaude, comATarefa, porUrgencia, type AvisoDaSaude } from '../saude-trabalho/avisos-da-saude';
import { lerLojasDoAviso } from '../saude-trabalho/loja.leitura';
import { linhas, oErro, saudeESegurancaDisponivel } from '../saude-trabalho/saude-trabalho.comum';
import { lerAjustes, lerEquipeDaSaude, type EquipeDaSaude } from '../saude-trabalho/saude-trabalho.leitura';
import { lerTarefasSemTreino } from '../saude-trabalho/tarefa-da-maquina';
import { naHoraDeAvisar, situacaoDaSaude, situacaoDoAcidente, type TipoDaSaude } from './mister-avisos-saude';
import type { Situacao } from './mister-avisos.regras';
import { DIAS_PARA_REABRIR } from './mister-canal-pausado';

// AS SITUAÇÕES DA SAÚDE E SEGURANÇA para a volta dos avisos (SS1 a SS3; as regras estão em `mister-avisos-saude.ts`). A equipe e as lojas são
// as mesmas leituras da tela, menos de vinte consultas por empresa. A volta é a cada minuto, e as datas mudam uma vez por dia: cada empresa
// que ligou o aviso é lida a cada cinco minutos, e o que ela tinha a avisar fica na memória. O acidente não espera: só as empresas com um caso
// sem o número são lidas, e a cada volta.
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
  let empresas: EmpresaComOAviso[];
  try {
    empresas = await comOAvisoLigado(db, so);
  } catch (e) {
    if (semTabela(e)) return []; // o banco sem a 632 ainda
    logger.warn(`saúde e segurança: não consegui ler; os avisos abertos continuam como estão (${oErro(e)})`);
    return osAbertos(db, so, 'saude_lembrete');
  }
  if (!empresas.length) return [];
  const vistos = await osVistos(db, empresas.map((x) => x.id), agora);

  // A leitura de antes das 9h não serve para mandar às 9h: uma data anotada nesse meio tempo sairia mesmo assim.
  const velha = (id: string): boolean => {
    const m = memoria.get(id);
    return !m || agora.getTime() - m.em.getTime() >= RELER_EM_MS || (m.avisos ?? []).some((a) => naHoraDeAvisar(agora, a.fuso) && !naHoraDeAvisar(m.em, a.fuso));
  };
  const lidaEm = (id: string): number => memoria.get(id)?.em.getTime() ?? 0;
  const vencidas = empresas.map((x) => x.id).filter(velha).sort((a, b) => lidaEm(a) - lidaEm(b));
  for (const id of vencidas.slice(0, EMPRESAS_POR_VOLTA)) memoria.set(id, { em: agora, avisos: await daEmpresa(db, id, agora) });

  return empresas.flatMap(({ id, variasLojas }) => {
    const dela = vistos.filter((x) => x.s.tenantId === id);
    const avisos = velha(id) ? null : memoria.get(id)!.avisos;
    if (!avisos) return dela.filter((x) => x.aberto).map((x) => x.s);
    return avisos.flatMap((a) => {
      const antes = dela.find((x) => x.s.chave === a.chave);
      return situacaoDaSaude(id, a, antes && { dados: antes.s.dados, aberto: antes.aberto }, agora, variasLojas) ?? [];
    });
  });
}

/** O prazo de comunicar cada acidente que ainda não tem o número. */
export async function situacoesDosAcidentes(db: DrizzleDB, so: SoEmpresas, agora: Date): Promise<Situacao[]> {
  if (!saudeESegurancaDisponivel()) return [];
  let empresas: EmpresaComOAviso[];
  try {
    empresas = linhas(
      await db.execute(sql`
        select emp.id::text as id, ${VARIAS_LOJAS} as "variasLojas"
          from empresa emp
         where emp.deleted_at is null and emp.id in (select x.tenant_id from sst_acidente x where x.numero is null and x.desfeito_em is null) ${so('emp.id')} order by 1`),
    ) as EmpresaComOAviso[];
  } catch (e) {
    if (semTabela(e)) return []; // o banco sem a 642 ainda
    logger.warn(`acidentes: não consegui ler; os avisos abertos continuam como estão (${oErro(e)})`);
    return osAbertos(db, so, 'saude_acidente');
  }
  if (!empresas.length) return [];
  const abertos = await osAbertos(db, so, 'saude_acidente');
  const fora: Situacao[] = [];
  for (const { id, variasLojas } of empresas) {
    const dela = abertos.filter((s) => s.tenantId === id);
    try {
      const { gerenteVeAcidentes } = await lerAjustes(db, id);
      const casos = await lerCasos(db, { doCaso: lerPapeisDoCaso }, { tenantId: id, unidade: null, presidente: true }, agora, { abertos: true });
      fora.push(...casos.map((x) => situacaoDoAcidente(id, avisoDoAcidente(x, gerenteVeAcidentes, agora), dela.find((s) => s.chave === x.id), agora, variasLojas)));
    } catch (e) {
      logger.warn(`acidentes: não li uma empresa nesta volta; os avisos abertos dela continuam como estão (${oErro(e)})`);
      fora.push(...dela);
    }
  }
  return fora;
}

/** `variasLojas`: quem é da gerência e não tem loja não vê a equipe, nem os casos, de nenhuma. */
interface EmpresaComOAviso {
  id: string;
  variasLojas: boolean;
}
const VARIAS_LOJAS = sql`(select count(*) from unidade un where un.tenant_id = emp.id and un.deleted_at is null) > 1`;
async function comOAvisoLigado(db: DrizzleDB, so: SoEmpresas): Promise<EmpresaComOAviso[]> {
  const lidas = await db.execute(sql`
    select emp.id::text as id, ${VARIAS_LOJAS} as "variasLojas" from sst_ajuste aj join empresa emp on emp.id = aj.tenant_id and emp.deleted_at is null
     where aj.lembrar ${so('aj.tenant_id')} order by 1`);
  return linhas(lidas) as EmpresaComOAviso[];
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

/** O aviso na forma em que a volta o renova: devolvido assim, ele não muda. */
const COMO_ESTA = sql`tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, titulo, detalhe, coalesce(dados, '{}'::jsonb) - 'marcoAnterior' - 'cientes' as dados`;
async function osAbertos(db: DrizzleDB, so: SoEmpresas, tipo: TipoDaSaude): Promise<Situacao[]> {
  const lidos = await db.execute(sql`select ${COMO_ESTA} from mister_aviso where situacao = 'aberto' and tipo = ${tipo} ${so('tenant_id')}`);
  return linhas(lidos) as Situacao[];
}
/** Os lembretes abertos destas empresas e os que fecharam há pouco, que a volta reabre em vez de abrir outro (`reabrirCalados`). */
async function osVistos(db: DrizzleDB, empresas: readonly string[], agora: Date): Promise<Array<{ s: Situacao; aberto: boolean }>> {
  const desde = new Date(agora.getTime() - DIAS_PARA_REABRIR * 86_400_000).toISOString();
  const lidos = await db.execute(sql`
    select ${COMO_ESTA}, situacao = 'aberto' as aberto from mister_aviso
     where tenant_id = any(${listaPg(empresas)}::uuid[]) and tipo = 'saude_lembrete'
       and (situacao = 'aberto' or (aberto_em > ${desde}::timestamptz and dados ->> 'respondidoEm' is null))
     order by situacao = 'aberto' desc, aberto_em desc`);
  return linhas(lidos).map(({ aberto, ...s }) => ({ s: s as Situacao, aberto }));
}

/** A máquina que alguém usou sem o treino pode ter outra tarefa esperando hoje. Só se lê quando há um aviso desses. */
async function comAsTarefas(db: DrizzleDB, tenantId: string, { lojas }: EquipeDaSaude, avisos: AvisoDaSaude[], agora: Date): Promise<AvisoDaSaude[]> {
  const quais = [...new Set(avisos.flatMap((a) => (a.de === 'usou' && a.unidadeId ? [a.unidadeId] : [])))];
  if (!quais.length) return avisos;
  const tarefas = await lerTarefasSemTreino(db, tenantId, quais.map((id) => ({ id, nome: lojas.de(id).nome, hoje: lojas.de(id).hoje })), agora);
  return avisos.map((a) => (a.de === 'usou' ? comATarefa(a, tarefas) : a));
}

/** O que esta empresa tem a avisar agora. Nulo: não deu para ler. */
async function daEmpresa(db: DrizzleDB, tenantId: string, agora: Date): Promise<AvisoDaSaude[] | null> {
  try {
    const equipe = await lerEquipeDaSaude(db, { tenantId, unidade: null, presidente: true }, agora);
    if (!equipe.ajustes.lembrar) return [];
    const naRescisao = equipe.sairam.length > 0 && prazosDasPessoasDisponivel();
    const daEquipe = avisosDaSaude(equipe, naRescisao ? { gerenteVe: await prazosParaEla(db, { tenantId, categoria: 'gerente' }) } : null);
    const lojas = await lerLojasDoAviso(db, tenantId, equipe);
    return [...(await comAsTarefas(db, tenantId, equipe, daEquipe, agora)), ...lojas.flatMap(avisosDaLoja)].sort(porUrgencia);
  } catch (e) {
    logger.warn(`saúde e segurança: não li uma empresa nesta volta; os avisos abertos dela continuam como estão (${oErro(e)})`);
    return null;
  }
}
