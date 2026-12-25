import { Body, Controller, Get, Param, Post, Query, UseGuards, UseInterceptors, UploadedFile } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { ClienteService } from './cliente.service';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Busca de cliente pela gestão (Delivery · Novo pedido) — autenticado.
@Controller('clientes')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('delivery')
export class ClienteAdminController {
  constructor(private readonly service: ClienteService) {}

  @Get('buscar')
  @Roles('presidente', 'gerente', 'supervisao', 'execucao')
  buscar(@CurrentUser() user: AuthUser, @Query('telefone') telefone?: string) {
    return this.service.buscarPorTelefone(user.tenantId, telefone ?? '');
  }

  // Diagnóstico do webhook do OTP — mostra o status/resposta do n8n.
  @Post('otp-teste')
  @Roles('presidente')
  otpTeste(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.testarWebhook(user.tenantId, dto?.telefone);
  }

  // ===== CRM / segmentação (F3) — dado de cliente é PII: só gestão. =====
  @Get('crm/resumo')
  @Roles('presidente', 'gerente', 'supervisao')
  crmResumo(@CurrentUser() user: AuthUser) {
    return this.service.crmResumo(user.tenantId);
  }

  @Get('crm')
  @Roles('presidente', 'gerente', 'supervisao')
  async crm(
    @CurrentUser() user: AuthUser,
    @Query('segmento') segmento?: string,
    @Query('busca') busca?: string,
    @Query('canal') canal?: string,
    @Query('bairro') bairro?: string,
    @Query('ordenar') ordenar?: string,
    @Query('direcao') direcao?: string,
    @Query('limite') limite?: string,
    @Query('offset') offset?: string,
  ) {
    // Segmento "pelo perfil" (F7 parte 1): só presidente e gerente, com o módulo ligado, na nuvem — a supervisão vê a lista,
    // mas não a classificação do perfil (como a ficha).
    await this.service.conferirSegmentoDoPerfil(user, segmento);
    return this.service.crmClientes(user.tenantId, {
      segmento: segmento ?? 'todos',
      busca: busca ?? '',
      canal: canal ?? '',
      bairro: bairro ?? '',
      ordenar: ordenar ?? '',
      direcao: direcao ?? '',
      limite: Number(limite) || 50,
      offset: Number(offset) || 0,
    });
  }

  // Bairros distintos (filtro do CRM).
  @Get('crm/bairros')
  @Roles('presidente', 'gerente', 'supervisao')
  crmBairros(@CurrentUser() user: AuthUser) {
    return this.service.crmBairros(user.tenantId);
  }

  // Exportação de dados sensíveis (LGPD): só presidente (sempre) e gerente quando o
  // presidente conceder a chave `clientes_exportar`. Toda exportação é auditada.
  @Post('export')
  @Roles('presidente', 'gerente')
  @RequirePerm('clientes_exportar')
  exportar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.exportar(user, dto ?? {});
  }

  @Get('crm/:id/historico')
  @Roles('presidente', 'gerente', 'supervisao')
  crmHistorico(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.crmHistorico(user.tenantId, id);
  }

  // O aniversário na gaveta do cliente (Onda 3, mig 357): de onde veio a data e desde quando vale.
  @Get('crm/:id/aniversario')
  @Roles('presidente', 'gerente', 'supervisao')
  crmAniversario(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.aniversarioParaALoja(user.tenantId, id);
  }

  // Anotar ou corrigir a data: só gerente e presidente, com o motivo (a proteção contra troca de data — pedido do dono).
  @Post('crm/:id/aniversario')
  @Roles('presidente', 'gerente')
  crmCorrigirAniversario(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.service.corrigirAniversario(user, id, { dia: dto?.dia, mes: dto?.mes, motivo: dto?.motivo });
  }

  // Importação de contatos (.vcf) — PII/LGPD: presidente (sempre) e gerente quando o
  // presidente conceder `clientes_importar`. Prévia: parseia em memória e NÃO grava.
  @Post('importar-vcf/previa')
  @Roles('presidente', 'gerente')
  @RequirePerm('clientes_importar')
  @UseInterceptors(FileInterceptor('file', { defParamCharset: 'utf8', limits: { fileSize: 2 * 1024 * 1024 } }))
  importarVcfPrevia(@CurrentUser() user: AuthUser, @UploadedFile() file?: { buffer?: Buffer }) {
    return this.service.previewVcf(user.tenantId, file?.buffer?.toString('utf8') ?? '');
  }

  // Importação por PLANILHA CSV (ex.: clientes exportados da Anota Aí). Mesma regra do .vcf:
  // prévia em memória, NÃO grava. `segmento` (ativo|inativo|potencial) é opcional — sem ele,
  // é deduzido do nome do arquivo da Anota Aí.
  @Post('importar-planilha/previa')
  @Roles('presidente', 'gerente')
  @RequirePerm('clientes_importar')
  @UseInterceptors(FileInterceptor('file', { defParamCharset: 'utf8', limits: { fileSize: 5 * 1024 * 1024 } }))
  importarPlanilhaPrevia(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file?: { buffer?: Buffer; originalname?: string },
    @Body() dto?: any,
  ) {
    return this.service.previewPlanilha(user.tenantId, file?.buffer ?? Buffer.alloc(0), {
      nomeArquivo: file?.originalname ?? '',
      segmento: dto?.segmento,
      fonte: dto?.fonte,
    });
  }

  // Commit: grava os contatos revisados (Option A: elegíveis, com consentimento declarado).
  // Só entram os NOVOS — cliente que já existe não é tocado. `origem` (opcional) guarda a
  // procedência da planilha: { fonte: 'anotaai', segmento }.
  @Post('importar')
  @Roles('presidente', 'gerente')
  @RequirePerm('clientes_importar')
  importar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.service.importarContatos(user, dto?.contatos ?? [], dto?.consentimento === true, dto?.origem);
  }

  // Funil de conversão do cardápio (F4).
  @Get('funil')
  @Roles('presidente', 'gerente', 'supervisao')
  funil(@CurrentUser() user: AuthUser, @Query('dias') dias?: string) {
    return this.service.crmFunil(user.tenantId, Number(dias) || 30);
  }
}
