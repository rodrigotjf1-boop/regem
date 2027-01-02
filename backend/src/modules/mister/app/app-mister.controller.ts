import { Body, CanActivate, Controller, ExecutionContext, Get, Header, HttpCode, HttpStatus, Injectable, Param, Patch, Post, Query, Req, StreamableFile, UseGuards } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Throttle } from '@nestjs/throttler';
import { AuthUser } from '../../../auth/auth-user';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { ModuloGuard } from '../../../auth/modulo.guard';
import { PermissoesGuard } from '../../../auth/permissoes.guard';
import { RequireModulo } from '../../../auth/require-modulo.decorator';
import { Roles } from '../../../auth/roles.decorator';
import { RolesGuard } from '../../../auth/roles.guard';
import { appDoMisterLigado } from '../../../common/app-do-mister';
import { CloudOnly } from '../../../common/cloud-only.decorator';
import { MisterConversaTelaService } from '../mister-conversa-tela.service';
import { MisterParaVoceService } from '../mister-para-voce.service';
import { MisterQuadroService } from '../quadro/quadro.service';
import { AppMisterEntradaService } from './app-mister-entrada.service';
import { AppMisterService } from './app-mister.service';
import { recusa, TEXTOS_DO_APP } from './app-mister.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Só quem entrou pelo aplicativo, com ele ligado e a empresa liberada AGORA. A senha do Regem não abre estas rotas, e a entrada do
 * aplicativo não abre as outras (`sessao-do-app-do-mister.ts`).
 */
@Injectable()
export class SoDoAppDoMisterGuard implements CanActivate {
  constructor(private readonly entrada: AppMisterEntradaService) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const user = contexto.switchToHttp().getRequest().user as AuthUser | undefined;
    if (!user?.celularDoMister) throw recusa(HttpStatus.FORBIDDEN, 'Entre pelo aplicativo do Mister.', 'SO_DO_APP');
    if (!appDoMisterLigado() || !(await this.entrada.empresaLiberada(user.tenantId))) throw recusa(HttpStatus.FORBIDDEN, TEXTOS_DO_APP.semApp, 'SEM_APP');
    return true;
  }
}

// O APLICATIVO DO MISTER, DEPOIS DE ENTRAR (App F1). Presidente e gerente, só na nuvem, só com o módulo ligado e a empresa liberada.
// Nenhuma rota recebe de quem é: é sempre de quem entrou. A caixa "Para você", as áreas e a conversa são os MESMOS serviços da tela do
// Regem, com as conferências deles; aqui só muda a porta. O corpo chega sem DTO de propósito: cada serviço lê só o campo que usa,
// confere o valor exato e recusa o resto (V158).
@Controller('mister/app')
@UseGuards(JwtAuthGuard, RolesGuard, PermissoesGuard, ModuloGuard, SoDoAppDoMisterGuard)
export class AppMisterController {
  constructor(
    private readonly app: AppMisterService,
    private readonly paraVoce: MisterParaVoceService,
    private readonly quadro: MisterQuadroService,
    private readonly conversa: MisterConversaTelaService,
    private readonly jwt: JwtService,
  ) {}

  @Get('eu')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  eu(@CurrentUser() user: AuthUser) {
    return this.app.eu(user);
  }

  @Post('aceite')
  @HttpCode(200)
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  aceite(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.app.aceite(user, dto);
  }

  @Patch('ajustes')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  ajustes(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.app.ajustes(user, dto);
  }

  @Get('inicio')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  inicio(@CurrentUser() user: AuthUser, @Query('loja') loja?: string) {
    return this.app.inicio(user, loja);
  }

  @Get('lojas')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  lojas(@CurrentUser() user: AuthUser) {
    return this.app.lojas(user);
  }

  @Get('areas')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  areas(@CurrentUser() user: AuthUser, @Query('loja') loja?: string, @Query('area') area?: string) {
    return this.quadro.daTela(user, { loja: loja === 'todas' ? '' : loja, area });
  }

