import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { hojeISO } from '../../common/data';
import { leiturasDeMidiaHoje } from '../../common/leituras-de-midia';
import { AGENTE_DAS_FOTOS } from '../agentes/agentes.regras';
import { AgentesService } from '../agentes/agentes.service';
import { FalhaDaIa, IaEmpresaService } from '../ia/ia-empresa.service';
import { TETOS } from '../mister/mister-agente.regras';
import { mimeDoPapel } from './arquivo-do-papel';
import {
  FORMATO_DA_LEITURA,
  FRASES_DA_LEITURA,
  type LeituraDoPapel,
  MAX_TOKENS_DA_LEITURA,
  MODELO_DA_LEITURA_DO_PAPEL,
  PRAZO_DA_LEITURA_MS,
  RECURSO_DA_LEITURA_DO_PAPEL,
  instrucoesDaLeituraDoPapel,
  lerALeituraDoPapel,
} from './leitura-do-papel';
import type { PedidoDeLeitura, RespostaDaLeitura } from './leitor/leitura-em-passos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// VENCIMENTOS — A LEITURA DO PAPEL (fase V2). Uma chamada à IA da empresa, pelo `IaEmpresaService` (o teto do dia em dólar, a
// parada do agente e o medidor moram lá), conta como leitura de mídia (o teto do dia da empresa é conferido ANTES, V129) e é
// do leitor de fotos (a fase 3 dos agentes: parado, não lê). Nada é gravado aqui: o arquivo só passa pela memória e a
// leitura volta a quem chamou — a tela de "Guardar um papel" ou a conversa do Mister —, que pede a conferência da pessoa.

/** O que a leitura deu: o papel lido (proposta), saúde (nada copiado), outra coisa, ou não houve leitura (o motivo). */
export type ResultadoDaLeitura = LeituraDoPapel | { especie: 'sem_leitura'; motivo: string };
/** A empresa que paga a leitura e a loja do papel (a do medidor). */
export interface OndeSeLe {
  tenantId: string;
  unidadeId: string | null;
}

/** O prazo total de uma promessa (V106); a que chega depois é descartada sem rejeição solta (V3). */
async function dentroDoPrazo<T>(promessa: Promise<T>, ms: number): Promise<T | null> {
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<null>((resolver) => {
    relogio = setTimeout(() => resolver(null), ms);
  });
  try {
    return await Promise.race([promessa, prazo]);
  } finally {
    if (relogio) clearTimeout(relogio);
    promessa.catch(() => undefined);
  }
}

