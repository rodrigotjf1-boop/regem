import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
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
import { MODULO_CONTRATACAO } from '../admissao/contratar';
import { ENVIO_DO_COMPROVANTE, type ArquivoRecebido } from './arquivo-do-comprovante';
import { ContaDoDiaService } from './conta-do-dia.service';
import { PagamentoDaContaService } from './pagamento-da-conta.service';
import { ValeDoMesService } from './vale-do-mes.service';
import { ValeDoTurnoService } from './vale-do-turno.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O arquivo que desce: como anexo, com o tipo gravado e sem o navegador adivinhar outro (V127). */
export function comoAnexo(res: any, a: { arquivo: string; mime: string; bytes: Buffer }): StreamableFile {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return new StreamableFile(a.bytes, { type: a.mime, disposition: `attachment; filename="${a.arquivo}"`, length: a.bytes.length });
}

// Pessoas › Contratação › Contas do dia (frente 3 da contratação, fase 8). Só NUVEM. Só o presidente e o gerente com a permissão
// "Admissões", com o módulo "Contratação" ligado; o serviço confere o nível, a loja da linha e o módulo de novo (V96/V86). O `:id`
// é o da CONVOCAÇÃO. A consulta, o corpo e o formulário chegam crus e são conferidos pela classe da porta (V100/V158). As rotas
// `vales` e `vale-do-mes` vêm antes de `:id`, para não virar um id.
@Controller('contas-do-dia')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard, ModuloGuard)
@RequirePerm('admissoes')
@RequireModulo(MODULO_CONTRATACAO)
@Roles('presidente', 'gerente')
export class ContaDoDiaController {
  constructor(
    private readonly contas: ContaDoDiaService,
    private readonly pagamentos: PagamentoDaContaService,
    private readonly valesDoTurno: ValeDoTurnoService,
    private readonly valeDoMes: ValeDoMesService,
  ) {}

  // A lista: as situações com a contagem, a busca e o período (pelo dia da loja).
  @Get()
  @Header('Cache-Control', 'no-store')
  listar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() consulta: any) {
    return this.contas.listar(user, unidade, consulta ?? {});
  }

  // A faixa "Creditar o vale-transporte antes do turno" e os já creditados.
  @Get('vales')
  @Header('Cache-Control', 'no-store')
  vales(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.valesDoTurno.listar(user, unidade);
  }

  // "Marcar como creditado".
  @Post('vales/:id')
  @HttpCode(200)
  creditarVale(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.valesDoTurno.creditar(user, unidade, id, corpo);
  }

  // Pessoas › Contratação › Vale-transporte: o vale do mês de quem é CLT (mig 600).
  @Get('vale-do-mes')
  @Header('Cache-Control', 'no-store')
  valeDoMesDaLoja(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() consulta: any) {
    return this.valeDoMes.listar(user, unidade, consulta ?? {});
  }

  // "Informar o valor do dia" (a ida e a volta de um dia; null volta à ficha da pessoa).
  @Post('vale-do-mes/:admissaoId')
  @HttpCode(200)
  informarValorDoDia(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('admissaoId') id: string, @Body() corpo: any) {
    return this.valeDoMes.informarValorDoDia(user, unidade, id, corpo);
  }

  // A conta na gaveta (a ainda não paga se refaz pelas marcações de agora).
  @Get(':id')
  @Header('Cache-Control', 'no-store')
  ver(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.contas.ver(user, unidade, id);
  }

  // O INSS e o líquido para a data do pagamento (o diálogo de lançar).
  @Get(':id/previa-do-pagamento')
  @Header('Cache-Control', 'no-store')
  previa(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Query() consulta: any) {
    return this.contas.previa(user, unidade, id, consulta ?? {});
  }

  // "Conferir a conta": não paga, libera o lançamento.
  @Post(':id/conferir')
  @HttpCode(200)
  conferir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.contas.conferir(user, unidade, id, corpo);
  }

  // "Lançar e mandar o recibo": o que a loja pagou no app do banco, com o comprovante (até 5 MB, conferido ANTES de ler tudo).
  @Post(':id/pagamento')
  @HttpCode(200)
  @UseInterceptors(...ENVIO_DO_COMPROVANTE)
  lancar(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('id') id: string,
    @Body() corpo: any,
    @UploadedFile() arquivo?: ArquivoRecebido,
  ) {
    return this.pagamentos.lancar(user, unidade, id, corpo, arquivo);
  }

  // "Corrigir e mandar o recibo": outro lançamento, que fica no histórico.
  @Post(':id/correcao')
  @HttpCode(200)
  @UseInterceptors(...ENVIO_DO_COMPROVANTE)
  corrigir(
    @CurrentUser() user: AuthUser,
    @UnidadeAtual() unidade: string | null,
    @Param('id') id: string,
    @Body() corpo: any,
    @UploadedFile() arquivo?: ArquivoRecebido,
  ) {
    return this.pagamentos.corrigir(user, unidade, id, corpo, arquivo);
  }

  // "Mandar de novo": o mesmo PDF guardado.
  @Post(':id/recibo/reenviar')
  @HttpCode(200)
  reenviar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.pagamentos.reenviar(user, unidade, id, corpo);
  }

  // "Baixar o recibo (PDF)".
  @Get(':id/recibo')
  @Header('Cache-Control', 'no-store')
  async recibo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Res({ passthrough: true }) res: any) {
    return comoAnexo(res, await this.pagamentos.recibo(user, unidade, id));
  }

  // O comprovante do Pix que a loja anexou.
  @Get(':id/comprovante')
  @Header('Cache-Control', 'no-store')
  async comprovante(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Res({ passthrough: true }) res: any) {
    return comoAnexo(res, await this.pagamentos.comprovante(user, unidade, id));
  }

  // "Responder no WhatsApp" à dúvida que a pessoa mandou pelo link.
  @Post(':id/duvida/responder')
  @HttpCode(200)
  responderDuvida(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() corpo: any) {
    return this.contas.responderDuvida(user, unidade, id, corpo);
  }
}
