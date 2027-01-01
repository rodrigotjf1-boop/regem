import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { ehServidorLocal } from '../../../common/modo';
import { googleNoAr } from '../../avaliacoes-resposta/google/google-config';
import { GoogleRecusou } from '../../avaliacoes-resposta/google/google-perfil';
import { semOsDados, semTabela } from '../../compras-prontas/compras-prontas.comum';
import { EMPRESAS_EM_PARALELO, porEmpresaComLimite } from '../../integracoes/ifood/ifood.poller';
import { GoogleDaVitrineService } from './google-da-vitrine.service';

const LOJAS_POR_VOLTA = 200;

/**
 * Lê o que o Google mostra de cada loja ligada: uma vez por mês, na semana do feriado e no dia seguinte a uma correção. A hora da próxima vez mora no
 * banco: um deploy não a perde (V104). A volta é curta e quase sempre não tem ninguém na vez.
 */
@Injectable()
export class GoogleDaVitrineRotina {
  private readonly log = new Logger('GoogleDaVitrine');
  private rodando = false;

  constructor(private readonly google: GoogleDaVitrineService) {}

  // ONDE RODA: só na nuvem (as tabelas são só nuvem, mig 669). A cada 5 minutos; a limpeza dos 30 dias roda mesmo com a peça desligada.
  @Interval(5 * 60_000)
  async rodar(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      await this.volta();
    } catch (e) {
      if (!semTabela(e)) this.log.error(`a volta da comparação com o Google falhou: ${semOsDados(e)}`); // o banco sem a 669 ainda
    } finally {
      this.rodando = false;
    }
  }

  /** `soDaEmpresa`: só no teste (V32). */
  async volta(agora = Date.now(), soDaEmpresa?: string): Promise<{ lidas: number }> {
    await this.google.limpar(agora, soDaEmpresa);
    if (!googleNoAr()) return { lidas: 0 };
    let lidas = 0;
    await porEmpresaComLimite(await this.google.aVez(agora, LOJAS_POR_VOLTA, soDaEmpresa), EMPRESAS_EM_PARALELO, async (l) => {
      try {
        if (await this.google.olhar(l.tenantId, l.lojaId, agora)) lidas++;
      } catch (e) {
        // O que o Google recusou já ficou anotado na loja, e a próxima tentativa é em uma hora. A falha de uma não para as outras.
        this.log.warn(`uma loja não foi comparada: ${e instanceof GoogleRecusou ? e.message : semOsDados(e)}`);
      }
    });
    return { lidas };
  }
}
