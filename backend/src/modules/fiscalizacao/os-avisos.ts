import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import { AVISO_DA_VISITA } from '../mister/mister-avisos-fiscalizacao';
import { avisosLigados, regraQueVale, type RegraDoAviso, type TipoDeAviso } from '../mister/mister-avisos.regras';
import { ehAvisoObrigatorio } from '../mister/mister-travas';
import { alguemNoWhatsapp } from '../mister/presidente-recebe';
import type { ModuloService } from '../modulo/modulo.service';
import { ehDaLei } from '../vencimentos/vencimentos.regras';
import { linhas } from './fiscalizacao.comum';

// OS DOIS AVISOS QUE OS AJUSTES MOSTRAM, como estão agora. Eles se ligam e desligam em Mister › Avisos e relatórios, junto dos outros: a tela daqui só diz se saem, pela mesma
// régua de quem entrega.

/**
 * `sempre`: é obrigatório, e ninguém desliga. `em_parte`: o Mister está desligado em alguma loja. `nao_chega`: está ligado e nenhum presidente recebe (falta o módulo, o
 * WhatsApp dele, ou ele pausou os avisos). `desligado`: a empresa desligou.
 */
export type ComoEstaOAviso = 'sempre' | 'ligado' | 'em_parte' | 'nao_chega' | 'desligado';
export interface OsAvisos {
  /** Quando o fiscal chega à loja. */
  chegada: ComoEstaOAviso;
  /** O último dia seguro do papel dele: é o aviso de Vencimentos. */
  diaSeguro: ComoEstaOAviso;
}

const DO_AUTO: TipoDeAviso = ehDaLei('auto_infracao') ? 'vencimento_da_lei' : 'vencimento_dia_seguro';

export async function comoEstaoOsAvisos(db: DrizzleDB, modulos: ModuloService, tenantId: string, lojaIds: readonly string[]): Promise<OsAvisos> {
  const ativo = avisosLigados() ? await modulos.ativoNasLojas(tenantId, [...lojaIds], 'mister') : null;
  const comMister = lojaIds.filter((id) => ativo?.get(id) === true).length;
  const salvas = linhas(await db.execute(sql`select tipo, ligado, destinos from mister_aviso_regra where tenant_id = ${tenantId}::uuid and tipo in (${AVISO_DA_VISITA}, ${DO_AUTO})`));
  const como = async (tipo: TipoDeAviso): Promise<ComoEstaOAviso> => {
    // Os destinos não mudam a resposta: o papel que só o presidente vê vai a ele também quando a empresa marcou só o gerente.
    if (!regraQueVale(tipo, (salvas.find((s) => s.tipo === tipo) ?? null) as Partial<RegraDoAviso> | null).ligado) return 'desligado';
    if (!comMister || !(await alguemNoWhatsapp('presidente', db, tenantId, null, tipo))) return 'nao_chega';
    if (comMister < lojaIds.length) return 'em_parte';
    return ehAvisoObrigatorio(tipo) ? 'sempre' : 'ligado';
  };
  return { chegada: await como(AVISO_DA_VISITA), diaSeguro: await como(DO_AUTO) };
}
