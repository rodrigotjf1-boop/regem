import { Injectable, Logger, Optional } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { hojeISO } from '../../../common/data';
import { tipoPelosBytes } from '../../admissao/arquivo-da-admissao';
import { AGENTE_DAS_FOTOS } from '../../agentes/agentes.regras';
import { AgentesService } from '../../agentes/agentes.service';
import { GraphFotoService } from '../../graph/graph-foto.service';
import type { UploadedFileLike } from '../../midia/midia.service';
import { recusa } from '../lucro.comum';
import { numeroDoRelogio } from '../relogio-da-agua';
import { lerDaFoto } from './numero-do-relogio';
import { RelogioService } from './relogio.service';

/** Fotos do relógio por empresa e por dia. Quem limita o gasto de verdade é a franquia do mês no DMS Graph; isto segura uma tela em laço. */
export const LEITURAS_DO_RELOGIO_POR_DIA = 40;

export type MotivoDaFoto = 'lida' | 'sem_numero' | 'sem_leitura' | 'demorou';
export interface FotoLida {
  /** "1.284,60": o que a tela propõe. Nulo: a pessoa escreve. */
  numero: string | null;
  motivo: MotivoDaFoto;
  texto: string;
}
const SEM_O_NUMERO: Readonly<Record<Exclude<MotivoDaFoto, 'lida'>, string>> = {
  sem_numero: 'Não deu para ter certeza do número nesta foto. Escreva o que está no relógio.',
  sem_leitura: 'Não consegui ler a foto agora. Escreva o que está no relógio.',
  demorou: 'A leitura demorou demais. Escreva o que está no relógio.',
};

/**
 * A FOTO DO RELÓGIO DA ÁGUA (LP-13), pelo mesmo caminho da foto do visor da cozinha: quem lê é o DMS Graph, a leitura só PROPÕE o número, e a
 * pessoa confere. A foto NÃO fica guardada em lugar nenhum. Sem a ligação com o Graph, no teto do dia ou com o leitor de fotos parado, a pessoa
 * escreve o número: a medida nunca depende da leitura.
 */
@Injectable()
export class RelogioFotoService {
  private readonly log = new Logger(RelogioFotoService.name);
  prazoMs = 10_000;
  private readonly hoje = new Map<string, { dia: string; lidas: number }>();

  constructor(
    private readonly relogio: RelogioService,
    @Optional() private readonly graph?: GraphFotoService,
    @Optional() private readonly agentes?: AgentesService,
  ) {}

  async ler(u: AuthUser, unidade: string | null, id: string, foto: UploadedFileLike | undefined): Promise<FotoLida> {
    const { loja } = await this.relogio.aberto(u, unidade, id);
    // O tipo sai dos bytes, nunca do que o navegador diz (V127).
    const mime = tipoPelosBytes(foto?.buffer);
    if (!foto || !mime || mime === 'application/pdf') throw recusa('Mande a foto do relógio em JPG, PNG ou WebP.', 'FOTO_INVALIDA');
    const { centesimos, motivo } = await this.pelaLeitura(u.tenantId, loja.id, foto.buffer, mime);
    const numero = centesimos === null ? null : numeroDoRelogio(centesimos);
    return { numero, motivo, texto: numero ? `Li ${numero}. É isso?` : SEM_O_NUMERO[motivo === 'lida' ? 'sem_numero' : motivo] };
  }

  private async pelaLeitura(tenantId: string, unidadeId: string, buffer: Buffer, mime: string): Promise<{ centesimos: number | null; motivo: MotivoDaFoto }> {
    const nada = { centesimos: null, motivo: 'sem_leitura' as const };
    const { graph, agentes } = this;
    const ligacao = graph ? await graph.ligacaoParaFoto(tenantId) : null;
    if (!graph || !ligacao) return nada;
    const onde = { tenantId, unidadeId };
    if ((await agentes?.parado(AGENTE_DAS_FOTOS, onde)) || !this.cabeMaisUma(tenantId)) return nada;
    let motivo: string | null = null;
    const ler = () => graph.analisar(tenantId, ligacao, { buffer, mime }, this.prazoMs, lerDaFoto, { prefixoDaChave: 'regem-graph-relogio', aoFalhar: (m) => (motivo = m) });
    const lida = agentes ? await agentes.emNome(AGENTE_DAS_FOTOS, onde, ler) : await ler();
    if (!lida) return { centesimos: null, motivo: motivo === 'demora' ? 'demorou' : 'sem_leitura' };
    return { centesimos: lida.centesimos, motivo: lida.centesimos === null ? 'sem_numero' : 'lida' };
  }

  /** O teto vem antes do gasto: a foto que passa dele nem sai daqui (V129). */
  private cabeMaisUma(tenantId: string): boolean {
    const dia = hojeISO();
    const c = this.hoje.get(tenantId);
    if (c?.dia === dia && c.lidas >= LEITURAS_DO_RELOGIO_POR_DIA) {
      this.log.warn(`foto do relógio: a empresa ${tenantId} chegou às ${LEITURAS_DO_RELOGIO_POR_DIA} leituras de hoje; nas próximas a pessoa escreve o número`);
      return false;
    }
    this.hoje.set(tenantId, { dia, lidas: (c?.dia === dia ? c.lidas : 0) + 1 });
    return true;
  }
}
