import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { ENVIO_DO_ACORDO } from '../contratacao/arquivo-do-acordo';
import { disposicaoDoArquivo } from '../contratacao/contratacao.controller';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { ConciliacaoAjustesService } from './conciliacao-ajustes.service';
import { ConciliacaoDecisoesService } from './conciliacao-decisoes.service';
import { ConciliacaoPinService } from './conciliacao-pin.service';
import { ConciliacaoTaxasService, type ArquivoEnviado } from './conciliacao-taxas.service';
import { exigirDisponivel } from './conciliacao.comum';
import { conciliacaoDisponivel } from './conciliacao.regras';
import { ConciliacaoService } from './conciliacao.service';
import {
  AbrirRecebivelDto,
  AceitarDto,
  AnotarDto,
  BuscarPixDto,
  CasarDto,
  DesfazerDto,
  DesmarcarGolpeDto,
  FecharMesDto,
  ListarConciliacaoDto,
  MarcarGolpeDto,
  ReabrirMesDto,
  ReconhecerDto,
  SalvarAjustesDto,
  SalvarTaxaDto,
  TaxasDoMesDto,
} from './dto/conciliacao.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O que grava: a pessoa decide uma coisa por vez. */
const POUCAS = { default: { ttl: 60000, limit: 10 } };

/** O pedido conferido campo a campo pela classe da porta (V100, V158). Desligada, a resposta é uma só, sem ler o que veio. */
function ler<T extends object>(Classe: new () => T, cru: unknown): T {
  exigirDisponivel();
  return lerPelaPorta(Classe, cru);
}

// Financeiro › Banco e repasses › Conciliação e Formas de pagamento › Taxas do mês (fase CN1; protótipo `mockups/regem-conciliacao.html`,
// CN-1 a CN-18; mig 619). Só NUVEM (CN-17): registrado em CLOUD_ONLY_IMPORTS do `app.module.ts` — no servidor da loja a rota nem existe.
//
// SÓ O PRESIDENTE em toda rota (CN-13): o gerente não recebe a conciliação nem a contagem. A exceção é a leitura das taxas, em que ele vê a
// loja dele, com a taxa e os reais só se tiver "Ver valores em R$". Nenhuma rota paga, transfere, antecipa nem abre contestação: as que
// gravam só registram o que a pessoa decidiu, com o PIN de aprovação em tudo o que mexe na conta. Sem `CONCILIACAO=1` todas respondem 409
// `CONCILIACAO_INDISPONIVEL`, menos a `disponivel`. As rotas fixas vêm antes das de `:id` e `:mes`.
@Controller('conciliacao')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@Roles('presidente')
export class ConciliacaoController {
  constructor(
    private readonly conciliacao: ConciliacaoService,
    private readonly decisoes: ConciliacaoDecisoesService,
    private readonly taxasDaLoja: ConciliacaoTaxasService,
    private readonly ajustesDaEmpresa: ConciliacaoAjustesService,
    private readonly pins: ConciliacaoPinService,
  ) {}

  // ─── Ler ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

