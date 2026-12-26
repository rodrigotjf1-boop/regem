import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { SyncCtx } from '../sync/sync-token.guard';
import { CredencialDoTotemGuard, type CtxDoTotem } from '../integracao-api/credencial-totem.guard';
import { Escopos } from '../integracao-api/integracao-token.guard';
import { AceitaIntegrador } from '../sync/aceita-integrador.decorator';
import { VendasService } from './vendas.service';
import { VendaExternaPdvDto } from './dto/venda-externa-pdv.dto';
import { VendaExternaFalhaDto } from './dto/venda-externa-falha.dto';
import { VendaExternaConferirDto } from './dto/venda-externa-conferir.dto';

// L-VEN-1 — lançamento de venda de origem externa (totem/autoatendimento) no Regem.
// Auth de SERVIÇO por X-Sync-Token (dispositivo servidor_local), NÃO por JWT de
// usuário: o tenant/unidade vêm do dispositivo, nunca do body. Este é o endpoint
// que o GoGeM usa para "vender de volta" no Regem por código PDV.
@Controller('vendas')
export class VendasExternaController {
  constructor(private readonly service: VendasService) {}

  @Post('externa-pdv')
  @UseGuards(CredencialDoTotemGuard)
  @AceitaIntegrador()
  @Escopos('totem.vendas.lancar')
  venderTotem(@SyncCtx() ctx: CtxDoTotem, @Body() dto: VendaExternaPdvDto) {
    return this.service.venderTotem(ctx.tenantId, ctx, dto);
  }

  // ANTES de cobrar: esta venda entraria? O totem pergunta com os mesmos itens e o total que vai cobrar; item sem cadastro,
  // preço que mudou ou nota que não sairia aparecem aqui, e não depois de o cliente pagar. Não grava nada, e a recusa é
  // resposta (200, `confere: false`), não erro.
  @Post('externa-pdv/conferir')
  @HttpCode(200)
  @UseGuards(CredencialDoTotemGuard)
  @AceitaIntegrador()
  @Escopos('totem.vendas.lancar')
  conferirTotem(@SyncCtx() ctx: CtxDoTotem, @Body() dto: VendaExternaConferirDto) {
    return this.service.conferirVendaTotem(ctx.tenantId, ctx, dto);
  }

  // Pedido de totem que NÃO foi pago (erro no checkout). Endpoint SEPARADO da venda
  // para nunca virar venda/caixa: registra 'falha' + motivo (informativo, sem
  // estoque). O GoGeM relaya best-effort — 404 aqui é ignorado do lado do totem.
  @Post('externa-pdv/falha')
  @UseGuards(CredencialDoTotemGuard)
  @AceitaIntegrador()
  @Escopos('totem.vendas.lancar')
  falhaTotem(@SyncCtx() ctx: CtxDoTotem, @Body() dto: VendaExternaFalhaDto) {
    return this.service.registrarFalhaTotem(ctx.tenantId, ctx, dto);
  }
}
