import { Logger } from '@nestjs/common';
import { contratosDaLojaLigado } from '../../common/contratos-da-loja';
import type { DrizzleDB } from '../../db/drizzle.module';
import { emUmaLinha } from '../contratos-da-loja/contratos.comum';
import type { ContratosDaEmpresa, ContratosParaAvisarService } from '../contratos-da-loja/contratos-para-avisar.service';
import { situacoesDosContratos, temContratoNovo, TIPOS_DOS_CONTRATOS, type FalamPeloContrato, type TipoDosContratos } from './mister-avisos-contratos';
import { comoEsta } from './mister-avisos-fiscal';
import type { Situacao } from './mister-avisos.regras';
import { DIAS_PARA_REABRIR } from './mister-canal-pausado';
import { avisosVistos, type VistoDaEmpresa } from './mister-fiscal-avisos.service';

// OS CONTRATOS DA LOJA para a volta dos avisos (as regras estão em `mister-avisos-contratos.ts`). Os fatos vêm do `ContratosParaAvisarService`, que não
// conhece o Mister. O que não deu para ler agora fica como está: não fecha nem lembra (V37).

const logger = new Logger('MisterAvisos');
/** Uma leitura mais velha que isto não serve para uma mensagem nova: a data pode ter sido corrigida nesse meio tempo. */
const FRESCA_POR_MS = 5 * 60_000;
const NENHUM: FalamPeloContrato = new Set();

export async function situacoesDosContratosNaVolta(
  db: DrizzleDB,
  contratos: ContratosParaAvisarService | undefined,
  /** Destas empresas, as que deixam este aviso ligado em Avisos e relatórios. */
  comOAviso: (empresas: string[], tipo: TipoDosContratos) => Promise<ReadonlySet<string>>,
  soEmpresas: string[] | undefined,
  agora: Date,
): Promise<{ situacoes: Situacao[]; falam: FalamPeloContrato }> {
  if (!contratos || !contratosDaLojaLigado()) return { situacoes: [], falam: NENHUM }; // desligado: o que estava aberto fecha calado
  let vistos: VistoDaEmpresa[] | null = null;
  const comoEstao = (t?: string): Situacao[] => (vistos ?? []).filter((v) => v.aberto && (!t || v.tenantId === t)).map((v) => comoEsta(v.tenantId, v));
  try {
    vistos = await avisosVistos(db, TIPOS_DOS_CONTRATOS, soEmpresas);
    const lido = await contratos.ler(soEmpresas?.length ? soEmpresas : null, agora);
    if (!lido) return { situacoes: [], falam: NENHUM };
    const todas = [...lido.empresas, ...lido.naoLidas].map((e) => e.tenantId);
    const ligadas = new Map<TipoDosContratos, ReadonlySet<string>>();
    for (const t of TIPOS_DOS_CONTRATOS) ligadas.set(t, await comOAviso(todas, t));
    const tiposDe = (t: string): Set<TipoDosContratos> => new Set(TIPOS_DOS_CONTRATOS.filter((x) => ligadas.get(x)!.has(t)));
    const situacoes: Situacao[] = [];
    const falam = new Set<string>();
    for (const e of lido.empresas) {
      const tipos = tiposDe(e.tenantId);
      if (!tipos.size) continue;
      const agoraMesmo = await comLeituraDeAgora(contratos, e, tipos, vistos, agora);
      situacoes.push(...(agoraMesmo ? situacoesDosContratos(agoraMesmo, tipos, vistos, agora, DIAS_PARA_REABRIR) : comoEstao(e.tenantId)));
      // Quem desligou um destes avisos não perde o do papel junto: só com o daqui ligado é que o de lá se cala.
      for (const p of (agoraMesmo ?? e).papeis) if (tipos.has(p.tipo)) falam.add(p.id);
    }
    for (const { tenantId, papeis } of lido.naoLidas) {
      situacoes.push(...comoEstao(tenantId));
      const tipos = tiposDe(tenantId);
      for (const p of papeis) if (tipos.has(p.tipo)) falam.add(p.id);
    }
    return { situacoes, falam };
  } catch (e) {
    // O banco sem a 660 ainda. Coluna que falta não é isso: seria defeito daqui, e fica no log.
    if (['42P01'].includes((e as any)?.code ?? (e as any)?.cause?.code)) return { situacoes: [], falam: NENHUM };
    logger.warn(`os contratos da loja: não li nesta volta — ${emUmaLinha(e)}`);
    return { situacoes: comoEstao(), falam: NENHUM };
  }
}

async function comLeituraDeAgora(
  contratos: ContratosParaAvisarService, e: ContratosDaEmpresa, tipos: ReadonlySet<TipoDosContratos>, vistos: readonly VistoDaEmpresa[], agora: Date,
): Promise<ContratosDaEmpresa | null> {
  const fresca = Math.abs(agora.getTime() - e.lidaEm) < FRESCA_POR_MS;
  return fresca || !temContratoNovo(situacoesDosContratos(e, tipos, vistos, agora, DIAS_PARA_REABRIR), vistos) ? e : contratos.reler(e.tenantId, agora);
}
