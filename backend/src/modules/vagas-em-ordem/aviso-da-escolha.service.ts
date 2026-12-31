import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { semTabela } from '../contas-a-pagar/contas.comum';
import { gerenciaRecebe, presidenteRecebe } from '../mister/presidente-recebe';
import { ModuloService } from '../modulo/modulo.service';
import { ehPresidente, linhas, oErro } from './vagas-em-ordem.comum';

/**
 * "EU AVISO QUANDO A PESSOA ESCOLHER" (CV5) só se diz quando é verdade: quem convidou recebe o aviso das vagas pelo Mister, pela mesma régua da entrega (o
 * módulo, a regra da empresa e o WhatsApp ligado). Sem conseguir ler, não: a tela diz onde a escolha aparece.
 *
 * Só a porta da tela usa: `vagas-pelo-mister.service.ts` não importa este arquivo, porque ele conhece o Mister.
 */
@Injectable()
export class AvisoDaEscolhaService {
  private readonly log = new Logger('VagasEmOrdem');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly modulos: ModuloService,
  ) {}

  /** `vagaId`: a vaga do convite, que já passou pela porta. */
  async chegaA(u: AuthUser, vagaId: string): Promise<boolean> {
    try {
      const [v] = linhas(await this.db.execute(sql`select unidade_id::text as loja from vaga_aberta where id = ${vagaId}::uuid and tenant_id = ${u.tenantId}::uuid`));
      return !!v && (await (ehPresidente(u) ? presidenteRecebe : gerenciaRecebe)(this.db, this.modulos, u.tenantId, v.loja, 'vagas_fichas'));
    } catch (e) {
      if (!semTabela(e)) this.log.warn(`não deu para ver quem recebe o aviso da escolha: ${oErro(e)}`);
      return false;
    }
  }
}
