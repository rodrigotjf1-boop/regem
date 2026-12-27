import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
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
import type { UploadedFileLike } from '../midia/midia.service';
import { SyncCtx, SyncCtxData, SyncTokenGuard } from '../sync/sync-token.guard';
import { EmpresaDaLojaGuard } from '../whatsapp/whatsapp-da-loja.controller';
import {
  AjustesDaManutencaoDto,
  AparelhoMudadoDto,
  AparelhoNovoDto,
  DesfazerDto,
  FalhaDto,
  FeitoDto,
  idDaRota,
  lerPelaPorta,
  LojaDto,
  MudarDeLojaDto,
  ParadaDto,
  ProcurarTarefaDto,
  semCampos,
  ServicoMudadoDto,
  ServicoNovoDto,
} from './dto/manutencao.dto';
import { ManutencaoAgendaService } from './manutencao-agenda.service';
import { ManutencaoAjustesService } from './manutencao-ajustes.service';
import { ManutencaoAparelhosService } from './manutencao-aparelhos.service';
import { ManutencaoEtiquetaService } from './manutencao-etiqueta.service';
import { ManutencaoLeituraService } from './manutencao-leitura.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Uma foto por vez, até 8 MB (o teto do envio de mídia); o nome chega em UTF-8. */
const FOTO_DA_ETIQUETA = FileInterceptor('file', { defParamCharset: 'utf8', limits: { files: 1, fileSize: 8 * 1024 * 1024 } });

// A MANUTENÇÃO PREVENTIVA (fase M1; protótipo `mockups/regem-manutencao-preventiva.html`; mig 627), na nuvem e no servidor da loja: a agenda, os
// aparelhos e os ajustes. Os pedidos de manutenção continuam no controlador deles (`modules/pedido-manutencao`), no mesmo endereço. Anotar é de
// quem está na loja com a permissão "manutencao"; aparelho e prazo, do gerente da loja e do presidente; os ajustes, só do presidente. O corpo e
// a consulta são lidos campo a campo (V100, V158): a tabela está em `dto/manutencao.dto.ts`.
@Controller('manutencao')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('manutencao')
export class ManutencaoController {
  constructor(
    private readonly leitura: ManutencaoLeituraService,
    private readonly servicos: ManutencaoAgendaService,
    private readonly cadastro: ManutencaoAparelhosService,
    private readonly etiqueta: ManutencaoEtiquetaService,
    private readonly ajustes: ManutencaoAjustesService,
  ) {}

  // Tarefas › Manutenção › Agenda.
  @Get('agenda')
  agenda(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    semCampos(q);
    return this.leitura.agenda(user, unidade);
  }

  /** O bloco de Tarefas. */
  @Get('agenda/turno')
  turno(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    semCampos(q);
    return this.leitura.turno(user, unidade);
  }

  /** O que o formulário oferece: onde, o serviço e os prazos sugeridos, cada um com a origem. */
  @Get('agenda/opcoes')
  @Roles('presidente', 'gerente')
  opcoes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.leitura.opcoes(user, unidade, lerPelaPorta(LojaDto, q));
  }

  @Get('agenda/:id')
  servico(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    semCampos(q);
    return this.leitura.servico(user, unidade, idDaRota(id));
  }

  @Post('agenda')
  @HttpCode(200)
  @Roles('presidente', 'gerente')
  incluirServico(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.servicos.incluir(user, unidade, lerPelaPorta(ServicoNovoDto, dto));
  }

  @Put('agenda/:id')
  @Roles('presidente', 'gerente')
  mudarServico(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.servicos.mudar(user, unidade, idDaRota(id), lerPelaPorta(ServicoMudadoDto, dto));
  }

  @Post('agenda/:id/feito')
  @HttpCode(200)
  feito(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.servicos.feito(user, unidade, idDaRota(id), lerPelaPorta(FeitoDto, dto));
  }

  @Post('agenda/:id/falha')
  @HttpCode(200)
  falha(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.servicos.falha(user, unidade, idDaRota(id), lerPelaPorta(FalhaDto, dto));
  }

  @Post('agenda/:id/desfazer')
  @HttpCode(200)
  desfazer(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.servicos.desfazer(user, unidade, idDaRota(id), lerPelaPorta(DesfazerDto, dto));
  }

  // Tarefas › Manutenção › Aparelhos.
  @Get('aparelhos')
  aparelhos(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    semCampos(q);
    return this.leitura.aparelhos(user, unidade);
  }

  @Get('aparelhos/:id')
  aparelho(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() q: any) {
    semCampos(q);
    return this.leitura.aparelho(user, unidade, idDaRota(id));
  }

  @Post('aparelhos')
  @HttpCode(200)
  @Roles('presidente', 'gerente')
  incluirAparelho(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.cadastro.incluir(user, unidade, lerPelaPorta(AparelhoNovoDto, dto));
  }

  /** A foto da etiqueta: fica guardada, e a resposta propõe os campos. Quem confirma é a pessoa, ao cadastrar ou mudar a ficha. */
  @Post('aparelhos/etiqueta')
  @HttpCode(200)
  @Roles('presidente', 'gerente')
  @UseInterceptors(FOTO_DA_ETIQUETA)
  lerAEtiqueta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any, @UploadedFile() foto?: UploadedFileLike) {
    semCampos(dto);
    return this.etiqueta.ler(user, unidade, foto);
  }

  @Put('aparelhos/:id')
  @Roles('presidente', 'gerente')
  mudarAparelho(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.cadastro.mudar(user, unidade, idDaRota(id), lerPelaPorta(AparelhoMudadoDto, dto));
  }

  @Post('aparelhos/:id/parada')
  @HttpCode(200)
  parada(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.cadastro.parada(user, unidade, idDaRota(id), lerPelaPorta(ParadaDto, dto));
  }

  @Post('aparelhos/:id/loja')
  @HttpCode(200)
  @Roles('presidente')
  mudarDeLoja(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.cadastro.mudarDeLoja(user, unidade, idDaRota(id), lerPelaPorta(MudarDeLojaDto, dto));
  }

  // Configurações › Manutenção: só o presidente.
  @Get('ajustes')
  @Roles('presidente')
  lerAjustes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.ajustes.ler(user, unidade, lerPelaPorta(LojaDto, q));
  }

  @Get('ajustes/procurar')
  @Roles('presidente')
  procurar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.ajustes.procurar(user, unidade, lerPelaPorta(ProcurarTarefaDto, q));
  }

  @Put('ajustes')
  @Roles('presidente')
  mudarAjustes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.ajustes.mudar(user, unidade, lerPelaPorta(AjustesDaManutencaoDto, dto));
  }
}

// O pedido do servidor da loja, na nuvem: a empresa vem da credencial dele e tem de ser a de quem está logado lá. Só lê a foto; quem a guarda
// é a loja.
@Controller('manutencao/aparelhos/etiqueta')
@CloudOnly()
@UseGuards(SyncTokenGuard, EmpresaDaLojaGuard)
export class ManutencaoEtiquetaDaLojaController {
  constructor(private readonly etiqueta: ManutencaoEtiquetaService) {}

  @Post('da-loja')
  @HttpCode(200)
  @UseInterceptors(FOTO_DA_ETIQUETA)
  daLoja(@SyncCtx() ctx: SyncCtxData, @UploadedFile() foto?: UploadedFileLike) {
    return this.etiqueta.paraALoja(ctx, foto);
  }
}
