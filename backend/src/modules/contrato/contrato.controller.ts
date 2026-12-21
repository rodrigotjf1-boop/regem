import { Body, Controller, Get, HttpCode, Param, Post, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { Response } from 'express';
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
import { ENVIO_DO_ARQUIVO_ASSINADO } from './arquivo-assinado';
import { ContratoService } from './contrato.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CONTRATO DA ADMISSÃO (frente 2 da contratação, fase 4; mig 584). Só NUVEM. Pessoas › Contratação › Admissões, gaveta
// "Contrato e documentos": a permissão `admissoes`, o módulo "Contratação" ligado na loja e o presidente ou o gerente (quem
// admite). A loja em uso (`@UnidadeAtual()`) recorta: a admissão de outra loja ou de outra empresa é 404.
@Controller('admissoes')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard, ModuloGuard)
@RequirePerm('admissoes')
@RequireModulo('contratacao')
@Roles('presidente', 'gerente')
export class ContratoController {
  constructor(private readonly contrato: ContratoService) {}

  // A gaveta: os envelopes da admissão, o que falta para montar, quem assina pela loja e o jeito de assinar.
  @Get(':id/contrato')
  daAdmissao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.contrato.daAdmissao(user, unidade, id);
  }

  // Monta o envelope (`{ tipo: 'admissao' | 'termo_imagem', modo? }`); a repetição devolve o vivo.
  @Post(':id/contrato')
  @HttpCode(200)
  montar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.contrato.montar(user, unidade, id, dto);
  }

  // O PDF do envelope (do conteúdo gravado), para imprimir ou conferir. Nada guardado no navegador.
  @Get(':id/contrato/:envId/pdf')
  async pdf(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('id') id: string,
    @Param('envId') envId: string,
    @Res() res: Response,
  ) {
    const { bytes, nome } = await this.contrato.pdf(user, unidade, id, envId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${nome}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(bytes);
  }

  // A ficha de entregas do uniforme (mig 607), em branco, para imprimir quando precisar de outra.
  @Get(':id/contrato/:envId/ficha-do-uniforme')
  async fichaDoUniforme(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('id') id: string,
    @Param('envId') envId: string,
    @Res() res: Response,
  ) {
    const { bytes, nome } = await this.contrato.fichaDoUniforme(user, unidade, id, envId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${nome}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(bytes);
  }

  // A cópia assinada guardada (o papel anexado ou o PDF do provedor), decifrada só agora. Auditado.
  @Get(':id/contrato/:envId/arquivo')
  async arquivo(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('id') id: string,
    @Param('envId') envId: string,
    @Res() res: Response,
  ) {
    const { bytes, mime, nome } = await this.contrato.arquivo(user, unidade, id, envId);
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', `inline; filename="${nome}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(bytes);
  }

  // No papel: "Já imprimi".
  @Post(':id/contrato/:envId/impresso')
  @HttpCode(200)
  impresso(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('envId') envId: string) {
    return this.contrato.impresso(user, unidade, id, envId);
  }

  // No papel: a foto ou o PDF do envelope assinado (multipart, campo `arquivo`, até 5 MB).
  @Post(':id/contrato/:envId/anexar')
  @HttpCode(200)
  @UseInterceptors(...ENVIO_DO_ARQUIVO_ASSINADO)
  anexar(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('id') id: string,
    @Param('envId') envId: string,
    @UploadedFile() file?: { buffer?: Buffer; size?: number },
  ) {
    return this.contrato.anexar(user, unidade, id, envId, file);
  }

  // Refazer: cancela o envelope que ainda não foi assinado.
  @Post(':id/contrato/:envId/cancelar')
  @HttpCode(200)
  cancelar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('envId') envId: string) {
    return this.contrato.cancelar(user, unidade, id, envId);
  }

  // Pela internet: cria o documento na ZapSign e manda o link à pessoa pelo WhatsApp da loja.
  @Post(':id/contrato/:envId/enviar')
  @HttpCode(200)
  enviar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('envId') envId: string) {
    return this.contrato.enviar(user, unidade, id, envId);
  }

  // Pela internet: "Mandar um lembrete" (um a cada 10 minutos).
  @Post(':id/contrato/:envId/lembrete')
  @HttpCode(200)
  lembrete(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('envId') envId: string) {
    return this.contrato.lembrete(user, unidade, id, envId);
  }

  // Pela internet: "Conferir agora" (consulta a ZapSign já; no máximo uma vez a cada 30 segundos).
  @Post(':id/contrato/:envId/conferir')
  @HttpCode(200)
  conferir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('envId') envId: string) {
    return this.contrato.conferirAgora(user, unidade, id, envId);
  }
}
