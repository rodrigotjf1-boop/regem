import { Logger } from '@nestjs/common';
import { vagasEmOrdem } from '../../common/vagas-em-ordem';
import type { DrizzleDB } from '../../db/drizzle.module';
import { semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import type { ModuloService } from '../modulo/modulo.service';
import { vagasParaAvisar } from '../vagas-em-ordem/vagas-para-avisar';
import { comoEsta } from './mister-avisos-fiscal';
import { situacoesDasVagas, TIPOS_DAS_VAGAS } from './mister-avisos-vagas';
import type { Situacao } from './mister-avisos.regras';
import { avisosVistos, semTabela, type VistoDaEmpresa } from './mister-fiscal-avisos.service';

// OS AVISOS DAS VAGAS para a volta (as regras em `mister-avisos-vagas.ts`). Só das empresas com vaga aberta e alguém ligado ao Mister. A empresa que não deu para
// ler agora fica com os avisos como estão: não fecham nem lembram (V37).

const logger = new Logger('MisterAvisos');

export async function situacoesDasVagasNaVolta(db: DrizzleDB, modulos: Pick<ModuloService, 'ativoNasLojas'>, soEmpresas: string[] | undefined, agora: Date): Promise<Situacao[]> {
  if (!vagasEmOrdem()) return []; // desligada: o que estava aberto fecha calado
  let vistos: VistoDaEmpresa[] = [];
  const comoEstavam = (empresas: readonly string[] | null): Situacao[] => vistos.filter((v) => v.aberto && (!empresas || empresas.includes(v.tenantId))).map((v) => comoEsta(v.tenantId, v));
  try {
    vistos = await avisosVistos(db, TIPOS_DAS_VAGAS, soEmpresas);
    const { fatos, naoLidas } = await vagasParaAvisar(db, (tenantId, lojas, modulo) => modulos.ativoNasLojas(tenantId, lojas, modulo), soEmpresas?.length ? soEmpresas : null, agora, (tenantId, e) =>
      logger.warn(`as vagas em ordem da empresa ${tenantId.slice(0, 8)}: não li nesta volta — ${semOsDados(e)}`),
    );
    return [...situacoesDasVagas(fatos, vistos, agora), ...comoEstavam(naoLidas)];
  } catch (e) {
    if (semTabela(e)) return []; // o banco sem a 664 ainda
    logger.warn(`as vagas em ordem: não li nesta volta — ${semOsDados(e)}`);
    return comoEstavam(null);
  }
}
