import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UnidadeAtual } from '../../auth/unidade-atual.decorator';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { disposicaoDoArquivo } from '../contratacao/contratacao.controller';
import { ENVIO_DO_PAPEL } from '../vencimentos/arquivo-do-papel';
import type { ArquivoEnviado } from '../vencimentos/vencimentos.service';
import { CaixasService } from './caixas.service';
import { CertidoesService } from './certidoes.service';
import { DiarioService } from './diario.service';
import { governoDisponivel } from './governo.comum';
import { GovernoAjustesService } from './governo-ajustes.service';
import { GovernoPinService } from './governo-pin.service';
import { GovernoTarefasService } from './governo-tarefas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

const POUCAS = { default: { ttl: 60000, limit: 10 } };

// Vencimentos › as certidões, as caixas do governo e o Diário da Justiça (fase G1; protótipo `mockups/regem-certidoes-e-caixas.html`, CG-1
// a CG-16, menos a CG-7; mig 621). Só NUVEM (CG-15): registrado em CLOUD_ONLY_IMPORTS do `app.module.ts` — no servidor da loja a rota nem
// existe.
//
// Só o PRESIDENTE (CG-12). O gerente entra em três rotas de ler certidão, e o serviço só lhe entrega a que o presidente liberou. A consulta
// e o corpo chegam crus e são conferidos campo a campo pela porta (`dto/governo.dto.ts`, V100/V158). Sem `CERTIDOES_E_CAIXAS=1` todas
// respondem 409 `GOVERNO_INDISPONIVEL`, menos a `disponivel`.
//
// ⚠️ CG-5: NÃO existe, e não se cria, rota que abra, leia ou responda mensagem do governo, nem que tire certidão por robô — nem com o PIN.
// `governo-rotas.spec.ts` compara esta lista com a que foi aprovada.
@Controller('governo')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('presidente')
export class GovernoController {
  constructor(
    private readonly certidoes: CertidoesService,
    private readonly caixas: CaixasService,
    private readonly diario: DiarioService,
    private readonly tarefas: GovernoTarefasService,
    private readonly ajustesDaEmpresa: GovernoAjustesService,
    private readonly pins: GovernoPinService,
  ) {}

  // A leitura leve das abas (sem banco): elas só aparecem com a chave ligada neste ambiente.
  @Get('disponivel')
  @Roles('presidente', 'gerente')
  disponivel() {
    return { disponivel: governoDisponivel() };
  }

  // ─── As certidões ──────────────────────────────────────────────────────────────────────────────────────────────────────

  // A lista com as situações, "O que pede você" e "Quem depende". As linhas têm as chaves dos papéis: a tela junta as duas listas.
  @Get('certidoes')
  @Roles('presidente', 'gerente')
  @Header('Cache-Control', 'no-store')
  listarCertidoes(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.certidoes.listar(user, unidade, q);
  }

