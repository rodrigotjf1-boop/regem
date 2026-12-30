import { HttpException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { caixa90DiasLigado } from '../../common/caixa-90-dias';
import { dataNoFuso } from '../../common/data';
import { semOsDados } from '../compras-prontas/compras-prontas.comum';
import { semTabela } from '../contas-a-pagar/contas.comum';

import { PrevisaoGuardadaService } from './previsao-guardada.service';

/** Ler o caixa de uma empresa pesa: duas de cada vez, e quem está vendendo não espera. */
const EMPRESAS_AO_MESMO_TEMPO = 2;
/** A empresa a que falta alguma coisa para a conta (uma folha sem o valor) é tentada de novo daqui a um tempo, e não de hora em hora. */
const TENTA_DE_NOVO_MS = 4 * 60 * 60 * 1000;

// A PREVISÃO DE CADA DIA, SOZINHA: uma fotografia por empresa e dia, para conferir depois com o extrato. A de hoje já guardada está no banco: um
// deploy não repete nem pula ninguém (V104), e duas réplicas gravam uma só. DESLIGADA de fábrica: só com `CAIXA_90_DIAS=1` no serviço da nuvem.
@Injectable()
export class Caixa90DiasRotina {
  private readonly log = new Logger('Caixa90Dias');
  private rodando = false;
  private readonly tentou = new Map<string, number>();

  constructor(private readonly guardada: PrevisaoGuardadaService) {}

  // ONDE RODA: só na nuvem (as tabelas são só nuvem, mig 648; a chave única `caixa90DiasLigado` é sempre "não" no servidor da loja).
  // De hora em hora, das 8h às 22h: o extrato e o saldo de hoje chegam no meio do dia, e a previsão espera por eles.
  @Cron('50 10 8-22 * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (!caixa90DiasLigado() || this.rodando) return;
    this.rodando = true;
    try {
      const { guardadas, falharam } = await this.volta();
      if (guardadas || falharam) this.log.log(`Caixa dos próximos dias: ${guardadas} previsão(ões) guardada(s), ${falharam} que não saiu(saíram).`);
    } catch (e) {
      if (!semTabela(e)) this.log.error(`A volta da previsão do caixa falhou: ${semOsDados(e)}`); // sem a 648 ainda, sai calada
    } finally {
      this.rodando = false;
    }
  }

  /** Todas as que faltam, cada uma por si: a falha de uma não para as outras (V84). `soDaEmpresa`: só no teste (V32). */
  async volta(agora = new Date(), soDaEmpresa?: string): Promise<{ guardadas: number; falharam: number }> {
    const hoje = dataNoFuso(agora);
    const total = { guardadas: 0, falharam: 0 };
    const faltam = (await this.guardada.semADeHoje(hoje, soDaEmpresa)).filter((t) => agora.getTime() - (this.tentou.get(t) ?? 0) >= TENTA_DE_NOVO_MS);
    const braco = async () => {
      for (let tenantId = faltam.shift(); tenantId; tenantId = faltam.shift()) {
        this.tentou.set(tenantId, agora.getTime());
        try {
          if (await this.guardada.guardar(tenantId, agora)) total.guardadas++;
        } catch (e) {
          total.falharam++;
          if (!(e instanceof HttpException)) this.log.error(`Não deu para guardar a previsão do caixa da empresa ${tenantId}: ${semOsDados(e)}`);
        }
      }
    };
    await Promise.all(Array.from({ length: EMPRESAS_AO_MESMO_TEMPO }, braco));
    for (const [t, em] of this.tentou) if (agora.getTime() - em >= TENTA_DE_NOVO_MS) this.tentou.delete(t);
    await this.guardada.apagarAsVelhas(hoje, soDaEmpresa);
    return total;
  }
}
