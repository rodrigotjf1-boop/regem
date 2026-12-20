import { Body, Controller, Get, Header, Param, Post, Query, UseGuards } from '@nestjs/common';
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
import { MODULO_CONTRATACAO } from '../admissao/contratar';
import { OfertaService } from './oferta.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O turno oferecido aos intermitentes (frente 3 da contratação, fase 6): a gaveta "Oferecer aos intermitentes" da Escala. Só
// NUVEM (no servidor da loja o módulo não sobe: a Escala de lá mostra só as contagens, que descem). Só o presidente e o
// gerente com a permissão "Admissões" (a supervisão nunca), com o módulo "Contratação" ligado; o serviço confere o nível e a
// loja do turno de novo (V96/V86). A consulta e o corpo chegam crus e são conferidos pela classe da porta (V100/V158).
@Controller('turnos-oferecidos')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard, ModuloGuard)
@RequirePerm('admissoes')
@RequireModulo(MODULO_CONTRATACAO)
@Roles('presidente', 'gerente')
export class OfertaController {
  constructor(private readonly ofertas: OfertaService) {}

  // A gaveta antes de oferecer (sem gravar): o turno, a antecedência, o prazo, quem recebe, a mensagem e o custo.
  @Get('previa')
  @Header('Cache-Control', 'no-store')
  previa(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() consulta: any) {
    return this.ofertas.previa(user, unidade, consulta ?? {});
  }

  // As contagens do turno oferecido e "Quem disse que pode".
  @Get(':id')
  @Header('Cache-Control', 'no-store')
  ver(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.ofertas.ver(user, unidade, id);
  }

  // "Oferecer o turno": grava a oferta e manda o aviso (o que não sai pelo WhatsApp da loja volta com o wa.me de cada pessoa).
  @Post()
  oferecer(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: any) {
    return this.ofertas.oferecer(user, unidade, corpo);
  }
}
