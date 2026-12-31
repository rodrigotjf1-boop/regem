import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../../auth/auth-user';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { ModuloGuard } from '../../../auth/modulo.guard';
import { PermissoesGuard } from '../../../auth/permissoes.guard';
import { RequireModulo } from '../../../auth/require-modulo.decorator';
import { Roles } from '../../../auth/roles.decorator';
import { RolesGuard } from '../../../auth/roles.guard';
import { CloudOnly } from '../../../common/cloud-only.decorator';
import { AutorizacoesService } from './autorizacoes.service';
import { AutorizacoesSozinhoService } from './sozinho.service';
import { AutorizacoesTelaService } from './tela.service';

// MISTER › AUTORIZAÇÕES (AG12, fases SQ1 e SQ2; `mockups/regem-mister-autorizacoes.html`). Presidente e gerente, só na nuvem e só com o
// módulo ligado; sem `MISTER_AUTORIZACOES=1`, toda porta responde que não existe. Quem decide o que cada um vê e faz é o serviço, com o
// acesso de agora: dar, mudar, renovar e fazer valer de novo são só do presidente, com o PIN; parar é sem o PIN.
//
// O corpo chega sem DTO de propósito: o serviço lê só os campos daquela porta, com o valor exato, e recusa o resto (V158).
const COM_PIN = { default: { ttl: 60_000, limit: 10 } };

@Controller('mister/autorizacoes')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard, ModuloGuard)
export class AutorizacoesController {
  constructor(
    private readonly autorizacoes: AutorizacoesService,
    private readonly tela: AutorizacoesTelaService,
    private readonly sozinho: AutorizacoesSozinhoService,
  ) {}

  @Get()
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  daTela(@CurrentUser() user: AuthUser) {
    return this.tela.daTela(user);
  }

  /** "Dar uma": o que se autoriza, onde ainda não vale, o que ele confere e o que a faz parar. */
  @Get('dar')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  paraDar(@CurrentUser() user: AuthUser) {
    return this.tela.paraDar(user);
  }

  /** A frase com o que a pessoa escolheu, a impressão que o PIN assina e quantas ainda viriam para ela. */
  @Get('frase')
  @CloudOnly()
  @Roles('presidente')
  @RequireModulo('mister')
  frase(@CurrentUser() user: AuthUser, @Query() q: Record<string, unknown>) {
    return this.autorizacoes.fraseParaAssinar(user, q);
  }

  /** "O que já sai sozinho": o que a loja deixou ligado por ajuste, com quanto saiu e o limite de cada um. Só leitura. */
  @Get('sozinho')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  jaSaiSozinho(@CurrentUser() user: AuthUser) {
    return this.sozinho.daTela(user);
  }

  @Get('ajustes')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  ajustes(@CurrentUser() user: AuthUser) {
    return this.autorizacoes.ajustes(user);
  }

  @Patch('ajustes')
  @CloudOnly()
  @Roles('presidente')
  @RequireModulo('mister')
  salvarAjustes(@CurrentUser() user: AuthUser, @Body() dto: unknown) {
    return this.autorizacoes.salvarAjustes(user, dto);
  }

  /** Assinar a frase, com o PIN: a nova, a de limite mudado, a renovada e a que volta a valer. */
  @Post()
  @CloudOnly()
  @Roles('presidente')
  @RequireModulo('mister')
  @Throttle(COM_PIN)
  assinar(@CurrentUser() user: AuthUser, @Body() dto: unknown) {
    return this.autorizacoes.assinar(user, dto);
  }

  @Post('parar-todas')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  pararTodas(@CurrentUser() user: AuthUser, @Body() dto: unknown) {
    return this.autorizacoes.pararTodas(user, dto);
  }

  /** O gerente pede ao presidente uma para a loja dele. */
  @Post('pedir')
  @CloudOnly()
  @Roles('gerente')
  @RequireModulo('mister')
  pedir(@CurrentUser() user: AuthUser, @Body() dto: unknown) {
    return this.autorizacoes.pedir(user, dto);
  }

  /** "Agora não", ao que o Mister ofereceu ou ao que o gerente pediu. */
  @Post('agora-nao')
  @CloudOnly()
  @Roles('presidente')
  @RequireModulo('mister')
  agoraNao(@CurrentUser() user: AuthUser, @Body() dto: unknown) {
    return this.autorizacoes.agoraNao(user, dto);
  }

  @Post('usos/:id/nao-era')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  naoEra(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: unknown) {
    return this.autorizacoes.naoEra(user, id, dto);
  }

  @Get(':id')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  daGaveta(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tela.daGaveta(user, id);
  }

  @Post(':id/parar')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  parar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: unknown) {
    return this.autorizacoes.parar(user, id, dto);
  }

  @Post(':id/nao-desta-vez')
  @CloudOnly()
  @Roles('presidente')
  @RequireModulo('mister')
  naoDestaVez(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: unknown) {
    return this.autorizacoes.naoDestaVez(user, id, dto);
  }
}
