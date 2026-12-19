import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { DistCtx, DistribuicaoGuard, DistUser, PerfilDist, PerfilDistGuard } from '../distribuicao/distribuicao.guard';
import { PontoOficialConsoleService } from './ponto-oficial-console.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PONTO OFICIAL NO CONSOLE DA DMS (PS-10): a Diretoria e o Técnico veem, por empresa, a ligação e as contagens — nada de
// pessoa — e agem sobre a leitura ("Ler agora", "Pausar a leitura" com o motivo, "Retomar a leitura", "Tentar de novo agora"),
// cada ação com a situação que a tela mostrou (409 se mudou) e a auditoria da distribuição na transação do efeito. Token de
// loja → 401 (o `DistribuicaoGuard` só aceita o escopo `distribuicao`); outro perfil do console → 403.
@Controller('distribuicao/ponto-oficial')
@CloudOnly()
@UseGuards(DistribuicaoGuard, PerfilDistGuard)
@PerfilDist('diretoria', 'tecnico')
export class PontoOficialConsoleController {
  constructor(private readonly console: PontoOficialConsoleService) {}

  @Get()
  visao() {
    return this.console.visao();
  }

  // A gaveta de uma empresa: os blocos e a trilha ("O que aconteceu").
  @Get(':tenantId')
  detalhe(@Param('tenantId') tenantId: string) {
    return this.console.detalhe(tenantId);
  }

  // `{ situacaoVista }`: a leitura na próxima volta da rotina (até 1 minuto), dentro do limite da Secullum.
  @Post(':tenantId/ler-agora')
  @HttpCode(200)
  lerAgora(@DistUser() u: DistCtx, @Param('tenantId') tenantId: string, @Body() dto: any) {
    return this.console.agir(tenantId, 'ler_agora', dto, u);
  }

  // `{ situacaoVista, motivo }`: a leitura parada até alguém da DMS retomar; nada se apaga.
  @Post(':tenantId/pausar')
  @HttpCode(200)
  pausar(@DistUser() u: DistCtx, @Param('tenantId') tenantId: string, @Body() dto: any) {
    return this.console.agir(tenantId, 'pausar', dto, u);
  }

  // `{ situacaoVista }`: a leitura volta já na próxima volta.
  @Post(':tenantId/retomar')
  @HttpCode(200)
  retomar(@DistUser() u: DistCtx, @Param('tenantId') tenantId: string, @Body() dto: any) {
    return this.console.agir(tenantId, 'retomar', dto, u);
  }

  // `{ situacaoVista }`: a leitura suspensa (3 recusas) ganha UMA tentativa; recusada de novo, continua suspensa.
  @Post(':tenantId/tentar-de-novo')
  @HttpCode(200)
  tentarDeNovo(@DistUser() u: DistCtx, @Param('tenantId') tenantId: string, @Body() dto: any) {
    return this.console.agir(tenantId, 'tentar_de_novo', dto, u);
  }
}
