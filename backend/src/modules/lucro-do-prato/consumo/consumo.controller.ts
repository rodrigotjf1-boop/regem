import { Body, Controller, Get, HttpCode, Param, Post, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../../auth/auth-user';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { Roles } from '../../../auth/roles.decorator';
import { RolesGuard } from '../../../auth/roles.guard';
import { UnidadeAtual } from '../../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../../common/cloud-only.decorator';
import { lucroDoPratoLigado } from '../../../common/lucro-do-prato';
import type { UploadedFileLike } from '../../midia/midia.service';
import { ConsumoService } from './consumo.service';
import { RelogioFotoService } from './relogio-foto.service';
import { RelogioService } from './relogio.service';

const FOTO_DO_RELOGIO = FileInterceptor('file', { defParamCharset: 'utf8', limits: { files: 1, fileSize: 8 * 1024 * 1024 } });

// "CONTAS DE CONSUMO" (protótipo `mockups/regem-lucro-do-prato-e-taxas.html`, LP-11 a LP-13; mig 659): a aba de Financeiro com a luz, a água, o
// gás e a internet de cada loja. Só NUVEM e atrás da mesma chave do lucro de cada prato (`LUCRO_DO_PRATO=1`).
//
// O gerente abre a da loja dele, sem o acesso a Financeiro: ele recebe o consumo, o relógio da água e o que olhar, e nenhum valor em reais. Por isso
// aqui só os níveis são conferidos, e quem decide o que cada um recebe é o serviço. Os valores, os pedidos e os ajustes são do presidente.
@Controller('lucro-do-prato/consumo')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('presidente')
export class ConsumoController {
  constructor(
    private readonly consumo: ConsumoService,
    private readonly relogio: RelogioService,
    private readonly foto: RelogioFotoService,
  ) {}

  /** Sem banco: a tela pergunta antes de mostrar a aba. A de `/lucro-do-prato/disponivel` pede uma permissão que o gerente pode não ter. */
  @Get('disponivel')
  @Roles('presidente', 'gerente')
  disponivel(): { ligado: boolean } {
    return { ligado: lucroDoPratoLigado() };
  }

  @Get()
  @Roles('presidente', 'gerente')
  ler(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() consulta: unknown) {
    return this.consumo.ler(user, unidade, consulta);
  }

  @Post('iluminacao')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @HttpCode(200)
  iluminacao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.consumo.iluminacao(user, unidade, corpo);
  }

  @Post('internet')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @HttpCode(200)
  internet(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.consumo.internet(user, unidade, corpo);
  }

  /** "Pedir as duas fotos": o gerente recebe o pedido. Com um pedido já aberto na loja, é ele que volta. */
  @Post('relogio')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  pedir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.relogio.pedir(user, unidade, corpo);
  }

  /** A foto só propõe o número, e não fica guardada. Quem confirma é a pessoa, em `fechou` ou `abriu`. */
  @Post('relogio/:id/foto')
  @HttpCode(200)
  @Roles('presidente', 'gerente')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @UseInterceptors(FOTO_DO_RELOGIO)
  lerFoto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @UploadedFile() foto: UploadedFileLike) {
    return this.foto.ler(user, unidade, id, foto);
  }

  @Post('relogio/:id/fechou')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @HttpCode(200)
  @Roles('presidente', 'gerente')
  fechou(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.relogio.fechou(user, unidade, id, corpo);
  }

  @Post('relogio/:id/abriu')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @HttpCode(200)
  @Roles('presidente', 'gerente')
  abriu(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.relogio.abriu(user, unidade, id, corpo);
  }

  @Post('relogio/:id/cancelar')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @HttpCode(200)
  cancelar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.relogio.cancelar(user, unidade, id, corpo);
  }

  @Post('relogio/:id/resolver')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @HttpCode(200)
  resolver(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.relogio.resolver(user, unidade, id, corpo);
  }
}
