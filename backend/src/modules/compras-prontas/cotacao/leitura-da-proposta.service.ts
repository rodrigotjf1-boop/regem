import { Injectable, Logger, Optional } from '@nestjs/common';
import { FalhaDaIa, IaEmpresaService } from '../../ia/ia-empresa.service';
import type { Medida } from './cotacao';
import {
  conferirLeitura, FORMATO_DA_RESPOSTA, FRASES_DA_RESPOSTA, INSTRUCOES_DA_RESPOSTA, MAX_TOKENS_DA_RESPOSTA, MODELO_DA_RESPOSTA, pedidoDaResposta,
  PRAZO_DA_RESPOSTA_MS, RECURSO_DA_RESPOSTA, type Leitura, type MensagemDele,
} from './leitura-da-proposta';

/** `motivo`: por que não houve leitura. A pessoa preenche os campos, e a cotação segue. */
export type RespostaLida = { lida: Leitura; motivo: null } | { lida: null; motivo: string };

/** Uma chamada à IA da empresa, só quando a pessoa toca em "Ler a resposta": o teto do dia e o medidor moram no `IaEmpresaService`. */
@Injectable()
export class LeituraDaPropostaService {
  private readonly log = new Logger('RespostaDoFornecedor');

  constructor(@Optional() private readonly ia?: IaEmpresaService) {}

  async ler(onde: { tenantId: string; unidadeId: string }, produto: string, mensagens: readonly MensagemDele[], medidas: readonly Medida[]): Promise<RespostaLida> {
    const nao = (motivo: keyof typeof FRASES_DA_RESPOSTA): RespostaLida => ({ lida: null, motivo: FRASES_DA_RESPOSTA[motivo] });
    if (!this.ia) return nao('sem_ia');
    try {
      const r = await this.ia.pedir(onde.tenantId, {
        recurso: RECURSO_DA_RESPOSTA,
        unidadeId: onde.unidadeId,
        modelo: MODELO_DA_RESPOSTA,
        maxTokens: MAX_TOKENS_DA_RESPOSTA,
        system: INSTRUCOES_DA_RESPOSTA,
        messages: [{ role: 'user', content: pedidoDaResposta(produto, mensagens) }],
        prazoMs: PRAZO_DA_RESPOSTA_MS,
        formato: FORMATO_DA_RESPOSTA,
      });
      if (r.recusou || r.parou === 'max_tokens') return nao('falhou');
      const lida = conferirLeitura(r.texto, mensagens, medidas);
      return lida ? { lida, motivo: null } : nao('nada');
    } catch (e) {
      const porque = e instanceof FalhaDaIa ? e.motivo : null;
      if (porque === 'sem_chave') return nao('sem_ia');
      if (porque === 'teto_atingido') return nao('teto');
      // O texto dele e o preço nunca vão ao log.
      this.log.warn(`a resposta do fornecedor não foi lida (${porque ?? (e as Error)?.name ?? 'sem motivo'})`);
      return nao('falhou');
    }
  }
}