  // ── o que espera por ela ──

  @Get('para-voce')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  listar(@CurrentUser() user: AuthUser, @Query('situacao') situacao?: string, @Query('loja') loja?: string, @Query('busca') busca?: string) {
    return this.paraVoce.daTela(user, { situacao, loja: loja === 'todas' ? '' : loja, busca });
  }

  @Get('para-voce/:id')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  detalhe(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.paraVoce.detalhe(user, id);
  }

  @Post('para-voce/:id/tocar')
  @HttpCode(200)
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  tocarNoCartao(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.paraVoce.tocar(user, id, dto?.botao);
  }

  @Post('para-voce/:id/ciente')
  @HttpCode(200)
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  ciente(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.paraVoce.ciente(user, id);
  }

  @Post('para-voce/:id/agora-nao')
  @HttpCode(200)
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  agoraNao(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.paraVoce.agoraNao(user, id, dto?.quando);
  }

  @Post('para-voce/:id/calar')
  @HttpCode(200)
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  calar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.paraVoce.calar(user, id, dto?.oque);
  }

  @Post('para-voce/:id/fez-falta')
  @HttpCode(200)
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  fezFalta(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.paraVoce.fezFalta(user, id, dto?.sim);
  }

  @Post('para-voce/:id/de-novo')
  @HttpCode(200)
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  deNovo(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.paraVoce.deNovo(user, id);
  }

  @Get('para-voce/:id/pin')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  verComPin(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.paraVoce.verComPin(user, id);
  }

  // O mesmo limite da tela do Regem e da página do link: o PIN tem 5 tentativas por pedido, e por minuto passam poucas.
  @Post('para-voce/:id/pin')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  autorizar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.paraVoce.autorizarComPin(user, id, dto ?? {});
  }

  @Post('para-voce/:id/pin/nao')
  @HttpCode(200)
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  naoAutorizar(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.paraVoce.recusarComPin(user, id);
  }

  // ── a conversa: a mesma do WhatsApp, só depois do aceite ──

  @Get('conversa')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  async ler(@CurrentUser() user: AuthUser, @Query('antes') antes?: string) {
    await this.app.exigirAceite(user);
    return this.conversa.ler(user, antes);
  }

  @Post('conversa')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  async mandar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    await this.app.exigirAceite(user);
    return this.conversa.mandar(user, dto);
  }

  @Post('conversa/tocar')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  async tocar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    await this.app.exigirAceite(user);
    return this.conversa.tocar(user, dto);
  }

  @Get('conversa/arquivo/:id')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async arquivo(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.app.exigirAceite(user);
    const a = await this.conversa.arquivo(user, id);
    return new StreamableFile(a.dados, { type: a.tipo, disposition: `inline; filename="${a.nome.replace(/[^\w.-]+/g, '-')}"`, length: a.dados.length });
  }

  @Post('denunciar')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  denunciar(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.app.denunciar(user, dto);
  }

  // ── os celulares e a saída ──

  @Get('aparelhos')
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  aparelhos(@CurrentUser() user: AuthUser) {
    return this.app.aparelhos(user);
  }

  @Post('aparelhos/:id/desligar')
  @HttpCode(200)
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  desligar(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.app.desligar(user, id);
  }

  @Post('sair')
  @HttpCode(200)
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  sair(@CurrentUser() user: AuthUser, @Req() req: any) {
    // O guarda já conferiu a assinatura: aqui só se lê o número da sessão, para encerrá-la.
    return this.app.sair(user, this.jwt.decode(String(req.headers?.authorization ?? '').replace(/^Bearer /, '')));
  }

  @Post('excluir-conta')
  @HttpCode(200)
  @CloudOnly()
  @Roles('presidente', 'gerente')
  @RequireModulo('mister')
  excluirConta(@CurrentUser() user: AuthUser, @Body() dto: any) {
    return this.app.excluirConta(user, dto);
  }
}
