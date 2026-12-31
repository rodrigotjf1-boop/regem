import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { PreparoAjustesService } from './preparo-ajustes.service';
import { PreparoDitoService } from './preparo-dito.service';
import { PreparoOrdensService } from './preparo-ordens.service';
import { PreparoService } from './preparo.service';

// QUANTO PREPARAR (protótipo `mockups/regem-quanto-preparar.html`, QP-1 a QP-7 e QP-12; mig 653): Tarefas › Pedidos de produção, partes
// "Preparo de hoje", "Previsto e real" e "Ajustes". Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`.
//
// Vê e abre as ordens quem já vê e abre as de Pedidos de produção, com a mesma permissão. A hora de um item e o que houve num dia são do
// presidente e do gerente; os ajustes, só do presidente: quem confere é o serviço. Cada corpo é conferido campo a campo
// (`dto/preparo.dto.ts`), e sem `QUANTO_PREPARAR=1` toda rota daqui responde que não existe, menos `disponivel`.
@Controller('quanto-preparar')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('producao_kds')
export class PreparoController {
  constructor(
    private readonly tela: PreparoService,
    private readonly ordens: PreparoOrdensService,
    private readonly dito: PreparoDitoService,
    private readonly ajustes: PreparoAjustesService,
  ) {}

  /** Sem banco: a tela pergunta antes de mostrar qualquer coisa daqui. */
  @Get('disponivel')
  disponivel() {
    return this.tela.disponivel();
  }

  @Get()
  lista(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.tela.lista(user, unidade);
  }

  /** A conta de um item, linha por linha, e o que ela errou nele. */
  @Get('item')
  item(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() consulta: unknown) {
    return this.tela.item(user, unidade, consulta);
  }

  @Get('previsto-e-real')
  acertos(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.tela.acertos(user, unidade);
  }

  /** As ordens da lista, com as quantidades conferidas. O segundo toque encontra as do primeiro. */
  @Post('ordens')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  abrir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.ordens.abrir(user, unidade, corpo);
  }

  /** Uma ordem com a quantidade que a pessoa decidiu, e o porquê. */
  @Post('ordem')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  abrirUma(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.ordens.abrirUma(user, unidade, corpo);
  }

  @Post('tem')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 60 } })
  oQueTem(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.dito.oQueTem(user, unidade, corpo);
  }

  @Put('item')
  @Throttle({ default: { ttl: 60_000, limit: 60 } })
  mudarItem(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.dito.mudarItem(user, unidade, corpo);
  }

  @Post('dias')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  anotar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.dito.anotar(user, unidade, corpo);
  }

  @Delete('dias/:id')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  desfazer(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.dito.desfazer(user, unidade, id);
  }

  @Get('ajustes')
  lerAjustes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.ajustes.ler(user, unidade);
  }

  @Put('ajustes')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  salvarAjustes(@CurrentUser() user: AuthUser, @Body() corpo: unknown) {
    return this.ajustes.salvar(user, corpo);
  }
}
