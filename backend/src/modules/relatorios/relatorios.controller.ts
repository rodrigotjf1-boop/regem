import { Controller, Get, NotFoundException, Param, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { RelatoriosService } from './relatorios.service';

// Relatórios de venda — gestão (presidente/gerente/supervisão).
@Controller('relatorios')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente', 'gerente', 'supervisao')
@RequirePerm('relatorios_vendas')
export class RelatoriosController {
  constructor(private readonly service: RelatoriosService) {}

  // Vê valores em R$ conforme o perfil (permissão "ver_financeiro"). Sem ela, os
  // campos financeiros vêm anulados (RBAC no servidor, não no front).
  private verFin(user: AuthUser) {
    return !!user.permissoes?.ver_financeiro;
  }

  @Get('vendas')
  vendas(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('inicio') inicio?: string,
    @Query('fim') fim?: string,
  ) {
    // A conta oficial, a mesma do Painel (ERR-564). O "recebido" e a forma de pagamento continuam vindo das comandas.
    return this.service.vendasOficiais(user.tenantId, inicio, fim, this.verFin(user), atual);
  }

  @Get('produtos')
  produtos(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('inicio') inicio?: string,
    @Query('fim') fim?: string,
  ) {
    return this.service.produtos(user.tenantId, inicio, fim, this.verFin(user), atual);
  }

  @Get('atendentes')
  atendentes(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('inicio') inicio?: string,
    @Query('fim') fim?: string,
  ) {
    return this.service.atendentes(user.tenantId, inicio, fim, this.verFin(user), atual);
  }

  @Get('operacoes-caixa')
  operacoesCaixa(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('inicio') inicio?: string,
    @Query('fim') fim?: string,
  ) {
    return this.service.operacoesCaixa(user.tenantId, inicio, fim, this.verFin(user), atual);
  }

  @Get('balcao')
  balcao(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('inicio') inicio?: string,
    @Query('fim') fim?: string,
  ) {
    return this.service.detalheCanal(user.tenantId, 'balcao', inicio, fim, this.verFin(user), atual);
  }

  @Get('delivery')
  delivery(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('inicio') inicio?: string,
    @Query('fim') fim?: string,
  ) {
    return this.service.detalheCanal(user.tenantId, 'delivery', inicio, fim, this.verFin(user), atual);
  }

  // Conferência de valores por canal (mig 241): venda bruta, desconto por quem banca,
  // taxas e faturamento. Só lê as colunas novas — não altera nenhum relatório existente.
  // Quem vê relatórios mas não "Ver valores em R$" recebe só as quantidades: os valores vêm
  // anulados pelo servidor, como nas outras abas (REL-R1-04).
  @Get('conferencia-valores')
  conferenciaValores(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('inicio') inicio?: string,
    @Query('fim') fim?: string,
  ) {
    return this.service.conferenciaValores(user.tenantId, inicio, fim, this.verFin(user), atual);
  }

  @Get('ranking-produtos')
  ranking(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('inicio') inicio?: string,
    @Query('fim') fim?: string,
  ) {
    return this.service.rankingProdutos(user.tenantId, inicio, fim, this.verFin(user), atual);
  }

  @Get('turnos')
  turnos(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('inicio') inicio?: string,
    @Query('fim') fim?: string,
  ) {
    return this.service.turnos(user.tenantId, inicio, fim, this.verFin(user), atual);
  }

  @Get('turnos/:id')
  async turnoDetalhe(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string) {
    const cupom = await this.service.turnoDetalhe(user.tenantId, id, this.verFin(user), atual);
    // Turno de outra loja (ou que não existe): não é entregue — e a tela diz isso em vez de esperar.
    if (!cupom) throw new NotFoundException('Turno não encontrado nesta loja.');
    return cupom;
  }

  // Relatórios puramente financeiros — presidente/C&O apenas.
  @Get('faturamento')
  @RequirePerm('ver_financeiro')
  faturamento(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('inicio') inicio?: string,
    @Query('fim') fim?: string,
  ) {
    return this.service.faturamentoPeriodo(user.tenantId, inicio, fim, atual);
  }

  @Get('faturamento-delivery')
  @RequirePerm('ver_financeiro')
  faturamentoDelivery(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('inicio') inicio?: string,
    @Query('fim') fim?: string,
  ) {
    return this.service.faturamentoDelivery(user.tenantId, inicio, fim, atual);
  }

  @Get('producao')
  producao(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('inicio') inicio?: string,
    @Query('fim') fim?: string,
    @Query('agrupamento') agrupamento?: 'dia' | 'semana' | 'mes',
  ) {
    return this.service.producao(user.tenantId, inicio, fim, agrupamento, this.verFin(user), atual);
  }
}
