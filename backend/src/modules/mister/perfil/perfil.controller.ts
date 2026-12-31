import { Body, Controller, Delete, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { AuthUser } from '../../../auth/auth-user';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { ModuloGuard } from '../../../auth/modulo.guard';
import { PermissoesGuard } from '../../../auth/permissoes.guard';
import { RequireModulo } from '../../../auth/require-modulo.decorator';
import { Roles } from '../../../auth/roles.decorator';
import { RolesGuard } from '../../../auth/roles.guard';
import { CloudOnly } from '../../../common/cloud-only.decorator';
import { MisterPerfilTelaService } from './perfil.tela.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "O que ele aprendeu de mim" (PV2b): Mister › Jeito e memória. Nenhuma rota diz de quem é o perfil: é sempre o de quem está logado, e o presidente
// não tem como pedir o do gerente (D-AG-42). O corpo chega sem DTO de propósito: o serviço lê só os campos da tela e recusa o resto (V158).
@Controller('mister/perfil')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard, ModuloGuard)
export class MisterPerfilController {
  constructor(private readonly tela: MisterPerfilTelaService) {}

  @Get()
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  ver(@CurrentUser() user: AuthUser) {
    return this.tela.daTela(user);
  }

  /** "Dizer uma coisa". */
  @Post('linhas')
  @HttpCode(200)
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  dizer(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.tela.dizer(user, dto);
  }

  @Post('linhas/:id/mudar')
  @HttpCode(200)
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  mudar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.tela.mudar(user, id, dto);
  }

  @Delete('linhas/:id')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  apagar(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tela.apagar(user, id);
  }

  /** "É isso" e "Não é", no que ele percebeu. */
  @Post('linhas/:id/responder')
  @HttpCode(200)
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  responder(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.tela.responder(user, id, dto);
  }

  /** "Continua assim", no que ela disse há seis meses. */
  @Post('linhas/:id/continua')
  @HttpCode(200)
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  continua(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tela.continua(user, id);
  }

  @Post('mudancas/:id/desfazer')
  @HttpCode(200)
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  desfazer(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tela.desfazer(user, id);
  }

  /** Uma das três perguntas do primeiro dia. */
  @Post('comeco')
  @HttpCode(200)
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  comeco(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.tela.comeco(user, dto);
  }

  /** "Apagar tudo", sem volta. */
  @Delete()
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  apagarTudo(@CurrentUser() user: AuthUser) {
    return this.tela.apagarTudo(user);
  }
}
