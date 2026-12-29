import { Injectable, Logger, Optional } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO } from '../../common/data';
import { AGENTE_DAS_FOTOS } from '../agentes/agentes.regras';
import { AgentesService } from '../agentes/agentes.service';
import { GraphFotoService } from '../graph/graph-foto.service';
import { MidiaService, type UploadedFileLike } from '../midia/midia.service';
import { exigirDisponivel, exigirQueCuideDosRecolhidos } from './alimentos.comum';
import { loteDaFoto } from './lote-da-foto';
import { RecolhidosService } from './recolhidos.service';

/** Fotos de lote por empresa e por dia. Quem limita o gasto de verdade é a franquia do mês no DMS Graph; isto segura uma tela em laço. */
export const LEITURAS_DO_LOTE_POR_DIA = 60;

export interface LoteLido {
  /** O endereço da foto guardada: volta no "Guardar". */
  fotoRef: string;
  /** O que a leitura achou. Quem confirma, com a embalagem na mão, é a pessoa. */
  lote: string | null;
  texto: string;
}

/**
 * A FOTO DO LOTE (SA-10): ela é guardada, a leitura PROPÕE o código, e a pessoa confere. Quem lê é o DMS Graph, o mesmo das fotos do visor.
 * Sem a ligação com ele, no teto do dia ou com o leitor de fotos parado, a foto fica guardada do mesmo jeito e a pessoa escreve o lote.
 */
@Injectable()
export class LoteDaFotoService {
  private readonly log = new Logger(LoteDaFotoService.name);
  /** Quem espera é uma pessoa com o pote na mão. */
  prazoMs = 10_000;
  private readonly hoje = new Map<string, { dia: string; lidas: number }>();

  constructor(
    private readonly recolhidos: RecolhidosService,
    private readonly midia: MidiaService,
    @Optional() private readonly graph?: GraphFotoService,
    @Optional() private readonly agentes?: AgentesService,
  ) {}

  async ler(u: AuthUser, unidade: string | null, recolhidoId: string, foto: UploadedFileLike | undefined): Promise<LoteLido> {
    exigirDisponivel();
    exigirQueCuideDosRecolhidos(u);
    const { loja } = await this.recolhidos.abrir(u, unidade, recolhidoId); // de outra loja, a foto nem sobe
    const { url, mime } = await this.midia.upload(u.tenantId, foto);
    const lote = await this.propor(u.tenantId, loja.id, foto!.buffer, mime);
    return { fotoRef: url, lote, texto: lote ? `Li ${lote}. Confira na embalagem e compare com a resolução.` : 'A foto ficou guardada. Escreva o lote que está na embalagem.' };
  }

  private async propor(tenantId: string, unidadeId: string, buffer: Buffer, mime: string): Promise<string | null> {
    const { graph, agentes } = this;
    const ligacao = graph ? await graph.ligacaoParaFoto(tenantId) : null;
    if (!graph || !ligacao) return null;
    const onde = { tenantId, unidadeId };
    if ((await agentes?.parado(AGENTE_DAS_FOTOS, onde)) || !this.cabeMaisUma(tenantId)) return null;
    const ler = () => graph.analisar(tenantId, ligacao, { buffer, mime }, this.prazoMs, loteDaFoto, { prefixoDaChave: 'regem-graph-lote' });
    return (agentes ? await agentes.emNome(AGENTE_DAS_FOTOS, onde, ler) : await ler())?.lote ?? null;
  }

  /** O teto vem antes do gasto: a foto que passa dele nem sai daqui. */
  private cabeMaisUma(tenantId: string): boolean {
    const dia = hojeISO();
    const c = this.hoje.get(tenantId);
    const lidas = c?.dia === dia ? c.lidas : 0;
    if (lidas >= LEITURAS_DO_LOTE_POR_DIA) {
      this.log.warn(`foto do lote: a empresa ${tenantId} chegou às ${LEITURAS_DO_LOTE_POR_DIA} leituras de hoje; as próximas só guardam a foto`);
      return false;
    }
    this.hoje.set(tenantId, { dia, lidas: lidas + 1 });
    return true;
  }
}
