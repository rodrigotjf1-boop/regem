import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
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
import { disposicaoDoArquivo } from '../contratacao/contratacao.controller';
import type { UploadedFileLike } from '../midia/midia.service';
import { SyncCtx, SyncCtxData, SyncTokenGuard } from '../sync/sync-token.guard';
import { EmpresaDaLojaGuard } from '../whatsapp/whatsapp-da-loja.controller';
import { CozinhaAjustesService } from './cozinha-ajustes.service';
import { CozinhaLeituraService } from './cozinha-leitura.service';
import { CozinhaMedidasService } from './cozinha-medidas.service';
import { folhaDoMes, nomeDoArquivo, pdfDaPlanilha } from './cozinha-planilha-pdf';
import { CozinhaVisorService } from './cozinha-visor.service';
import {
  AjustesDto,
  AmostraDto,
  AnotarMedidaDto,
  CorrigirMedidaDto,
  DecisaoDto,
  EquipamentoMudadoDto,
  EquipamentoNovoDto,
  EsfriamentoDto,
  idDaRota,
  lerPelaPorta,
  LojaDto,
  OleoDto,
  PlanilhaDto,
  ProcurarDto,
  semCampos,
} from './dto/cozinha.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Uma foto por vez, até 8 MB (o teto do envio de mídia); o nome chega em UTF-8. */
const FOTO_DO_VISOR = FileInterceptor('file', { defParamCharset: 'utf8', limits: { files: 1, fileSize: 8 * 1024 * 1024 } });

// AS MEDIDAS DA COZINHA (fase S1 da Segurança dos alimentos; protótipo `mockups/regem-seguranca-dos-alimentos.html`; mig 622), na nuvem e no
// servidor da loja. Mede quem está no turno (a permissão "Checklist & registros"); equipamento, hora e faixa são do gerente da loja e do
// presidente. O corpo e a consulta são lidos campo a campo (V100, V158): a tabela está em `dto/cozinha.dto.ts`.
@Controller('cozinha')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('checklist')
export class CozinhaController {
  constructor(
    private readonly leitura: CozinhaLeituraService,
    private readonly medidas: CozinhaMedidasService,
    private readonly ajustes: CozinhaAjustesService,
    private readonly visor: CozinhaVisorService,
  ) {}

  // Checklist & registros › Cozinha.
  @Get('medidas')
  aba(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.leitura.aba(user, unidade, lerPelaPorta(LojaDto, q));
  }

  /** As lojas que a pessoa vê, seja qual for a do seletor: a tela só mostra e manda as medidas guardadas no aparelho que são delas. */
  @Get('medidas/lojas')
  lojas(@CurrentUser() user: AuthUser, @Query() q: any) {
    semCampos(q);
    return this.leitura.lojas(user, user.unidadeId ?? null);
  }

  /** O bloco de Tarefas. */
  @Get('medidas/turno')
  turno(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    semCampos(q);
    return this.leitura.turno(user, unidade);
  }

  @Get('medidas/planilha')
  planilha(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.leitura.planilha(user, unidade, lerPelaPorta(PlanilhaDto, q));
  }

  @Get('medidas/planilha.pdf')
  async planilhaEmPdf(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    const folha = folhaDoMes(await this.leitura.mes(user, unidade, lerPelaPorta(PlanilhaDto, q)), user.nome ?? null);
    const bytes = await pdfDaPlanilha(folha);
    return new StreamableFile(bytes, { type: 'application/pdf', disposition: disposicaoDoArquivo(nomeDoArquivo(folha)), length: bytes.length });
  }

  @Get('medidas/equipamentos/:id')
  equipamento(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.leitura.equipamento(user, unidade, idDaRota(id));
  }

