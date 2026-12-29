import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePermUmaDe } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import type { UploadedFileLike } from '../midia/midia.service';
import { CUIDA_DOS_RECOLHIDOS, VE_OS_RECOLHIDOS } from './alimentos.comum';
import { LerDaLojaDto } from './dto/equipe.dto';
import { idDaRota, lerPelaPorta, semCampos } from './dto/porta';
import { EtiquetasDto, LoteDto } from './dto/recolhidos.dto';
import { LoteDaFotoService } from './lote-foto.service';
import { RecolhidosService } from './recolhidos.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Uma foto por vez, até 8 MB, como o visor da cozinha. */
const FOTO_DO_LOTE = FileInterceptor('file', { defParamCharset: 'utf8', limits: { files: 1, fileSize: 8 * 1024 * 1024 } });
const daLoja = (x: any): string | undefined => lerPelaPorta(LerDaLojaDto, x ?? {}).lojaId?.toLowerCase();

// ESTOQUE › VALIDADES › "RECOLHIDOS" (fase S4 da Segurança dos alimentos; mig 637): o que a Anvisa mandou recolher e a loja comprou, e a
// conferência do lote. Só NUVEM: é nela que a lista é lida. O presidente (todas as lojas) e o gerente (a dele): para ver, "Estoque" ou
// "Checklist & registros"; para gravar, o checklist ou o "editar" do Estoque (`alimentos.comum.ts`). Sem `SEGURANCA_DOS_ALIMENTOS=1`, toda
// rota responde 409 `ALIMENTOS_INDISPONIVEL`. O corpo e a consulta são lidos campo a campo: a tabela está em `dto/recolhidos.dto.ts`.
@Controller('seguranca-alimentos/recolhidos')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePermUmaDe(...VE_OS_RECOLHIDOS)
@Roles('presidente', 'gerente')
export class RecolhidosController {
  constructor(
    private readonly servico: RecolhidosService,
    private readonly foto: LoteDaFotoService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  lista(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.servico.lista(user, unidade, daLoja(q));
  }

  @Post('ler-agora')
  @RequirePermUmaDe(...CUIDA_DOS_RECOLHIDOS)
  @HttpCode(200)
  lerAgora(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.servico.lerAgora(user, unidade, daLoja(dto));
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  abrir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    semCampos(q);
    return this.servico.abrir(user, unidade, idDaRota(id));
  }

  @Post(':id/lote')
  @RequirePermUmaDe(...CUIDA_DOS_RECOLHIDOS)
  @HttpCode(200)
  conferir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.servico.conferir(user, unidade, idDaRota(id), lerPelaPorta(LoteDto, dto));
  }

  /** Guarda a foto e propõe o código: quem grava a conferência é a rota de cima, com o que a pessoa confirmou. */
  @Post(':id/lote/ler')
  @RequirePermUmaDe(...CUIDA_DOS_RECOLHIDOS)
  @HttpCode(200)
  @UseInterceptors(FOTO_DO_LOTE)
  lerLote(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any, @UploadedFile() foto?: UploadedFileLike) {
    semCampos(dto);
    return this.foto.ler(user, unidade, idDaRota(id), foto);
  }

  @Post(':id/etiquetas')
  @RequirePermUmaDe(...CUIDA_DOS_RECOLHIDOS)
  @HttpCode(200)
  etiquetas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.servico.imprimir(user, unidade, idDaRota(id), lerPelaPorta(EtiquetasDto, dto ?? {}).quantas);
  }
}
