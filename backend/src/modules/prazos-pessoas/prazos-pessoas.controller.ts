import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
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
import { disposicaoDoArquivo } from '../contratacao/contratacao.controller';
import { ENVIO_DO_PAPEL } from '../vencimentos/arquivo-do-papel';
import { ENVIO_DA_PLANILHA } from './arquivo-da-planilha';
import { PrazosPessoasAcoesService } from './prazos-pessoas-acoes.service';
import { PrazosPessoasAjustesService } from './prazos-pessoas-ajustes.service';
import { PrazosPessoasDadosService } from './prazos-pessoas-dados.service';
import { PrazosPessoasFeriasService } from './prazos-pessoas-ferias.service';
import { PrazosPessoasLicencaService } from './prazos-pessoas-licenca.service';
import { PrazosPessoasPinService } from './prazos-pessoas-pin.service';
import { PrazosPessoasRecadoService } from './prazos-pessoas-recado.service';
import { PrazosPessoasSaidaService } from './prazos-pessoas-saida.service';
import { PrazosPessoasSindicatoService } from './prazos-pessoas-sindicato.service';
import { PrazosPessoasService } from './prazos-pessoas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

type Arquivo = { buffer: Buffer; originalname: string };
/** Cada uma pede o PIN ou abre uma planilha: poucas por minuto. */
const POUCAS = { default: { ttl: 60000, limit: 10 } };

// Pessoas › Prazos e sindicato (fase D1; protótipo `mockups/regem-prazos-das-pessoas.html`, DP-1 a DP-15; mig 625). Só NUVEM: registrado em
// CLOUD_ONLY_IMPORTS do `app.module.ts`, no servidor da loja a rota nem existe. Sem `PRAZOS_DAS_PESSOAS=1` todas respondem 409
// `PRAZOS_INDISPONIVEIS`, menos a `disponivel`.
//
// O presidente e o gerente com a permissão "Gerenciamento de ponto". O gerente vê as datas de quem é da loja dele e nunca um valor: quem
// decide isso é o serviço, que nem busca no banco o que ele não pode ver (DP-4). O que é só do presidente leva o `@Roles` do método, e o
// serviço confere de novo. A consulta e o corpo chegam crus e são conferidos campo a campo pela porta (`dto/prazos-pessoas.dto.ts`, V100/V158).
@Controller('prazos-pessoas')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('ponto_gerencial')
@Roles('presidente', 'gerente')
export class PrazosPessoasController {
  constructor(
    private readonly prazos: PrazosPessoasService,
    private readonly acoes: PrazosPessoasAcoesService,
    private readonly dadosDeCada: PrazosPessoasDadosService,
    private readonly ferias: PrazosPessoasFeriasService,
    private readonly saida: PrazosPessoasSaidaService,
    private readonly licenca: PrazosPessoasLicencaService,
    private readonly convencao: PrazosPessoasSindicatoService,
    private readonly recados: PrazosPessoasRecadoService,
    private readonly ajustesDaEmpresa: PrazosPessoasAjustesService,
    private readonly pins: PrazosPessoasPinService,
  ) {}

  // ─── Os prazos ───────────────────────────────────────────────────────────────────────

  @Get()
  @Header('Cache-Control', 'no-store')
  lista(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.prazos.lista(user, unidade, q);
  }

  // A leitura leve do menu: o item só aparece com a frente ligada, e para a gerência só enquanto o presidente deixar.
  @Get('disponivel')
  disponivel(@CurrentUser() user: AuthUser) {
    return this.prazos.disponibilidade(user);
  }

  // Que PIN digitar, com a frase secreta da pessoa.
  @Get('pin')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  pin(@CurrentUser() user: AuthUser) {
    return this.pins.pagina(user);
  }

