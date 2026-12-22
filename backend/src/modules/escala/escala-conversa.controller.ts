import { Body, Controller, Get, HttpCode, Patch, Post, UseGuards } from '@nestjs/common';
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
import { EscalaConversaService } from './escala-conversa.service';

/**
 * A conversa da escala (fase E4, mig 606): a pessoa escreve, a IA da empresa propõe as regras e a tela mostra os cartões. Só na
 * nuvem; conversa quem monta a escala (o presidente e o gerente), e só o presidente liga — é gasto da empresa (EC-10). Guardar é
 * outra rota (`regras-da-loja/conjunto`), pelo toque da pessoa. O corpo é conferido campo a campo no serviço (V158).
 */
@Controller('escala')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente', 'gerente')
@RequirePerm('escalas', 'criar')
export class EscalaConversaController {
  constructor(private readonly service: EscalaConversaService) {}

  @Get('conversa')
  estado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null) {
    return this.service.estado(user, unidadeId);
  }

  @Patch('conversa')
  @Roles('presidente')
  ligar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null, @Body() corpo: unknown) {
    return this.service.ligar(user, unidadeId, corpo);
  }

  @Post('entender')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 12 } })
  entender(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null, @Body() corpo: unknown) {
    return this.service.entender(user, unidadeId, corpo);
  }
}
