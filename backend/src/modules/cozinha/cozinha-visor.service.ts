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
import { GRAU_MAXIMO, GRAU_MINIMO, lerGrau } from './cozinha-contas';
import { ehMotivoDoVisor, type LeituraDoVisor, textoDoVisor } from './cozinha-textos';
import { conflito, lojasComARotina, lojasVisiveis, TEXTOS } from './cozinha.comum';
import { numeroDoVisor } from './numero-do-visor';

/** Fotos de visor por empresa e por dia. Quem limita o gasto de verdade é a franquia do mês no DMS Graph; isto segura uma tela em laço. */
export const LEITURAS_DO_VISOR_POR_DIA = 150;

const SEM_LEITURA: LeituraDoVisor = { lido: null, motivo: 'sem_leitura' };

/**
 * A FOTO DO VISOR (SA-4): ela é guardada, a leitura PROPÕE o número, e a pessoa confirma. Quem lê é o DMS Graph, só na nuvem; o servidor
 * da loja manda a foto para lá e espera uns segundos. Sem nuvem, sem a ligação com o Graph, no teto do dia ou com o leitor de fotos
 * parado, a foto fica guardada do mesmo jeito e a pessoa escreve o número: a medida nunca depende da leitura.
 */
@Injectable()
export class CozinhaVisorService {
  private readonly log = new Logger(CozinhaVisorService.name);
  /** Quem espera é uma pessoa em frente à geladeira. O da loja cobre a ida, a leitura e a volta. */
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

  /** A foto que a pessoa tirou: guarda e propõe o número. */
  async ler(u: AuthUser, unidade: string | null, foto: UploadedFileLike | undefined) {
    const lojas = await lojasComARotina(this.db, u.tenantId, await lojasVisiveis(this.db, u, unidade));
    if (!lojas.length) throw conflito(TEXTOS.desligada, 'COZINHA_DESLIGADA');
    const { url, mime } = await this.midia.upload(u.tenantId, foto);
    const bytes = foto!.buffer;
    const leitura = ehServidorLocal() ? await this.pelaNuvem(u.tenantId, bytes, mime) : await this.pelaLeitura(u.tenantId, lojas.length === 1 ? lojas[0].id : null, bytes, mime);
    return { fotoRef: url, ...leitura, texto: textoDoVisor(leitura) };
  }

  /** O pedido do servidor da loja, na nuvem: só lê. Quem guarda a foto é ele. */
  async paraALoja(ctx: { tenantId: string; unidadeId: string | null }, foto: UploadedFileLike | undefined): Promise<LeituraDoVisor> {
    return foto?.buffer?.length ? this.pelaLeitura(ctx.tenantId, ctx.unidadeId, foto.buffer, foto.mimetype) : SEM_LEITURA;
  }

  private async pelaLeitura(tenantId: string, unidadeId: string | null, bytes: Buffer, mime: string): Promise<LeituraDoVisor> {
    const { graph, agentes } = this;
    const ligacao = graph ? await graph.ligacaoParaFoto(tenantId) : null;
    if (!graph || !ligacao) return SEM_LEITURA;
    const onde = { tenantId, unidadeId };
    if ((await agentes?.parado(AGENTE_DAS_FOTOS, onde)) || !this.cabeMaisUma(tenantId)) return SEM_LEITURA;
    let motivo: string | null = null;
    const ler = () => graph.analisar(tenantId, ligacao, { buffer: bytes, mime }, this.prazos.graphMs, numeroDoVisor, { prefixoDaChave: 'regem-graph-visor', aoFalhar: (m) => (motivo = m) });
    const lida = agentes ? await agentes.emNome(AGENTE_DAS_FOTOS, onde, ler) : await ler();
    if (!lida) return { lido: null, motivo: motivo === 'demora' ? 'demorou' : 'sem_leitura' };
    return { lido: lida.numero, motivo: lida.numero === null ? 'sem_numero' : 'lida' };
  }

  /** O teto vem antes do gasto: a foto que passa dele nem sai daqui. */
  private cabeMaisUma(tenantId: string): boolean {
    const dia = hojeISO();
    const c = this.hoje.get(tenantId);
    if (c?.dia === dia && c.lidas >= LEITURAS_DO_VISOR_POR_DIA) {
      this.log.warn(`foto do visor: a empresa ${tenantId} chegou às ${LEITURAS_DO_VISOR_POR_DIA} leituras de hoje; as próximas só guardam a foto`);
      return false;
    }
    this.hoje.set(tenantId, { dia, lidas: (c?.dia === dia ? c.lidas : 0) + 1 });
    return true;
  }

  /**
   * No servidor da loja: a nuvem lê, pela política de rede dele (V121: a conexão que não abre tenta de novo na hora, dentro do prazo
   * total). Sem internet é o caso esperado, e a pessoa escreve o número. Nunca rejeita.
   */
  private async pelaNuvem(tenantId: string, bytes: Buffer, mime: string): Promise<LeituraDoVisor> {
    const nuvem = String(process.env.CLOUD_API ?? '').replace(/\/$/, '');
    const token = process.env.SYNC_TOKEN ?? '';
    if (!nuvem || !token) return SEM_LEITURA;
    try {
      const corpo = new FormData();
      corpo.append('file', new Blob([new Uint8Array(bytes)], { type: mime }), 'visor');
      const { resposta: r } = await chamarANuvem(`${nuvem}/cozinha/visor/da-loja`, {
        metodo: 'POST',
        headers: { 'x-sync-token': token, [CABECALHO_EMPRESA_DA_LOJA]: tenantId },
        corpo,
        prazoTotalMs: this.prazos.nuvemMs,
        transporte: this.transporteDaNuvem,
      });
      if (!r.ok) {
        this.log.warn(`foto do visor: a nuvem respondeu ${r.status}; a pessoa escreve o número`);
        return SEM_LEITURA;
      }
      const j = (await r.json()) as { lido?: unknown; motivo?: unknown };
      const lido = typeof j?.lido === 'number' ? lerGrau(j.lido) : null;
      if (lido !== null && lido >= GRAU_MINIMO && lido <= GRAU_MAXIMO) return { lido, motivo: 'lida' };
      return { lido: null, motivo: ehMotivoDoVisor(j?.motivo) && j.motivo !== 'lida' ? j.motivo : 'sem_leitura' };
    } catch (e) {
      const causa = (e as Error)?.message ?? 'sem resposta';
      this.log.warn(`foto do visor sem a nuvem (${causa.slice(0, 200)}): a pessoa escreve o número`);
      return { lido: null, motivo: /prazo total esgotado/.test(causa) ? 'demorou' : 'sem_leitura' };
    }
  }
}
