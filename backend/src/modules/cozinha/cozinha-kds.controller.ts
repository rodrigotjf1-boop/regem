import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { ModuloGuard } from '../../auth/modulo.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequireModulo } from '../../auth/require-modulo.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AparelhoKds, type KdsAparelhoCtx, KdsAparelhoGuard } from '../producao-pedido/kds-aparelho.guard';
import { CozinhaLeituraService } from './cozinha-leitura.service';
import { CozinhaMedidasService } from './cozinha-medidas.service';
import type { QuemPede } from './cozinha.comum';
import { alvoDaRota, AnotarMedidaDto, DecisaoDto, idDaRota, lerPelaPorta, semCampos } from './dto/cozinha.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A MEDIDA ANOTADA NO KDS. A tela da cozinha pede (`cozinha-pedidos.service.ts`) e alguém anota ali mesmo, dizendo quem é. Quem abre a
// fila do KDS abre isto: o módulo KDS ligado, sem a permissão "Checklist & registros", porque a tela é de todos. São duas portas, como em
// tudo do KDS: a da pessoa que entrou na tela e a do aparelho que entra só com o código dele. Nela não há pessoa: sem o nome, não anota.

@Controller('kds/medidas')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard, ModuloGuard)
export class CozinhaKdsController {
  constructor(
    private readonly leitura: CozinhaLeituraService,
    private readonly medidas: CozinhaMedidasService,
  ) {}

  /** As lojas que a pessoa vê: a tela só manda as medidas guardadas neste aparelho que são delas. */
  @Get('lojas')
  @RequireModulo('kds')
  lojas(@CurrentUser() user: AuthUser, @Query() q: any) {
    semCampos(q);
    return this.leitura.lojas(user, user.unidadeId ?? null);
  }

  @Get(':alvo/:id')
  @RequireModulo('kds')
  painel(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('alvo') alvo: string, @Param('id') id: string, @Query() q: any) {
    semCampos(q);
    return this.leitura.painel(user, unidade, alvoDaRota(alvo), idDaRota(id));
  }

  @Post()
  @HttpCode(200)
  @RequireModulo('kds')
  anotar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.medidas.anotar(user, unidade, lerPelaPorta(AnotarMedidaDto, dto), 'kds');
  }

  @Post('decisao')
  @HttpCode(200)
  @RequireModulo('kds')
  decidir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.medidas.decidir(user, unidade, lerPelaPorta(DecisaoDto, dto), 'kds');
  }
}

/** O aparelho vê a loja dele, como quem é da equipe dela. */
const oAparelho = (kds: KdsAparelhoCtx): QuemPede => ({ tenantId: kds.tenantId, categoria: 'execucao', colaboradorId: null });

@Controller('producao/aparelho/medidas')
@UseGuards(KdsAparelhoGuard)
export class CozinhaAparelhoController {
  constructor(
    private readonly leitura: CozinhaLeituraService,
    private readonly medidas: CozinhaMedidasService,
  ) {}

  @Get('lojas')
  lojas(@AparelhoKds() kds: KdsAparelhoCtx, @Query() q: any) {
    semCampos(q);
    return this.leitura.lojas(oAparelho(kds), kds.unidadeId);
  }

  @Get(':alvo/:id')
  painel(@AparelhoKds() kds: KdsAparelhoCtx, @Param('alvo') alvo: string, @Param('id') id: string, @Query() q: any) {
    semCampos(q);
    return this.leitura.painel(oAparelho(kds), kds.unidadeId, alvoDaRota(alvo), idDaRota(id));
  }

  @Post()
  @HttpCode(200)
  anotar(@AparelhoKds() kds: KdsAparelhoCtx, @Body() dto: any) {
    return this.medidas.anotar(oAparelho(kds), kds.unidadeId, lerPelaPorta(AnotarMedidaDto, dto), 'kds');
  }

  @Post('decisao')
  @HttpCode(200)
  decidir(@AparelhoKds() kds: KdsAparelhoCtx, @Body() dto: any) {
    return this.medidas.decidir(oAparelho(kds), kds.unidadeId, lerPelaPorta(DecisaoDto, dto), 'kds');
  }
}
