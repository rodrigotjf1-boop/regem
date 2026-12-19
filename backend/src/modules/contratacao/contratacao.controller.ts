import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { ModuloGuard } from '../../auth/modulo.guard';
import { RequireModulo } from '../../auth/require-modulo.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { MODULO_VAGAS } from '../vagas/pagina-para-o-robo';
import { ContratacaoService } from './contratacao.service';
import { ENVIO_DO_ACORDO } from './arquivo-do-acordo';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O cabeçalho de baixar: o nome em ASCII (os navegadores antigos) e o nome inteiro em UTF-8 (RFC 6266). */
export function disposicaoDoArquivo(nome: string): string {
  const ascii = nome.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(nome)}`;
}

// Pessoas › Contratação › Ajustes (frente 1 da contratação; migs 580 e 581). Só NUVEM. Como Pessoas › Candidatos: a
// permissão `candidatos` e o módulo "Vagas e candidatos"; só o presidente e o gerente (os ajustes mexem no custo da IA,
// no piso da função e no documento que libera a 12x36).
@Controller('contratacao')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard, ModuloGuard)
@RequirePerm('candidatos')
@RequireModulo(MODULO_VAGAS)
@Roles('presidente', 'gerente')
export class ContratacaoController {
  constructor(private readonly contratacao: ContratacaoService) {}

  @Get('ajustes')
  ajustes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.contratacao.ajustes(user.tenantId, unidade, user.categoria);
  }

  @Put('ajustes')
  salvarAjustes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.contratacao.salvarAjustes(user, unidade, dto);
  }

  @Get('pisos')
  pisos(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.contratacao.pisos(user.tenantId, unidade);
  }

  @Post('pisos')
  criarPiso(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.contratacao.criarPiso(user, unidade, dto);
  }

  @Delete('pisos/:id')
  @HttpCode(200)
  excluirPiso(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.contratacao.excluirPiso(user, unidade, id);
  }

  @Get('acordos')
  acordos(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.contratacao.acordos(user.tenantId, unidade);
  }

  // O PDF assinado (multipart, campo `file`): o multer para no 5 MB antes de ler o resto; o servidor confere os bytes.
  @Post('acordos')
  @UseInterceptors(...ENVIO_DO_ACORDO)
  enviarAcordo(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Body() dto: any,
    @UploadedFile() file?: { buffer?: Buffer; originalname?: string },
  ) {
    return this.contratacao.enviarAcordo(user, unidade, dto, file);
  }

  // Baixar: sempre como anexo e como PDF (o navegador não abre no lugar), só da empresa e da loja dele.
  @Get('acordos/:id/arquivo')
  async arquivo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    const a = await this.contratacao.arquivoDoAcordo(user.tenantId, unidade, id);
    return new StreamableFile(a.bytes, { type: 'application/pdf', disposition: disposicaoDoArquivo(a.nome), length: a.bytes.length });
  }

  @Delete('acordos/:id')
  @HttpCode(200)
  excluirAcordo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.contratacao.excluirAcordo(user, unidade, id);
  }
}
