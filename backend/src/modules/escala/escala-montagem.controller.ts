import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { EscalaMontagemService } from './escala-montagem.service';

/**
 * Montar a escala (fase E2, mig 606): o que entra, montar, acompanhar a montagem e publicar com o PIN de aprovação. Só na nuvem; o
 * presidente e o gerente que já podem criar escala (EC-8). O corpo é conferido campo a campo no serviço (V158) — por isso `unknown`.
 */
@Controller('escala')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente', 'gerente')
@RequirePerm('escalas', 'criar')
export class EscalaMontagemController {
  constructor(private readonly service: EscalaMontagemService) {}

  @Get('montar')
  preparo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null) {
    return this.service.preparo(user.tenantId, unidadeId);
  }

  @Post('montar')
  @HttpCode(202)
  @Throttle({ default: { ttl: 60000, limit: 12 } })
  montar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null, @Body() corpo: unknown) {
    return this.service.montar(user, unidadeId, corpo);
  }

  @Get('montagens/:id')
  ver(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null, @Param('id') id: string) {
    return this.service.ver(user.tenantId, unidadeId, id);
  }

  @Get('montagens/:id/pin')
  pin(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null, @Param('id') id: string) {
    return this.service.pinParaPublicar(user, unidadeId, id);
  }

  @Post('montagens/:id/publicar')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  publicar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.service.publicar(user, unidadeId, id, corpo);
  }
}
