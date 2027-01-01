import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { caixaConferidoDisponivel } from '../../common/caixa-conferido';
import { ehServidorLocal } from '../../common/modo';
import { semTabela } from '../contas-a-pagar/contas.comum';
import { porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import { CasosDoCaixaService } from './casos-do-caixa.service';
import { DIAS_DO_CASO } from './contas-do-caixa';
import { oErro } from './foto.comum';

const EMPRESAS_AO_MESMO_TEMPO = 2;

// O QUE A CONFERÊNCIA DO CAIXA FAZ SOZINHA (fase OL2): olha os turnos que fecharam, grava os que fugiram do comum e, depois de 90 dias, deixa só a contagem
// do mês. Não avisa ninguém, não conclui nada, e o registro dela só tem números: nunca o turno, nem a pessoa.
@Injectable()
export class CaixaRotina {
  private readonly log = new Logger('CaixaConferido');
  private andando = false;
  private limpando = false;

  constructor(private readonly casos: CasosDoCaixaService) {}

  // ONDE RODA: só na nuvem (mig 654). De 10 em 10 minutos, pelo relógio: o turno espera no banco, e um deploy não pula nenhum (V104).
  @Cron('40 */10 * * * *')
  async volta(): Promise<void> {
    if (ehServidorLocal() || this.andando || !caixaConferidoDisponivel()) return;
    this.andando = true;
    try {
      const { novos, falharam } = await this.umaVolta();
      if (novos || falharam) this.log.log(`${novos} caso(s) novo(s); ${falharam} empresa(s) ficaram para a próxima volta.`);
    } catch (e) {
      if (!semTabela(e)) this.log.error(`A volta do caixa falhou: ${oErro(e)}`);
    } finally {
      this.andando = false;
    }
  }

  /** `soDaEmpresa`: só para os testes (V32). */
  async umaVolta(soDaEmpresa?: string): Promise<{ novos: number; falharam: number }> {
    const total = { novos: 0, falharam: 0 };
    await porEmpresaComLimite((await this.casos.asEmpresas(soDaEmpresa)).map((tenantId) => ({ tenantId })), EMPRESAS_AO_MESMO_TEMPO, async ({ tenantId }) => {
      try {
        total.novos += await this.casos.avaliar(tenantId);
      } catch (e) {
        total.falharam++;
        this.log.warn(`O caixa de uma empresa ficou para a próxima volta (${oErro(e)}).`);
      }
    });
    return total;
  }

  // ONDE RODA: só na nuvem, com a peça ligada ou não: o prazo vale sempre. De madrugada, pelo relógio: o que não saiu hoje sai amanhã.
  @Cron('0 50 4 * * *', { timeZone: 'America/Sao_Paulo' })
  async limpar(): Promise<void> {
    if (ehServidorLocal() || this.limpando) return;
    this.limpando = true;
    try {
      const n = await this.casos.virarContagem();
      if (n) this.log.log(`${n} caso(s) com mais de ${DIAS_DO_CASO} dias viraram só a contagem do mês.`);
    } catch (e) {
      if (!semTabela(e)) this.log.error(`A limpeza dos casos do caixa falhou: ${oErro(e)}`);
    } finally {
      this.limpando = false;
    }
  }
}
