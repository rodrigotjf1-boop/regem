import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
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
import { exigirDisponivel } from './fiscal-conferencia.comum';
import type { Anexo } from './fiscal-conferencia.planilha';
import { FiscalConferenciaAjustesService } from './fiscal-conferencia-ajustes.service';
import { FiscalConferenciaContadorService } from './fiscal-conferencia-contador.service';
import { FiscalConferenciaCorrecaoService } from './fiscal-conferencia-correcao.service';
import { FiscalConferenciaDentroForaService } from './fiscal-conferencia-dentro-fora.service';
import { FiscalConferenciaNotaTesteService } from './fiscal-conferencia-nota-teste.service';
import { FiscalConferenciaPedidoService } from './fiscal-conferencia-pedido.service';
import { FiscalConferenciaPinService } from './fiscal-conferencia-pin.service';
import { FiscalConferenciaService } from './fiscal-conferencia.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A planilha desce como anexo, sem o navegador adivinhar outro tipo (V127). */
function comoAnexo(res: any, a: Anexo): StreamableFile {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return new StreamableFile(a.bytes, { type: a.mime, disposition: `attachment; filename="${a.arquivo}"`, length: a.bytes.length });
}

const POUCAS = { default: { ttl: 60000, limit: 10 } };

// Financeiro › Notas fiscais › Conferência (fase FR1 do fiscal do restaurante; protótipo `mockups/regem-fiscal-do-restaurante.html`, FR-1 a
// FR-14; mig 614). Só NUVEM (FR-14): registrado em CLOUD_ONLY_IMPORTS do `app.module.ts` — no servidor da loja a rota nem existe.
//
// O presidente e o gerente com a permissão "Notas fiscais" leem; o gerente, só a loja dele e sem nenhum valor. Só o presidente manda ao
// contador, marca a resposta e corrige (o `@Roles` do método vence o da classe, e o serviço confere de novo); o gerente pede a ele. A
// consulta e o corpo chegam crus e são conferidos campo a campo pela porta (`dto/fiscal-conferencia.dto.ts`, V100/V158). Sem
// `FISCAL_CONFERENCIA=1` todas respondem 409 `CONFERENCIA_INDISPONIVEL`, menos a `disponivel`. As rotas fixas vêm antes das de `:id`.
@Controller('fiscal/conferencia')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('fiscal')
@Roles('presidente', 'gerente')
export class FiscalConferenciaController {
  constructor(
    private readonly conferencia: FiscalConferenciaService,
    private readonly contador: FiscalConferenciaContadorService,
    private readonly correcao: FiscalConferenciaCorrecaoService,
    private readonly pins: FiscalConferenciaPinService,
    private readonly ajustesDaEmpresa: FiscalConferenciaAjustesService,
    private readonly teste: FiscalConferenciaNotaTesteService,
    private readonly dentroFora: FiscalConferenciaDentroForaService,
    private readonly pedidos: FiscalConferenciaPedidoService,
  ) {}

  // ─── Ler ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

  // A lista: as situações com a contagem, a busca, os filtros e "O que pede você".
  @Get()
  @Header('Cache-Control', 'no-store')
  lista(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.conferencia.lista(user, unidade, q);
  }

  // A leitura leve da faixa de abas (sem banco): a aba só aparece com a conferência ligada neste ambiente.
  @Get('disponivel')
  disponivel() {
    return this.conferencia.disponibilidade();
  }

