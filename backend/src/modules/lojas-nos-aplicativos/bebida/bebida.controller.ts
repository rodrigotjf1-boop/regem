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
import { BebidaPelaInternetService } from './bebida.service';

const UM_TOQUE = { default: { ttl: 60_000, limit: 30 } };

// A BEBIDA ALCOÓLICA PELA INTERNET (protótipo `mockups/regem-lojas-nos-aplicativos.html`, AP-12 e AP-13; migs 661 e 666): Cadastros › Cardápio ›
// "Bebida alcoólica". Só NUVEM: o cardápio digital e a escolha vivem nela. NÃO depende de `LOJAS_NOS_APLICATIVOS`: a regra vale para toda empresa
// que vende bebida pela internet, com a chave ou sem ela.
//
// O presidente e o gerente leem e marcam as bebidas; o gerente, só as da loja dele. A escolha, com o PIN, e a via são do presidente.
@Controller('lojas-nos-aplicativos/bebida')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente', 'gerente')
@RequirePerm('loja')
export class BebidaController {
  constructor(private readonly bebida: BebidaPelaInternetService) {}

  @Get()
  ler(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.bebida.ler(user, unidade);
  }

  @Get('pin')
  @Roles('presidente')
  oPin(@CurrentUser() user: AuthUser) {
    return this.bebida.paginaDoPin(user);
  }

  @Post('escolha')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(UM_TOQUE)
  escolher(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.bebida.escolher(user, unidade, corpo);
  }

  @Post('produtos/:id')
  @HttpCode(200)
  @Throttle(UM_TOQUE)
  marcar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id', ParseUUIDPipe) id: string, @Body() corpo: unknown) {
    return this.bebida.marcar(user, unidade, id, corpo);
  }

  @Post('via')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(UM_TOQUE)
  via(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.bebida.via(user, unidade, corpo);
  }
}
