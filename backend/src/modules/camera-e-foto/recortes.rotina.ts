import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { caixaConferidoDisponivel } from '../../common/caixa-conferido';
import { ehServidorLocal } from '../../common/modo';
import { semTabela } from '../contas-a-pagar/contas.comum';
import { porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import { configuracaoDoRecorte } from './farol-recorte.cliente';
import { oErro } from './foto.comum';
import { RecortesService } from './recortes.service';

const EMPRESAS_AO_MESMO_TEMPO = 2;

// O QUE O RECORTE FAZ SOZINHO (fases OL3 e OL4; migs 667 e 670): pede o do caso que nasceu, na empresa em que o presidente ligou isso; busca o que o Farol
// ainda não tinha mandado quando a pessoa fechou a tela; manda o Farol apagar a cópia dele; e apaga daqui no prazo. O registro só tem números: nunca o
// turno, o caixa nem a hora.
@Injectable()
export class RecortesRotina {
  private readonly log = new Logger('RecorteDoCaixa');
  private buscando = false;
  private limpando = false;

  constructor(private readonly recortes: RecortesService) {}

  // ONDE RODA: só na nuvem (mig 667). De 2 em 2 minutos, pelo relógio: o pedido espera no banco, e um deploy não pula nenhum (V104).
  @Cron('25 */2 * * * *')
  async buscar(): Promise<void> {
    if (ehServidorLocal() || this.buscando || !configuracaoDoRecorte()) return;
    this.buscando = true;
    try {
      await this.umaBusca();
    } catch (e) {
      if (!semTabela(e)) this.log.error(`Buscar os recortes falhou: ${oErro(e)}`);
    } finally {
      this.buscando = false;
    }
  }
  /** Com a conferência desligada na distribuição, nada novo é buscado; mandar apagar a cópia de lá vale sempre. `soDaEmpresa`: só para os testes (V32). */
  async umaBusca(soDaEmpresa?: string): Promise<{ vistos: number; falharam: number }> {
    const total = { vistos: 0, falharam: 0 };
    // Antes da busca: o que nasceu agora já vai ao Farol nesta volta.
    if (caixaConferidoDisponivel()) total.falharam += await this.osQueNascem(soDaEmpresa);
    await porEmpresaComLimite(await this.recortes.asPendencias(soDaEmpresa), EMPRESAS_AO_MESMO_TEMPO, async (r) => {
      try {
        await this.recortes.umaPendencia(r, caixaConferidoDisponivel());
        total.vistos++;
      } catch (e) {
        total.falharam++;
        this.log.warn(`Um recorte ficou para a próxima volta (${oErro(e)}).`);
      }
    });
    return total;
  }
  /** O recorte do caso que nasceu (OL4). O que falhar numa empresa não segura as outras, nem a busca. Devolve quantas ficaram para a próxima volta. */
  private async osQueNascem(soDaEmpresa?: string): Promise<number> {
    let falharam = 0;
    await porEmpresaComLimite((await this.recortes.asQuePedemSozinhas(soDaEmpresa)).map((tenantId) => ({ tenantId })), EMPRESAS_AO_MESMO_TEMPO, async ({ tenantId }) => {
      try {
        await this.recortes.pedirSozinho(tenantId);
      } catch (e) {
        falharam++;
        this.log.warn(`O recorte que nasce com o caso ficou para a próxima volta em uma empresa (${oErro(e)}).`);
      }
    });
    return falharam;
  }

  // ONDE RODA: só na nuvem, com a peça ligada ou não: o prazo vale sempre. De hora em hora, pelo relógio: o que falhou sai na próxima.
  @Cron('10 35 * * * *')
  async apagar(): Promise<void> {
    if (ehServidorLocal() || this.limpando) return;
    this.limpando = true;
    try {
      const { apagados, falharam } = await this.umaLimpeza();
      if (apagados) this.log.log(`${apagados} recorte(s) saíram no prazo.`);
      if (falharam) this.log.error(`O prazo do recorte falhou em ${falharam} empresa(s): fica para a próxima hora.`);
    } catch (e) {
      if (!semTabela(e)) this.log.error(`Apagar os recortes falhou: ${oErro(e)}`);
    } finally {
      this.limpando = false;
    }
  }
  async umaLimpeza(soDaEmpresa?: string): Promise<{ apagados: number; falharam: number }> {
    const total = { apagados: 0, falharam: 0 };
    await porEmpresaComLimite((await this.recortes.asEmpresasComRecorte(soDaEmpresa)).map((tenantId) => ({ tenantId })), EMPRESAS_AO_MESMO_TEMPO, async ({ tenantId }) => {
      try {
        total.apagados += await this.recortes.apagarVencidos(tenantId);
      } catch (e) {
        total.falharam++;
        this.log.warn(`O prazo do recorte de uma empresa ficou para a próxima volta (${oErro(e)}).`);
      }
    });
    return total;
  }
}
