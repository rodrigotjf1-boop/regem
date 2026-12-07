/* eslint-disable @typescript-eslint/no-explicit-any */
import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { TempoAjustesService } from './tempo-ajustes.service';

// OS AJUSTES DO TEMPO ESTIMADO DA LOJA — Delivery › Configurações › "Tempo estimado automático" (F2b, mig 561; a tela espera o
// protótipo). Só na NUVEM, como os ajustes do atendimento (no servidor da loja a tela abre pela nuvem). Ver: presidente,
// gerente e supervisão (a supervisão só vê — o protótipo); salvar: presidente e gerente.
@Controller('tempo-estimado')
export class TempoEstimadoController {
  constructor(private readonly ajustes: TempoAjustesService) {}

  @Get('ajustes')
  @CloudOnly()
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('delivery')
  ler(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null) {
    return this.ajustes.ler(user.tenantId, unidadeId);
  }

  /** O relatório do modo sombra (o cartão "Modo sombra" e a gaveta "Ver o relatório"): só contagens e tempos, sem dado pessoal. */
  @Get('sombra')
  @CloudOnly()
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('delivery')
  sombra(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null) {
    return this.ajustes.sombra(user.tenantId, unidadeId);
  }

  @Put('ajustes')
  @CloudOnly()
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles('presidente', 'gerente')
  @RequirePerm('delivery')
  salvar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null, @Body() dto: any) {
    return this.ajustes.salvar(user, unidadeId, dto);
  }
}
