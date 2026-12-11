import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { ComprasService } from './compras.service';
import { CreateCompraListaDto } from './dto/create-compra-lista.dto';
import { InformarValidadeDto, ReceberCompraDto } from './dto/receber-compra.dto';
import { GerarFaltanteDto } from './dto/gerar-faltante.dto';
import { MarcarEnviadoDto } from './dto/marcar-enviado.dto';

// Lista de compras — listar/receber = autenticado (o delegado pode receber);
// criar/remover = gestão.
@Controller('compras')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
export class ComprasController {
  constructor(private readonly service: ComprasService) {}

  // `?inicio=AAAA-MM-DD&fim=AAAA-MM-DD` corta as listas JÁ RECEBIDAS pela data do recebimento;
  // as que aguardam vêm sempre. Sem período, tudo. `?dias=N` (EST-R1-97 R2): os últimos N dias no dia da LOJA.
  @Get('listas')
  @RequirePerm('estoque', 'ver')
  async listListas(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Query('inicio') inicio?: string,
    @Query('fim') fim?: string,
    @Query('dias') dias?: string,
  ) {
    const periodo = await this.service.periodoDaLista(user.tenantId, atual, { inicio, fim, dias });
    return this.service.listListas(user.tenantId, atual, periodo, !!user.permissoes?.ver_financeiro);
  }

  @Get('sugestao')
  @RequirePerm('estoque', 'ver')
  sugerir(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null) {
    return this.service.sugerir(user.tenantId, atual);
  }

  @Get('listas/:id')
  @RequirePerm('estoque', 'ver')
  getLista(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Param('id') id: string,
  ) {
    return this.service.getLista(user.tenantId, id, atual, !!user.permissoes?.ver_financeiro);
  }

  @Post('listas')
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('estoque', 'criar')
  createLista(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Body() dto: CreateCompraListaDto,
  ) {
    return this.service.createLista(user.tenantId, dto, atual);
  }

  @Delete('listas/:id')
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('estoque', 'excluir')
  removerLista(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Param('id') id: string,
  ) {
    return this.service.removerLista(user.tenantId, id, atual);
  }

  @Post('listas/:id/receber')
  @RequirePerm('estoque', 'editar')
  receber(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Param('id') id: string,
    @Body() dto: ReceberCompraDto,
  ) {
    return this.service.receber(user.tenantId, id, user.colaboradorId, dto, atual);
  }

  // "Informar a validade" da linha recebida com "não sei" (mig 504): a mesma porta de quem recebe.
  @Post('listas/:id/itens/:itemId/validade')
  @RequirePerm('estoque', 'editar')
  informarValidade(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() dto: InformarValidadeDto,
  ) {
    return this.service.informarValidade(user.tenantId, id, itemId, dto, atual, user.colaboradorId);
  }

  // Lista nova só com o que faltou de uma compra já recebida. É criar lista: mesma porta de `POST listas`.
  @Post('listas/:id/faltante')
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('estoque', 'criar')
  gerarListaDoQueFaltou(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Param('id') id: string,
    @Body() dto: GerarFaltanteDto,
  ) {
    return this.service.gerarListaDoQueFaltou(user.tenantId, id, dto, atual, user.colaboradorId);
  }

  // O pedido em texto e os links que abrem o WhatsApp e o e-mail de quem está usando. Traz o
  // contato do fornecedor: mesma porta de quem cria o pedido.
  @Get('listas/:id/envio')
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('estoque', 'criar')
  pedidoParaEnviar(@CurrentUser() user: AuthUser, @UnidadeAtual() atual: string | null, @Param('id') id: string) {
    return this.service.pedidoParaEnviar(user.tenantId, id, atual);
  }

  @Post('listas/:id/enviado')
  @Roles('presidente', 'gerente', 'supervisao')
  @RequirePerm('estoque', 'criar')
  marcarEnviado(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() atual: string | null,
    @Param('id') id: string,
    @Body() dto: MarcarEnviadoDto,
  ) {
    return this.service.marcarEnviado(user.tenantId, id, dto.canal, atual, user.colaboradorId);
  }
}
