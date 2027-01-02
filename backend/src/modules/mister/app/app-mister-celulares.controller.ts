import { Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { AuthUser } from '../../../auth/auth-user';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { ModuloGuard } from '../../../auth/modulo.guard';
import { PermissoesGuard } from '../../../auth/permissoes.guard';
import { RequireModulo } from '../../../auth/require-modulo.decorator';
import { Roles } from '../../../auth/roles.decorator';
import { RolesGuard } from '../../../auth/roles.guard';
import { CloudOnly } from '../../../common/cloud-only.decorator';
import { AppMisterCelularesService } from './app-mister-celulares.service';

// MISTER › PESSOAS, NA TELA DO REGEM (App F1): os celulares com o aplicativo. O presidente vê e desliga os de todos; o gerente, só os dele.
@Controller('mister/celulares')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard, ModuloGuard)
export class AppMisterCelularesController {
  constructor(private readonly celulares: AppMisterCelularesService) {}

  @Get()
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  daEmpresa(@CurrentUser() user: AuthUser) {
    return this.celulares.daEmpresa(user);
  }

  @Post(':id/desligar')
  @HttpCode(200)
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  desligar(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.celulares.desligar(user, id);
  }
}
