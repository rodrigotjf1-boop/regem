import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { EscalaRegrasDaLojaService, type CorpoDaRegra } from './escala-regras-da-loja.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Regras da escala da loja e a conferência do período (fase E1 da escala montada pela conversa, mig 604). Só na nuvem (a
 * tabela não desce à loja); só o presidente e o gerente (a supervisão e a execução não veem as regras da loja). O corpo é
 * conferido campo a campo no serviço (V158) — por isso `any` aqui, sem o DTO do `whitelist` que descartaria calado.
 */
@Controller('escala')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente', 'gerente')
@RequirePerm('escalas')
export class EscalaRegrasDaLojaController {
  constructor(private readonly service: EscalaRegrasDaLojaService) {}

  @Get('regras-da-loja')
  listar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null) {
    return this.service.listar(user.tenantId, unidadeId);
  }

  @Post('regras-da-loja')
  @RequirePerm('escalas', 'criar')
  criar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null, @Body() corpo: CorpoDaRegra) {
    return this.service.criar(user, unidadeId, corpo);
  }

  /** O "Está certo" da conversa: as regras conferidas nos cartões, de uma vez. */
  @Post('regras-da-loja/conjunto')
  @RequirePerm('escalas', 'criar')
  guardarConjunto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null, @Body() corpo: unknown) {
    return this.service.guardarConjunto(user, unidadeId, corpo);
  }

  @Patch('regras-da-loja/:id')
  @RequirePerm('escalas', 'editar')
  mudar(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidadeId: string | null,
    @Param('id') id: string,
    @Body() corpo: CorpoDaRegra,
  ) {
    return this.service.mudar(user, unidadeId, id, corpo);
  }

  @Delete('regras-da-loja/:id')
  @RequirePerm('escalas', 'excluir')
  excluir(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidadeId: string | null,
    @Param('id') id: string,
    @Query('versao') versao: string,
  ) {
    return this.service.excluir(user, unidadeId, id, versao);
  }

  @Get('conferir')
  conferir(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidadeId: string | null,
    @Query('de') de: string,
    @Query('ate') ate: string,
  ) {
    return this.service.conferir(user.tenantId, unidadeId, de, ate);
  }
}
