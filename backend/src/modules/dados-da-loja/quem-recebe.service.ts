import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { gerenciaRecebe, presidenteRecebe } from '../mister/presidente-recebe';
import { ModuloService } from '../modulo/modulo.service';
import { ehPresidente, semTabela } from './dados.comum';

/** O aviso do Mister sai mesmo? `true` = alguém recebe a mensagem em até um minuto (o da gerência, na hora). */
export interface ComOAviso { avisa?: boolean }

/**
 * A VERDADE SOBRE O AVISO: quem fez a parte da loja, e quem tocou em "Lembrar", fica sabendo se a mensagem sai pelo Mister ou se o outro só vai
 * ver na tela. É a mesma régua da entrega. Sem conseguir ler, `false`: a tela não promete o que não sabe. Sempre depois da gravação, e fora dela.
 *
 * Nada do Mister importa este módulo de volta: ele lê só as regras puras e o banco.
 */
@Injectable()
export class QuemRecebeService {
  private readonly log = new Logger('DadosDaLoja');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly modulos?: ModuloService,
  ) {}

  /** A gerência da loja recebe o "Lembrar"? */
  gerencia(tenantId: string, lojaId: string | null): Promise<boolean> {
    return this.ler(() => gerenciaRecebe(this.db, this.modulos, tenantId, lojaId, 'dados_parte_da_loja'));
  }

  /** A loja fez a parte dela. Quem não é o presidente leva a resposta com "ele recebe o aviso?"; o presidente já está olhando. */
  async daParteFeita<T extends object>(u: AuthUser, lojaId: string | null, feito: T): Promise<T & ComOAviso> {
    if (ehPresidente(u)) return feito;
    return { ...feito, avisa: await this.ler(() => presidenteRecebe(this.db, this.modulos, u.tenantId, lojaId, 'dados_pedido_pronto')) };
  }

  private async ler(f: () => Promise<boolean>): Promise<boolean> {
    try {
      return await f();
    } catch (e: any) {
      if (!semTabela(e)) this.log.warn(`não deu para ver quem recebe o aviso do pedido de dados (${e?.code ?? e?.cause?.code ?? 'erro'})`);
      return false;
    }
  }
}
