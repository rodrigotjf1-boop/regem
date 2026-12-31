import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { ModuloGuard } from '../../auth/modulo.guard';
import { RequireModulo } from '../../auth/require-modulo.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { MisterDecisaoService } from './mister-decisao.service';
import { MisterParaVoceService } from './mister-para-voce.service';
import { MisterQuadroService } from './quadro/quadro.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// MISTER › PARA VOCÊ (AG2; `mockups/regem-mister-para-voce.html`): o que espera uma resposta de quem está logado. Presidente e
// gerente, só na nuvem e só com o módulo ligado. Nenhuma rota recebe de quem é: é sempre de quem está logado, e o serviço
// confere de novo, no banco, o acesso e o que é dele. O corpo chega sem DTO de propósito: cada serviço lê só o campo que usa,
// confere o valor exato e recusa o resto (V158).
@Controller('mister/para-voce')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard, ModuloGuard)
export class MisterParaVoceController {
  constructor(
    private readonly paraVoce: MisterParaVoceService,
    private readonly decisao: MisterDecisaoService,
    private readonly quadro: MisterQuadroService,
  ) {}

  @Get()
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  listar(@CurrentUser() user: AuthUser, @Query('situacao') situacao?: string, @Query('area') area?: string, @Query('loja') loja?: string, @Query('busca') busca?: string) {
    return this.paraVoce.daTela(user, { situacao, area, loja, busca });
  }

  /** As áreas da loja. Com `area`, só ela: é o "Tentar de novo" da que não respondeu. */
  @Get('areas')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  areas(@CurrentUser() user: AuthUser, @Query('loja') loja?: string, @Query('area') area?: string) {
    return this.quadro.daTela(user, { loja, area });
  }

  /** Só o número, para o Painel e o menu. */
  @Get('contagem')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  contagem(@CurrentUser() user: AuthUser) {
    return this.paraVoce.contagem(user);
  }

  /** "Quando ele pode falar": o horário de ficar quieto e o que a pessoa calou. */
  @Get('quando')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  quando(@CurrentUser() user: AuthUser) {
    return this.paraVoce.quando(user);
  }

  @Patch('quieto')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  quieto(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.paraVoce.salvarQuieto(user, dto);
  }

  @Post('calados/:id/voltar')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  voltarAMandar(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.paraVoce.voltarAMandar(user, id);
  }

  @Post('voltar-avisos')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  voltarAReceber(@CurrentUser() user: AuthUser) {
    return this.paraVoce.voltarAReceber(user);
  }

  /** "O que o Mister faz por você": o que liga e desliga é da empresa, então só o presidente. */
  @Get('faz')
  @CloudOnly()
  @Roles('presidente')
  @RequireModulo('mister')
  faz(@CurrentUser() user: AuthUser) {
    return this.paraVoce.oQueFaz(user);
  }

  @Patch('faz/:id')
  @CloudOnly()
  @Roles('presidente')
  @RequireModulo('mister')
  ligarOuDesligar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.paraVoce.ligarOuDesligar(user, id, dto?.ligado);
  }

  /** "O que ela faria": a IA que escolhe o que vira mensagem, em teste. Só as decisões sobre o que chegou a quem está olhando. */
  @Get('decisoes')
  @CloudOnly()
  @Roles('presidente')
  @RequireModulo('mister')
  decisoes(@CurrentUser() user: AuthUser) {
    return this.decisao.daTela(user);
  }

  // ── um cartão ──

  @Get('itens/:id')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  detalhe(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.paraVoce.detalhe(user, id);
  }

  @Post('itens/:id/tocar')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  tocar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.paraVoce.tocar(user, id, dto?.botao);
  }

  @Post('itens/:id/ciente')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  ciente(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.paraVoce.ciente(user, id);
  }

  @Post('itens/:id/agora-nao')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  agoraNao(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.paraVoce.agoraNao(user, id, dto?.quando);
  }

  @Post('itens/:id/calar')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  calar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.paraVoce.calar(user, id, dto?.oque);
  }

  @Post('itens/:id/fez-falta')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  fezFalta(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.paraVoce.fezFalta(user, id, dto?.sim);
  }

  @Post('itens/:id/de-novo')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  deNovo(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.paraVoce.deNovo(user, id);
  }

  @Get('itens/:id/pin')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  verComPin(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.paraVoce.verComPin(user, id);
  }

  // O mesmo limite da página do link: o PIN tem 5 tentativas por pedido, e por minuto passam poucas.
  @Post('itens/:id/pin')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  autorizar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.paraVoce.autorizarComPin(user, id, dto ?? {});
  }

  @Post('itens/:id/pin/nao')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  naoAutorizar(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.paraVoce.recusarComPin(user, id);
  }
}
