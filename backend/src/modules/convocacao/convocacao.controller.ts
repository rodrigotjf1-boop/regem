import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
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
import { ConvocacaoService } from './convocacao.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A convocação formal do intermitente (frente 3 da contratação, fase 7): a gaveta "Convocar" da Escala e Pessoas ›
// Contratação › Convocações. Só NUVEM (no servidor da loja o módulo não sobe: a Escala de lá mostra só as contagens). Só o
// presidente e o gerente com a permissão "Admissões" (a supervisão nunca), com o módulo "Contratação" ligado; o serviço
// confere o nível, a loja da linha e o módulo de novo (V96/V86/V130). A consulta e o corpo chegam crus e são conferidos pela
// classe da porta (V100/V158).
@Controller('convocacoes')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard, ModuloGuard)
@RequirePerm('admissoes')
@RequireModulo(MODULO_CONTRATACAO)
@Roles('presidente', 'gerente')
export class ConvocacaoController {
  constructor(private readonly convocacoes: ConvocacaoService) {}

  // A gaveta antes de convocar (sem gravar): as conferências, a mensagem que vai, o prazo e o botão.
  @Post('conferir')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  conferir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: any) {
    return this.convocacoes.conferir(user, unidade, corpo);
  }

  // "Convocar a Ana": grava e manda a jornada (o que não sai pelo WhatsApp da loja volta com o wa.me e o motivo).
  @Post()
  convocar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: any) {
    return this.convocacoes.convocar(user, unidade, corpo);
  }

  // Pessoas › Contratação › Convocações: as situações com a contagem, a busca e o período (pelo dia da loja).
  @Get()
  @Header('Cache-Control', 'no-store')
  listar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() consulta: any) {
    return this.convocacoes.listar(user, unidade, consulta ?? {});
  }

  // "Pede revisão: a mesma pessoa nos mesmos dias" (antes de `:id`, para não virar um id).
  @Get('repeticoes')
  @Header('Cache-Control', 'no-store')
  repeticoes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.convocacoes.repeticoes(user, unidade);
  }

  // A convocação, o histórico e, no turno aceito que não começou, a conta do desmarcar.
  @Get(':id')
  @Header('Cache-Control', 'no-store')
  ver(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.convocacoes.ver(user, unidade, id);
  }

  // "Desmarcar o turno" (com justo motivo) / "Desmarcar e registrar a multa".
  @Post(':id/desmarcar')
  @HttpCode(200)
  desmarcar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.convocacoes.desmarcar(user, unidade, id, corpo);
  }

  // O motivo da repetição (a mesma pessoa nos mesmos dias), gravado uma vez.
  @Post(':id/motivo')
  @HttpCode(200)
  motivo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.convocacoes.motivo(user, unidade, id, corpo);
  }
}