  @Get('certidoes/:id')
  @Roles('presidente', 'gerente')
  @Header('Cache-Control', 'no-store')
  certidao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.certidoes.detalhe(user, unidade, id);
  }

  // "Ver o arquivo": sempre como anexo e com o tipo conferido pelos bytes na entrada; a abertura fica anotada.
  @Get('certidoes/:id/documentos/:docId/arquivo')
  @Roles('presidente', 'gerente')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async arquivo(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('docId') docId: string) {
    const a = await this.certidoes.arquivo(user, unidade, id, docId);
    return new StreamableFile(a.bytes, { type: a.mime, disposition: disposicaoDoArquivo(a.nome), length: a.bytes.length });
  }

  // O arquivo escolhido em "Enviar a certidão": a IA da empresa lê, a tela preenche os campos, e nada se grava aqui.
  @Post('certidoes/ler')
  @HttpCode(200)
  @Throttle(POUCAS)
  @UseInterceptors(...ENVIO_DO_PAPEL)
  lerCertidao(@CurrentUser() user: AuthUser, @Body() dto: any, @UploadedFile() arquivo?: ArquivoEnviado) {
    return this.certidoes.ler(user, dto, arquivo);
  }

  // "Enviar a certidão" (multipart, campo `arquivo`): a que a PESSOA tirou no site oficial. O multer para nos 10 MB.
  @Post('certidoes/:id/enviar')
  @HttpCode(200)
  @Throttle(POUCAS)
  @UseInterceptors(...ENVIO_DO_PAPEL)
  enviar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any, @UploadedFile() arquivo?: ArquivoEnviado) {
    return this.certidoes.enviar(user, id, dto, arquivo);
  }

  @Post('certidoes/:id/documentos/:docId/apagar')
  @HttpCode(200)
  @Throttle(POUCAS)
  apagarArquivo(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('docId') docId: string, @Body() dto: any) {
    return this.certidoes.apagarArquivo(user, id, docId, dto);
  }

  @Post('certidoes/:id/tirando')
  @HttpCode(200)
  @Throttle(POUCAS)
  tirando(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.certidoes.tirando(user, id, dto);
  }

  @Post('certidoes/:id/modo')
  @HttpCode(200)
  @Throttle(POUCAS)
  mudarModo(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.certidoes.mudarModo(user, id, dto);
  }

  @Post('certidoes/:id/liberar')
  @HttpCode(200)
  @Throttle(POUCAS)
  liberar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.certidoes.liberar(user, id, dto);
  }

  @Post('certidoes/:id/precisa')
  @HttpCode(200)
  @Throttle(POUCAS)
  precisa(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.certidoes.marcarPrecisa(user, id, dto);
  }

  // "Não saiu", com o que o órgão ou o contador disse.
  @Post('certidoes/:id/pendencia')
  @HttpCode(200)
  @Throttle(POUCAS)
  naoSaiu(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.certidoes.naoSaiu(user, id, dto);
  }

  @Post('certidoes/:id/pendencia/:pendenciaId/resolvida')
  @HttpCode(200)
  @Throttle(POUCAS)
  resolvida(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('pendenciaId') pendenciaId: string, @Body() dto: any) {
    return this.certidoes.resolvida(user, id, pendenciaId, dto);
  }

  // Devolve a mensagem pronta e o link do WhatsApp. Quem manda é a pessoa.
  @Post('certidoes/:id/contador')
  @HttpCode(200)
  @Throttle(POUCAS)
  perguntarAoContador(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.certidoes.perguntarAoContador(user, id, dto);
  }

  // "Quem depende das certidões" (CG-13).
  @Post('dependencias')
  @HttpCode(200)
  @Throttle(POUCAS)
  criarDependencia(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.certidoes.criarDependencia(user, dto);
  }

  @Post('dependencias/:id/encerrar')
  @HttpCode(200)
  @Throttle(POUCAS)
  encerrarDependencia(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.certidoes.encerrarDependencia(user, id, dto);
  }

  // ─── As caixas do governo ──────────────────────────────────────────────────────────────────────────────────────────────

  @Get('caixas')
  @Header('Cache-Control', 'no-store')
  listarCaixas(@CurrentUser() user: AuthUser, @Query() q: any) {
    return this.caixas.listar(user, q);
  }

  @Get('caixas/:caixa')
  @Header('Cache-Control', 'no-store')
  caixa(@CurrentUser() user: AuthUser, @Param('caixa') caixa: string) {
    return this.caixas.detalhe(user, caixa);
  }

  // "Já olhei": o que a PESSOA viu no site do governo. O Regem não entra lá.
  @Post('caixas/:caixa/olhada')
  @HttpCode(200)
  @Throttle(POUCAS)
  olhada(@CurrentUser() user: AuthUser, @Param('caixa') caixa: string, @Body() dto: any) {
    return this.caixas.olhada(user, caixa, dto);
  }

  @Post('caixas/:caixa/perguntar')
  @HttpCode(200)
  @Throttle(POUCAS)
  perguntar(@CurrentUser() user: AuthUser, @Param('caixa') caixa: string, @Body() dto: any) {
    return this.caixas.perguntar(user, caixa, dto);
  }

  // "Já li o relatório" do Banco Central (CG-11): a lista entra sem saldo e sem valor.
  @Post('banco-central/relatorio')
  @HttpCode(200)
  @Throttle(POUCAS)
  relatorio(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.caixas.relatorio(user, dto);
  }

  // ─── O Diário da Justiça ───────────────────────────────────────────────────────────────────────────────────────────────

  @Get('diario')
  @Header('Cache-Control', 'no-store')
  listarDiario(@CurrentUser() user: AuthUser, @Query() q: any) {
    return this.diario.listar(user, q);
  }

  @Get('diario/:id')
  @Header('Cache-Control', 'no-store')
  publicacao(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.diario.detalhe(user, id);
  }

  @Post('diario/:id/da-empresa')
  @HttpCode(200)
  @Throttle(POUCAS)
  daEmpresa(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.diario.daEmpresa(user, id, dto);
  }

  @Post('diario/:id/nao-e')
  @HttpCode(200)
  @Throttle(POUCAS)
  naoE(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.diario.naoE(user, id, dto);
  }

  @Post('diario/:id/perguntar-de-novo')
  @HttpCode(200)
  @Throttle(POUCAS)
  perguntarDeNovo(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.diario.perguntarDeNovo(user, id, dto);
  }

  // A mensagem pronta para o advogado, com o link do WhatsApp. Quem manda é a pessoa.
  @Post('diario/:id/advogado')
  @HttpCode(200)
  @Throttle(POUCAS)
  aoAdvogado(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.diario.aoAdvogado(user, id, dto);
  }

  // ─── As tarefas e os ajustes ───────────────────────────────────────────────────────────────────────────────────────────

  @Get('tarefas')
  @Header('Cache-Control', 'no-store')
  listarTarefas(@CurrentUser() user: AuthUser) {
    return this.tarefas.listar(user);
  }

  @Post('tarefas/:id/feita')
  @HttpCode(200)
  @Throttle(POUCAS)
  tarefaFeita(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.tarefas.marcar(user, id, dto);
  }

  @Get('ajustes')
  @Header('Cache-Control', 'no-store')
  ajustes(@CurrentUser() user: AuthUser) {
    return this.ajustesDaEmpresa.ler(user);
  }

  // Só o que mudou vem no corpo. O contato do advogado pede o PIN de aprovação (CG-10).
  @Post('ajustes')
  @HttpCode(200)
  @Throttle(POUCAS)
  salvarAjustes(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.ajustesDaEmpresa.salvar(user, dto);
  }

  // Que PIN digitar, com a frase secreta da pessoa.
  @Get('pin')
  @Header('Cache-Control', 'no-store')
  pin(@CurrentUser() user: AuthUser) {
    return this.pins.pagina(user);
  }
}
