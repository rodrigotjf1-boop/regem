import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { AssistentesDeIaService } from './assistentes-de-ia.service';
import { GoogleDaVitrineService } from './google/google-da-vitrine.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DELIVERY › CONFIGURAÇÕES › INTEGRAÇÕES › ASSISTENTES DE IA (fase VI1, mig 655). Presidente e gerente, com a permissão da tela; o gerente vê a
// loja dele e pede, e só o presidente responde e tira o cardápio dos assistentes.
@Controller('assistentes-de-ia')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@CloudOnly()
export class AssistentesDeIaController {
  constructor(private readonly servico: AssistentesDeIaService, private readonly google: GoogleDaVitrineService) {}

  @Get()
  @Roles('presidente', 'gerente')
  @RequirePerm('loja')
  cartao(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.servico.cartao(user, atual);
  }

  @Patch('cardapios/:id')
  @Roles('presidente')
  @RequirePerm('loja')
  mudar(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: any) {
    return this.servico.mudar(user, id, dto);
  }

  @Post('pedidos')
  @HttpCode(200)
  @Roles('presidente', 'gerente')
  @RequirePerm('loja')
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  pedir(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Body() dto: any) {
    return this.servico.pedir(user, atual, dto);
  }

  @Patch('pedidos/:id')
  @Roles('presidente')
  @RequirePerm('loja')
  responder(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: any) {
    return this.servico.responder(user, id, dto);
  }

  // O antes e o depois de uma correção no Google, lidos agora. Nada muda lá (fase VI2).
  @Post('google/previa')
  @HttpCode(200)
  @Roles('presidente')
  @RequirePerm('loja')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  previa(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.google.previa(user, dto);
  }

  // Uma correção no Google, com o PIN de aprovação. Uma coisa por vez: não existe "corrigir tudo".
  @Post('google/corrigir')
  @HttpCode(200)
  @Roles('presidente')
  @RequirePerm('loja')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  corrigir(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.google.corrigir(user, dto);
  }

  // "Deixar assim" e "Voltar a comparar": a diferença entre o horário do balcão, no Google, e o da entrega, no cadastro. Nada muda em nenhum dos dois.
  @Post('google/deixar')
  @HttpCode(200)
  @Roles('presidente')
  @RequirePerm('loja')
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  deixar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.google.deixar(user, dto);
  }
}

// O CONTADOR DE CHEGADA. Sem entrada, como o cardápio: a página manda só o nome do assistente, de uma lista fechada. Nada do que identifica a
// pessoa ou o aparelho é lido nem gravado, e a resposta é a mesma para a loja que existe e para a que não existe.
@Controller('publico/cardapio')
@CloudOnly()
export class ChegadaDoAssistenteController {
  constructor(private readonly servico: AssistentesDeIaService) {}

  @Post(':token/chegada-assistente')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  chegou(@Param('token') token: string, @Body() dto: any) {
    return this.servico.chegou(token, dto?.assistente);
  }
}
