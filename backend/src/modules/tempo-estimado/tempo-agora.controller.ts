/* eslint-disable @typescript-eslint/no-explicit-any */
import { Body, Controller, Get, Logger, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { SyncCtx, SyncCtxData, SyncTokenGuard } from '../sync/sync-token.guard';
import { TempoAgoraService } from './tempo-agora.service';

/** Os perfis do "Está chovendo" e do "Anotar a causa": os mesmos do ⏸ Pausar do painel (T3 e T5 do protótipo). */
const GESTOR = ['presidente', 'gerente', 'supervisao'];

/** O que o servidor da loja manda em cada rota (V158): campo a mais é ignorado, com o nome no log (o servidor da loja não se
 *  atualiza junto com a nuvem — tolerante na forma). */
const DO_SERVIDOR = {
  chuva: ['chovendo', 'colaboradorId', 'categoria', 'unidadeId'],
  causa: ['causa', 'texto', 'colaboradorId', 'categoria', 'unidadeId'],
} as const;

// O "TEMPO AGORA" DO PAINEL DO DELIVERY (F2b do tempo estimado, mig 561 — a tela espera o protótipo). Nos DOIS lados:
//  • `GET /tempo-estimado/agora` — a última foto da loja, a chuva valendo, os episódios abertos e os ajustes (quem vê o Delivery);
//  • `POST /tempo-estimado/chuva` — "Está chovendo" / "Parou de chover" (`{ chovendo }`), presidente, gerente e supervisão;
//  • `PUT /tempo-estimado/episodios/:id/causa` — "Anotar a causa" (`{ causa, texto }`), supervisão para cima.
// No servidor da loja, as três pedem à nuvem. Só na NUVEM, para o servidor da loja (token do sincronismo; a empresa e a loja
// vêm do token): `GET agora/loja`, `POST chuva/loja` e `POST episodios/:id/causa/loja`.
@Controller('tempo-estimado')
export class TempoAgoraController {
  private readonly logger = new Logger('TempoAgora');

  constructor(private readonly tempo: TempoAgoraService) {}

  @Get('agora')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('delivery')
  agora(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null) {
    return this.tempo.agora(user.tenantId, unidadeId);
  }

  @Post('chuva')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles(...GESTOR)
  @RequirePerm('delivery')
  chuva(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null, @Body() dto: any) {
    return this.tempo.marcarChuva(user, unidadeId, dto);
  }

  @Put('episodios/:id/causa')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
  @Roles(...GESTOR)
  @RequirePerm('delivery')
  causa(@CurrentUser() user: AuthUser, @UnidadeAtual() unidadeId: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.tempo.anotarCausa(user, unidadeId, id, dto);
  }

  // ── só na nuvem, para o servidor da loja ──────────────────────────────────────────────────────────────────────────────

  @Get('agora/loja')
  @CloudOnly()
  @UseGuards(SyncTokenGuard)
  agoraDoServidor(@SyncCtx() ctx: SyncCtxData, @Query('unidadeId') unidadeId?: string) {
    return this.tempo.agoraParaOServidor(ctx.tenantId, ctx.unidadeId ?? null, unidadeId);
  }

  @Post('chuva/loja')
  @CloudOnly()
  @UseGuards(SyncTokenGuard)
  chuvaDoServidor(@SyncCtx() ctx: SyncCtxData, @Body() dto: any) {
    this.camposAMais(dto, DO_SERVIDOR.chuva, 'chuva/loja');
    return this.tempo.chuvaDoServidor(ctx.tenantId, ctx.unidadeId ?? null, dto);
  }

  @Post('episodios/:id/causa/loja')
  @CloudOnly()
  @UseGuards(SyncTokenGuard)
  causaDoServidor(@SyncCtx() ctx: SyncCtxData, @Param('id') id: string, @Body() dto: any) {
    this.camposAMais(dto, DO_SERVIDOR.causa, 'episodios/causa/loja');
    return this.tempo.causaDoServidor(ctx.tenantId, ctx.unidadeId ?? null, id, dto);
  }

  private camposAMais(dto: any, conhecidos: readonly string[], rota: string) {
    const a = dto && typeof dto === 'object' ? Object.keys(dto).filter((k) => !conhecidos.includes(k)) : [];
    if (a.length) this.logger.warn(`tempo-estimado/${rota}: campos a mais ignorados do servidor da loja: ${a.slice(0, 10).join(', ')}`);
  }
}
