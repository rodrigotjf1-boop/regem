import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { Roles } from '../../auth/roles.decorator';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { TerminalAtual } from '../../auth/terminal-atual.decorator';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { AuthUser } from '../../auth/auth-user';
import { SyncCtx, SyncCtxData, SyncTokenGuard } from '../sync/sync-token.guard';
import { TefService } from './tef.service';
import { exigirBooleano } from '../../common/exigir';

/* eslint-disable @typescript-eslint/no-explicit-any */
const GESTOR = ['presidente', 'gerente', 'supervisao'];

@Controller('tef')
export class TefController {
  constructor(private readonly service: TefService) {}

  // ----- PDV (JWT) — pagamento TEF é dado financeiro: exige a permissão 'pdv'. -----
  @Post('pagamentos')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('pdv')
  criar(@CurrentUser() user: AuthUser, @TerminalAtual() terminalId: string | null, @Body() dto: any) {
    // A loja da cobrança sai do terminal do PDV, no servidor (FIN-R4-03) — como a venda do balcão.
    return this.service.criar(user.tenantId, user.colaboradorId, dto, terminalId);
  }

  @Get('pagamentos')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('pdv')
  listar(@CurrentUser() user: AuthUser) {
    return this.service.listar(user.tenantId);
  }

  // A cobrança criada com a chave do PDV, sem criar nada (FIN-R3-01): o PDV que perdeu a resposta da criação confere aqui.
  @Get('pagamentos/chave/:chave')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('pdv')
  async porChave(@CurrentUser() user: AuthUser, @Param('chave') chave: string) {
    // Num envelope: "não existe" é uma resposta (`cobranca: null`), não um corpo vazio que a tela não consegue ler.
    return { cobranca: (await this.service.porChave(user.tenantId, chave)) ?? null };
  }

  @Get('pagamentos/:id')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('pdv')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.get(user.tenantId, id);
  }

  @Post('pagamentos/:id/vincular')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('pdv')
  vincular(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.service.vincularComanda(user.tenantId, id, dto?.comandaId);
  }

  @Post('pagamentos/:id/cancelar')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('pdv')
  cancelar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    // O PDV manda `soPendente` quando a espera acaba (FIN-R2-25): só a cobrança que a maquininha não pegou é cancelada.
    return this.service.cancelar(user.tenantId, user.colaboradorId, user.categoria, id, {
      soPendente: dto?.soPendente === true,
      gestor: GESTOR.includes(user.categoria),
    });
  }

  // Simulador (teste): aprova a cobrança como se o pinpad tivesse aprovado.
  @Post('pagamentos/:id/simular')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(...GESTOR)
  simular(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.service.resultado(user.tenantId, id, {
      status: dto?.status === 'negado' ? 'negado' : 'aprovado',
      nsu: dto?.nsu ?? String(Date.now()).slice(-9),
      autorizacao: dto?.autorizacao ?? '123456',
      bandeira: dto?.bandeira ?? 'VISA',
      mensagem: 'Simulado',
    });
  }

  // O que o PDV lê (FIN-R5-02): a maquininha ligada ou não PARA A LOJA DO TERMINAL (loja → rede → padrão). Antes o PDV lia a
  // configuração da rede: com a rede desligada e a filial ligada, o débito passava sem maquininha.
  @Get('config/pdv')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('pdv')
  configDoPdv(@CurrentUser() user: AuthUser, @TerminalAtual() terminalId: string | null, @UnidadeAtual() unidadeAtual: string | null) {
    return this.service.configDoPdv(user.tenantId, terminalId, unidadeAtual);
  }

  @Get('config')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('tef')
  config(@CurrentUser() user: AuthUser) {
    return this.service.getConfig(user.tenantId, null);
  }

  @Put('config')
  @UseGuards(JwtAuthGuard, PermissoesGuard)
  @RequirePerm('tef')
  setConfig(@CurrentUser() user: AuthUser, @Body() dto: any) {
    // A loja liga e desliga o TEF (e escolhe o terminal); o PROVEDOR é configuração da distribuição e não vem do corpo
    // (FIN-R2-30: a tela que não conseguiu ler a configuração mandava `provedor: 'mock'` por cima do provedor de verdade).
    // Liga/desliga só com booleano de verdade (V15): "false" em texto não liga.
    return this.service.setConfig(user.tenantId, dto?.unidadeId ?? null, {
      ...(dto?.ativo !== undefined ? { ativo: exigirBooleano(dto.ativo, 'TEF ativo') } : {}),
      ...(dto?.terminalId !== undefined ? { terminalId: dto.terminalId } : {}),
    });
  }

  // ----- Agente TEF do edge (token servidor_local) -----
  // `lote` (FIN-R3-02): o agente novo grava o lote antes de pedir — a repetição devolve as mesmas. O antigo não manda.
  @Get('pendentes')
  @UseGuards(SyncTokenGuard)
  pendentes(@SyncCtx() ctx: SyncCtxData, @Query('lote') lote?: string) {
    return this.service.reservarPendentes(ctx.tenantId, ctx.unidadeId ?? null, 20, lote ?? null);
  }

  // O agente confirma que recebeu o lote ANTES de mandar ao pinpad (FIN-R3-02): só as confirmadas vão à maquininha.
  @Post('lote/:lote/recebido')
  @UseGuards(SyncTokenGuard)
  recebido(@SyncCtx() ctx: SyncCtxData, @Param('lote') lote: string, @Body() dto: any) {
    return this.service.confirmarRecebimento(ctx.tenantId, ctx.unidadeId ?? null, lote, dto?.ids);
  }

  @Post(':id/resultado')
  @UseGuards(SyncTokenGuard)
  resultado(@SyncCtx() ctx: SyncCtxData, @Param('id') id: string, @Body() dto: any) {
    return this.service.resultado(ctx.tenantId, id, dto);
  }
}
