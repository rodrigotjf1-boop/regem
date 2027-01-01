import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ehServidorLocal } from '../../../common/modo';
import { sugestoesDeForaLigadas } from '../../../common/sugestoes-de-fora';
import { semOsDados, semTabela } from '../../compras-prontas/compras-prontas.comum';
import { porEmpresaComLimite } from '../../integracoes/ifood/ifood.poller';
import { ConferirSugestoesService, DIAS_GUARDADA } from './conferir.service';

const EMPRESAS_AO_MESMO_TEMPO = 3;

// A VOLTA DAS SUGESTÕES DE FORA. Não fala com ninguém nem chama outro sistema; o registro dela só tem números.
@Injectable()
export class ConferirSugestoesRotina {
  private readonly log = new Logger('SugestoesDeFora');
  private andando = false;
  private limpando = false;

  constructor(private readonly conferir: ConferirSugestoesService) {}

  // ONDE RODA: só na nuvem (mig 671), com `SUGESTOES_DE_FORA=1`. A cada minuto, um pouco antes da volta dos avisos: o que espera está no banco (V104).
  @Cron('15 * * * * *')
  async volta(): Promise<void> {
    if (ehServidorLocal() || this.andando || !sugestoesDeForaLigadas()) return;
    this.andando = true;
    try {
      const falharam = await this.umaVolta(new Date());
      if (falharam) this.log.warn(`${falharam} empresa(s) ficaram para a próxima volta.`);
    } catch (e) {
      if (!semTabela(e)) this.log.error(`A conferência das sugestões falhou: ${semOsDados(e)}`);
    } finally {
      this.andando = false;
    }
  }

  /** `soDaEmpresa`: só para os testes (V32). Devolve quantas empresas não deram certo. */
  async umaVolta(agora: Date, soDaEmpresa?: string): Promise<number> {
    let falharam = 0;
    const empresas = await this.conferir.asEmpresas(agora, soDaEmpresa);
    await porEmpresaComLimite(empresas.map((tenantId) => ({ tenantId })), EMPRESAS_AO_MESMO_TEMPO, async ({ tenantId }) => {
      try {
        await this.conferir.daEmpresa(tenantId, agora);
      } catch (e) {
        falharam++;
        this.log.warn(`As sugestões de uma empresa ficaram para a próxima volta (${semOsDados(e)}).`);
      }
    });
    return falharam;
  }

  // ONDE RODA: só na nuvem, com a chave ligada ou não: o prazo de guarda vale sempre. De madrugada: o que não saiu hoje sai amanhã.
  @Cron('0 35 4 * * *', { timeZone: 'America/Sao_Paulo' })
  async limpar(): Promise<void> {
    if (ehServidorLocal() || this.limpando) return;
    this.limpando = true;
    try {
      const n = await this.conferir.limpar(new Date());
      if (n) this.log.log(`${n} sugestão(ões) com mais de ${DIAS_GUARDADA} dias de fechada saíram.`);
    } catch (e) {
      if (!semTabela(e)) this.log.error(`A limpeza das sugestões falhou: ${semOsDados(e)}`);
    } finally {
      this.limpando = false;
    }
  }
}
