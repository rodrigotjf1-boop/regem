import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../../auth/auth-user';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../../auth/permissoes.guard';
import { RequirePerm } from '../../../auth/require-perm.decorator';
import { Roles } from '../../../auth/roles.decorator';
import { RolesGuard } from '../../../auth/roles.guard';
import { UnidadeAtual } from '../../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../../common/cloud-only.decorator';
import { DiferencasService } from './diferencas.service';

// O QUE CHEGOU DIFERENTE (Estoque › Recebimento › "Diferenças"; CF-10 e CF-11, mig 635). Só NUVEM, como as outras rotas de compras.
//
// Quem recebe confere e junta a prova; o preço, só quem vê valores em R$ (o serviço recusa com `SEM_VALORES`). Cobrar, dizer o que a resposta do
// fornecedor vale, abater na conta e dar por acertada é do presidente. A mensagem dele não sai daqui: é um rascunho, e quem manda é
// `POST envios`, com o "enviar", o número e o PIN.
@Controller('compras-prontas')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente', 'gerente', 'supervisao')
@RequirePerm('estoque', 'ver')
export class EntregasController {
  constructor(private readonly diferencas: DiferencasService) {}

  @Get('diferencas')
  listarDiferencas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.diferencas.listar(user, unidade);
  }

  @Get('diferencas/:id')
  verDiferenca(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.diferencas.ver(user, unidade, id);
  }

  /** Quanto a nota cobrou, quantas não servem, o preço ou de quem veio. */
  @Post('diferencas/:id/conferir')
  @HttpCode(200)
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  conferirDiferenca(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.diferencas.conferir(user, unidade, id, corpo);
  }

  @Post('diferencas/:id/foto')
  @HttpCode(200)
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  porFotoNaDiferenca(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.diferencas.porFoto(user, unidade, id, corpo);
  }

  /** "Eu falo com ele": nada sai pelo Regem. */
  @Post('diferencas/:id/falo')
  @HttpCode(200)
  @Roles('presidente')
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  faloComEle(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.diferencas.falo(user, unidade, id, corpo);
  }

  /** O que a resposta dele vale: o desconto nesta conta, ou o acerto na próxima entrega. */
  @Post('diferencas/:id/resposta')
  @HttpCode(200)
  @Roles('presidente')
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  lerARespostaDele(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.diferencas.responder(user, unidade, id, corpo);
  }

  @Post('diferencas/:id/acertar')
  @HttpCode(200)
  @Roles('presidente')
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  acertarDiferenca(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.diferencas.acertar(user, unidade, id, corpo);
  }

  @Post('diferencas/:id/reabrir')
  @HttpCode(200)
  @Roles('presidente')
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  reabrirDiferenca(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.diferencas.reabrir(user, unidade, id, corpo);
  }

  /** O crédito confirmado por escrito sai do valor da conta dele, com o PIN. Nada é pago aqui. */
  @Post('diferencas/:id/abater')
  @HttpCode(200)
  @Roles('presidente')
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  abaterNaConta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.diferencas.abater(user, unidade, id, corpo);
  }

  @Post('diferencas/:id/desfazer-abate')
  @HttpCode(200)
  @Roles('presidente')
  @RequirePerm('estoque', 'criar')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  desfazerOAbate(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.diferencas.desfazerAbate(user, unidade, id, corpo);
  }
}
