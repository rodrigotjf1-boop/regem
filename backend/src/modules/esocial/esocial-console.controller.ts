import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { DistCtx, DistribuicaoGuard, DistUser, PerfilDist, PerfilDistGuard } from '../distribuicao/distribuicao.guard';
import { EsocialConsoleService } from './esocial-console.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ABA "eSocial" DO CONSOLE DA DMS (frente 2 da contratação, mig 585). Só a DIRETORIA: o certificado da DMS é segredo da
// distribuição. Token de loja → 401 (o `DistribuicaoGuard` só aceita o escopo `distribuicao`); outro perfil do console → 403.
@Controller('distribuicao/esocial')
@CloudOnly()
@UseGuards(DistribuicaoGuard, PerfilDistGuard)
@PerfilDist('diretoria')
export class EsocialConsoleController {
  constructor(private readonly console: EsocialConsoleService) {}

  // O certificado (só o público), as empresas que avisaram a procuração e as recusas que são do lado da DMS.
  @Get()
  visao() {
    return this.console.visao();
  }

  // `{ arquivoBase64, senha }`: o e-CNPJ A1 da DMS — conferido, gravado cifrado e nunca devolvido.
  @Post('certificado')
  @HttpCode(200)
  certificado(@DistUser() u: DistCtx, @Body() dto: any, @Req() req: any) {
    return this.console.enviarCertificado(u, dto, req?.ip ?? null);
  }

  @Post('empresas/:tenantId/procuracao-conferida')
  @HttpCode(200)
  procuracao(@DistUser() u: DistCtx, @Param('tenantId') tenantId: string, @Req() req: any) {
    return this.console.conferirProcuracao(u, tenantId, req?.ip ?? null);
  }

  @Get('empresas/:tenantId/admissoes')
  admissoes(@Param('tenantId') tenantId: string) {
    return this.console.admissoesParaTeste(tenantId);
  }

  // `{ admissaoId, evento? }` (o S-2190 por padrão), com `tpAmb=2`.
  @Post('empresas/:tenantId/teste-restrita')
  @HttpCode(200)
  teste(@DistUser() u: DistCtx, @Param('tenantId') tenantId: string, @Body() dto: any, @Req() req: any) {
    return this.console.testeNaRestrita(u, tenantId, dto, req?.ip ?? null);
  }

  @Post('empresas/:tenantId/teste-restrita/consultar')
  @HttpCode(200)
  consultarTeste(@Param('tenantId') tenantId: string) {
    return this.console.consultarTeste(tenantId);
  }
}
