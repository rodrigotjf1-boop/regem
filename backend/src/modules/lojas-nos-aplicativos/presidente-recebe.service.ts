import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { lojasNosAplicativosLigado } from '../../common/lojas-nos-aplicativos';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { naHoraDeAvisar } from '../mister/mister-avisos-saude';
import { presidenteRecebe } from '../mister/presidente-recebe';
import { ModuloService } from '../modulo/modulo.service';
import type { TipoDoAviso } from './avisos-dos-aplicativos';
import { semOsDados, semTabela } from './comum';

/**
 * O PRESIDENTE RECEBE ESTE AVISO PELO MISTER? É a régua da entrega (`mister/presidente-recebe.ts`). Dela dependem o "Pedir ao presidente" do
 * gerente e o "o Mister lembra" da bebida: sem ninguém para receber, a tela não oferece nem promete. O que não deu para ler vale como não.
 */
@Injectable()
export class PresidenteRecebeService {
  private readonly log = new Logger('LojasNosAplicativos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly modulos?: ModuloService,
  ) {}

  /** `lojaId` nulo: o aviso é da empresa inteira. */
  async recebe(tenantId: string, lojaId: string | null, tipo: TipoDoAviso): Promise<boolean> {
    if (!lojasNosAplicativosLigado()) return false;
    try {
      return await presidenteRecebe(this.db, this.modulos, tenantId, lojaId, tipo);
    } catch (e) {
      if (!semTabela(e)) this.log.warn(`não deu para ver se o presidente recebe o aviso: ${semOsDados(e)}`);
      return false;
    }
  }

  /** Fora da hora de avisar, o recado espera a manhã no relógio da loja. */
  quando(agora: Date, fuso: string | null): string {
    return naHoraDeAvisar(agora, fuso) ? 'O presidente recebe pelo Mister, com a prévia.' : 'O presidente recebe pelo Mister a partir das 9h, com a prévia.';
  }
}
