import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { comoAnexo } from '../conta-do-dia/conta-do-dia.controller';
import { ENVIO_DO_MOTOFRETE, type ArquivoRecebido } from './arquivo-do-motofrete';
import { CadastroDoEntregadorService } from './cadastro-do-entregador.service';
import { NfseDoPrestadorService } from './nfse-do-prestador.service';
import { PastaDoMotofreteService } from './pasta-do-motofrete.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Delivery › Entregadores: a pasta do motofrete, o substituto, o km e a NFS-e do MEI (frente 5 da contratação, fase 11; mig 594). Só
// NUVEM. A supervisão vê a lista; a gaveta, os documentos e as gravações são do presidente e do gerente. O serviço confere a pessoa
// (da empresa, da loja de quem age ou sem loja, com função de entregador) e responde 404 fora disso. O corpo, a consulta e o
// formulário chegam crus e são conferidos pela classe da porta (`dto/motofrete.dto.ts` — V100/V158). `ajustes` vem antes de
// `:colaboradorId`, para não virar um id.
@Controller('entregador/motofrete')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('delivery')
@Roles('presidente', 'gerente')
export class MotofreteController {
  constructor(
    private readonly cadastro: CadastroDoEntregadorService,
    private readonly pastas: PastaDoMotofreteService,
    private readonly notas: NfseDoPrestadorService,
  ) {}

  @Get()
  @Roles('presidente', 'gerente', 'supervisao')
  @Header('Cache-Control', 'no-store')
  listar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.cadastro.listar(user, unidade);
  }

  // "Documento vencido ou faltando": só avisar, ou travar a convocação e a oferta de pedido (vale para a empresa).
  @Put('ajustes')
  ajustes(@CurrentUser() user: AuthUser, @Body() corpo: any) {
    return this.cadastro.salvarAjustes(user, corpo);
  }

  @Get(':colaboradorId')
  @Header('Cache-Control', 'no-store')
  ver(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('colaboradorId') colaboradorId: string) {
    return this.cadastro.ver(user, unidade, colaboradorId);
  }

  @Put(':colaboradorId')
  salvar(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('colaboradorId') colaboradorId: string,
    @Body() corpo: any,
  ) {
    return this.cadastro.salvar(user, unidade, colaboradorId, corpo);
  }

  // ── A pasta ──

  @Put(':colaboradorId/documentos/:item')
  @UseInterceptors(...ENVIO_DO_MOTOFRETE)
  conferir(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('colaboradorId') colaboradorId: string,
    @Param('item') item: string,
    @Body() corpo: any,
    @UploadedFile() arquivo?: ArquivoRecebido,
  ) {
    return this.pastas.conferir(user, unidade, colaboradorId, item, corpo, arquivo);
  }

  @Delete(':colaboradorId/documentos/:item')
  tirar(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('colaboradorId') colaboradorId: string,
    @Param('item') item: string,
    @Query() consulta: any,
  ) {
    return this.pastas.tirar(user, unidade, colaboradorId, item, consulta);
  }

  @Get(':colaboradorId/documentos/:item/arquivo')
  @Header('Cache-Control', 'no-store')
  async arquivoDoDocumento(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('colaboradorId') colaboradorId: string,
    @Param('item') item: string,
    @Query() consulta: any,
    @Res({ passthrough: true }) res: any,
  ) {
    return comoAnexo(res, await this.pastas.arquivo(user, unidade, colaboradorId, item, consulta));
  }

  // ── O substituto do MEI, indicado pela loja (no app, é o próprio MEI quem indica) ──

  @Put(':colaboradorId/substituto')
  indicar(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('colaboradorId') colaboradorId: string,
    @Body() corpo: any,
  ) {
    return this.pastas.indicarSubstituto(user, unidade, colaboradorId, corpo);
  }

  @Delete(':colaboradorId/substituto/:id')
  retirar(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('colaboradorId') colaboradorId: string,
    @Param('id') id: string,
  ) {
    return this.pastas.retirarSubstituto(user, unidade, colaboradorId, id);
  }

  // ── A NFS-e do MEI: sem ela o pagamento não sai ──

  @Post(':colaboradorId/nfse')
  @HttpCode(200)
  @UseInterceptors(...ENVIO_DO_MOTOFRETE)
  anexar(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('colaboradorId') colaboradorId: string,
    @Body() corpo: any,
    @UploadedFile() arquivo?: ArquivoRecebido,
  ) {
    return this.notas.anexar(user, unidade, colaboradorId, corpo, arquivo);
  }

  @Delete(':colaboradorId/nfse/:id')
  tirarNota(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('colaboradorId') colaboradorId: string,
    @Param('id') id: string,
  ) {
    return this.notas.tirar(user, unidade, colaboradorId, id);
  }

  @Get(':colaboradorId/nfse/:id/arquivo')
  @Header('Cache-Control', 'no-store')
  async arquivoDaNota(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('colaboradorId') colaboradorId: string,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: any,
  ) {
    return comoAnexo(res, await this.notas.arquivo(user, unidade, colaboradorId, id));
  }
}
