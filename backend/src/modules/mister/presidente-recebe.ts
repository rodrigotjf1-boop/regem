import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import type { ModuloService } from '../modulo/modulo.service';
import { avisosLigados, regraQueVale, type RegraDoAviso, type TipoDeAviso } from './mister-avisos.regras';
import { ehAvisoObrigatorio } from './mister-travas';
import { pessoaVale } from './mister-vinculo.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

const linhas = (r: any): any[] => r?.rows ?? r ?? [];

type Modulos = ModuloService | null | undefined;

/** O Mister avisa nesta loja? Os avisos ligados no servidor, e o módulo na loja (sem loja, o padrão da empresa). */
export async function misterAvisa(modulos: Modulos, tenantId: string, lojaId: string | null): Promise<boolean> {
  return avisosLigados() && (!modulos || (await modulos.ativo(tenantId, lojaId, 'mister')));
}
/** A regra deste aviso que vale agora: a que a empresa salvou em Mister › Avisos e relatórios, ou a de fábrica. */
export async function regraDaEmpresa(db: DrizzleDB, tenantId: string, tipo: TipoDeAviso): Promise<RegraDoAviso> {
  const [salva] = linhas(await db.execute(sql`select ligado, destinos from mister_aviso_regra where tenant_id = ${tenantId}::uuid and tipo = ${tipo}`));
  return regraQueVale(tipo, (salva ?? null) as Partial<RegraDoAviso> | null);
}

/**
 * Alguém deste nível recebe este aviso pelo Mister agora? É a régua da entrega: os avisos ligados, o módulo na loja, a regra da empresa
 * com o nível no destino e alguém com o WhatsApp ligado (em pausa, só o obrigatório sai; o gerente, o da loja ou o sem loja). Serve para a
 * frase a quem mandou não prometer um aviso que não sai. O que não deu para ler, lança: quem chama decide o que dizer.
 */
async function recebe(nivel: 'presidente' | 'gerente', db: DrizzleDB, modulos: Modulos, tenantId: string, lojaId: string | null, tipo: TipoDeAviso): Promise<boolean> {
  if (!(await misterAvisa(modulos, tenantId, lojaId))) return false;
  const regra = await regraDaEmpresa(db, tenantId, tipo);
  return regra.ligado && regra.destinos.includes(nivel) && alguemNoWhatsapp(nivel, db, tenantId, lojaId, tipo);
}

/** Alguém deste nível tem o WhatsApp ligado ao Mister para receber este aviso? Não olha o módulo nem a regra da empresa: quem pergunta por uma loja usa os dois de baixo. */
export async function alguemNoWhatsapp(nivel: 'presidente' | 'gerente', db: DrizzleDB, tenantId: string, lojaId: string | null, tipo: TipoDeAviso): Promise<boolean> {
  const alguem = linhas(
    await db.execute(sql`
      select 1 from mister_vinculo g
        join colaborador c on c.id = g.colaborador_id and c.tenant_id = g.tenant_id
        left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
        left join perfil_acesso p on p.id = c.perfil_acesso_id and p.tenant_id = c.tenant_id
        join empresa emp on emp.id = g.tenant_id
       where g.tenant_id = ${tenantId}::uuid and g.ligado_em is not null and g.telefone is not null and (${ehAvisoObrigatorio(tipo)}::boolean or g.pausado_em is null)
         and coalesce(p.nivel, f.categoria::text) = ${nivel} and ${pessoaVale()}
         ${nivel === 'gerente' && lojaId ? sql`and (c.unidade_id is null or c.unidade_id = ${lojaId}::uuid)` : sql``}
       limit 1`),
  );
  return alguem.length > 0;
}

/** Algum presidente recebe este aviso agora? */
export const presidenteRecebe = (db: DrizzleDB, modulos: Modulos, tenantId: string, lojaId: string | null, tipo: TipoDeAviso): Promise<boolean> =>
  recebe('presidente', db, modulos, tenantId, lojaId, tipo);
/** Alguém da gerência desta loja recebe este aviso agora? */
export const gerenciaRecebe = (db: DrizzleDB, modulos: Modulos, tenantId: string, lojaId: string | null, tipo: TipoDeAviso): Promise<boolean> =>
  recebe('gerente', db, modulos, tenantId, lojaId, tipo);
