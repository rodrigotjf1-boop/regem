import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { LixoAcoesService } from './lixo-acoes.service';
import { LixoAjustesService } from './lixo-ajustes.service';
import { LixoVencendoService } from './lixo-vencendo.service';
import { LixoService } from './lixo.service';

// O QUE VAI PARA O LIXO, E O QUE AINDA DÁ PARA SALVAR (protótipo `mockups/regem-quanto-preparar.html`, aba "O lixo", QP-8 a QP-12; mig 673):
// Estoque › Desperdício, parte "O que vai para o lixo". Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`. A pergunta do fim do dia e a
// doação são do `SobraDoDiaModule`, que também sobe na loja.
//
// Do presidente e do gerente, que só vê a loja dele; os ajustes, só o presidente muda: quem confere é o serviço. Sem `QUANTO_PREPARAR=1` toda rota
// daqui responde que não existe. Nenhuma resposta diz quem anotou (QP-10), e os reais só saem para quem vê os valores.
@Controller('lixo')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('desperdicio')
export class LixoController {
  constructor(
    private readonly lixo: LixoService,
    private readonly vencendo: LixoVencendoService,
    private readonly acoes: LixoAcoesService,
    private readonly ajustes: LixoAjustesService,
  ) {}

  @Get()
  tela(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.lixo.tela(user, unidade);
  }

  @Get('item')
  item(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() consulta: unknown) {
    return this.lixo.item(user, unidade, consulta);
  }

  /** À parte: se ela falhar, o resto da tela continua. */
  @Get('vencendo')
  oQueVence(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.vencendo.tela(user, unidade);
  }

  @Get('pratos')
  pratos(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() consulta: unknown) {
    return this.vencendo.pratos(user, unidade, consulta);
  }

  @Post('mudancas')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  testar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.acoes.testar(user, unidade, corpo);
  }

  @Post('mudancas/:id')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  decidir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.acoes.decidir(user, unidade, id, corpo);
  }

  @Post('motivo')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  motivo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.acoes.seiOMotivo(user, unidade, corpo);
  }

  @Post('usar-primeiro')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  usarPrimeiro(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.acoes.usarPrimeiro(user, unidade, corpo);
  }

  @Get('ajustes')
  lerAjustes(@CurrentUser() user: AuthUser) {
    return this.ajustes.ler(user);
  }

  @Put('ajustes')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  salvarAjustes(@CurrentUser() user: AuthUser, @Body() corpo: unknown) {
    return this.ajustes.salvar(user, corpo);
  }
}
