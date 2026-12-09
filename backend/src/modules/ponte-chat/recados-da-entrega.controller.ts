import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { SyncCtx, SyncCtxData, SyncTokenGuard } from '../sync/sync-token.guard';
import { EmpresaDaLojaGuard } from '../whatsapp/whatsapp-da-loja.controller';
import { RecadosDaEntregaService, unidadeDaConsulta } from './recados-da-entrega.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O RECADO DO CLIENTE À ENTREGA NA TELA DA LOJA (F2b da Q9, mig 571 — ver `recados-da-entrega.service.ts`).
//  • A tela (Painel do Delivery e o "Quem leva?"): a MESMA permissão da lista de pedidos do Painel (`delivery`), a loja pelo
//    `@UnidadeAtual()`.
//  • O servidor da loja pede à nuvem (a tabela mora só lá — V37): o token do servidor dá a empresa, e ela tem de ser a do
//    colaborador logado lá (`EmpresaDaLojaGuard`). Caminho próprio (`…-da-loja`): nunca cai no `:id` das rotas da tela.
@Controller('delivery')
export class RecadosDaEntregaController {
  constructor(private readonly recados: RecadosDaEntregaService) {}

  @Get('recados-da-entrega')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  abertos(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.recados.abertos(user, atual);
  }

  @Post('recados-da-entrega/:id/visto')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  visto(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.recados.visto(user, atual, id, dto);
  }

  @Get('recados-da-entrega-da-loja')
  @CloudOnly()
  @UseGuards(SyncTokenGuard, EmpresaDaLojaGuard)
  abertosDaLoja(@SyncCtx() ctx: SyncCtxData, @Query('unidade') unidade?: unknown) {
    return this.recados.abertosNaEmpresa(ctx.tenantId, unidadeDaConsulta(unidade));
  }

  @Post('recados-da-entrega-da-loja/visto')
  @HttpCode(200)
  @CloudOnly()
  @UseGuards(SyncTokenGuard, EmpresaDaLojaGuard)
  vistoDaLoja(@SyncCtx() ctx: SyncCtxData, @Body() dto: any) {
    return this.recados.vistoVindoDaLoja(ctx.tenantId, dto);
  }
}
