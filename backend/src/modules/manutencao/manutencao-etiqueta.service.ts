import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { FormData } from 'undici';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO } from '../../common/data';
import { ehServidorLocal } from '../../common/modo';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AGENTE_DAS_FOTOS } from '../agentes/agentes.regras';
import { AgentesService } from '../agentes/agentes.service';
import { chamarANuvem, type Transporte } from '../edge/chamada-a-nuvem';
import { GraphFotoService } from '../graph/graph-foto.service';
import { MidiaService, type UploadedFileLike } from '../midia/midia.service';
import { CABECALHO_EMPRESA_DA_LOJA } from '../whatsapp/whatsapp-da-loja.controller';
import { comLeitura, daNuvem, etiquetaLida, type LeituraDaEtiqueta, semLeitura, textoDaEtiqueta } from './etiqueta-lida';
import { exigirQuemMuda, lojaDaTela, lojasVisiveis } from './manutencao.comum';

/** Fotos de etiqueta por empresa e por dia. Quem limita o gasto de verdade é a franquia do mês no DMS Graph; isto segura uma tela em laço. */
export const LEITURAS_DA_ETIQUETA_POR_DIA = 60;

/**
 * A FOTO DA ETIQUETA: ela é guardada, a leitura PROPÕE a marca, o modelo, o número de série e a potência, e a pessoa confere campo a campo.
 * Quem lê é o DMS Graph, só na nuvem; o servidor da loja manda a foto para lá e espera uns segundos. Sem nuvem, sem a ligação com o Graph,
 * no teto do dia ou com o leitor de fotos parado, a foto fica guardada do mesmo jeito e a pessoa escreve: o cadastro nunca depende da leitura.
 */
@Injectable()
export class ManutencaoEtiquetaService {
  private readonly log = new Logger(ManutencaoEtiquetaService.name);
  /** Quem espera é uma pessoa em frente ao aparelho. O da loja cobre a ida, a leitura e a volta. */
  prazos = { graphMs: 10_000, nuvemMs: 14_000 };
  /** Quem leva a foto à nuvem (as specs trocam). */
  protected transporteDaNuvem?: Transporte;
  private readonly hoje = new Map<string, { dia: string; lidas: number }>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly midia: MidiaService,
    @Optional() private readonly graph?: GraphFotoService,
    @Optional() private readonly agentes?: AgentesService,
  ) {}

  /** A foto que a pessoa tirou: guarda e propõe os campos. */
  async ler(u: AuthUser, unidade: string | null, foto: UploadedFileLike | undefined) {
    exigirQuemMuda(u);
    const lojas = await lojasVisiveis(this.db, u, unidade);
    const { id } = lojaDaTela(lojas, null);
    const { url, mime } = await this.midia.upload(u.tenantId, foto);
    const bytes = foto!.buffer;
    const lida = ehServidorLocal() ? await this.pelaNuvem(u.tenantId, bytes, mime) : await this.pelaLeitura(u.tenantId, lojas.length === 1 ? id : null, bytes, mime);
    return { etiquetaRef: url, ...lida, texto: textoDaEtiqueta(lida) };
  }

  /** O pedido do servidor da loja, na nuvem: só lê. Quem guarda a foto é ele. */
  async paraALoja(ctx: { tenantId: string; unidadeId: string | null }, foto: UploadedFileLike | undefined): Promise<LeituraDaEtiqueta> {
    return foto?.buffer?.length ? this.pelaLeitura(ctx.tenantId, ctx.unidadeId, foto.buffer, foto.mimetype) : semLeitura('sem_leitura');
  }

  private async pelaLeitura(tenantId: string, unidadeId: string | null, bytes: Buffer, mime: string): Promise<LeituraDaEtiqueta> {
    const { graph, agentes } = this;
    const ligacao = graph ? await graph.ligacaoParaFoto(tenantId) : null;
    if (!graph || !ligacao) return semLeitura('sem_leitura');
    const onde = { tenantId, unidadeId };
    if ((await agentes?.parado(AGENTE_DAS_FOTOS, onde)) || !this.cabeMaisUma(tenantId)) return semLeitura('sem_leitura');
    let motivo: string | null = null;
    const ler = () => graph.analisar(tenantId, ligacao, { buffer: bytes, mime }, this.prazos.graphMs, etiquetaLida, { prefixoDaChave: 'regem-graph-etiqueta', aoFalhar: (m) => (motivo = m) });
    const lida = agentes ? await agentes.emNome(AGENTE_DAS_FOTOS, onde, ler) : await ler();
    return lida ? comLeitura(lida) : semLeitura(motivo === 'demora' ? 'demorou' : 'sem_leitura');
  }

  /** O teto vem antes do gasto: a foto que passa dele nem sai daqui. */
  private cabeMaisUma(tenantId: string): boolean {
    const dia = hojeISO();
    const c = this.hoje.get(tenantId);
    const lidas = c?.dia === dia ? c.lidas : 0;
    if (lidas >= LEITURAS_DA_ETIQUETA_POR_DIA) {
      this.log.warn(`foto da etiqueta: a empresa ${tenantId} chegou às ${LEITURAS_DA_ETIQUETA_POR_DIA} leituras de hoje; as próximas só guardam a foto`);
      return false;
    }
    this.hoje.set(tenantId, { dia, lidas: lidas + 1 });
    return true;
  }

  /**
   * No servidor da loja: a nuvem lê, pela política de rede dele (V121: a conexão que não abre tenta de novo na hora, dentro do prazo
   * total). Sem internet é o caso esperado, e a pessoa escreve. Nunca rejeita.
   */
  private async pelaNuvem(tenantId: string, bytes: Buffer, mime: string): Promise<LeituraDaEtiqueta> {
    const nuvem = String(process.env.CLOUD_API ?? '').replace(/\/$/, '');
    const token = process.env.SYNC_TOKEN ?? '';
    if (!nuvem || !token) return semLeitura('sem_leitura');
    try {
      const corpo = new FormData();
      corpo.append('file', new Blob([new Uint8Array(bytes)], { type: mime }), 'etiqueta');
      const { resposta: r } = await chamarANuvem(`${nuvem}/manutencao/aparelhos/etiqueta/da-loja`, {
        metodo: 'POST',
        headers: { 'x-sync-token': token, [CABECALHO_EMPRESA_DA_LOJA]: tenantId },
        corpo,
        prazoTotalMs: this.prazos.nuvemMs,
        transporte: this.transporteDaNuvem,
      });
      if (r.ok) return daNuvem(await r.json());
      this.log.warn(`foto da etiqueta: a nuvem respondeu ${r.status}; a pessoa escreve os dados`);
      return semLeitura('sem_leitura');
    } catch (e) {
      const causa = (e as Error)?.message ?? 'sem resposta';
      this.log.warn(`foto da etiqueta sem a nuvem (${causa.slice(0, 200)}): a pessoa escreve os dados`);
      return semLeitura(/prazo total esgotado/.test(causa) ? 'demorou' : 'sem_leitura');
    }
  }
}
