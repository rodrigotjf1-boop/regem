import { Body, Controller, Get, Headers, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { ApiQuery } from '@nestjs/swagger';
import { SyncService } from './sync.service';
import { SyncCtx, SyncCtxData, SyncTokenGuard } from './sync-token.guard';
import { SyncPushDto } from './dto/push.dto';
import { PedidosPorIdDto } from './dto/pedidos-por-id.dto';
import { ConferirEnvioDto } from './dto/conferir-envio.dto';
import { CloudOnly } from '../../common/cloud-only.decorator';

// API de sync consumida pelo SERVIDOR LOCAL (ver docs/arquitetura-edge.md).
// Autenticada por TOKEN DE DISPOSITIVO ('servidor_local'), escopada ao tenant do token.
@Controller('sync')
@UseGuards(SyncTokenGuard)
export class SyncController {
  constructor(private readonly service: SyncService) {}

  @Get('pull')
  pull(
    @SyncCtx() ctx: SyncCtxData,
    @Query('desde') desde?: string,
    @Query('cursores') cursores?: string,
  ) {
    return this.service.pull(ctx.tenantId, desde, parseCursores(cursores), ctx.unidadeId, ctx.equipamentoId);
  }

  // Restauração sob demanda: deltas das tabelas transacionais (nuvem → edge).
  @Get('restore')
  restore(@SyncCtx() ctx: SyncCtxData, @Query('desde') desde?: string) {
    return this.service.restore(ctx.tenantId, desde, ctx.unidadeId);
  }

  // SNAPSHOT (Trilha A): estado transacional da loja como UM arquivo NDJSON gzip. O edge
  // baixa e carrega de uma vez (FK desligada). @Res() → o service streama a resposta.
  @Get('snapshot')
  snapshot(@SyncCtx() ctx: SyncCtxData, @Res() res: Response) {
    return this.service.snapshot(ctx.tenantId, res, ctx.unidadeId);
  }

  // Conferência rápida dos pedidos (ERR-280): a cada ~30 s o servidor da loja pergunta quais pedidos desta loja ele
  // precisa ter (id e versão) e pede pelo id o que falta — sem depender do cursor do pull. Só a nuvem responde: no
  // servidor da loja é 404 (`@CloudOnly`).
  // `apos` (EDGE-R1-81): a posição que a página anterior devolveu em `proximo` — a lista é paginada. Opcional: sem ele, a
  // 1ª página (o servidor da loja de versão anterior não o manda).
  @Get('pedidos-pendentes')
  @CloudOnly()
  @ApiQuery({ name: 'apos', required: false, description: 'A posição que a página anterior devolveu em `proximo`; sem ele, a 1ª página.' })
  pedidosPendentes(@SyncCtx() ctx: SyncCtxData, @Query('apos') apos?: string) {
    return this.service.pedidosPendentes(ctx.tenantId, ctx.unidadeId, apos);
  }

  @Post('pedidos-pendentes')
  @CloudOnly()
  pedidosPorId(@SyncCtx() ctx: SyncCtxData, @Body() dto: PedidosPorIdDto) {
    return this.service.pedidosPorId(ctx.tenantId, dto.ids, ctx.unidadeId);
  }

  // Conferência final da descarga (EDGE-R3-01): antes de o instalador apagar o banco da loja, o servidor manda, página por
  // página, os ids (e versões) de cada tabela que sobe; a nuvem devolve os que não tem ou tem mais velhos — sem depender do
  // cursor do envio, que pula a linha gravada com data anterior a ele (transação longa, relógio que voltou, id menor).
  @Post('conferir-envio')
  @CloudOnly()
  conferirEnvio(@SyncCtx() ctx: SyncCtxData, @Body() dto: ConferirEnvioDto) {
    return this.service.conferirEnvio(ctx.tenantId, dto);
  }

  @Post('push')
  push(
    @SyncCtx() ctx: SyncCtxData,
    @Body() dto: SyncPushDto,
    @Headers('x-sync-seq') seq?: string,
    @Headers('x-sync-ts') ts?: string,
    @Headers('x-sync-sig') sig?: string,
  ) {
    return this.service.push(ctx, dto.lotes, { seq, ts, sig });
  }
}

// Parse do mapa de cursores keyset (query `?cursores=<json>`). Presença de um OBJETO
// válido (mesmo vazio `{}`, no 1º pull do edge novo) liga o caminho keyset; JSON inválido
// ou não-objeto → undefined → caminho legado (edge antigo). Só aceita valores string.
function parseCursores(s?: string): Record<string, string> | undefined {
  if (!s) return undefined;
  try {
    const o = JSON.parse(s);
    if (!o || typeof o !== 'object' || Array.isArray(o)) return undefined;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(o)) if (typeof v === 'string') out[k] = v;
    return out;
  } catch {
    return undefined;
  }
}
