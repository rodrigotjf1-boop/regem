import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../../auth/auth-user';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../../auth/permissoes.guard';
import { RequirePerm } from '../../../auth/require-perm.decorator';
import { Roles } from '../../../auth/roles.decorator';
import { RolesGuard } from '../../../auth/roles.guard';
import { UnidadeAtual } from '../../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../../common/cloud-only.decorator';
import { CancelamentosService } from './cancelamentos.service';

const UM_TOQUE = { default: { ttl: 60_000, limit: 30 } };

// OS CANCELAMENTOS PARA CONTESTAR (protótipo `mockups/regem-lojas-nos-aplicativos.html`, AP-8 a AP-11; mig 661): a parte nova de Atendimento. Só
// NUVEM, como o módulo inteiro. A permissão é a do Atendimento ("Pedidos"), e não a da Gestão do catálogo: quem mexe aqui é quem cuida dos casos.
//
// O presidente e o gerente fazem o mesmo, e nada pede o PIN: aqui só se guarda o que a pessoa fez no aplicativo. O gerente vê só a loja dele, e o
// valor em reais não vai no que ele recebe. Sem `LOJAS_NOS_APLICATIVOS=1`, toda rota recusa com 409, menos `disponivel`.
@Controller('lojas-nos-aplicativos/cancelamentos')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente', 'gerente')
@RequirePerm('pedidos')
export class CancelamentosController {
  constructor(private readonly cancelamentos: CancelamentosService) {}

  /** Quem atende também pergunta: o aviso antes de aceitar um acordo aparece para todos. A lista, só para o presidente e o gerente. */
  @Get('disponivel')
  @Roles('presidente', 'gerente', 'supervisao', 'execucao')
  disponivel(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.cancelamentos.disponivel(user, unidade);
  }

  @Get()
  ler(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.cancelamentos.ler(user, unidade);
  }

  @Get(':id')
  abrir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id', ParseUUIDPipe) id: string) {
    return this.cancelamentos.abrir(user, unidade, id);
  }

  @Post(':id/contestei')
  @HttpCode(200)
  @Throttle(UM_TOQUE)
  contestei(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id', ParseUUIDPipe) id: string, @Body() corpo: unknown) {
    return this.cancelamentos.contestei(user, unidade, id, corpo);
  }

  @Post(':id/respondeu')
  @HttpCode(200)
  @Throttle(UM_TOQUE)
  respondeu(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id', ParseUUIDPipe) id: string, @Body() corpo: unknown) {
    return this.cancelamentos.respondeu(user, unidade, id, corpo);
  }

  @Post(':id/voltou')
  @HttpCode(200)
  @Throttle(UM_TOQUE)
  voltou(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id', ParseUUIDPipe) id: string, @Body() corpo: unknown) {
    return this.cancelamentos.voltou(user, unidade, id, corpo);
  }

  @Post(':id/largar')
  @HttpCode(200)
  @Throttle(UM_TOQUE)
  largar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id', ParseUUIDPipe) id: string, @Body() corpo: unknown) {
    return this.cancelamentos.largar(user, unidade, id, corpo);
  }

  @Post(':id/motivo')
  @HttpCode(200)
  @Throttle(UM_TOQUE)
  motivo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id', ParseUUIDPipe) id: string, @Body() corpo: unknown) {
    return this.cancelamentos.motivo(user, unidade, id, corpo);
  }

  @Post(':id/desfazer')
  @HttpCode(200)
  @Throttle(UM_TOQUE)
  desfazer(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id', ParseUUIDPipe) id: string, @Body() corpo: unknown) {
    return this.cancelamentos.desfazer(user, unidade, id, corpo);
  }
}
