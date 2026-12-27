import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { PedidoManutencaoService, type QuemMuda } from './pedido-manutencao.service';

/* eslint-disable @typescript-eslint/no-explicit-any */
const CO = ['presidente', 'gerente'];
/** Quem muda, e em qual loja: a do seletor (o presidente) ou a da pessoa. */
const quem = (user: AuthUser, loja: string | null): QuemMuda => ({ tenantId: user.tenantId, atorId: user.colaboradorId ?? null, atorPerfil: user.categoria, loja });

@Controller('manutencao')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('manutencao')
export class PedidoManutencaoController {
  constructor(private readonly service: PedidoManutencaoService) {}

  // Qualquer colaborador registra um pedido de manutenção.
  @Post()
  criar(
    @CurrentUser() user: AuthUser,
    @Body() dto: any,
    @UnidadeAtual() atual: string | null,
  ) {
    return this.service.criar(user.tenantId, user.colaboradorId, dto, atual);
  }

  @Get()
  listar(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.service.listar(user.tenantId, atual);
  }

  // ---- Gestão (C&O / gerente delegado) ---- Cada um só alcança o pedido da loja em uso, como na lista.
  @Post(':id/delegar')
  @UseGuards(RolesGuard)
  @Roles(...CO)
  delegar(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.service.delegar(quem(user, atual), id, dto?.responsavelId);
  }

  @Post(':id/status')
  @UseGuards(RolesGuard)
  @Roles(...CO)
  status(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.service.mudarStatus(quem(user, atual), id, dto?.status, dto?.motivo);
  }

  @Post(':id/decisao-15d')
  @UseGuards(RolesGuard)
  @Roles(...CO)
  decisao(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.service.decidir15d(quem(user, atual), id, dto?.decisao);
  }

  @Post(':id/excluir')
  @UseGuards(RolesGuard)
  @Roles(...CO)
  excluir(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.service.excluir(quem(user, atual), id, dto?.motivo);
  }
}
