import { Body, Controller, Get, Header, HttpCode, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { PacoteAjustesService } from './pacote-ajustes.service';
import { PacoteCorrecaoService } from './pacote-correcao.service';
import { PacoteEnvioService } from './pacote-envio.service';
import { PacoteGuiasService } from './pacote-guias.service';
import { PacoteLojaService } from './pacote-loja.service';
import { PacoteMesService } from './pacote-mes.service';
import { PacoteMesesService } from './pacote-meses.service';
import { PacotePaginaService } from './pacote-pagina.service';
import { PacotePessoasService } from './pacote-pessoas.service';
import { pacoteDisponivel } from './pacote.comum';
import { entregar } from './pacote.entrega';

/* eslint-disable @typescript-eslint/no-explicit-any */

const POUCAS = { default: { ttl: 60000, limit: 10 } };

// Financeiro › Pacote do contador (protótipo `mockups/regem-pacote-do-contador.html`, PC-1 a PC-13; mig 631). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do
// `app.module.ts` — no servidor da loja a rota nem existe.
//
// Só o PRESIDENTE. O gerente entra em três rotas de ler, e o serviço monta a resposta dele: a loja dele, o que falta, sem valor, sem contato e sem o envio. O corpo e a
// consulta chegam crus e são conferidos campo a campo pela porta (`dto/pacote.dto.ts`, V100/V158). Sem `PACOTE_DO_CONTADOR=1` todas respondem 409 `PACOTE_INDISPONIVEL`,
// menos a `disponivel`.
//
// O que sai da empresa sai por quatro rotas, e nenhuma manda nada sem o presidente: `mandar`, `link` com parte nova e `correcao` pedem o PIN de aprovação; `cobrar` e o
// `link` das mesmas partes já fazem parte do envio aprovado. Quem recebe só muda em `pessoas`, com o PIN e os dois códigos.
@Controller('pacote-contador')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('presidente')
export class PacoteController {
  constructor(
    private readonly mes: PacoteMesService,
    private readonly envio: PacoteEnvioService,
    private readonly correcao: PacoteCorrecaoService,
    private readonly loja: PacoteLojaService,
    private readonly meses: PacoteMesesService,
    private readonly pagina: PacotePaginaService,
    private readonly pessoas: PacotePessoasService,
    private readonly ajustesDaEmpresa: PacoteAjustesService,
    private readonly guias: PacoteGuiasService,
  ) {}

  // A leitura leve da aba (sem banco): ela só aparece com a chave ligada neste ambiente.
  @Get('disponivel')
  @Roles('presidente', 'gerente')
  disponivel() {
    return { disponivel: pacoteDisponivel() };
  }

  // ─── O pacote do mês ───────────────────────────────────────────────────────────────────────────────

  // As partes do mês com o que falta, a soma, o que mudou e o que dá para fazer agora. Sem `mes`, o último que fechou.
  @Get('mes')
  @Roles('presidente', 'gerente')
  @Header('Cache-Control', 'no-store')
  verOMes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.mes.ver(user, unidade, q);
  }

  @Get('mes/:mes/partes/:parte')
  @Roles('presidente', 'gerente')
  @Header('Cache-Control', 'no-store')
  parte(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('mes') mes: string, @Param('parte') parte: string) {
    return this.mes.parte(user, unidade, mes, parte);
  }

  // "Ver quais": as vendas sem nota, uma a uma.
  @Get('mes/:mes/sem-nota')
  @Header('Cache-Control', 'no-store')
  semNota(@CurrentUser() user: AuthUser, @Param('mes') mes: string, @Query() q: any) {
    return this.mes.semNota(user, mes, q);
  }

  // "Baixar tudo", antes do envio, e "Baixar a cópia", depois dele.
  @Get('mes/:mes/baixar')
  @Header('Cache-Control', 'no-store')
  @Throttle(POUCAS)
  async baixar(@CurrentUser() user: AuthUser, @Param('mes') mes: string, @Res({ passthrough: true }) res: Response) {
    return entregar(await this.meses.tudo(user, mes), res);
  }

  // "Ver como o contador vê": a página de uma pessoa do escritório, sem link e sem baixar.
  @Get('mes/:mes/contador/:pessoaId')
  @Header('Cache-Control', 'no-store')
  comoOContadorVe(@CurrentUser() user: AuthUser, @Param('mes') mes: string, @Param('pessoaId') pessoaId: string) {
    return this.pagina.comoOContadorVe(user, mes, pessoaId);
  }

  // ─── O que sai da empresa ─────────────────────────────────────────────────────────────────────────

  @Post('mes/:mes/mandar')
  @HttpCode(200)
  @Throttle(POUCAS)
  mandar(@CurrentUser() user: AuthUser, @Param('mes') mes: string, @Body() dto: any) {
    return this.envio.mandar(user, mes, dto);
  }

  // "Mandar outro": o link anterior desta pessoa para de abrir.
  @Post('mes/:mes/link')
  @HttpCode(200)
  @Throttle(POUCAS)
  outroLink(@CurrentUser() user: AuthUser, @Param('mes') mes: string, @Body() dto: any) {
    return this.envio.outroLink(user, mes, dto);
  }

  @Post('mes/:mes/cobrar')
  @HttpCode(200)
  @Throttle(POUCAS)
  cobrar(@CurrentUser() user: AuthUser, @Param('mes') mes: string, @Body() dto: any) {
    return this.envio.cobrar(user, mes, dto);
  }

  @Post('mes/:mes/correcao')
  @HttpCode(200)
  @Throttle(POUCAS)
  corrigir(@CurrentUser() user: AuthUser, @Param('mes') mes: string, @Body() dto: any) {
    return this.correcao.mandar(user, mes, dto);
  }

  // ─── O que falta: a gerência e a pergunta do escritório ───────────────────────────────────────────

  @Post('mes/:mes/pedir')
  @HttpCode(200)
  @Throttle(POUCAS)
  pedirAGerencia(@CurrentUser() user: AuthUser, @Param('mes') mes: string, @Body() dto: any) {
    return this.loja.pedir(user, mes, dto);
  }

  @Post('mes/:mes/perguntas/:id/responder')
  @HttpCode(200)
  @Throttle(POUCAS)
  responder(@CurrentUser() user: AuthUser, @Param('mes') mes: string, @Param('id') id: string, @Body() dto: any) {
    return this.loja.responder(user, mes, id, dto);
  }

  // ─── Recibo e meses ───────────────────────────────────────────────────────────────────────────────

  @Get('meses')
  @Header('Cache-Control', 'no-store')
  listarMeses(@CurrentUser() user: AuthUser, @Query() q: any) {
    return this.meses.lista(user, q);
  }

  @Get('meses/:mes')
  @Header('Cache-Control', 'no-store')
  porDentro(@CurrentUser() user: AuthUser, @Param('mes') mes: string) {
    return this.meses.porDentro(user, mes);
  }

  // ─── O que o escritório mandou de volta (P4) ───────────────────────────────────────

  // As guias que esperam a conferência e os contracheques do mês. Sem o conteúdo de nenhum.
  @Get('guias')
  @Header('Cache-Control', 'no-store')
  oQueChegou(@CurrentUser() user: AuthUser) {
    return this.guias.lista(user);
  }

  @Get('guias/:id/arquivo')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  async arquivoQueChegou(@CurrentUser() user: AuthUser, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    return entregar(await this.guias.baixar(user, id), res);
  }

  // Abrir para conferir: a primeira vez lê a guia com a IA da empresa, uma vez por arquivo.
  @Post('guias/:id/abrir')
  @HttpCode(200)
  @Throttle(POUCAS)
  abrirGuia(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.guias.abrir(user, unidade, id);
  }

  // "Conferir e guardar": entra em Impostos e obrigações. Lançar continua lá, com o PIN.
  @Post('guias/:id/conferir')
  @HttpCode(200)
  @Throttle(POUCAS)
  conferirGuia(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.guias.conferir(user, unidade, id, dto);
  }

  @Post('guias/:id/devolver')
  @HttpCode(200)
  @Throttle(POUCAS)
  devolverGuia(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.guias.devolver(user, id, dto);
  }

  // Veio como guia e é da folha: passa para os contracheques, sem outra leitura.
  @Post('guias/:id/da-folha')
  @HttpCode(200)
  @Throttle(POUCAS)
  guardarNaFolha(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.guias.guardarNaFolha(user, id, dto);
  }

  @Post('guias/:id/reabrir')
  @HttpCode(200)
  @Throttle(POUCAS)
  reabrirGuia(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.guias.reabrir(user, id, dto);
  }

  // ─── Os ajustes e quem recebe ─────────────────────────────────────────────────────────────────────

  @Get('ajustes')
  @Header('Cache-Control', 'no-store')
  verAjustes(@CurrentUser() user: AuthUser) {
    return this.ajustesDaEmpresa.ver(user);
  }

  @Patch('ajustes')
  @Throttle(POUCAS)
  mudarAjustes(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.ajustesDaEmpresa.mudar(user, dto);
  }

  @Post('pessoas')
  @HttpCode(200)
  @Throttle(POUCAS)
  novaPessoa(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.pessoas.criar(user, dto);
  }

  @Patch('pessoas/:id')
  @Throttle(POUCAS)
  mudarPessoa(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.pessoas.mudar(user, id, dto);
  }

  // "Mandar os códigos de novo", ao contato que ainda não confirmou.
  @Post('pessoas/:id/codigos')
  @HttpCode(200)
  @Throttle(POUCAS)
  mandarCodigos(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.pessoas.mandarCodigos(user, id, dto);
  }

  @Post('pessoas/:id/remover')
  @HttpCode(200)
  @Throttle(POUCAS)
  removerPessoa(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.pessoas.remover(user, id, dto);
  }
}
