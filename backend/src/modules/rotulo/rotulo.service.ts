import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { FormData } from 'undici';
import { hojeISO } from '../../common/data';
import { ehServidorLocal } from '../../common/modo';
import { tipoPelosBytes } from '../admissao/arquivo-da-admissao';
import { AGENTE_DAS_FOTOS } from '../agentes/agentes.regras';
import { AgentesService } from '../agentes/agentes.service';
import { chamarANuvem, type Transporte } from '../edge/chamada-a-nuvem';
import { GraphFotoService } from '../graph/graph-foto.service';
import type { UploadedFileLike } from '../midia/midia.service';
import { CABECALHO_EMPRESA_DA_LOJA } from '../whatsapp/whatsapp-da-loja.controller';
import { type AvisosDoRotulo, avisosDoRotulo, propostaRecebida, temAviso, textosDaFoto } from './avisos-do-rotulo';

/** Fotos de rótulo por empresa e por dia. Quem limita o gasto de verdade é a franquia do mês no DMS Graph; isto segura uma tela em laço. */
export const LEITURAS_DO_ROTULO_POR_DIA = 150;

/** Por que a foto não trouxe uma proposta, com o que a pessoa faz. Nenhum destes textos diz o que o alimento tem ou não tem. */
const SEM_PROPOSTA = {
  sem_aviso: 'Não achei o aviso do rótulo nesta foto. Tire outra mais de perto, ou marque com o rótulo na mão.',
  demorou: 'A leitura demorou. Mande a foto de novo, ou marque com o rótulo na mão.',
  sem_leitura: 'A foto não foi lida agora. Marque com o rótulo na mão.',
} as const;

export interface LeituraDoRotulo {
  /** O que o rótulo dizia. É uma proposta: nada é gravado aqui. */
  lido: AvisosDoRotulo | null;
  motivo: 'lida' | keyof typeof SEM_PROPOSTA;
}
const SEM_LEITURA: LeituraDoRotulo = { lido: null, motivo: 'sem_leitura' };
const ehMotivo = (v: unknown): v is keyof typeof SEM_PROPOSTA => typeof v === 'string' && Object.prototype.hasOwnProperty.call(SEM_PROPOSTA, v);
const textoDaLeitura = (l: LeituraDoRotulo): string => (l.motivo === 'lida' ? 'Li o rótulo. Confira com ele na mão antes de guardar.' : SEM_PROPOSTA[l.motivo]);

/**
 * A FOTO DO RÓTULO (SA-8): a leitura propõe, e só vale depois que uma pessoa confere. Quem lê é o DMS Graph, só na nuvem; o servidor da
 * loja manda a foto para lá e espera uns segundos. Sem nuvem, sem a ligação com o Graph, no teto do dia ou com o leitor de fotos parado, a
 * pessoa marca à mão, como sempre. A foto não fica guardada em lugar nenhum: o que se guarda é a conferência.
 */
@Injectable()
export class RotuloService {
  private readonly log = new Logger(RotuloService.name);
  /** Quem espera é uma pessoa com a embalagem na mão. O da loja cobre a ida, a leitura e a volta. */
  prazos = { graphMs: 10_000, nuvemMs: 14_000 };
  /** Quem leva a foto à nuvem (as specs trocam). */
  protected transporteDaNuvem?: Transporte;
  private readonly hoje = new Map<string, { dia: string; lidas: number }>();

  constructor(
    @Optional() private readonly graph?: GraphFotoService,
    @Optional() private readonly agentes?: AgentesService,
  ) {}

  /** Uma foto do rótulo. A tela manda uma por vez e junta as propostas. */
  async ler(tenantId: string, unidadeId: string | null, foto: UploadedFileLike | undefined): Promise<LeituraDoRotulo & { texto: string }> {
    const mime = tipoPelosBytes(foto?.buffer);
    if (!foto?.buffer || !mime || mime === 'application/pdf')
      throw new BadRequestException({ message: 'Mande uma foto do rótulo (JPG, PNG ou WebP).', code: 'ROTULO_SEM_FOTO' });
    const leitura = ehServidorLocal() ? await this.pelaNuvem(tenantId, foto.buffer, mime) : await this.pelaLeitura(tenantId, unidadeId, foto.buffer, mime);
    return { ...leitura, texto: textoDaLeitura(leitura) };
  }

