import { Body, Controller, Get, Header, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { SangriasService } from './sangrias.service';

const verValores = (user: AuthUser): boolean => user.categoria === 'presidente' || user.permissoes?.ver_financeiro === true;

// Financeiro › Sangrias e gastos (protótipo `mockups/regem-sangrias-e-gastos.html`, SG-9): o presidente e o gerente com a permissão Financeiro.
// Só na nuvem, onde a lista de tipos é escrita; o caixa da loja lê os tipos pelo turno aberto (`GET financeiro/caixa`).
@Controller('financeiro/sangrias')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente', 'gerente')
@RequirePerm('financeiro')
export class SangriasController {
  constructor(private readonly service: SangriasService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  listar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query('inicio') inicio?: string, @Query('fim') fim?: string) {
    return this.service.listar(user.tenantId, unidade, verValores(user), inicio, fim);
  }

  @Get('tipos')
  @Header('Cache-Control', 'no-store')
  tipos(@CurrentUser() user: AuthUser) {
    return this.service.tipos(user.tenantId);
  }

  @Post('tipos')
  criarTipo(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.criarTipo(user, dto);
  }

  @Post('tipos/sugeridos')
  comecarComOsSugeridos(@CurrentUser() user: AuthUser) {
    return this.service.comecarComOsSugeridos(user);
  }

  @Patch('tipos/:id')
  mudarTipo(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.service.mudarTipo(user, id, dto);
  }

  @Post(':id/tipo')
  dizerTipo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.service.dizerTipo(user, unidade, verValores(user), id, dto);
  }
}
