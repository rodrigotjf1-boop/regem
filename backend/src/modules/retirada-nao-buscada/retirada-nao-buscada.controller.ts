import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { SyncCtx, SyncCtxData, SyncTokenGuard } from '../sync/sync-token.guard';
import { RetiradaNaoBuscadaService } from './retirada-nao-buscada.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A RETIRADA QUE NINGUÉM BUSCA (mig 629): a lista de Clientes, a decisão sobre o cliente e o "Esperar mais 10 min" do cartão.
@Controller('delivery')
export class RetiradaNaoBuscadaController {
  constructor(
    private readonly retirada: RetiradaNaoBuscadaService,
    private readonly events: EventEmitter2,
  ) {}

  private readonly emitir = (evento: string, dados: any) => this.events.emit(evento, dados);

  // Clientes › Retiradas não buscadas: quem deixou pedido sem buscar, por loja, com a situação e o motivo.
  @Get('retirada/nao-buscadas')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('delivery')
  lista(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.retirada.lista(user.tenantId, unidade);
  }

  // "Liberar" e "Bloquear", com o motivo. Corpo: { telefone, unidadeId?, situacao: 'liberado' | 'bloqueado', motivo }.
  @Post('retirada/nao-buscadas/decidir')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles('presidente', 'gerente')
  @RequirePerm('delivery')
  decidir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.retirada.decidir(user, unidade, dto);
  }

  // A espera e o cliente de um pedido só (o detalhe do painel e o caso do Atendimento).
  @Get('pedidos/:id/retirada')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  doPedido(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.retirada.doPedido(user.tenantId, unidade, id);
  }

  // "Esperar mais 10 min". No servidor da loja, pede à nuvem (é ela que escreve a espera).
  @Post('pedidos/:id/retirada/esperar')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  esperar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.retirada.esperarMais(this.emitir, user.tenantId, id, { id: user.colaboradorId, unidadeId: unidade });
  }

  // O servidor da loja pedindo o mesmo (token do servidor; a empresa e a loja vêm do token). Corpo: { pedidoId, quemId }.
  @Post('retirada/esperar/loja')
  @HttpCode(200)
  @CloudOnly()
  @UseGuards(SyncTokenGuard)
  esperarDaLoja(@SyncCtx() ctx: SyncCtxData, @Body() dto: any) {
    return this.retirada.esperarMais(this.emitir, ctx.tenantId, dto?.pedidoId, {
      id: typeof dto?.quemId === 'string' ? dto.quemId : null,
      unidadeId: ctx.unidadeId ?? null,
    });
  }
}