  // "A nota de 01/03/2027", loja por loja.
  @Get('lojas')
  @Header('Cache-Control', 'no-store')
  lojas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.conferencia.lojas(user, unidade);
  }

  // A nota de teste de uma loja (FR-8): a última ou, antes da primeira, o que iria nela.
  @Get('lojas/:id/nota-de-teste')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  notaDeTeste(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.teste.ler(user, id);
  }

  // Só no toque do presidente, e só no ambiente de teste da SEFAZ. Poucas por minuto: a SEFAZ conta as chamadas.
  @Post('lojas/:id/nota-de-teste')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle({ default: { ttl: 60000, limit: 3 } })
  fazerNotaDeTeste(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.teste.fazer(user, id, dto);
  }

  // "A bebida em janeiro": venda e imposto, só do presidente.
  @Get('bebidas')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  bebidas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.conferencia.bebidas(user, unidade);
  }

  // A venda de cada bebida em planilha: acompanha a pergunta ao contador.
  @Get('bebidas/planilha')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  async planilhaDasBebidas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Res({ passthrough: true }) res: any) {
    return comoAnexo(res, await this.conferencia.planilhaDasBebidas(user, unidade));
  }

  // Por dentro × por fora do Simples (FR-7): a conta com os números da empresa, só do presidente.
  @Get('dentro-ou-fora')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  dentroOuFora(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.dentroFora.ler(user, unidade);
  }

  // A mesma conta em planilha, para o contador.
  @Get('dentro-ou-fora/planilha')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  async planilhaDaConta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Res({ passthrough: true }) res: any) {
    return comoAnexo(res, await this.dentroFora.planilha(user, unidade));
  }

  // "Qual é o NCM?": os que a casa já usa e os da tabela oficial.
  @Get('ncm')
  ncm(@CurrentUser() user: AuthUser, @Query() q: any) {
    return this.conferencia.ncm(user, q);
  }

  // As regras, com a norma e o dia em que foram lidas.
  @Get('regras')
  regras(@CurrentUser() user: AuthUser) {
    return this.conferencia.regras(user);
  }

  // Que PIN digitar, com a frase secreta da pessoa.
  @Get('pin')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  pin(@CurrentUser() user: AuthUser) {
    exigirDisponivel();
    return this.pins.pagina(user);
  }

  // Os ajustes: o que o Mister avisa e lembra, e o contador que recebe a lista.
  @Get('ajustes')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  ajustes(@CurrentUser() user: AuthUser) {
    return this.ajustesDaEmpresa.ler(user);
  }

  // Só o que mudou vem no corpo.
  @Post('ajustes')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(POUCAS)
  salvarAjustes(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.ajustesDaEmpresa.salvar(user, dto);
  }

  // O produto aberto: hoje × proposto, por quê, a norma e o que aconteceu.
  @Get('produtos/:id')
  @Header('Cache-Control', 'no-store')
  produto(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.conferencia.produto(user, unidade, id);
  }

  // "Pedir ao presidente", do gerente: o pedido vai pela caixa "Para você" do Mister. Nada muda no produto.
  @Post('produtos/:id/pedir')
  @HttpCode(200)
  @Roles('gerente')
  @Throttle(POUCAS)
  pedir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.pedidos.pedir(user, unidade, id, dto);
  }

  // ─── O contador ────────────────────────────────────────────────────────────────────────────────────────────────────────

  // "Baixar a planilha", antes de mandar: é POST pela lista de produtos no corpo, e não grava nada.
  @Post('contador/planilha')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(POUCAS)
  async planilha(@CurrentUser() user: AuthUser, @Body() dto: any, @Res({ passthrough: true }) res: any) {
    return comoAnexo(res, await this.contador.planilha(user, dto));
  }

  // "Mandar pelo WhatsApp": registra a lista e devolve a mensagem com o link. Quem manda é a pessoa.
  @Post('contador/mandar')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(POUCAS)
  mandar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.contador.mandar(user, dto);
  }

  // A planilha de uma lista já mandada, como ela foi.
  @Get('contador/listas/:id/planilha')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  async planilhaDaLista(@CurrentUser() user: AuthUser, @Param('id') id: string, @Res({ passthrough: true }) res: any) {
    return comoAnexo(res, await this.contador.planilhaDaLista(user, id));
  }

  // "Ele respondeu", produto por produto.
  @Post('contador/resposta')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(POUCAS)
  responder(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.contador.responder(user, dto);
  }

  @Post('produtos/:id/nao-se-aplica')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(POUCAS)
  naoSeAplica(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.contador.naoSeAplica(user, id, dto);
  }

  @Post('produtos/:id/voltar')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(POUCAS)
  voltar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.contador.voltar(user, id, dto);
  }

  // ─── Corrigir, com o PIN de aprovação ──────────────────────────────────────────────────────────────────────────────────

  @Post('produtos/:id/corrigir')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(POUCAS)
  corrigir(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.correcao.corrigir(user, id, dto);
  }

  // Só os que o contador confirmou, com `enviar N` (FR-4).
  @Post('corrigir-varios')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  corrigirVarios(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.correcao.corrigirVarios(user, dto);
  }
}
