import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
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
import { PerguntasService } from './perguntas.service';
import { TaxasService } from './taxas.service';

// "VALE E MAQUININHA" (protótipo `mockups/regem-lucro-do-prato-e-taxas.html`, LP-9 e LP-10; mig 659): dentro de Financeiro › Formas de
// pagamento, aba "Taxas do mês". Só NUVEM, como o resto do lucro de cada prato, e atrás da mesma chave (`LUCRO_DO_PRATO=1`).
//
// Só o presidente vê as taxas e manda a pergunta à operadora. O gerente abre a mesma aba, e a resposta dele sai sem nenhum número: quem decide é o
// serviço. Cada corpo é conferido campo a campo lá (`dto/taxas.dto.ts`). Nenhuma rota daqui muda taxa, paga nem desliga nada.
@Controller('lucro-do-prato/taxas')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente')
@RequirePerm('formas_pagamento')
export class TaxasController {
  constructor(
    private readonly taxas: TaxasService,
    private readonly perguntas: PerguntasService,
  ) {}

  @Get()
  @Roles('presidente', 'gerente')
  ler(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() consulta: unknown) {
    return this.taxas.ler(user, unidade, consulta);
  }

  /** As vendas de uma operadora no mês: a planilha que a pessoa guarda de prova. */
  @Get('prova')
  prova(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() consulta: unknown) {
    return this.taxas.prova(user, unidade, consulta);
  }

  /** Que PIN o diálogo de mandar pede a esta pessoa, com a frase secreta dela. */
  @Get('pin')
  pin(@CurrentUser() user: AuthUser) {
    return this.perguntas.pagina(user);
  }

  /** A mensagem pronta, ou o que falta para ela. Nada sai; sem a norma lida hoje, o pedido de leitura fica anotado. */
  @Post('perguntas/previa')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  previa(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() corpo: unknown) {
    return this.perguntas.previa(user, unidade, corpo);
  }

  @Post('perguntas/:id/enviar')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  enviar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.perguntas.mandar(user, unidade, id, corpo);
  }

  @Post('perguntas/:id/resolver')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  resolver(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.perguntas.resolver(user, unidade, id, corpo);
  }

  @Post('perguntas/:id/por-fora')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  porFora(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.perguntas.porFora(user, unidade, id, corpo);
  }

  @Post('perguntas/:id/desfecho')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  desfecho(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: unknown) {
    return this.perguntas.desfecho(user, unidade, id, corpo);
  }
}