  /** O pedido do servidor da loja, na nuvem. */
  async paraALoja(ctx: { tenantId: string; unidadeId: string | null }, foto: UploadedFileLike | undefined): Promise<LeituraDoRotulo> {
    const mime = tipoPelosBytes(foto?.buffer);
    return foto?.buffer && mime ? this.pelaLeitura(ctx.tenantId, ctx.unidadeId, foto.buffer, mime) : SEM_LEITURA;
  }

  private async pelaLeitura(tenantId: string, unidadeId: string | null, bytes: Buffer, mime: string): Promise<LeituraDoRotulo> {
    const { graph, agentes } = this;
    const ligacao = graph ? await graph.ligacaoParaFoto(tenantId) : null;
    if (!graph || !ligacao) return SEM_LEITURA;
    const onde = { tenantId, unidadeId };
    if ((await agentes?.parado(AGENTE_DAS_FOTOS, onde)) || !this.cabeMaisUma(tenantId)) return SEM_LEITURA;
    let motivo: string | null = null;
    const ler = () => graph.analisar(tenantId, ligacao, { buffer: bytes, mime }, this.prazos.graphMs, textosDaFoto, { prefixoDaChave: 'regem-graph-rotulo', aoFalhar: (m) => (motivo = m) });
    const lida = agentes ? await agentes.emNome(AGENTE_DAS_FOTOS, onde, ler) : await ler();
    if (!lida) return { lido: null, motivo: motivo === 'demora' ? 'demorou' : 'sem_leitura' };
    const lido = avisosDoRotulo(lida.textos);
    return temAviso(lido) ? { lido, motivo: 'lida' } : { lido: null, motivo: 'sem_aviso' };
  }

  /** O teto vem antes do gasto: a foto que passa dele nem sai daqui. */
  private cabeMaisUma(tenantId: string): boolean {
    const dia = hojeISO();
    const c = this.hoje.get(tenantId);
    if (c?.dia === dia && c.lidas >= LEITURAS_DO_ROTULO_POR_DIA) {
      this.log.warn(`foto do rótulo: a empresa ${tenantId} chegou às ${LEITURAS_DO_ROTULO_POR_DIA} leituras de hoje; as próximas ficam para a pessoa marcar`);
      return false;
    }
    this.hoje.set(tenantId, { dia, lidas: (c?.dia === dia ? c.lidas : 0) + 1 });
    return true;
  }

  /** No servidor da loja: a nuvem lê, pela política de rede dele (V121). Sem internet é o caso esperado. Nunca rejeita. */
  private async pelaNuvem(tenantId: string, bytes: Buffer, mime: string): Promise<LeituraDoRotulo> {
    const nuvem = String(process.env.CLOUD_API ?? '').replace(/\/$/, '');
    const token = process.env.SYNC_TOKEN ?? '';
    if (!nuvem || !token) return SEM_LEITURA;
    try {
      const corpo = new FormData();
      corpo.append('file', new Blob([new Uint8Array(bytes)], { type: mime }), 'rotulo');
      const { resposta: r } = await chamarANuvem(`${nuvem}/rotulos/foto/da-loja`, {
        metodo: 'POST',
        headers: { 'x-sync-token': token, [CABECALHO_EMPRESA_DA_LOJA]: tenantId },
        corpo,
        prazoTotalMs: this.prazos.nuvemMs,
        transporte: this.transporteDaNuvem,
      });
      if (!r.ok) {
        this.log.warn(`foto do rótulo: a nuvem respondeu ${r.status}; a pessoa marca à mão`);
        return SEM_LEITURA;
      }
      const j = (await r.json()) as { lido?: unknown; motivo?: unknown } | null;
      const lido = propostaRecebida(j?.lido);
      if (lido && temAviso(lido)) return { lido, motivo: 'lida' };
      return { lido: null, motivo: ehMotivo(j?.motivo) ? j.motivo : 'sem_leitura' };
    } catch (e) {
      const causa = (e as Error)?.message ?? 'sem resposta';
      this.log.warn(`foto do rótulo sem a nuvem (${causa.slice(0, 200)}): a pessoa marca à mão`);
      return { lido: null, motivo: /prazo total esgotado/.test(causa) ? 'demorou' : 'sem_leitura' };
    }
  }
}
