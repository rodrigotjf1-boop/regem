import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { disposicaoDoArquivo } from '../contratacao/contratacao.controller';
import { ENVIO_DO_PAPEL } from '../vencimentos/arquivo-do-papel';
import { SaudeAcidenteContadorService } from './saude-acidente-contador.service';
import { SaudeAcidenteDepoisService } from './saude-acidente-depois.service';
import { SaudeAcidentesService } from './saude-acidentes.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PARTE "ACIDENTES" de Pessoas › Saúde e segurança (fase SS3; protótipo `mockups/regem-saude-e-seguranca.html`; mig 642). As mesmas regras
// do `saude-trabalho.controller.ts`, e mais uma: o gerente só entra enquanto o presidente deixar (403 `ACIDENTES_FECHADOS`). O corpo é
// conferido campo a campo pela porta (`dto/acidente.dto.ts`), que não tem lugar para o que o médico disse nem para a culpa.
@Controller('saude-trabalho/acidentes')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('ponto_gerencial')
@Roles('presidente', 'gerente')
export class SaudeAcidentesController {
  constructor(
    private readonly acidentes: SaudeAcidentesService,
    private readonly contador: SaudeAcidenteContadorService,
    private readonly depois: SaudeAcidenteDepoisService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  lista(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.acidentes.lista(user, unidade, q);
  }

  /** Quem pode ter se machucado, para o diálogo que abre o caso. */
  @Get('quem')
  @Header('Cache-Control', 'no-store')
  quem(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.acidentes.quem(user, unidade, q);
  }

  @Post()
  @HttpCode(200)
  abrir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.acidentes.abrir(user, unidade, dto);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  ver(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.acidentes.ver(user, unidade, id);
  }

  // ─── A ficha ─────────────────────────────────────────────────────────────

  @Post(':id/ficha')
  @HttpCode(200)
  ficha(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.acidentes.ficha(user, unidade, id, dto);
  }

  @Post(':id/foto')
  @HttpCode(200)
  @UseInterceptors(...ENVIO_DO_PAPEL)
  foto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any, @UploadedFile() arquivo?: { buffer: Buffer }) {
    return this.acidentes.foto(user, unidade, id, dto, arquivo);
  }

  @Get(':id/fotos/:foto')
  @Header('Cache-Control', 'no-store')
  async verFoto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('foto') foto: string, @Res({ passthrough: true }) res: any) {
    const f = await this.acidentes.verFoto(user, unidade, id, foto);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(f.bytes, { type: f.mime, disposition: disposicaoDoArquivo(f.nome), length: f.bytes.length });
  }

  @Post(':id/fotos/:foto/tirar')
  @HttpCode(200)
  tirarFoto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('foto') foto: string, @Body() dto: any) {
    return this.acidentes.tirarFoto(user, unidade, id, foto, dto);
  }

  @Post(':id/afastamento')
  @HttpCode(200)
  afastamento(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.acidentes.afastamento(user, unidade, id, dto);
  }

  @Post(':id/desfazer')
  @HttpCode(200)
  desfazer(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.acidentes.desfazer(user, unidade, id, dto);
  }

  // ─── O contador ──────────────────────────────────────────────────────────

  @Post(':id/mandar')
  @HttpCode(200)
  mandar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.contador.mandar(user, unidade, id, dto);
  }

  @Get(':id/papeis/:papel')
  @Header('Cache-Control', 'no-store')
  papel(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('papel') papel: string) {
    return this.contador.papel(user, unidade, id, papel);
  }

  @Post(':id/numero')
  @HttpCode(200)
  numero(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.contador.numero(user, unidade, id, dto);
  }

  @Post(':id/numero/desfazer')
  @HttpCode(200)
  desfazerNumero(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.contador.desfazerNumero(user, unidade, id, dto);
  }

  // ─── Depois ──────────────────────────────────────────────────────────────

  @Post(':id/causa')
  @HttpCode(200)
  causa(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.depois.causa(user, unidade, id, dto);
  }
}