  @Post('medidas')
  @HttpCode(200)
  anotar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.medidas.anotar(user, unidade, lerPelaPorta(AnotarMedidaDto, dto), 'tela');
  }

  @Post('medidas/decisao')
  @HttpCode(200)
  decidir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.medidas.decidir(user, unidade, lerPelaPorta(DecisaoDto, dto), 'tela');
  }

  @Post('medidas/:id/corrigir')
  @HttpCode(200)
  corrigir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.medidas.corrigir(user, unidade, idDaRota(id), lerPelaPorta(CorrigirMedidaDto, dto));
  }

  /** A foto do visor: fica guardada, e a resposta propõe o número. Quem confirma é a pessoa, no `POST medidas`. */
  @Post('visor')
  @HttpCode(200)
  @UseInterceptors(FOTO_DO_VISOR)
  lerOVisor(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any, @UploadedFile() foto?: UploadedFileLike) {
    semCampos(dto);
    return this.visor.ler(user, unidade, foto);
  }

  @Post('esfriamentos')
  @HttpCode(200)
  esfriar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.medidas.esfriar(user, unidade, lerPelaPorta(EsfriamentoDto, dto));
  }

  @Post('esfriamentos/:id/cancelar')
  @HttpCode(200)
  cancelarEsfriamento(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    semCampos(dto);
    return this.medidas.cancelarEsfriamento(user, unidade, idDaRota(id));
  }

  @Post('oleo')
  @HttpCode(200)
  anotarOleo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.medidas.anotarOleo(user, unidade, lerPelaPorta(OleoDto, dto));
  }

  @Post('amostras')
  @HttpCode(200)
  anotarAmostra(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.medidas.anotarAmostra(user, unidade, lerPelaPorta(AmostraDto, dto));
  }

  @Post('amostras/:id/descartar')
  @HttpCode(200)
  descartarAmostra(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    semCampos(dto);
    return this.medidas.descartarAmostra(user, unidade, idDaRota(id));
  }

  @Post('amostras/:id/etiquetas')
  @HttpCode(200)
  etiquetasDaAmostra(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    semCampos(dto);
    return this.medidas.etiquetasDaAmostra(user, unidade, idDaRota(id));
  }

  // Configurações › Cozinha e alimentos: o gerente da loja e o presidente.
  @Get('ajustes')
  @Roles('presidente', 'gerente')
  lerAjustes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.ajustes.ler(user, unidade, lerPelaPorta(LojaDto, q));
  }

  @Get('ajustes/procurar')
  @Roles('presidente', 'gerente')
  procurar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.ajustes.procurar(user, unidade, lerPelaPorta(ProcurarDto, q));
  }

  @Put('ajustes')
  @Roles('presidente', 'gerente')
  mudarAjustes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.ajustes.mudar(user, unidade, lerPelaPorta(AjustesDto, dto));
  }

  @Post('equipamentos')
  @HttpCode(200)
  @Roles('presidente', 'gerente')
  incluirEquipamento(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.ajustes.incluirEquipamento(user, unidade, lerPelaPorta(EquipamentoNovoDto, dto));
  }

  @Put('equipamentos/:id')
  @Roles('presidente', 'gerente')
  mudarEquipamento(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.ajustes.mudarEquipamento(user, unidade, idDaRota(id), lerPelaPorta(EquipamentoMudadoDto, dto));
  }
}

// O pedido do servidor da loja, na nuvem: a empresa vem da credencial dele e tem de ser a de quem está logado lá (o servidor
// reaproveitado de outra loja mandaria a foto de uma empresa para a conta da outra). Só lê a foto; quem a guarda é a loja.
@Controller('cozinha/visor')
@CloudOnly()
@UseGuards(SyncTokenGuard, EmpresaDaLojaGuard)
export class CozinhaVisorDaLojaController {
  constructor(private readonly visor: CozinhaVisorService) {}

  @Post('da-loja')
  @HttpCode(200)
  @UseInterceptors(FOTO_DO_VISOR)
  daLoja(@SyncCtx() ctx: SyncCtxData, @UploadedFile() foto?: UploadedFileLike) {
    return this.visor.paraALoja(ctx, foto);
  }
}
