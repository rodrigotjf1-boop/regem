import { Logger } from '@nestjs/common';
import { caixa90DiasLigado } from '../../common/caixa-90-dias';
import type { DrizzleDB } from '../../db/drizzle.module';
import type { CaixaDaEmpresa, CaixaParaAvisarService } from '../caixa-90-dias/caixa-para-avisar.service';
import { semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { situacoesDoCaixa, temMensagemNova, TIPOS_DO_CAIXA, type QuemFalaDoCaixa } from './mister-avisos-caixa';
import { comoEsta } from './mister-avisos-fiscal';
import type { Situacao } from './mister-avisos.regras';
import { DIAS_PARA_REABRIR } from './mister-canal-pausado';
import { avisosVistos, semTabela, type VistoDaEmpresa } from './mister-fiscal-avisos.service';

// O CAIXA DOS PRÓXIMOS DIAS para a volta dos avisos (as regras estão em `mister-avisos-caixa.ts`). Os fatos vêm do `CaixaParaAvisarService`, que
// não conhece o Mister. O que não deu para ler agora fica como está: não fecha nem lembra (V37).

const logger = new Logger('MisterAvisos');
/** Uma leitura mais velha que isto não serve para uma mensagem nova: a conta pode ter sido paga nesse meio tempo. */
const FRESCA_POR_MS = 5 * 60_000;

const SO_A_AGENDA: QuemFalaDoCaixa = () => 'agenda';

export async function situacoesDoCaixaNaVolta(
  db: DrizzleDB,
  caixa: CaixaParaAvisarService | undefined,
  /** Destas empresas, as que deixam este aviso ligado em Avisos e relatórios. */
  comOAviso: (empresas: string[]) => Promise<ReadonlySet<string>>,
  soEmpresas: string[] | undefined,
  agora: Date,
): Promise<{ situacoes: Situacao[]; quemFala: QuemFalaDoCaixa }> {
  if (!caixa || !caixa90DiasLigado()) return { situacoes: [], quemFala: SO_A_AGENDA }; // desligado: o que estava aberto fecha calado
  let vistos: VistoDaEmpresa[] | null = null;
  const comoEstao = (t?: string): Situacao[] => (vistos ?? []).filter((v) => v.aberto && (!t || v.tenantId === t)).map((v) => comoEsta(v.tenantId, v));
  try {
    vistos = await avisosVistos(db, TIPOS_DO_CAIXA, soEmpresas);
    const lido = await caixa.ler(soEmpresas?.length ? soEmpresas : null, agora);
    if (!lido) return { situacoes: [], quemFala: SO_A_AGENDA };
    const ligadas = await comOAviso([...lido.empresas.map((e) => e.tenantId), ...lido.naoLidas]);
    const naoLidas = new Set(lido.naoLidas.filter((t) => ligadas.has(t)));
    const falam = new Set<string>();
    const situacoes: Situacao[] = [];
    for (const e of lido.empresas.filter((x) => ligadas.has(x.tenantId))) {
      const agoraMesmo = await comLeituraDeAgora(caixa, e, vistos, agora);
      if (!agoraMesmo) naoLidas.add(e.tenantId);
      else {
        if (agoraMesmo.conta) falam.add(e.tenantId);
        situacoes.push(...situacoesDoCaixa(agoraMesmo, vistos, agora, DIAS_PARA_REABRIR));
      }
    }
    for (const t of naoLidas) situacoes.push(...comoEstao(t));
    return { situacoes, quemFala: (t) => (falam.has(t) ? 'caixa' : naoLidas.has(t) ? 'nao_sei' : 'agenda') };
  } catch (e) {
    if (semTabela(e)) return { situacoes: [], quemFala: SO_A_AGENDA }; // o banco sem a 648 ainda
    logger.warn(`o caixa dos próximos dias: não li nesta volta — ${semOsDados(e)}`);
    return { situacoes: comoEstao(), quemFala: () => 'nao_sei' };
  }
}

async function comLeituraDeAgora(caixa: CaixaParaAvisarService, e: CaixaDaEmpresa, vistos: readonly VistoDaEmpresa[], agora: Date): Promise<CaixaDaEmpresa | null> {
  const fresca = Math.abs(agora.getTime() - e.lidaEm) < FRESCA_POR_MS;
  return fresca || !temMensagemNova(situacoesDoCaixa(e, vistos, agora, DIAS_PARA_REABRIR), vistos) ? e : caixa.reler(e.tenantId, agora);
}
