import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { DoacaoService } from './doacao.service';
import { SobraDoDiaService } from './sobra-do-dia.service';

// O QUE SOBROU HOJE, E A DOAÇÃO (protótipo `mockups/regem-quanto-preparar.html`, aba "O lixo", QP-9 e QP-12; mig 673): Estoque › Desperdício. Nas
// DUAS pontas: a loja responde também sem internet. Responde quem já registra desperdício, com a mesma permissão. As duas leituras dizem se as
// partes existem nesta instalação; desligadas, nada mais responde, e o Desperdício é o de sempre.
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('desperdicio')
export class SobraDoDiaController {
  constructor(
    private readonly sobra: SobraDoDiaService,
    private readonly doacao: DoacaoService,
  ) {}

  @Get('sobra-do-dia')
  tela(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.sobra.tela(user, unidade);
  }

  @Post('sobra-do-dia')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 60 } })
  responder(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.sobra.responder(user, unidade, corpo);
  }

  @Post('sobra-do-dia/nada')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  nada(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.sobra.nadaSobrou(user, unidade, corpo);
  }

  @Get('doacoes')
  doacoes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.doacao.listar(user, unidade);
  }

  @Get('doacoes/lotes')
  lotes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() consulta: unknown) {
    return this.doacao.lotes(user, unidade, consulta);
  }

  @Post('doacoes')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  doar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.doacao.registrar(user, unidade, corpo);
  }
}
