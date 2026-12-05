import { Controller, Get, Inject, Logger, NotFoundException, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { EdgeService } from './edge.service';
import { saudeDoServidorLocal } from './saude-local';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R1-60: a saúde do servidor (cópia, disco, tamanho dos dados) pela API LOCAL — o painel do servidor da loja escolhe esta
// fonte (a nuvem segue com `minha-loja/servidor`). Só no servidor da loja (na nuvem, 404: lá a fonte é a batida). Mesmo acesso
// da rota da nuvem: só o presidente.
@Controller()
export class SaudeLocalController {
  private readonly logger = new Logger('SaudeLocal');

  constructor(
    private readonly edge: EdgeService,
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
  ) {}

  @Get('edge/saude')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('presidente')
  async saude() {
    if (!ehServidorLocal()) throw new NotFoundException();
    try {
      return await saudeDoServidorLocal(this.db, await this.edge.fusoDaLoja());
    } catch (e: any) {
      // Não li ≠ sem medição (V37): a tela fica com "Não deu para ver a saúde" e "Tentar de novo".
      this.logger.error(`edge/saude: ${e?.message ?? e}`);
      throw new ServiceUnavailableException('Não consegui ler a medição do servidor agora.');
    }
  }
}
