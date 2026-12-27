import { Body, Controller, HttpCode, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { semCampos } from '../cozinha/dto/cozinha.dto';
import type { UploadedFileLike } from '../midia/midia.service';
import { SyncCtx, SyncCtxData, SyncTokenGuard } from '../sync/sync-token.guard';
import { EmpresaDaLojaGuard } from '../whatsapp/whatsapp-da-loja.controller';
import { RotuloService } from './rotulo.service';

/** Uma foto por vez, até 8 MB; o nome chega em UTF-8. */
const FOTO_DO_ROTULO = FileInterceptor('file', { defParamCharset: 'utf8', limits: { files: 1, fileSize: 8 * 1024 * 1024 } });

// A FOTO DO RÓTULO (Cadastros › Cardápio › Avisos ao cliente; fase S2 da Segurança dos alimentos), na nuvem e no servidor da loja. A rota só
// lê e propõe. Quem grava é a pessoa: no insumo (`POST /estoque/itens/:id/rotulo`) ou no próprio produto (`PATCH /produtos/:id`). Aberta a
// quem edita o cardápio, como a tela que a usa.
@Controller('rotulos')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('loja')
@Roles('presidente', 'gerente', 'supervisao')
export class RotuloController {
  constructor(private readonly rotulo: RotuloService) {}

  @Post('foto')
  @HttpCode(200)
  @UseInterceptors(FOTO_DO_ROTULO)
  ler(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: unknown, @UploadedFile() foto?: UploadedFileLike) {
    semCampos(dto);
    return this.rotulo.ler(user.tenantId, unidade, foto);
  }
}

/** Do servidor da loja à nuvem: a foto do rótulo, para ler. Autenticada pela credencial de sincronização dele. */
@Controller('rotulos/foto')
@CloudOnly()
@UseGuards(SyncTokenGuard, EmpresaDaLojaGuard)
export class RotuloDaLojaController {
  constructor(private readonly rotulo: RotuloService) {}

  @Post('da-loja')
  @HttpCode(200)
  @UseInterceptors(FOTO_DO_ROTULO)
  daLoja(@SyncCtx() ctx: SyncCtxData, @UploadedFile() foto?: UploadedFileLike) {
    return this.rotulo.paraALoja(ctx, foto);
  }
}