  // O mês: a conta com as partes da diferença, o gráfico por canal, "O que pede você" e a lista com as situações e os filtros.
  @Get()
  @Header('Cache-Control', 'no-store')
  mes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.conciliacao.mes(user, unidade, ler(ListarConciliacaoDto, q));
  }

  // A leitura leve das duas telas (sem banco): a aba e as taxas do mês só aparecem com a conciliação ligada neste ambiente.
  @Get('disponivel')
  @Roles('presidente', 'gerente')
  disponivel() {
    return { disponivel: conciliacaoDisponivel() };
  }

  // Que PIN digitar, com a frase secreta da pessoa.
  @Get('pin')
  @Header('Cache-Control', 'no-store')
  pin(@CurrentUser() user: AuthUser) {
    exigirDisponivel();
    return this.pins.pagina(user);
  }

  // A gaveta: a conta, o que explica, de onde vem cada número, a prova, o texto para perguntar, o que dá para fazer e o que aconteceu.
  @Get('recebivel')
  @Header('Cache-Control', 'no-store')
  recebivel(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.conciliacao.recebivel(user, unidade, ler(AbrirRecebivelDto, q));
  }

  // Os meses: em aberto ou fechado, o que falta de extrato, e cada vez que fechou e reabriu.
  @Get('meses')
  @Header('Cache-Control', 'no-store')
  meses(@CurrentUser() user: AuthUser) {
    return this.conciliacao.meses(user);
  }

  // Achar o pedido pago no Pix do cardápio que foi devolvido por golpe, pelo número ou pelo valor.
  @Get('pix')
  @Header('Cache-Control', 'no-store')
  pix(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.conciliacao.pix(user, unidade, ler(BuscarPixDto, q));
  }

  // "Taxas do mês": o combinado e o cobrado de cada forma. O gerente, só a loja dele (CN-13).
  @Get('taxas')
  @Roles('presidente', 'gerente')
  @RequirePerm('formas_pagamento')
  @Header('Cache-Control', 'no-store')
  taxas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.taxasDaLoja.doMes(user, unidade, ler(TaxasDoMesDto, q));
  }

  // O contrato em PDF que a loja guardou.
  @Get('taxas/:id/contrato')
  @Header('Cache-Control', 'no-store')
  async contrato(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string, @Res({ passthrough: true }) res: any) {
    const c = await this.taxasDaLoja.contrato(user, id);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(c.bytes, { type: 'application/pdf', disposition: disposicaoDoArquivo(c.nome), length: c.bytes.length });
  }

  @Get('ajustes')
  @Header('Cache-Control', 'no-store')
  ajustes(@CurrentUser() user: AuthUser) {
    return this.ajustesDaEmpresa.ler(user);
  }

  // ─── Decidir, com o PIN ─────────────────────────────────────────────────────────────────────────────────────────────────────

  // Informar ou mudar o combinado de uma forma (CN-4), da data para a frente, com o contrato em PDF se houver.
  @Post('taxas')
  @HttpCode(200)
  @Throttle(POUCAS)
  @UseInterceptors(...ENVIO_DO_ACORDO)
  salvarTaxa(@CurrentUser() user: AuthUser, @Body() dto: any, @UploadedFile() file?: ArquivoEnviado) {
    return this.taxasDaLoja.salvar(user, ler(SalvarTaxaDto, dto), file);
  }

  // Aceitar a diferença, com o motivo: vira um "Ajuste de conciliação" (CN-6).
  @Post('aceitar')
  @HttpCode(200)
  @Throttle(POUCAS)
  aceitar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.decisoes.aceitar(user, ler(AceitarDto, dto));
  }

  // "Reconheço" o contrato do repasse retido (CN-11).
  @Post('reconhecer')
  @HttpCode(200)
  @Throttle(POUCAS)
  reconhecer(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.decisoes.reconhecer(user, ler(ReconhecerDto, dto));
  }

  // Casar à mão um crédito do extrato com um recebível (CN-7).
  @Post('casar')
  @HttpCode(200)
  @Throttle(POUCAS)
  casar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.decisoes.casar(user, ler(CasarDto, dto));
  }

  // Desfazer um ajuste (com um estorno) ou um casamento feito à mão.
  @Post('desfazer')
  @HttpCode(200)
  @Throttle(POUCAS)
  desfazer(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.decisoes.desfazer(user, ler(DesfazerDto, dto));
  }

  // Fechar o mês da empresa inteira (CN-12): dali em diante ele se lê da cópia.
  @Post('meses/:mes/fechar')
  @HttpCode(200)
  @Throttle(POUCAS)
  fechar(@CurrentUser() user: AuthUser, @Param('mes') mes: string, @Body() dto: any) {
    return this.decisoes.fechar(user, mes, ler(FecharMesDto, dto));
  }

  // Reabrir, com o motivo: fica no histórico (CN-12).
  @Post('meses/:mes/reabrir')
  @HttpCode(200)
  @Throttle(POUCAS)
  reabrir(@CurrentUser() user: AuthUser, @Param('mes') mes: string, @Body() dto: any) {
    return this.decisoes.reabrir(user, mes, ler(ReabrirMesDto, dto));
  }

  // ─── Anotar, sem PIN: não mexe na conta ─────────────────────────────────────────────────────────────────────────────────────

  // "Perguntei", "contestei", "não reconheço" e "ciente do prazo".
  @Post('anotar')
  @HttpCode(200)
  @Throttle(POUCAS)
  anotar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.decisoes.anotar(user, ler(AnotarDto, dto));
  }

  // Marcar o Pix do cardápio que foi devolvido por golpe (CN-10): o provedor ainda não diz isso ao Regem.
  @Post('golpe')
  @HttpCode(200)
  @Throttle(POUCAS)
  golpe(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.decisoes.marcarGolpe(user, ler(MarcarGolpeDto, dto));
  }

  @Post('golpe/desfazer')
  @HttpCode(200)
  @Throttle(POUCAS)
  desmarcarGolpe(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.decisoes.desmarcarGolpe(user, ler(DesmarcarGolpeDto, dto));
  }

  // Só os ajustes que mudaram. Ligar o resumo à contabilidade pede o PIN.
  @Put('ajustes')
  @Throttle(POUCAS)
  salvarAjustes(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.ajustesDaEmpresa.salvar(user, ler(SalvarAjustesDto, dto));
  }
}
