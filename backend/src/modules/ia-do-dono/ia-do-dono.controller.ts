import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { AutorizacaoDaIaService } from './autorizacao.service';
import { LigacoesDaIaService } from './ligacoes.service';
import { TelaDaIaService } from './tela.service';

/**
 * O Regem na IA do dono (fase VI3, mig 655) — as rotas da tela: Configurações › Aplicativos conectados e a página de autorizar. Sem `IA_DO_DONO=1`,
 * todas são 404. O gerente só pede a ligação dele e autoriza a que é dele; o resto é do presidente, conferido no serviço.
 */
@Controller('ia-do-dono')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente', 'gerente')
export class IaDoDonoController {
  constructor(
    private readonly tela: TelaDaIaService,
    private readonly ligacoes: LigacoesDaIaService,
    private readonly autorizacao: AutorizacaoDaIaService,
  ) {}

  @Get()
  quadro(@CurrentUser() user: AuthUser) {
    return this.tela.quadro(user);
  }

  @Get('consultas')
  @Roles('presidente')
  consultas(@CurrentUser() user: AuthUser, @Query() consulta: any) {
    return this.tela.consultas(user, { ...consulta });
  }

  @Post('ligacoes')
  @Roles('presidente')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  criar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.ligacoes.criar(user, dto);
  }

  @Patch('ligacoes/:id')
  @Roles('presidente')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  mudar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.ligacoes.mudar(user, id, dto);
  }

  @Post('ligacoes/:id/renovar')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  renovar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.ligacoes.renovar(user, id, dto);
  }

  @Post('ligacoes/:id/religar')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  religar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.ligacoes.religar(user, id, dto);
  }

  /** Sem PIN: parar nunca é difícil. */
  @Post('ligacoes/:id/desligar')
  @HttpCode(200)
  @Roles('presidente')
  desligar(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.ligacoes.desligar(user, id);
  }

  @Patch('ajustes')
  @Roles('presidente')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  ajustar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.ligacoes.ajustar(user, dto);
  }

  @Post('pedidos')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  pedir(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.ligacoes.pedir(user, dto);
  }

  @Post('pedidos/:id/agora-nao')
  @HttpCode(200)
  @Roles('presidente')
  recusar(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.ligacoes.recusarPedido(user, id);
  }

  /** A página de autorizar: o que a IA está pedindo. Só lê, e vai no corpo para o pedido não ficar no endereço. */
  @Post('autorizar/ler')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  ler(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.autorizacao.mostrar(user, dto);
  }

  @Post('autorizar')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  autorizar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.autorizacao.responder(user, dto);
  }
}
