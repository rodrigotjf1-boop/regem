import { Logger } from '@nestjs/common';
import type { DrizzleDB } from '../../db/drizzle.module';
import { oErro } from '../regras-do-salao/salao.comum';
import type { SalaoDaEmpresa, SalaoParaAvisarService } from '../treino-equipe/salao-para-avisar.service';
import { comoEsta } from './mister-avisos-fiscal';
import type { Situacao } from './mister-avisos.regras';
import { avisoDoSalaoLigado, situacoesDoSalao, temAvisoNovoNoSalao, TIPOS_DO_SALAO, type TipoDoSalao } from './mister-avisos-salao';
import { DIAS_PARA_REABRIR } from './mister-canal-pausado';
import { avisosVistos, type VistoDaEmpresa } from './mister-fiscal-avisos.service';

// O SALÃO E OS TREINOS para a volta dos avisos (as regras estão em `mister-avisos-salao.ts`). Os fatos vêm do `SalaoParaAvisarService`, que não conhece o Mister. O que
// não deu para ler agora fica como está: não fecha nem lembra (V37).

const logger = new Logger('MisterAvisos');
/** Uma leitura mais velha que isto não serve para uma mensagem nova: alguém pode ter tirado a foto que faltava nesse meio tempo. */
const FRESCA_POR_MS = 5 * 60_000;

export async function situacoesDoSalaoNaVolta(
  db: DrizzleDB,
  salao: SalaoParaAvisarService | undefined,
  /** Destas empresas, as que deixam este aviso ligado em Avisos e relatórios. */
  comOAviso: (empresas: string[], tipo: TipoDoSalao) => Promise<ReadonlySet<string>>,
  soEmpresas: string[] | undefined,
  agora: Date,
): Promise<Situacao[]> {
  const daVez = TIPOS_DO_SALAO.filter(avisoDoSalaoLigado);
  if (!salao || !daVez.length) return []; // desligado: o que estava aberto fecha calado
  let vistos: VistoDaEmpresa[] | null = null;
  const comoEstao = (t?: string): Situacao[] => (vistos ?? []).filter((v) => v.aberto && (!t || v.tenantId === t)).map((v) => comoEsta(v.tenantId, v));
  try {
    vistos = await avisosVistos(db, TIPOS_DO_SALAO, soEmpresas);
    const lido = await salao.ler(soEmpresas?.length ? soEmpresas : null, agora);
    if (!lido) return [];
    const todas = [...lido.empresas, ...lido.naoLidas].map((e) => e.tenantId);
    const ligadas = new Map<TipoDoSalao, ReadonlySet<string>>();
    for (const t of daVez) ligadas.set(t, await comOAviso(todas, t));
    const situacoes: Situacao[] = [];
    for (const e of lido.empresas) {
      const tipos = new Set(daVez.filter((x) => ligadas.get(x)!.has(e.tenantId)));
      if (!tipos.size) continue;
      const agoraMesmo = await comLeituraDeAgora(salao, e, tipos, vistos, agora);
      situacoes.push(...(agoraMesmo ? situacoesDoSalao(agoraMesmo, tipos, vistos, agora, DIAS_PARA_REABRIR) : comoEstao(e.tenantId)));
    }
    return [...situacoes, ...lido.naoLidas.flatMap((e) => comoEstao(e.tenantId))];
  } catch (e) {
    // O banco sem a 649 ou a 663 ainda. Coluna que falta não é isso: seria defeito daqui, e fica no log.
    if (((e as any)?.code ?? (e as any)?.cause?.code) === '42P01') return [];
    logger.warn(`o salão e os treinos: não li nesta volta: ${oErro(e)}`);
    return comoEstao();
  }
}

async function comLeituraDeAgora(salao: SalaoParaAvisarService, e: SalaoDaEmpresa, tipos: ReadonlySet<TipoDoSalao>, vistos: readonly VistoDaEmpresa[], agora: Date): Promise<SalaoDaEmpresa | null> {
  const fresca = Math.abs(agora.getTime() - e.lidaEm) < FRESCA_POR_MS;
  return fresca || !temAvisoNovoNoSalao(situacoesDoSalao(e, tipos, vistos, agora, DIAS_PARA_REABRIR), vistos) ? e : salao.reler(e.tenantId, agora);
}