@Injectable()
export class VencimentoLeituraService {
  private readonly logger = new Logger(VencimentoLeituraService.name);
  /** O prazo total (os testes encurtam). */
  prazoMs = PRAZO_DA_LEITURA_MS;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly ia?: IaEmpresaService,
    @Optional() private readonly agentes?: AgentesService,
  ) {}

  /**
   * Lê o papel. `conferirTeto`: a tela confere aqui o teto de leituras de mídia do dia; a conversa do Mister já conferiu o
   * dela antes de baixar a foto (`limiteDeMidia`, que conta esta leitura também).
   */
  async ler(onde: OndeSeLe, bytes: Buffer, opcoes: { conferirTeto: boolean }): Promise<ResultadoDaLeitura> {
    // O tipo pelos BYTES (V127): o que a pessoa declarou não conta.
    const mime = mimeDoPapel(bytes);
    if (!mime) return { especie: 'sem_leitura', motivo: FRASES_DA_LEITURA.tipo };
    const r = await this.chamar(
      onde,
      {
        bytes,
        mime,
        system: instrucoesDaLeituraDoPapel(),
        pergunta: 'Leia este papel no formato pedido.',
        formato: FORMATO_DA_LEITURA,
        maxTokens: MAX_TOKENS_DA_LEITURA,
        prazoMs: this.prazoMs,
      },
      opcoes,
    );
    if ('motivo' in r) return { especie: 'sem_leitura', motivo: r.motivo };
    const lida = lerALeituraDoPapel(r.texto, hojeISO());
    if (!lida) {
      this.logger.warn('a leitura do papel voltou fora do formato');
      return { especie: 'sem_leitura', motivo: FRASES_DA_LEITURA.falhou };
    }
    return lida;
  }

  /**
   * Por que não dá para ler agora: o agente parado, o teto do dia, a empresa sem a IA. `null` = pode ler. Não gasta nada — o
   * leitor de documentos pergunta antes de mostrar o preço, para não oferecer uma leitura que não vai sair.
   */
  async impedimento(onde: OndeSeLe, opcoes: { conferirTeto: boolean }): Promise<string | null> {
    if (!this.ia) return FRASES_DA_LEITURA.semIa;
    if (await this.agentes?.parado(AGENTE_DAS_FOTOS, onde)) return FRASES_DA_LEITURA.parada;
    if (opcoes.conferirTeto && (await leiturasDeMidiaHoje(this.db, onde.tenantId)) >= TETOS.leiturasDeMidiaPorEmpresaNoDia) {
      return FRASES_DA_LEITURA.teto;
    }
    return (await this.ia.temAcesso(onde.tenantId)) ? null : FRASES_DA_LEITURA.semIa;
  }

  /**
   * Uma chamada à IA com um papel: a porta desta leitura e a de cada passo do leitor de documentos (`leitor/`). A parada do
   * agente, o teto do dia e a chave da empresa são conferidos a CADA chamada, antes de gastar (V129). Devolve o texto da
   * resposta inteira, ou a frase de por que não houve leitura.
   */
  async chamar(onde: OndeSeLe, p: Omit<PedidoDeLeitura, 'passo'>, opcoes: { conferirTeto: boolean }): Promise<RespostaDaLeitura> {
    const motivo = await this.impedimento(onde, opcoes);
    if (motivo || !this.ia) return { motivo: motivo ?? FRASES_DA_LEITURA.semIa };
    const bloco =
      p.mime === 'application/pdf'
        ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: p.bytes.toString('base64') } }
        : { type: 'image', source: { type: 'base64', media_type: p.mime, data: p.bytes.toString('base64') } };
    try {
      // O `prazoMs` vale por tentativa do provedor: o relógio daqui garante o prazo TOTAL (V106).
      const r = await dentroDoPrazo(
        this.ia.pedir(onde.tenantId, {
          recurso: RECURSO_DA_LEITURA_DO_PAPEL,
          unidadeId: onde.unidadeId,
          modelo: MODELO_DA_LEITURA_DO_PAPEL,
          maxTokens: p.maxTokens,
          system: p.system,
          messages: [{ role: 'user', content: [bloco, { type: 'text', text: p.pergunta }] } as any],
          prazoMs: p.prazoMs,
          formato: p.formato,
        }),
        p.prazoMs,
      );
      if (!r) return { motivo: FRASES_DA_LEITURA.demorou };
      // ERR-593: a resposta cortada pelo teto de tokens não é leitura; a recusa do modelo também não.
      if (r.recusou || r.parou === 'max_tokens') return { motivo: FRASES_DA_LEITURA.falhou };
      return { texto: r.texto };
    } catch (e: any) {
      if (e instanceof FalhaDaIa) {
        if (e.motivo === 'agente_parado') return { motivo: FRASES_DA_LEITURA.parada };
        if (e.motivo === 'teto_atingido') return { motivo: FRASES_DA_LEITURA.teto };
        if (e.motivo === 'sem_chave') return { motivo: FRASES_DA_LEITURA.semIa };
        this.logger.warn(`a leitura do papel não saiu (IA: ${e.motivo})`);
        return { motivo: FRASES_DA_LEITURA.falhou };
      }
      this.logger.error(`a leitura do papel falhou: ${String(e?.message ?? e).slice(0, 200)}`, e?.stack);
      return { motivo: FRASES_DA_LEITURA.falhou };
    }
  }
}
