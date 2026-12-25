import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { NotasCompraService } from './notas-compra.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Notas de compra pela SEFAZ (fases N1 e N2; protótipo `mockups/regem-notas-de-compra-sefaz.html`, NS-1 a NS-13; mig 612). Só NUVEM
// (NS-12): registrado em CLOUD_ONLY_IMPORTS do `app.module.ts` — no servidor da loja a rota nem existe. O presidente e o gerente
// leem, dizem se chegou o que a nota cobra a mais e buscam pela chave (o gerente, na loja dele — a régua é do serviço); só o
// presidente liga, autoriza e responde (o `@Roles` do método vence o da classe, e o serviço confere de novo). Os corpos são
// conferidos campo a campo pela porta (`lerPelaPorta`, V100/V158). Sem
// `NOTAS_SEFAZ=1` as notas não existem neste ambiente (`notasSefazDisponivel`): a tela esconde a aba e as portas que falam com a
// SEFAZ recusam com 409; ler o que já foi guardado continua.
@Controller('notas-compra')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('presidente', 'gerente')
export class NotasCompraController {
  constructor(private readonly notas: NotasCompraService) {}

  @Get()
  listar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.notas.listar(user, unidade, q);
  }

  // As rotas fixas vêm antes das de `:id`.
  @Get('situacao')
  situacao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.notas.situacao(user, unidade);
  }

  // A leitura leve da faixa de abas do Estoque (sem banco): a aba só aparece com as notas disponíveis neste ambiente.
  @Get('disponivel')
  disponivel() {
    return this.notas.disponibilidade();
  }

  @Get('pin')
  @Roles('presidente')
  pin(@CurrentUser() user: AuthUser) {
    return this.notas.pinParaResponder(user);
  }

  // NS-10: o limite de 20 por hora é da SEFAZ e se reserva no banco (o serviço); este é só o freio da porta.
  @Post('buscar-pela-chave')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  buscarPelaChave(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.notas.buscarPelaChave(user, unidade, dto);
  }

  @Post('lojas/:unidadeId/ligar')
  @HttpCode(200)
  @Roles('presidente')
  ligar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('unidadeId') lojaId: string, @Body() dto: any) {
    return this.notas.ligarLoja(user, unidade, lojaId, dto);
  }

  @Post('lojas/:unidadeId/desligar')
  @HttpCode(200)
  @Roles('presidente')
  desligar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('unidadeId') lojaId: string) {
    return this.notas.desligarLoja(user, unidade, lojaId);
  }

  @Post('ciencia/autorizar')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  autorizarCiencia(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.notas.autorizarCiencia(user, dto);
  }

  @Post('ciencia/desligar')
  @HttpCode(200)
  @Roles('presidente')
  desligarCiencia(@CurrentUser() user: AuthUser) {
    return this.notas.desligarCiencia(user);
  }

  // NS-4 (fase N2): "Confirmar as que bateram" — uma rota, um PIN, cada nota com a própria resposta e o próprio resultado.
  @Post('confirmar-lote')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  confirmarLote(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.notas.confirmarLote(user, unidade, dto);
  }

  @Get(':id')
  detalhe(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.notas.detalhe(user, unidade, id);
  }

  // NS-5: a loja (o gerente também) diz se chegou o que a nota cobra a mais. Fica no Regem: sem PIN, nada vai à SEFAZ.
  @Post(':id/anotar')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  anotar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.notas.anotar(user, unidade, id, dto);
  }

  // NS-3: "Avisar o presidente" — o Mister leva o recado. Sem corpo.
  @Post(':id/avisar-presidente')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  avisarPresidente(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.notas.avisarPresidente(user, unidade, id);
  }

  @Post(':id/responder')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  responder(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.notas.responder(user, unidade, id, dto);
  }
}
