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
import { SaudeTrabalhoAjustesService } from './saude-trabalho-ajustes.service';
import { SaudeTrabalhoAnotarService } from './saude-trabalho-anotar.service';
import { SaudeTrabalhoCelularService } from './saude-trabalho-celular.service';
import { SaudeTrabalhoClinicaService } from './saude-trabalho-clinica.service';
import { SaudeTrabalhoDatasService } from './saude-trabalho-datas.service';
import { SaudeTrabalhoEntregasService } from './saude-trabalho-entregas.service';
import { SaudeTrabalhoGruposService } from './saude-trabalho-grupos.service';
import { SaudeTrabalhoPapelService } from './saude-trabalho-papel.service';
import { SaudeTrabalhoService } from './saude-trabalho.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** As que mandam mensagem. */
const POUCAS = { default: { ttl: 60000, limit: 10 } };

// Pessoas › Saúde e segurança (fase SS1; protótipo `mockups/regem-saude-e-seguranca.html`, SST-1 a SST-14; mig 632). Só NUVEM: registrado
// em CLOUD_ONLY_IMPORTS do `app.module.ts`, no servidor da loja a rota nem existe. Sem `SAUDE_E_SEGURANCA=1` todas respondem 409
// `SAUDE_INDISPONIVEL`, menos a `disponivel`.
//
// O presidente e o gerente com a permissão "Gerenciamento de ponto". O gerente vê as datas de quem é da loja dele e de quem ainda não tem
// loja: quem decide isso é o serviço, que nem busca no banco o que é de outra. O que é só do presidente leva o `@Roles` do método, e o
// serviço confere de novo. A consulta e o corpo chegam crus e são conferidos campo a campo pela porta (`dto/saude-trabalho.dto.ts`,
// V100/V158).
@Controller('saude-trabalho')
@CloudOnly()
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard)
@RequirePerm('ponto_gerencial')
@Roles('presidente', 'gerente')
export class SaudeTrabalhoController {
  constructor(
    private readonly equipe: SaudeTrabalhoService,
    private readonly anotacoes: SaudeTrabalhoAnotarService,
    private readonly entregas: SaudeTrabalhoEntregasService,
    private readonly papeis: SaudeTrabalhoPapelService,
    private readonly celular: SaudeTrabalhoCelularService,
    private readonly clinica: SaudeTrabalhoClinicaService,
    private readonly dias: SaudeTrabalhoDatasService,
    private readonly grupos: SaudeTrabalhoGruposService,
    private readonly ajustes: SaudeTrabalhoAjustesService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  lista(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.equipe.lista(user, unidade, q);
  }

  // A leitura leve do menu: o item só aparece com a peça ligada.
  @Get('disponivel')
  disponivel() {
    return this.equipe.disponibilidade();
  }

  @Get('pessoas/:id')
  @Header('Cache-Control', 'no-store')
  gaveta(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string) {
    return this.equipe.gaveta(user, unidade, id);
  }

  // ─── O que se anota de uma pessoa ────────────────────────────────────────

  @Post('pessoas/:id/exame')
  @HttpCode(200)
  exame(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.anotacoes.exame(user, unidade, id, dto);
  }

  @Post('pessoas/:id/mudanca')
  @HttpCode(200)
  mudanca(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.anotacoes.mudanca(user, unidade, id, dto);
  }

  @Post('pessoas/:id/desfazer')
  @HttpCode(200)
  desfazer(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.anotacoes.desfazer(user, unidade, id, dto);
  }

  @Post('pessoas/:id/treino')
  @HttpCode(200)
  treino(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.entregas.treino(user, unidade, id, dto);
  }

  @Post('pessoas/:id/entrega')
  @HttpCode(200)
  entrega(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.entregas.entrega(user, unidade, id, dto);
  }

  @Post('pessoas/:id/trocar')
  @HttpCode(200)
  trocar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.entregas.trocar(user, unidade, id, dto);
  }