  @Get('prazos/:id')
  @Header('Cache-Control', 'no-store')
  gaveta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.prazos.gaveta(user, unidade, id);
  }

  // O papel das férias, da renovação ou do fim da experiência, para imprimir.
  @Get('prazos/:id/papel')
  @Header('Cache-Control', 'no-store')
  papel(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.prazos.papel(user, unidade, id);
  }

  // O comprovante traz valor: só o presidente abre. Sempre como anexo, com o tipo conferido pelos bytes na entrada.
  @Get('prazos/:id/comprovante')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  async comprovante(@CurrentUser() user: AuthUser, @Param('id') id: string, @Res({ passthrough: true }) res: any) {
    const a = await this.acoes.comprovante(user, id);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(a.bytes, { type: a.mime, disposition: disposicaoDoArquivo(a.arquivo), length: a.bytes.length });
  }

  @Post('prazos/:id/anotar')
  @HttpCode(200)
  anotar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.acoes.anotar(user, unidade, id, dto);
  }

  @Post('prazos/:id/adiar')
  @HttpCode(200)
  adiar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.acoes.adiar(user, unidade, id, dto);
  }

  // Renovar ou encerrar a experiência, com o PIN de aprovação.
  @Post('prazos/:id/decidir')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(POUCAS)
  decidir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.acoes.decidir(user, unidade, id, dto);
  }

  // "Já paguei" a rescisão, com o comprovante (multipart, campo `arquivo`).
  @Post('prazos/:id/pagamento')
  @HttpCode(200)
  @Roles('presidente')
  @UseInterceptors(...ENVIO_DO_PAPEL)
  pagamento(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any, @UploadedFile() arquivo?: Arquivo) {
    return this.acoes.pagamento(user, unidade, id, dto, arquivo);
  }

  @Post('prazos/:id/nasceu')
  @HttpCode(200)
  nasceu(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.acoes.nasceu(user, unidade, id, dto);
  }

  @Post('prazos/:id/desfazer-ferias')
  @HttpCode(200)
  desfazerFerias(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.acoes.desfazerFerias(user, unidade, id, dto);
  }

  @Post('eventos/:id/desfazer')
  @HttpCode(200)
  desfazer(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.acoes.desfazer(user, unidade, id, dto);
  }

  // ─── Os dados de cada pessoa ────────────────────────────────────────────────────────────

  @Get('dados')
  @Header('Cache-Control', 'no-store')
  dados(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.dadosDeCada.ler(user, unidade);
  }

  @Post('dados')
  @HttpCode(200)
  gravarDados(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.dadosDeCada.gravar(user, unidade, dto);
  }

  // A planilha da contabilidade (multipart, campo `arquivo`): só mostra o que casou. Quem grava é o sim da pessoa, pela rota de cima.
  @Post('dados/planilha/previa')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(POUCAS)
  @UseInterceptors(...ENVIO_DA_PLANILHA)
  previaDaPlanilha(@CurrentUser() user: AuthUser, @Body() dto: any, @UploadedFile() arquivo?: Arquivo) {
    return this.dadosDeCada.previa(user, arquivo, dto);
  }

  // ─── Férias ───────────────────────────────────────────────────────────────────────────

  @Get('ferias/:pessoa')
  @Header('Cache-Control', 'no-store')
  verFerias(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('pessoa') pessoa: string, @Query() q: any) {
    return this.ferias.ver(user, unidade, pessoa, q);
  }

  // Os meses de menos movimento: a leitura mais pesada, à parte, para a tela não esperar por ela.
  @Get('ferias/:pessoa/meses')
  @Header('Cache-Control', 'no-store')
  meses(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('pessoa') pessoa: string) {
    return this.ferias.meses(user, unidade, pessoa);
  }

  @Post('ferias/:pessoa/combinar')
  @HttpCode(200)
  combinar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('pessoa') pessoa: string, @Body() dto: any) {
    return this.ferias.combinar(user, unidade, pessoa, dto);
  }

  // ─── Antes de desligar, a proteção e a licença do pai ──────────────────────────────────────

  @Get('antes-de-desligar/pessoas')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  pessoasDaSaida(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.saida.pessoas(user, unidade);
  }

  // Uma pessoa e um dia. Com o dia, cada consulta fica na trilha: a tela não relê sozinha.
  @Get('antes-de-desligar/:pessoa')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  antesDeDesligar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('pessoa') pessoa: string, @Query() q: any) {
    return this.saida.ver(user, unidade, pessoa, q);
  }

  @Post('protecao/:pessoa')
  @HttpCode(200)
  @Roles('presidente')
  proteger(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('pessoa') pessoa: string, @Body() dto: any) {
    return this.saida.proteger(user, unidade, pessoa, dto);
  }

  @Get('licenca-pai')
  @Header('Cache-Control', 'no-store')
  licencas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.licenca.ver(user, unidade);
  }

  @Post('licenca-pai/:pessoa')
  @HttpCode(200)
  anotarLicenca(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('pessoa') pessoa: string, @Body() dto: any) {
    return this.licenca.anotar(user, unidade, pessoa, dto);
  }

  // ─── O sindicato ───────────────────────────────────────────────────────────────────────

  @Get('sindicato')
  @Header('Cache-Control', 'no-store')
  sindicato(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.convencao.ver(user, unidade);
  }

  @Post('sindicato')
  @HttpCode(200)
  @Roles('presidente')
  guardarConvencao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.convencao.guardar(user, unidade, dto);
  }

  @Post('sindicato/:id')
  @HttpCode(200)
  @Roles('presidente')
  mudarConvencao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.convencao.mudar(user, unidade, id, dto);
  }

  @Post('sindicato/:id/conferir')
  @HttpCode(200)
  @Roles('presidente')
  conferirConvencao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.convencao.conferir(user, unidade, id, dto);
  }

  @Post('sindicato/:id/confirmada')
  @HttpCode(200)
  @Roles('presidente')
  convencaoConfirmada(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.convencao.confirmada(user, unidade, id, dto);
  }

  @Post('sindicato/:id/apagar')
  @HttpCode(200)
  @Roles('presidente')
  apagarConvencao(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.convencao.apagar(user, unidade, id, dto);
  }

  // ─── O recado à contabilidade e os ajustes ─────────────────────────────────────────────────

  @Get('recado')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  recado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.recados.ver(user, unidade, q);
  }

  // Confere o PIN e devolve o endereço que abre o WhatsApp de quem pediu. O Regem não manda a mensagem.
  @Post('recado')
  @HttpCode(200)
  @Roles('presidente')
  @Throttle(POUCAS)
  mandarRecado(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.recados.mandar(user, unidade, dto);
  }

  @Get('ajustes')
  @Roles('presidente')
  @Header('Cache-Control', 'no-store')
  ajustes(@CurrentUser() user: AuthUser) {
    return this.ajustesDaEmpresa.ler(user);
  }

  @Post('ajustes')
  @HttpCode(200)
  @Roles('presidente')
  salvarAjustes(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.ajustesDaEmpresa.salvar(user, dto);
  }
}
