import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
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
import { AdmissaoService } from './admissao.service';
import { ENVIO_DA_ADMISSAO } from './arquivo-da-admissao';
import { MODULO_CONTRATACAO } from './contratar';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Pessoas › Contratação › Admissões (frente 2 da contratação, migs 582 e 583). Só NUVEM. Só o presidente e o gerente com a
// permissão "Admissões" (a supervisão nunca), com o módulo "Contratação" ligado na loja do cabeçalho; o serviço confere o
// nível de novo (V96) e filtra pela loja (V48/V86).
@Controller('admissoes')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard, ModuloGuard)
@RequirePerm('admissoes')
@RequireModulo(MODULO_CONTRATACAO)
@Roles('presidente', 'gerente')
export class AdmissaoController {
  constructor(private readonly admissoes: AdmissaoService) {}

  // A prévia do "Contratar" (sem gravar): a mesma conta que o servidor confere de novo no "Contratar" (V74).
  @Post('previa')
  @HttpCode(200)
  previa(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.admissoes.previa(user, unidade, dto);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  lista(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.admissoes.lista(user, unidade, q ?? {});
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  gaveta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.admissoes.gaveta(user, unidade, id);
  }

  @Post(':id/link')
  @HttpCode(200)
  linkNovo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.admissoes.linkNovo(user, unidade, id);
  }

  // A foto do documento (ou o ASO) para conferir na gaveta: decifrado, sem cache, aberto no navegador.
  @Get(':id/documentos/:docId')
  @Header('Cache-Control', 'no-store')
  async documento(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('id') id: string,
    @Param('docId') docId: string,
  ) {
    const a = await this.admissoes.arquivo(user, unidade, id, docId);
    const ext = a.mime === 'application/pdf' ? 'pdf' : a.mime.split('/')[1];
    return new StreamableFile(a.bytes, { type: a.mime, disposition: `inline; filename="${a.tipo}.${ext}"`, length: a.bytes.length });
  }

  @Post(':id/documento')
  @HttpCode(200)
  conferirDocumento(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.admissoes.conferir(user, unidade, id, 'documento', dto);
  }

  @Post(':id/pix')
  @HttpCode(200)
  conferirPix(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.admissoes.conferir(user, unidade, id, 'pix', dto);
  }

  // O ASO: o resultado, a data e o arquivo (até 5 MB, conferido ANTES de ler tudo — o multer para no limite; V127).
  @Post(':id/aso')
  @HttpCode(200)
  @UseInterceptors(...ENVIO_DA_ADMISSAO)
  aso(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('id') id: string,
    @Body() dto: any,
    @UploadedFile() arquivo?: { buffer?: Buffer; size?: number },
  ) {
    return this.admissoes.aso(user, unidade, id, dto, arquivo);
  }

  @Post(':id/encerrar')
  @HttpCode(200)
  encerrar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.admissoes.encerrar(user, unidade, id, dto);
  }
}
