import { Body, Controller, Delete, Get, HttpCode, Optional, Param, Post, Put, Query, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AuthUser } from '../../auth/auth-user';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { disposicaoDoArquivo } from '../contratacao/contratacao.controller';
import { ENVIO_DO_PAPEL } from './arquivo-do-papel';
import { LeitorService } from './leitor/leitor.service';
import { leitorLigado } from './leitor/leitor.regras';
import { ArquivoEnviado, VencimentosService } from './vencimentos.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Vencimentos (fase V1; protótipo `mockups/regem-vencimentos.html`, VD-1 a VD-9; mig 602). Só NUVEM (VD-8): registrado em
// CLOUD_ONLY_IMPORTS do `app.module.ts` — no servidor da loja a rota nem existe, e a tela diz que precisa de internet.
// Só o presidente (e o C&O) e o gerente; a régua do que cada um vê (VD-2) é do serviço, na consulta.
// Com o leitor de documentos ligado (LD1; `LEITOR_DE_PAPEIS=1`), ler um papel, as opções da gaveta e a gaveta do papel são as
// dele, que partem destas; o resto das rotas dele fica em `leitor/leitor.controller.ts`.
@Controller('vencimentos')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('presidente', 'gerente')
export class VencimentosController {
  constructor(
    private readonly vencimentos: VencimentosService,
    @Optional() private readonly leitor?: LeitorService,
  ) {}

  private get oLeitor(): LeitorService | null {
    return (leitorLigado() && this.leitor) || null;
  }

  @Get()
  listar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.vencimentos.listar(user, unidade, q);
  }

  @Get('opcoes')
  opcoes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return (this.oLeitor ?? this.vencimentos).opcoes(user, unidade);
  }

  @Get('precisa')
  precisa(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.vencimentos.precisa(user, unidade, q);
  }

  @Post('precisa')
  @HttpCode(200)
  marcarPrecisa(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.vencimentos.marcarPrecisa(user, unidade, dto);
  }

  // V2: lê a foto ou o PDF do papel para preencher a gaveta (multipart, campo `arquivo`). Nada é gravado: a gaveta manda o
  // arquivo de novo no "Guardar", depois da conferência. A rota fixa vem antes das de `:id`.
  @Post('ler')
  @HttpCode(200)
  @UseInterceptors(...ENVIO_DO_PAPEL)
  ler(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any, @UploadedFile() arquivo?: ArquivoEnviado) {
    return this.oLeitor ? this.oLeitor.ler(user, unidade, dto, arquivo) : this.vencimentos.lerOPapel(user, unidade, dto, arquivo);
  }

  @Get(':id')
  detalhe(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return (this.oLeitor ?? this.vencimentos).detalhe(user, unidade, id);
  }

  // Guardar (multipart, campo `arquivo` opcional): o multer para nos 10 MB antes de ler o resto; o servidor confere os bytes.
  @Post()
  @UseInterceptors(...ENVIO_DO_PAPEL)
  guardar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any, @UploadedFile() arquivo?: ArquivoEnviado) {
    return this.vencimentos.guardar(user, unidade, dto, arquivo);
  }

  @Put(':id')
  @UseInterceptors(...ENVIO_DO_PAPEL)
  editar(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('id') id: string,
    @Body() dto: any,
    @UploadedFile() arquivo?: ArquivoEnviado,
  ) {
    return this.vencimentos.editar(user, unidade, id, dto, arquivo);
  }

  @Post(':id/resolvendo')
  @HttpCode(200)
  resolvendo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.vencimentos.resolvendo(user, unidade, id, dto);
  }

  // "Já renovei": o comprovante (multipart, campo `arquivo`) e a data nova.
  @Post(':id/renovar')
  @HttpCode(200)
  @UseInterceptors(...ENVIO_DO_PAPEL)
  renovar(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('id') id: string,
    @Body() dto: any,
    @UploadedFile() arquivo?: ArquivoEnviado,
  ) {
    return this.vencimentos.renovar(user, unidade, id, dto, arquivo);
  }

  @Post(':id/manutencao')
  @HttpCode(200)
  manutencao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.vencimentos.pedirManutencao(user, unidade, id);
  }

  // "Ver o arquivo": sempre como anexo e com o tipo conferido pelos bytes na entrada; a abertura fica na trilha.
  @Get(':id/arquivo')
  async arquivo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    const a = await this.vencimentos.arquivo(user, unidade, id);
    return new StreamableFile(a.bytes, { type: a.mime, disposition: disposicaoDoArquivo(a.nome), length: a.bytes.length });
  }

  @Delete(':id')
  @HttpCode(200)
  apagar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.vencimentos.apagar(user, unidade, id);
  }
}
