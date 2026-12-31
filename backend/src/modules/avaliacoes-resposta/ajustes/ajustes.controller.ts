import { Body, Controller, Get, Header, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { IsBoolean, IsIn, ValidateIf } from 'class-validator';
import type { AuthUser } from '../../../auth/auth-user';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { Roles } from '../../../auth/roles.decorator';
import { RolesGuard } from '../../../auth/roles.guard';
import { CloudOnly } from '../../../common/cloud-only.decorator';
import { lerPelaPorta, semCampos } from '../dto/avaliacoes.dto';
import type { Ajuste } from '../problemas/limite';
import { AjustesDasAvaliacoesService } from './ajustes.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

const SeVier = () => ValidateIf((_o, v) => v !== undefined);
const Liga = (campo: string) => IsBoolean({ message: `${campo}: ligado ou desligado.` });

// Só o que mudou vem (V16), cada campo com o valor exato (V158). O limite da desculpa não passa por aqui: é `POST /quem-teve-problema/limite`, com o PIN.
export class AjustesDasAvaliacoesDto {
  @SeVier() @Liga('lerIfood') lerIfood?: boolean;
  @SeVier() @Liga('lerGoogle') lerGoogle?: boolean;
  @SeVier() @IsIn([2, 3, 5], { message: 'avisarAte: 2, 3, 5.' }) avisarAte?: Ajuste['avisarAte'];
  @SeVier() @IsIn(['proximo', 'formal'], { message: 'tom: proximo, formal.' }) tom?: Ajuste['tom'];
  @SeVier() @IsIn(['gerente', 'presidente'], { message: 'quemManda: gerente, presidente.' }) quemManda?: Ajuste['quemManda'];
  @SeVier() @Liga('soConversaAberta') soConversaAberta?: boolean;
  @SeVier() @Liga('resumoSemanal') resumoSemanal?: boolean;
}

// MISTER › AVISOS E RELATÓRIOS › "AVALIAÇÕES E CLIENTES" (mig 662). Só NUVEM, atrás da mesma chave das avaliações com resposta. Só do presidente.
@Controller('avaliacoes-ajustes')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('presidente')
export class AjustesDasAvaliacoesController {
  constructor(private readonly ajustes: AjustesDasAvaliacoesService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  ler(@CurrentUser() user: AuthUser, @Query() q: any) {
    semCampos(q);
    return this.ajustes.ler(user);
  }

  @Post()
  @HttpCode(200)
  salvar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    const d = lerPelaPorta(AjustesDasAvaliacoesDto, dto);
    return this.ajustes.salvar(user, {
      lerIfood: d.lerIfood, lerGoogle: d.lerGoogle, avisarAte: d.avisarAte, tom: d.tom, quemManda: d.quemManda, soConversaAberta: d.soConversaAberta, resumoSemanal: d.resumoSemanal,
    });
  }
}
