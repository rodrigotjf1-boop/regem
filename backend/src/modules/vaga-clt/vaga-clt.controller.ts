import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { ModuloGuard } from '../../auth/modulo.guard';
import { RequireModulo } from '../../auth/require-modulo.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { MODULO_VAGAS } from '../vagas/pagina-para-o-robo';
import { VagaCltService } from './vaga-clt.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A vaga CLT que nasce da Escala (frente 1 da contratação, mig 581). Só NUVEM. Como Pessoas › Candidatos: a permissão
// `candidatos` e o módulo "Vagas e candidatos" ligado na loja. A faixa da Escala, a prévia e a publicação são do
// presidente e do gerente (quem abre a vaga); a lista das vagas abertas segue quem vê Candidatos.
@Controller('vagas-clt')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard, ModuloGuard)
@RequirePerm('candidatos')
@RequireModulo(MODULO_VAGAS)
export class VagaCltController {
  constructor(private readonly vagas: VagaCltService) {}

  // A faixa de Candidatos: as vagas da situação pedida (padrão: abertas) das lojas em uso.
  @Get()
  lista(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query('situacao') situacao?: string) {
    return this.vagas.lista(user.tenantId, unidade, situacao);
  }

  // A faixa da Escala: os turnos em aberto há 4 semanas seguidas (recalculados ao abrir) e as vagas publicadas na semana.
  @Get('turnos-em-aberto')
  @Roles('presidente', 'gerente')
  turnos(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.vagas.turnosEmAberto(user.tenantId, unidade);
  }

  // A prévia da gaveta "Abrir vaga CLT": a lista "O que o Regem confere" e as contas, sem gravar nada.
  @Post('conferir')
  @HttpCode(200)
  @Roles('presidente', 'gerente')
  conferir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.vagas.conferir(user.tenantId, unidade, dto);
  }

  // Publicar: confere de novo no servidor e grava a vaga (qualquer regra que não passa = 400 com a lista).
  @Post()
  @Roles('presidente', 'gerente')
  publicar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.vagas.publicar(user, unidade, dto);
  }
}