  // Para o celular da pessoa. Quem confirma é ela (`minha-saude.controller.ts`): aqui só se manda, e a resposta nunca traz o link.

  @Post('pessoas/:id/extintor')
  @HttpCode(200)
  @Throttle(POUCAS)
  extintor(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.celular.extintor(user, unidade, id, dto);
  }

  @Post('pessoas/:id/pedir')
  @HttpCode(200)
  @Throttle(POUCAS)
  pedir(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Body() dto: any) {
    return this.celular.pedir(user, unidade, id, dto);
  }

  // A foto do papel assinado de um treino ou de uma entrega (multipart, campo `arquivo`). O papel do exame não tem onde entrar.
  @Post('pessoas/:id/papel/:que/:linha')
  @HttpCode(200)
  @UseInterceptors(...ENVIO_DO_PAPEL)
  guardarPapel(
    @CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('que') que: string, @Param('linha') linha: string, @Body() dto: any,
    @UploadedFile() arquivo?: { buffer: Buffer },
  ) {
    return this.papeis.guardar(user, unidade, id, que, linha, dto, arquivo);
  }

  @Get('pessoas/:id/papel/:papel')
  @Header('Cache-Control', 'no-store')
  async verPapel(
    @CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Param('id') id: string, @Param('papel') papel: string, @Res({ passthrough: true }) res: any,
  ) {
    const a = await this.papeis.ver(user, unidade, id, papel);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(a.bytes, { type: a.mime, disposition: disposicaoDoArquivo(a.nome), length: a.bytes.length });
  }

  // ─── Marcar na clínica ───────────────────────────────────────────────────

  @Get('marcar')
  @Header('Cache-Control', 'no-store')
  verMensagem(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Query() q: any) {
    return this.clinica.ver(user, unidade, q);
  }

  @Post('marcar')
  @HttpCode(200)
  marcar(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.clinica.mandar(user, unidade, dto);
  }

  // ─── Preencher as datas ──────────────────────────────────────────────────

  @Get('datas')
  @Header('Cache-Control', 'no-store')
  verDatas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null) {
    return this.dias.ler(user, unidade);
  }

  @Post('datas')
  @HttpCode(200)
  salvarDatas(@CurrentUser() user: AuthUser, @UnidadeAtual() unidade: string | null, @Body() dto: any) {
    return this.dias.gravar(user, unidade, dto);
  }

  // ─── O que cada função pede ──────────────────────────────────────────────

  @Get('funcoes')
  @Header('Cache-Control', 'no-store')
  @Roles('presidente')
  verFuncoes(@CurrentUser() user: AuthUser) {
    return this.grupos.ler(user);
  }

  @Post('funcoes')
  @HttpCode(200)
  @Roles('presidente')
  dizerOGrupo(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.grupos.dizerOGrupo(user, dto);
  }

  @Post('grupos/:grupo')
  @HttpCode(200)
  @Roles('presidente')
  mudarGrupo(@CurrentUser() user: AuthUser, @Param('grupo') grupo: string, @Body() dto: any) {
    return this.grupos.mudar(user, grupo, dto);
  }

  // ─── Os ajustes ──────────────────────────────────────────────────────────

  @Get('ajustes')
  @Header('Cache-Control', 'no-store')
  @Roles('presidente')
  verAjustes(@CurrentUser() user: AuthUser) {
    return this.ajustes.ler(user);
  }

  @Post('ajustes')
  @HttpCode(200)
  @Roles('presidente')
  salvarAjustes(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.ajustes.salvar(user, dto);
  }

  @Post('clinicas/:loja')
  @HttpCode(200)
  @Roles('presidente')
  salvarClinica(@CurrentUser() user: AuthUser, @Param('loja') loja: string, @Body() dto: any) {
    return this.ajustes.salvarClinica(user, loja, dto);
  }
}
