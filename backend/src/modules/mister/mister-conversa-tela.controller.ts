import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, StreamableFile, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { ModuloGuard } from '../../auth/modulo.guard';
import { RequireModulo } from '../../auth/require-modulo.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { MisterConversaTelaService } from './mister-conversa-tela.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONVERSA COM O MISTER NA TELA (AG2). Presidente e gerente, só na nuvem e só com o módulo ligado. Nenhuma rota recebe de quem
// é a conversa: é sempre de quem está logado. O corpo chega sem DTO de propósito: o serviço lê só o campo que usa, confere o
// valor exato e recusa o resto (V158).
@Controller('mister/conversar')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard, ModuloGuard)
export class MisterConversaTelaController {
  constructor(private readonly conversa: MisterConversaTelaService) {}

  @Get()
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  ler(@CurrentUser() user: AuthUser, @Query('antes') antes?: string) {
    return this.conversa.ler(user, antes);
  }

  @Post()
  @HttpCode(200)
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  mandar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.conversa.mandar(user, dto);
  }

  @Post('tocar')
  @HttpCode(200)
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  tocar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.conversa.tocar(user, dto);
  }

  /** O gráfico ou o PDF de uma resposta, só para quem a recebeu. */
  @Get('arquivo/:id')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async arquivo(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const a = await this.conversa.arquivo(user, id);
    return new StreamableFile(a.dados, { type: a.tipo, disposition: `inline; filename="${a.nome.replace(/[^\w.-]+/g, '-')}"`, length: a.dados.length });
  }
}
