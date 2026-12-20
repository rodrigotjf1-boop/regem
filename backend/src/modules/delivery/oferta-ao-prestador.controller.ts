import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { SyncCtx, SyncCtxData, SyncTokenGuard } from '../sync/sync-token.guard';
import { EmpresaDaLojaGuard } from '../whatsapp/whatsapp-da-loja.controller';
import { consultaDasOfertas, corpoDaOferta, corpoDaOfertaDaLoja, corpoDoCancelamentoDaLoja } from './oferta-ao-prestador';
import { OfertaAoPrestadorService } from './oferta-ao-prestador.service';

// O PEDIDO OFERECIDO AO MEI PRESTADOR no "Quem leva?" (frente 5 da contratação, CI-10 — ver `oferta-ao-prestador.service.ts`).
//  • A tela, nos dois lados: quem despacha hoje (a permissão `delivery`), com a loja pelo `@UnidadeAtual()`.
//  • O servidor da loja pede à nuvem (`…/loja`; as ofertas só existem lá — V37): o token do servidor dá a empresa e a loja, e a
//    empresa tem de ser a do colaborador logado lá (`EmpresaDaLojaGuard`).
// Todo corpo e toda consulta passam pela porta (`oferta-ao-prestador.ts`, V158). O app do entregador fica em
// `modules/entregador/oferta-no-app.controller.ts`.
@Controller('delivery')
export class OfertaAoPrestadorController {
  constructor(private readonly ofertas: OfertaAoPrestadorService) {}

  /** A última oferta de cada pedido (o "Quem leva?" relê enquanto espera a resposta). `semConexao` = a loja não falou com a nuvem. */
  @Get('ofertas')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  listar(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Query() q: unknown) {
    return this.ofertas.listar(user.tenantId, atual, consultaDasOfertas(q).pedidos);
  }

  @Post('ofertas')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  oferecer(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Body() dto: unknown) {
    return this.ofertas.oferecer(user, atual, corpoDaOferta(dto));
  }

  /** "Desistir da oferta": só enquanto ele não aceitou. */
  @Post('ofertas/:id/cancelar')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  cancelar(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.ofertas.cancelar(user, atual, id);
  }

  // ── O servidor da loja pedindo à nuvem ────────────────────────────────────────────────────────────────────────────────────

  /** A disponibilidade do MEI e a pasta do motofrete de cada entregador da empresa: o "Quem leva?" do servidor da loja. */
  @Get('entregadores-para-despacho/loja')
  @CloudOnly()
  @UseGuards(SyncTokenGuard, EmpresaDaLojaGuard)
  situacaoParaALoja(@SyncCtx() ctx: SyncCtxData) {
    return this.ofertas.situacaoParaALoja(ctx.tenantId);
  }

  @Get('ofertas/loja')
  @CloudOnly()
  @UseGuards(SyncTokenGuard, EmpresaDaLojaGuard)
  async listarDaLoja(@SyncCtx() ctx: SyncCtxData, @Query() q: unknown) {
    return { ofertas: await this.ofertas.listarNaNuvem(ctx.tenantId, ctx.unidadeId ?? null, consultaDasOfertas(q).pedidos) };
  }

  @Post('ofertas/loja')
  @HttpCode(200)
  @CloudOnly()
  @UseGuards(SyncTokenGuard, EmpresaDaLojaGuard)
  async oferecerDaLoja(@SyncCtx() ctx: SyncCtxData, @Body() dto: unknown) {
    const { atorId, ...d } = corpoDaOfertaDaLoja(dto);
    return this.ofertas.oferecerNaNuvem(ctx.tenantId, ctx.unidadeId ?? null, d, await this.ofertas.atorDaLoja(ctx.tenantId, atorId), true);
  }

  @Post('ofertas/:id/cancelar/loja')
  @HttpCode(200)
  @CloudOnly()
  @UseGuards(SyncTokenGuard, EmpresaDaLojaGuard)
  async cancelarDaLoja(@SyncCtx() ctx: SyncCtxData, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: unknown) {
    const { atorId } = corpoDoCancelamentoDaLoja(dto);
    return this.ofertas.cancelarNaNuvem(ctx.tenantId, ctx.unidadeId ?? null, id, await this.ofertas.atorDaLoja(ctx.tenantId, atorId));
  }
}
